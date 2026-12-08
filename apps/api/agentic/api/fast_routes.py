"""P181g: remember which of the app's top-level routes answers a path, instead of trying them all.

FastAPI 0.142 keeps every include_router() as its own branch (~100 of them here, ~1000 routes
in all). For each call the app's router asked the branches in order whether they match, and
each branch tried every route it holds, so a call to a branch near the end (the desk, the bell,
Prima's proxy) spent 3-5 ms of CPU just finding its route (measured), on every poll of every
open tab.

The first call to a (method, path) scans as before and remembers the position of the route that
matched in full; the next call to it asks only that route. Matching depends only on the method
and the path (no Host or Mount routes here), so the same route answers: the routes before it
did not match that path before and cannot now. Anything else is left to the router itself
unchanged: websockets, the lifespan, a path no route fully matches (405, the trailing-slash
redirect, 404), and every call after the routes changed (the table starts again). The table is
emptied when it grows past MAX_PATHS (paths carry ids).
"""

from typing import Any

from fastapi.routing import APIRouter
from starlette._utils import get_route_path
from starlette.routing import Match, Mount
from starlette.types import Receive, Scope, Send

try:  # FastAPI's telemetry hook, as Router.app calls it (a no-op without telemetry)
    from fastapi.telemetry._api import _route_selected
except ImportError:  # pragma: no cover - older FastAPI

    def _route_selected(*, scope: Any, path: str | None, mount: bool = False) -> None:
        return None


MAX_PATHS = 20_000


class FastRoutes:
    def __init__(self, router: APIRouter) -> None:
        self.router = router
        self.slow = router.app  # the router's own dispatch (its unchanged behaviour)
        self.where: dict[tuple[str, str], int] = {}
        self.count = len(router.routes)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.slow(scope, receive, send)
            return
        routes = self.router.routes
        if len(routes) != self.count:  # routes added since: learn again
            self.where.clear()
            self.count = len(routes)
        key = (scope["method"], get_route_path(scope))
        at = self.where.get(key)
        if at is not None and at < len(routes):
            route = routes[at]
            match, child = route.matches(scope)
            if match == Match.FULL:
                await self._run(route, child, scope, receive, send)
                return
            self.where.pop(key, None)
        for i, route in enumerate(routes):
            match, child = route.matches(scope)
            if match == Match.FULL:
                if len(self.where) >= MAX_PATHS:
                    self.where.clear()
                self.where[key] = i
                await self._run(route, child, scope, receive, send)
                return
        # No full match (a wrong method, a trailing slash, an unknown path): the router decides,
        # as before. As in Router.app a full match wins over an earlier partial one.
        await self.slow(scope, receive, send)

    async def _run(self, route, child: Scope, scope: Scope, receive: Receive, send: Send) -> None:
        # Exactly what Router.app does with the first full match.
        if "router" not in scope:
            scope["router"] = self.router
        scope.update(child)
        _route_selected(
            scope=scope, path=getattr(route, "path_format", None), mount=isinstance(route, Mount)
        )
        await route.handle(scope, receive, send)


def install(router: APIRouter) -> None:
    """Put the remembering dispatch in front of the router (after every route is included)."""
    router.middleware_stack = FastRoutes(router)
