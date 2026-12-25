"""Database and Valkey helpers shared by the gateway, the tester and the API."""

import logging
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core import crypto
from ..core.db import SessionLocal
from ..core.valkey import valkey
from ..models import AIModel, AIProvider, LLMCall, ModelGroup
from . import acting, media
from .client import Usage

log = logging.getLogger("agentic.engine")

DEFAULT_GROUPS: tuple[tuple[str, str, str], ...] = (
    ("smart", "Smart", "Best quality for reasoning, writing and decisions."),
    ("fast", "Fast", "Quick, cheap answers: routing, classification, short replies."),
    (
        "bulk",
        "Bulk",
        "Background work at volume: summaries, extraction, nightly jobs. Free tiers first.",
    ),
    ("reasoning", "Reasoning", "Thinking models for hard multi-step problems."),
    ("vision", "Vision", "Models that read images and scanned documents."),
    ("embed", "Embeddings", "Turns text into vectors for search and memory."),
    (
        "local",
        "Local backup",
        "A small model on this server: free and private. Does simple side jobs first, and is "
        "the backup brain when cloud models are down.",
    ),
    *media.GROUPS,  # speech to text and pictures (P18)
)


def provider_key(p: AIProvider) -> str:
    if not p.api_key_enc:
        return ""
    try:
        return crypto.decrypt(p.api_key_enc, p.aad)
    except crypto.DecryptError:
        log.warning("cannot decrypt key for provider %s; re-enter it in AI Engine", p.id)
        return ""


def set_provider_key(p: AIProvider, key: str) -> None:
    p.api_key_enc = crypto.encrypt(key, p.aad)
    p.key_hint = crypto.hint(key)
    p.key_version = 1


async def ensure_default_groups(db: AsyncSession, workspace_id: str) -> list[ModelGroup]:
    rows = list(
        (
            await db.scalars(
                select(ModelGroup)
                .where(ModelGroup.workspace_id == workspace_id)
                .order_by(ModelGroup.position)
            )
        ).all()
    )
    have = {g.name for g in rows}
    added = False
    new_rows: list[ModelGroup] = []
    for i, (name, label, desc) in enumerate(DEFAULT_GROUPS):
        if name not in have:
            g = ModelGroup(
                workspace_id=workspace_id,
                name=name,
                label=label,
                description=desc,
                members=[],
                position=i,
            )
            db.add(g)
            rows.append(g)
            new_rows.append(g)
            added = True
    if added:
        await db.commit()
        rows.sort(key=lambda g: g.position)
        # A new voice/picture group starts with the speech/image models of Groq and OpenAI.
        await media.fill_groups(db, workspace_id, new_rows)
    await _fill_local(db, workspace_id, rows)
    return rows


# P36: the chat models a known provider's key works with straight away (smart, fast). A new
# office connects one key and its agents can work, instead of an empty Smart group failing
# every task until someone fills the groups by hand. Only EMPTY groups are filled.
CHAT_DEFAULTS: dict[str, tuple[str, str]] = {
    "groq": ("llama-3.3-70b-versatile", "llama-3.1-8b-instant"),
    "openrouter": (
        "meta-llama/llama-3.3-70b-instruct:free",
        "meta-llama/llama-3.3-70b-instruct:free",
    ),
    "mistral": ("mistral-small-latest", "open-mistral-nemo"),
    "huggingface": ("Qwen/Qwen2.5-7B-Instruct", "meta-llama/Llama-3.1-8B-Instruct"),
    "deepseek": ("deepseek-chat", "deepseek-chat"),
    "openai": ("gpt-4.1-mini", "gpt-4o-mini"),
    "anthropic": ("claude-haiku-4-5", "claude-haiku-4-5"),
    "gemini": ("gemini-2.5-flash", "gemini-2.5-flash"),
}


