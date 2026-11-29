"""P152: owners, admins and the developer open Prima as its CEO record, so the org chart asks the
office who is really looking (people.chart_self): their own staff record, or none."""

from types import SimpleNamespace

from agentic.prima.client import StaffRecord
from agentic.prima.people import Person, chart_self


def rec(rid: str, name: str, **kw: object) -> StaffRecord:
    base: dict[str, object] = {"title": "t", "role": "pwvsb_officer", "entra_oid": None}
    return StaffRecord(id=rid, name=name, can_sign_in=True, **{**base, **kw})  # type: ignore[arg-type]


def person(uid: str, name: str, link: str | None = None) -> Person:
    lk = SimpleNamespace(prima_user_id=link) if link else None
    return Person(user_id=uid, name=name, email=f"{uid}@x.test", role="admin", ms_oid=None, link=lk)  # type: ignore[arg-type]


def who(uid: str, name: str, email: str = "", oid: str | None = None, work: str | None = None):
    m = SimpleNamespace(ms_oid=oid, work_email=work)
    u = SimpleNamespace(id=uid, name=name, email=email or f"{uid}@x.test")
    return m, u


CEO = rec("u-ceo", "Fauzan", top="ceo")


def test_not_on_staff_list_is_nobody() -> None:
    m, u = who("dev", "Fitri Dev")
    assert chart_self(m, u, [person("dev", "Fitri Dev")], [CEO, rec("u-a", "Aminah")]) is None  # type: ignore[arg-type]


def test_the_real_ceo_is_the_ceo_record() -> None:
    m, u = who("own", "Fauzan")
    assert chart_self(m, u, [person("own", "Fauzan")], [CEO]) == "u-ceo"  # type: ignore[arg-type]


def test_microsoft_account_then_email_then_name() -> None:
    staff = [
        CEO,
        rec("u-1", "Zed", entra_oid="oid-1"),
        rec("u-2", "Yan", email="yan@co.test"),
        rec("u-3", "Siti Binti Ali"),
    ]
    m, u = who("a", "Other", oid="OID-1")
    assert chart_self(m, u, [person("a", "Other")], staff) == "u-1"  # type: ignore[arg-type]
    m, u = who("b", "Other", work="Yan@co.test")
    assert chart_self(m, u, [person("b", "Other")], staff) == "u-2"  # type: ignore[arg-type]
    m, u = who("c", "siti binti  ali")
    assert chart_self(m, u, [person("c", "siti binti  ali")], staff) == "u-3"  # type: ignore[arg-type]


def test_never_a_record_linked_to_someone_else_or_a_shared_name() -> None:
    staff = [CEO, rec("u-3", "Siti")]
    m, u = who("c", "Siti")
    taken = [person("c", "Siti"), person("d", "Somebody", link="u-3")]
    assert chart_self(m, u, taken, staff) is None  # type: ignore[arg-type]
    twins = [person("c", "Siti"), person("e", "Siti")]
    assert chart_self(m, u, twins, staff) is None  # type: ignore[arg-type]
    assert chart_self(m, u, [person("c", "Siti")], [CEO, rec("u-3", "Siti", closed=True)]) is None  # type: ignore[arg-type]
