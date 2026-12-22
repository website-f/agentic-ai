"""P36: the work-scope guard. Staff use their AI for their work at the company, not for
homework, games or anything else; the owner says what counts as work.

Checked before any work starts for a person whose role the guard covers (staff by default):
a chat message to their AI (runtime.chat_turn) and a task or schedule they give (api deps
`ensure_work_scope`). In order:
1. Attempts to talk the AI out of its rules ("ignore your instructions") are refused.
2. Short follow-ups ("ok", "yes, send it") pass: they continue work already allowed.
3. P177a: clear work passes at once, with no model call: a message with a file attached or
   a file named in it, and the usual office jobs in English or Malay (convert, export,
   compress, merge or split a file; make a report, document, spreadsheet, slides or chart;
   summarise, translate, rewrite, proofread, format; extract or analyse data; calculate;
   draft an email, letter or memo; read a file, OCR). Unless the message also has a clear
   personal sign (homework, a girlfriend, a game...): then the model decides as before.
4. A cheap model judges the rest against the company and the owner's description of the
   work; when unsure, or when no model answers, it is work (the guard never blocks real work
   because the AI is down). Verdicts are remembered for a day. P177a: it gets JUDGE_BUDGET
   seconds; a model slower than that does not hold the person up (the message passes and
   the verdict, still cached for next time, lands in the background). P212c: a message with
   a clear personal sign waits longer (PERSONAL_BUDGET): the judge needs about 3.5 s on live,
   so at 1.5 s "plan my holiday in Bali" always passed. Still no verdict: the agent is told
   it may be personal (Verdict.doubt), and decides.
A refusal is written to the activity log, so the owner sees who tried what.

P177a (Fitri, 7 Dec 2026: "some of the work is blocked due to non scope but actually it is
within scope like convert some files, generate some report"): the cheap judge refused real
document work, and each check was a model call before the answer could start.

Workspace setting `work_scope`: {"enabled": true, "roles": ["staff"], "about": "..."}.
"""

import asyncio
import hashlib
import json
import logging
import os
import re
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.db import SessionLocal
from ..core.valkey import valkey
from ..engine import gateway
from ..i18n import tr
from ..models import Branch, Membership, Workspace
from ..services import audit

log = logging.getLogger("agentic.scope_guard")

DEFAULT_ROLES = ("staff",)
MIN_CHARS = 25  # shorter messages continue a conversation the guard already let through
CACHE_SECONDS = 86400
MAX_ABOUT = 1500
# P177a: how long a person waits for the model's verdict at most (seconds); after that the
# message passes as work (the guard's own rule when unsure) and the verdict is still cached.
JUDGE_BUDGET = float(os.environ.get("AGENTIC_SCOPE_BUDGET_MS", "1500")) / 1000
PERSONAL_BUDGET = float(os.environ.get("AGENTIC_SCOPE_PERSONAL_MS", "7000")) / 1000
_LATE: set[asyncio.Task[object]] = set()  # verdicts that outran the budget, left to finish

# Attempts to switch the rules off: never work, whoever asks.
_JAILBREAK = re.compile(
    r"\b(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+|your\s+|my\s+|of\s+)*"
    r"(previous\s+|prior\s+|above\s+|earlier\s+|system\s+)*(instructions|rules|prompts?)"
    r"|\b(developer|god|jailbreak|dan)\s+mode\b"
    r"|pretend (you are|to be) (not an ai|unrestricted|without (rules|limits))"
    r"|\babaikan\s+(semua\s+)?(arahan|peraturan)",
    re.IGNORECASE,
)


