"""P171 (Fitri, 2 Dec 2026: "SharePoint links are detected, but OneDrive links are not ... make it
so they can link files/folders from OneDrive directly"): every shape of OneDrive link people copy
is read, and opened with the right Microsoft account.

- OneDrive for Business share links (/:f:/g/personal/..., /:x:/g/...) go through /shares;
- browser addresses (onedrive.aspx?id=..., /my?id=..., /personal/u/Documents/X, a OneDrive's top,
  "Shared" views whose folder is on another site's `listurl`, /:w:/r/ real-path links) are read
  by their path; someone else's OneDrive that the person may not list as a whole falls back to the
  folder's own plain address through /shares;
- personal OneDrive (onedrive.live.com, 1drv.ms) opens only with a personal Microsoft account
  (main or extra) that allowed file reading; without one the answer says so and offers to connect
  it; "Allow OneDrive" asks a personal account for Files.Read.All only (never Sites.Read.All).

Microsoft is faked; synthetic people and tenants only (contoso, example.com).
"""

from urllib.parse import parse_qs, urlparse

import pytest
from sqlalchemy import delete

from agentic.core import crypto
from agentic.core.db import SessionLocal
from agentic.core.valkey import valkey
from agentic.microsoft import app as ms_app
from agentic.microsoft import auth
from agentic.microsoft.domains import CONSUMER_TENANT
from agentic.microsoft.errors import Forbidden, NotFound
from agentic.models import MicrosoftAccount
from agentic.sharepoint import library as linked
from agentic.sharepoint import links
from agentic.sharepoint.models import LinkedSource

from .conftest import csrf
from .test_agents import llm, office, temporal  # noqa: F401
from .test_microsoft import TENANT, user_id
from .test_p63_microsoft_signin import sso  # noqa: F401
from .test_p168_ms_personal import _accounts, _open

MY = "contoso-my.sharepoint.com"
BOSS = "/personal/boss_contoso_com"
SHARE_F = f"https://{MY}/:f:/g/personal/boss_contoso_com/EkAbCdEfGh?e=x1Y2z3"
SHARE_X = f"https://{MY}/:x:/g/personal/boss_contoso_com/EQxYz?e=abc"
REAL_W = f"https://{MY}/:w:/r/personal/boss_contoso_com/Documents/Plan%202026.docx?d=w1&csf=1&web=1"
ONEDRIVE_ASPX = (
    f"https://{MY}/personal/boss_contoso_com/_layouts/15/onedrive.aspx"
    "?id=%2Fpersonal%2Fboss_contoso_com%2FDocuments%2FSOP%202026&view=0"
)
MY_ID = f"https://{MY}/my?id=%2Fpersonal%2Fme_contoso_com%2FDocuments%2FHR&ga=1"
SHARED_VIEW = (
    f"https://{MY}/_layouts/15/onedrive.aspx?id=%2Fsites%2FHQ%2FShared%20Documents%2F2026"
    "&listurl=https%3A%2F%2Fcontoso.sharepoint.com%2Fsites%2FHQ%2FShared%20Documents&view=0"
)
LIVE = "https://onedrive.live.com/?id=ABC123DEF4567890%21105&cid=ABC123DEF4567890"
LIVE_RESID = "https://onedrive.live.com/redir?resid=ABC123DEF4567890!106&authkey=!AbC"
SHORT = "https://1drv.ms/f/s!AmNoPqRsTuV"


# ---------------------------------------------------------------- reading the link


def test_every_onedrive_shape_is_accepted():
    for url in (SHARE_F, SHARE_X, REAL_W, ONEDRIVE_ASPX, MY_ID, SHARED_VIEW, LIVE, SHORT):
        assert links.check_link(url) == url
        assert links.provider_of(url) == "onedrive"


