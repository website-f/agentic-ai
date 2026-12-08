"""P180m: the knowledge graph on top of the vault. Beyond what Obsidian does by hand:

- Entity pages (wiki/entities/<name>.md) for the people, companies, sites and clients the
  office's facts keep naming, built and refreshed by the nightly dream. Each page has a part
  the brain rewrites (between BEGIN / END markers): what is true now, with the date it became
  true, and what is no longer true, with the dates it held, plus [[links]] to the entities
  named alongside. Anything people write outside the markers is kept as they wrote it.
- Automatic links: a page that names an entity page (its title, as a whole word) gets a link
  to it in the index (brain_links.auto), so backlinks, the graph and the search's link hop
  see the connection, without rewriting anyone's text.
- The neighbourhood of an entity (API): its page, its facts over time, links both ways
  (written and automatic), and the entities it is named with.

Only facts shared with the team become entity pages (never an agent's private facts), and a
fact of an isolated company goes to that company's own folder (branches/<slug>/wiki/...).
"""

import re
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import BrainChunk, BrainFact, BrainLink, BrainPage, Branch, Workspace
from ..services.text import slugify
from .scope import Viewer
from .switches import on

ENTITY_DIR = "wiki/entities/"
BEGIN = "<!-- brain:facts begin (rebuilt every night from facts; edit above this line) -->"
END = "<!-- brain:facts end -->"
HEADING = "What the office knows"
# Shared facts that must name an entity before it gets a page: a company (branch) of the
# office, or a name found in the facts themselves (stricter: it could be a capitalised phrase).
MIN_FACTS = 2
PHRASE_MIN_FACTS = 3
PER_DREAM = 60
CURRENT_MAX = 25
ENDED_MAX = 10
AUTO_MAX = 30
MIN_NAME = 4
FACT_SCAN = 5000
# Words that start a capitalised phrase without being a name.
_STARTERS = frozenset(
    "the a an this that these those our we you they he she it in on at for from to by of and "
    "or but if when every each all any some no not please note yang dan di ke dari untuk ini "
    "itu setiap semua sila jika bila pada oleh dengan".split()
)
_MONTHS = frozenset(
    "january february march april may june july august september october november december "
    "jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday "
    "saturday sunday januari februari mac april mei jun julai ogos september oktober november "
    "disember isnin selasa rabu khamis jumaat sabtu ahad".split()
)
_CAP = re.compile(r"\b([A-Z][\w&'.-]*(?:\s+(?:[A-Z][\w&'.-]*|&|bin|binti|bte|of|dan|and)){1,5})\b")
_CORP = re.compile(r"\b(sdn\.? bhd\.?|berhad|bhd\.?|enterprise|trading|plt|llp|ltd|inc)\b", re.I)


def _ok_name(name: str) -> bool:
    words = name.split()
    while words and words[0].lower() in _STARTERS:
        words.pop(0)
    while words and words[-1].lower() in ("bin", "binti", "bte", "of", "dan", "and", "&"):
        words.pop()
    if len(words) < 2 and not _CORP.search(name):
        return False
    if any(w.lower().strip(".") in _MONTHS for w in words):
        return False
    return len(" ".join(words)) >= MIN_NAME and not any(ch.isdigit() for ch in "".join(words))


def phrases(text: str) -> set[str]:
    """Capitalised names in a fact: "Maju Trading Sdn Bhd", "Ali bin Abu", "Klang Site"."""
    out: set[str] = set()
    for m in _CAP.finditer(text or ""):
        words = m.group(1).split()
        while words and words[0].lower() in _STARTERS:
            words.pop(0)
        while words and words[-1].lower() in ("bin", "binti", "bte", "of", "dan", "and", "&"):
            words.pop()
        name = " ".join(words).strip(" .,'")
        if _ok_name(name):
            out.add(name)
    return out


def _word_re(names: list[str]) -> re.Pattern[str] | None:
    names = sorted({n for n in names if len(n) >= MIN_NAME}, key=len, reverse=True)
    if not names:
        return None
    return re.compile(
        r"(?<![\w\[])(" + "|".join(re.escape(n) for n in names) + r")(?![\w\]])", re.I
    )


def is_entity_path(path: str) -> bool:
    return path.startswith(ENTITY_DIR) or (
        path.startswith("branches/") and f"/{ENTITY_DIR}" in path
    )


