"""P170: Library files for Prima's pages, and Library files that look like Prima records.

Fitri (2 Dec 2026): "In the Library, users have already uploaded many things, so why are Prima's
pages still empty (Forms too)? Shouldn't the agent that controls the Library detect it?"

A person only gets files they already see (as /api/files), never a held-back one; topics match
by the words and kinds the office already read; a file a record was saved from, or set aside as
"Not a record", stops showing for the workspace and can be put back."""

from datetime import date

from sqlalchemy import select

from agentic.core.db import SessionLocal
from agentic.models import DocFile, Membership

from .conftest import csrf
from .test_agents import llm, office, temporal  # noqa: F401
from .test_office_roles import as_role


def jh(c) -> dict[str, str]:
    return {**csrf(c), "content-type": "application/json"}


FILES = {
    # name: (branch, restricted, quarantined, kind, title, fields, text, expires_on)
    "road": (
        "maju",
        False,
        False,
        "letter",
        "Road tax WXY 1234",
        {"Plate": "WXY 1234"},
        "LESEN KENDERAAN MOTOR WXY 1234 tamat 31/01/2027",
        date(2027, 1, 31),
    ),
    "cover": (
        "maju",
        False,
        False,
        "letter",
        "Cover note",
        {"Policy No": "P-778899"},
        "Takaful cover note, policy no P-778899",
        None,
    ),
    "kontrak": (
        "maju",
        True,
        False,
        "contract",
        "Kontrak kawalan Tapak A",
        {},
        "Perjanjian perkhidmatan kawalan keselamatan",
        None,
    ),
    "borang": ("maju", False, False, "form", "Borang cuti", {}, "Borang permohonan cuti", None),
    "minit": ("maju", False, False, "report", "Minit mesyuarat", {}, "Minit mesyuarat unit", None),
    "lesen-jaya": (
        "jaya",
        False,
        False,
        "certificate",
        "Lesen KDN Jaya",
        {"Licence No": "KDN-55667"},
        "Lesen KDN",
        date(2027, 6, 1),
    ),
    "permit-held": (
        "maju",
        False,
        True,
        "certificate",
        "Permit held back",
        {},
        "permit",
        None,
    ),
}


async def setting(client) -> dict:
    o = await office(client)
    jaya = (
        await client.post("/api/branches", json={"name": "Jaya Bhd"}, headers=jh(client))
    ).json()
    maju = o["branch"]["id"]
    o["staff"] = await as_role(
        client,
        "siti@example.com",
        "staff",
        branch_id=maju,
        department_id=o["depts"]["Operations"],
    )
    ws = (await client.get("/api/auth/me")).json()["workspace"]["id"]
    ids: dict[str, str] = {}
    async with SessionLocal() as db:
        owner = await db.scalar(
            select(Membership.user_id).where(
                Membership.workspace_id == ws, Membership.role == "owner"
            )
        )
        assert owner
        branches = {"maju": maju, "jaya": jaya["id"]}
        for name, (b, restricted, held, kind, title, fields, text, exp) in FILES.items():
            f = DocFile(
                workspace_id=ws,
                branch_id=branches[b],
                name=f"{name}.pdf",
                mime="application/pdf",
                status="ready",
                created_by="user:someone-else",
                library=True,
                restricted=restricted,
                quarantined=held,
                kind=kind,
                title=title,
                fields=fields,
                text=text,
                expires_on=exp,
            )
            db.add(f)
            await db.flush()
            ids[name] = f.id
        await db.commit()
    o["ids"] = ids
    o["names"] = {v: k for k, v in ids.items()}
    return o


async def topic(c, o, **params) -> set[str]:
    r = await c.get("/api/library/topics/files", params=params)
    assert r.status_code == 200, r.text
    return {o["names"][f["id"]] for f in r.json()["items"]}


async def files_seen(c, o) -> set[str]:
    r = await c.get("/api/files", params={"limit": 200})
    assert r.status_code == 200, r.text
    return {o["names"][f["id"]] for f in r.json() if f["id"] in o["names"]}


async def cands(c, o, **params) -> dict:
    r = await c.get("/api/library/topics/candidates", params=params)
    assert r.status_code == 200, r.text
    out = r.json()
    out["names"] = [o["names"][f["id"]] for f in out["items"]]
    return out


