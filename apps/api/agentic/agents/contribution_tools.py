"""P150e: the AI works out EPF, SOCSO, EIS and PCB from a salary file, through Prima.

- prima_contributions_check: Prima reads the salary file as the person (its own reader and
  statutory engine) and says what it found: columns read and not read, people, wage month,
  employer, totals and warnings. Nothing is kept.
- prima_contributions: the same, then Prima processes the file into its Contribution files
  (Saved files) for the employer and month, and a results workbook is saved with the task. The
  person OKs it first (in chat, their request is the OK), views it in Prima, downloads the files
  and submits them.

P170 (Fitri, 2 Dec 2026: "once they upload the staff salary (gaji) file and it is processed, none
of it can be edited anymore ... they can only submit and view"): a file Prima processed is locked.
The AI never keeps a second file for a month that has one (Prima refuses it too), never processes
one without the employer's PERKESO code (it could not be added later), and never edits the
results workbook (office_edit_tools refuses it).

Only figures Prima gives reach the person; the model sees counts, totals, warnings and links,
never a name, an IC or a person's pay (agentic/prima/contributions.py has the whole flow).
"""

import base64
import json
import re
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select

from ..documents import provenance, service, storage
from ..models import DocFile, Membership, User
from ..prima import client, contributions
from ..prima.client import PrimaError
from .prima_tools import _person
from .tools import Tool, ToolContext

# P170: what a processed contribution file allows (Prima's own rule, said to the person).
LOCKED = (
    "locked after processing: it can only be viewed, downloaded and submitted. To correct it, "
    "the Finance Director, the Chief of Staff or the CEO withdraws it in Prima with a reason, "
    "then the salary sheet is uploaded again."
)
# Prima's JSON body is 3 MB; the file goes as base64 (4/3 larger).
MAX_FILE = 2_200_000
FILE_EXT = (".xlsx", ".xlsm", ".xls", ".csv", ".txt", ".tsv", ".docx", ".pdf")
_PERIOD = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
PAY_KEYS = (
    "name id staffNo nationality dob age basic allowance travel ot bonus arrears directorFee "
    "unpaid gross epfEe epfEr socsoEe socsoEr eisEe eisEr skbbk pcb zakat otherDeduction net "
    "bil"
).split()