async def entities(db: AsyncSession, workspace_id: str) -> list[tuple[str, str, str]]:
    """(name, title, path) of every entity page in the workspace."""
    rows = (
        await db.execute(
            select(BrainPage.name, BrainPage.title, BrainPage.path).where(
                BrainPage.workspace_id == workspace_id,
                BrainPage.kind == "wiki",
                or_(
                    BrainPage.path.startswith(ENTITY_DIR),
                    and_(
                        BrainPage.path.startswith("branches/"),
                        BrainPage.path.contains(f"/{ENTITY_DIR}"),
                    ),
                ),
            )
        )
    ).all()
    return [(n, t, p) for n, t, p in rows]


# ---------------------------------------------------------------- automatic links


async def auto_links(db: AsyncSession, page: BrainPage, content: str, explicit: set[str]) -> int:
    """Links from this page to the entity pages it names (called while the page is indexed).
    Returns how many were added. The caller flushes."""
    if page.kind not in ("wiki", "decision", "raw", "root"):
        return 0
    ws = await db.get(Workspace, page.workspace_id)
    if ws is None or not on(ws.settings, "graph"):
        return 0
    ents = [(n, t) for n, t, p in await entities(db, page.workspace_id) if p != page.path]
    if not ents:
        return 0
    by_text: dict[str, str] = {}
    for name, title in ents:
        for label in {title.strip(), name.replace("-", " ").strip()}:
            if len(label) >= MIN_NAME:
                by_text.setdefault(label.lower(), name)
    rx = _word_re(list(by_text))
    if rx is None:
        return 0
    found: list[str] = []
    for m in rx.finditer(content):
        name = by_text.get(m.group(1).lower())
        if name and name != page.name and name not in explicit and name not in found:
            found.append(name)
        if len(found) >= AUTO_MAX:
            break
    for name in found:
        db.add(
            BrainLink(
                workspace_id=page.workspace_id, src_page_id=page.id, dst_name=name[:200], auto=True
            )
        )
    return len(found)


async def link_mentions(db: AsyncSession, page: BrainPage) -> int:
    """A new (or renamed) entity page: link every page that already names it. Uses the
    keyword index (a phrase query), so it does not read every page."""
    labels = {page.title.strip(), page.name.replace("-", " ").strip()}
    labels = {x for x in labels if len(x) >= MIN_NAME}
    if not labels:
        return 0
    ws = await db.get(Workspace, page.workspace_id)
    if ws is None or not on(ws.settings, "graph"):
        return 0
    have = set(
        (
            await db.scalars(
                select(BrainLink.src_page_id).where(
                    BrainLink.workspace_id == page.workspace_id, BrainLink.dst_name == page.name
                )
            )
        ).all()
    )
    conds = [BrainChunk.tsv.op("@@")(func.phraseto_tsquery("simple", x)) for x in labels]
    rows = (
        await db.execute(
            select(BrainChunk.page_id, BrainChunk.text)
            .where(
                BrainChunk.workspace_id == page.workspace_id,
                BrainChunk.page_id != page.id,
                BrainChunk.kind.in_(("wiki", "decision", "raw", "root")),
                or_(*conds),
            )
            .limit(500)
        )
    ).all()
    rx = _word_re(list(labels))
    added = 0
    for pid, text in rows:
        if pid in have or rx is None or not rx.search(text or ""):
            continue
        have.add(pid)
        db.add(
            BrainLink(
                workspace_id=page.workspace_id, src_page_id=pid, dst_name=page.name, auto=True
            )
        )
        added += 1
    return added


# ---------------------------------------------------------------- entity pages (the dream)


@dataclass
class _Entity:
    title: str
    path: str
    facts: list[BrainFact] = field(default_factory=list)


def _day(ts: datetime | None, tz: str) -> str:
    return ts.astimezone(ZoneInfo(tz)).strftime("%d %b %Y") if ts else "?"


def section(ent: _Entity, related: list[str], tz: str) -> str:
    now = [f for f in ent.facts if f.valid_to is None]
    ended = [f for f in ent.facts if f.valid_to is not None]
    now.sort(key=lambda f: f.valid_from, reverse=True)
    ended.sort(key=lambda f: f.valid_to, reverse=True)
    out = [BEGIN, f"## {HEADING}", ""]
    if now:
        out += ["True now:"]
        out += [
            f"- {f.text} (since {_day(f.valid_from, tz)}"
            + (f", {f.source_label}" if f.source_label else "")
            + ")"
            for f in now[:CURRENT_MAX]
        ]
    if ended:
        out += ["", "No longer true:"]
        out += [
            f"- ~~{f.text}~~ ({_day(f.valid_from, tz)} to {_day(f.valid_to, tz)}"
            + (f", {f.end_reason}" if f.end_reason else "")
            + ")"
            for f in ended[:ENDED_MAX]
        ]
    if related:
        out += ["", "Named with: " + ", ".join(f"[[{r}]]" for r in related[:15])]
    out += [END]
    return "\n".join(out)