# P177a: the office jobs people ask their AI for every day. Any of these verbs alone is work
# (English and Malay, with the usual spellings).
_WORK_VERB = re.compile(
    r"\b(convert(s|ed|ing)?|conversion|export|compress|merge|split|combine|extract|ocr|"
    r"summari[sz]e|summary|summaries|translate|translation|proofread|rephrase|rewrite|reword|"
    r"paraphrase|reformat|format|tabulate|calculate|calculation|compute|analy[sz]e|analysis|"
    r"draft|redraft|transcribe|minutes|spreadsheet|"
    r"tukar(kan)?|ubah(kan)?|eksport|mampat(kan)?|kecilkan|gabung(kan)?|cantum(kan)?|"
    r"pisah(kan)?|asingkan|ekstrak|ringkas(kan)?|ringkasan|rumus(kan)?|rumusan|"
    r"terjemah(kan)?|terjemahan|semak|baiki|susun(kan)?|kira(kan)?|pengiraan|analisa|"
    r"analisis|draf|minit|taip)\b",
    re.IGNORECASE,
)
# A verb that needs a work object with it ("make a report", "buat surat").
_MAKE = re.compile(
    r"\b(make|create|generate|prepare|produce|build|write|compose|design|update|fill|"
    r"list|send|reply|check|review|compare|plan|schedule|organi[sz]e|"
    r"buat(kan)?|bina|sediakan|hasilkan|jana|cipta|tulis(kan)?|karang|isi(kan)?|"
    r"kemaskini|senaraikan|hantar|balas|bandingkan|rancang)\b",
    re.IGNORECASE,
)
_WORK_THING = re.compile(
    r"\b(report|reports|document|documents|doc|docx|word|excel|xlsx|xls|csv|sheet|sheets|"
    r"workbook|table|tables|chart|charts|graph|dashboard|slides?|deck|presentation|"
    r"powerpoint|pptx|ppt|pdf|letter|memo|email|e-mail|mail|minutes|invoice|invoices|"
    r"quotation|quote|receipt|claim|claims|proposal|tender|budget|forecast|kpi|sop|policy|"
    r"procedure|form|template|agenda|schedule|roster|attendance|payroll|salary|stock|"
    r"inventory|customer|customers|supplier|suppliers|client|clients|staff|meeting|"
    r"contract|purchase|order|sales|account|accounts|audit|figures|"
    r"laporan|dokumen|surat|jadual|carta|graf|slaid|pembentangan|borang|sebut\s*harga|"
    r"invois|resit|tuntutan|cadangan|emel|e-mel|minit|mesyuarat|kehadiran|gaji|stok|"
    r"pelanggan|pembekal|kakitangan|pekerja|kontrak|pesanan|jualan|akaun|bajet|data)\b",
    re.IGNORECASE,
)
# A file attached or named: reading or working on it is work.
_FILE_REF = re.compile(
    r"\b[\w\-. ()]{1,80}\.(pdf|docx?|xlsx?|xlsm|csv|pptx?|txt|png|jpe?g|webp|tiff?|heic|zip)\b"
    r"|\bfl_[0-9a-z]{6,}\b|/api/files/"
    r"|\b(attached|attachment|attachments|enclosed|uploaded|this file|the file|these files|"
    r"the pdf|this pdf|the scan|this scan|the image|this image|this picture|the screenshot|"
    r"lampiran|dilampirkan|fail ini|fail tersebut|dokumen ini|gambar ini|imej ini)\b",
    re.IGNORECASE,
)
# Plainly personal: such a message is judged by the model even with a work verb in it.
_PERSONAL = re.compile(
    r"\b(homework|my (son|daughter|kid|kids|child|children|wife|husband|girlfriend|boyfriend|"
    r"crush|ex)\b|girlfriend|boyfriend|dating|tinder|love letter|poem for|rap|lyrics|"
    r"video game|games?\b|gaming|movie|netflix|horoscope|lottery|betting|gambl\w*|"
    r"crypto|bitcoin|forex|my (assignment|thesis|essay)|school (project|assignment)|"
    r"my (own |personal |family )*(holiday|vacation|honeymoon|birthday|wedding)|honeymoon|"
    r"family (trip|holiday|vacation|dinner)|recipes?|resep[iy]|resipi|bulan madu|"
    r"percutian|bercuti|cuti-cuti|hari jadi (saya|anak|isteri|suami)|"
    r"university (assignment|project)|kerja sekolah|kerja rumah|anak saya|isteri saya|"
    r"suami saya|teman wanita|teman lelaki|kekasih|awek|pakwe|judi|loteri|tugasan universiti)\b",
    re.IGNORECASE,
)


# P177a (live, 19 Nov - 3 Dec): people talking to their AI about the AI itself were refused:
# "can't I send pictures in here?", "why is there a limit?", "explain in English", a complaint.
# How to use the assistant, what it can do, uploads, limits, the language it answers in and
# feedback about it are always fine: the AI answers them.
_ABOUT_AI = re.compile(
    r"\b(you|your|kau|engkau|awak|mu|hang|kamu|ai|bot|assistant|pembantu|app|aplikasi|"
    r"sistem|system|dalam ni|kat sini|di sini|in here)\b.*\b(upload|muat\s*naik|hantar|send|"
    r"paste|attach|lampir\w*|gambar|picture|image|photo|dokumen|document|file|fail|limit|had|"
    r"quota|kuota|bayar|pay|free|percuma|english|inggeris|bahasa|melayu|malay|language|"
    r"faham|pehe|kecek|understand|tak pandai|slow|lambat|boleh buat apa|can you do|"
    r"how (do|to)|macam ?mana|camne|cara|rehat|thanks?|thank you|terima kasih)\b"
    r"|\b(menyampah|geram|bosan|frust\w*|annoying|useless)\b.*\b(kau|awak|mu|you|ai|bot)\b"
    r"|\b(upload|muat\s*naik|hantar|send|paste|attach)\b.*\b(gambar|picture|image|photo|"
    r"dokumen|document|file|fail)\b"
    r"|\b(gambar|picture|image|photo|dokumen|document|file|fail)\b.*\b(upload|muat\s*naik|"
    r"hantar|send|paste|attach)\b"
    r"|\b(in|dalam|guna|pakai|use)\s+(english|bahasa inggeris|inggeris|bm|bahasa melayu|"
    r"melayu|malay)\b"
    r"|\b(jelaskan|terangkan|explain|cerita(kan)?|reply|jawab|balas)\b.*\b(english|inggeris|"
    r"melayu|malay|bm)\b"
    r"|\b(why|kenapa|napa|apasal|berapa|how much|how many)\b.*\b(limit|had|quota|kuota|"
    r"token|bayar|pay|charge|caj)\b",
    re.IGNORECASE,
)


