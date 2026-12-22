"""P143b: the Library's units (the owner, 27 Nov 2026: "In the Library, instead of company,
add HR unit, Audit unit and Kewangan unit").

The three central units are departments of the group employer, PWVSB ("PW Venture Sdn Bhd
(PWVSB)"), as Prima's org mirror makes them (prima/mirror.py DEPARTMENT_LABEL): Human
Resources, ACT (Audit, Compliance and Transformation) and Finance. Each unit's folder space is
that department's files: the same files, folders, uploads and actions as a company folder,
narrowed to the department.

A unit is found by the mirror's key, the department's slug or its name (a department may have
been renamed in Prima's chart; the mirror keeps the slug it was made with), never by a stored
id. When the group employer has several matches, its own departments win; without a PWVSB
company, the company holding the most of the three is used. A unit missing from the workspace
is simply not offered.

Who opens a unit: exactly who reads a department's files today (api/scope.py, documents
service, knowledge/search.sees): the workspace roles (owner, admin, IT support, management,
HR...), a branch manager or group HOD of that company, and the department's own HOD,
supervisor and staff. Nothing here widens what anyone sees: inside a unit every list is still
the person's visible files (documents.service.visible_files), narrowed to the department.
"""

import re
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..i18n import Msg
from ..models import Branch, Department, DocFile, Workspace

# (key, the mirror's department key, the label as the owner wrote it: Malay first).
UNITS: tuple[tuple[str, str, str], ...] = (
    ("hr", "hr", Msg("Unit HR")),
    ("audit", "audit", Msg("Unit Audit")),
    ("finance", "finance", Msg("Unit Kewangan")),
    # P170 (Fitri, 2 Dec 2026): four more units. Prima's chart has no department for them, so
    # the office makes each one in the group employer when it is missing (`ensure`, at the API's
    # start), named as below; found again by its slug or name like the first three.
    ("warehouse_inventory", "warehouse_inventory", Msg("Warehouse Inventory")),
    ("asset_prisma", "asset_prisma", Msg("Asset Prisma")),
    ("logistic", "logistic", Msg("Logistic")),
    ("ap_administrator", "ap_administrator", Msg("AP Administrator")),
    # P212 (Fitri, 22 Dec 2026: "make sure the units are considered as central departments, which
    # is PWVSB"): the rest of Prima's central departments, of the group employer only.
    ("operations", "operations", Msg("Operations")),
    ("procurement", "procurement", Msg("Procurement")),
    ("fwm", "fwm", Msg("Foreign Worker Management")),
    ("it", "it", Msg("IT")),
    ("chief_of_staff", "chief_of_staff", Msg("Chief of Staff office")),
    ("director_office", "director_office", Msg("Director Office")),
    ("legal", "legal", Msg("Legal")),
    ("pdpa", "pdpa", Msg("PDPA")),
    ("marketing", "marketing", Msg("Marketing")),
    ("arms_control", "arms_control", Msg("Arms Control")),
    ("cms", "cms", Msg("CMS command centre")),
)
UNIT_KEYS = tuple(u[0] for u in UNITS)
# The units an office without the group employer may have too (a company of its own holds them).
ANYWHERE = frozenset(
    {"hr", "audit", "finance", "warehouse_inventory", "asset_prisma", "logistic",
     "ap_administrator"}
)  # fmt: skip

# P170: the units the office makes itself when missing: key -> the department's name.
MADE: dict[str, str] = {
    "warehouse_inventory": "Warehouse Inventory",
    "asset_prisma": "Asset Prisma",
    "logistic": "Logistic",
    "ap_administrator": "AP Administrator",
    # P212: named as Prima's own departments are (prima/mirror.DEPARTMENT_LABEL), so the sync
    # puts people in the same ones.
    "operations": "Operations",
    "procurement": "Procurement and Inventory",
    "fwm": "Foreign Worker Management",
    "it": "IT",
    "chief_of_staff": "Chief of Staff office",
    "director_office": "Director Office",
    "legal": "Legal",
    "pdpa": "PDPA",
    "marketing": "Marketing",
    "arms_control": "Arms Control",
    "cms": "CMS command centre",
}

