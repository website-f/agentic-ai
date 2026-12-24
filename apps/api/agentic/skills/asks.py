"""P217: how people ask for each skill, so a request brings the right one with it.

A request was only compared with a skill's one-line description. Out of 46 everyday requests
(Malay and English) 24 brought the right skill and most Malay ones brought none, so the office's
procedures were hardly ever used. Here each built-in skill has a few ways people ask for it; a
request is compared with those too (its meaning, by the local embedding: no model call, no
cost), and with the words that belong to one skill. Now 45 of those 46 bring the right skill
first, and 78 of 80 others written to check it (casual Malay too); one of 23 messages that need
no skill brings one. Every skill also learns: the title of a task that used it and was accepted
becomes one more way to ask for it (`learned`), so the matching gets better with use.
"""

import asyncio
import logging
import re
import time
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..brain import embed
from ..models import Skill, SkillUse, Task

log = logging.getLogger("agentic.skills.asks")

# Words that point to one skill, in Malay and English. Alone they decide nothing: they lift a
# request that is already near in meaning (WORDS_WORTH), so "poster for the blood donation day"
# finds the poster skill although nothing about blood donation was ever written there.
WORDS: dict[str, str] = {
    "compare-quotes": r"(?:compar\w*|banding\w*|which|best|cheap\w*|murah).{0,60}"
    r"(?:quot\w*|vendors?|suppliers?|sebut\s*harga|pembekal)|(?:quot\w*|sebut\s*harga).{0,60}"
    r"(?:compar\w*|banding\w*)",
    "meeting-notes": r"action\s+items?|nota\s+mesyuarat|meeting\s+notes",
    "meeting-minutes": r"minutes\s+(?:of|for|from)|(?:meeting|the)\s+minutes|minit\s+mesyuarat",
    "cash-flow-forecast": r"cash\s*flow|aliran\s+tunai|(?:forecast|project|unjur\w*).{0,40}"
    r"(?:cash|money|duit|tunai|wang)|in\s+the\s+bank\s+by",
    "budget-variance": r"budget|bajet|belanjawan",
    "debtor-ageing": r"age?ing|penghutang|umur\s+hutang",
    "pricing-margin-check": r"margins?|mark\s*up|untung",
    "financing-comparison": r"(?:loan|financing|hire\s+purchase|pinjaman|sewa\s+beli)",
    "write-business-letter": r"letters?|surat",
    "draft-document": r"draft|draf",
    "designed-documents": r"(?:make|issue|prepare|create|buat\w*|sediakan|keluarkan)\s+"
    r"(?:a|an|the)?\s*(?:quotation|invoice|delivery\s+order|purchase\s+order|sebut\s*harga|invois|"
    r"pesanan\s+belian)",
    "file-documents": r"(?:file|simpan)\s+(?:this|these|it|them|dokumen|fail|resit)",
    "organize-library": r"(?:organi[sz]e|arrange|sort|tidy|susun\w*|kemas\w*).{0,40}"
    r"(?:files?|folders?|library|documents|fail|dokumen|perpustakaan)",
    "compile-document-pack": r"(?:combine|compile|merge|join|gabung\w*|cantum\w*).{0,50}"
    r"(?:pdfs?|files?|dokumen|fail|one|satu)",
    "summarise-document": r"summar\w+|ringkas\w*|key\s+points|isi\s+(?:penting|kandungan)|"
    r"rumus\w*",
    "reply-to-customer": r"(?:reply|answer|respond|write\s+back|balas\w*|jawab).{0,60}"
    r"(?:customers?|clients?|pelanggan|klien|supplier|pembekal)|(?:customers?|clients?|pelanggan|klien).{0,80}"
    r"(?:reply|write\s+back|respond|balas\w*)",
    "expense-claim": r"expenses?\s+claim|claim\s+form|borang\s+tuntutan",
    "staff-onboarding-file": r"onboard\w*|new\s+(?:employee|staff|starter|hire)|pekerja\s+baru|"
    r"staf\s+baru",
    "proofread-document": r"proof\s*read\w*|spelling|grammar|typos?|ejaan|tatabahasa|my\s+english",
    "tender-document-check": r"tender.{0,60}(?:check|complete|lengkap|requirements?)|"
    r"(?:check|semak).{0,40}tender",
    "eperolehan-tender": r"e-?perolehan",
    "weekly-status-report": r"(?:weekly|mingguan).{0,30}(?:status|update|kerja)",
    "research-brief": r"research|kaji\w*|selidik\w*|(?:on|from)\s+the\s+(?:web|internet)|"
    r"di\s+internet",
    "clean-spreadsheet": r"duplicates?|blank\s+rows|clean\s+(?:it|up|this)|bersihkan|"
    r"(?:data|senarai)\s+(?:yang\s+)?bersepah",
    "data-summary": r"(?:analy[sz]e|total|trends?|analisis\w*).{0,40}(?:sheet|csv|excel|data|fail)",
    "edit-office-files": r"(?:change|replace|rotate|merge|join|split|number|tukar\w*|ganti\w*|"
    r"gabung\w*).{0,50}(?:word|excel|pdfs?|pptx?|slides?|template|pages?|fail|dokumen)",
    "design-poster": r"posters?|flyers?|banners?|brochures?|(?:greeting|invitation)\s+cards?|"
    r"risalah|sepanduk|kad\s+(?:ucapan|jemputan|raya)|reka\s*bentuk",
    "dashboard-report": r"dash\s*boards?|papan\s+pemuka|at\s+a\s+glance",
    "report-writing": r"(?:write|prepare|make|buat\w*|sediakan)\s+(?:a\s+|the\s+)?"
    r"(?:report|laporan)",
    "report-quality-check": r"(?:check|semak).{0,20}(?:report|laporan)",
    "attendance-report": r"(?:attendance|kehadiran).{0,40}(?:report|summary|laporan|ringkasan)|"
    r"(?:report|summary|laporan|ringkasan).{0,30}(?:attendance|kehadiran)",
    "guard-attendance-files": r"attendance\s+listing|zone?\s.{0,30}(?:attendance|kehadiran)",
    "humanize-text": r"humani[sz]e\w*|chat\s*gpt|robot\w*|(?:sounds?|read|bunyi)\s+"
    r"(?:like\s+|macam\s+)(?:an?\s+)?ai|natural|semula\s*jadi|stiff|kaku|skema|santai|lembut\w*|loosen|too\s+formal",
    "read-scan-or-photo": r"scan(?:ned|s)?|ocr|photos?|pictures?|screen\s*shots?|hand\s*writ\w+|"
    r"gambar|imbas\w*|tulisan\s+tangan|taip\s+(?:semula|balik)|white\s*board",
    "invoices-to-excel": r"(?:invoices?|bills?|receipts?|invois|bil|resit)\b.{0,80}(?:excel|"
    r"spread\s*sheet|list|total|senarai|jumlah\w*)|(?:excel|spread\s*sheet|list|total|key\s+in|"
    r"senarai\w*|jumlah\w*|rekod\w*|masukkan).{0,60}(?:invoices?|bills?|receipts?|invois|bil|resit)\b",
    "translate-bm-en": r"translat\w*|terjemah\w*|alih\s+bahasa|(?:in|into|to)\s+(?:english|malay|"
    r"bahasa)|(?:malay|english|bm|bi)\s+version|(?:ke|jadi|dalam)\s+(?:bm|bi|bahasa\s+\w+)",
    "review-contract": r"contracts?|agreements?|tenancy|clauses?|nda|kontrak|perjanjian|"
    r"klausa|fasal",
    "write-sop": r"sops?|(?:standard|written|operating)\s+(?:operating\s+)?procedures?|work\s+"
    r"instructions?|step\s+by\s+step|flow\s*charts?|prosedur|tatacara|carta\s+alir|langkah\s+demi",
    "incident-report": r"incidents?|accidents?|theft|stolen|robbery|break-?\s*in|trespass\w*|fight|"
    r"assault\w*|slipped|kejadian|insiden|kemalangan|kecurian|dicuri|pencerobohan|kebakaran|"
    r"bergaduh|jatuh|cedera|serang\w*",
    "match-two-lists": r"reconcil\w*|tally|(?:do|does)\b.{0,60}\bmatch|match\b.{0,60}\b"
    r"(?:list|with|against|statement)|padan\w*|(?:on|in)\s+the\s+\w+\s+but\s+not|beza\s+antara|perbezaan|"
    r"(?:compare|banding\w*)\s+(?:these\s+|the\s+)?(?:two|dua)|(?:semak|banding\w*).{0,30}dengan",
    "do-it-in-prima": r"(?:in|dalam|into|guna)\s+prima|(?:apply|mohon|book)\b.{0,30}(?:leave|cuti)|"
    r"(?:my|saya)\b.{0,20}(?:claim|tuntutan|request|permohonan)|(?:claim|tuntutan|permohonan|"
    r"request)\s+saya|dari(?:pada)?\s+stor|(?:from|to)\s+the\s+store|baki\s+cuti",
    "site-risk-assessment": r"risk\s+assessments?|hirarc|hazards?|security\s+survey|risiko|bahaya",
    "answer-from-policy": r"polic(?:y|ies)|polisi|peraturan|entitle\w*|allowed\s+to|hand\s*book|"
    r"(?:hak|berapa\s+(?:hari|lama)).{0,30}(?:cuti|notis|mc)|boleh\s*(?:ke|tak)|(?:how\s+many\s+"
    r"days|how\s+much\s+can)|kena\s+potong|(?:can|is|are)\b.{0,40}\b(?:claim|leave|paid|medical)",
    "hiring-pack": r"job\s+(?:advert\w*|posting|ad|description)|vacanc(?:y|ies)|interview|"
    r"resumes?|cvs?|shortlist\w*|applicants?|candidates?|\bad\s+for\s+an?|jawatan\s+kosong|"
    r"temu\s*duga|calon|iklan\s+(?:jawatan|kerja)",
    "chase-payment": r"overdue|unpaid|late\s+pay\w*|owes?|(?:payment|bayaran)\s+(?:remind\w*|"
    r"peringatan)|(?:peringatan|tuntutan)\s+(?:bayaran|bil|hutang)|tertunggak|belum\s+bayar|"
    r"outstanding\s+(?:payment|invoice)",
    "staff-notice": r"hebah\w*|notis|announce\w*|memos?|makluman|(?:tell|inform|remind|let)\s+"
    r"(?:all|every\w*|the\s+(?:staff|guards|team))|semua\s+(?:staf|pekerja|pengawal|kakitangan|tapak)|"
    r"all\s+(?:staff|guards|employees)",
}
WORDS_WORTH = 0.3
_WORDS = {
    k: re.compile(rf"(?<![\w])(?:{v})(?![\w])", re.IGNORECASE | re.DOTALL) for k, v in WORDS.items()
}
NEAR = 0.6  # near enough in meaning, with or without the words, to bring the skill

