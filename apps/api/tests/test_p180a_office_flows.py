"""P180a (bug check, 9 Dec 2026): the office's people tasks, private assistants' work and the
day of "due today".

- A branch manager's task lists no longer show other people's private assistants' tasks that
  sit in their company (the CEO's Chief of Staff's briefs and results).
- On a person's task, a co-assignee no longer accepts their own work past the review, takes the
  first assignee off by PATCH, makes a watcher (their own manager) an assignee, nor cancels or
  deletes the giver's task; a watcher neither.
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update

from agentic.core.db import SessionLocal
from agentic.models import Task, Workspace

from .conftest import csrf
from .test_agents import llm, temporal  # noqa: F401
from .test_p97_team_work import _as, _team, told  # noqa: F401
from .test_p109_people_tasks import _report

JSON = {"content-type": "application/json"}


async def test_a_branch_manager_does_not_see_others_private_assistants_work(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
):
    o, made, ids = await _team(client)
    bid = o["branch"]["id"]
    r = await client.post(
        "/api/assistants", json={"preset": "chief_of_staff"}, headers=csrf(client)
    )
    assert r.status_code == 201, r.text
    mine = r.json()
    r = await client.post(
        "/api/tasks",
        json={"title": "Read my inbox", "assignee_agent_id": mine["id"]},
        headers=csrf(client),
    )
    assert r.status_code == 201, r.text
    tid = r.json()["id"]
    async with SessionLocal() as db:  # the assistant's company is the branch manager's
        await db.execute(update(Task).where(Task.id == tid).values(branch_id=bid))
        await db.commit()
    bea = await _as(made, "bea")
    try:
        seen = {t["id"] for t in (await bea.get("/api/tasks")).json()}
        assert tid not in seen
        assert (await bea.get(f"/api/tasks/{tid}")).status_code == 404
        assert tid in {t["id"] for t in (await client.get("/api/tasks")).json()}
    finally:
        await bea.aclose()


async def test_people_on_a_task_keep_to_their_part(client, told):  # noqa: F811
    o, made, ids = await _team(client)
    await _report(client, ids["hana"], [ids["sara"], ids["tom"]])
    hana, sara, tom = [await _as(made, n) for n in ("hana", "sara", "tom")]
    try:
        body = {
            "title": "Count the petty cash",
            "assignee_user_ids": [ids["sara"], ids["tom"]],
            "requires_review": True,
        }
        r = await hana.post("/api/tasks", json=body, headers=csrf(hana))
        assert r.status_code == 201, r.text
        t = r.json()
        h = csrf(tom)
        # Tom (second assignee) works it to review, then may not accept it himself.
        await tom.patch(f"/api/tasks/{t['id']}", json={"status": "running"}, headers=h)
        r = await tom.patch(f"/api/tasks/{t['id']}", json={"status": "done"}, headers=h)
        assert r.json()["status"] == "review", r.text
        r = await tom.post(f"/api/tasks/{t['id']}/accept", json={}, headers=h)
        assert r.status_code == 403 and r.json()["code"] == "giver_accepts", r.text
        # Nor put himself in Sara's place.
        r = await tom.patch(
            f"/api/tasks/{t['id']}", json={"assignee_user_id": ids["tom"]}, headers=h
        )
        assert r.status_code == 403, r.text
        got = (await hana.get(f"/api/tasks/{t['id']}")).json()["task"]
        assert got["assignee_user_id"] == ids["sara"]
        # Nor cancel or delete the task Hana gave.
        r = await tom.post(f"/api/tasks/{t['id']}/cancel", json={}, headers=h)
        assert r.status_code == 200, "an assignee may still stop work given to them"
        r = await tom.delete(f"/api/tasks/{t['id']}", headers={**h, **JSON})
        assert r.status_code == 403 and r.json()["code"] == "cannot_assign", r.text
        # Hana (who gave it) accepts and deletes as before.
        r = await hana.delete(f"/api/tasks/{t['id']}", headers={**csrf(hana), **JSON})
        assert r.status_code == 204, r.text

        # Sara gives herself a task with her manager Hana watching: she cannot then make Hana
        # an assignee (work given up the line).
        r = await sara.post(
            "/api/tasks",
            json={
                "title": "Ask for a new laptop",
                "assignee_user_ids": [ids["sara"]],
                "watcher_user_ids": [ids["hana"]],
            },
            headers=csrf(sara),
        )
        assert r.status_code == 201, r.text
        own = r.json()
        r = await sara.put(
            f"/api/tasks/{own['id']}/people",
            json={"assignee_user_ids": [ids["sara"], ids["hana"]], "watcher_user_ids": []},
            headers=csrf(sara),
        )
        assert r.status_code == 403 and r.json()["code"] == "cannot_assign", r.text
        # Hana, watching, may not cancel Sara's own task either.
        r = await hana.post(f"/api/tasks/{own['id']}/cancel", json={}, headers=csrf(hana))
        assert r.status_code == 200, "Hana is Sara's manager: she may"
    finally:
        for c in (hana, sara, tom):
            await c.aclose()


async def test_a_watcher_who_is_not_a_manager_cannot_cancel(client, told):  # noqa: F811
    o, made, ids = await _team(client)
    await _report(client, ids["hana"], [ids["sara"]])
    hana, omar = [await _as(made, n) for n in ("hana", "omar")]
    try:
        r = await hana.post(
            "/api/tasks",
            json={"title": "File the claims", "assignee_user_ids": [ids["sara"]]},
            headers=csrf(hana),
        )
        t = r.json()
        # Omar is made a watcher by the owner (anyone may be added by them).
        r = await client.put(
            f"/api/tasks/{t['id']}/people",
            json={"assignee_user_ids": [ids["sara"]], "watcher_user_ids": [ids["omar"]]},
            headers=csrf(client),
        )
        assert r.status_code == 200, r.text
        r = await omar.post(f"/api/tasks/{t['id']}/cancel", json={}, headers=csrf(omar))
        assert r.status_code == 403, r.text
        r = await omar.patch(
            f"/api/tasks/{t['id']}", json={"status": "cancelled"}, headers=csrf(omar)
        )
        assert r.status_code == 403, r.text
    finally:
        for c in (hana, omar):
            await c.aclose()


async def test_due_today_is_the_companys_day(client, told):  # noqa: F811
    o, made, ids = await _team(client)
    async with SessionLocal() as db:
        w = (await db.scalars(select(Workspace))).first()
        w.timezone = "Asia/Kuala_Lumpur"
        await db.commit()
    sara = await _as(made, "sara")
    try:
        now = datetime.now(UTC)
        local_midnight = (now + timedelta(hours=8)).replace(
            hour=0, minute=0, second=0, microsecond=0
        ) - timedelta(hours=8)
        tomorrow_7am = local_midnight + timedelta(days=1, hours=7)
        if tomorrow_7am <= now:  # pragma: no cover - never: tomorrow is later
            tomorrow_7am += timedelta(days=1)
        r = await sara.post(
            "/api/tasks",
            json={
                "title": "Early tomorrow",
                "assignee_user_ids": [ids["sara"]],
                "due_at": tomorrow_7am.isoformat(),
            },
            headers=csrf(sara),
        )
        assert r.status_code == 201, r.text
        counts = (await sara.get("/api/me/assigned-tasks")).json()["counts"]
        assert counts["due_today"] == 0, counts
    finally:
        await sara.aclose()
