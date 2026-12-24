"""P217: every step of a task sent all its tools (20,000-28,000 tokens a step); it now carries
the ones the task needs, as a chat does (agents/tool_groups.for_task). Synthetic people only."""

import json
from types import SimpleNamespace

from agentic.agents import runtime, tool_groups
from agentic.agents.templates import BY_ID
from agentic.agents.tools import TOOLS

from .test_agents import llm, messages, new_agent, new_task, office, temporal  # noqa: F401

FULL = [t.schema() for t in TOOLS.values()]


def names(schemas) -> list[str]:
    return [t["function"]["name"] for t in schemas]


def said(role: str, content: str = "", name: str | None = None, calls=()) -> SimpleNamespace:
    return SimpleNamespace(
        role=role,
        content=content,
        name=name,
        tool_calls=[
            {"id": f"c{i}", "function": {"name": n, "arguments": json.dumps(a)}}
            for i, (n, a) in enumerate(calls)
        ],
    )


def test_a_task_carries_its_tools_and_may_ask_and_report():
    k = tool_groups.for_task(FULL, "Count the low stock in the store")
    got = names(k.shown())
    assert {"ask_human", "report_progress", "ask_colleague", "open_tools"} <= set(got)
    assert "browser_open" not in got and "design_poster" not in got
    assert len(json.dumps(k.shown())) < len(json.dumps(FULL)) / 3


def test_the_list_follows_the_task_and_only_grows_at_its_end():
    hist = [said("user", "Task: stock\n\n<skill>1. xlsx_edit the list</skill>")]
    a = tool_groups.for_task(FULL, "Count the low stock", hist).shown()
    assert "xlsx_edit" in names(a) and "outlook_draft" not in names(a)
    hist += [said("assistant", calls=[("open_tools", {"groups": ["mail"]})]), said("tool", "ok")]
    b = tool_groups.for_task(FULL, "Count the low stock", hist).shown()
    assert json.dumps(b[: len(a)]) == json.dumps(a) and "outlook_draft" in names(b)
    # A tool called without opening its group first runs, and its group stays with the task.
    hist += [said("assistant", calls=[("finance_calc", {})])]
    assert "forecast" in names(tool_groups.for_task(FULL, "Count the low stock", hist).shown())
    # The tools a loaded skill names.
    hist += [said("tool", "Then design_poster with the figures.", name="use_skill")]
    assert "design_poster" in names(tool_groups.for_task(FULL, "Count", hist).shown())


def test_files_that_came_with_the_task_and_the_form_asked_for():
    hist = [said("user", "Task: check\n\nFiles attached to this task (read them with read_file):")]
    assert "pdf_edit" in names(tool_groups.for_task(FULL, "Check it", hist).shown())
    k = tool_groups.for_task(FULL, "Names of the new starters", (), ["xlsx"])
    assert "make_spreadsheet" in names(k.shown())
    few = FULL[:12]
    assert tool_groups.for_task(few, "anything").shown() == few


def test_an_agent_always_has_the_tools_of_its_trade():
    """A manager hands out work; a web operator (and the helpers it calls in) has the browser."""
    assert "delegate" in names(tool_groups.for_task(FULL, "Get three quotes").shown())
    web = BY_ID["web_operator"].tools
    k = tool_groups.for_task(FULL, "Read messages 1 to 20, one line each.", (), (), web)
    assert {"browser_open", "browser_submit", "split_work"} <= set(names(k.shown()))


async def test_a_task_opens_more_tools_and_uses_them(client, llm, temporal):  # noqa: F811
    o = await office(client)
    a = await new_agent(client, o, "Helper")
    t = await new_task(client, a, "Work out the total of these boxes", "2 rows of 21")
    llm.call("open_tools", groups=["money"]).call("calc", expression="2*21").say("It is 42.")
    r = await runtime.run_task_step(t["id"])
    assert r.state == "done" and r.message == "It is 42."
    asked = [names(q["tools"]) for q in llm.requests if q.get("tools")]
    assert {"ask_human", "report_progress", "open_tools"} <= set(asked[0])
    assert "finance_calc" not in asked[0]
    assert asked[1][: len(asked[0])] == asked[0] and "finance_calc" in asked[1]
    assert asked[2] == asked[1]
    said_back = [m.content for m in await messages(t["id"]) if m.role == "tool"]
    assert said_back[0].startswith("In your list now. money: finance_calc")
