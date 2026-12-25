"""The catalog of what can be done in Prima (P66): every GET and POST its API serves to a
signed-in person, with the sentence its code documents it with, what it takes, and how the
AI may use it. Built from Prima's controllers (apps/prima/apps/api/src) and kept in
routes.json next to this file; tests/test_p66_prima.py fails when the two drift apart.

    python -m agentic.prima.routes ../prima/apps/api/src > agentic/prima/routes.json
"""

import json
import re
import sys
from functools import cache
from pathlib import Path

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
_SKIP_PATHS = ("api/auth/dev-login", "api/auth/users")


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


@cache
def catalog() -> tuple[dict[str, object], ...]:
    return tuple(json.loads((Path(__file__).with_name("routes.json")).read_text(encoding="utf-8")))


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
    "cuti, staf cuti",
    "attendance": "kehadiran, hadir, thumbprint, cap jari, punch card, punch",
    "clock in": "punch, punch in, masuk kerja, clock in",
    "clock out": "punch out, balik kerja, clock out",
    "remote": "work from home, wfh, bekerja dari rumah",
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
    "purchasing requests": "pembelian, purchase, beli, buy, pembekal, supplier, stor, store",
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
    "fleet requests": "book vehicle, book car, tempah kereta, tempah kenderaan",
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
    "work summary": "overdue work, overdue task, work overdue, task overdue, kerja tertunggak, "
    "tugasan tertunggak, kerja lewat, tugasan lewat",
    "kpi": "prestasi",
    "offices": "pejabat, kunci, keys, lost and found, barang hilang",
    "branches": "cawangan",
    "companies": "syarikat",
    "org chart": "staff, staf, employee, kakitangan, pekerja, carta organisasi, report to, reports "
    "to, report kepada, reporting line, lapor kepada, melapor kepada, penyelia, supervisor, "
    "atasan, bos, boss, ketua jabatan, ketua unit, hod, head of department, staff under, staff are "
    "under, people under, people are under, who is under, staf di bawah, kakitangan di bawah, "
    "orang di bawah, siapa di bawah, bawahan, anak buah, subordinate, direct report, work at, "
    "works at, work for, works for, kerja di, bekerja di",
    "staff clock": "lewat, late, clocked in, not clocked in, signed in, belum masuk, belum clock "
    "in, dah clock in, sudah clock in, tak clock in, yang clock in, clock in hari ini, clock in "
    "today, belum punch",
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
}
# Words that say nothing about which action is meant.
_EMPTY = frozenset(
    "a all an and any are at be by can dan di do ending for from get give hari how i in ini is it "
    "ke letter list many me mana my need new of on or our please saya see senarai show siapa soon "
    "the this to today untuk view waiting want what when which who with yang".split()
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


def _meant(query: str) -> list[list[frozenset[str]]]:
    """Each thing the query names (once, however often), as the word sets that would answer it.
    The longest phrase first: "gaji pengawal" is guard pay, not pay and guards."""
    words, said, out, i = _WORD.findall(query.lower()), _said(), [], 0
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
    out = [ways for ways in out if len(out) == 1 or not ways[0] <= _DOING] or out
    return out


@cache
def _index() -> tuple[tuple[dict[str, object], frozenset[str], frozenset[str]], ...]:
    def words(row: dict[str, object], *keys: str) -> frozenset[str]:
        # The ":companyId" of an address is a place to fill in, not what the action is about.
        return _apart(re.sub(r":\w+", "", " ".join(str(row.get(k, "")) for k in keys)))

    return tuple((r, words(r, "path", "name"), words(r, "doc")) for r in catalog())


def _apart(text: str) -> frozenset[str]:
    """The single words: staffPay is staff and pay."""
    raw = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    return frozenset(_one(w) for w in _WORD.findall(raw.lower()))


def _fits(way: frozenset[str], head: frozenset[str], doc: frozenset[str]) -> float:
    if way <= head:
        return 4.0 + 0.3 * (len(way) - 1)  # guard pay before anything with only pay
    if way <= head | doc:
        return 1.5
    return 0.5 if any(w in h for w in way for h in head) else 0.0


def find(query: str, method: str = "", limit: int = 12) -> list[dict[str, object]]:
    """The catalog rows that best match what `query` asks for."""
    meant = _meant(query)
    doing = bool(_DOING & set(_WORD.findall(query.lower())))
    # In a whole question the things it names lead; its other words ("nearest", "type") count half.
    named = [len(ways) > 1 or ways[0] in _things() for ways in meant]
    loud = [1.0 if n or not any(named) else 0.5 for n in named]
    scored = []
    for row, head, doc in _index():
        if method and row["method"] != method.upper():
            continue
        # What the action is (its path and name) counts most, its description less, a part-word
        # least. staffPay reads as "staff pay".
        score = sum(
            w * max(_fits(way, head, doc) for way in ways)
            for w, ways in zip(loud, meant, strict=True)
        )
        if score or not meant:
            scored.append((score + 0.4 * ((row["method"] == "POST") == doing), row))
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
    asked, own = _apart(query), _apart(path.rsplit("/", 1)[-1]) | {"row"}

    def order(text: str) -> tuple[int, bool]:
        name = text.removeprefix("lists: ").split(": ")[0]
        return -len(asked & _apart(text)), not own & _apart(name)

    text = "; ".join(sorted(_gives().get(path, "").split("; "), key=order))
    return text if len(text) <= room else text[:room].rsplit(",", 1)[0] + ", …"


# Said with a page that is easily taken for another one: the licences due were counted here, and
# the two types that are not among the four were left out (live, 25 Dec 2026).
SAYS = {
    "api/compliance": "only the 4 licences every company must have; every licence there is, of "
    "all types: api/renewals",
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
        about += [SAYS[path]] if path in SAYS else []
        if has := holds(path, query):
            about.append(f"holds {has}")
        said.append(path + (f" ({'; '.join(about)})" if about else ""))
    return " | ".join(said)


if __name__ == "__main__":
    out = build(Path(sys.argv[1]))
    # Bytes, so the file is UTF-8 whatever the console's code page (Windows).
    sys.stdout.buffer.write((json.dumps(out, indent=1, ensure_ascii=False) + "\n").encode("utf-8"))
