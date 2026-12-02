"""P80: a pasted SharePoint / OneDrive link, and the read-only Graph calls on what it points to.

Only https links on *.sharepoint.com, onedrive.live.com or 1drv.ms are accepted: anything
else is refused before Microsoft is asked. A link (a sharing link or a plain folder address)
is resolved with GET /shares/{u!base64url(link)}/driveItem using the person's own delegated
token, so it opens exactly what that person may already open, nothing more.

P171 (Fitri, 2 Dec 2026: "SharePoint links are detected, but OneDrive links are not ... make it so
they can link files/folders from OneDrive directly"): OneDrive for Business addresses (onedrive.aspx
or /my with `id=`, "Shared" views whose folder lives on another site (`listurl`), someone's
OneDrive top, "/:w:/r/" real-path links) are read by their path like SharePoint's, and a folder
whose owner's whole OneDrive the person may not list is asked for by its own address through
/shares. Personal OneDrive (onedrive.live.com, 1drv.ms) is opened only with a personal Microsoft
account (linked_sources picks it): a work sign-in can never open it.

A folder is walked breadth-first (sorted by name, so a capped walk always keeps the same
files), down to settings.sharepoint_max_depth and up to sharepoint_max_files supported files
and sharepoint_max_folders folders. Only Word, Excel, PowerPoint, PDF, text, Markdown and CSV
files are taken. A file's content is downloaded into memory (never stored) from the short
pre-signed address Graph redirects to; that address must be https on Microsoft's file hosts.
"""

import base64
import re
import time
import urllib.parse
from collections import deque
from dataclasses import dataclass, field
from typing import Any

import httpx

from ..core.config import settings
from ..i18n import Msg
from ..microsoft import http
from ..microsoft.errors import GraphError
from ..microsoft.graph import GRAPH, Graph

TYPES = (".docx", ".xlsx", ".pptx", ".pdf", ".txt", ".md", ".csv")
LINK_HOSTS = ("sharepoint.com",)  # and any subdomain: contoso.sharepoint.com, -my.
EXACT_HOSTS = frozenset({"onedrive.live.com", "1drv.ms"})
# Where Graph's pre-signed download addresses live (SharePoint, OneDrive for Business and
# personal OneDrive). Nothing else is ever fetched.
DOWNLOAD_HOSTS = ("sharepoint.com", "1drv.com", "livefilestore.com", "live.net", "onedrive.com")
ITEM_FIELDS = "id,name,webUrl,file,folder,size,eTag,cTag,parentReference,lastModifiedDateTime"
MAX_LINK = 2000
PAGE = 200


class BadLink(ValueError):
    """The pasted text is not a link the Library may open (message for the person)."""

    def __init__(self, message: Msg) -> None:
        super().__init__(message)
        self.message = message


def _host_ok(host: str, suffixes: tuple[str, ...], exact: frozenset[str] = frozenset()) -> bool:
    host = host.lower().rstrip(".")
    return host in exact or any(host == s or host.endswith("." + s) for s in suffixes)


def check_link(raw: str) -> str:
    """The link, trimmed, when it is an https SharePoint / OneDrive address; else BadLink."""
    url = (raw or "").strip()
    if not url:
        raise BadLink(Msg("Paste the link to a SharePoint or OneDrive folder."))
    if len(url) > MAX_LINK or any(c.isspace() for c in url):
        raise BadLink(Msg("That does not look like one link. Paste just the folder's link."))
    try:
        u = urllib.parse.urlsplit(url)
        port = u.port
    except ValueError as e:
        raise BadLink(Msg("That does not look like one link. Paste just the folder's link.")) from e
    if u.scheme != "https" or u.username or u.password or port not in (None, 443):
        raise BadLink(Msg("Only https links to SharePoint or OneDrive can be connected."))
    host = (u.hostname or "").lower()
    if not _host_ok(host, LINK_HOSTS, EXACT_HOSTS):
        raise BadLink(
            Msg(
                "Only SharePoint (sharepoint.com) and OneDrive links can be connected. Copy the "
                "link from SharePoint or OneDrive with Share or Copy link."
            )
        )
    return url