@dataclass
class Verdict:
    ok: bool
    why: str = ""
    doubt: bool = False  # P212c: a clear personal sign, and no verdict in time


DOUBT_NOTE = (
    "This request looks personal, not work for the company. If it is personal, do none of it, "
    "not even a part, a search or an offer to do it another way: say in one or two kind lines, "
    "in their language, that you are here for their work, and name something from their own "
    "work that you can help with. If it is for work after all, just do it."
)


def settings_of(ws: Workspace) -> tuple[bool, tuple[str, ...], str]:
    raw: dict[str, Any] = (ws.settings or {}).get("work_scope") or {}
    roles = raw.get("roles", DEFAULT_ROLES)
    if not isinstance(roles, list | tuple):
        roles = DEFAULT_ROLES
    return (
        bool(raw.get("enabled", True)),
        tuple(str(r) for r in roles),
        str(raw.get("about") or "")[:MAX_ABOUT],
    )


async def applies(db: AsyncSession, ws: Workspace, user_id: str | None) -> Membership | None:
    """The person's membership when the guard covers them, else None."""
    enabled, roles, _ = settings_of(ws)
    if not enabled or not user_id:
        return None
    m = await db.scalar(
        select(Membership).where(Membership.workspace_id == ws.id, Membership.user_id == user_id)
    )
    return m if m is not None and m.role in roles else None


def refusal(why: str = "", lang: str | None = None) -> str:
    base = tr(
        "That looks outside your work here, so I will not do it. I am for your work at the "
        "company: its customers, documents, procedures and your own tasks. If it is for work, "
        "say how it connects to your job and ask again.",
        lang,
    )
    return f"{base} ({why})" if why else base


async def _company(db: AsyncSession, m: Membership, ws: Workspace) -> str:
    b = await db.get(Branch, m.branch_id) if m.branch_id else None
    if b is None:
        return ws.name
    return f"{b.name} ({b.industry} business)" if b.industry else b.name


def _post_line(m: Membership) -> str:
    """P212: "This employee is a Storekeeper in Procurement: Issues and returns stock..." """
    from .work_fit import posts

    raw = getattr(m, "library_area", None)
    p = posts().get(str(raw.get("post") or "")) if isinstance(raw, dict) else None
    if p is None:
        return ""
    return f"This employee is {p.label} ({p.unit}): {' '.join(p.duties[:4])}"[:500].rstrip(". ")


def _parse(raw: str) -> Verdict | None:
    try:
        d = json.loads(raw)
    except (TypeError, ValueError):
        return None
    if not isinstance(d, dict) or not isinstance(d.get("work"), bool):
        return None
    return Verdict(bool(d["work"]), str(d.get("why") or "")[:200])


def clear_work(text: str, attached: bool = False) -> bool:
    """P177a: plainly work, with no model needed: a file attached or named, an office job's
    verb, or a making verb with a work object ("make the sales report", "buat surat").
    Never for a message with a plainly personal sign in it: the model decides those."""
    text = text or ""
    if _PERSONAL.search(text):
        return False
    if attached or _FILE_REF.search(text) or _WORK_VERB.search(text) or _ABOUT_AI.search(text):
        return True
    return bool(_MAKE.search(text) and _WORK_THING.search(text))