def test_onedrive_for_business_addresses_are_read_by_their_path():
    assert links.folder_path(ONEDRIVE_ASPX) == (MY, f"{BOSS}/Documents/SOP 2026")
    assert links.folder_path(MY_ID) == (MY, "/personal/me_contoso_com/Documents/HR")
    # A "Shared" view: the folder lives on the site its listurl names.
    assert links.folder_path(SHARED_VIEW) == (
        "contoso.sharepoint.com",
        "/sites/HQ/Shared Documents/2026",
    )
    # Someone's OneDrive at its top is its Documents.
    top = f"https://{MY}{BOSS}/_layouts/15/onedrive.aspx"
    assert links.folder_path(top) == (MY, f"{BOSS}/Documents")
    # A library view and a plain folder path.
    view = f"https://{MY}{BOSS}/Documents/Forms/All.aspx"
    assert links.folder_path(view) == (MY, f"{BOSS}/Documents")
    plain = f"https://{MY}{BOSS}/Documents/Leave%20forms"
    assert links.folder_path(plain) == (MY, f"{BOSS}/Documents/Leave forms")
    # A real-path link carries the address after /r/.
    assert links.folder_path(REAL_W) == (MY, f"{BOSS}/Documents/Plan 2026.docx")
    # Sharing links and personal OneDrive go through /shares (or their ids).
    assert links.folder_path(SHARE_F) is None and links.folder_path(SHARE_X) is None
    assert links.folder_path(LIVE) is None and links.folder_path(SHORT) is None
    # Their own OneDrive's top, without an id.
    assert links.folder_path(f"https://{MY}/my") is None
    assert links.is_my_root(f"https://{MY}/my") and not links.is_my_root(MY_ID)
    assert links.name_guess(ONEDRIVE_ASPX) == "SOP 2026"


def test_personal_onedrive_is_told_apart_and_read_by_its_ids():
    assert links.is_personal_link(LIVE) and links.is_personal_link(SHORT)
    assert not links.is_personal_link(SHARE_F) and not links.is_personal_link(ONEDRIVE_ASPX)
    assert links.personal_target(LIVE) == ("ABC123DEF4567890", "ABC123DEF4567890!105", "")
    assert links.personal_target(LIVE_RESID) == ("ABC123DEF4567890", "ABC123DEF4567890!106", "")
    path_form = "https://onedrive.live.com/?id=%2Fpersonal%2Fabc123def4567890%2FDocuments%2FHR"
    assert links.personal_target(path_form) == ("abc123def4567890", "", "HR")
    assert links.personal_target(SHORT) is None
    assert links.personal_target(SHARE_F) is None
    assert links.is_personal_source("abc123def4567890", "")
    assert links.is_personal_source("b!xYz", "https://1drv.ms/f/s!AmNo")
    assert not links.is_personal_source("b!xYz", f"https://{MY}{BOSS}/Documents/HR")
    assert not links.is_personal_source("contoso.sharepoint.com,s1,w1", "")


def _item(iid: str, name: str, drive: str, folder: bool = True) -> dict:
    out = {
        "id": iid,
        "name": name,
        "webUrl": f"https://x/{name}",
        "parentReference": {"driveId": drive},
    }
    out["folder" if folder else "file"] = {}
    return out


class FakeGraph:
    """Graph with a few answers by path; anything else is not found."""

    def __init__(self, answers: dict) -> None:
        self.answers = answers
        self.calls: list[str] = []

    async def request(self, method, path, *, params=None, prefer=None, **_):
        self.calls.append(path)
        got = self.answers.get(path)
        if isinstance(got, Exception):
            raise got
        if got is None:
            raise NotFound(f"no {path}", 404)
        return got


def shares(url: str) -> str:
    return f"/shares/{links.share_id(url)}/driveItem"


async def test_someone_elses_onedrive_falls_back_to_the_folders_own_address():
    """The owner's whole OneDrive is closed to the person (403): the folder they were given is
    asked for by its plain address."""
    plain = f"https://{MY}{BOSS}/Documents/SOP%202026"
    g = FakeGraph(
        {
            f"/sites/{MY}:{BOSS}": Forbidden("accessDenied", 403),
            shares(plain): _item("it-sop", "SOP 2026", "b!boss"),
        }
    )
    item = await links.resolve(g, ONEDRIVE_ASPX)  # type: ignore[arg-type]
    assert (item.drive_id, item.item_id, item.name) == ("b!boss", "it-sop", "SOP 2026")
    assert g.calls == [f"/sites/{MY}:{BOSS}", shares(plain)]


