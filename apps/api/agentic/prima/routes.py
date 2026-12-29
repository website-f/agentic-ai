"""The catalog of what can be done in Prima (P66): every GET and POST its API serves to a
signed-in person, with the sentence its code documents it with, what it takes, and how the
AI may use it. Built from Prima's controllers (apps/prima/apps/api/src) and kept in
routes.json next to this file; tests/test_p66_prima.py fails when the two drift apart.

    python -m agentic.prima.routes ../prima/apps/api/src > agentic/prima/routes.json
"""

import json
import re
import sys
from collections import Counter
from functools import cache
from pathlib import Path
from urllib.parse import parse_qsl

_CONTROLLER = re.compile(r"@Controller\('([^']*)'\)")
_ROUTE = re.compile(r"@(Get|Post)\(\s*(?:'([^']*)')?\s*\)")
_GUARD = re.compile(r"@UseGuards\((\w+)\)")
# P217: decorators standing above a class or a method. Two of Prima's files put @UseGuards above
# @Controller, and some actions carry their own: 49 actions (the guards' monthly roster, cleaning,
# duty sheets, a site's kit and closing) were missing here, so the AI could not find them.
_ABOVE = re.compile(r"(?:^[ \t]*@\w+\([^\n]*\)[ \t]*\n)*[ \t]*\Z", re.M)
_DOC = re.compile(r"/\*\*(.*?)\*/\s*$", re.S)
_METHOD = re.compile(r"^\s*(?:async\s+)?(\w+)\s*\(", re.M)
# Only what a signed-in person can do: controllers behind Prima's AuthGuard. Signed system feeds and
# webhooks, the office's own staff list, public share links, health and sign-in are left out.
_PERSON_GUARD = "AuthGuard"
# P219: face photos are for people to look at, never for the AI.
_SKIP_PATHS = ("api/auth/dev-login", "api/auth/users", "api/staff-clock-faces")


def _params(sig: str) -> dict[str, object]:
    out: dict[str, object] = {}
    q = re.findall(r"@Query\('([^']+)'\)", sig)
    if q:
        out["query"] = q
    elif "@Query()" in sig:  # the action reads them all itself
        out["query"] = ["any"]
    p = re.findall(r"@Param\('([^']+)'\)", sig)
    if p:
        out["params"] = p
    b = re.search(r"@Body\(\)\s*\w+\??\s*:\s*(.+?)(?:,\s*@|\)\s*(?::\s*[^{]+)?\{\s*$)", sig, re.S)
    if b:
        # A trailing comma is Prettier's (upstream e5f64fa2 formats every controller), not part of
        # the type.
        out["body"] = re.sub(r"\s+", " ", b.group(1)).strip().rstrip(",").strip()[:300]
    elif "@Body()" in sig:
        out["body"] = "object"
    return out


def _signature(after: str) -> str:
    """The method's signature after its route decorator, up to and including the opening brace of
    its body. Brackets are counted, so a parameter list or body type over several lines (Prettier,
    upstream e5f64fa2) stays whole."""
    m = _METHOD.search(after)
    i = after.find("(", m.start() if m else 0)
    depth = 0
    while 0 <= i < len(after):
        if after[i] == "(":
            depth += 1
        elif after[i] == ")":
            depth -= 1
            if depth == 0:
                end = after.find("{", i)
                return after[: end + 1] if end >= 0 else after[:600]
        i += 1
    end = after.find("{\n")
    return after[: end + 1] if end >= 0 else after[:600]


def _above(text: str) -> str:
    m = _ABOVE.search(text)
    return m.group(0) if m else ""


def build(src: Path) -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    for f in sorted(src.rglob("*.ts")):
        if f.name.endswith((".test.ts", ".d.ts")):
            continue
        text = f.read_text(encoding="utf-8")
        if "@Controller(" not in text:
            continue
        # Each controller's block runs to the next @Controller.
        starts = [m for m in _CONTROLLER.finditer(text)]
        for i, c in enumerate(starts):
            block = text[c.start() : starts[i + 1].start() if i + 1 < len(starts) else len(text)]
            guard = _GUARD.search(_above(text[: c.start()]) + block[: block.find("class ")])
            if guard and guard.group(1) != _PERSON_GUARD:
                continue
            for r in _ROUTE.finditer(block):
                if not guard:  # an open controller: only its actions with the guard on them
                    after = block[r.end() :]
                    name = _METHOD.search(after)
                    own = _above(block[: r.start()]) + after[: name.start() if name else 0]
                    if _PERSON_GUARD not in _GUARD.findall(own):
                        continue
                path = "/".join(x for x in (c.group(1), r.group(2) or "") if x)
                if path.startswith(_SKIP_PATHS):
                    continue
                before = block[: r.start()]
                # The doc comment above this route's decorators (none if code comes between).
                doc = ""
                m = re.search(r"/\*\*((?:(?!\*/).)*)\*/((?:\s*@\w+\([^\n]*\))*)\s*$", before, re.S)
                if m:
                    doc = re.sub(r"\s*\n\s*\*\s?", " ", m.group(1)).strip(" *\n")
                    doc = re.sub(r"\s+", " ", doc)
                after = block[r.end() :]
                sig = _signature(after)
                name = _METHOD.search(sig)
                row: dict[str, object] = {
                    "method": r.group(1).upper(),
                    "path": path,
                    "name": name.group(1) if name else "",
                }
                if doc:
                    row["doc"] = doc[:400]
                row.update(_params(sig))
                rows.append(row)
    rows.sort(key=lambda x: (str(x["path"]), str(x["method"])))
    return rows


