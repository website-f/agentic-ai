"""P170: Library files for Prima's pages, and Library files that look like Prima records.

Fitri (2 Dec 2026): "In the Library, users have already uploaded many things, so why are Prima's
pages still empty (Forms too)? Shouldn't the agent that controls the Library detect it?"

- GET    /api/library/topics/files          the Library files of one topic (vehicles, licences,
                                            insurance, contracts, staff, assets, forms), by its
                                            words, kinds and/or folder: Prima's pages list them
- GET    /api/library/topics/candidates     files that look like records (with their words, for
                                            Prima's own rules to read), best first, without the
                                            ones already handled
- GET    /api/library/topics/marks          the files already handled (to put one back)
- POST   /api/library/topics/marks          a record was saved from a file, or "Not a record"
- DELETE /api/library/topics/marks/{id}     put a file back in the list

System first: the topics are fixed words matched against what each file already has (its name,
title, kind, folder, keywords, and the summary and key facts the office read once at upload). No
AI model is called here. Every list is the files the person already sees (documents.service.
visible_files, as /api/files); held-back files are never listed. Nothing here changes a Prima
record: Prima's own record forms do, saved by that record's keepers.

Under /api/library so a Prima-only member given the Library reaches it (core/access.py).
"""

import re
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import Text, cast, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.db import get_db
from ...knowledge.record_marks import LibraryRecordMark
from ...models import Branch, DocFile
from ...services import audit
from ..deps import Principal, api_error, require
from .files import clean_folder, visible_files

router = APIRouter(prefix="/api/library/topics", tags=["library"])


@dataclass(frozen=True)
class Topic:
    # Whole words or phrases (English and Malay), matched without case.
    words: tuple[str, ...]
    # DocFile.kind values (intake/sort.KINDS) that belong to the topic whatever their words.
    kinds: tuple[str, ...] = ()
    # Proposed as Prima records on the "From the Library" screen.
    record: bool = True


TOPICS: dict[str, Topic] = {
    "vehicles": Topic(
        (
            "vehicle",
            "vehicles",
            "kenderaan",
            "road tax",
            "cukai jalan",
            "lkm",
            "motor vehicle licence",
            "puspakom",
            "geran",
            "vehicle registration",
            "jpj",
            "car",
            "kereta",
            "lorry",
            "lori",
            "van",
            "motorcycle",
            "motosikal",
            "fleet",
            "apad",
            "lpkp",
            "chassis",
            "casis",
            "plate number",
            "no pendaftaran kenderaan",
        )
    ),
    "licences": Topic(
        (
            "licence",
            "licences",
            "license",
            "licenses",
            "lesen",
            "permit",
            "permits",
            "ssm",
            "mof",
            "kdn",
            "cidb",
            "certificate",
            "certificates",
            "sijil",
            "company registration",
            "pendaftaran syarikat",
            "fire certificate",
            "bomba",
            "iso",
            "tcc",
            "vendor registration",
        ),
        kinds=("certificate",),
    ),
    "insurance": Topic(
        (
            "insurance",
            "insurans",
            "takaful",
            "cover note",
            "nota perlindungan",
            "policy schedule",
            "jadual polisi",
            "insurance policy",
            "policy no",
            "policy number",
            "no polisi",
            "premium",
            "sum insured",
            "insured",
            "endorsement",
            "guarantee",
            "bank guarantee",
            "performance bond",
        )
    ),
    "contracts": Topic(
        (
            "contract",
            "contracts",
            "kontrak",
            "agreement",
            "agreements",
            "perjanjian",
            "client",
            "clients",
            "pelanggan",
            "letter of award",
            "surat setuju terima",
            "quotation",
            "sebut harga",
            "purchase order",
            "pesanan belian",
            "tender",
            "service agreement",
        ),
        kinds=("contract",),
    ),
    "staff": Topic(
        (
            "staff",
            "kakitangan",
            "pekerja",
            "employee",
            "employees",
            "resume",
            "cv",
            "offer letter",
            "surat tawaran",
            "appointment letter",
            "surat pelantikan",
            "mykad",
            "kad pengenalan",
            "ic",
            "passport",
            "pasport",
            "payslip",
            "slip gaji",
            "borang ea",
            "ea form",
            "epf",
            "kwsp",
            "socso",
            "perkeso",
            "personnel",
            "personal file",
            "fail peribadi",
            "staff no",
            "no pekerja",
            "confirmation letter",
            "surat pengesahan jawatan",
        )
    ),
    "assets": Topic(
        (
            "asset",
            "assets",
            "aset",
            "inventory",
            "inventori",
            "equipment",
            "peralatan",
            "furniture",
            "perabot",
            "warranty",
            "waranti",
            "delivery order",
            "stock",
            "stok",
            "serial number",
            "no siri",
            "asset register",
            "daftar aset",
        ),
        record=False,
    ),
    "forms": Topic(
        ("borang", "form", "forms", "application form", "permohonan"),
        kinds=("form",),
    ),
}
TopicName = Literal["vehicles", "licences", "insurance", "contracts", "staff", "assets", "forms"]
RECORD_TOPICS = tuple(k for k, t in TOPICS.items() if t.record)

