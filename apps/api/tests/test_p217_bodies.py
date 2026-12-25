"""P217: what Prima's actions take (agentic/prima/bodies.py). Live, 25 Dec 2026: an application for
leave was prepared with "Annual" where Prima wants ANNUAL, so it would have been refused after the
person had said yes. Now it is held against Prima's own code before anybody is asked."""

import base64
import io
import json
import re
from types import SimpleNamespace

import pytest

from agentic.agents.tools import TOOLS
from agentic.prima import bodies, routes
from agentic.prima import client as prima

LEAVE = {"kind": "Annual", "from": "2027-01-14", "to": "2027-01-15", "reason": "family"}


def test_every_action_says_what_it_takes():
    """After a Prima merge both files are made again: routes.json, then bodies.json from it."""
    actions = {str(r["path"]) for r in routes.catalog() if r["method"] == "POST"}
    raw = json.loads((bodies.Path(bodies.__file__).with_name("bodies.json")).read_text("utf-8"))
    assert set(raw) == actions
    kinds = [kind for ways in raw.values() for f in ways.values() for kind in f.values()]
    assert len(kinds) > 6_000
    unsaid = sum(kind in ("value", "list", "record", "record[]") for kind in kinds)
    assert unsaid < len(kinds) / 10
    # What people do every day says all of it.
    for path in (
        "api/leave",
        "api/claims",
        "api/leave/:id/decide",
        "api/purchasing/:companyId/issues",
    ):
        assert "value" not in raw[path][""].values(), path


def test_what_an_action_takes_is_said_in_one_line():
    line = bodies.asks("api/leave")
    assert "kind: ANNUAL|SICK|" in line and "; from: date; to: date; " in line
    assert "mcNo?: text" in line and "proof?: document[]" in line
    assert "face" not in line  # a photo of the face: only Prima's own camera
    # One with steps: the step that is meant first, then the others.
    line = bodies.asks("api/fleet/records/:op", "close the summons, it is paid")
    first, second = line.split("; ")[0], line.index("licence")
    assert first.startswith(":op is one of: close (") and second > 100
    assert len(bodies.asks("api/finance/:companyId/controls/:area/:action", "petty cash")) < 2_000
    assert bodies.asks("api/me/clock/session-end") == "nothing"
    assert bodies.asks("api/no/such/action") == ""


@pytest.mark.parametrize(
    ("path", "body", "right"),
    [
        ("api/leave", LEAVE, LEAVE | {"kind": "ANNUAL"}),
        ("api/leave", LEAVE | {"kind": "absence reason", "mc_no": 12},
         LEAVE | {"kind": "ABSENCE_REASON", "mcNo": "12"}),
        ("api/claims",
         {"kind": "medical", "date": "2026-12-20T00:00", "amount": "RM 1,085.50", "walletIds": "w"},
         {"kind": "MEDICAL", "date": "2026-12-20", "amount": 1085.5, "walletIds": ["w"]}),
        ("api/claims", {"kind": "DENTAL", "date": "2026-12-20", "amount": 9, "proof": "fil_1"},
         {"kind": "DENTAL", "date": "2026-12-20", "amount": 9, "proof": ["fil_1"]}),
        ("api/leave/lv-1/decide", {"approve": "yes", "note": None},
         {"approve": True, "note": None}),
        ("api/fleet/records/close", {"id": "fr-1", "outcome": "Paid", "note": "receipt 12"},
         {"id": "fr-1", "outcome": "PAID", "note": "receipt 12"}),
        ("api/me/clock/session-end", {}, {}),
        ("api/applicants/ap-1/interview", {"interviewAt": "2027-01-14 09:30"},
         {"interviewAt": "2027-01-14T09:30+08:00"}),
        ("api/me/time-slips",
         {"date": "2027-01-14", "from": "9:30", "to": "11:00:00", "reason": "b"},
         {"date": "2027-01-14", "from": "09:30", "to": "11:00", "reason": "b"}),
        ("api/act/work", {"kind": "workflow", "team": 1, "period": "2027-01-14"},
         {"kind": "workflow", "team": 1, "period": "2027-01"}),
        # what is inside a record, and inside each of a list, as well
        ("api/records/licence",
         {"company_id": "co-1", "values": {"type": "Bumiputera status", "reference": 77}},
         {"companyId": "co-1", "values": {"type": "BUMIPUTERA_STATUS", "reference": "77"}}),
        ("api/act/field-checks",
         {"area": "a", "doneOn": "2027-01-14", "where": "HQ", "result": "Clean", "note": "ok",
          "observed": {"step": "count", "actual": "12", "unit": "boxes"}},
         {"area": "a", "doneOn": "2027-01-14", "where": "HQ", "result": "clean", "note": "ok",
          "observed": [{"step": "count", "actual": 12, "unit": "boxes"}]}),
        ("api/no/such/action", {"a": 1}, {"a": 1}),  # not Prima's: said elsewhere
    ],
)  # fmt: skip
def test_a_record_is_put_the_way_prima_takes_it(path, body, right):
    assert bodies.fit(path, body) == (right, "")


