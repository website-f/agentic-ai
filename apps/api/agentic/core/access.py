"""P99: what a member reaches. "agentic": the office and Prima (everyone, the default).
"prima_only": they sign in on the same page and work in Prima only.

For a Prima-only person the office's API answers only what Prima needs, below; everything
else (the office's pages, agents, chat, desk, tasks, files, members, settings...) is refused
with 403 "prima_only" before any route runs (api/deps.py, on every signed-in request). Their
Prima role and the Prima screens chosen for them still apply inside Prima (prima/modules.py).
Owners (the developer is one) are never Prima only.
"""

import re
from typing import Any

AGENTIC = "agentic"
PRIMA_ONLY = "prima_only"
ACCESS = (AGENTIC, PRIMA_ONLY)

# (methods, path) a Prima-only person may call. Signing in and out, their own password and
# two-step sign-in, their language and theme, Prima itself (status and its screens' calls,
# signed for them by the office), and the feedback button Prima's screens carry.
_OPEN: tuple[tuple[frozenset[str], re.Pattern[str]], ...] = tuple(
    (frozenset(methods.split()), re.compile(path))
    for methods, path in (
        ("GET", r"/api/auth/(me|sso|setup-status)"),
        ("POST", r"/api/auth/(login|login/2fa|logout|change-password|microsoft/start)"),
        ("POST", r"/api/auth/email-signin"),
        ("GET", r"/api/auth/2fa"),
        ("POST", r"/api/auth/2fa/(setup|confirm|disable|recovery-codes)"),
        ("GET PUT", r"/api/me/prefs"),
        ("GET", r"/api/prima/status"),
        ("GET POST", r"/api/prima/api/.*"),
        ("GET", r"/api/feedback/(config|mine)"),
        ("POST", r"/api/feedback"),
        # P155: their screen time (Prima's web sends a heartbeat while they use it).
        ("POST", r"/api/activity/beat"),
    )
)


def prima_only_allows(method: str, path: str) -> bool:
    """Whether a Prima-only person may make this call to the office's API."""
    p = path.rstrip("/") or "/"
    return any(method.upper() in ms and rx.fullmatch(p) for ms, rx in _OPEN)


def is_prima_only(access: str | None, role: str) -> bool:
    """Prima only in effect: never for an owner, whatever was saved."""
    return access == PRIMA_ONLY and role != "owner"


# ---------------------------------------------------------------- P154 Library, Forms, AI reports
#
# Fitri (1 Dec 2026): "now library is in prima side so the user permission on this is on prima and
# the permission editor must be updated for the admins to determine their access". The Library,
# Forms and AI reports are Prima screens (Prima's web draws them; their data stays in the office:
# the file store, documents, forms and reports). Who gets them is set like any Prima screen, on the
# member's Prima access (Membership.prima_modules or prima_screens add/hide, prima/modules.py):
# - with the office too ("agentic"): all three, unless hidden for them (or left out of a chosen
#   list); their Library access (library_scope, library_grants) still says which files they read;
# - Prima only: none until someone who manages members adds them; then the office answers the
#   calls those screens make (below), and every route's own checks still apply.
# Owners always have all three.
DOCS = ("library", "forms", "aireports")


def docs_given(
    access: str | None, role: str, prima_modules: Any, prima_screens: Any, custom: Any = None
) -> frozenset[str]:
    """Which of the Library, Forms and AI reports this member has, by their Prima access (P159:
    with the screens of the custom role they follow, `custom`, unless they chose their own)."""
    if role == "owner":
        return frozenset(DOCS)
    if custom is not None:
        from ..prima.modules import merged  # late: prima builds on core

        prima_modules, prima_screens = merged(prima_modules, prima_screens, custom)
    if prima_modules is not None:
        chosen = prima_modules if isinstance(prima_modules, list | tuple) else ()
        return frozenset(d for d in DOCS if d in chosen)
    raw = prima_screens if isinstance(prima_screens, dict) else {}

    def ids_in(v: Any) -> set[str]:
        return {x for x in v if isinstance(x, str)} if isinstance(v, list | tuple) else set()

    add, hide = ids_in(raw.get("add")), ids_in(raw.get("hide"))
    if is_prima_only(access, role):
        return frozenset(d for d in DOCS if d in add and d not in hide)
    return frozenset(d for d in DOCS if d not in hide or d in add)


# The office calls each of those screens makes (Prima's api/office-*.ts), for a Prima-only person
# given the screen. Each route still checks the person's role, scope and Library access.
_DOCS_CALLS: dict[str, tuple[tuple[frozenset[str], re.Pattern[str]], ...]] = {
    screen: tuple((frozenset(methods.split()), re.compile(path)) for methods, path in calls)
    for screen, calls in {
        "library": (
            (
                "GET POST PUT PATCH DELETE",
                r"/api/(files|intake|library|search|documents|doc-templates|packs|company-kits"
                r"|sops|handoffs)(/.*)?",
            ),
            ("POST", r"/api/desk/files"),
            ("GET", r"/api/branches"),
            # The made-by-an-agent filter on Documents (the list only; the route's own scope).
            ("GET", r"/api/agents"),
        ),
        "forms": (("GET POST PUT PATCH DELETE", r"/api/(forms|form-submissions)(/.*)?"),),
        "aireports": (("GET POST PUT PATCH DELETE", r"/api/reports(/.*)?"),),
    }.items()
}


def docs_allows(method: str, path: str, given: frozenset[str] | set[str]) -> bool:
    """Whether a call is one the Library, Forms or AI reports screens given to someone make."""
    p = path.rstrip("/") or "/"
    m = method.upper()
    return any(m in ms and rx.fullmatch(p) for s in given for ms, rx in _DOCS_CALLS.get(s, ()))