def provider_of(url: str) -> str:
    if is_list_link(url):
        return "sharepoint_list"  # P165
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    if host in EXACT_HOSTS or host.endswith("-my.sharepoint.com"):
        return "onedrive"
    return "sharepoint"


def name_guess(url: str) -> str:
    """P160: a title for a link nobody has opened yet: the folder's own name when the address
    carries its path, else which service it is on."""
    fp = folder_path(url)
    last = (fp[1].rstrip("/").rsplit("/", 1)[-1] if fp else "").strip()
    if last:
        return last[:300]
    return "OneDrive link" if provider_of(url) == "onedrive" else "SharePoint link"


def share_id(url: str) -> str:
    """Graph's id for a sharing link: "u!" + unpadded base64url of the link."""
    raw = base64.urlsafe_b64encode(url.encode("utf-8")).decode("ascii").rstrip("=")
    return f"u!{raw}"


def supported(name: str) -> bool:
    return name.lower().endswith(TYPES)


def _q(graph_id: str) -> str:
    return urllib.parse.quote(graph_id, safe="")


@dataclass
class Item:
    """A drive item, as the Library keeps it."""

    drive_id: str
    item_id: str
    name: str
    web_url: str
    is_folder: bool
    size: int = 0
    etag: str = ""
    ctag: str = ""
    path: str = ""  # within the linked folder, e.g. "HR/Leave policy.docx"
    # P165: a SharePoint list (drive_id is then its site's id, item_id the list's id).
    is_list: bool = False

    @classmethod
    def of(cls, d: dict[str, Any], drive_id: str = "", path: str = "") -> "Item":
        parent = d.get("parentReference") or {}
        return cls(
            drive_id=str(parent.get("driveId") or drive_id),
            item_id=str(d.get("id") or ""),
            name=str(d.get("name") or "")[:300],
            web_url=str(d.get("webUrl") or ""),
            is_folder="folder" in d,
            size=int(d.get("size") or 0),
            etag=str(d.get("eTag") or "")[:200],
            ctag=str(d.get("cTag") or "")[:200],
            path=path[:1000],
        )


@dataclass
class Walk:
    files: list[Item] = field(default_factory=list)
    skipped: int = 0  # files of other types (pictures, zips, videos)
    capped: bool = False  # more than the limits: only the first files were taken
    folders: int = 0
    partial: bool = False  # P80: stopped at its time budget (a preview); the import walks it all


SITE_ROOTS = frozenset({"sites", "teams", "personal"})
# P171: personal OneDrive's drive ids ("cid"): 16 hex characters (business drives are "b!...").
_PERSONAL_DRIVE = re.compile(r"[0-9A-Fa-f]{12,20}")


def is_personal_link(url: str) -> bool:
    """P171: a personal OneDrive link (onedrive.live.com, 1drv.ms): only a personal Microsoft
    account opens it, never a work one."""
    return (urllib.parse.urlsplit(url).hostname or "").lower().rstrip(".") in EXACT_HOSTS


def is_personal_source(drive_id: str, web_url: str) -> bool:
    """P171: a linked item that lives in a personal OneDrive (its address, or its drive's id)."""
    if is_personal_link(web_url or ""):
        return True
    return bool(_PERSONAL_DRIVE.fullmatch(drive_id or ""))


def _one(q: dict[str, list[str]], key: str) -> str:
    """A query value by its name, whatever its case (onedrive.live.com writes id, cid, resid)."""
    for k, v in q.items():
        if k.lower() == key and v:
            return v[0].strip()
    return ""


def _list_host(q: dict[str, list[str]]) -> str:
    """P171: OneDrive's "Shared" views open another site's folder on the -my host and name the
    folder's own library in `listurl` (https://contoso.sharepoint.com/sites/HQ/Shared Documents)."""
    lu = _one(q, "listurl")
    if not lu:
        return ""
    host = (urllib.parse.urlsplit(lu).hostname or "").lower()
    return host if _host_ok(host, LINK_HOSTS) else ""