@pytest.mark.parametrize(
    ("path", "body", "says"),
    [
        ("api/leave", {"type": "ANNUAL"}, ["it needs kind, from, to, reason", "not take type"]),
        ("api/leave", LEAVE | {"kind": "Holiday"}, ["kind must be one of ANNUAL, S", "'Holiday'"]),
        ("api/leave", LEAVE | {"from": "14/1/2027"}, ["from must be a date like 2027-01-31"]),
        ("api/claims", {"kind": "DENTAL", "date": "2026-12-20", "amount": "80ish"}, ["a number"]),
        ("api/leave/lv-1/decide", {"approve": "maybe"}, ["approve must be true or false"]),
        # Said by Prima only after the yes: "Write the illness as it is on the MC."
        ("api/leave", LEAVE | {"kind": "sick", "clinic": "Aman"},
         ["SICK also needs illness, mcNo, proof or correctsId"]),
        ("api/claims", {"kind": "DENTAL", "date": "2026-12-20"}, ["amount, proof or walletIds"]),
        ("api/fleet/records/pay", {"id": "fr-1"}, ["no such step"]),
        ("api/me/clock/session-end", {"note": "x"}, ["it does not take note"]),
        ("api/applicants/ap-1/interview", {"interviewAt": "Friday 9.30"}, ["2027-01-31T09:00+08"]),
        ("api/records/licence", {"values": {"type": "Bumi", "reference": "B-1", "expires": 1}},
         ["it needs companyId", "in values: it does not take expires", "in values: type must be"]),
        ("api/act/field-checks", {"observed": [{"step": "count"}]}, ["in observed 1: it needs"]),
        ("api/am/office/repairRequest", {"damageType": "aircond", "description": "Leaking"},
         ["it needs photos; Prima refuses it without the file: ask the person to attach it"]),
        # an empty list is no photo (live, 25 Dec 2026: the AI sent one to get past this)
        ("api/am/office/repairRequest", {"damageType": "aircond", "description": "x", "photos": []},
         ["it needs photos"]),
        # a colleague's PIN and Prima's own camera: the person's own work
        ("api/arms/movements/mv-1/return", {"roundsReturned": 6}, ["witness: a PIN, only its"]),
        ("api/ammo/am-1/count", {"counted": 6}, ["so the person does this one in Prima"]),
        ("api/fw-hostel/recordCheck", {"id": "h-1", "freq": "weekly"},
         ["photos: only Prima's own camera takes it"]),
    ],
)  # fmt: skip
def test_what_prima_would_refuse_is_said_before(path, body, says):
    wrong = bodies.fit(path, body)[1]
    assert all(s in wrong for s in says), wrong


def test_a_request_gets_its_own_number():
    """Prima keeps a request once by its number: a new one for each, and never made up by an AI."""
    path = "api/connections/mail/jobs/setup"
    first, second = (bodies.fit(path, {"requestId": "req-1"})[0]["requestId"] for _ in range(2))
    assert first != second and bodies.UUID(first).version == 4
    assert bodies.fit(path, {"requestId": first}) == ({"requestId": first}, "")
    assert "requestId" not in bodies.asks(path)


def test_every_record_form_has_its_values():
    """records.ts keeps them in a table: 26 forms, each with its own fields and choices."""
    raw = json.loads((bodies.Path(bodies.__file__).with_name("bodies.json")).read_text("utf-8"))
    forms = bodies._bodies()["api/records/:kind"]
    assert len(forms) == 26 and "undefined" not in json.dumps(raw["api/records/:kind"])
    vehicle = bodies._inside(forms["vehicle"]["values"])
    assert vehicle["plate"] == "text" and vehicle["roadTax"] == "date" and "puspakom?" in vehicle
    line = bodies.asks("api/records/:kind", "add a vehicle")
    assert line.startswith(":kind is one of: vehicle (companyId: id; id?: id; values: { plate: ")
    assert "With an id only the values that change" in line