async def test_topics_match_only_files_the_person_sees(client):
    o = await setting(client)
    staff = o["staff"]

    # The owner: each topic by its words or kind, never a held-back file.
    assert await topic(client, o, topic="vehicles") == {"road"}
    assert await topic(client, o, topic="insurance") == {"cover"}
    assert await topic(client, o, topic="contracts") == {"kontrak"}
    assert await topic(client, o, topic="forms") == {"borang"}
    assert await topic(client, o, topic="licences") == {"lesen-jaya"}
    assert "permit-held" not in await topic(client, o, words="permit")
    # Words, kinds and one company.
    assert await topic(client, o, words="mesyuarat") == {"minit"}
    assert await topic(client, o, kinds="certificate") == {"lesen-jaya"}
    assert await topic(client, o, topic="licences", branch_id=o["branch"]["id"]) == set()
    assert await topic(client, o, topic="vehicles", branch_id=o["branch"]["id"]) == {"road"}

    # A staff member of Maju: only what /api/files gives them (not the restricted contract,
    # not Jaya's licence).
    seen = await files_seen(staff, o)
    assert "kontrak" not in seen and "lesen-jaya" not in seen
    assert {"road", "cover", "borang", "minit"} <= seen
    got: set[str] = set()
    for t in ("vehicles", "licences", "insurance", "contracts", "staff", "assets", "forms"):
        got |= await topic(staff, o, topic=t)
    assert got <= seen
    assert await topic(staff, o, topic="contracts") == set()
    assert await topic(staff, o, topic="licences") == set()
    assert await topic(staff, o, topic="vehicles") == {"road"} & seen

    # Something to match is needed.
    r = await client.get("/api/library/topics/files")
    assert r.status_code == 400
    assert r.json()["code"] == "no_topic"


async def test_candidates_rank_and_marked_files_stop_showing(client):
    o = await setting(client)
    staff = o["staff"]

    out = await cands(client, o)
    assert set(out["names"]) == {"road", "cover", "kontrak", "lesen-jaya", "borang"}
    first = out["items"][0]
    # Best first: an expiry date and key facts outrank a bare form.
    assert out["names"].index("road") < out["names"].index("borang")
    assert {"text", "fields", "topics", "score"} <= set(first)
    road = next(f for f in out["items"] if f["id"] == o["ids"]["road"])
    assert "WXY 1234" in road["text"] and "vehicles" in road["topics"]
    assert out["counts"]["vehicles"] == 1 and out["counts"]["insurance"] == 1
    assert (await cands(client, o, topic="insurance"))["names"] == ["cover"]

    # The staff member only gets what they see.
    mine = await cands(staff, o)
    assert set(mine["names"]) <= await files_seen(staff, o)
    assert "kontrak" not in mine["names"] and "lesen-jaya" not in mine["names"]

    # "Not a record" (by the staff member, on a file they see): gone for everyone.
    r = await staff.post(
        "/api/library/topics/marks",
        json={"file_id": o["ids"]["borang"], "state": "dismissed"},
        headers=jh(staff),
    )
    assert r.status_code == 200, r.text
    assert r.json()["state"] == "dismissed" and r.json()["by_name"]
    assert "borang" not in (await cands(client, o))["names"]
    assert "borang" not in (await cands(staff, o))["names"]

    # A record saved from a file: gone too, with the record it filled.
    r = await client.post(
        "/api/library/topics/marks",
        json={
            "file_id": o["ids"]["road"],
            "state": "saved",
            "record_kind": "vehicle",
            "record_id": "veh-1",
        },
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    assert set((await cands(client, o))["names"]) == {"cover", "kontrak", "lesen-jaya"}
    # The topic lists on Prima's pages still show it (the file is still the vehicle's paper).
    assert await topic(client, o, topic="vehicles") == {"road"}

    # The handled list: only files the person sees.
    r = await client.get("/api/library/topics/marks")
    assert {m["file_id"]: m["state"] for m in r.json()} == {
        o["ids"]["road"]: "saved",
        o["ids"]["borang"]: "dismissed",
    }
    r = await client.get("/api/library/topics/marks", params={"state": "saved"})
    assert [m["record_kind"] for m in r.json()] == ["vehicle"]

    # Never a file the person cannot see: neither marked nor put back.
    r = await staff.post(
        "/api/library/topics/marks",
        json={"file_id": o["ids"]["kontrak"], "state": "dismissed"},
        headers=jh(staff),
    )
    assert r.status_code == 404
    r = await staff.post(
        "/api/library/topics/marks",
        json={"file_id": o["ids"]["permit-held"], "state": "dismissed"},
        headers=jh(staff),
    )
    assert r.status_code == 404
    await client.post(
        "/api/library/topics/marks",
        json={"file_id": o["ids"]["kontrak"], "state": "dismissed"},
        headers=jh(client),
    )
    marked_by_staff = {m["file_id"] for m in (await staff.get("/api/library/topics/marks")).json()}
    assert o["ids"]["kontrak"] not in marked_by_staff
    r = await staff.delete(f"/api/library/topics/marks/{o['ids']['kontrak']}", headers=jh(staff))
    assert r.status_code == 404

    # Put back by mistake: it shows again.
    r = await client.delete(f"/api/library/topics/marks/{o['ids']['borang']}", headers=jh(client))
    assert r.status_code == 204
    assert "borang" in (await cands(client, o))["names"]
    r = await client.delete(f"/api/library/topics/marks/{o['ids']['borang']}", headers=jh(client))
    assert r.status_code == 404