# What a page holds that its address does not say.
PAGES = {
    "api/people/:id/profile": "One person's file: annual and sick leave left (part "
    "leave.balances), the day they started (person.hiredOn), leave asked for, hours, papers, "
    "courses, warnings. A name may stand for "
    ":id, and me for the person asking",
    "api/work/people/:id": "One person's work. A name may stand for :id",
}

# Whole pages that Prima's own screens read with a POST (P217). They only read (a test looks at
# their code), so for the AI they are pages like any other; before, it could not open them without
# a person's yes. The next step that starts something stands behind the same address.
BOARDS = {
    "api/am/office/board": "Office repairs, things to buy or to dispose of, inventory checks, "
    "visits, rent: what is open, late and at which step",
    "api/am-rental/board": "Rental homes: enquiries, applications, agreements, rent, arrears, "
    "repairs",
    "api/arms/policy/board": "Arms rules: vaults, jackets, licences, dealer orders, inspections",
    "api/fw-gaps/board": "Foreign workers: quota, medical, levy, exits, absconded",
    "api/group-month/board": "Monthly group meeting: which reports are sent, the minutes",
    "api/integrity/board": "Integrity checks: headcount, bank changes, overpaid, price reviews",
    "api/inventory/board": "Stock control: stock count, week close, disposal, buffer, urgent",
    "api/registers/board": "Duty registers: which are due, late, checked this month",
    "api/renewals/kdn/board": "KDN renewals: papers, stage, days left",
    "api/supplies/board": "Site supplies: requests, uniforms, stock levels, what is to be issued",
    "api/toolbox/board": "Toolbox meetings and site talks: which are done, minutes, late",
}


# A board member's answer: Prima takes it only on its own page and drops it here.
NOT_HERE = "onBehalf?"
# About one kind only: every other licence that expires is in api/renewals.
_ONLY = {"api/renewals/kdn/board": "kdn"}


@cache
def catalog() -> tuple[dict[str, object], ...]:
    rows = json.loads((Path(__file__).with_name("routes.json")).read_text(encoding="utf-8"))
    for row in rows:
        if row["method"] == "GET" and row["path"] in PAGES:
            row["doc"] = PAGES[row["path"]]
    taken = {path: ways for path, ways in _raw().items() if any("board" in w for w in ways)}
    for path, doc in BOARDS.items():
        ways = next(w for p, w in taken.items() if re.sub(r":\w+$", "board", p) == path)
        fields = next(f for steps, f in ways.items() if "board" in steps.split("|"))
        row = {"method": "GET", "path": path, "name": "board", "doc": doc}
        asks = [f.rstrip("?") for f in fields if f != NOT_HERE]
        rows.append(row | ({"query": asks} if asks else {}))
    return tuple(rows)


@cache
def _raw() -> dict[str, dict[str, dict[str, str]]]:
    """bodies.json: action -> its steps ("a|b") -> what they take (see bodies.py)."""
    return dict(json.loads(Path(__file__).with_name("bodies.json").read_text(encoding="utf-8")))


def as_sent(method: str, path: str, query: str, body: bytes) -> tuple[str, str, bytes]:
    """How Prima wants it: the method, what stands after the "?", the body."""
    if method == "GET" and path in BOARDS:
        return "POST", "", json.dumps(dict(parse_qsl(query))).encode()
    return method, query, body


@cache
def _gives() -> dict[str, str]:
    """What each page holds: the names of its lists and their fields (collected by shapes.py)."""
    text = (Path(__file__).with_name("gives.json")).read_text(encoding="utf-8")
    return dict(json.loads(text))