# ---------------------------------------------------------------- the tool

OFFICE = SimpleNamespace(id="ws_1", timezone="Asia/Kuala_Lumpur", settings={})
CTX = SimpleNamespace(
    db=None, person="us_1", task=None, workspace=OFFICE,
    agent=SimpleNamespace(name="Chief of Staff"),
)  # fmt: skip


def photo(side: int) -> bytes:
    from PIL import Image

    out = io.BytesIO()
    Image.effect_noise((side, side), 90).convert("RGB").save(out, "JPEG", quality=95)
    return out.getvalue()


FILES = {
    "fil_mc": ("MC Klinik Aman.jpg", photo(3000)),
    "fil_resit": ("Resit.pdf", b"%PDF-1.4 a receipt"),
    "fil_word": ("Surat.docx", b"PK\x03\x04 a letter"),
}
MC = {"illness": "fever", "clinic": "Klinik Aman", "mcNo": "A123", "proof": ["fil_mc"]}


LICENCE = {
    "type": "KDN_LICENCE", "title": "Licence to operate", "issuer": None,
    "reference": "KDN/77", "expiresOn": "2026-12-31",
}  # fmt: skip


@pytest.fixture
def sent(monkeypatch):
    """Prima with one company and two people called Aina; what was sent to it."""
    seen: list[dict] = []
    companies = [{"id": "co-eagle-999", "name": "Eagle 999 Sdn Bhd"}]
    people = [("pr-0001", "Aina binti Ali"), ("pr-0002", "Aina binti Abu")]

    async def call(db, *, path, query, method, body=b"", **kw):
        value: object = {"ok": True}
        if path == "api/me":
            value = {
                "user": {"name": "Aina binti Ali", "personId": "pr-0001"},
                "companies": companies,
            }
        elif path == "api/find":
            asked = bodies.re.sub(r"\W+", " ", query.split("=")[1].replace("+", " ")).lower()
            value = {"hits": [
                {"kind": "person", "id": i, "title": n, "detail": "Eagle 999"}
                for i, n in people if asked in n.lower()
            ]}  # fmt: skip
        elif path.startswith("api/companies/"):  # only HR and the leaders open these lists
            return prima.Answer(403, "application/json", b'{"message":"Not allowed"}')
        elif path == "api/records/licence/form":  # as it stands in Prima now
            value = {"values": LICENCE if "lic-0001" in query else {}}
        elif method == "POST":
            seen.append({"path": path, "query": query, "body": json.loads(body)})
        return prima.Answer(200, "application/json", json.dumps(value).encode())

    async def upload_files(ctx, ids):
        if ids[0] not in FILES:
            return [], f"No file {ids[0]!r} for you."
        return [SimpleNamespace(id=ids[0], name=FILES[ids[0]][0])], None

    async def read(db, f):
        return FILES[f.id][1]

    async def names(ctx):
        return {"co-eagle-999": "Eagle 999 Sdn Bhd"}

    monkeypatch.setattr(prima, "call", call)
    monkeypatch.setattr(prima, "enabled", lambda ws=None: True)
    monkeypatch.setattr("agentic.agents.prima_tools._companies", names)
    monkeypatch.setattr("agentic.agents.browser_tools.upload_files", upload_files)
    monkeypatch.setattr("agentic.documents.storage.read", read)
    return seen


async def check(path: str, body: dict) -> tuple[str, dict]:
    from agentic.agents.prima_tools import wrong_record

    args = {"path": path, "body": body, "why": "x"}
    return await wrong_record(CTX, args), args  # type: ignore[arg-type]


async def test_the_person_reads_a_form_and_prima_gets_what_it_takes(sent):
    wrong, args = await check("api/leave", {**LEAVE, "kind": "Sick", **MC})
    assert wrong == "" and sent == []  # nothing goes to Prima before the yes
    assert args["body"] == {**LEAVE, "kind": "SICK", **MC, "personId": "pr-0001"}
    assert len(json.dumps(args)) < 1_500  # the file itself is not kept with the question
    said = {row["label"]: row["value"] for row in args["form"]}
    assert said["Kind"] == "Sick" and said["From"] == "14 Jan 2027" and said["MC no"] == "A123"
    assert re.fullmatch(r"MC Klinik Aman\.jpg \(\d{2,3} KB\)", said["Proof"])
    assert said["Prima action"] == "api/leave" and args["page"] == "Prima"

    out = await TOOLS["prima_record"].handler(CTX, args)
    assert out.startswith("Prima POST api/leave (200)")
    (one,) = sent
    (paper,) = one["body"]["proof"]
    assert paper["kind"] == "document" and paper["name"] == "MC Klinik Aman.jpg"
    # As Prima checks it (service.ts proofRecords): the type, and at most 700,000 bytes.
    assert re.match(
        r"data:(application/pdf|image/jpeg|image/png);base64,[A-Za-z0-9+/=]+$", paper["data"]
    )
    data = base64.b64decode(paper["data"].split(",")[1])
    assert len(FILES["fil_mc"][1]) > 700_000 >= len(data) and data[:3] == b"\xff\xd8\xff"


