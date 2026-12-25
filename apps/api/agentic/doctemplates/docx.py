"""Render a Doc to Word (.docx) with python-docx: real styles (Normal, Heading 1-3), a
letterhead in the first page's header, a running header after it, "Page X of Y" fields,
tables with repeating header rows, so people keep editing a document that already looks
finished. Fonts are Arial (on every Windows and Mac; LibreOffice maps it to Liberation Sans).
"""

import io
from typing import Any

from docx import Document as Docx
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT, WD_ROW_HEIGHT_RULE, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK, WD_TAB_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Mm, Pt, RGBColor

from ..documents import columns
from ..documents.blocks import runs
from ..documents.render_docx import _field
from . import model as M
from .pdf import _LABELS, _MONTHS, _label, _periods, gray_logo
from .style import BLACK, HAIR, INK, MUTED, WHITE, hexstr, tint

FONT = "Arial"
LM = 20.0
_ALIGN = {
    "justify": WD_ALIGN_PARAGRAPH.JUSTIFY,
    "left": WD_ALIGN_PARAGRAPH.LEFT,
    "center": WD_ALIGN_PARAGRAPH.CENTER,
    "right": WD_ALIGN_PARAGRAPH.RIGHT,
}


def _rgb(c: tuple[int, int, int]) -> RGBColor:
    return RGBColor(*c)


def shade(cell: Any, rgb: tuple[int, int, int]) -> None:
    tcpr = cell._tc.get_or_add_tcPr()  # noqa: SLF001 - python-docx has no shading API
    for old in tcpr.findall(qn("w:shd")):
        tcpr.remove(old)
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hexstr(rgb))
    tcpr.append(shd)


def para_shade(p: Any, rgb: tuple[int, int, int]) -> None:
    ppr = p._p.get_or_add_pPr()  # noqa: SLF001
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hexstr(rgb))
    ppr.append(shd)


def para_border(
    p: Any, side: str, rgb: tuple[int, int, int], sz: int = 8, val: str = "single", space: int = 4
) -> None:
    ppr = p._p.get_or_add_pPr()  # noqa: SLF001
    bdr = ppr.find(qn("w:pBdr"))
    if bdr is None:
        bdr = OxmlElement("w:pBdr")
        ppr.append(bdr)
    el = OxmlElement(f"w:{side}")
    el.set(qn("w:val"), val)
    el.set(qn("w:sz"), str(sz))
    el.set(qn("w:space"), str(space))
    el.set(qn("w:color"), hexstr(rgb))
    bdr.append(el)


def table_borders(t: Any, rgb: tuple[int, int, int] | None, sz: int = 4,
                  inside_v: bool = True, outer: bool = True) -> None:  # fmt: skip
    tblpr = t._tbl.tblPr  # noqa: SLF001
    for old in tblpr.findall(qn("w:tblBorders")):
        tblpr.remove(old)
    b = OxmlElement("w:tblBorders")
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        el = OxmlElement(f"w:{side}")
        on = rgb is not None and (
            (side == "insideV" and inside_v)
            or side == "insideH"
            or (outer and side in ("top", "bottom"))
            or (outer and inside_v and side in ("left", "right"))
        )
        el.set(qn("w:val"), "single" if on else "nil")
        if on and rgb is not None:
            el.set(qn("w:sz"), str(sz))
            el.set(qn("w:space"), "0")
            el.set(qn("w:color"), hexstr(rgb))
        b.append(el)
    tblpr.append(b)


def cell_margins(t: Any, top: float = 1.2, side: float = 1.8) -> None:
    tblpr = t._tbl.tblPr  # noqa: SLF001
    m = OxmlElement("w:tblCellMar")
    for s, v in (("top", top), ("left", side), ("bottom", top), ("right", side)):
        el = OxmlElement(f"w:{s}")
        el.set(qn("w:w"), str(int(v * 56.7)))
        el.set(qn("w:type"), "dxa")
        m.append(el)
    tblpr.append(m)


def repeat_header(row: Any) -> None:
    trpr = row._tr.get_or_add_trPr()  # noqa: SLF001
    for tag in ("w:tblHeader", "w:cantSplit"):
        el = OxmlElement(tag)
        el.set(qn("w:val"), "true")
        trpr.append(el)


def no_split(row: Any) -> None:
    trpr = row._tr.get_or_add_trPr()  # noqa: SLF001
    el = OxmlElement("w:cantSplit")
    el.set(qn("w:val"), "true")
    trpr.append(el)


def fixed(t: Any) -> None:
    tblpr = t._tbl.tblPr  # noqa: SLF001
    el = OxmlElement("w:tblLayout")
    el.set(qn("w:type"), "fixed")
    tblpr.append(el)