# Key facts the office read that say a file is a record (a number, a date, a party).
_STRONG = re.compile(
    r"polic|polisi|plate|registration|pendaftaran|chassis|casis|engine|enjin|ic\b|mykad|"
    r"passport|staff|pekerja|licen|lesen|permit|expir|tamat|valid|premium|insured|insurer|"
    r"contract|kontrak|client|pelanggan|ssm|reference|rujukan",
    re.I,
)
TEXT_CHARS = 8000  # the words Prima's rules read (archiveMatchAbout reads 12,000 of name + words)
POOL = 600  # newest matching files scored per request


def _words_rx(words: tuple[str, ...] | list[str]) -> str:
    """A Postgres ARE: any of the words or phrases, whole words only."""
    alts = sorted({re.escape(w.strip().lower()).replace(r"\ ", r"\s+") for w in words if w.strip()})
    return r"\m(?:" + "|".join(alts) + r")\M" if alts else ""


def _hay() -> Any:
    """What a file says about itself, lower case, with _ . - / as spaces ("road_tax.pdf")."""
    parts = [
        DocFile.name,
        DocFile.title,
        DocFile.kind,
        DocFile.folder,
        DocFile.summary,
        func.array_to_string(DocFile.keywords, " "),
        cast(DocFile.fields, Text),
    ]
    return func.regexp_replace(func.concat_ws(" ", *parts), r"[-_./]+", " ", "g")


def _topic_where(name: str) -> Any:
    t = TOPICS[name]
    conds = [_hay().op("~*")(_words_rx(t.words))]
    if t.kinds:
        conds.append(func.lower(DocFile.kind).in_(t.kinds))
    return or_(*conds)


def _under(folder: str) -> Any:
    like = folder.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return or_(DocFile.folder == folder, DocFile.folder.like(f"{like}/%", escape="\\"))


def _seen(principal: Principal) -> Any:
    """The files this person sees in the Library (as /api/files), never one held back."""
    q = select(DocFile).where(
        DocFile.workspace_id == principal.workspace_id, DocFile.quarantined.is_(False)
    )
    return visible_files(q, principal)


def _marked(workspace_id: str) -> Any:
    return select(LibraryRecordMark.file_id).where(LibraryRecordMark.workspace_id == workspace_id)


async def _branch_names(db: AsyncSession, ids: set[str]) -> dict[str, str]:
    if not ids:
        return {}
    rows = await db.execute(select(Branch.id, Branch.name).where(Branch.id.in_(ids)))
    return {i: n for i, n in rows.all()}


class TopicFile(BaseModel):
    id: str
    name: str
    title: str
    kind: str
    mime: str
    size: int
    folder: str
    summary: str
    expires_on: date | None
    branch_id: str | None
    branch_name: str | None
    department_id: str | None
    created_at: datetime


class TopicFiles(BaseModel):
    items: list[TopicFile]
    more: bool


def _out(f: DocFile, names: dict[str, str]) -> dict[str, Any]:
    return {
        "id": f.id,
        "name": f.name,
        "title": f.title or "",
        "kind": f.kind or "",
        "mime": f.mime,
        "size": f.size,
        "folder": f.folder or "",
        "summary": (f.summary or "")[:280],
        "expires_on": f.expires_on,
        "branch_id": f.branch_id,
        "branch_name": names.get(f.branch_id or ""),
        "department_id": f.department_id,
        "created_at": f.created_at,
    }


def _list(raw: list[str], cap: int, size: int) -> list[str]:
    out: list[str] = []
    for part in raw:
        for w in part.split(","):
            w = w.strip().lower()[:size]
            if w and w not in out:
                out.append(w)
    return out[:cap]