def merge(body: str | None, title: str, generated: str) -> str:
    """The page with the brain's part replaced (or added below what people wrote)."""
    if not body:
        return (
            f"# {title}\n\n_An entity page the brain keeps from what the office learned. "
            "Write your own notes here, above the brain's part._\n\n" + generated + "\n"
        )
    if BEGIN in body and END in body:
        head, _, rest = body.partition(BEGIN)
        _, _, tail = rest.partition(END)
        return head + generated + tail
    return body.rstrip("\n") + "\n\n" + generated + "\n"


async def build(db: AsyncSession, ws: Workspace) -> list[dict[str, Any]]:
    """The dream's step: find the entities the shared facts name, and write their pages.
    Returns the diary's change records."""
    from . import store  # late: store imports this module

    if not on(ws.settings, "graph"):
        return []
    facts = (
        await db.scalars(
            select(BrainFact)
            .where(
                BrainFact.workspace_id == ws.id,
                BrainFact.agent_id.is_(None),
                BrainFact.source_kind != "lesson",  # instructions, not knowledge about things
                or_(
                    BrainFact.end_reason.is_(None),
                    BrainFact.end_reason.not_in(("forgotten", "merged")),
                ),
            )
            .order_by(BrainFact.valid_from.desc())
            .limit(FACT_SCAN)
        )
    ).all()
    if not facts:
        return []
    branches = {
        b.id: b
        for b in (await db.scalars(select(Branch).where(Branch.workspace_id == ws.id))).all()
    }
    known = {t.lower(): (t, p) for _, t, p in await entities(db, ws.id)}
    names: dict[str, str] = {k: t for k, (t, _) in known.items()}
    companies = {b.name.lower() for b in branches.values() if len(b.name) >= MIN_NAME}
    for b in branches.values():
        if b.name.lower() in companies:
            names.setdefault(b.name.lower(), b.name)
    counts: dict[str, int] = defaultdict(int)
    for f in facts:
        if f.valid_to is None:
            for p in phrases(f.text):
                counts[p.lower()] += 1
                names.setdefault(p.lower(), p)
    rx = _word_re(list(names.values()))
    if rx is None:
        return []
    # One page per (entity, company folder): an isolated company's facts stay in its folder.
    found: dict[tuple[str, str | None], _Entity] = {}
    named_with: dict[tuple[str, str | None], set[str]] = defaultdict(set)
    for f in facts:
        b = branches.get(f.branch_id) if f.branch_id else None
        folder = b.slug if b is not None and b.isolated else None
        hits = {m.group(1).lower() for m in rx.finditer(f.text)}
        for key in hits:
            title = names.get(key)
            if title is None:
                continue
            k = (key, folder)
            if k not in found:
                path = (
                    known.get(key, (None, None))[1] or f"{ENTITY_DIR}{slugify(title, 'entity')}.md"
                )
                if folder and not path.startswith("branches/"):
                    path = f"branches/{folder}/{path}"
                found[k] = _Entity(title, path)
            found[k].facts.append(f)
            named_with[k] |= hits - {key}

    def enough(key: str, ent: _Entity) -> bool:
        current = sum(1 for f in ent.facts if f.valid_to is None)
        if key in known:
            return bool(ent.facts)  # a page exists already: keep it up to date
        return current >= (MIN_FACTS if key in companies else PHRASE_MIN_FACTS)

    ranked = sorted(
        ((k, e) for k, e in found.items() if enough(k[0], e)),
        key=lambda kv: (-len(kv[1].facts), kv[1].title),
    )[:PER_DREAM]
    slug_of = {k: e.path.rsplit("/", 1)[-1][:-3].lower() for k, e in ranked}
    changes: list[dict[str, Any]] = []
    for k, ent in ranked:
        related = sorted(
            {slug_of[(o, k[1])] for o in named_with[k] if (o, k[1]) in slug_of} - {slug_of[k]}
        )
        page = await db.scalar(
            select(BrainPage).where(BrainPage.workspace_id == ws.id, BrainPage.path == ent.path)
        )
        body = merge(page.body if page else None, ent.title, section(ent, related, ws.timezone))
        if page is not None and page.body == body:
            continue
        saved = await store.save_page(db, ws, ent.path, body, store.SYSTEM, f"Entity: {ent.title}")
        changes.append(
            {
                "kind": "entity",
                "path": saved.path,
                "title": ent.title,
                "facts": len(ent.facts),
                "new": page is None,
                "undone": False,
            }
        )
    return changes