_WORD = re.compile(r"[a-z0-9]+")
# P217: what people say, in English and Malay, and the word Prima's paths have for it. Prima's own
# menu search (apps/prima/apps/web/src/nav-words.ts) was the checklist: before this, 201 of its
# 269 everyday words ("cuti", "uniform", "resign") found nothing here, so the AI gave up.
_CALLED = {
    "leave": "cuti, mc, sakit, time off, day off, staff on leave, staff are on leave, staf yang "
    "cuti, staf cuti, leave request, permohonan cuti",
    "people profile": "leave balance, leave left, leave days left, days of leave, annual leave "
    "left, annual leave balance, days of annual leave, sick leave left, baki cuti, cuti berbaki, "
    "cuti tinggal, staff profile, profil staf, mula bekerja, mula kerja, tarikh mula, start work, "
    "started work, start working, started working, join date, date joined, hire date",
    "attendance": "kehadiran, hadir, thumbprint, cap jari, punch card, punch",
    "clock in": "punch, punch in, masuk kerja, clock in",
    "clock out": "punch out, balik kerja, clock out",
    "remote": "work from home, wfh, bekerja dari rumah, kerja dari rumah, remote work",
    "flex": "flexible, flexi, waktu anjal, waktu kerja anjal",
    "overtime": "kerja lebih masa, lebih masa, ot",
    "time slips": "slip masa",
    "claims": "tuntutan, mileage, perbatuan, medical, perubatan, optik, resit, receipt, tol",
    "staff pay": "gaji, salary, payslip, slip gaji, payroll, bonus, epf, kwsp, eis, pcb, bank",
    "guard pay": "gaji pengawal, slip gaji pengawal",
    "salary calc": "kira gaji",
    "pay changes": "kenaikan gaji, increment",
    "statutory": "epf, kwsp, eis, pcb, cukai, tax, kadar",
    "socso": "perkeso, tuntutan perkeso",
    "advances": "pendahuluan",
    "loans": "pinjaman",
    "cash": "wang, tunai, wang ketibaan",
    "leaver": "resign, resignation, letak jawatan, berhenti kerja, leaving",
    "resigned": "resign, resignation, letak jawatan, berhenti kerja",
    "movements": "kenaikan pangkat, promotion, pertukaran, transfer",
    "discipline": "disiplin, warning, amaran, misconduct, show cause",
    "training": "latihan, kursus, course",
    "vacancies": "temuduga, interview, vacancy, jawatan kosong, hiring, recruitment",
    "hr": "handbook, buku panduan, staf baru, new staff, joining",
    "people": "kakitangan, pekerja, staf, employee, staff, pengawal, guard",
    "directory": "direktori, telefon, phone, staf",
    "fwm": "pekerja asing, foreign worker, permit, passport, pasport, visa, nepali, nepal, fomema, "
    "levi, levy",
    "hostels": "asrama, rumah pekerja, clq",
    "roster": "jadual, syif, shift",
    "roster months": "jadual bulanan, monthly roster",
    "duty": "tugas, checkpoint, rondaan, patrol, nfc, qr",
    "duty officers": "tugas pengawal, kontrak pengawal, guard duty",
    "cleaning": "cleaner, pencuci, tukang cuci, pembersihan, planner, perancang, cuci",
    "sites": "tapak, lokasi, location, cctv",
    "sites kit": "stok, stock, kelengkapan, perabot, uniform, seragam, furniture",
    "inventory sites": "stok, stock, inventori",
    "cases": "kes, insiden, incident, aduan, complaint, kemalangan, accident, barang hilang",
    "requests": "permohonan, polis, police, baiki, repair, pembaikan, maintenance, "
    "penyelenggaraan, bekalan pejabat, office supplies, stationery, alat tulis, seragam",
    "purchasing requests": "pembelian, purchase, beli, buy, stor, store",
    "suppliers": "pembekal, supplier, vendor",
    "purchasing": "purchase request, permohonan pembelian",
    "it act": "pembelian it",
    "items": "seragam, barang, peralatan, equipment, kit, warranty, waranti, jaket kalis peluru, "
    "bulletproof",
    "uniform requests": "seragam, baju seragam",
    "arms": "senjata, senjata api, firearm, gun, weapon, peluru, ammunition, bilik kebal, vault",
    "decide": "approve, approval, lulus, luluskan, kelulusan, reject, tolak",
    "head": "approve, lulus, luluskan",
    "fleet": "kenderaan, vehicle, car, kereta, van, lorry, lori, minyak, fuel, petrol, diesel, "
    "saman, summons, servis",
    "fleet requests": "book vehicle, book car, tempah kereta, tempah kenderaan, book company car, "
    "book company vehicle, pinjam kereta",
    "fleet records": "saman, summons",
    "assets": "aset, sewa, rent, penyewa, tenant, baiki, repair, pembaikan, maintenance, "
    "penyelenggaraan, resort, dusun, property",
    "it": "laptop, komputer, computer, password, kata laluan, email, emel, printer, internet, "
    "wifi, helpdesk",
    "it act intake": "aduan it",
    "accounts": "akaun, login, log masuk, password, kata laluan",
    "contracts": "kontrak, agreement, perjanjian",
    "clients": "pelanggan, klien, customer",
    "quotations": "sebut harga, sebutharga, quote, harga",
    "commercial": "quotation, sebut harga, sebutharga, quote",
    "tender": "tenders, bid",
    "renewals": "lesen, licence, license, expiry, expiring, expired, tamat, pembaharuan, renew, "
    "insurans",
    "compliance": "lesen, licence, license, kdn",
    "insurance": "insurans, polisi",
    "corporate": "ssm, setiausaha syarikat, company secretary, lembaga",
    "corporate files": "company documents, dokumen syarikat",
    "corporate board": "board, lembaga pengarah",
    "meetings": "mesyuarat, minit, minutes, agenda",
    "memos": "memo, pekeliling, notis, notice, circular",
    "reports": "laporan",
    "work": "kerja, tugasan, task",
    "me work": "my task, my work, tugasan saya, tugas saya, kerja saya, task saya",
    "work summary": "overdue work, overdue task, work overdue, task overdue, kerja tertunggak, "
    "tugasan tertunggak, kerja lewat, tugasan lewat, tasks are overdue, open task, task not done, "
    "tugasan belum siap, tugasan yang belum siap, kerja belum siap, kerja yang belum siap, "
    "pending task, behind with work, how many tasks, berapa tugasan",
    "kpi": "prestasi",
    "offices": "pejabat, kunci, keys, lost and found, barang hilang",
    "branches": "cawangan",
    "companies": "syarikat",
    "org chart": "staff, staf, employee, kakitangan, pekerja, carta organisasi, report to, reports "
    "to, report kepada, reporting line, lapor kepada, melapor kepada, penyelia, supervisor, "
    "atasan, bos, boss, ketua jabatan, ketua unit, hod, head of department, staff under, staff are "
    "under, people under, people are under, who is under, staf di bawah, kakitangan di bawah, "
    "orang di bawah, siapa di bawah, bawahan, anak buah, subordinate, direct report, work at, "
    "works at, work for, works for, kerja di, bekerja di, jawatan, job title, what post, which "
    "post, what position, which position, pengurus, who manages, manager, hr director, "
    "finance director, general manager, company manager, hr manager",
    "staff clock": "lewat, lambat, late, came in, come in, arrived, datang kerja, clocked in, not "
    "clocked in, signed in, belum masuk, belum clock in, dah clock in, sudah clock in, tak clock "
    "in, yang clock in, clock in hari ini, clock in today, belum punch, came to work, come to "
    "work, at work, hadir kerja, datang bekerja, datang pejabat",
    "alerts mine": "my approval, my approvals, kelulusan saya, my to do, notifications, notifikasi",
    "finance": "bayaran, payment, invois, e invoice, e invois, bajet, budget, bank, sst",
    "fwm cost": "kos, levi, levy",
    "finance requests": "permohonan bayaran",
    "pdpa": "persetujuan, consent, data peribadi",
    "grc": "whistle, whistleblow, pemberi maklumat, hadiah, gift, speak up, rasuah, bribe",
    "cms": "cctv, alarm, penggera, kawalan, control room",
    "quality": "iso, kualiti",
    "audit": "jejak",
    "continuity": "backup, sandaran, bencana",
    "websites": "laman web",
    "assistant": "arisha, helper, pembantu",
    # P217: the steps behind one address, and what they let a person choose.
    "repair": "baiki, pembaikan, rosak, broken, leaking, leak, bocor, faulty, not working, spoilt, "
    "tak berfungsi, tidak berfungsi, pecah, terbakar",
    "damage": "kerosakan, rosak, damaged, broken, pecah",
    "maint": "maintenance, penyelenggaraan, repair, baiki",
    "aircond": "air conditioner, air conditioning, air cond, aircon, penghawa dingin",
    "lights": "lampu, light, lamp, bulb, mentol",
    "plumbing": "paip, pipe, tap, toilet, tandas, sinki, sink",
    "wiring": "wayar, wire, elektrik, electrical, socket, soket",
    "door": "pintu, door lock",
    "roof": "bumbung, siling, ceiling",
    "furniture": "perabot, kerusi, chair, desk, meja, kabinet, cabinet",
    "disp": "dispose, disposal, lupus, pelupusan",
    "fw": "foreign worker, pekerja asing, nepali",
    "abscond": "lari, larikan diri, runaway, run away",
    "summons": "saman",
    "accident": "kemalangan, crash",
    "vehicle": "kenderaan, kereta, car, van, lorry, lori",
    "lost": "hilang, kehilangan, missing",
    "key": "kunci",
    "terminate": "tamatkan, penamatan",
    "suspend": "gantung, penggantungan",
    "shortlisted": "senarai pendek",
    "approve": "approval, lulus, luluskan, kelulusan",
    "reject": "tolak, refuse",
    "refuse": "tolak, reject",
    "block": "sekat, blacklist, senarai hitam",
    "risk": "risiko",
    "declare": "isytihar, declaration, conflict of interest, konflik kepentingan",
    "inventory count": "stock count, stock take, stocktake, kira stok",
    "advert": "iklan, advertise, advertisement",
    "bankrec": "bank reconciliation, penyesuaian bank",
    "epf": "kwsp",
    "speak up": "whistle, whistleblow, whistleblowing, pemberi maklumat, rasuah, bribe",
    "takedown": "take down",
}
# Said first, they only say that something is to be started: "report a leaking tap", "minta baiki".
_STARTS = frozenset("report lapor laporkan request minta".split())
_NOT_STARTED = frozenset("for of on by from to untuk bagi tentang mengenai".split())  # "report for"
# Something new goes into one of Prima's record forms (a vehicle, a site, a licence...).
_NEW = frozenset("add create register tambah daftar masukkan".split())
_PUT = frozenset("record rekod make buat".split())  # to put it into Prima, whatever it is
# Words that say nothing about which action is meant.
_EMPTY = frozenset(
    "a all an and any are at be by can dan di do ending for from get give hari how i in ini is it "
    "ke letter list many me mana my need new of on or our please saya see senarai show siapa soon "
    "the this to today untuk view waiting want what when which who with yang rm named dated "
    "tomorrow yesterday esok semalam monday tuesday wednesday thursday friday saturday sunday "
    "isnin selasa rabu khamis jumaat sabtu ahad january february march april may june july august "
    "september october november december januari februari mac mei jun julai ogos oktober "
    "disember".split()
)
# Something is to be recorded, not read. Weak words: "issue a uniform" is about uniforms.
_DOING = frozenset(
    "add apply approve assign beli book buat buy create hantar issue lulus make mohon record rekod "
    "submit".split()
)