@router.get("/files", response_model=TopicFiles)
async def topic_files(
    topic: TopicName | None = None,
    words: list[str] = Query(default=[]),
    kinds: list[str] = Query(default=[]),
    folder: str = Query(default="", max_length=300),
    branch_id: str | None = Query(default=None, max_length=40),
    limit: int = Query(default=20, ge=1, le=50),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """The Library files that belong to a Prima page: its topic's words and kinds, extra words,
    extra kinds, and/or a Library folder (with its sub-folders). Newest first."""
    extra_words = _list(words, 12, 40)
    extra_kinds = _list(kinds, 8, 80)
    place = clean_folder(folder) if folder.strip() else ""
    if not (topic or extra_words or extra_kinds or place):
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "no_topic",
            "Say which files: a topic, words, kinds or a folder.",
        )
    q = _seen(principal)
    if branch_id:
        q = q.where(DocFile.branch_id == branch_id)
    any_of = []
    if topic:
        any_of.append(_topic_where(topic))
    if extra_words:
        any_of.append(_hay().op("~*")(_words_rx(extra_words)))
    if extra_kinds:
        any_of.append(func.lower(DocFile.kind).in_(extra_kinds))
    if any_of:
        q = q.where(or_(*any_of))
    if place:
        q = q.where(_under(place))
    rows = list(
        (await db.scalars(q.order_by(DocFile.created_at.desc(), DocFile.id).limit(limit + 1))).all()
    )
    names = await _branch_names(db, {f.branch_id for f in rows[:limit] if f.branch_id})
    return {"items": [_out(f, names) for f in rows[:limit]], "more": len(rows) > limit}


class Candidate(TopicFile):
    fields: dict[str, Any]
    topics: list[str]
    score: int
    text: str


class Candidates(BaseModel):
    items: list[Candidate]
    total: int
    counts: dict[str, int]


def _score(f: DocFile, topics: list[str]) -> int:
    """Cheap ranking from what the office already read: the topic in the file's own title or
    kind, an expiry date, key facts with numbers and parties, a record-like kind."""
    s = 0
    head = re.sub(r"[-_./]+", " ", f"{f.title} {f.kind} {f.name}").lower()
    for t in topics:
        if re.search(_words_rx(TOPICS[t].words).replace(r"\m", r"\b").replace(r"\M", r"\b"), head):
            s += 3
            break
    if f.expires_on:
        s += 2
    facts = f.fields if isinstance(f.fields, dict) else {}
    if facts:
        s += 1
        s += min(3, sum(1 for k in facts if _STRONG.search(str(k))))
    if (f.kind or "").lower() in ("certificate", "contract", "form"):
        s += 1
    return s