# ---------------------------------------------------------------- the neighbourhood


async def neighbourhood(
    db: AsyncSession,
    v: Viewer,
    page: BrainPage | None,
    title: str,
    page_filter: Any,
    tz: str,
) -> dict[str, Any]:
    """An entity's page, facts over time, links both ways and the entities named with it.
    `page_filter` is the SQL condition on BrainPage of what the asker may read."""
    from .facts import scope_filter

    label = (page.title if page is not None else title).strip()
    rx = _word_re([label] + ([page.name.replace("-", " ")] if page is not None else []))
    facts: list[BrainFact] = []
    if rx is not None and label:
        tsq = func.phraseto_tsquery("simple", label)
        cand = (
            await db.scalars(
                select(BrainFact)
                .where(scope_filter(v, include_ended=True), BrainFact.tsv.op("@@")(tsq))
                .order_by(BrainFact.valid_from.desc())
                .limit(200)
            )
        ).all()
        facts = [f for f in cand if rx.search(f.text) and f.end_reason != "forgotten"]
    links_out: list[dict[str, Any]] = []
    links_in: list[dict[str, Any]] = []
    if page is not None:
        out_rows = (
            await db.execute(
                select(BrainLink.dst_name, BrainLink.auto).where(BrainLink.src_page_id == page.id)
            )
        ).all()
        targets = {
            n: (p, t)
            for n, p, t in (
                await db.execute(
                    select(BrainPage.name, BrainPage.path, BrainPage.title).where(
                        BrainPage.workspace_id == v.workspace_id,
                        BrainPage.name.in_([n for n, _ in out_rows] or [""]),
                        page_filter,
                    )
                )
            ).all()
        }
        seen: set[str] = set()
        for n, auto in sorted(out_rows, key=lambda r: (r[1], r[0])):
            if n in seen:
                continue
            seen.add(n)
            p, t = targets.get(n, (None, None))
            links_out.append({"name": n, "path": p, "title": t, "auto": bool(auto)})
        for p, t, auto in (
            await db.execute(
                select(BrainPage.path, BrainPage.title, BrainLink.auto)
                .join(BrainLink, BrainLink.src_page_id == BrainPage.id)
                .where(
                    BrainLink.workspace_id == v.workspace_id,
                    BrainLink.dst_name == page.name,
                    BrainPage.id != page.id,
                    BrainPage.path != "index.md",
                    page_filter,
                )
                .order_by(BrainPage.path)
            )
        ).all():
            if not any(x["path"] == p for x in links_in):
                links_in.append({"path": p, "title": t, "auto": bool(auto)})
    ents = {t.lower(): (n, t, p) for n, t, p in await entities(db, v.workspace_id)}
    erx = _word_re([t for t in (x[1] for x in ents.values()) if t.lower() != label.lower()])
    named: dict[str, int] = defaultdict(int)
    for f in facts:
        for m in erx.finditer(f.text) if erx is not None else []:
            named[m.group(1).lower()] += 1
    readable = set(
        (
            await db.scalars(
                select(BrainPage.path).where(
                    BrainPage.workspace_id == v.workspace_id,
                    BrainPage.path.in_([x[2] for x in ents.values()] or [""]),
                    page_filter,
                )
            )
        ).all()
    )
    named_with = [
        {"title": ents[k][1], "path": ents[k][2], "facts": c}
        for k, c in sorted(named.items(), key=lambda kv: -kv[1])
        if k in ents and ents[k][2] in readable
    ][:20]

    def fact_out(f: BrainFact) -> dict[str, Any]:
        return {
            "id": f.id,
            "text": f.text,
            "valid_from": f.valid_from,
            "valid_to": f.valid_to,
            "end_reason": f.end_reason,
            "source": f.source_label,
            "since": _day(f.valid_from, tz),
            "until": _day(f.valid_to, tz) if f.valid_to else None,
        }

    return {
        "title": label,
        "path": page.path if page is not None else None,
        "body": page.body if page is not None else None,
        "facts_now": [fact_out(f) for f in facts if f.valid_to is None],
        "facts_before": [fact_out(f) for f in facts if f.valid_to is not None],
        "links": links_out,
        "backlinks": links_in,
        "named_with": named_with,
    }