def _one(word: str) -> str:
    """claims and claim are one word."""
    return word[:-1] if len(word) > 3 and word.endswith("s") and not word.endswith("ss") else word


@cache
def _said() -> dict[tuple[str, ...], list[frozenset[str]]]:
    """What people say -> what Prima calls it, both as single words."""
    out: dict[tuple[str, ...], list[frozenset[str]]] = {}
    for called, said in _CALLED.items():
        words = frozenset(_one(w) for w in called.split())
        for phrase in said.split(", "):
            out.setdefault(tuple(_one(w) for w in phrase.split()), []).append(words)
    return out


@cache
def _things() -> frozenset[frozenset[str]]:
    return frozenset(frozenset(_one(w) for w in called.split()) for called in _CALLED)


def _bases(word: str) -> set[str]:
    """What a word may be a form of: rejected -> reject, closed -> close, submitted -> submit."""
    out = {word}
    for end, puts in _ENDS:
        if word.endswith(end):
            for put in puts:
                base = word[: -len(end)] + put
                out |= {base, base[:-1]} if base[-2:-1] == base[-1:] else {base}
    return {b for b in out if b == word or len(b) >= 4}


_ENDS = {
    "ing": ("", "e"), "ed": ("", "e"), "al": ("", "e"), "ion": ("", "e"), "ation": ("ate",),
    "ment": ("",), "ie": ("y",),
}.items()  # fmt: skip