def is_my_root(url: str) -> bool:
    """P171: the person's own OneDrive for Business at its top (https://contoso-my.sharepoint.com/my
    without an `id`): opened as their own drive."""
    u = urllib.parse.urlsplit(url)
    host = (u.hostname or "").lower()
    if not host.endswith("-my.sharepoint.com"):
        return False
    q = urllib.parse.parse_qs(u.query)
    return u.path.rstrip("/").lower() in ("", "/my") and not _one(q, "id").startswith("/")


def folder_path(url: str) -> tuple[str, str] | None:
    """(host, server-relative path) of a SharePoint / OneDrive for Business address that is
    not a sharing link: what people copy from the browser's address bar.

    - ".../Shared Documents/Forms/AllItems.aspx?id=/sites/X/Shared Documents/2026/SOP": the
      folder is the `id` (a library view opened on a folder);
    - ".../Shared Documents/Forms/AllItems.aspx": the library itself;
    - ".../sites/X/Shared Documents/2026/SOP": the path as it is.
    P171, OneDrive for Business: ".../_layouts/15/onedrive.aspx?id=/personal/u/Documents/X" and
    ".../my?id=..." are the `id` (on the site `listurl` names, when there is one); a OneDrive's
    top ".../personal/u/_layouts/15/onedrive.aspx" is its Documents; a real-path link
    "/:w:/r/personal/u/Documents/a.docx" is the path after /r/.
    None for sharing links ("/:f:/s/...", "/:f:/g/...") and personal OneDrive: those go
    through /shares."""
    u = urllib.parse.urlsplit(url)
    host = (u.hostname or "").lower()
    if not _host_ok(host, LINK_HOSTS):
        return None
    path = urllib.parse.unquote(u.path)
    if path.startswith("/:"):
        parts = path.split("/", 3)  # ["", ":w:", "r", "personal/u/Documents/a.docx"]
        if len(parts) < 4 or parts[2] != "r" or not parts[3].strip("/"):
            return None
        path = "/" + parts[3]
    q = urllib.parse.parse_qs(u.query)
    for key in ("id", "RootFolder"):
        if q.get(key) and q[key][0].startswith("/"):
            return _list_host(q) or host, q[key][0].rstrip("/")
    low = path.lower()
    if low.endswith("/_layouts/15/onedrive.aspx"):
        site = path[: low.index("/_layouts/")].rstrip("/")
        bits = [b for b in site.split("/") if b]
        if len(bits) == 2 and bits[0].lower() == "personal":
            return host, f"{site}/Documents"
        return None
    if low.endswith(".aspx"):
        cut = low.find("/forms/")
        if cut <= 0:
            return None  # a page (SitePages/Home.aspx), not a library
        path = path[:cut]
    path = path.rstrip("/")
    if host.endswith("-my.sharepoint.com") and path.lower() in ("", "/my"):
        return None  # P171: someone's own OneDrive top (is_my_root)
    return (host, path) if path else None


def personal_target(url: str) -> tuple[str, str, str] | None:
    """P171: (drive id, item id, path in the drive) of a personal OneDrive address
    (onedrive.live.com/?id=ABC!123&cid=ABC, ...?resid=ABC!123, ...?id=/personal/abc/Documents/X):
    the item id or the path is empty. None for 1drv.ms short links and anything else (those go
    through /shares)."""
    u = urllib.parse.urlsplit(url)
    if (u.hostname or "").lower() != "onedrive.live.com":
        return None
    q = urllib.parse.parse_qs(u.query)
    rid = _one(q, "resid") or _one(q, "id")
    cid = _one(q, "cid")
    if rid.startswith("/"):
        bits = [b for b in rid.split("/") if b]
        if len(bits) >= 2 and bits[0].lower() == "personal":
            return bits[1], "", "/".join(bits[3:])  # after the drive's own top ("Documents")
        return None
    if "!" in rid:
        return (cid or rid.split("!", 1)[0]), rid, ""
    return None


def address_of(host: str, path: str) -> str:
    """P171: the plain https address of a server-relative path (what /shares understands)."""
    return f"https://{host}{urllib.parse.quote(path)}"