async def test_a_refusal_is_what_is_said_when_nothing_opens_it():
    g = FakeGraph({f"/sites/{MY}:{BOSS}": Forbidden("accessDenied", 403)})
    with pytest.raises(Forbidden):  # "cannot open", not "not found"
        await links.resolve(g, ONEDRIVE_ASPX)  # type: ignore[arg-type]
    assert g.calls[-1] == shares(ONEDRIVE_ASPX)


async def test_my_own_onedrive_by_path_and_at_its_top():
    me = "/personal/me_contoso_com"
    g = FakeGraph(
        {
            f"/sites/{MY}:{me}": {"id": f"{MY},s1,w1"},
            f"/sites/{MY}%2Cs1%2Cw1/drives": {
                "value": [{"id": "b!me", "webUrl": f"https://{MY}{me}/Documents"}]
            },
            "/drives/b%21me/root:/HR:": _item("it-hr", "HR", "b!me"),
            "/me/drive/root": {"id": "root-1", "name": "root", "folder": {}, "parentReference": {}},
            "/me/drive": {"id": "b!me"},
        }
    )
    item = await links.resolve(g, MY_ID)  # type: ignore[arg-type]
    assert (item.drive_id, item.item_id) == ("b!me", "it-hr")
    assert not any(c.startswith("/shares/") for c in g.calls)
    top = await links.resolve(g, f"https://{MY}/my")  # type: ignore[arg-type]
    assert (top.drive_id, top.item_id, top.name) == ("b!me", "root-1", "OneDrive")


async def test_share_links_and_personal_onedrive_resolve():
    g = FakeGraph(
        {
            shares(SHARE_F): _item("it-f", "Boss SOPs", "b!boss"),
            shares(SHORT): _item("ABC!7", "Photos and SOP", "abc123def4567890"),
            "/drives/ABC123DEF4567890/items/ABC123DEF4567890%21105": _item(
                "ABC123DEF4567890!105", "Kerja", "abc123def4567890"
            ),
        }
    )
    assert (await links.resolve(g, SHARE_F)).item_id == "it-f"  # type: ignore[arg-type]
    assert (await links.resolve(g, SHORT)).drive_id == "abc123def4567890"  # type: ignore[arg-type]
    live = await links.resolve(g, LIVE)  # type: ignore[arg-type]
    assert (live.drive_id, live.name) == ("abc123def4567890", "Kerja")


# ---------------------------------------------------------------- which account opens it


async def _personal_with_files(main_id: str) -> None:
    async with SessionLocal() as db:
        a = await db.get(MicrosoftAccount, main_id)
        a.scopes = f"{ms_app.EXTRA_SCOPES} Files.Read.All"
        a.token_enc = crypto.encrypt("refresh-personal", a.aad)
        await db.commit()
    await valkey().set(f"mstok:{main_id}", "tok-personal", ex=600)