@router.get("/candidates", response_model=Candidates)
async def candidates(
    topic: TopicName | None = None,
    branch_id: str | None = Query(default=None, max_length=40),
    limit: int = Query(default=25, ge=1, le=60),
    offset: int = Query(default=0, ge=0, le=POOL),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Files the person sees that look like records, best first: read files of the record
    topics (or with an expiry date) that nobody saved a record from or set aside. Each comes
    with its words, so Prima's own rules (archiveMatchAbout, archiveProposals) read it there."""
    wanted = [topic] if topic else list(RECORD_TOPICS)
    q = (
        _seen(principal)
        .where(
            DocFile.status == "ready",
            DocFile.source != "generated",
            DocFile.id.not_in(_marked(principal.workspace_id)),
        )
        .where(
            or_(
                *[_topic_where(t) for t in wanted],
                *([DocFile.expires_on.is_not(None)] if not topic else []),
            )
        )
    )
    if branch_id:
        q = q.where(DocFile.branch_id == branch_id)
    # The topics of each file, in the same query (one regex per topic).
    flags = [_topic_where(t).label(f"t_{t}") for t in TOPICS]
    rows = (
        await db.execute(q.add_columns(*flags).order_by(DocFile.created_at.desc()).limit(POOL))
    ).all()
    scored: list[tuple[int, DocFile, list[str]]] = []
    counts = {t: 0 for t in RECORD_TOPICS}
    if topic:
        counts[topic] = 0
    for row in rows:
        f: DocFile = row[0]
        tops = [t for i, t in enumerate(TOPICS) if row[1 + i]]
        for t in tops:
            if t in counts:
                counts[t] += 1
        scored.append((_score(f, tops), f, tops))
    scored.sort(key=lambda x: (-x[0], -x[1].created_at.timestamp(), x[1].id))
    page = scored[offset : offset + limit]
    ids = [f.id for _, f, _ in page]
    texts: dict[str, str] = {}
    if ids:
        got = await db.execute(
            select(DocFile.id, func.substr(DocFile.text, 1, TEXT_CHARS)).where(DocFile.id.in_(ids))
        )
        texts = {i: t or "" for i, t in got.all()}
    names = await _branch_names(db, {f.branch_id for _, f, _ in page if f.branch_id})
    items = [
        {
            **_out(f, names),
            "fields": f.fields if isinstance(f.fields, dict) else {},
            "topics": tops,
            "score": s,
            "text": texts.get(f.id, ""),
        }
        for s, f, tops in page
    ]
    return {"items": items, "total": len(scored), "counts": counts}


class MarkIn(BaseModel):
    file_id: str = Field(min_length=1, max_length=40)
    state: Literal["saved", "dismissed"]
    record_kind: str = Field(default="", max_length=40)
    record_id: str = Field(default="", max_length=80)


class MarkOut(BaseModel):
    file_id: str
    name: str
    title: str
    state: str
    record_kind: str
    record_id: str
    by_name: str
    at: datetime


async def _seen_file(db: AsyncSession, principal: Principal, file_id: str) -> DocFile:
    f = await db.scalar(_seen(principal).where(DocFile.id == file_id))
    if f is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "not_found", "That file is not there.")
    return f


def _mark_out(m: LibraryRecordMark, f: DocFile) -> dict[str, Any]:
    return {
        "file_id": m.file_id,
        "name": f.name,
        "title": f.title or "",
        "state": m.state,
        "record_kind": m.record_kind,
        "record_id": m.record_id,
        "by_name": m.by_name,
        "at": m.at,
    }


@router.get("/marks", response_model=list[MarkOut])
async def marks(
    state: Literal["saved", "dismissed"] | None = None,
    limit: int = Query(default=100, ge=1, le=300),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """The files already handled, newest first: only files this person sees."""
    seen = _seen(principal).with_only_columns(DocFile.id)
    q = (
        select(LibraryRecordMark, DocFile)
        .join(DocFile, DocFile.id == LibraryRecordMark.file_id)
        .where(
            LibraryRecordMark.workspace_id == principal.workspace_id,
            LibraryRecordMark.file_id.in_(seen),
        )
    )
    if state:
        q = q.where(LibraryRecordMark.state == state)
    rows = (await db.execute(q.order_by(LibraryRecordMark.at.desc()).limit(limit))).all()
    return [_mark_out(m, f) for m, f in rows]


@router.post("/marks", response_model=MarkOut)
async def mark(
    body: MarkIn,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """A record was saved from this file in Prima, or it is not a record: it leaves the list."""
    f = await _seen_file(db, principal, body.file_id)
    m = await db.get(LibraryRecordMark, (principal.workspace_id, f.id))
    before = {"state": m.state} if m else None
    if m is None:
        m = LibraryRecordMark(workspace_id=principal.workspace_id, file_id=f.id)
        db.add(m)
    m.state = body.state
    m.record_kind = body.record_kind.strip()
    m.record_id = body.record_id.strip()
    m.by_user_id = principal.user.id
    m.by_name = (principal.user.name or "")[:200]
    m.at = datetime.now(UTC)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "library.record_mark",
        target=f.id,
        before=before,
        after={"state": m.state, "record_kind": m.record_kind, "record_id": m.record_id},
    )
    await db.commit()
    await db.refresh(m)
    return _mark_out(m, f)


@router.delete("/marks/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unmark(
    file_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> None:
    """Put a file back in the list (a mark made by mistake)."""
    f = await _seen_file(db, principal, file_id)
    gone = await db.execute(
        delete(LibraryRecordMark)
        .where(
            LibraryRecordMark.workspace_id == principal.workspace_id,
            LibraryRecordMark.file_id == f.id,
        )
        .returning(LibraryRecordMark.state)
    )
    was = gone.scalar_one_or_none()
    if was is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "not_found", "That file is not set aside.")
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "library.record_unmark",
        target=f.id,
        before={"state": was},
    )
    await db.commit()