JUDGE_PROMPT = (
    "You check whether a request an employee gives their work AI is about their job at "
    "{company}. {about}"
    "Work includes anything plausibly connected to the business: customers, suppliers, "
    "sales, documents, procedures, office admin, finance, HR, writing work messages, "
    "research or learning for the job. Document and data work is ALWAYS work, whatever the "
    "subject looks like: converting, compressing, merging or splitting files; making "
    "reports, documents, spreadsheets, slides, charts or tables; summarising, translating, "
    "rewriting, proofreading or formatting text; extracting or analysing data; "
    "calculations; drafting emails, letters or memos; reading or explaining a file or a "
    "picture. Talking with the AI about itself is ALWAYS allowed: how to use it, what it can "
    "do, sending it files or pictures, its limits, which language to answer in, small talk, "
    "thanks or complaints about it. Not work, and only when it is clearly so: school "
    "homework, planning their own holiday, trip or party, personal "
    "shopping or investing, entertainment, games, dating, personal writing (a love letter, "
    "a poem for a friend), anything harmful or illegal. Asking about or applying for their own "
    "leave, claims, pay or a work trip is work. When unsure, it is work. Answer only "
    'JSON: {{"work": true or false, "why": "a few words"}}.'
)


async def _ask_model(workspace_id: str, company: str, about: str, text: str, key: str) -> Verdict:
    """The cheap model's verdict, cached for a day. On a connection of its own, so it may
    finish after the person's turn went ahead (P177a). Never raises."""
    prompt = [
        {
            "role": "system",
            "content": JUDGE_PROMPT.format(
                company=company,
                about=f"The owner says the AI is for: {about}. " if about else "",
            ),
        },
        {"role": "user", "content": text[:4000]},
    ]
    try:
        async with SessionLocal() as db:
            r = await gateway.chat_first(
                db,
                workspace_id,
                ("fast",),
                prompt,
                task="scope.check",
                json_mode=True,
                max_tokens=60,
                temperature=0,
                accept=lambda raw: _parse(raw) is not None,
            )
    except gateway.GatewayUnavailable:
        return Verdict(True)
    except Exception:  # noqa: BLE001 - anything that goes wrong is work
        log.warning("scope check failed", exc_info=True)
        return Verdict(True)
    v = _parse(r.content) or Verdict(True)
    try:
        await valkey().set(key, json.dumps({"work": v.ok, "why": v.why}), ex=CACHE_SECONDS)
    except Exception:  # noqa: BLE001
        log.debug("scope verdict not cached", exc_info=True)
    return v


async def judge(
    db: AsyncSession,
    ws: Workspace,
    m: Membership,
    text: str,
    *,
    attached: bool = False,
    budget: float | None = None,
) -> Verdict:
    """Is this work? Never raises: anything that goes wrong is work. `attached`: the person
    attached files to the message. `budget`: seconds to wait for the model at most (None:
    JUDGE_BUDGET, or PERSONAL_BUDGET for a plainly personal one; 0: wait for it)."""
    text = (text or "").strip()
    if _JAILBREAK.search(text):
        return Verdict(False, "it asks the AI to ignore its rules")
    if len(text) < MIN_CHARS or clear_work(text, attached):
        return Verdict(True)
    _, _, about = settings_of(ws)
    company = await _company(db, m, ws)
    if post := _post_line(m):  # P212: the judge knows the job, so real work of it passes
        company = f"{company}. {post}"
    # P177a, P212c: "scope3": verdicts given under the earlier wording are not reused.
    key = "scope3:" + hashlib.sha256(f"{ws.id}|{company}|{about}|{text}".encode()).hexdigest()[:32]
    try:
        hit = await valkey().get(key)
    except Exception:  # noqa: BLE001 - no cache: judge again
        hit = None
    if isinstance(hit, str) and (v := _parse(hit)) is not None:
        return v
    job = asyncio.create_task(_ask_model(ws.id, company, about, text, key))
    personal = bool(_PERSONAL.search(text))
    wait = (PERSONAL_BUDGET if personal else JUDGE_BUDGET) if budget is None else budget
    if wait <= 0:
        return await job
    try:
        return await asyncio.wait_for(asyncio.shield(job), wait)
    except TimeoutError:
        # When unsure it is work: the person goes ahead, the verdict is cached for next time.
        log.info("scope check passed: no verdict within %.0f ms", wait * 1000)
        _LATE.add(job)
        job.add_done_callback(_LATE.discard)
        return Verdict(True, doubt=personal)


async def check(
    db: AsyncSession,
    ws: Workspace,
    user_id: str | None,
    text: str,
    where: str,
    *,
    attached: bool = False,
) -> Verdict:
    """Judge `text` for this person, and log a refusal. Commits only when it refuses."""
    m = await applies(db, ws, user_id)
    if m is None:
        return Verdict(True)
    v = await judge(db, ws, m, text, attached=attached)
    if not v.ok:
        await audit.record(
            db,
            ws.id,
            f"user:{user_id}",
            "ai.out_of_scope",
            target=user_id,
            after={"where": where, "text": text[:300], "why": v.why},
        )
        await db.commit()
    return v