def _p(props: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": required}


class Stop(Exception):
    """A plain answer for the model instead of a result (a refusal, a question, a problem)."""


def _message(ans: client.Answer) -> str:
    try:
        data = ans.json()
    except ValueError:
        return ans.body.decode("utf-8", "replace")[:300]
    if isinstance(data, dict):
        msg = data.get("message")
        if isinstance(msg, list):
            msg = "; ".join(str(m) for m in msg)
        return str(msg or data.get("error") or "")[:300]
    return str(data)[:300]


async def _prima(ctx: ToolContext, person: str, method: str, path: str, body: Any = None) -> Any:
    raw = b"" if body is None else json.dumps(body, ensure_ascii=False).encode()
    try:
        ans = await client.call(
            ctx.db,
            workspace_id=ctx.workspace.id,
            user_id=person,
            method=method,
            path=path,
            body=raw,
            via=client.via_agent(ctx.agent.name),
        )
    except PrimaError as e:
        raise Stop(f"Error: {e.message}") from e
    if ans.status == 403:
        raise Stop(
            "Refused by Prima: the person you work for may not make contribution files. Only "
            f"{contributions.WHO_CAN} make them in Prima (Staff payroll > Contribution files). "
            "Tell them so, and that one of those people can give you the task. Do not work the "
            f"figures out another way. (Prima said: {_message(ans)})"
        )
    if ans.status >= 400:
        raise Stop(f"Error: Prima could not do it ({ans.status}): {_message(ans)}")
    return ans.json()


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def _employer(employers: list[dict[str, Any]], want: str) -> dict[str, Any] | None:
    w = _norm(want)
    if not w:
        return None
    for e in employers:
        if want == e.get("companyId") or w == _norm(str(e.get("companyName") or "")):
            return e
    near = [e for e in employers if w in _norm(str(e.get("companyName") or ""))]
    return near[0] if len(near) == 1 else None


def _choices(employers: list[dict[str, Any]]) -> str:
    return "; ".join(f"{e.get('companyName')} (id {e.get('companyId')})" for e in employers[:30])


def _uploaded_by(f: DocFile, person: str) -> bool:
    return f.created_by == f"user:{person}" or f.owner_user_id == person


async def _salary_file(ctx: ToolContext, person: str, file_id: str) -> DocFile:
    """The salary file: the one named, else the one attached to this task, else (in chat) the
    one the person uploaded in the last three days."""
    from .doc_tools import _file

    def usable(f: DocFile) -> bool:
        return f.name.lower().endswith(FILE_EXT)

    if file_id:
        f = await _file(ctx, file_id)
        if f is None:
            raise Stop("Error: no such file for you. Give the id of the salary file.")
        # A held-back file (IC numbers) is fine here: its rows go only to Prima, as the
        # person, never to the model. Only the person's own upload or this task's file.
        if f.quarantined and not (
            (ctx.task is not None and f.task_id == ctx.task.id) or _uploaded_by(f, person)
        ):
            raise Stop(
                "Error: that file is held back for review (personal data). The person who "
                "uploaded it can attach it to the task."
            )
        if not usable(f):
            raise Stop(
                "Error: send the salary sheet as Excel, CSV, Word or a PDF printed from Excel."
            )
        return f
    q = select(DocFile).where(DocFile.workspace_id == ctx.workspace.id)
    if ctx.task is not None:
        q = q.where(DocFile.task_id == ctx.task.id)
    else:
        q = q.where(
            DocFile.created_by == f"user:{person}",
            DocFile.source == "upload",
            DocFile.created_at >= datetime.now(UTC) - timedelta(days=3),
        )
    files = [
        f for f in (await ctx.db.scalars(q.order_by(DocFile.created_at.desc()).limit(20))).all()
        if usable(f)
    ]  # fmt: skip
    pay = [f for f in files if f.kind == contributions.PAY_SHEET_KIND] or files
    if len(pay) == 1:
        return pay[0]
    if not pay:
        raise Stop(
            "Error: no salary file found. Ask the person to attach the salary sheet (Excel, "
            "CSV or PDF) to the task, or give its file id."
        )
    names = "; ".join(f"[{f.id}] {f.name}" for f in pay[:8])
    raise Stop(f"QUESTION: several files could be the salary sheet: {names}. Ask the person "
               "which one (ask_human), then call again with its file_id.")  # fmt: skip


def _columns_arg(raw: Any) -> dict[str, str | None] | None:
    if raw in (None, "", {}):
        return None
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError as e:
            raise Stop("Error: columns must be an object of heading -> meaning.") from e
    if not isinstance(raw, dict):
        raise Stop("Error: columns must be an object of heading -> meaning.")
    out: dict[str, str | None] = {}
    for k, v in list(raw.items())[:60]:
        meaning = None if v in (None, "", "none", "ignore") else str(v)
        if meaning is not None and meaning not in PAY_KEYS:
            raise Stop(
                f"Error: {meaning!r} is not a column meaning. Use one of: "
                f"{', '.join(PAY_KEYS)}, or none."
            )
        out[str(k)[:120]] = meaning
    return out


async def _read(ctx: ToolContext, args: dict[str, Any]) -> dict[str, Any]:
    """Who, the employer list, the file and Prima's reading of it (or Stop)."""
    if not client.enabled(ctx.workspace.id):
        raise Stop("Error: Prima is not set up on this server.")
    person = await _person(ctx)
    if person is None:
        raise Stop(
            "Error: contribution files are made only for a person who asked you (in chat, or by "
            "giving you the task). Nobody asked for this one."
        )
    board = await _prima(ctx, person, "GET", "api/staff-pay/contribution-files")
    employers = [e for e in (board.get("employers") or []) if isinstance(e, dict)]
    if not employers:
        raise Stop("Refused by Prima: no employer is open to the person in Contribution files.")
    company = None
    want = str(args.get("company") or "").strip()
    if want:
        company = _employer(employers, want)
        if company is None:
            raise Stop(f"QUESTION: no employer matches {want!r}. Ask the person which one "
                       f"(ask_human): {_choices(employers)}.")  # fmt: skip
    period = str(args.get("period") or "").strip()
    if period and not _PERIOD.match(period):
        raise Stop("Error: give the wage month as YYYY-MM (for example 2026-11).")
    f = await _salary_file(ctx, person, str(args.get("file_id") or "").strip())
    if f.size > MAX_FILE:
        raise Stop(
            "Error: the salary file is larger than 2 MB. Ask the person to keep only the sheet "
            "with the salaries, or to upload it in Prima Contribution files themselves."
        )
    try:
        data = await storage.read(ctx.db, f)
    except storage.StorageError as e:
        raise Stop(f"Error: the file could not be opened: {e}") from e
    body: dict[str, Any] = {"fileName": f.name, "data": base64.b64encode(data).decode()}
    if period:
        body["period"] = period
    if company:
        body["companyId"] = company["companyId"]
    if cols := _columns_arg(args.get("columns")):
        body["columns"] = cols
    read = await _prima(ctx, person, "POST", "api/staff-pay/contribution-files/read", body)
    if not isinstance(read, dict):
        raise Stop("Error: Prima gave no reading of the file.")
    if company is None and read.get("companyId"):
        company = next((e for e in employers if e.get("companyId") == read["companyId"]), None)
    records = [r for r in (board.get("records") or []) if isinstance(r, dict)]
    return {
        "person": person,
        "file": f,
        "read": read,
        "company": company,
        "employers": employers,
        "records": records,
    }


def _rm(v: Any) -> str:
    return f"RM{float(v or 0):,.2f}"


def _head(text: Any) -> str:
    """A column heading as the model sees it: short, one line (headings are the file's words)."""
    return re.sub(r"\s+", " ", re.sub(r"[^\w ./()&%-]", " ", str(text or ""))).strip()[:40]


def _summary(read: dict[str, Any], company: dict[str, Any] | None) -> str:
    """What the model may know: columns, counts, totals and warnings. No name, IC or pay."""
    cols = read.get("columns") or []
    used = [f"{_head(c.get('header'))} -> {c.get('label')}" for c in cols if c.get("key")][:40]
    lines = [
        f"File: {read.get('fileName')} ({read.get('lines')} lines under the heading).",
        f"Employer: {company['companyName'] if company else 'NOT KNOWN'}"
        + (f" (from the {read.get('companyFrom')})" if company and read.get("companyFrom") else ""),
        f"Wage month: {read.get('period') or 'NOT KNOWN'}"
        + (f" (from the {read.get('periodFrom')})" if read.get("periodFrom") else ""),
        "Columns read: " + ("; ".join(used) or "none"),
    ]
    if read.get("unmatched"):
        lines.append(
            "Columns NOT used (no meaning found): "
            + "; ".join(_head(h) for h in read["unmatched"][:15])
        )
    if read.get("unsure"):
        lines.append(
            "Columns read but worth a look: " + "; ".join(_head(h) for h in read["unsure"][:15])
        )
    pv = read.get("preview") or {}
    t = pv.get("totals") or {}
    if t:
        warns = [
            f"{n} {what}"
            for n, what in (
                (t.get("problems"), "with something to fix (no IC, IC not 12 digits, no name)"),
                (t.get("noId"), "with no IC or SOCSO number"),
                (t.get("age60"), "aged 60 or over"),
                (t.get("foreign"), "foreign worker(s)"),
                (t.get("ageUnknown"), "with age not known (under 60 taken)"),
                (t.get("differences"), "whose file figures differ from Prima's"),
            )
            if n
        ]
        lines += [
            f"People: {t.get('people')} ({t.get('inPerkeso')} in the PERKESO file).",
            f"EPF: employee {_rm(t.get('epfEe'))}, employer {_rm(t.get('epfEr'))}.",
            f"SOCSO: employee {_rm(t.get('socsoEe'))}, employer {_rm(t.get('socsoEr'))}.",
            f"EIS: employee {_rm(t.get('eisEe'))}, employer {_rm(t.get('eisEr'))}.",
            f"SKBBK (LINDUNG 24 Jam): {_rm(t.get('skbbk'))}.",
            f"PCB (Prima's estimate, single and no children): {_rm(t.get('pcb'))}"
            + (
                f"; the file's own PCB {_rm(t.get('pcbFile'))}."
                if t.get("pcbFile") is not None
                else "."
            ),
            "Warnings: " + (", ".join(warns) or "none") + ".",
        ]  # fmt: skip
    for d in read.get("fileTotals") or []:
        lines.append(
            f"The file's totals line for "
            f"{contributions.FIGURE_LABEL.get(d.get('key'), d.get('key'))} says "
            f"{_rm(d.get('file'))} but its people add up to {_rm(d.get('read'))}: a line may "
            "be missed."
        )
    for p in (read.get("problems") or [])[:5]:
        lines.append(f"Reader: row {p.get('row')}: {p.get('message')}")
    return "\n".join(lines)


def _question(info: dict[str, Any]) -> str | None:
    read, company = info["read"], info["company"]
    if not read.get("period"):
        return ("QUESTION: the wage month is not in the file or its name. Ask the person which "
                "month (ask_human), then call again with period YYYY-MM.")  # fmt: skip
    if company is None:
        return ("QUESTION: the employer is not clear from the file. Ask the person which "
                f"employer (ask_human): {_choices(info['employers'])}. Then call again with "
                "company.")  # fmt: skip
    return None


async def _check(ctx: ToolContext, args: dict[str, Any]) -> str:
    try:
        info = await _read(ctx, args)
    except Stop as s:
        return str(s)
    text = "Prima read the salary file (nothing kept yet):\n" + _summary(
        info["read"], info["company"]
    )
    if q := _question(info):
        return f"{text}\n\n{q}"
    return (f"{text}\n\nIf the columns are right, call prima_contributions with the same file "
            "(and company/period if the person gave them): Prima processes it and LOCKS it, so "
            "settle the columns, month and employer first.")  # fmt: skip


async def _prepare(ctx: ToolContext, args: dict[str, Any]) -> str:  # noqa: C901
    from ..services import audit

    try:
        info = await _read(ctx, args)
    except Stop as s:
        return str(s)
    read, company, person, f = info["read"], info["company"], info["person"], info["file"]
    if q := _question(info):
        return f"Nothing kept yet.\n{_summary(read, company)}\n\n{q}"
    assert company is not None
    if not read.get("people"):
        return "Error: Prima found no people with wages in this file. Nothing kept."
    # P170: a file for this month that Prima already processed is locked: nothing new is kept.
    held = next(
        (
            r for r in info["records"]
            if r.get("companyId") == company["companyId"]
            and r.get("period") == read["period"]
            and r.get("status") != "withdrawn"
        ),
        None,
    )  # fmt: skip
    if held is not None:
        return (
            f"Nothing kept: Prima already processed the {read['period']} contribution file for "
            f"{company.get('companyName')} (record {held.get('id')}, by {held.get('by')}). It is "
            f"{LOCKED} Tell the person so and give the link {contributions.PRIMA_PAGE}. Do not "
            "try again with another file or another name."
        )
    code = re.sub(r"[^A-Za-z0-9]", "", str(args.get("employer_code") or "")).upper()
    code = code or re.sub(r"[^A-Za-z0-9]", "", str(company.get("socso") or "")).upper()
    if not code:
        # P170: the processed file is locked, so the code cannot be added afterwards.
        return (
            f"Nothing kept yet.\n{_summary(read, company)}\n\nQUESTION: the employer has no "
            "PERKESO employer code kept in Prima, and a processed file is locked (the code "
            "cannot be added later). Ask the person for the 12-character code (ask_human), then "
            "call again with employer_code. Or they set the employer's SOCSO number in Prima "
            "Staff payroll (employer numbers) first."
        )
    try:
        saved = await _prima(
            ctx,
            person,
            "POST",
            "api/staff-pay/contribution-files",
            {
                "companyId": company["companyId"],
                "period": read["period"],
                "fileName": (contributions.DRAFT_PREFIX + f.name)[:160],
                "employerCode": code,
                "mycoid": "",
                "rows": read["people"],
            },
        )
    except Stop as s:
        return str(s)
    if not isinstance(saved, dict) or not saved.get("id"):
        return "Error: Prima did not process the file."

    # The results workbook, from Prima's figures only.
    m = await ctx.db.get(Membership, (ctx.workspace.id, person))
    u = await ctx.db.get(User, person)
    who = (u.name if u is not None else "") or person
    data = contributions.workbook(
        company=str(company.get("companyName") or company["companyId"]),
        period=str(read["period"]),
        file_name=f.name,
        prepared_for=who,
        agent=ctx.agent.name,
        read=read,
        saved=saved,
        link=contributions.PRIMA_PAGE,
    )
    branch = (ctx.task.branch_id if ctx.task is not None else None) or ctx.agent.branch_id
    lang = await provenance.folder_lang(ctx.db, ctx.workspace.id, branch)
    folder = await provenance.ai_folder(
        ctx.db, ctx.workspace.id, branch, "custom",
        own_name="Caruman gaji" if lang == "ms" else "Payroll contributions",
    )  # fmt: skip
    stem = re.sub(
        r"[^\w .()-]+", " ", f"Contributions {read['period']} {company.get('companyName') or ''}"
    )
    out = await service.create_file(
        ctx.db,
        workspace_id=ctx.workspace.id,
        name=re.sub(r"\s+", " ", stem).strip()[:150] + ".xlsx",
        data=data,
        created_by=f"agent:{ctx.agent.id}",
        branch_id=branch,
        task_id=ctx.task.id if ctx.task is not None else None,
        agent_id=ctx.agent.id,
        source="generated",
        status="ready",
        folder=folder,
        department_id=f.department_id or (m.department_id if m is not None else None),
        owner_user_id=person,
    )
    t = saved.get("totals") or {}
    out.restricted = True  # pay data: the payroll people, never the whole company
    out.kind = contributions.RESULT_KIND
    out.title = out.name.rsplit(".", 1)[0]
    out.summary = (
        f"EPF, SOCSO, EIS and PCB for {t.get('people')} people, {read['period']}, worked by "
        f"Prima from {f.name}. Processed and locked in Prima Contribution files (not "
        "submitted). A read-only copy: it cannot be edited."
    )[:1000]
    out.text = out.summary
    out.fields = {"Prima record": str(saved["id"]), "Salary file": f"{f.name} [{f.id}]"}
    await audit.record(
        ctx.db,
        ctx.workspace.id,
        f"agent:{ctx.agent.id}",
        "prima.contributions.prepared",
        target=str(saved["id"]),
        after={
            "for": f"user:{person}",
            "company": company["companyId"],
            "period": read["period"],
            "people": t.get("people"),
            "salary_file": f.id,
            "workbook": out.id,
            "task_id": ctx.task.id if ctx.task is not None else None,
        },
    )
    await ctx.db.commit()
    return "\n".join(
        [
            f"Done. Prima processed and locked the contribution file for "
            f"{company.get('companyName')}, {read['period']} (record {saved['id']}, named "
            f'"{saved.get("fileName")}"). Nothing was submitted to KWSP or PERKESO and nothing '
            "was paid.",
            _summary(read, company),
            "",
            "Links for your reply (give both):",
            f"- Prima Contribution files, Saved files: {contributions.PRIMA_PAGE}",
            f"- Results workbook (per person: wages, EPF, SOCSO, EIS, SKBBK, PCB, warnings): "
            f"/api/files/{out.id}/download (file [{out.id}] {out.name}, folder {out.folder})",
            "",
            "Tell the person in a few lines: the totals and warnings above, the two links, and "
            "that THEY view it in Prima, then download the PERKESO file for ASSIST (.txt) and "
            "the EPF list from Saved files, submit them on ASSIST and i-Akaun themselves and "
            f"mark it submitted there. It is {LOCKED} PCB here is Prima's estimate; the real "
            "PCB comes from LHDN e-PCB. Do not list names, IC numbers or anyone's pay in your "
            "reply.",
        ]
    )


CONTRIBUTION_TOOLS = [
    Tool(
        "prima_contributions_check",
        "Read a salary file in Prima",
        "EPF / KWSP, SOCSO / PERKESO, EIS / SIP, SKBBK and PCB from a salary sheet (Excel, CSV, "
        "Word or PDF) a person attached: Prima reads it as them and says which columns it read "
        "and did not, the people, the wage month, the employer, the totals and the warnings. "
        "Keeps nothing. Never read the salary rows yourself or work these figures out yourself.",
        _p(
            {
                "file_id": {
                    "type": "string",
                    "description": "the salary file (default: the one attached)",
                },
                "company": {
                    "type": "string",
                    "description": "employer name or Prima id, if the person said",
                },
                "period": {
                    "type": "string",
                    "description": "wage month YYYY-MM, if the person said",
                },
                "columns": {
                    "type": "object",
                    "description": "heading -> meaning fixes, e.g. {'ELAUN KHAS': 'allowance'}",
                },
            },
            [],
        ),
        "low",
        "allow",
        _check,
    ),
    Tool(
        "prima_contributions",
        "Prepare contribution files in Prima",
        "When a person asks to calculate EPF / KWSP, SOCSO / PERKESO, EIS or PCB for a salary "
        "file: Prima counts every figure and processes the file into its Contribution files for "
        "that employer and month, LOCKED (nothing in it can be changed after), and a results "
        "workbook is saved with the task. Run prima_contributions_check first. Returns the "
        "totals, warnings and the two links to give the person. The person views, downloads "
        "and submits; you never submit or pay.",
        _p(
            {
                "file_id": {
                    "type": "string",
                    "description": "the salary file (default: the one attached)",
                },
                "company": {"type": "string", "description": "employer name or Prima id"},
                "period": {"type": "string", "description": "wage month YYYY-MM"},
                "employer_code": {
                    "type": "string",
                    "description": "PERKESO employer code, if given",
                },
                "columns": {
                    "type": "object",
                    "description": "heading -> meaning fixes from the check",
                },
            },
            [],
        ),
        "medium",
        "ask",
        _prepare,
    ),
]