async def resolve_path(g: Graph, host: str, path: str) -> Item:
    """The folder (or file) at a server-relative path: its site, then the document library
    whose address the path starts with, then the item by its path in that library."""
    parts = [p for p in path.split("/") if p]
    site_path = (
        "/" + "/".join(parts[:2]) if len(parts) >= 2 and parts[0].lower() in SITE_ROOTS else ""
    )
    site = await g.request(
        "GET",
        f"/sites/{host}:{urllib.parse.quote(site_path)}" if site_path else f"/sites/{host}",
        params={"$select": "id"},
    )
    drives = await g.request(
        "GET", f"/sites/{_q(str(site.get('id') or ''))}/drives", params={"$select": "id,webUrl"}
    )
    best: tuple[str, str] | None = None
    for d in drives.get("value") or []:
        lib = urllib.parse.unquote(urllib.parse.urlsplit(str(d.get("webUrl") or "")).path).rstrip(
            "/"
        )
        if lib and (path.lower() == lib.lower() or path.lower().startswith(lib.lower() + "/")):
            if best is None or len(lib) > len(best[1]):
                best = (str(d.get("id") or ""), lib)
    if best is None:
        raise GraphError(Msg("That address is not inside a SharePoint document library."), 404)
    drive_id, lib = best
    rel = path[len(lib) :].strip("/")
    where = f"/drives/{_q(drive_id)}/root" + (f":/{urllib.parse.quote(rel)}:" if rel else "")
    item = Item.of(await g.request("GET", where, params={"$select": ITEM_FIELDS}), drive_id)
    if not item.item_id:
        raise GraphError(Msg("Microsoft did not say which folder that link opens."), 404)
    return item


# ---------------------------------------------------------------- P165: SharePoint lists
#
# Fitri, 2 Dec 2026: "Share url does not point to a drive item ... but I can open the SharePoint
# link": people paste SharePoint Lists (/sites/X/Lists/Checklist/AllItems.aspx), which are rows,
# not files. A list is read as one entry: its visible columns and rows as text.

MAX_LIST_ROWS = 5000
_LIST_SKIP = frozenset(
    {
        "contenttype",
        "attachments",
        "edit",
        "linktitle",
        "linktitlenomenu",
        "docicon",
        "itemchildcount",
        "folderchildcount",
        "_complianceflags",
        "_compliancetag",
        "_compliancetagwrittentime",
        "_compliancetaguserid",
        "_uiversionstring",
        "appauthor",
        "appeditor",
        "_colortag",
        "computedtitle",
    }
)


def list_target(url: str) -> tuple[str, str, str] | None:
    """(host, site path, list's address name) of a SharePoint list address: a list view
    (.../sites/X/Lists/Checklist/AllItems.aspx) or a direct link (.../:l:/r/sites/X/Lists/...)."""
    u = urllib.parse.urlsplit(url)
    host = (u.hostname or "").lower()
    if not _host_ok(host, LINK_HOSTS):
        return None
    path = urllib.parse.unquote(u.path)
    if path.startswith("/:"):  # a direct link (/:l:/r/...) carries the real address after it
        parts = path.split("/", 3)
        if len(parts) < 4 or parts[2] != "r":
            return None
        path = "/" + parts[3]
    low = path.lower()
    cut = low.find("/lists/")
    if cut < 0:
        return None
    seg = path[cut + len("/lists/") :].split("/", 1)[0].strip()
    return (host, path[:cut].rstrip("/"), seg) if seg else None


def is_list_link(url: str) -> bool:
    """A list's address, or a list's sharing link (/:l:/...)."""
    if list_target(url) is not None:
        return True
    return urllib.parse.urlsplit(url).path.startswith("/:l:/")


def _list_item(d: dict[str, Any], site_id: str) -> Item:
    return Item(
        drive_id=site_id,
        item_id=str(d.get("id") or ""),
        name=str(d.get("displayName") or d.get("name") or "")[:300],
        web_url=str(d.get("webUrl") or ""),
        is_folder=False,
        etag=str(d.get("lastModifiedDateTime") or "")[:200],
        ctag=str(d.get("lastModifiedDateTime") or "")[:200],
        is_list=True,
    )