async def fill_chat_groups(db: AsyncSession, provider: AIProvider) -> list[str]:
    """Give the empty smart, fast and bulk groups this provider's default chat models.
    Returns the groups it filled."""
    pair = CHAT_DEFAULTS.get(provider.preset or "")
    if pair is None:
        return []
    smart, fast = pair
    want = {"smart": smart, "fast": fast, "bulk": fast}
    filled = []
    for g in await ensure_default_groups(db, provider.workspace_id):
        if g.name in want and not g.members:
            g.members = [{"provider_id": provider.id, "model_id": want[g.name]}]
            filled.append(g.name)
    if filled:
        await db.commit()
    return filled


LOCAL_PROVIDER = "Local backup"


async def _fill_local(db: AsyncSession, workspace_id: str, rows: list[ModelGroup]) -> None:
    """With a local model configured, register it once per workspace: it becomes the "local"
    group (free side jobs, chat backup mode) and the last-resort member of "fast"."""
    from ..core.config import settings

    local = next((g for g in rows if g.name == "local"), None)
    if not settings.local_llm_url or local is None or local.members:
        return
    p = await db.scalar(
        select(AIProvider).where(
            AIProvider.workspace_id == workspace_id, AIProvider.name == LOCAL_PROVIDER
        )
    )
    if p is None:
        p = AIProvider(
            workspace_id=workspace_id,
            name=LOCAL_PROVIDER,
            base_url=settings.local_llm_url,
            tier="local",
            priority=990,
            enabled=True,
            trusted=True,  # P33: nothing it is sent leaves this server
        )
        db.add(p)
        await db.flush()
        set_provider_key(p, "local")  # Ollama ignores it; the gateway skips keyless providers
    await upsert_models(db, p, [{"id": settings.local_llm_model, "context_window": 4096}])
    member = {"provider_id": p.id, "model_id": settings.local_llm_model}
    local.members = [member]
    fast = next((g for g in rows if g.name == "fast"), None)
    if fast is not None and member not in (fast.members or []):
        fast.members = [*(fast.members or []), member]
    await db.commit()


def cost_usd(model: AIModel | None, usage: Usage, tier: str) -> Decimal | None:
    """None means unpriced (shown as such), never silently zero, except free tiers."""
    if model is None or model.price_in is None or model.price_out is None:
        return Decimal(0) if tier in ("free", "local") else None
    cached = min(usage.cached, usage.prompt)
    cached_price = model.price_cached_in if model.price_cached_in is not None else model.price_in
    total = (
        Decimal(usage.prompt - cached) * Decimal(model.price_in)
        + Decimal(cached) * Decimal(cached_price)
        + Decimal(usage.completion) * Decimal(model.price_out)
    ) / Decimal(1_000_000)
    return total.quantize(Decimal("0.000001"))


async def model_row(db: AsyncSession, provider_id: str, model_id: str) -> AIModel | None:
    return await db.scalar(
        select(AIModel).where(AIModel.provider_id == provider_id, AIModel.model_id == model_id)
    )


async def record_call(
    *,
    workspace_id: str,
    task: str,
    provider_id: str | None,
    provider_name: str,
    model: str,
    usage: Usage,
    latency_ms: int,
    ok: bool,
    error_class: str | None = None,
    error_detail: str | None = None,
    group: str | None = None,
    cost: Decimal | None = None,
    agent_id: str | None = None,
    task_id: str | None = None,
    prefix_hash: str | None = None,
    masked: int = 0,
    branch_id: str | None = None,
    data_level: str | None = None,
    saved_tokens: int = 0,
) -> None:
    """Own session, so a failed call is still logged even if the caller rolls back. P147:
    `saved_tokens`, what our engine would have used when Microsoft 365 Copilot answered."""
    try:
        async with SessionLocal() as db:
            db.add(
                LLMCall(
                    workspace_id=workspace_id,
                    ts=datetime.now(UTC),
                    task=task,
                    group_name=group,
                    provider_id=provider_id,
                    provider_name=provider_name,
                    model=model,
                    agent_id=agent_id,
                    task_id=task_id,
                    prompt_tokens=usage.prompt,
                    completion_tokens=usage.completion,
                    cached_tokens=usage.cached,
                    reasoning_tokens=usage.reasoning,
                    cost_usd=cost,
                    latency_ms=latency_ms,
                    status="ok" if ok else "error",
                    error_class=error_class,
                    error_detail=(error_detail or "")[:500] or None,
                    prefix_hash=prefix_hash,
                    masked=masked,
                    branch_id=branch_id,
                    data_level=data_level,
                    user_id=acting.current(),
                    saved_tokens=saved_tokens,
                )
            )
            await db.commit()
    except Exception:  # noqa: BLE001 - logging must never break a model call
        log.warning("could not record llm call", exc_info=True)