async def test_a_name_will_do_for_an_id_and_two_of_them_are_asked_about(sent):
    wrong, args = await check("api/leave", {**LEAVE, "personId": "Aina binti Abu"})
    assert wrong == "" and args["body"]["personId"] == "pr-0002"
    assert {"label": "Person", "value": "Aina binti Abu"} in args["form"]
    wrong, _ = await check("api/leave", {**LEAVE, "personId": "Aina"})
    assert "personId: which person?" in wrong and "Aina binti Ali (Eagle 999) = pr-0001" in wrong
    wrong, _ = await check("api/leave", {**LEAVE, "personId": "Zulu"})
    assert "there is no person 'Zulu'" in wrong


async def test_a_central_employer_goes_by_its_name_too():
    """P218: the staff of Goodwill were counted on the org chart (51), not from their records
    (42): Prima does not list the central employers among a person's companies."""
    from agentic.agents.prima_tools import _called

    async def ask(path, *_, **__):
        me = {"user": {}, "companies": [{"id": "co-eagle-999", "name": "Eagle 999 Sdn Bhd"}]}
        return prima.Answer(200, "application/json", json.dumps(me).encode())

    assert await _called(ask, "company", "Goodwill Empire") == {
        "goodwill": "Goodwill Empire Sdn Bhd"
    }
    assert await _called(ask, "company", "Eagle 999") == {"co-eagle-999": "Eagle 999 Sdn Bhd"}
    assert "api/companies/<its name>/people" in routes.hint("berapa staf ada di Eagle 999?")


async def test_a_sign_in_without_a_staff_record_is_told_before_anyone_is_asked(sent, monkeypatch):
    """Live, 25 Dec 2026: 40 of 251 accounts. A person said yes, then Prima "Person not found"."""
    call = prima.call

    async def nobody(db, *, path, **kw):
        if path == "api/me":
            me = {"user": {"name": "Fitri", "personId": None}, "companies": []}
            return prima.Answer(200, "application/json", json.dumps(me).encode())
        return await call(db, path=path, **kw)

    monkeypatch.setattr(prima, "call", nobody)
    wrong, _ = await check("api/leave", LEAVE)
    assert "nobody was asked yet" in wrong and "no staff record in Prima" in wrong
    wrong, args = await check("api/leave", {**LEAVE, "personId": "Aina binti Abu"})
    assert wrong == "" and args["body"]["personId"] == "pr-0002" and sent == []


async def test_what_cannot_be_sent_goes_back_with_what_the_action_takes(sent):
    wrong, _ = await check("api/leave", {"leaveType": "annual"})
    assert wrong.startswith("Error: nothing was sent and nobody was asked yet: it needs kind, from")
    assert "api/leave takes: personId?: id; " in wrong and "ANNUAL|SICK" in wrong
    for ref, says in (("fil_word", "not a PDF, JPEG or PNG"), ("fil_none", "No file 'fil_none'")):
        wrong, _ = await check("api/leave", {**LEAVE, "proof": [ref]})
        assert says in wrong
    # Also where no person is asked first: never sent like that.
    out = await TOOLS["prima_record"].handler(CTX, {"path": "api/leave", "body": {"x": 1}})
    assert out.startswith("Error: nothing was sent: it needs kind") and sent == []


async def test_a_pdf_goes_as_it_is_and_a_link_as_a_link(sent):
    link = "https://contoso.sharepoint.com/sites/hr/mc.pdf"
    body = {"kind": "MEDICAL", "date": "2026-12-20", "amount": 85, "proof": ["fil_resit", link]}
    await TOOLS["prima_record"].handler(CTX, {"path": "api/claims", "body": body, "why": "x"})
    pdf, url = sent[0]["body"]["proof"]
    assert (
        base64.b64decode(pdf["data"].removeprefix("data:application/pdf;base64,"))
        == (FILES["fil_resit"][1])
    )
    assert url == {"kind": "link", "url": link}


