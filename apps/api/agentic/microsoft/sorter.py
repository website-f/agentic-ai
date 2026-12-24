"""P217: the office's own small model. It sorts routine email without asking a language model.

Fitri (25 Dec 2026): "the brain will enhance to the point that we make our own AI models".

What it is: a weight for each word and kind of email, learned from the email the AI already
sorted: who sent it, their domain, the words and letter groups of the subject. Never the text
of an email: the office does not keep it. It is trained here in a few seconds a night, weighs
about 2 MB, lives on the file server with the rest of what was learned (brain/keep.py) and
answers in under a millisecond for no tokens.

It works only where it has proved itself. Every night it is asked about each of the last
PROOF_DAYS, trained only on the days before, and compared with what the AI had said: the
lowest sureness at which it was right that nobody had to act is the level it must reach.
Below that level the AI reads the email as before. So it does for one in TEST_EVERY of those
the model is sure of: that keeps it tested, and it never learns from its own answers. Customer
requests, complaints and tenders always go to the AI.

On this office's own mail, 21-24 Dec 2026, run day by day as it would have been: it decided 283
of 2,414 emails, and in 4 of them a person was needed after all. The more mail is sorted, the
more it can decide.
"""

import asyncio
import io
import logging
import re
import time
import zlib
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.valkey import valkey
from ..models import MailItem

log = logging.getLogger("agentic.microsoft.sorter")

FILE = "models/mail-sorter.npz"
KINDS = ("invoice", "customer_request", "tender", "complaint", "internal", "newsletter", "other")
QUIET = frozenset({"invoice", "internal", "newsletter", "other"})  # what it may decide
WORDS = 1 << 18  # words are kept as numbers below this
PROOF_DAYS = 7
MIN_EMAILS = 2000  # sorted by the AI, before it is worth training
MIN_SURE = 40  # emails in the proof it must have been sure of
WRONG = 0.015  # at most this share of them needed a person after all
TEST_EVERY = 5
LEARN_FROM = timedelta(days=180)
LEARN_MOST = 60_000
LOOK_AGAIN = 600.0  # seconds before a process asks whether there is a newer one
_WORD = re.compile(r"\w+")
_REPLY = re.compile(r"^\s*(?:(?:re|fw|fwd|bls|kpd)\s*:\s*)+")


def _words(address: str, name: str, subject: str, attachments: bool, box: str) -> Any:
    import numpy as np

    a = address.lower().strip()
    local, _, domain = a.partition("@")
    s = re.sub(r"\d", "0", subject.lower())
    ws = _WORD.findall(s)
    reply = _REPLY.match(s)
    f = [f"a:{a}", f"d:{domain}", f"l:{re.sub('[0-9]+', '0', local)}", f"b:{box}"]
    f += [f"at:{int(attachments)}", f"re:{reply.group(0).replace(' ', '')[:12] if reply else '-'}"]
    f += [f"n:{w}" for w in _WORD.findall(name.lower())]
    f += [f"w:{w}" for w in ws] + [f"2:{x} {y}" for x, y in zip(ws, ws[1:], strict=False)]
    f += [f"d&w:{domain} {w}" for w in ws[:8]]
    p = f" {s} "
    f += [f"c:{p[i : i + 4]}" for i in range(max(len(p) - 3, 0))]
    return np.unique(np.array([zlib.crc32(x.encode()) & (WORDS - 1) for x in f], dtype="uint32"))


def _shares(z: Any) -> Any:
    import numpy as np

    e = np.exp(z - z.max(-1, keepdims=True))
    return e / e.sum(-1, keepdims=True)