# Other names a unit's department goes by (slugs), besides the mirror's label and key.
ALIASES: dict[str, set[str]] = {
    "hr": {"hr", "human-resources", "human-resource", "unit-hr", "sumber-manusia"},
    "audit": {"audit", "unit-audit", "act", "audit-compliance-and-transformation"},
    "finance": {"finance", "unit-kewangan", "kewangan"},
    "warehouse_inventory": {"warehouse-inventory", "unit-warehouse-inventory", "inventori-gudang"},
    "asset_prisma": {"asset-prisma", "unit-asset-prisma", "aset-prisma"},
    "logistic": {"logistic", "logistics", "unit-logistic", "logistik", "transport"},
    "ap_administrator": {"ap-administrator", "unit-ap-administrator", "ap-admin"},
}
GROUP_MARKS = ("pwvsb", "pw venture", "pw-venture")


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")[:70]


def _wanted(mirror_key: str) -> set[str]:
    from ..prima.mirror import DEPARTMENT_LABEL

    label = DEPARTMENT_LABEL.get(mirror_key, "") or MADE.get(mirror_key, "")
    out = set(ALIASES.get(mirror_key, set()))
    out.add(mirror_key.replace("_", "-"))
    if label:
        out.add(slugify(label))
    return out


def _matches(d: Department, wanted: set[str]) -> bool:
    return (d.slug or "") in wanted or slugify(d.name) in wanted


def _is_group(b: Branch, prima_id: str) -> bool:
    text = f"{b.name} {b.slug} {prima_id}".lower()
    return any(m in text for m in GROUP_MARKS)


@dataclass
class Unit:
    key: str
    label: str
    department: Department
    branch: Branch


async def find(db: AsyncSession, workspace_id: str) -> list[Unit]:
    """The units this workspace has, in order (missing ones left out)."""
    branches = {
        b.id: b
        for b in (await db.scalars(select(Branch).where(Branch.workspace_id == workspace_id)))
    }
    depts = list(
        (
            await db.scalars(
                select(Department)
                .where(Department.workspace_id == workspace_id)
                .order_by(Department.position, Department.name)
            )
        ).all()
    )
    hits: dict[str, list[Department]] = {
        key: [d for d in depts if d.branch_id in branches and _matches(d, _wanted(mk))]
        for key, mk, _ in UNITS
    }
    if not any(hits.values()):
        return []
    central = [k for k, _, _ in UNITS if k in ANYWHERE]
    settings = await db.scalar(select(Workspace.settings).where(Workspace.id == workspace_id))
    prima_ids = dict((settings or {}).get("prima_companies") or {})
    groups = [bid for bid, b in branches.items() if _is_group(b, str(prima_ids.get(bid) or ""))]
    home: str | None = None
    for bid in groups:  # the group employer: the one that holds the units
        if any(d.branch_id == bid for ds in hits.values() for d in ds):
            home = bid
            break
    if home is None:  # no PWVSB here: the company holding the most of the three
        held: dict[str, int] = {}
        for k in central:
            for bid in {d.branch_id for d in hits[k]}:
                held[bid] = held.get(bid, 0) + 1
        for k in hits:
            if k not in ANYWHERE:
                hits[k] = []
        if not held:
            return []
        home = sorted(held, key=lambda b: (-held[b], branches[b].name.lower(), b))[0]
    out: list[Unit] = []
    for key, _, label in UNITS:
        d = next((x for x in hits[key] if x.branch_id == home), None)
        if d is not None:
            out.append(Unit(key=key, label=label, department=d, branch=branches[home]))
    return out


def may_open(principal: object, d: Department) -> bool:
    """Who reads a department's files today (no wider): the workspace roles, a branch manager
    or group HOD of its company, and the department's own HOD, supervisor and staff. P144: and
    whoever was given the unit (or its department) on the Members page (knowledge/grants.py)."""
    from . import area, grants

    sc = principal.scope  # type: ignore[attr-defined]
    if area.reads_all(principal):
        return True
    g = grants.of(principal)
    if g is not None and g.department(d.id):
        return True
    a = area.of(principal)
    if a is not None:  # P212: by their Prima post
        return a.opens(d.branch_id, d.id)
    if grants.units_only(principal):  # P170: a Unit HOD opens the units given to them only
        return False
    if not sc.in_branch(d.branch_id):
        return False
    if sc.kind == "branch":
        return True
    return sc.department_id == d.id