async def test_the_finder_says_what_an_action_takes(sent):
    rows = json.loads(await TOOLS["prima_find"].handler(CTX, {"query": "apply for leave"}))
    row = next(r for r in rows if r["path"] == "api/leave" and r["method"] == "POST")
    assert "kind: ANNUAL|SICK|" in row["takes"] and "body" not in row


async def test_the_finder_gives_the_address_of_the_step(sent):
    out = await TOOLS["prima_find"].handler(CTX, {"query": "aircond leaking in the office"})
    row = json.loads(out)[0]
    assert row["path"] == "api/am/office/repairRequest" and row["method"] == "POST"
    assert "aircond" in row["takes"] and "photos: document[]" in row["takes"]
    assert "repairConfirm" in row["other_steps"] and "steps" not in row and len(out) < 9_000
    assert "onBehalf" not in out  # a board member's answer is not given here


async def test_a_made_up_address_is_answered_with_the_right_one(sent):
    """The small model sends its record to an address it made up; what it says about the record
    finds the right one, with its fields, and nobody is asked yet."""
    from agentic.agents.prima_tools import wrong_record

    args = {"path": "api/assets/repairs", "body": {"issue": "Leaking"}}
    why = "Report the leaking air conditioner in the HQ meeting room on 25 December 2026"
    out = await wrong_record(CTX, args | {"why": why})  # type: ignore[arg-type]
    assert out.startswith(
        "Error: nothing was sent and nobody was asked yet: Prima has no POST api/assets/repairs. "
        "What may do it:\n"
    )
    assert '"path": "api/am/office/repairRequest"' in out and "photos: document[]" in out
    assert len(out) < 4_500 and sent == []
    # It says nothing about the record: the addresses near it, as before.
    assert "Near it: " in await wrong_record(CTX, args | {"why": "x"})  # type: ignore[arg-type]


def test_the_address_of_every_step_leads_back_to_it():
    steps = [(a, s, f) for a, ways in bodies._bodies().items() for s, f in ways.items() if s]
    assert len(steps) > 1_200
    lost = [s for a, s, f in steps if bodies.taken(bodies.at(a, s))[1] is None]
    assert not lost, lost


async def test_a_board_is_a_page_to_read(sent):
    """Prima reads eleven whole pages with a POST. They only read, so nobody is asked."""
    out = await TOOLS["prima_read"].handler(
        CTX, {"path": "api/registers/board", "query": {"companyId": "co-eagle-999"}}
    )
    assert out.startswith("Prima GET api/registers/board (200")
    assert sent == [
        {"path": "api/registers/board", "query": "", "body": {"companyId": "co-eagle-999"}}
    ]


async def test_a_record_that_changes_keeps_its_other_values(sent):
    """Prima saves a record form as a whole and empties what is left out: with only the new expiry
    date its title and number were gone."""
    body = {"companyId": "co-eagle-999", "id": "lic-0001", "values": {"expires on": "2027-12-31"}}
    wrong, args = await check("api/records/licence", body)
    assert wrong == "" and args["body"]["values"] == {"expiresOn": "2027-12-31"}
    said = {row["label"]: row["value"] for row in args["form"]}
    assert said["Expires on"] == "31 Dec 2027" and said["Company"] == "Eagle 999 Sdn Bhd"
    assert "Title" not in said  # the person reads what changes
    await TOOLS["prima_record"].handler(CTX, args)
    assert sent[0]["body"]["values"] == {
        "type": "KDN_LICENCE", "title": "Licence to operate", "reference": "KDN/77",
        "expiresOn": "2027-12-31",
    }  # fmt: skip
    # A new one has no others: what it needs is asked for.
    del body["id"]
    assert "in values: it needs type, reference" in (await check("api/records/licence", body))[0]


async def test_what_stands_after_the_question_mark_is_sent(sent):
    """One action takes its record's id there (api/assets/extras); it was dropped."""
    body = {"id": "con-0001", "workOrderId": "wo-0001", "quality": "4"}
    wrong, args = await check("api/assets/extras/contractor/rate", body)
    assert wrong == "" and args["path"] == "api/assets/extras/contractor/rate?id=con-0001"
    assert {"label": "ID", "value": "con-0001"} in args["form"]
    await TOOLS["prima_record"].handler(CTX, args)
    one = sent[0]
    assert (one["path"], one["query"]) == ("api/assets/extras/contractor/rate", "id=con-0001")
    assert one["body"] == {"workOrderId": "wo-0001", "quality": 4}
