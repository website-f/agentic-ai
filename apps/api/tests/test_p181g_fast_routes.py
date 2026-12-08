"""P181g: the remembering route dispatch answers exactly as the router did."""

import httpx
from fastapi import APIRouter, FastAPI, Request

from agentic.api import fast_routes


def _app() -> FastAPI:
    app = FastAPI()
    r = APIRouter(prefix="/a")

    @r.get("/{x}")
    async def get_a(x: str, request: Request) -> dict:
        return {"got": x, "route": request.scope["route"].path}

    @r.post("/{x}")
    async def post_a(x: str) -> dict:
        return {"posted": x}

    other = APIRouter()

    @other.get("/b")
    async def get_b() -> dict:
        return {"b": True}

    @other.get("/a/fixed")  # comes after /a/{x}: the router's order still decides
    async def never() -> dict:
        return {"never": True}

    app.include_router(r)
    app.include_router(other)
    fast_routes.install(app.router)
    return app


async def test_same_answers_as_the_router() -> None:
    app = _app()
    fast = app.router.middleware_stack
    assert isinstance(fast, fast_routes.FastRoutes)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        for _ in range(3):  # first call scans, the next ones use the remembered route
            r = await c.get("/a/1")
            assert r.status_code == 200
            assert r.json() == {"got": "1", "route": "/a/{x}"}
        assert ("GET", "/a/1") in fast.where
        assert (await c.post("/a/1")).json() == {"posted": "1"}
        assert (await c.get("/a/fixed")).json() == {"got": "fixed", "route": "/a/{x}"}
        assert (await c.get("/b")).json() == {"b": True}
        # No full match: left to the router (405, trailing-slash redirect, 404), never remembered.
        assert (await c.put("/a/1")).status_code == 405
        slash = await c.get("/b/", follow_redirects=False)
        assert slash.status_code == 307
        assert (await c.get("/nope")).status_code == 404
        assert ("PUT", "/a/1") not in fast.where
        assert ("GET", "/nope") not in fast.where

        # Routes added later: the table starts again and the new route answers.
        @app.get("/late")
        async def late() -> dict:
            return {"late": True}

        assert (await c.get("/late")).json() == {"late": True}
        assert ("GET", "/a/1") not in fast.where
        assert (await c.get("/a/2")).json()["got"] == "2"


async def test_table_is_bounded(monkeypatch) -> None:
    monkeypatch.setattr(fast_routes, "MAX_PATHS", 5)
    app = _app()
    fast = app.router.middleware_stack
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        for i in range(12):
            assert (await c.get(f"/a/{i}")).json()["got"] == str(i)
            assert len(fast.where) <= 5


def test_the_office_api_uses_it() -> None:
    from agentic.api.main import app

    assert isinstance(app.router.middleware_stack, fast_routes.FastRoutes)