ASKS: dict[str, tuple[str, ...]] = {
    "compare-quotes": (
        "compare the quotations from these suppliers",
        "which supplier is cheaper",
        "bandingkan sebut harga pembekal ini",
        "mana satu pembekal paling murah",
    ),
    "meeting-notes": (
        "turn my rough notes into action items",
        "what did we decide in the meeting and who does what",
        "ringkaskan nota mesyuarat ini, siapa buat apa",
    ),
    "meeting-minutes": (
        "write formal minutes from this recording",
        "sediakan minit mesyuarat bulanan",
        "prepare the meeting minutes with attendance and decisions",
    ),
    "cash-flow-forecast": (
        "will we have enough cash in the coming months",
        "project our cash in and cash out",
        "unjuran aliran tunai untuk enam bulan akan datang",
    ),
    "budget-variance": (
        "compare actual spending with the budget",
        "why are we over budget this month",
        "banding belanjawan dengan perbelanjaan sebenar",
    ),
    "debtor-ageing": (
        "list customers who have not paid by how many days late",
        "ageing of our outstanding invoices",
        "senarai penghutang mengikut umur hutang",
    ),
    "monthly-management-report": (
        "monthly report to management with revenue, profit and cash",
        "laporan pengurusan bulanan untuk lembaga pengarah",
    ),
    "pricing-margin-check": (
        "is this selling price enough for our target margin",
        "how much should we charge to make 20 percent profit",
        "semak harga jualan dan margin untung",
    ),
    "financing-comparison": (
        "which car loan is cheaper, flat or reducing rate",
        "compare the bank loan offers",
        "banding tawaran pinjaman bank untuk kenderaan syarikat",
    ),
    "write-business-letter": (
        "write an official letter to a government office",
        "draft a warning letter to an employee",
        "offer letter for a new executive",
        "buat surat pengesahan jawatan",
        "sediakan surat amaran kepada pekerja",
        "tulis surat kepada bank",
    ),
    "draft-document": (
        "draft a circular on the letterhead",
        "draf surat makluman untuk semakan",
        "prepare a draft reply letter for my review",
    ),
    "designed-documents": (
        "make a quotation for this customer",
        "issue an invoice and a delivery order",
        "sediakan pesanan belian untuk pembekal",
        "buat sebut harga kepada pelanggan",
        "make a leave application form",
    ),
    "file-documents": (
        "file these receipts in the right folder",
        "simpan dokumen ini dalam folder yang betul",
        "put this document where it belongs",
    ),
    "organize-library": (
        "tidy up our unit's files in the Library",
        "susun semua fail unit kewangan mengikut bulan",
        "sort the uploaded documents into folders",
        "kemas fail dalam perpustakaan",
    ),
    "compile-document-pack": (
        "combine these files into one PDF with a contents page",
        "gabungkan semua dokumen ini menjadi satu PDF",
        "put the claim and its receipts together in one file",
    ),
    "summarise-document": (
        "give me the key points of this long report",
        "what does this circular say, in short",
        "ringkaskan dokumen ini",
        "apa isi penting dalam pekeliling ini",
    ),
    "reply-to-customer": (
        "help me answer this client's email",
        "the client complained about a late guard, write back politely",
        "balas aduan pelanggan ini dengan sopan",
        "jawab mesej WhatsApp pelanggan",
    ),
    "expense-claim": (
        "prepare my expense claim from these receipts",
        "isi borang tuntutan perbelanjaan saya",
        "total my petrol and toll receipts for the claim form",
    ),
    "staff-onboarding-file": (
        "prepare the papers for a new employee starting Monday",
        "what documents do we collect from a new guard",
        "sediakan fail pekerja baru",
    ),
    "proofread-document": (
        "check the spelling and grammar in this letter",
        "semak ejaan dan tatabahasa dokumen ini",
        "check this proposal for mistakes before I send it",
    ),
    "tender-document-check": (
        "is our tender submission complete",
        "check the quotation papers against the requirements",
        "semak dokumen tender sama ada lengkap",
    ),
    "eperolehan-tender": (
        "fill in the ePerolehan tender",
        "sediakan sebut harga dalam ePerolehan",
        "prepare the bid on the government procurement portal",
    ),
    "weekly-status-report": (
        "what did my team finish this week and what is stuck",
        "laporan status kerja mingguan",
        "weekly update for my boss",
    ),
    "weekly-performance-report": (
        "performance report of the sites this week with a chart",
        "laporan prestasi mingguan setiap tapak",
    ),
    "research-brief": (
        "find out about new CCTV systems and their prices on the web",
        "research the rules for hiring foreign guards",
        "cari maklumat pesaing kita di internet",
        "kaji pilihan sistem kawalan akses",
    ),
    "clean-spreadsheet": (
        "remove the duplicates and fix the dates in this Excel",
        "kemaskan senarai Excel yang bersepah ini",
        "fix the phone numbers in this list",
    ),
    "data-summary": (
        "total this sheet by month and by site",
        "analyse this CSV and tell me the trends",
        "ringkaskan data jualan dalam Excel ini",
        "berapa jumlah setiap cawangan dalam fail ini",
    ),
    "edit-office-files": (
        "change the date in this Word file",
        "tukar nama syarikat dalam dokumen ini",
        "rotate and merge these PDF pages",
        "isi sel ini dalam fail Excel",
        "add page numbers to the PDF",
    ),
    "design-poster": (
        "make a hiring poster",
        "buat poster keselamatan untuk tapak",
        "greeting card for Hari Raya with our logo",
        "reka bentuk risalah promosi",
    ),
    "dashboard-report": (
        "one page dashboard of claims by site",
        "papan pemuka jualan dan stok",
        "show the KPIs at a glance as a PDF",
    ),
    "report-writing": (
        "write a report about our claims from the files",
        "sediakan laporan tentang projek ini",
        "analysis of last quarter's incidents",
        "buat laporan jualan bulan lepas",
        "prepare a report on site performance",
    ),
    "report-quality-check": (
        "check this report before I submit it to the board",
        "semak kualiti laporan sebelum dihantar",
    ),
    "attendance-report": (
        "attendance summary of the guards at a site this month",
        "laporan kehadiran pengawal di tapak ini",
        "who was absent or late at the branch last week",
        "ringkasan kehadiran bulan ini",
    ),
    "guard-attendance-files": (
        "make the monthly zone report from the JA attendance listing",
        "laporan kehadiran zon daripada fail Attendance Listing",
    ),
    "humanize-text": (
        "humanize this text",
        "this sounds like a robot wrote it, fix it",
        "make the message sound friendlier and natural",
        "rewrite this so it reads like a person wrote it",
        "shorten this paragraph and make it simpler",
        "ubah ayat ini supaya lebih santai dan semula jadi",
        "pendekkan ayat ini, bunyi macam AI",
    ),
    "read-scan-or-photo": (
        "what is written in this picture",
        "read the scanned form and type it out",
        "copy the table from this photo",
        "get the text out of this image",
        "baca gambar ini dan salin tulisannya",
        "salin jadual daripada gambar ke Excel",
        "taip semula dokumen yang diimbas",
        "read the handwriting on this page",
    ),
    "invoices-to-excel": (
        "make an Excel list of these bills",
        "key in the supplier invoices into a spreadsheet",
        "masukkan invois pembekal ke dalam Excel",
        "list all the receipts with date and amount",
        "jumlahkan resit-resit ini dalam satu senarai",
    ),
    "translate-bm-en": (
        "translate into English",
        "translate the document to Bahasa Malaysia",
        "terjemah dokumen ini ke Bahasa Melayu",
        "tukar surat ini ke bahasa Inggeris",
        "alih bahasa notis ini",
        "what does this mean in Malay",
    ),
    "review-contract": (
        "check the agreement before I sign",
        "what are the risks in this contract",
        "is there anything wrong with the tenancy agreement",
        "semak kontrak dengan pelanggan ini",
        "adakah perjanjian ini selamat untuk ditandatangani",
        "terangkan klausa penamatan dalam kontrak ini",
    ),
    "write-sop": (
        "write down the steps for this job as a procedure",
        "create a standard operating procedure",
        "sediakan SOP untuk kawalan pintu masuk",
        "tulis tatacara kerja menerima pelawat",
        "make a flow chart of the process",
        "buat langkah demi langkah cara kerja ini",
    ),
    "incident-report": (
        "report on the accident at the site",
        "a guard was attacked, write the report",
        "laporan kejadian kecurian di tapak",
        "tulis laporan insiden kemalangan",
        "there was a break-in, prepare the report for the client",
        "laporan pencerobohan untuk pelanggan",
    ),
    "match-two-lists": (
        "check whether these two Excel files match",
        "bank reconciliation for November",
        "which staff are in the payroll but not in the attendance",
        "match the supplier's statement against our records",
        "banding dua senarai ini dan cari yang tiada",
        "semak perbezaan antara penyata bank dan buku tunai",
        "padankan senarai pekerja dengan senarai gaji",
    ),
    "do-it-in-prima": (
        "apply for leave in Prima",
        "mohon cuti tahunan",
        "file a claim in the system for me",
        "hantar tuntutan saya dalam Prima",
        "request uniforms from the store in Prima",
        "check the status of my request in Prima",
        "semak status permohonan saya",
        "berapa baki cuti saya",
        "record the visit in Prima",
        "daftarkan aset ini dalam Prima",
    ),
    "site-risk-assessment": (
        "risk assessment for a client's site",
        "HIRARC for the warehouse",
        "buat penilaian risiko di tapak pelanggan",
        "security survey of the building with recommendations",
        "kenal pasti bahaya dan kawalan di tapak",
    ),
    "answer-from-policy": (
        "what is the company policy on overtime",
        "am I allowed to carry forward my leave",
        "how many days of maternity leave do we get",
        "how much can I claim for travel",
        "apa peraturan syarikat tentang kehadiran lewat",
        "berapa hari hak cuti sakit",
        "boleh ke saya bekerja di tempat lain",
        "what does the staff handbook say about notice period",
    ),
    "hiring-pack": (
        "write a job posting",
        "prepare interview questions for a supervisor",
        "shortlist these resumes",
        "iklan jawatan kosong pengawal keselamatan",
        "sediakan soalan temu duga",
        "banding calon untuk jawatan ini",
    ),
    "chase-payment": (
        "remind the client to pay the overdue invoice",
        "follow up on the unpaid bill",
        "surat tuntutan bayaran kepada pelanggan yang lewat",
        "ingatkan pelanggan tentang invois tertunggak",
        "final reminder before legal action",
    ),
    "staff-notice": (
        "announcement to all staff about the holiday",
        "write a memo to the guards about uniforms",
        "notis kepada semua pekerja",
        "buat hebahan WhatsApp untuk pengawal",
        "memo dalaman tentang waktu pejabat",
        "remind everyone about the safety rules",
    ),
}