@cache
def _forms() -> dict[str, set[str]]:
    """Every word of the catalog, under what it may be a form of."""
    out: dict[str, set[str]] = {}
    for word in _known():
        for base in _bases(word):
            out.setdefault(base, set()).add(word)
    return out


@cache
def _known() -> Counter[str]:
    """The words of the catalog, and how many of its actions and steps have each in their name."""
    names = [head for _, head, _ in _index()]
    names += [name for steps in _steps().values() for step, name, *_ in steps if step]
    out = Counter(w for name in names for w in name)
    out.update({w: 0 for _, _, doc in _index() for w in doc})
    out.update({w: 0 for steps in _steps().values() for *_, some, _ in steps for w in some})
    return out


def _lead(query: str) -> tuple[str, str]:
    """A request without its polite words, and the verb it starts with ("" when it has none)."""
    q = _ASK_FOR.sub("apply ", _POLITE.sub("", query.lower()).strip())
    first, then = [*_WORD.findall(q), "", ""][:2]
    if (
        not then
        or then in _NOT_STARTED
        or not (first in _VERBS or (first in _VERBS_OR_NOT and then in _ONE_OF))
    ):
        return q, ""
    if first in _DOING:  # "submit a quotation for approval": to submit, not to approve
        q = _PURPOSE.sub("", q)
    return q, first


