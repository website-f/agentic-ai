"""P180a: the Prima proxy answers quietly when the person leaves mid-upload, and waits for
Prima's AI calls as long as Prima's own budget for them (not 30 s, which gave a 503 while
Arisha was still working)."""

import httpx
from starlette.requests import Request

from agentic.api.routers import prima as prima_router
from agentic.prima import client as prima

from .conftest import csrf
from .test_agents import office
from .test_p66_prima import prima_on  # noqa: F401


async def test_a_person_leaving_mid_upload_gets_a_quiet_499():
    async def receive() -> dict:
        return {"type": "http.disconnect"}

    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/prima/api/files",
        "headers": [(b"content-type", b"application/json")],
        "query_string": b"",
    }
    req = Request(scope, receive)
    # The body is read first: nothing about the person or the database is needed to answer.
    r = await prima_router._forward(req, "api/files", None, None)  # type: ignore[arg-type]
    assert r.status_code == 499


def test_prima_ai_calls_wait_past_prima_own_budget():
    for url in (
        "/api/arisha",
        "/api/arisha?x=1",
        "/api/arisha/it-extraction/preview",
        "/api/work/rebalance/ask-ai",
        "/api/org/import/staff/ai-columns",
        "/api/quote-sheet/ai",
        "/api/draft-help/memo",
        "/api/key-in/payslip",
    ):
        t = prima.timeout_for(url)
        assert t.read is not None and t.read > 90, url
    for url in ("/api/leave", "/api/me", "/api/arishaX", "/api/org/posts/set"):
        assert prima.timeout_for(url) == prima.TIMEOUT, url


async def test_the_arisha_call_goes_with_the_longer_wait(client, prima_on, monkeypatch):  # noqa: F811
    await office(client)
    inner = prima.transport
    seen: dict[str, object] = {}

    async def spy(req: httpx.Request) -> httpx.Response:
        seen[req.url.path] = req.extensions.get("timeout", {}).get("read")
        res = await inner.handle_async_request(req)
        await res.aread()
        return httpx.Response(res.status_code, content=res.content, headers=res.headers)

    monkeypatch.setattr(prima, "transport", httpx.MockTransport(spy))
    await client.get("/api/prima/api/leave")
    assert seen["/api/leave"] == prima.TIMEOUT.read
    await client.post("/api/prima/api/arisha", json={"history": []}, headers=csrf(client))
    assert seen["/api/arisha"] == prima.AI_TIMEOUT.read