# ---- cooldowns and learned behaviour (Valkey, all keys expire)


async def cooling_for(provider_id: str) -> int:
    ttl = await valkey().ttl(f"ai_cooldown:{provider_id}")
    return max(int(ttl), 0)


async def cool(provider_id: str, seconds: int) -> None:
    if seconds > 0:
        await valkey().set(f"ai_cooldown:{provider_id}", "1", ex=seconds)


async def clear_cooldown(provider_id: str) -> None:
    await valkey().delete(f"ai_cooldown:{provider_id}")
    async for k in valkey().scan_iter(match=f"ai_cooldown:{provider_id}:*"):  # P29: per model
        await valkey().delete(k)


async def model_cooling_for(provider_id: str, model: str) -> int:
    """P29: one model resting (a per-model 403 or 429), not the whole provider."""
    ttl = await valkey().ttl(f"ai_cooldown:{provider_id}:{model}")
    return max(int(ttl), 0)


async def models_cooling(provider_id: str) -> dict[str, int]:
    """P29: each resting model of a provider and its seconds left, for the AI Engine page."""
    out: dict[str, int] = {}
    prefix = f"ai_cooldown:{provider_id}:"
    async for k in valkey().scan_iter(match=f"{prefix}*"):
        key = k.decode() if isinstance(k, bytes) else str(k)
        ttl = int(await valkey().ttl(key))
        if ttl > 0:
            out[key[len(prefix) :]] = ttl
    return out


async def cool_model(provider_id: str, model: str, seconds: int) -> None:
    if seconds > 0:
        await valkey().set(f"ai_cooldown:{provider_id}:{model}", "1", ex=seconds)


# P217 (live, 25 Dec 2026: the own server's Smart model had crashed, and its small model answered
# in its name for hours, jobs included): an answer says which model wrote it. When it is another
# one than was asked, the asked one rests, and for a day it is asked for one word before a job is
# given to it (gateway._itself).
STAND_IN_REST = 600


async def note_stand_in(provider_id: str, model: str, served: str) -> None:
    await valkey().set(f"ai_stand_in:{provider_id}:{model}", served, ex=86400)
    await cool_model(provider_id, model, STAND_IN_REST)


async def clear_stand_in(provider_id: str, model: str) -> None:
    await valkey().delete(f"ai_stand_in:{provider_id}:{model}")


# P177a (live, 7 days to 7 Dec: background file reading and mail sorting spent most of the
# cloud model's per-minute allowance, and 91 people's chat turns then met its rate limit): a
# cloud model that said "rate limit" is kept for people for a few minutes; background jobs use
# another model while one can take them.
TIGHT_SECONDS = 300


async def mark_tight(provider_id: str, model: str) -> None:
    await valkey().set(f"ai_tight:{provider_id}:{model}", "1", ex=TIGHT_SECONDS)


async def is_tight(provider_id: str, model: str) -> bool:
    return bool(await valkey().exists(f"ai_tight:{provider_id}:{model}"))


# P217 (live, 25 Dec: 23 of 47 chats asked the cloud model first, were refused by its 20,000
# tokens a minute and went to the next one a second later): every answer says how many tokens
# are left, and they come back evenly, so a request that does not fit is not sent to it.
LEFT_FOR = 86400  # the limit itself is worth knowing for a day


async def note_left(provider_id: str, model: str, rate: dict[str, str]) -> None:
    """What an answer's headers say is left of the model's tokens a minute."""
    try:
        limit = int(rate["x-ratelimit-limit-tokens"])
        left = int(rate["x-ratelimit-remaining-tokens"])
    except (KeyError, ValueError):
        return
    if limit > 0:
        await valkey().set(
            f"ai_left:{provider_id}:{model}",
            f"{limit}:{max(left, 0)}:{time.time():.1f}",
            ex=LEFT_FOR,
        )