_QUESTION = re.compile(
    r"\W*(?:how|what|which|who|whom|whose|when|where|why|is|are|does|did|has|have|berapa|apa|"
    r"apakah|adakah|siapa|bila|mana|di mana|macam mana|bagaimana|kenapa|senarai|list|show)\b"
)
# "open a renewal" is a request, "open cases" is not.
_VERBS_OR_NOT = frozenset("check count end open order plan post rate release review start".split())
_ONE_OF = frozenset("a an the my our this that another new".split())
_VERBS = _DOING.union(
    _STARTS,
    _NEW,
    "accept block cancel clear close confirm declare dispose draft escalate lodge mark move pay "
    "prepare propose publish raise receive refuse reject remove renew resolve resume return "
    "revoke send settle shortlist sign suspend terminate transfer unblock update upload verify "
    "withdraw batalkan gantung luluskan pindahkan pulangkan sahkan tamatkan tempah tolak "
    "tutup".split(),
)
_POLITE = re.compile(
    r"^(?:(?:please|pls|kindly|help me|help|can you|could you|i want to|i need to|i would like to|"
    r"tolong|sila|boleh|saya|nak|mahu|ingin|perlu)\s+)+"
)
_ASK_FOR = re.compile(r"^(?:(?:ask|asking|request|requesting|apply|applying) for|mohon untuk) ")
_PURPOSE = re.compile(r"\b(?:for|to get|untuk) (?:approval|kelulusan)\b")


def _meant(query: str) -> list[list[frozenset[str]]]:
    """Each thing the query names (once, however often), as the word sets that would answer it.
    The longest phrase first: "gaji pengawal" is guard pay, not pay and guards."""
    words = [w for w in _WORD.findall(query.lower()) if w not in ("a", "an", "the")]
    said, out, i = _said(), [], 0
    ones = [_one(w) for w in words]
    while i < len(ones):
        for n in (4, 3, 2, 1):
            if (called := said.get(tuple(ones[i : i + n]))) and len(ones) >= i + n:
                ways = [*called, frozenset(ones[i : i + n])]
                i += n
                break
        else:
            ways = [frozenset([ones[i]])] if len(words[i]) > 1 and words[i] not in _EMPTY else []
            i += 1
        if ways and ways not in out:
            out.append(ways)
    noun = "issue" if words[:1] and words[0] in _STARTS else ""
    out = [w for w in out if len(out) == 1 or w[0] == {noun} or not w[0] <= _DOING] or out
    own = {ways[-1] for ways in out}  # "office key": what is said already is not said twice
    return [[w for w in ways[:-1] if w not in own] + ways[-1:] for ways in out]


@cache
def _steps() -> dict[str, list[tuple[str, frozenset[str], frozenset[str], bool]]]:
    """What each POST action takes (bodies.json), for the finder: its steps ("" when it has none;
    112 addresses have 1,272 of them behind one ":op") with the words of their name, the choices
    they give (aircond, lights, MATERNITY), and whether they start something new: the others ask
    for the id of what is there already."""
    out: dict[str, list[tuple[str, frozenset[str], frozenset[str], bool]]] = {}
    for action, ways in _raw().items():
        for names, fields in ways.items():
            some = " ".join(c for k in fields.values() for c in _CHOICES.findall(k))
            choices = apart(some) - {"true", "false"}
            for step in names.split("|"):
                out.setdefault(action, []).append((step, apart(step), choices, "id" not in fields))
    return out


_CHOICES = re.compile(r"[\w -]+(?:\|[\w -]+)+")


@cache
def _index() -> tuple[tuple[dict[str, object], frozenset[str], frozenset[str]], ...]:
    def words(row: dict[str, object], *keys: str) -> frozenset[str]:
        # The ":companyId" of an address is a place to fill in, not what the action is about.
        return apart(re.sub(r":\w+", "", " ".join(str(row.get(k, "")) for k in keys)))

    def choices(row: dict[str, object]) -> frozenset[str]:
        steps = _steps().get(str(row["path"]), []) if row["method"] == "POST" else []
        return frozenset(w for step, _, some, _ in steps if not step for w in some)

    return tuple((r, words(r, "path", "name"), words(r, "doc") | choices(r)) for r in catalog())


def apart(text: str) -> frozenset[str]:
    """The single words: staffPay is staff and pay."""
    raw = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    return frozenset(_one(w) for w in _WORD.findall(raw.lower()))