def _train(emails: list[Any], said: Any, rounds: int = 5, step: float = 0.5) -> Any:
    """Softmax regression with one step size per word (AdaGrad). `said`: the kind of email,
    plus len(KINDS) when a person was needed."""
    import numpy as np

    n = 2 * len(KINDS)
    rng = np.random.default_rng(0)
    w, seen = np.zeros((WORDS, n), "float32"), np.full((WORDS, 1), 1e-2, "float32")
    sizes = np.array([len(e) for e in emails])
    for _ in range(rounds):
        order = rng.permutation(len(emails))
        for at in range(0, len(order), 64):
            some = order[at : at + 64]
            rows = np.concatenate([emails[i] for i in some])
            of = np.repeat(np.arange(len(some)), sizes[some])
            x = (1 / np.sqrt(sizes[some]))[of].astype("float32")[:, None]
            z = np.zeros((len(some), n), "float32")
            np.add.at(z, of, w[rows] * x)
            miss = _shares(z)
            miss[np.arange(len(some)), said[some]] -= 1
            g = miss[of] * x
            np.add.at(seen, (rows, 0), (g * g).sum(1))
            np.subtract.at(w, rows, step * g / np.sqrt(seen[rows]))
    return w


def _ask_all(w: Any, emails: list[Any]) -> Any:
    import numpy as np

    return _shares(np.stack([w[e].sum(0) / np.sqrt(len(e)) for e in emails]))


def _level(sure: Any, needed: Any) -> dict[str, Any]:
    """The lowest sureness at which it was right often enough, and how it did there."""
    import numpy as np

    for level in np.arange(0.8, 0.996, 0.005):
        there = sure >= level
        n, wrong = int(there.sum()), int(needed[there].sum())
        if n < MIN_SURE:
            break
        if wrong <= n * WRONG:
            share = round(float(there.mean()), 4)
            return {
                "level": round(float(level), 3),
                "right": round(1 - wrong / n, 4),
                "share": share,
            }
    return {"level": None, "right": None, "share": 0.0}


def fit(
    rows: list[tuple[str, str, str, bool, str, str, bool, str]],
) -> tuple[bytes, dict[str, Any]]:
    """(the model's file, how it did). A row: address, name, subject, attachments, mailbox,
    category, a person was needed, day."""
    import numpy as np

    emails = [_words(*r[:5]) for r in rows]
    needed = np.array([r[6] for r in rows], dtype="int64")
    said = np.array([KINDS.index(r[5]) for r in rows]) + needed * len(KINDS)
    days = np.array([r[7] for r in rows])
    sure, truth = [], []
    for day in sorted(set(days))[-PROOF_DAYS:]:
        before, on = np.flatnonzero(days < day), np.flatnonzero(days == day)
        if len(before) < MIN_EMAILS // 2:
            continue
        got = _ask_all(_train([emails[i] for i in before], said[before]), [emails[i] for i in on])
        quiet = np.isin(got[:, : len(KINDS)].argmax(1), [KINDS.index(k) for k in QUIET])
        sure.append(np.where(quiet, got[:, : len(KINDS)].sum(1), 0.0))
        truth.append(needed[on])
    none = [np.zeros(0)]
    proof = _level(np.concatenate(sure or none), np.concatenate(truth or none))
    w = _train(emails, said)
    known = np.flatnonzero(np.abs(w).max(1) > 0).astype("uint32")
    out = io.BytesIO()
    np.savez_compressed(out, known=known, weights=w[known].astype("float16"))
    return out.getvalue(), {**proof, "tested_on": int(sum(len(t) for t in truth))}


# ---------------------------------------------------------------- learning, once a night