async def resolve_list(g: Graph, host: str, site_path: str, seg: str) -> Item:
    """The list at a site whose address ends with /Lists/<seg>."""
    site = await g.request(
        "GET",
        f"/sites/{host}:{urllib.parse.quote(site_path)}" if site_path else f"/sites/{host}",
        params={"$select": "id"},
    )
    site_id = str(site.get("id") or "")
    want = "/lists/" + seg.lower()
    url: str | None = f"/sites/{_q(site_id)}/lists"
    params: dict[str, Any] | None = {"$select": "id,displayName,name,webUrl,lastModifiedDateTime"}
    while url:
        body = await g.request("GET", url, params=params)
        for d in body.get("value") or []:
            path = urllib.parse.unquote(urllib.parse.urlsplit(str(d.get("webUrl") or "")).path)
            if (
                path.lower().rstrip("/").endswith(want)
                or str(d.get("name") or "").lower() == seg.lower()
            ):
                return _list_item(d, site_id)
        url, params = body.get("@odata.nextLink"), None
    raise GraphError(Msg("That SharePoint list was not found, or you cannot open it."), 404)


async def get_list(g: Graph, site_id: str, list_id: str) -> Item:
    body = await g.request(
        "GET",
        f"/sites/{_q(site_id)}/lists/{_q(list_id)}",
        params={"$select": "id,displayName,name,webUrl,lastModifiedDateTime"},
    )
    return _list_item(body, site_id)