LEARNED_PER_SKILL = 8  # the latest accepted tasks of one skill
LEARNED_TTL = 1800.0  # seconds; a new example counts within half an hour
MIN_WORDS = 3  # "Test", "Do it": says nothing about when to use a skill

_built_in: tuple[list[str], Any] | None = None
_learned: dict[str, tuple[float, list[str], Any]] = {}
_making = asyncio.Lock()


def _unit(vecs: list[list[float]]) -> Any:
    import numpy as np

    m = np.asarray(vecs, dtype="float32")
    return m / np.clip(np.linalg.norm(m, axis=1, keepdims=True), 1e-9, None)


async def _own() -> tuple[list[str], Any] | None:
    """(skill of each example, their vectors), made once per process."""
    global _built_in
    if _built_in is None:
        async with _making:
            if _built_in is None:
                names = [n for n, asks in ASKS.items() for _ in asks]
                got = await embed.embed([a for asks in ASKS.values() for a in asks])
                if got is None:
                    return None
                _built_in = (names, _unit(got))
    return _built_in


async def learned(db: AsyncSession, workspace_id: str) -> tuple[list[str], Any]:
    """The titles of accepted tasks that used a skill, as more ways to ask for it."""
    now = time.monotonic()
    had = _learned.get(workspace_id)
    if had is not None and now - had[0] < LEARNED_TTL:
        return had[1], had[2]
    rows = (
        await db.execute(
            select(Skill.name, Task.title)
            .join(SkillUse, SkillUse.skill_id == Skill.id)
            .join(Task, Task.id == SkillUse.task_id)
            .where(
                Skill.workspace_id == workspace_id,
                Skill.status == "active",
                SkillUse.outcome == "accepted",
            )
            .order_by(SkillUse.id.desc())
            .limit(400)
        )
    ).all()
    per: dict[str, list[str]] = {}
    for name, title in rows:
        t = " ".join((title or "").split())[:200]
        mine = per.setdefault(name, [])
        if len(t.split()) >= MIN_WORDS and t not in mine and len(mine) < LEARNED_PER_SKILL:
            mine.append(t)
    names = [n for n, ts in per.items() for _ in ts]
    got = await embed.embed([t for ts in per.values() for t in ts]) if names else None
    out = (names, _unit(got)) if got else ([], None)
    _learned[workspace_id] = (now, *out)
    return out


def forget(workspace_id: str) -> None:
    """A task was accepted: its title counts from the next request."""
    _learned.pop(workspace_id, None)


def pointed(text: str) -> set[str]:
    """The skills whose own words are in this request."""
    text = (text or "")[:2000]
    return {k for k, r in _WORDS.items() if r.search(text)}


async def closeness(
    db: AsyncSession, workspace_id: str, vec: list[float], text: str
) -> dict[str, float]:
    """Skill name -> how close this request is to the nearest way people ask for it, more when
    the skill's own words are in it. Only the near ones (NEAR)."""
    import numpy as np

    v = np.asarray(vec, dtype="float32")
    v /= max(float(np.linalg.norm(v)), 1e-9)
    out: dict[str, float] = {}
    for got in (await _own(), await learned(db, workspace_id)):
        if got is None or got[1] is None:
            continue
        for name, sim in zip(got[0], got[1] @ v, strict=True):
            if float(sim) > out.get(name, 0.0):
                out[name] = float(sim)
    for name in pointed(text):
        out[name] = out.get(name, 0.0) + WORDS_WORTH
    return {k: v for k, v in out.items() if v >= NEAR}