def left_now(noted: str | bytes | None) -> tuple[int, int] | None:
    """(tokens left now, the limit a minute) from note_left; None: this model never said."""
    if not noted:
        return None
    limit, left, at = (noted.decode() if isinstance(noted, bytes) else noted).split(":")
    back = int(limit) / 60 * max(time.time() - float(at), 0)
    return min(int(limit), int(int(left) + back)), int(limit)


SLOW_MAX = 3600


async def mark_slow(provider_id: str, model: str, seconds: int) -> None:
    """P177a: too slow for a waiting person just now (see gateway.SLOW_REST).

    P212c (live, 14 days to 22 Dec: 25 of 25 chats waited for a model that never started in
    time): each time in a row it is passed over four times longer, up to an hour, so a model
    that stays slow costs one person a wait, not everyone. Its next good answer ends that."""
    key = f"ai_slow_row:{provider_id}:{model}"
    row = int(await valkey().incr(key))
    await valkey().expire(key, 86400)
    rest = min(seconds * 4 ** min(row - 1, 6), max(seconds, SLOW_MAX))
    await valkey().set(f"ai_slow:{provider_id}:{model}", "1", ex=rest)


# P212c: how fast a model on the group's own server reads (tokens a second), as measured in the
# last quarter of an hour (gateway._measure); at most one measure in five minutes.
READS_FOR = 900
MEASURE_EVERY = 300


async def reads(provider_id: str, model: str) -> float:
    """0: not measured lately."""
    return float(await valkey().get(f"ai_reads:{provider_id}:{model}") or 0)


async def note_reads(provider_id: str, model: str, tokens_per_second: float) -> None:
    await valkey().set(f"ai_reads:{provider_id}:{model}", f"{tokens_per_second:.1f}", ex=READS_FOR)


async def may_measure(provider_id: str, model: str) -> bool:
    return bool(
        await valkey().set(f"ai_reads_try:{provider_id}:{model}", "1", ex=MEASURE_EVERY, nx=True)
    )


async def clear_slow(provider_id: str, model: str) -> None:
    """It answered a waiting person in time."""
    await valkey().delete(f"ai_slow_row:{provider_id}:{model}")


async def is_slow(provider_id: str, model: str) -> bool:
    return bool(await valkey().exists(f"ai_slow:{provider_id}:{model}"))


@dataclass(frozen=True)
class MemberState:
    cooling: int = 0  # seconds the provider rests
    model_cooling: int = 0  # seconds this model rests (P29)
    quirks: frozenset[str] = frozenset()
    reasoning: bool = False
    left: tuple[int, int] | None = None  # P217: tokens left now, and the limit a minute
    stand_in: str = ""  # P217: the model that lately answered in its name


async def member_state(provider_id: str, model: str) -> MemberState:
    """P148c: cooling_for, model_cooling_for, quirks and is_reasoning in one round trip (the
    gateway asked them one by one before every model call)."""
    pipe = valkey().pipeline(transaction=False)
    pipe.ttl(f"ai_cooldown:{provider_id}")
    pipe.ttl(f"ai_cooldown:{provider_id}:{model}")
    pipe.smembers(f"ai_quirks:{provider_id}:{model}")
    pipe.exists(f"ai_reasoning:{provider_id}:{model}")
    pipe.get(f"ai_left:{provider_id}:{model}")
    pipe.get(f"ai_stand_in:{provider_id}:{model}")
    cool, model_cool, found, reasoning, left, other = await pipe.execute()
    return MemberState(
        cooling=max(int(cool), 0),
        model_cooling=max(int(model_cool), 0),
        quirks=frozenset(x.decode() if isinstance(x, bytes) else str(x) for x in found or set()),
        reasoning=bool(reasoning),
        left=left_now(left),
        stand_in=other.decode() if isinstance(other, bytes) else str(other or ""),
    )