def _cell(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "Yes" if v else "No"
    if isinstance(v, dict):
        for k in ("Description", "Url", "DisplayName", "displayName", "Label", "Email"):
            if v.get(k):
                return str(v[k])
        return ", ".join(str(x) for x in v.values() if isinstance(x, str | int | float))
    if isinstance(v, list):
        return ", ".join(_cell(x) for x in v if x is not None)
    return " ".join(str(v).split())


async def list_text(g: Graph, site_id: str, list_id: str, name: str) -> tuple[str, int, bool]:
    """The list as text (a heading, then one line per row with its visible columns), how many
    rows, and whether there were more than MAX_LIST_ROWS."""
    cols = await g.request(
        "GET",
        f"/sites/{_q(site_id)}/lists/{_q(list_id)}/columns",
        params={"$select": "name,displayName,hidden,readOnly,columnGroup"},
    )
    shown: list[tuple[str, str]] = []
    for c in cols.get("value") or []:
        key = str(c.get("name") or "")
        if not key or c.get("hidden") or key.lower() in _LIST_SKIP:
            continue
        if str(c.get("columnGroup") or "") == "_Hidden":
            continue
        if c.get("readOnly") and key not in ("Created", "Modified"):
            continue
        shown.append((key, str(c.get("displayName") or key)))
    lines = [f"# {name} (SharePoint list)", ""]
    rows, capped = 0, False
    url: str | None = f"/sites/{_q(site_id)}/lists/{_q(list_id)}/items"
    params: dict[str, Any] | None = {"expand": "fields", "$top": 200}
    while url:
        body = await g.request("GET", url, params=params)
        for it in body.get("value") or []:
            if rows >= MAX_LIST_ROWS:
                capped = True
                break
            f = it.get("fields") or {}
            parts = [f"{label}: {_cell(f.get(key))}" for key, label in shown if _cell(f.get(key))]
            if parts:
                rows += 1
                lines.append(f"{rows}. " + " | ".join(parts))
        if capped:
            break
        url, params = body.get("@odata.nextLink"), None
    return "\n".join(lines), rows, capped


async def _shared(g: Graph, url: str) -> Item:
    body = await g.request(
        "GET",
        f"/shares/{share_id(url)}/driveItem",
        params={"$select": ITEM_FIELDS},
        prefer=["redeemSharingLinkIfNecessary"],
    )
    item = Item.of(body)
    if not item.drive_id or not item.item_id:
        raise GraphError(Msg("Microsoft did not say which folder that link opens."), 404)
    return item


async def _my_root(g: Graph) -> Item:
    """P171: the person's own OneDrive at its top."""
    item = Item.of(await g.request("GET", "/me/drive/root", params={"$select": ITEM_FIELDS}))
    if not item.drive_id:
        drive = await g.request("GET", "/me/drive", params={"$select": "id"})
        item.drive_id = str(drive.get("id") or "")
    if item.name.lower() in ("", "root"):
        item.name = "OneDrive"
    if not item.drive_id or not item.item_id:
        raise GraphError(Msg("Microsoft did not say which folder that link opens."), 404)
    return item


async def _personal_item(g: Graph, drive_id: str, item_id: str, rel: str) -> Item:
    """P171: an item of a personal OneDrive by its ids, or by its path in the drive."""
    if item_id:
        where = f"/drives/{_q(drive_id)}/items/{_q(item_id)}"
    else:
        where = f"/drives/{_q(drive_id)}/root" + (f":/{urllib.parse.quote(rel)}:" if rel else "")
    item = Item.of(await g.request("GET", where, params={"$select": ITEM_FIELDS}), drive_id)
    if not item.item_id:
        raise GraphError(Msg("Microsoft did not say which folder that link opens."), 404)
    return item


# P171: answers after which another way to open a link is still worth trying.
_RETRY = (400, 403, 404)


async def resolve(g: Graph, url: str) -> Item:
    """What the link points to (a folder or a file). Raises GraphError subclasses.

    P80: a plain SharePoint address (the browser's address bar, including a library view
    opened on a folder) is found by its path; a sharing link through /shares. When the path
    way cannot place it, /shares is tried as well. P165: a SharePoint list by its address, or
    a list's sharing link through /shares/{id}/list. P171: OneDrive for Business addresses by
    their path (folder_path); when the owner's whole OneDrive is closed to the person (403),
    the folder by its own plain address through /shares; personal OneDrive by its drive and
    item ids. A refusal (403) is what is raised when nothing opened it: it says more than a
    later "not found"."""
    lt = list_target(url)
    if lt is not None:
        return await resolve_list(g, *lt)
    if urllib.parse.urlsplit(url).path.startswith("/:l:/"):
        body = await g.request(
            "GET",
            f"/shares/{share_id(url)}/list",
            params={"$select": "id,displayName,name,webUrl,lastModifiedDateTime,parentReference"},
            prefer=["redeemSharingLinkIfNecessary"],
        )
        site_id = str((body.get("parentReference") or {}).get("siteId") or "")
        if not site_id or not body.get("id"):
            raise GraphError(Msg("Microsoft did not say which list that link opens."), 404)
        return _list_item(body, site_id)
    if is_my_root(url):
        return await _my_root(g)
    refused: GraphError | None = None
    tries: list[str] = []
    pt = personal_target(url)
    if pt is not None:
        try:
            return await _personal_item(g, *pt)
        except GraphError as e:
            if e.status not in _RETRY:
                raise
            refused = e if e.status == 403 else refused
    target = folder_path(url)
    if target is not None:
        try:
            return await resolve_path(g, *target)
        except GraphError as e:
            if e.status not in _RETRY:
                raise
            refused = e if e.status == 403 else refused
        tries.append(address_of(*target))
    tries.append(url)
    last: GraphError | None = None
    for link in dict.fromkeys(tries):
        try:
            return await _shared(g, link)
        except GraphError as e:
            if e.status not in _RETRY:
                raise
            last = e
            refused = e if e.status == 403 else refused
    if refused is not None:
        raise refused
    assert last is not None
    raise last


async def get_item(g: Graph, drive_id: str, item_id: str) -> Item:
    body = await g.request(
        "GET", f"/drives/{_q(drive_id)}/items/{_q(item_id)}", params={"$select": ITEM_FIELDS}
    )
    return Item.of(body, drive_id)


async def children(g: Graph, drive_id: str, item_id: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    path: str | None = f"/drives/{_q(drive_id)}/items/{_q(item_id)}/children"
    params: dict[str, Any] | None = {"$select": ITEM_FIELDS, "$top": PAGE}
    while path:
        body = await g.request("GET", path, params=params)
        out += list(body.get("value") or [])
        path, params = body.get("@odata.nextLink"), None
    return out


async def walk(
    g: Graph,
    root: Item,
    *,
    max_files: int | None = None,
    max_depth: int | None = None,
    max_folders: int | None = None,
    budget: float | None = None,
) -> Walk:
    """The supported files under a folder (or the one file a link points to), bounded.
    `budget` (seconds): stop when it runs out and say so (partial), for a quick preview."""
    until = time.monotonic() + budget if budget else None
    max_files = max_files or settings.sharepoint_max_files
    max_depth = settings.sharepoint_max_depth if max_depth is None else max_depth
    max_folders = max_folders or settings.sharepoint_max_folders
    out = Walk()
    if root.is_list:  # P165: a list is read as one entry
        root.path = root.name
        out.files.append(root)
        return out
    if not root.is_folder:
        root.path = root.name
        if supported(root.name):
            out.files.append(root)
        else:
            out.skipped += 1
        return out
    queue: deque[tuple[str, str, int]] = deque([(root.item_id, "", 0)])
    while queue:
        if until is not None and time.monotonic() > until:
            out.partial = True
            break
        folder_id, prefix, depth = queue.popleft()
        out.folders += 1
        rows = sorted(await children(g, root.drive_id, folder_id), key=lambda d: str(d["name"]))
        for d in rows:
            name = str(d.get("name") or "")
            path = f"{prefix}{name}"
            if "folder" in d:
                if depth + 1 > max_depth or out.folders + len(queue) >= max_folders:
                    out.capped = True
                    continue
                queue.append((str(d["id"]), f"{path}/", depth + 1))
            elif "file" in d:
                if not supported(name):
                    out.skipped += 1
                elif len(out.files) >= max_files:
                    out.capped = True
                else:
                    out.files.append(Item.of(d, root.drive_id, path))
    return out


class TooLarge(ValueError):
    pass


def _download_ok(url: str) -> bool:
    u = urllib.parse.urlsplit(url)
    return u.scheme == "https" and _host_ok(u.hostname or "", DOWNLOAD_HOSTS)


async def download(g: Graph, drive_id: str, item_id: str, max_bytes: int) -> bytes:
    """A file's content, in memory. Graph answers /content with a redirect to a short-lived
    pre-signed address on Microsoft's file hosts; that one is fetched without our token."""
    path = f"{GRAPH}/drives/{_q(drive_id)}/items/{_q(item_id)}/content"
    refreshed = False
    while True:
        token = await g._token(refreshed)  # noqa: SLF001 - the Graph's own token source
        async with http.client() as c:
            r = await c.get(path, headers={"Authorization": f"Bearer {token}"})
        if r.status_code == 401 and not refreshed:
            refreshed = True
            continue
        break
    if r.status_code in (301, 302, 303, 307, 308):
        where = r.headers.get("location", "")
        if not _download_ok(where):
            raise GraphError(Msg("Refused a download address that is not Microsoft's."), 0)
        return await _fetch(where, max_bytes)
    if r.status_code >= 400:
        from ..microsoft.graph import _error

        raise _error(r)
    if len(r.content) > max_bytes:
        raise TooLarge()
    return r.content


async def _fetch(url: str, max_bytes: int) -> bytes:
    data = bytearray()
    try:
        async with http.client() as c, c.stream("GET", url) as r:
            if r.status_code >= 400:
                raise GraphError(
                    Msg("Microsoft answered {status} for the file.", status=r.status_code),
                    r.status_code,
                )
            async for chunk in r.aiter_bytes():
                data += chunk
                if len(data) > max_bytes:
                    raise TooLarge()
    except httpx.TransportError as e:
        raise GraphError(
            Msg("Could not reach Microsoft Graph ({why}).", why=type(e).__name__), 0
        ) from e
    return bytes(data)