class _Word:
    def __init__(self, doc: M.Doc) -> None:
        self.doc = doc
        self.th = doc.theme
        self.lang = doc.lang if doc.lang in _LABELS else "en"
        self.brand = doc.brand
        self.logo = None
        if self.brand and self.brand.logo:
            self.logo = gray_logo(self.brand.logo) if self.th.formal else self.brand.logo
        self.size = doc.theme.letter_size if doc.letter else doc.theme.body_size
        self.d = Docx()
        s = self.d.sections[0]
        if doc.landscape:
            s.orientation = WD_ORIENT.LANDSCAPE
            s.page_width, s.page_height = Mm(297), Mm(210)
        else:
            s.page_width, s.page_height = Mm(210), Mm(297)
        s.left_margin = s.right_margin = Mm(LM)
        s.top_margin, s.bottom_margin = Mm(16), Mm(18)
        s.header_distance, s.footer_distance = Mm(8), Mm(8)
        self.width = (297 if doc.landscape else 210) - 2 * LM
        self.styles()
        cp = self.d.core_properties
        cp.title = doc.title or "Document"
        cp.author = self.brand.name if self.brand else ""
        cp.last_modified_by = ""
        cp.comments = ""

    # ------------------------------------------------------------- styles

    def styles(self) -> None:
        th = self.th
        st: Any = self.d.styles
        normal = st["Normal"]
        normal.font.name = FONT
        normal.font.size = Pt(self.size)
        normal.font.color.rgb = _rgb(BLACK if th.formal else INK)
        rpr = normal.element.get_or_add_rPr()
        fonts = rpr.find(qn("w:rFonts"))
        if fonts is None:
            fonts = OxmlElement("w:rFonts")
            rpr.append(fonts)
        for k in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
            fonts.set(qn(k), FONT)
        pf = normal.paragraph_format
        pf.space_after = Pt(6)
        pf.line_spacing = 1.15
        for lvl, size in ((1, 13 if not th.formal else 12.5), (2, 11), (3, self.size)):
            h = st[f"Heading {lvl}"]
            h.font.name = FONT
            h.font.size = Pt(size)
            h.font.bold = True
            h.font.italic = False
            h.font.color.rgb = _rgb(th.accent if (lvl == 1 and th.name == "corporate")
                                    else (BLACK if th.formal else INK))  # fmt: skip
            hr = h.element.get_or_add_rPr()
            hf = hr.find(qn("w:rFonts"))
            if hf is None:
                hf = OxmlElement("w:rFonts")
                hr.append(hf)
            for k in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
                hf.set(qn(k), FONT)
            for k in ("w:asciiTheme", "w:hAnsiTheme", "w:cstheme", "w:eastAsiaTheme"):
                if hf.get(qn(k)) is not None:
                    del hf.attrib[qn(k)]
            h.paragraph_format.space_before = Pt(12 if lvl == 1 else 8)
            h.paragraph_format.space_after = Pt(6 if lvl == 1 else 3)
            h.paragraph_format.keep_with_next = True

    # ------------------------------------------------------------- text

    def add_runs(
        self,
        p: Any,
        text: str,
        size: float | None = None,
        bold: bool = False,
        color: tuple[int, int, int] | None = None,
        italic: bool = False,
    ) -> None:
        for i, line in enumerate(str(text or "").split("\n")):
            if i:
                p.add_run().add_break()
            for r in runs(line):
                run = p.add_run(r.text)
                run.bold = r.bold or bold or None
                run.italic = r.italic or italic or None
                if size:
                    run.font.size = Pt(size)
                if color is not None:
                    run.font.color.rgb = _rgb(BLACK if self.th.formal and color != WHITE
                                              else color)  # fmt: skip

    def para(self, text: str = "", align: str = "left", size: float | None = None,
             bold: bool = False, after: float = 6, color: tuple[int, int, int] | None = None,
             container: Any = None) -> Any:  # fmt: skip
        p = (container or self.d).add_paragraph()
        p.alignment = _ALIGN.get(align, WD_ALIGN_PARAGRAPH.LEFT)
        p.paragraph_format.space_after = Pt(after)
        if text:
            self.add_runs(p, text, size, bold, color)
        return p

    # ------------------------------------------------------------- furniture

    def furniture(self) -> None:
        s = self.d.sections[0]
        s.different_first_page_header_footer = True
        if self.doc.cover is None:
            self.letterhead(s.first_page_header)
            self.footer(s.first_page_footer)
        else:
            s.first_page_header.paragraphs[0].text = ""
            s.first_page_footer.paragraphs[0].text = ""
        self.running(s.header)
        self.footer(s.footer)

    def letterhead(self, head: Any) -> None:
        th, b = self.th, self.brand
        p0 = head.paragraphs[0]
        if th.band:
            p0.paragraph_format.space_after = Pt(4)
            para_border(p0, "top", th.accent, 36, space=1)
        if not b or not (b.name or self.logo):
            if self.doc.big_title:
                self.add_runs(
                    p0,
                    self.doc.big_title.upper(),
                    20 if len(self.doc.big_title) <= 11 else 15,
                    True,
                    th.accent,
                )
                if self.doc.big_number:
                    self.add_runs(head.add_paragraph(), self.doc.big_number, 9.5, False, MUTED)
            return
        corporate = th.name == "corporate"
        right = corporate and bool(self.doc.big_title)
        cols = (1 if self.logo else 0) + 1 + (1 if right else 0)
        t = head.add_table(1, cols, Mm(self.width))
        table_borders(t, None)
        fixed(t)
        widths = (
            ([(30.0 if right else 44.0)] if self.logo else []) + [0.0] + ([56.0] if right else [])
        )
        widths[widths.index(0.0)] = self.width - sum(widths)
        for i, w in enumerate(widths):
            t.columns[i].width = Mm(w)
            t.cell(0, i).width = Mm(w)
        c = 0
        if self.logo:
            cell = t.cell(0, 0)
            cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
            try:
                cell.paragraphs[0].add_run().add_picture(
                    io.BytesIO(self.logo), height=Mm(14 if right else 16)
                )
            except Exception:  # noqa: BLE001, S110 - a bad logo never breaks the document
                pass
            c = 1
        cell = t.cell(0, c)
        p = cell.paragraphs[0]
        p.paragraph_format.space_after = Pt(1)
        self.add_runs(p, b.name, 14 if not corporate else 13, True, INK)
        for line in (b.reg_line(self.lang), b.address_line(), b.contact_line()):
            if line:
                q = cell.add_paragraph()
                q.paragraph_format.space_after = Pt(0)
                self.add_runs(q, line, 7.6 if right else 8, False, MUTED)
        if right:
            cell = t.cell(0, c + 1)
            q = cell.paragraphs[0]
            q.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            q.paragraph_format.space_after = Pt(0)
            self.add_runs(
                q,
                self.doc.big_title.upper(),
                20 if len(self.doc.big_title) <= 11 else 15,
                True,
                th.accent,
            )
            if self.doc.big_number:
                q2 = cell.add_paragraph()
                q2.alignment = WD_ALIGN_PARAGRAPH.RIGHT
                self.add_runs(q2, self.doc.big_number, 9.5, False, MUTED)
        last = head.add_paragraph()
        last.paragraph_format.space_after = Pt(10)
        if th.formal:
            para_border(last, "bottom", BLACK, 12, space=1)
        elif corporate:
            para_border(last, "bottom", HAIR, 6, space=1)
        else:
            para_border(last, "bottom", th.accent, 18, "thickThinSmallGap", space=1)

    def running(self, head: Any) -> None:
        p = head.paragraphs[0]
        p.style = self.d.styles["Normal"]  # the Header style's centre tab would catch the ref
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.tab_stops.add_tab_stop(Mm(self.width), WD_TAB_ALIGNMENT.RIGHT)
        left = self.doc.running or self.doc.title
        if self.brand and self.brand.name and not self.th.formal:
            left = f"{self.brand.name}  ·  {left}"
        self.add_runs(p, left[:110], 7.5, False, MUTED)
        if self.doc.ref:
            self.add_runs(p, "\t" + self.doc.ref[:60], 7.5, False, MUTED)
        para_border(p, "bottom", BLACK if self.th.formal else HAIR, 4, space=2)

    def footer(self, foot: Any) -> None:
        p = foot.paragraphs[0]
        p.style = self.d.styles["Normal"]
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.tab_stops.add_tab_stop(Mm(self.width), WD_TAB_ALIGNMENT.RIGHT)
        para_border(p, "top", BLACK if self.th.formal else HAIR, 4, space=3)
        left = self.doc.title if (self.th.formal or not self.brand) else self.brand.footer()
        self.add_runs(p, left[:120], 7.5, False, MUTED)
        if not self.doc.numbered:
            return
        label = _LABELS[self.lang]["page"]
        a, rest = label.split("{n}")
        b, c = rest.split("{N}")
        for text, code in ((("\t" + a), "PAGE"), (b, "NUMPAGES")):
            r = p.add_run(text)
            r.font.size = Pt(7.5)
            r.font.color.rgb = _rgb(MUTED)
            f = p.add_run()
            f.font.size = Pt(7.5)
            f.font.color.rgb = _rgb(MUTED)
            _field(f, code)
        if c:
            r = p.add_run(c)
            r.font.size = Pt(7.5)

    # ------------------------------------------------------------- cover

    def cover(self, c: M.Cover) -> None:
        th = self.th
        t = self.d.add_table(1, 1)
        fixed(t)
        t.alignment = WD_TABLE_ALIGNMENT.CENTER
        cell = t.cell(0, 0)
        cell.width = Mm(self.width)
        row = t.rows[0]
        corporate = th.name == "corporate"
        row.height = Mm(112 if corporate else 236)
        row.height_rule = WD_ROW_HEIGHT_RULE.AT_LEAST
        if corporate:
            table_borders(t, None)
            shade(cell, th.accent)
            ink = WHITE
            al = "left"
        else:
            table_borders(t, BLACK, 18, inside_v=False)
            ink = BLACK
            al = "center"
            tblpr = t._tbl.tblPr  # noqa: SLF001
            b = tblpr.find(qn("w:tblBorders"))
            for side in ("left", "right"):
                el = b.find(qn(f"w:{side}"))
                el.set(qn("w:val"), "single")
                el.set(qn("w:sz"), "18")
                el.set(qn("w:color"), "000000")
        cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
        p = cell.paragraphs[0]
        p.paragraph_format.space_before = Pt(36 if corporate else 60)
        if self.logo and self.brand and not corporate:  # a logo on the colour would vanish
            p.alignment = _ALIGN[al]
            try:
                p.add_run().add_picture(io.BytesIO(self.logo), height=Mm(14))
            except Exception:  # noqa: BLE001, S110
                pass
            p = cell.add_paragraph()
            p.paragraph_format.space_before = Pt(30)
        elif corporate and self.brand and self.brand.name:
            self.add_runs(p, self.brand.name.upper(), 10, True, WHITE)
            p = cell.add_paragraph()
            p.paragraph_format.space_before = Pt(30)
        p.alignment = _ALIGN[al]
        if c.kicker:
            self.add_runs(p, c.kicker.upper(), 10, True, ink)
            p = cell.add_paragraph()
            p.alignment = _ALIGN[al]
            p.paragraph_format.space_before = Pt(18)
        self.add_runs(p, c.title, 26, True, ink)
        if c.subtitle:
            q = cell.add_paragraph()
            q.alignment = _ALIGN[al]
            q.paragraph_format.space_before = Pt(8)
            self.add_runs(q, c.subtitle, 12.5, False, tint(th.accent, 0.18) if corporate
                          else BLACK)  # fmt: skip
        if not corporate:
            q = cell.add_paragraph()
            q.paragraph_format.space_before = Pt(30)
            if c.rows:
                inner = cell.add_table(len(c.rows), 2)
                inner.alignment = WD_TABLE_ALIGNMENT.CENTER
                table_borders(inner, BLACK, 4)
                cell_margins(inner, 1.5, 2.2)
                for i, (k, v) in enumerate(c.rows):
                    a, b2 = inner.cell(i, 0), inner.cell(i, 1)
                    a.width, b2.width = Mm(50), Mm(95)
                    shade(a, (217, 217, 217))
                    self.add_runs(a.paragraphs[0], k, 10, True)
                    self.add_runs(b2.paragraphs[0], v, 10)
            if self.brand and self.brand.name:
                q = cell.add_paragraph()
                q.alignment = WD_ALIGN_PARAGRAPH.CENTER
                q.paragraph_format.space_before = Pt(60)
                self.add_runs(q, self.brand.name, 12, True)
                for line in (self.brand.reg_line(self.lang), self.brand.address_line()):
                    if line:
                        q2 = cell.add_paragraph()
                        q2.alignment = WD_ALIGN_PARAGRAPH.CENTER
                        q2.paragraph_format.space_after = Pt(0)
                        self.add_runs(q2, line, 8.5)
            if c.note:
                q = cell.add_paragraph()
                q.alignment = WD_ALIGN_PARAGRAPH.CENTER
                q.paragraph_format.space_before = Pt(36)
                self.add_runs(q, c.note, 8.8, italic=True)
        else:
            sp = self.para(after=10)
            sp.paragraph_format.space_before = Pt(12)
            for k, v in c.rows:
                a = self.para(k.upper(), size=7.8, bold=True, after=0, color=MUTED)
                a.paragraph_format.space_before = Pt(6)
                b3 = self.para(v, size=11.5, bold=True, after=4)
                para_border(b3, "bottom", HAIR, 4, space=4)
            if self.brand and self.brand.name:
                q = self.para(self.brand.name, size=10, bold=True, after=1)
                q.paragraph_format.space_before = Pt(40)
                para_border(q, "top", th.accent, 12, space=6)
                for line in (self.brand.reg_line(self.lang), self.brand.address_line(),
                             self.brand.contact_line()):  # fmt: skip
                    if line:
                        self.para(line, size=8.2, after=0, color=MUTED)
            if c.note:
                self.para(c.note, size=8, after=0, color=MUTED)
        self.d.add_paragraph().add_run().add_break(WD_BREAK.PAGE)

    # ------------------------------------------------------------- blocks

    def block(self, b: M.Block) -> None:  # noqa: C901 - one dispatch, one place
        th = self.th
        if isinstance(b, M.Heading):
            text = b.text.upper() if b.upper else b.text
            h = self.d.add_paragraph(style=f"Heading {min(3, max(1, b.level))}")
            self.add_runs(h, f"{b.number}\t{text}" if b.number else text)
            if b.number:
                h.paragraph_format.tab_stops.add_tab_stop(Mm(10 if b.level == 1 else 12))
            if b.level == 1:
                if th.formal:
                    para_border(h, "bottom", BLACK, 8, space=2)
                elif th.name == "corporate":
                    para_border(h, "bottom", tint(th.accent, 0.35), 6, space=2)
        elif isinstance(b, M.Para):
            p = self.para(after=b.space * 2.6)
            p.alignment = _ALIGN["justify" if (b.align == "justify" and th.justify)
                                 else ("left" if b.align == "justify" else b.align)]  # fmt: skip
            pf = p.paragraph_format
            if b.label:
                lw = 10.0 if len(b.label) <= 4 else 14.0
                pf.left_indent = Mm(b.indent + lw)
                pf.first_line_indent = Mm(-lw)
                pf.tab_stops.add_tab_stop(Mm(b.indent + lw))
                self.add_runs(p, b.label + "\t", b.size or None, b.bold)
            elif b.indent:
                pf.left_indent = Mm(b.indent)
            self.add_runs(p, b.text, b.size or None, b.bold, MUTED if b.muted else None)
            pf.keep_with_next = b.keep or None
        elif isinstance(b, M.Bullets):
            for n, item in enumerate(b.items, b.start):
                mark = _label(n, b.style) if b.ordered else ("•" if b.indent < 5 else "–")
                p = self.para(after=2.5, align="left")
                gap = 9.0 if b.ordered else 6.0
                pf = p.paragraph_format
                pf.left_indent = Mm(b.indent + gap)
                pf.first_line_indent = Mm(-gap)
                pf.tab_stops.add_tab_stop(Mm(b.indent + gap))
                self.add_runs(
                    p,
                    mark + "\t",
                    None,
                    False,
                    th.accent if (th.name == "corporate" and not b.ordered) else None,
                )
                self.add_runs(p, item)
            self.d.paragraphs[-1].paragraph_format.space_after = Pt(8)
        elif isinstance(b, M.Lines):
            p = self.para(after=b.space * 2.6, align=b.align)
            for i, line in enumerate(b.lines):
                if i:
                    p.add_run().add_break()
                self.add_runs(p, line, None, b.bold_first and i == 0)
        elif isinstance(b, M.Fields):
            self.fields(b)
        elif isinstance(b, M.Parties):
            self.parties(b)
        elif isinstance(b, M.Subject):
            p = self.para(after=10)
            p.paragraph_format.keep_with_next = True
            self.add_runs(p, b.prefix + b.text.upper(), None, True)
        elif isinstance(b, M.Table):
            self.table(b)
        elif isinstance(b, M.Note):
            t = self.d.add_table(1, 1)
            fixed(t)
            cell = t.cell(0, 0)
            cell.width = Mm(self.width)
            cell_margins(t, 2.2, 3.2)
            if th.formal:
                table_borders(t, BLACK, 6)
                tblpr = t._tbl.tblPr  # noqa: SLF001
                for side in ("left", "right"):
                    el = tblpr.find(qn("w:tblBorders")).find(qn(f"w:{side}"))
                    el.set(qn("w:val"), "single")
                    el.set(qn("w:sz"), "6")
                    el.set(qn("w:color"), "000000")
            else:
                table_borders(t, None)
                shade(cell, tint(th.accent, 0.07) if th.name == "corporate" else (245, 245, 245))
                tcpr = cell._tc.get_or_add_tcPr()  # noqa: SLF001
                bd = OxmlElement("w:tcBorders")
                el = OxmlElement("w:left")
                el.set(qn("w:val"), "single")
                el.set(qn("w:sz"), "24")
                el.set(qn("w:color"), hexstr(th.accent))
                bd.append(el)
                tcpr.append(bd)
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(2)
            if b.title:
                self.add_runs(p, b.title, self.size - 0.5, True)
                p = cell.add_paragraph()
                p.paragraph_format.space_after = Pt(2)
            self.add_runs(p, b.text, self.size - 0.5)
            self.para(after=2)
        elif isinstance(b, M.Signature):
            first = True
            for line in b.lead:
                p = self.para(line, after=0 if line else 0)
                p.paragraph_format.keep_with_next = True
                if first:
                    p.paragraph_format.space_before = Pt(4)
                    first = False
            name = b.name.upper()
            p = self.para(f"( {name} )" if (b.brackets and name) else name, bold=True, after=0)
            p.paragraph_format.space_before = Mm(b.space)
            p.paragraph_format.keep_with_next = True
            for line in (b.title, b.org, *b.extra):
                if line:
                    self.para(line, after=0).paragraph_format.keep_with_next = True
            self.para(after=6)
        elif isinstance(b, M.SignBoxes):
            self.sign_boxes(b)
        elif isinstance(b, M.FormGrid):
            self.form_grid(b)
        elif isinstance(b, M.Checks):
            p = self.para(after=6)
            if b.label:
                self.add_runs(p, b.label + "   ", None, True)
            for opt in b.options:
                r = p.add_run(("☒" if opt in b.chosen else "☐") + " ")
                r.font.name = "Segoe UI Symbol"
                self.add_runs(p, opt + "     ")
        elif isinstance(b, M.Gantt):
            self.gantt(b)
        elif isinstance(b, M.Spacer):
            self.para(after=b.mm * 2.6).paragraph_format.keep_with_next = bool(b.keep)
        elif isinstance(b, M.Rule):
            p = self.para(after=6)
            para_border(p, "bottom", BLACK if th.formal else (th.accent if b.strong else HAIR),
                        8 if b.strong else 4)  # fmt: skip
        elif isinstance(b, M.PageBreak):
            self.d.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
        elif isinstance(b, M.Contents):
            self.contents(b)

    def fields(self, b: M.Fields) -> None:
        t = self.d.add_table(len(b.rows), 3)
        fixed(t)
        table_borders(t, None)
        cell_margins(t, 0.3, 0.8)
        right = b.align == "right"
        lw = 24.0 if right else b.label_mm
        vw = (82.0 - lw - 4) if right else (self.width - lw - 4)
        t.alignment = WD_TABLE_ALIGNMENT.RIGHT if right else WD_TABLE_ALIGNMENT.LEFT
        for i, (k, v) in enumerate(b.rows):
            cells = t.rows[i].cells
            for c, w in zip(cells, (lw, 4, vw), strict=True):
                c.width = Mm(w)
                c.paragraphs[0].paragraph_format.space_after = Pt(1)
            self.add_runs(cells[0].paragraphs[0], k)
            self.add_runs(cells[1].paragraphs[0], ":")
            self.add_runs(cells[2].paragraphs[0], v, None, b.bold_values)
        p = self.para(after=b.space * 2.2)
        if b.ruled:
            para_border(p, "top", BLACK if self.th.formal else self.th.accent, 10, space=1)

    def parties(self, b: M.Parties) -> None:
        th = self.th
        t = self.d.add_table(1, 2)
        fixed(t)
        table_borders(t, None)
        lw = self.width * 0.53
        left, right = t.cell(0, 0), t.cell(0, 1)
        left.width, right.width = Mm(lw), Mm(self.width - lw)
        p = left.paragraphs[0]
        p.paragraph_format.space_after = Pt(2)
        self.add_runs(p, b.title.upper(), 7.6, True, th.accent if th.name == "corporate"
                      else MUTED)  # fmt: skip
        for i, line in enumerate(b.lines):
            q = left.add_paragraph()
            q.paragraph_format.space_after = Pt(0)
            self.add_runs(q, line, 10 if i == 0 else 9.2, i == 0)
        if b.title2:
            q = left.add_paragraph()
            q.paragraph_format.space_before = Pt(8)
            q.paragraph_format.space_after = Pt(2)
            self.add_runs(q, b.title2.upper(), 7.6, True, th.accent if th.name == "corporate"
                          else MUTED)  # fmt: skip
            for i, line in enumerate(b.lines2):
                q = left.add_paragraph()
                q.paragraph_format.space_after = Pt(0)
                self.add_runs(q, line, 9.2, i == 0)
        if th.name == "corporate":
            shade(right, tint(th.accent, 0.06))
        inner = right.add_table(len(b.meta), 2)
        table_borders(inner, (150, 150, 150) if th.formal else None, 2, inside_v=False,
                      outer=False)  # fmt: skip
        for i, (k, v) in enumerate(b.meta):
            a, c = inner.cell(i, 0), inner.cell(i, 1)
            a.width, c.width = Mm(34), Mm(self.width - lw - 38)
            self.add_runs(a.paragraphs[0], k, 8.4, False, MUTED)
            c.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT
            self.add_runs(c.paragraphs[0], v, 9, True)
            for cc in (a, c):
                cc.paragraphs[0].paragraph_format.space_after = Pt(2)
        right.paragraphs[0].paragraph_format.space_after = Pt(0)
        self.para(after=8)

    def _style_table(self, t: Any) -> None:
        if self.th.formal:
            table_borders(t, BLACK, 4)
        else:
            table_borders(t, HAIR, 4, inside_v=False)

    def table(self, b: M.Table) -> None:
        th = self.th
        cols = len(b.header) or (len(b.rows[0]) if b.rows else 0)
        if not cols:
            return
        if b.caption:
            p = self.para(b.caption, bold=True, after=3, size=9)
            p.paragraph_format.keep_with_next = True
        size = b.size or (9.0 if not self.doc.letter else 9.6)
        rows = ([b.header] if b.header else []) + [(r + [""] * cols)[:cols] for r in b.rows]
        t = self.d.add_table(len(rows), cols)
        fixed(t)
        t.alignment = WD_TABLE_ALIGNMENT.CENTER
        self._style_table(t)
        cell_margins(t, 1.1, 1.8)
        rel = b.widths or columns.widths(b.header, b.rows, self.width, columns.about(size), 4.0)
        tot = sum(rel) or 1
        widths = [self.width * w / tot for w in rel]
        for ri, row in enumerate(rows):
            head = bool(b.header) and ri == 0 and not b.plain_header
            if head:
                repeat_header(t.rows[ri])
            else:
                no_split(t.rows[ri])
            for ci in range(cols):
                cell = t.cell(ri, ci)
                cell.width = Mm(widths[ci])
                cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
                p = cell.paragraphs[0]
                p.paragraph_format.space_after = Pt(0)
                p.paragraph_format.line_spacing = 1.05
                al = b.align[ci] if ci < len(b.align) else "L"
                p.alignment = {
                    "R": WD_ALIGN_PARAGRAPH.RIGHT,
                    "C": WD_ALIGN_PARAGRAPH.CENTER,
                }.get(al, WD_ALIGN_PARAGRAPH.LEFT)
                if head:
                    shade(cell, th.head_fill)
                    self.add_runs(p, row[ci], size, True, th.head_ink)
                elif b.label_col and ci == 0:
                    shade(cell, (217, 217, 217) if th.formal else tint(th.accent, 0.08))
                    self.add_runs(p, row[ci], size, True)
                else:
                    if th.zebra and not b.label_col and (ri - (1 if b.header else 0)) % 2 == 1:
                        shade(cell, th.zebra)
                    self.add_runs(p, row[ci], size)
        if b.totals:
            self.totals(b.totals, size)
        else:
            self.para(after=4)

    def totals(self, rows: list[tuple[str, str, bool]], size: float) -> None:
        th = self.th
        self.para(after=0).paragraph_format.space_before = Pt(2)
        t = self.d.add_table(len(rows), 2)
        fixed(t)
        t.alignment = WD_TABLE_ALIGNMENT.RIGHT
        table_borders(t, BLACK if th.formal else HAIR, 4, inside_v=th.formal)
        cell_margins(t, 1.3, 2.2)
        for i, (label, value, strong) in enumerate(rows):
            a, c = t.cell(i, 0), t.cell(i, 1)
            a.width, c.width = Mm(46), Mm(38)
            c.paragraphs[0].alignment = WD_ALIGN_PARAGRAPH.RIGHT
            ink = INK
            if strong:
                if th.formal:
                    shade(a, (217, 217, 217))
                    shade(c, (217, 217, 217))
                elif th.name == "corporate":
                    shade(a, th.accent)
                    shade(c, th.accent)
                    ink = WHITE
            for cell, text, bold in ((a, label, strong), (c, value, True)):
                cell.paragraphs[0].paragraph_format.space_after = Pt(0)
                self.add_runs(cell.paragraphs[0], text, size + (1 if strong else 0), bold, ink)
        self.para(after=4)

    def sign_boxes(self, b: M.SignBoxes) -> None:
        th = self.th
        n = max(1, len(b.boxes))
        rows = b.rows or (["Name", "Date"] if self.lang == "en" else ["Nama", "Tarikh"])
        t = self.d.add_table(2, n)
        fixed(t)
        table_borders(t, BLACK if th.formal else (170, 170, 170), 4)
        cell_margins(t, 1.2, 2.0)
        w = self.width / n if n > 1 else self.width * 0.5
        for i, label in enumerate(b.boxes):
            h, body = t.cell(0, i), t.cell(1, i)
            h.width = body.width = Mm(w)
            shade(h, (217, 217, 217) if th.formal else tint(th.accent, 0.08))
            self.add_runs(h.paragraphs[0], label, 8.4, True)
            p = body.paragraphs[0]
            p.paragraph_format.space_before = Pt(34)
            p.paragraph_format.space_after = Pt(2)
            self.add_runs(p, "_" * 30, 8)
            q = body.add_paragraph()
            q.paragraph_format.space_after = Pt(4)
            self.add_runs(q, "(Tandatangan & cop)" if self.lang == "ms"
                          else "(Signature & stamp)", 7.4, False, MUTED)  # fmt: skip
            for r in rows:
                q = body.add_paragraph()
                q.paragraph_format.space_after = Pt(3)
                self.add_runs(q, f"{r}: " + "_" * 22, 8.2)
        no_split(t.rows[1])
        self.para(after=6)

    def form_grid(self, b: M.FormGrid) -> None:
        th = self.th
        if b.title:
            p = self.para(after=0)
            p.paragraph_format.keep_with_next = True
            fill = (217, 217, 217) if th.formal else (th.accent if th.name == "corporate"
                                                       else tint(th.accent, 0.14))  # fmt: skip
            para_shade(p, fill)
            self.add_runs(
                p, " " + b.title.upper(), 9.2, True, WHITE if th.name == "corporate" else INK
            )
        cols = 2 if b.cols == 2 else 1
        if not b.rows:
            return
        n = (len(b.rows) + cols - 1) // cols
        t = self.d.add_table(n, cols * 2)
        fixed(t)
        table_borders(t, BLACK if th.formal else (175, 175, 175), 4)
        cell_margins(t, 1.2, 1.8)
        widths = (0.22, 0.28, 0.22, 0.28) if cols == 2 else (0.32, 0.68)
        for i, (k, v) in enumerate(b.rows):
            r, c0 = divmod(i, cols)
            a, c = t.cell(r, c0 * 2), t.cell(r, c0 * 2 + 1)
            a.width = Mm(self.width * widths[c0 * 2])
            c.width = Mm(self.width * widths[c0 * 2 + 1])
            shade(a, (242, 242, 242) if th.formal else (236, 236, 236))
            self.add_runs(a.paragraphs[0], k, 8.8, True)
            self.add_runs(c.paragraphs[0], v, 8.8)
            a.paragraphs[0].paragraph_format.space_after = Pt(0)
            c.paragraphs[0].paragraph_format.space_after = Pt(0)
            if k in b.tall:
                c.paragraphs[0].paragraph_format.space_after = Pt(36)
        self.para(after=4)

    def gantt(self, b: M.Gantt) -> None:
        if not b.rows:
            return
        th = self.th
        start = min(r[1] for r in b.rows)
        end = max(r[2] for r in b.rows)
        periods = _periods(start, end, b.unit)
        if b.title:
            self.para(b.title, bold=True, after=3, size=9).paragraph_format.keep_with_next = True
        t = self.d.add_table(len(b.rows) + 1, len(periods) + 1)
        fixed(t)
        table_borders(t, BLACK if th.formal else (200, 200, 200), 2)
        cell_margins(t, 0.8, 1.0)
        label_w = 55.0
        cw = (self.width - label_w) / len(periods)
        repeat_header(t.rows[0])
        bar = (70, 70, 70) if th.formal else th.accent
        for ci in range(len(periods) + 1):
            cell = t.cell(0, ci)
            cell.width = Mm(label_w if ci == 0 else cw)
            shade(cell, th.head_fill)
            text = (
                ("Aktiviti" if self.lang == "ms" else "Activity")
                if ci == 0
                else (
                    _MONTHS[self.lang][periods[ci - 1][0].month - 1] + f" {periods[ci - 1][0]:%y}"
                    if b.unit == "month"
                    else f"W{ci}"
                )
            )
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(0)
            if ci:
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            self.add_runs(p, text, 7.2, True, th.head_ink)
        for ri, (label, s, e) in enumerate(b.rows, 1):
            no_split(t.rows[ri])
            for ci in range(len(periods) + 1):
                cell = t.cell(ri, ci)
                cell.width = Mm(label_w if ci == 0 else cw)
                p = cell.paragraphs[0]
                p.paragraph_format.space_after = Pt(0)
                if ci == 0:
                    self.add_runs(p, label, 7.8)
                    continue
                p0, p1 = periods[ci - 1]
                if s < p1 and e >= p0:
                    shade(cell, bar)
        self.para(after=6)

    def contents(self, b: M.Contents) -> None:
        title = b.title or _LABELS[self.lang]["contents"]
        p = self.para(title, size=15, bold=True, after=8,
                      color=self.th.accent if self.th.name == "corporate" else INK)  # fmt: skip
        para_border(p, "bottom", BLACK if self.th.formal else self.th.accent, 8, space=3)
        heads = [h for h in self.doc.blocks if isinstance(h, M.Heading) and h.level <= 2]
        p = self.d.add_paragraph()
        r = p.add_run()
        for kind, text in (("begin", None), (None, 'TOC \\o "1-2" \\h \\z \\u'),
                           ("separate", None)):  # fmt: skip
            if kind:
                el = OxmlElement("w:fldChar")
                el.set(qn("w:fldCharType"), kind)
            else:
                el = OxmlElement("w:instrText")
                el.set(qn("xml:space"), "preserve")
                el.text = text
            r._r.append(el)  # noqa: SLF001
        for i, h in enumerate(heads):
            if i:
                p.add_run().add_break()
            text = (f"{h.number} " if h.number else "") + (h.text.upper() if h.upper else h.text)
            run = p.add_run(("    " if h.level == 2 else "") + text)
            run.bold = h.level == 1
        end = p.add_run()
        el = OxmlElement("w:fldChar")
        el.set(qn("w:fldCharType"), "end")
        end._r.append(el)  # noqa: SLF001
        q = self.para("(Word: right-click the list and choose Update Field for page numbers.)"
                      if self.lang == "en" else
                      "(Word: klik kanan senarai dan pilih Update Field untuk nombor muka surat.)",
                      size=7.5, after=0, color=MUTED)  # fmt: skip
        q.paragraph_format.space_before = Pt(6)
        self.d.add_paragraph().add_run().add_break(WD_BREAK.PAGE)


def render(doc: M.Doc) -> bytes:
    w = _Word(doc)
    w.furniture()
    if doc.cover is not None:
        w.cover(doc.cover)
    for b in doc.blocks:
        w.block(b)
    buf = io.BytesIO()
    w.d.save(buf)
    return buf.getvalue()