async def cooling_many(members: list[tuple[str, str]]) -> list[tuple[int, int]]:
    """(provider rest, model rest) in seconds for each (provider id, model), in one round
    trip."""
    if not members:
        return []
    pipe = valkey().pipeline(transaction=False)
    for provider_id, model in members:
        pipe.ttl(f"ai_cooldown:{provider_id}")
        pipe.ttl(f"ai_cooldown:{provider_id}:{model}")
    got = await pipe.execute()
    return [(max(int(got[i]), 0), max(int(got[i + 1]), 0)) for i in range(0, len(got), 2)]


# ---------------------------------------------------------------- P155 busy models
#
# How many answers each model on the group's own AI servers is writing right now (across the
# api, worker and Prima containers), so the gateway sends new work to a free model instead of
# queueing it behind a busy one. A counter per model in Valkey; it expires on its own if a
# process dies mid-call.
BUSY_TTL = 900


def _busy_key(provider_id: str, model: str) -> str:
    return f"ai_busy:{provider_id}:{model}"


async def busy_start(provider_id: str, model: str) -> None:
    try:
        pipe = valkey().pipeline(transaction=False)
        pipe.incr(_busy_key(provider_id, model))
        pipe.expire(_busy_key(provider_id, model), BUSY_TTL)
        await pipe.execute()
    except Exception:  # noqa: BLE001 - no Valkey: no busy count, the call still runs
        return


async def busy_end(provider_id: str, model: str) -> None:
    try:
        left = await valkey().decr(_busy_key(provider_id, model))
        if int(left) <= 0:
            await valkey().delete(_busy_key(provider_id, model))
    except Exception:  # noqa: BLE001 - no Valkey: nothing was counted
        return


async def busy_of(provider_id: str, model: str) -> int:
    try:
        return max(int(await valkey().get(_busy_key(provider_id, model)) or 0), 0)
    except Exception:  # noqa: BLE001
        return 0


async def is_reasoning(provider_id: str, model: str) -> bool:
    return bool(await valkey().exists(f"ai_reasoning:{provider_id}:{model}"))


async def quirks(provider_id: str, model: str) -> frozenset[str]:
    found = await valkey().smembers(f"ai_quirks:{provider_id}:{model}") or set()
    return frozenset(x.decode() if isinstance(x, bytes) else str(x) for x in found)


async def remember_quirks(provider_id: str, model: str, found: frozenset[str]) -> None:
    if found:
        key = f"ai_quirks:{provider_id}:{model}"
        await valkey().sadd(key, *found)
        await valkey().expire(key, 30 * 86400)


async def remember_reasoning(provider_id: str, model: str) -> None:
    await valkey().set(f"ai_reasoning:{provider_id}:{model}", "1", ex=7 * 86400)


async def upsert_models(
    db: AsyncSession, provider: AIProvider, models: list[dict[str, Any]]
) -> tuple[int, int]:
    """Merge a fresh /models listing. Returns (added, now_stale)."""
    now = datetime.now(UTC)
    existing = {
        m.model_id: m
        for m in (await db.scalars(select(AIModel).where(AIModel.provider_id == provider.id))).all()
    }
    seen, added = set(), 0
    for m in models:
        if m["id"] in seen:  # P97: Azure AI Foundry lists some models twice; one row each
            continue
        seen.add(m["id"])
        row = existing.get(m["id"])
        if row is None:
            caps: dict[str, Any] = {}
            if "embed" in m["id"].lower():
                caps["embed"] = True
            db.add(
                AIModel(
                    workspace_id=provider.workspace_id,
                    provider_id=provider.id,
                    model_id=m["id"],
                    context_window=m.get("context_window"),
                    caps=caps,
                    last_seen_at=now,
                )
            )
            added += 1
        else:
            row.stale = False
            row.last_seen_at = now
            if m.get("context_window"):
                row.context_window = m["context_window"]
    stale = 0
    for mid, row in existing.items():
        if mid not in seen and not row.stale:
            row.stale = True
            stale += 1
    return added, stale
