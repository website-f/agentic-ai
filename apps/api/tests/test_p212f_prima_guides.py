"""P212f: how a job is done in Prima comes with the request, from Prima's own guide
(agents/prima_guides.py), and an English question is answered in English."""

import json
from pathlib import Path

import pytest

import agentic.prima
from agentic.agents import prima_guides, work_fit
from agentic.agents.tools import TOOLS
from agentic.core.db import SessionLocal
from agentic.i18n import notes
from agentic.models import Agent, User
from agentic.prima import client as prima_client

from .test_agents import llm, new_agent, office, temporal  # noqa: F401
from .test_office_roles import as_role
from .test_p212_work_fit import _give_post


def test_every_guide_and_workflow_is_there():
    raw = json.loads((Path(agentic.prima.__file__).parent / "guides.json").read_text("utf-8"))
    assert len(raw["cards"]) > 200 and len(raw["workflows"]) > 200
    assert len(prima_guides.guides()) == len(raw["cards"]) + len(raw["workflows"])
    # Every post a step may name is a real one.
    assert {k for _, k in prima_guides._POST} <= set(work_fit.posts())  # noqa: SLF001


@pytest.mark.parametrize(
    ("asked", "guide"),
    [
        ("I want to take 3 days annual leave next week. What do I do?", "HR-5"),
        ("Tolong luluskan cuti sakit Ali dari unit saya, dia MC dua hari.", "HR-5"),
        ("Who approves a purchase order, and who should I ask to buy 200 uniforms?", "PUR-1"),
        ("tuntutan perubatan", "HR-15"),
        ("komputer saya rosak, siapa boleh tolong?", "IT-1"),
        ("How do I renew a foreign worker's permit?", "FW-1"),
        ("I want to resign", "N14"),
        ("How do I clock in?", "ALL-5"),
        ("need a firearm licence renewal", "SO-8"),
    ],
)
def test_the_guide_that_fits(asked, guide):
    score, best = prima_guides.find(asked)[0]
    assert best.id == guide and score >= prima_guides.GOOD


def test_where_to_press_and_who_approves_come_together():
    said = prima_guides.note("I want to take 3 days annual leave next week. What do I do?")
    assert "My details > Leave" in said and "HR administrator: Approves" in said
    assert len(said) < 4000


@pytest.mark.parametrize(
    "asked",
    [
        "hi",
        "what is the weather today",
        "convert this pdf to word",
        "summarise this contract",
        "Buat fail Excel saiz uniform S, M, L, XL dengan kuantiti 10 setiap satu dan jumlah.",
        "Email the supplier from my Outlook that the delivery is 20 boxes short.",
    ],
)
def test_no_guide_when_none_fits(asked):
    assert prima_guides.note(asked) == ""


async def test_the_guide_and_its_people_come_with_the_request(client, llm, temporal, monkeypatch):
    o = await office(client)
    st = await as_role(client, "coo@example.com", "staff", branch_id=o["branch"]["id"])
    await st.aclose()
    uid = await _give_post("coo@example.com", "coo")
    a = await new_agent(client, o, "Helper", "Operations")
    ask = "Who approves a purchase order?"
    async with SessionLocal() as db:
        agent = await db.get(Agent, a["id"])
        # An office without Prima hears nothing of it.
        assert "<prima_guide>" not in await work_fit.note(db, agent, uid, [], ask)
        monkeypatch.setattr(prima_client, "enabled", lambda *_a: True)
        said = await work_fit.note(db, agent, uid, [], ask)
        assert "Operational purchase" in said and "In those posts now:" in said
        assert "Chief Operating Officer: " in said
        # A technical account in a post is nobody to go to.
        (await db.get(User, uid)).name = "System Developer"
        await db.flush()
        assert "Chief Operating Officer: " not in await work_fit.note(db, agent, uid, [], ask)
        await db.rollback()
    found = await TOOLS["prima_guide"].handler(None, {"job": "apply for leave"})
    assert "My details" in found
    assert "No guide" in await TOOLS["prima_guide"].handler(None, {"job": "zzqx"})


@pytest.mark.parametrize(
    ("text", "lang"),
    [
        ("I want to take 3 days annual leave next week. What do I do?", "en"),
        ("Tolong buatkan surat untuk pembekal, saya nak hantar esok", "ms"),
        ("ok", None),
        ("tolong check the report untuk saya and send to boss", None),
    ],
)
def test_the_language_of_the_message(text, lang):
    assert notes.written_in(text) == lang
    note = notes.turn_note(notes.Voice("ms", None), text)
    assert ("This message is in" in note) == (lang is not None)
    if lang == "en":
        assert "answer in English" in note
