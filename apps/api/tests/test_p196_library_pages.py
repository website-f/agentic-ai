"""P196: Library analytics with page counts and one person's own uploads.

Fitri (14 Dec 2026): "not just the file uploaded but the page that file uploaded, the page count
... and make sure we can know that person's analytics, library uploads as well". Checked here: the
pages in every count (cards, days, people, places, types, folders, rows, sort by pages), the full
list of the period's uploaders, a chosen uploader's own totals (period and all time), staff still
counting only what they may open, and the Word page counter (documents/pagecount.py).
"""

import io
import zipfile
from datetime import timedelta

from agentic.documents.pagecount import page_count

from .test_agents import llm, temporal  # noqa: F401
from .test_p183l_library_analytics import URL, local, put, setup, today_kl


def docx(app_xml: str | None, body: str = "<w:p/>") -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            f"<w:body>{body}</w:body></w:document>",
        )
        if app_xml is not None:
            z.writestr("docProps/app.xml", app_xml)
    return buf.getvalue()


def test_word_page_count():
    saved = "<Properties><Pages>12</Pages><Words>900</Words></Properties>"
    assert page_count(docx(saved), "a.docx") == 12
    # No saved count: Word's page breaks, plus one.
    body = '<w:p><w:r><w:br w:type="page"/></w:r></w:p><w:p><w:lastRenderedPageBreak/></w:p>'
    assert page_count(docx(None, body), "b.docx") == 3
    assert page_count(docx("<Properties><Pages>0</Pages></Properties>"), "c.docx") == 1
    # Not Word, broken or empty: not known.
    assert page_count(b"%PDF-1.4 ...", "x.pdf") == 0
    assert page_count(b"PK\x03\x04broken", "y.docx") == 0
    assert page_count(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\0" * 600, "z.doc") == 0
    assert page_count(b"", "e.doc") == 0


async def test_pages_in_every_count_and_one_person(client, llm, temporal):  # noqa: F811
    s = await setup(client)
    today = today_kl()
    owner, staff = s["owner_id"], s["staff_id"]
    at = local(today, 9)
    lib = {"branch_id": s["maju"], "library": True}
    await put(s["ws"], "contract.pdf", owner, at, pages=40, size=5000, folder="Legal", **lib)
    await put(s["ws"], "memo.docx", owner, at, pages=3, size=800, folder="Legal", **lib)
    await put(s["ws"], "claim.pdf", staff, at, pages=7, size=900, department_id=s["fin"], **lib)
    await put(s["ws"], "photo.png", staff, at, pages=1, size=300, department_id=s["fin"], **lib)
    old = local(today - timedelta(days=200), 10)
    fin = {"department_id": s["fin"], **lib}
    await put(s["ws"], "old scan.pdf", staff, old, pages=20, size=100, **fin)

    d = (await client.get(URL, params={"period": "today"})).json()
    assert d["cards"]["today"]["pages"] == 51
    assert d["cards"]["period"] == {"files": 4, "size": 7000, "pages": 51, "people": 2}
    assert sum(x["pages"] for x in d["daily"]) == 51
    assert {t["type"]: t["pages"] for t in d["types"]} == {"pdf": 47, "word": 3, "image": 1}
    assert {f["folder"]: f["pages"] for f in d["folders"]}["Legal"] == 43
    assert sum(p["pages"] for p in d["places"]) == 51
    # Everyone who uploaded in the period, with their pages.
    persons = {p["user_id"]: (p["files"], p["pages"]) for p in d["persons"]}
    assert persons == {owner: (2, 43), staff: (2, 8)}
    assert d["person"] is None
    # The rows carry pages and sort by them.
    d = (await client.get(URL, params={"period": "today", "sort": "pages", "dir": "desc"})).json()
    assert [(r["name"], r["pages"]) for r in d["uploads"]["rows"]] == [
        ("contract.pdf", 40),
        ("claim.pdf", 7),
        ("memo.docx", 3),
        ("photo.png", 1),
    ]
    # The uploader picker carries all-time pages too.
    assert {p["user_id"]: p["pages"] for p in d["people"]}[staff] == 28

    # One person's analytics: the period's own totals, all time, first and last upload.
    d = (await client.get(URL, params={"period": "today", "uploader": staff})).json()
    p = d["person"]
    assert p["user_id"] == staff and p["name"]
    assert p["period"] == {"files": 2, "size": 1200, "pages": 8}
    assert p["all_time"] == {"files": 3, "size": 1300, "pages": 28}
    assert p["days_active"] == 1
    assert p["first_at"] < p["last_at"]
    assert [r["uploader_id"] for r in d["uploads"]["rows"]] == [staff, staff]
    # A person with no uploads in the period still has their all-time totals.
    d = (await client.get(URL, params={"period": "last_month", "uploader": staff})).json()
    assert d["person"]["period"]["files"] == 0 and d["person"]["days_active"] == 0
    assert d["person"]["all_time"]["pages"] == 28

    # Staff count only what they may open: the owner's Legal files in the company Library are
    # theirs to see too, but not another unit's restricted files (P183l rules, unchanged).
    other = s["other"]
    d = (await other.get(URL, params={"period": "today", "uploader": staff})).json()
    assert d["whole"] is False
    assert d["person"]["all_time"]["pages"] <= 28
