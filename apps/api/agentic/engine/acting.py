"""P36: the person a piece of work is for, so every model call it makes is logged against them
(llm_calls.user_id) and counts toward their daily AI allowance (teams/allowance.py).

Set once where work starts: the signed-in person of an API request (api/deps.py), the
person who gave a task (agents/runtime.py, through its first task in a delegation tree or
its schedule's author), the person in a chat. Context variables follow `await`, so every
gateway call below that point is attributed without passing the id along.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

_person: ContextVar[str | None] = ContextVar("agentic_acting_person", default=None)


def current() -> str | None:
    return _person.get()


def set_person(user_id: str | None) -> None:
    """For a request: the rest of it runs for this person."""
    _person.set(user_id)


@contextmanager
def person(user_id: str | None) -> Iterator[None]:
    """For a stretch of work: runs for this person, then back to whoever it was before."""
    token = _person.set(user_id)
    try:
        yield
    finally:
        _person.reset(token)


# ---------------------------------------------------------------- P155: free AI only
#
# Fitri (1 Dec 2026): "the AI shouldn't have limits from just making reports, if used Grey AI it's
# totally free cause it's self hosted, only use other than GREY AI considered as quota". Calls to
# the group's own AI servers (provider tier "local") never count toward a person's allowance, the
# office pool or an agent's daily tokens (teams/allowance.py, teams/budget.py). When a person (or
# the office pool) has used the allowance for the other providers, their work goes on with the
# own servers only: the allowance check marks it here and the gateway then asks only local-tier
# members. It is marked for that person (or the pool), so it never carries over to someone else's
# work that runs later in the same context.
_free_for: ContextVar[str | None] = ContextVar("agentic_free_only_for", default=None)
POOL = "office"  # the office pool's marker (work nobody asked for)


def set_free_only(who: str | None) -> None:
    """Mark the rest of this request or step as free-AI-only for `who` (None: unmark)."""
    _free_for.set(who)


def free_only() -> bool:
    """Whether the work now running may use only the group's own AI servers."""
    who = _free_for.get()
    return who is not None and who == (_person.get() or POOL)
