"""What each Prima page holds: the names of its lists and of their fields (P217).

A small model that knew only the address of a page guessed the rest (status=overdue on a page that
has no such thing) and then reported "none". So each page is opened once and its field NAMES are
kept in gives.json, never a value; the page finder (routes.py) searches them and shows them.

After a merge from Prima, on the server, as someone who sees every page:

    docker exec -w /app agentic-worker-1 python -m agentic.prima.shapes <user id> > gives.json
"""

import asyncio
import json
import re
import sys
from typing import Any

from sqlalchemy import select

from ..core.db import SessionLocal
from ..models import PrimaLink
from . import client, routes
from .brief import _flat, _lists, _twins

# A field Prima wrote in its code. Not a day, an id or a person's name used as a key.
_NAME = re.compile(r"[a-z][A-Za-z]{1,28}(\.[a-z][A-Za-z]{1,28})?")
FIELDS = 16  # of one list
LISTS = 4  # of one page


def gives(value: Any) -> str:
    """The lists of an answer and their fields: "departments: name, people, overdue; talk: name,
    reasons; lists: branches" (the last ones had nothing in them)."""
    lists = {n: rows for n, rows in _lists(value, "").items() if n == "rows" or _named(n)}
    out = []
    for name, rows in sorted(lists.items(), key=lambda x: -len(x[1]))[:LISTS]:
        cols = list(dict.fromkeys(c for r in rows[:50] for c in _flat(r)))
        twins = _twins(cols)
        said = [c for c in cols if _NAME.fullmatch(c) and c not in twins and c[:4] != "can."]
        if said:
            out.append(f"{name}: {', '.join(said[:FIELDS])}")
    if isinstance(value, dict):
        if not lists:
            out.append(
                ", ".join([c for c, x in _flat(value).items() if x != [] and _named(c)][:FIELDS])
            )
        if empty := [k for k, x in value.items() if x == [] and _named(k)]:
            out.append(f"lists: {', '.join(empty[:8])}")
    return "; ".join(x for x in out if x)


def _named(path: str) -> bool:
    return all(re.fullmatch(r"[a-z][A-Za-z]{1,28}", p) for p in path.split("."))


async def collect(user_id: str) -> dict[str, str]:
    """Every page that opens without an id, or with only a company's."""
    out: dict[str, str] = {}
    async with SessionLocal() as db:
        link = await db.scalar(select(PrimaLink).where(PrimaLink.user_id == user_id))
        if link is None:
            raise SystemExit("this office user is not linked to Prima")

        async def ask(path: str) -> Any:
            method, query, body = routes.as_sent("GET", path, "", b"")
            ans = await client.call(
                db, workspace_id=link.workspace_id, user_id=user_id, method=method, path=path,
                query=query, body=body, via="agent:page shapes",
            )  # fmt: skip
            return ans.json() if ans.status < 300 else None

        companies = [c["id"] for c in (await ask("api/me"))["companies"]]
        for row in routes.catalog():
            path = str(row["path"])
            places = {p for p in path.split("/") if p.startswith(":")}
            company = places == {":companyId"} or (
                places == {":id"} and path.startswith("api/companies/")
            )
            if row["method"] != "GET" or (places and not company):
                continue
            try:
                value = await ask(re.sub(r":(companyId|id)\b", companies[0], path))
            except Exception as e:  # noqa: BLE001 - a file, or a page that is switched off
                print(path, type(e).__name__, file=sys.stderr)
                continue
            if value and (text := gives(value)):
                out[path] = text
    return out


if __name__ == "__main__":
    found = asyncio.run(collect(sys.argv[1]))
    sys.stdout.buffer.write((json.dumps(found, indent=1, ensure_ascii=False) + "\n").encode())