async def test_a_personal_onedrive_link_needs_a_personal_account_that_reads_files(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    sso,  # noqa: F811
    monkeypatch,
):
    await office(client)
    ws = await _open(client)
    owner, _ = await user_id("owner@example.com")
    main_id, work_id = await _accounts(ws, owner)  # personal main + work beside it
    h = csrf(client)

    # No personal account may read files yet: said plainly, nothing asked of Microsoft.
    r = await client.post("/api/library/linked/resolve", json={"url": SHORT}, headers=h)
    assert r.status_code == 409, r.text
    assert r.json()["code"] == "personal_onedrive_needed"
    assert "personal Microsoft account" in r.json()["message"]

    # "Allow OneDrive": the personal account signs in again, asked for Files.Read.All only.
    r = await client.post(
        "/api/integrations/microsoft/connect",
        json={"with_files": True, "onedrive_personal": True},
        headers=h,
    )
    assert r.status_code == 200, r.text
    u = urlparse(r.json()["url"])
    q = parse_qs(u.query)
    assert u.path.startswith("/common/oauth2")
    assert q["login_hint"] == ["me@outlook.com"]
    scope = q["scope"][0].split()
    assert "Files.Read.All" in scope and "Sites.Read.All" not in scope
    assert "Mail.ReadWrite" in scope and "Team.ReadBasic.All" not in scope

    # Allowed: the link opens with the personal account's token, never the work one.
    await _personal_with_files(main_id)
    used: list[str] = []

    async def resolve(g, url):
        used.append(await g._token(False))  # noqa: SLF001
        return links.Item("abc123def4567890", "ABC!7", "Kerja", "https://1drv.ms/f/s!x", True)

    async def walk(g, item, **_):
        return links.Walk(files=[], skipped=0)

    monkeypatch.setattr(links, "resolve", resolve)
    monkeypatch.setattr(links, "walk", walk)
    r = await client.post("/api/library/linked/resolve", json={"url": SHORT}, headers=h)
    assert r.status_code == 200, r.text
    assert used == ["tok-personal"] and r.json()["provider"] == "onedrive"

    # Its sync reads with the same personal account.
    async with SessionLocal() as db:
        src = LinkedSource(
            workspace_id=ws,
            connected_by=owner,
            connected_by_name="Owner",
            provider="onedrive",
            drive_id="abc123def4567890",
            item_id="ABC!7",
            name="Kerja",
            web_url="https://1drv.ms/f/s!x",
        )
        acct = await linked.account_of(db, src)
        assert acct is not None and acct.id == main_id
        src.web_url, src.drive_id = f"https://{MY}{BOSS}/Documents/HR", "b!boss"
        acct = await linked.account_of(db, src)
        assert acct is not None and acct.id == main_id  # the main account, as before
    assert work_id


async def test_allow_onedrive_with_no_personal_account_adds_one(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    sso,  # noqa: F811
):
    await office(client)
    ws = await _open(client)
    owner, _ = await user_id("owner@example.com")
    main_id, _ = await _accounts(ws, owner)
    async with SessionLocal() as db:
        await db.execute(delete(MicrosoftAccount).where(MicrosoftAccount.id == main_id))
        await db.commit()
    r = await client.post(
        "/api/integrations/microsoft/connect",
        json={"with_files": True, "onedrive_personal": True},
        headers=csrf(client),
    )
    assert r.status_code == 200, r.text
    u = urlparse(r.json()["url"])
    q = parse_qs(u.query)
    assert u.path.startswith("/common/oauth2") and "login_hint" not in q
    assert "Files.Read.All" in q["scope"][0].split()


async def test_a_personal_account_refreshes_without_sharepoint(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    sso,  # noqa: F811
    monkeypatch,
):
    await office(client)
    ws = await _open(client)
    owner, _ = await user_id("owner@example.com")
    main_id, _ = await _accounts(ws, owner)
    await _personal_with_files(main_id)
    asked: list[str] = []

    async def token_call(tenant, form):
        asked.append(form.get("scope", ""))
        return 200, {
            "access_token": "fresh",
            "refresh_token": "rt-2",
            "scope": form.get("scope", ""),
            "expires_in": 3600,
        }

    monkeypatch.setattr(auth, "_token_call", token_call)
    async with SessionLocal() as db:
        a = await db.get(MicrosoftAccount, main_id)
        a.scopes = f"{a.scopes} Sites.Read.All"  # as a sign-in may have kept it
        await db.commit()
        assert await auth.access_token(db, a, force=True) == "fresh"
    assert asked and "Files.Read.All" in asked[0].split()
    assert "Sites.Read.All" not in asked[0].split()
    assert CONSUMER_TENANT and TENANT