def reads_whole(principal: object, d: Department) -> bool:
    """P212: do they see every file of the unit, or only their own and the shared ones?"""
    from . import area, grants

    a = area.of(principal)
    if a is None or a.manages(d.branch_id, d.id) or d.branch_id in a.plain_companies:
        return True
    g = grants.of(principal)
    return g is not None and g.department(d.id)


async def file_count(db: AsyncSession, principal: object, d: Department) -> int:
    """The files of the unit this person sees (the Files rules, narrowed to the department)."""
    from ..documents import service

    q = select(DocFile.id).where(
        DocFile.workspace_id == d.workspace_id,
        DocFile.branch_id == d.branch_id,
        DocFile.department_id == d.id,
    )
    q = service.visible_files(q, principal)
    return int(await db.scalar(select(func.count()).select_from(q.subquery())) or 0)


# ---------------------------------------------------------------- P170 the units made here


async def ensure(db: AsyncSession, workspace_id: str) -> list[str]:
    """Make the units of MADE this workspace is missing, as departments of the company that
    holds the units (the group employer, PWVSB; else the company holding most of them). Runs
    again any time: a unit already there (by slug or name, anywhere in that company) is left
    as it is. Nothing is made without such a company. The caller commits. Returns the keys
    made."""
    from ..core.ids import new_id

    have = {u.key: u for u in await find(db, workspace_id)}
    group = any(_is_group(u.branch, "") for u in have.values())
    if have and not group:
        settings = await db.scalar(select(Workspace.settings).where(Workspace.id == workspace_id))
        ids = dict((settings or {}).get("prima_companies") or {})
        group = any(_is_group(u.branch, str(ids.get(u.branch.id) or "")) for u in have.values())
    # P212: Prima's other central departments only in the group employer.
    missing = [k for k in MADE if k not in have and (k in ANYWHERE or group or not have)]
    if not missing:
        return []
    home = next(iter(have.values())).branch if have else None
    if home is None:
        settings = await db.scalar(select(Workspace.settings).where(Workspace.id == workspace_id))
        prima_ids = dict((settings or {}).get("prima_companies") or {})
        groups = [
            b
            for b in (
                await db.scalars(
                    select(Branch).where(Branch.workspace_id == workspace_id).order_by(Branch.name)
                )
            ).all()
            if _is_group(b, str(prima_ids.get(b.id) or ""))
        ]
        home = groups[0] if groups else None
    if home is None:
        return []
    rows = list((await db.scalars(select(Department).where(Department.branch_id == home.id))).all())
    slugs = {d.slug for d in rows}
    position = max((d.position for d in rows), default=0)
    made: list[str] = []
    for key in missing:
        if any(_matches(d, _wanted(key)) for d in rows):
            continue
        slug = key.replace("_", "-")
        while slug in slugs:
            slug += "-2"
        position += 1
        d = Department(
            id=new_id("dp"),
            workspace_id=workspace_id,
            branch_id=home.id,
            name=MADE[key],
            slug=slug,
            position=position,
        )
        db.add(d)
        rows.append(d)
        slugs.add(slug)
        made.append(key)
    if made:
        await db.flush()
    return made


async def run_at_startup() -> None:
    """At the API's start: every workspace gets the units it is missing. Never fails."""
    import logging

    from ..core.db import SessionLocal

    log = logging.getLogger(__name__)
    try:
        async with SessionLocal() as db:
            ids = list((await db.scalars(select(Workspace.id))).all())
        for ws in ids:
            async with SessionLocal() as db:
                made = await ensure(db, ws)
                await db.commit()
                if made:
                    log.info("library units: made %s in %s", ", ".join(made), ws)
    except Exception:  # noqa: BLE001
        log.warning("library units: start-up step failed", exc_info=True)