def _others(ways: list[frozenset[str]]) -> list[frozenset[str]]:
    """The other forms of these single words that the catalog has: reject -> rejected."""
    ones = {w for way in ways if len(way) == 1 for w in way}
    also = {f for w in ones for b in _bases(w) for f in _forms().get(b, ())}
    return [frozenset([f]) for f in sorted(also - ones)]


def _fits(way: frozenset[str], head: frozenset[str], doc: frozenset[str]) -> float:
    if way <= head:
        return 4.0 + 0.3 * (len(way) - 1)  # guard pay before anything with only pay
    if way <= head | doc:
        return 1.5
    # a part of a word ("clock" in "clockfiles"), not the "air" of "repair"
    return 0.5 if any(len(w) > 3 and w in h for w in way for h in head) else 0.0


def find(query: str, method: str = "", limit: int = 12) -> list[dict[str, object]]:
    """The catalog rows that best match what `query` asks for. When it is a step behind an address
    that does it, the row names it: "steps", the best first."""
    query, lead = _lead(query)
    meant, start = _meant(query), lead if lead in _STARTS else ""
    doing = bool(lead or (_DOING | _NEW) & set(_WORD.findall(query)))
    # In a whole question the things it names lead; its other words ("nearest", "type") count half.
    named = [len(ways) > 1 or ways[0] in _things() for ways in meant]
    loud = [1.0 if n or not any(named) else 0.5 for n in named]
    asked = []
    for w, ways in zip(loud, meant, strict=True):
        one = next(iter(ways[-1])) if len(ways[-1]) == 1 else ""  # the word as it was said
        if start and one == _one(start) and len(meant) > 1:
            w = 0.25
        elif one in _NEW:
            w, ways = 0.5, [*ways, frozenset(["record"])]
        if len(ways) == 1 and 0 < _known().get(one, 0) <= 3:  # "extinguisher", next to "check"
            w *= 1.4
        own = sorted(ways, key=lambda x: sum(x in other for other in meant))  # only its own first
        asked.append((w, [(x, 1.0) for x in own] + [(x, 0.9) for x in _others(ways)]))
    # A request starts with its verb: "return an office key", "submit my claim".
    ways = [frozenset([_one(lead)]), *_said().get((_one(lead),), [])] if lead else []
    ways = [] if lead in _STARTS | _NEW | _PUT else [*ways, *_others(ways)]
    verb = {w for way in ways if len(way) == 1 for w in way}
    said = {w for _, ways in asked for way, _ in ways for w in way} | verb | {_one(lead)}

    def score(head: frozenset[str], doc: frozenset[str]) -> float:
        # What the action is (its path and name) counts most, its description less, a part-word
        # least. staffPay reads as "staff pay"; another form of the word a little less. One word
        # of an address does not answer two words of the question ("saman kereta" are the summons
        # of the fleet).
        total, used = 0.0, set()
        for w, ways in asked:
            best, by = 0.0, None
            for way, much in ways:
                if (fits := much * _fits(way, head, doc) / (2 if way in used else 1)) > best:
                    best, by = fits, way
            used.add(by)
            total += w * best
        return total

    asks = not doing and bool(_QUESTION.match(query))  # nothing is to be recorded
    scored = []
    for row, head, doc in _index():
        if method and row["method"] != method.upper():
            continue
        if _ONLY.get(str(row["path"]), "") not in query:
            continue
        best = score(head, doc)
        if row["method"] == "POST" and not asks:
            plain, best = best, best + bool(verb & head)
            steps = []
            for step, name, some, new in _steps().get(str(row["path"]), ()):
                fits = score(head | name, doc | some)
                whole = bool(name) and name <= said  # "summons": all of its name was said
                if step and (fits > plain or whole or verb & name):
                    fits += bool(verb & (head | name)) + 0.3 * whole - 0.1 * len(name - said)
                    fits += 0.3 * (new and bool(start))  # not the next step of one there is
                    steps.append((fits, new, step))
            steps = sorted((x for x in steps if x[0] > best), key=lambda x: (-x[0], -x[1], x[2]))
            if steps:
                best, row = steps[0][0], {**row, "steps": [x[2] for x in steps[:4]]}
        if best or not meant:
            scored.append((best + 0.4 * ((row["method"] == "POST") == doing), row))
    # Equal scores: the most direct action (the fewest parts, then the shortest path) first.
    scored.sort(
        key=lambda x: (-x[0], str(x[1]["path"]).count("/"), len(str(x[1]["path"])), str(x[1]))
    )
    return [r for _, r in scored[:limit]]