async def learn(db: AsyncSession, workspace_id: str, *, now: bool = False) -> dict[str, Any] | None:
    """Train on what the AI sorted and keep the model on the file server. Once a day."""
    from ..brain import keep

    today = f"{datetime.now(UTC) + timedelta(hours=8):%Y-%m-%d}"  # Malaysia
    old = ((await keep.state(db, workspace_id)).get("files") or {}).get(FILE) or {}
    if old.get("learned_on") == today and not now:
        return None
    if not now and not await valkey().set(
        f"ms:sorter:{workspace_id}:{today}", "1", nx=True, ex=7200
    ):
        return None  # another worker is at it, or it failed a moment ago
    at = func.coalesce(MailItem.received_at, MailItem.created_at)
    got = (
        await db.execute(
            select(
                MailItem.from_address,
                MailItem.from_name,
                MailItem.subject,
                MailItem.has_attachments,
                MailItem.mailbox_ref,
                MailItem.category,
                MailItem.needs_person,
                func.to_char(at, "YYYY-MM-DD"),
            )
            .where(
                MailItem.workspace_id == workspace_id,
                MailItem.category.in_(KINDS),
                MailItem.summary.is_not(None),  # sorted by the AI: not by a rule, nor by itself
                at > datetime.now(UTC) - LEARN_FROM,
            )
            .order_by(at.desc())
            .limit(LEARN_MOST)
        )
    ).all()
    await db.rollback()  # no transaction is held while it trains
    if len(got) < MIN_EMAILS:
        return None
    t = time.monotonic()
    data, how = await asyncio.to_thread(fit, [tuple(r) for r in reversed(got)])
    how["seconds"] = round(time.monotonic() - t, 1)
    await keep.put_file(
        db, workspace_id, FILE, data, len(got), kind="mail sorter", learned_on=today, **how
    )
    log.info("mail sorter of %s learned from %s emails: %s", workspace_id, len(got), how)
    return how


# ---------------------------------------------------------------- using it


@dataclass
class _Model:
    sha256: str = ""
    level: float | None = None
    known: Any = None
    weights: Any = None
    looked: float = 0.0


_models: dict[str, _Model] = {}


async def _model(db: AsyncSession, workspace_id: str) -> _Model:
    """The newest one, fetched from the file server when it changed."""
    from ..brain import keep

    m = _models.setdefault(workspace_id, _Model())
    if m.looked and time.monotonic() - m.looked < LOOK_AGAIN:
        return m
    m.looked = time.monotonic()
    e = ((await keep.state(db, workspace_id)).get("files") or {}).get(FILE)
    if not e or e.get("level") is None:
        m.level = None
    elif e["sha256"] != m.sha256:
        data = await keep.get_file(db, workspace_id, FILE, e["sha256"])
        if data is not None:
            import numpy as np

            with np.load(io.BytesIO(data), allow_pickle=False) as f:
                m.known, m.weights = f["known"], f["weights"].astype("float32")
            m.sha256, m.level = e["sha256"], float(e["level"])
    else:
        m.level = float(e["level"])
    return m


def _kind(m: _Model, words: Any) -> str | None:
    """The kind of email when it is sure nobody has to act; None: the AI reads it."""
    import numpy as np

    at = np.minimum(np.searchsorted(m.known, words), len(m.known) - 1)
    at = at[m.known[at] == words]
    got = _shares(m.weights[at].sum(0) / np.sqrt(len(words)))
    kind = KINDS[int(got[: len(KINDS)].argmax())]
    return kind if kind in QUIET and float(got[: len(KINDS)].sum()) >= (m.level or 2) else None


async def sort(db: AsyncSession, item: MailItem) -> str | None:
    """The kind of this email, when our own model may decide it. None: ask the AI."""
    try:
        m = await _model(db, item.workspace_id)
        if m.level is None or m.known is None:
            return None
        kind = _kind(
            m,
            _words(
                item.from_address or "",
                item.from_name or "",
                item.subject or "",
                bool(item.has_attachments),
                item.mailbox_ref,
            ),
        )
        if kind is None or zlib.crc32(item.id.encode()) % TEST_EVERY == 0:
            return None
        counted = f"ms:sorter:done:{item.workspace_id}:{datetime.now(UTC):%Y%m%d}"
        await valkey().incr(counted)
        await valkey().expire(counted, 8 * 86400)
        return kind
    except Exception:  # noqa: BLE001 - the AI sorts it, as before
        log.warning("own mail sorter failed", exc_info=True)
        return None


async def done_lately(workspace_id: str) -> int:
    """Emails it sorted in the last 7 days."""
    days = [datetime.now(UTC) - timedelta(days=d) for d in range(7)]
    got = await valkey().mget([f"ms:sorter:done:{workspace_id}:{d:%Y%m%d}" for d in days])
    return sum(int(x) for x in got if x)