async def drop_auto_links(db: AsyncSession, workspace_id: str) -> None:
    """The graph switched off: the brain's own links go (written [[links]] stay)."""
    await db.execute(
        delete(BrainLink).where(BrainLink.workspace_id == workspace_id, BrainLink.auto.is_(True))
    )


# ---------------------------------------------------------------- P181m the memory map


MAP_LIMIT = 60
MAP_AROUND = 120
_MAP_SKIP_KINDS = ("dream", "log", "index")


async def entity_graph(
    db: AsyncSession,
    workspace_id: str,
    page_filter: Any,
    *,
    limit: int = MAP_LIMIT,
    q: str | None = None,
    around: str | None = None,
) -> dict[str, Any]:
    """P181m: the entity pages and the pages linked with them, for the Brain's memory map.

    Nodes are pages (id = path; kind "entity" for an entity page), edges the links between
    them (written [[links]] and the brain's automatic ones) where at least one end is an
    entity page. Only what `page_filter` lets the asker read. To stay fast it returns at most
    `limit` nodes: entity pages first, the best linked first; `q` keeps the pages whose title
    or path holds the words, and their neighbours; `around` (a path) returns that page and its
    neighbours, for expand-on-click. Each node says how many of its links are not shown."""
    rows = (
        await db.execute(
            select(
                BrainPage.id, BrainPage.path, BrainPage.title, BrainPage.kind, BrainPage.name
            ).where(
                BrainPage.workspace_id == workspace_id,
                BrainPage.kind.not_in(_MAP_SKIP_KINDS),
                BrainPage.path != "index.md",
                page_filter,
            )
        )
    ).all()
    pages = {pid: (path, title, kind, name) for pid, path, title, kind, name in rows}
    ents = {
        pid for pid, (path, _, kind, _) in pages.items() if kind == "wiki" and is_entity_path(path)
    }
    empty: dict[str, Any] = {"nodes": [], "edges": [], "total": 0, "truncated": False}
    if not ents:
        return empty
    by_name: dict[str, str] = {}
    for pid in sorted(pages, key=lambda p: (p not in ents, pages[p][0])):
        by_name.setdefault(pages[pid][3], pid)
    edges: dict[tuple[str, str], bool] = {}
    for src, dst_name, auto in (
        await db.execute(
            select(BrainLink.src_page_id, BrainLink.dst_name, BrainLink.auto).where(
                BrainLink.workspace_id == workspace_id
            )
        )
    ).all():
        dst = by_name.get(dst_name)
        if src not in pages or not dst or dst == src or (src not in ents and dst not in ents):
            continue
        edges[(src, dst)] = edges.get((src, dst), True) and bool(auto)
    near: dict[str, set[str]] = defaultdict(set)
    for s, d in edges:
        near[s].add(d)
        near[d].add(s)
    every = ents | set(near)
    degree = {p: len(near.get(p, ())) for p in every}

    def rank(p: str) -> tuple[bool, int, str]:
        return (p not in ents, -degree[p], (pages[p][1] or pages[p][0]).lower())

    if around:
        center = next((p for p in every if pages[p][0] == around), None)
        if center is None:
            return empty
        keep = [center, *sorted(near.get(center, ()), key=rank)[: MAP_AROUND - 1]]
    elif q and q.strip():
        words = [w for w in q.lower().split() if w]
        seeds = sorted(
            (p for p in every if all(w in f"{pages[p][1]} {pages[p][0]}".lower() for w in words)),
            key=rank,
        )
        keep = list(seeds[:limit])
        for s in seeds:
            for n in sorted(near.get(s, ()), key=rank):
                if len(keep) >= limit:
                    break
                if n not in keep:
                    keep.append(n)
    else:
        keep = sorted(every, key=rank)[:limit]
    kept = set(keep)
    shown: dict[str, int] = defaultdict(int)
    out_edges = []
    for (s, d), auto in sorted(edges.items()):
        if s in kept and d in kept:
            out_edges.append({"source": pages[s][0], "target": pages[d][0], "auto": auto})
            shown[s] += 1
            shown[d] += 1
    nodes = [
        {
            "id": pages[p][0],
            "path": pages[p][0],
            "title": pages[p][1] or pages[p][3],
            "kind": "entity" if p in ents else pages[p][2],
            "degree": degree[p],
            "more": max(0, degree[p] - shown[p]),
        }
        for p in keep
    ]
    return {
        "nodes": nodes,
        "edges": out_edges,
        "total": len(every),
        "truncated": len(every) > len(kept),
    }