def match(method: str, path: str) -> dict[str, object] | None:
    """The action an address is ("api/people/pr-1/docs" is api/people/:id/docs), if there is one:
    the one with the most of its parts written as they are."""
    parts = path.strip("/").split("/")
    fits = []
    for row in catalog():
        asked = str(row["path"]).split("/")
        if row["method"] == method and len(asked) == len(parts):
            same = [a == p for a, p in zip(asked, parts, strict=True)]
            if all(s or a.startswith(":") for s, a in zip(same, asked, strict=True)):
                fits.append((sum(same), row))
    return max(fits, key=lambda x: x[0])[1] if fits else None


def near(path: str, method: str, words: str = "") -> str:
    """The actions a wrong address may have meant ("api/licences" -> api/compliance), or that
    stand beside one that is switched off or has not got what was looked for (`words`)."""
    rows = find(re.sub(r"[^A-Za-z0-9]+", " ", f"{path.removeprefix('api/')} {words}"), method, 8)
    others = [p for r in rows if not (p := str(r["path"])).startswith(path)]
    return ", ".join(others[:4])


def holds(path: str, query: str, room: int = 200) -> str:
    """What a page holds, the lists that the question names first, then its main one:
    "departments: name, people, due, overdue"."""
    asked, own = apart(query), apart(path.rsplit("/", 1)[-1]) | {"row"}

    def order(text: str) -> tuple[int, bool]:
        name = text.removeprefix("lists: ").split(": ")[0]
        return -len(asked & apart(text)), not own & apart(name)

    text = "; ".join(sorted(_gives().get(path, "").split("; "), key=order))
    return text if len(text) <= room else text[:room].rsplit(",", 1)[0] + ", …"


# Said with a page that is easily taken for another one: the licences due were counted here, and
# the two types that are not among the four were left out (live, 25 Dec 2026).
SAYS = {
    "api/compliance": "only the 4 licences every company must have; every licence there is, of "
    "all types: api/renewals",
    "api/leave": "leave that was asked for; the days somebody has left: "
    "api/people/<name, or me>/profile, part leave.balances",
    "api/org/chart": "who reports to whom. Someone's own post and boss: search name=<their name>, "
    "then title and managerId in that row; the people under someone: search managerId=<their "
    "name>; not everybody is in it: the staff of one company, to list or count: "
    "api/companies/<its name>/people, where person.role is office or guard",
    "api/staff-clock": "office staff on one day; status in is clocked in and not out since, out "
    "is clocked in and out again: who clocked in that day is both together (count_by gives it "
    "added up); not_in never did; "
    "who was late: hours.late=true, by hours.lateMin minutes; came in at clock.in.capturedAt",
    "api/staff-attendance": "a whole month of every office staff; one day (who came in, who was "
    "late, who did not come): api/staff-clock with query date",
    "api/me/work": "the tasks of the person asking: open (title, dueAt, and state: open, overdue "
    "or returned; late there means that more time was asked for), waitingReview, recentDone",
    "api/work/people/:id": "overdue is how many tasks are past their day; in tasks each one's "
    "state is open, overdue, returned or waiting_review (late there: more time was asked for)",
    "api/work/summary": "departments: overdue is how many tasks are late now, due only last "
    "week's; talk: everybody with 3 or more late, how many in reasons (who has the most: "
    "sort=-reasons); the tasks of one person: api/work/people/<name>",
}

# The question is about all of them: "staf ikut syarikat", "which company has the most ...".
_OVER_ALL = re.compile(
    r"\b(per|by|each|every|all|which|most|biggest|largest|top|ikut|setiap|semua|mana|paling|terbesar"
    r"|teramai|terbanyak)\b",
    re.I,
)


def hint(query: str) -> str:
    """The pages of Prima that most likely answer this question, to read without looking first,
    and what they hold: with the address alone a small model guessed names of fields."""
    if not any(len(ways) > 1 or ways[0] in _things() for ways in _meant(query)):
        return ""
    rows = find(query, "GET", 8)
    if _OVER_ALL.search(query):  # not a page of one company (it opened 16 of 67, one by one)
        rows = [r for r in rows if "/:" not in str(r["path"])] or rows
    said = []
    for r in rows[:3]:
        path, takes = str(r["path"]), r.get("query")
        about = [f"query: {', '.join(map(str, takes))}"] if takes else []  # type: ignore[call-overload]
        about += [said_of[path] for said_of in (SAYS, PAGES) if path in said_of]
        if has := holds(path, query):
            about.append(f"holds {has}")
        said.append(path + (f" ({'; '.join(about)})" if about else ""))
    return " | ".join(said)


if __name__ == "__main__":
    out = build(Path(sys.argv[1]))
    # Bytes, so the file is UTF-8 whatever the console's code page (Windows).
    sys.stdout.buffer.write((json.dumps(out, indent=1, ensure_ascii=False) + "\n").encode("utf-8"))
