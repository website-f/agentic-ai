"""P180a (live logs, 8 Dec 2026): Microsoft mail work that kept failing is not hammered.

- A personal mailbox Microsoft cannot watch (Graph 404 "The mailbox is either inactive,
  soft-deleted, or is hosted on-premise") was asked for a subscription every 15 minutes and,
  when its delta failed too, every minute. Now: once a day, the page says why it is not live,
  and reconnecting asks again at once.
- A throttled notice email waits as long as Microsoft's Retry-After asks before the next try.
"""

from datetime import timedelta

import httpx
import pytest
from temporalio.exceptions import ApplicationError

from agentic.channels import deliver
from agentic.core.db import SessionLocal
from agentic.core.valkey import valkey
from agentic.microsoft import sendmail, sync
from agentic.microsoft.errors import GraphError, NotFound, Throttled
from agentic.models import Delivery, MicrosoftAccount
from agentic.workflows import channel_activities

from .test_agents import llm, office, temporal  # noqa: F401
from .test_microsoft import configure, connect, ms, my_account  # noqa: F401
from .test_p36 import twin_of, ws_of
from .test_p114_notifications import _mail_on, _rows
from .test_twins import staff_in

GONE_MAILBOX = {
    "error": {
        "code": "ExtensionError",
        "message": "Operation: Create; Exception: [Status Code: NotFound; Reason: The mailbox is "
        "either inactive, soft-deleted, or is hosted on-premise.]",
    }
}


def test_which_answers_mean_the_mailbox_cannot_be_watched():
    assert sync.mailbox_unusable(NotFound("x", 404, "ExtensionError"))
    assert sync.mailbox_unusable(GraphError("x", 400, "MailboxNotEnabledForRESTAPI"))
    assert sync.mailbox_unusable(
        GraphError("Reason: The mailbox is either inactive, soft-deleted, or ...", 400)
    )
    assert not sync.mailbox_unusable(Throttled("busy", 429))
    assert not sync.mailbox_unusable(GraphError("boom", 500))


async def test_a_mailbox_microsoft_cannot_watch_is_asked_once_a_day(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    ms,  # noqa: F811
):
    await office(client)
    await configure(client)
    await connect(client)  # public https: webhooks can work
    acct = await my_account()
    handler = ms.handler

    def refusing(r: httpx.Request) -> httpx.Response:
        if r.url.path.endswith("/subscriptions") and r.method == "POST":
            ms.calls.append((r.method, "graph.microsoft.com/v1.0/subscriptions", {}))
            return httpx.Response(404, json=GONE_MAILBOX)
        return handler(r)

    from agentic.microsoft import http

    http.transport = httpx.MockTransport(refusing)
    tries = lambda: sum(1 for m, u, _ in ms.calls if m == "POST" and u.endswith("/subscriptions"))  # noqa: E731

    await sync.tick()  # the connect's queue: one try, refused
    assert tries() == 1
    ttl = await valkey().ttl(f"ms:subretry:{acct.id}")
    assert ttl > sync.SUB_RETRY and ttl <= sync.SUB_RETRY_UNUSABLE
    await sync.tick()
    await sync.tick()
    assert tries() == 1, "not asked again every cycle"

    # The mail is still read (polling); the page says why it is not live, not as an error.
    r = (await client.get("/api/integrations/microsoft/account")).json()
    assert r["webhooks"] == "polling"
    assert r["webhooks_note"] and "once a day" in r["webhooks_note"]
    async with SessionLocal() as db:
        assert (await db.get(MicrosoftAccount, acct.id)).last_error is None

    # Reconnecting asks Microsoft again at once; a good answer clears the note.
    http.transport = httpx.MockTransport(handler)
    async with SessionLocal() as db:
        a = await db.get(MicrosoftAccount, acct.id)
        await sync.queue_box(a)
    await sync.tick()
    assert not await valkey().exists(f"ms:subretry:{acct.id}")
    assert ms.subs, "subscribed after the reconnect"


async def test_a_failing_delta_waits_before_the_next_round(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    ms,  # noqa: F811
):
    await office(client)
    await configure(client)  # plain http: polling only
    await connect(client, public=False)
    acct = await my_account()
    handler = ms.handler
    from agentic.microsoft import http

    def no_mailbox(r: httpx.Request) -> httpx.Response:
        if "/messages/delta" in r.url.path:
            ms.calls.append(("GET", r.url.path + "/messages/delta", {}))
            return httpx.Response(404, json=GONE_MAILBOX)
        return handler(r)

    http.transport = httpx.MockTransport(no_mailbox)
    await sync.tick()
    calls = len(ms.delta_calls())
    assert calls == 1
    ttl = await valkey().ttl(f"ms:syncwait:{acct.id}")
    assert ttl > sync.SYNC_RETRY
    await sync.tick()
    await sync.tick()
    assert len(ms.delta_calls()) == calls, "not asked again every minute"

    # Mailbox fixed and the person reconnects: read at once, the wait forgotten.
    http.transport = httpx.MockTransport(handler)
    async with SessionLocal() as db:
        await sync.queue_box(await db.get(MicrosoftAccount, acct.id))
    await sync.tick()
    assert len(ms.delta_calls()) == calls + 1
    assert not await valkey().exists(f"ms:syncwait:{acct.id}")


@pytest.mark.parametrize("after", [120.0, 0.0])
async def test_a_throttled_email_waits_for_retry_after(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    monkeypatch,
    after,
):
    async def throttled(db, workspace_id, **kw):
        raise sendmail.SendError(sendmail.NOT_CONFIGURED, "throttled", 429, after)

    monkeypatch.setattr(deliver, "send_mail", throttled)
    o = await office(client)
    staff = await staff_in(client, o)
    try:
        twin = await twin_of(staff)
        await _mail_on(await ws_of(twin))
        me = (await staff.get("/api/auth/me")).json()["user"]
        from .conftest import csrf

        await staff.post("/api/me/notifications/test", json={}, headers=csrf(staff))
        row = (await _rows(me["id"]))[0]
        with pytest.raises(ApplicationError) as got:
            await channel_activities.deliver_one(row.id)
        want = timedelta(seconds=after) if after else None
        assert got.value.next_retry_delay == want
        async with SessionLocal() as db:
            d = await db.get(Delivery, row.id)
            assert d.state == "pending" and d.attempts == 1
    finally:
        await staff.aclose()
