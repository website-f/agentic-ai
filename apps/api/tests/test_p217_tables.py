"""P217: the tables in what the AI makes (agentic/documents/columns.py). In a table of six columns
a date stood on two lines, and "Expiry" and "SSM_ANNUAL_RETURN" were broken in the middle."""

import pypdfium2 as pdfium
import pytest

from agentic.documents import columns, render_pdf

HEAD = ["Company", "Licence Type", "Licence Title", "Issuer", "Expiry Date", "Reference"]
ROWS = [
    [
        "Sierra Ujian Protection Sdn Bhd",
        ("KDN_LICENCE", "SSM_ANNUAL_RETURN", "PIKM_MEMBERSHIP")[i % 3],
        "" if i % 5 else "LESEN KDN 2026",
        "" if i % 3 else "KEMENTERIAN DALAM NEGERI",
        "2026-12-31",
        "2026-HM-L0030052-LNQ, 2026-HM-L0030035-LPB" if i == 7 else "02260072",
    ]
    for i in range(12)
]
WHOLE = ("2026-12-31", "SSM_ANNUAL_RETURN", "Expiry", "Reference", "KEMENTERIAN", "Protection")


def text_of(pdf: bytes) -> str:
    d = pdfium.PdfDocument(pdf)
    return "\n".join(d[i].get_textpage().get_text_range() for i in range(len(d)))


def test_every_word_of_a_wide_table_stays_whole():
    from agentic.doctemplates import model as M
    from agentic.doctemplates import pdf, style

    md = "| " + " | ".join(HEAD) + " |\n|" + "---|" * 6 + "\n"
    md += "\n".join("| " + " | ".join(r) + " |" for r in ROWS)
    plain = text_of(render_pdf.render(md, "Licences"))
    doc = M.Doc(title="Licences", theme=style.theme_for("corporate"))
    doc.add(M.Table(HEAD, ROWS))
    designed = text_of(pdf.render(doc))
    for text in (plain, designed):
        assert text.count("2026-12-31") == 12, text[:600]
        for word in WHOLE:
            assert word in text, word


def test_the_dashboard_too():
    from agentic.agents import dashboard_report as d

    spec = d.check(
        {"title": "Licences", "sections": [{"title": "All", "columns": HEAD, "rows": ROWS}]}
    )
    text = text_of(d.render(spec))
    assert text.count("2026-12-31") == 12
    for word in (*WHOLE, "Licence Type"):  # its headings stand on one line
        assert word in text, word


def test_the_width_goes_where_it_is_needed():
    def measure(text: str, bold: bool) -> float:
        return float(len(text))

    # A number, a name and a long text: the text gets what is left.
    w = columns.widths(["No", "Name", "Note"], [["1", "Siti", "a b " * 20]], 60, measure, 1)
    assert sum(w) == pytest.approx(60) and w[0] >= 3 and w[1] >= 5 and w[2] > 35
    # All fits on one line: the page is still filled.
    w = columns.widths(["A", "B"], [["one", "three"]], 60, measure)
    assert sum(w) == pytest.approx(60) and w[1] > w[0]
    # Too many long words: the widest give way, a date never does.
    w = columns.widths(["Ref", "Date", "Id"], [["x" * 60, "2026-12-31", "y" * 40]], 60, measure, 1)
    assert w[1] == 11 and w[0] == w[2] == pytest.approx(24.5)
    assert columns.widths([], [], 60, measure) == []
    # Word has no font to ask: about the same as the real letters of Arial.
    arial = columns.about(9)
    assert 16 < arial("2026-12-31", False) < 20 and arial("SSM", True) > arial("ssm", False)


def test_a_link_to_our_own_file_opens():
    """Live, 25 Dec 2026: the report was made, and its link was https://api/files/..."""
    from agentic.agents.deliverable import own_links

    right = "- PDF: [Report](/api/files/fl_01man6nn39/download?inline=1)"
    for host in ("https://api", "https://office.example.com/api", "sandbox:/api", "http:///api"):
        assert own_links(right.replace("(/api", f"({host}")) == right
    page = "Open https://api/agents/report-page/fl_01man6nnhf now"
    assert own_links(page) == "Open /api/agents/report-page/fl_01man6nnhf now"
    for text in (right, "See https://example.com/files/a.pdf", "https://api.example.com/v1", ""):
        assert own_links(text) == text
