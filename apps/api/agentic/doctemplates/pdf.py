"""Render a Doc to PDF with fpdf2 (pure Python, already in the image).

Fonts: the system sans (Liberation Sans in the container, metric-compatible with Arial;
Arial on a Windows dev box) for all text, and the bundled Poppins SemiBold (OFL, from the
poster kit) for the big document name and cover titles of the corporate theme. Headings go
into the PDF outline (bookmarks), and the contents page has real page numbers.
"""

import io
import os
from datetime import date, timedelta
from typing import Any

from fpdf import FPDF, FontFace
from fpdf.enums import MethodReturnValue

from ..documents.blocks import runs
from ..documents.render_pdf import _fonts
from . import model as M
from .style import BLACK, HAIR, INK, MUTED, WHITE, Brand, tint

PT = 0.3528  # mm per point
LM = RM = 20.0
_DISPLAY = os.path.join(os.path.dirname(__file__), "..", "design", "fonts", "Poppins-SemiBold.ttf")
_LABELS = {
    "en": {"page": "Page {n} of {N}", "contents": "Contents"},
    "ms": {"page": "Muka surat {n} / {N}", "contents": "Kandungan"},
}
_MONTHS = {
    "en": "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(),
    "ms": "Jan Feb Mac Apr Mei Jun Jul Ogo Sep Okt Nov Dis".split(),
}


def md(text: str) -> str:
    """Our inline marks -> fpdf2's markdown (**bold**, __italic__)."""
    out = []
    for r in runs(str(text or "")):
        piece = r.text.replace("--", "–").replace("__", "_ _")
        if r.bold and piece.strip():
            piece = f"**{piece}**"
        elif r.italic and piece.strip():
            piece = f"__{piece}__"
        out.append(piece)
    return "".join(out)


def gray_logo(data: bytes | None) -> bytes | None:
    """The formal theme prints the logo in greys (black-on-white documents)."""
    if not data:
        return None
    try:
        from PIL import Image

        im = Image.open(io.BytesIO(data))
        im.load()
        if im.mode in ("RGBA", "LA", "P"):
            im = im.convert("RGBA")
            bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
            bg.alpha_composite(im)
            im = bg
        buf = io.BytesIO()
        im.convert("L").save(buf, "PNG")
        return buf.getvalue()
    except Exception:  # noqa: BLE001 - a bad logo is left out, never breaks the document
        return None


def _logo_size(data: bytes, h: float, max_w: float) -> tuple[float, float]:
    try:
        from PIL import Image

        w0, h0 = Image.open(io.BytesIO(data)).size
        w = h * w0 / max(1, h0)
        if w > max_w:
            return max_w, max_w * h0 / max(1, w0)
        return w, h
    except Exception:  # noqa: BLE001
        return 0.0, 0.0


class _PDF(FPDF):
    def __init__(self, doc: M.Doc) -> None:
        super().__init__(orientation="L" if doc.landscape else "P", format="A4", unit="mm")
        self.doc = doc
        self.th = doc.theme
        self.lang = doc.lang if doc.lang in _LABELS else "en"
        self.brand: Brand | None = doc.brand
        self.logo = None
        if self.brand and self.brand.logo:
            self.logo = gray_logo(self.brand.logo) if self.th.formal else self.brand.logo
        self.set_margins(LM, 18, RM)
        self.set_auto_page_break(True, margin=20)
        fonts = _fonts()
        if fonts:
            for style, path in zip(("", "B", "I", "BI"), fonts, strict=True):
                self.add_font("body", style, path)
            self.fam, self.uni = "body", True
        else:
            self.fam, self.uni = "helvetica", False
        self.has_display = self.uni and os.path.exists(_DISPLAY) and self.th.title_display
        if self.has_display:
            self.add_font("display", "", _DISPLAY)
        self.set_title(doc.title or "Document")
        self.set_author(self.brand.name if self.brand else "")
        self.set_creator("")
        self.set_producer("")
        self.alias_nb_pages()
        self.size = doc.theme.letter_size if doc.letter else doc.theme.body_size
        self._level = -1
        self.first_body_y = 0.0

    # ------------------------------------------------------------- helpers

    @property
    def width(self) -> float:
        return self.w - LM - RM

    def t(self, text: str) -> str:
        if self.uni:
            return text
        table = {"•": "-", "·": "-", "—": "-", "–": "-", "’": "'", "“": '"', "”": '"'}
        for a, b in table.items():
            text = text.replace(a, b)
        return text.encode("latin-1", "replace").decode("latin-1")

    def f(self, size: float, style: str = "", display: bool = False) -> None:
        if display and self.has_display:
            self.set_font("display", "", size)
        else:
            self.set_font(self.fam, style, size)

    def ink(self, rgb: tuple[int, int, int] = INK) -> None:
        self.set_text_color(*(BLACK if self.th.formal and rgb != WHITE else rgb))

    def lh(self, size: float | None = None) -> float:
        return (size or self.size) * PT * 1.42

    def room(self, need: float) -> None:
        """Start a new page unless `need` mm still fit (keeps a heading with its text)."""
        if self.get_y() + need > self.page_break_trigger:
            self.add_page()

    def text_block(
        self, text: str, x: float, w: float, size: float, align: str = "J", style: str = ""
    ) -> None:
        """Wrapped text from x with width w; page breaks keep the same left edge."""
        keep = self.l_margin
        self.set_left_margin(x)
        self.set_x(x)
        self.f(size, style)
        self.multi_cell(
            w, self.lh(size), self.t(md(text)), align=align, markdown=True,
            new_x="LMARGIN", new_y="NEXT",
        )  # fmt: skip
        self.set_left_margin(keep)
        self.set_x(keep)

    def height_of(self, text: str, w: float, size: float, style: str = "") -> float:
        self.f(size, style)
        h = self.multi_cell(
            w, self.lh(size), self.t(md(text)), markdown=True, dry_run=True,
            output=MethodReturnValue.HEIGHT,
        )  # fmt: skip
        return float(h)  # type: ignore[arg-type]

    def hline(self, y: float, color: tuple[int, int, int], width: float, x0: float = LM,
              x1: float | None = None) -> None:  # fmt: skip
        self.set_draw_color(*color)
        self.set_line_width(width)
        self.line(x0, y, self.w - RM if x1 is None else x1, y)
        self.set_line_width(0.2)

    # ------------------------------------------------------------- page furniture

    def header(self) -> None:
        if self.doc.cover is not None and self.page_no() == 1:
            return
        if self.page_no() == 1:
            self.letterhead()
            return
        self.set_y(9.5)
        self.f(7.6)
        self.ink(MUTED)
        left = self.doc.running or self.doc.title
        if self.brand and self.brand.name and not self.th.formal:
            left = f"{self.brand.name}  ·  {left}"
        self.set_x(LM)
        self.cell(self.width * 0.62, 4, self.t(left[:110]))
        if self.doc.ref:
            self.cell(self.width * 0.38, 4, self.t(self.doc.ref[:60]), align="R")
        self.hline(14.6, BLACK if self.th.formal else HAIR, 0.35 if self.th.formal else 0.25)
        self.set_y(20)
        self.ink()

    def letterhead(self) -> None:
        th, b = self.th, self.brand
        if th.band:
            self.set_fill_color(*th.accent)
            self.rect(0, 0, self.w, 3.2, style="F")
        y0 = 12.0
        if not b or not (b.name or self.logo):
            if self.doc.big_title:
                self.big_title(y0, LM, self.width)
                self.set_y(y0 + 16)
            else:
                self.set_y(18)
            self.first_body_y = self.get_y()
            return
        corporate = th.name == "corporate"
        right_w = 56.0 if (corporate and self.doc.big_title) else 0.0
        x = LM
        if self.logo:
            lw, lh = _logo_size(self.logo, 17 if not corporate else 15, 42 if not right_w else 30)
            if lw:
                try:
                    self.image(io.BytesIO(self.logo), x=x, y=y0, w=lw, h=lh)
                    x += lw + 5
                except Exception:  # noqa: BLE001, S110 - a bad logo never breaks the document
                    pass
        text_w = self.w - RM - right_w - x
        self.set_xy(x, y0 - 0.5)
        self.ink()
        self.f(14.5 if not corporate else 13.5, "B")
        self.multi_cell(text_w, 6.2, self.t(b.name), align="L", new_x="LEFT", new_y="NEXT")
        self.ln(0.4)
        self.f(8.1 if not right_w else 7.6)
        self.ink(MUTED)
        for line in (b.reg_line(self.lang), b.address_line(), b.contact_line()):
            if line:
                self.set_x(x)
                self.multi_cell(text_w, 3.75, self.t(line), align="L", new_x="LEFT",
                                new_y="NEXT")  # fmt: skip
        y = max(self.get_y(), y0 + 17)
        if right_w:
            y = max(y, self.big_title(y0, self.w - RM - right_w, right_w), y0 + 17)
        y += 3
        if th.formal:
            self.hline(y, BLACK, 0.7)
        elif corporate:
            self.hline(y, HAIR, 0.3)
        else:
            self.hline(y, th.accent, 0.8)
            self.hline(y + 1.0, th.accent, 0.2)
        self.set_y(y + 7)
        self.first_body_y = self.get_y()
        self.ink()

    def big_title(self, y: float, x: float, w: float) -> float:
        """The document's name, shrunk to fit its column (two lines at most); the y below."""
        self.set_xy(x, y - 1.5)
        self.ink(self.th.accent)
        text = self.t(self.doc.big_title.upper())
        size = 21.0
        self.f(size, "B", display=True)
        while self.get_string_width(text) > w - 1 and size > 14:
            size -= 1
            self.f(size, "B", display=True)
        self.multi_cell(w, size * 0.48, text, align="R" if self.brand else "L",
                        new_x="LEFT", new_y="NEXT")  # fmt: skip
        if self.doc.big_number:
            self.set_x(x)
            self.ink(MUTED)
            self.f(9.5)
            self.cell(w, 5, self.t(self.doc.big_number), align="R" if self.brand else "L",
                      new_x="LEFT", new_y="NEXT")  # fmt: skip
        self.ink()
        return self.get_y()

    def footer(self) -> None:
        if self.doc.cover is not None and self.page_no() == 1:
            return
        y = self.h - 13
        self.hline(y - 1.5, BLACK if self.th.formal else HAIR, 0.3 if self.th.formal else 0.2)
        self.set_y(y)
        self.f(7.4)
        self.ink(MUTED)
        left = self.doc.title if (self.th.formal or not self.brand) else self.brand.footer()
        self.set_x(LM)
        self.cell(self.width * 0.7, 4, self.t(left[:120]))
        if self.doc.numbered:
            label = _LABELS[self.lang]["page"].format(n=self.page_no(), N="{nb}")
            self.cell(self.width * 0.3, 4, label, align="R")
        self.ink()

    # ------------------------------------------------------------- cover

    def draw_cover(self, c: M.Cover) -> None:
        if self.th.name == "corporate":
            self.cover_corporate(c)
        else:
            self.cover_formal(c)
        self.add_page()

    def cover_formal(self, c: M.Cover) -> None:
        w, h = self.w, self.h
        self.set_draw_color(*BLACK)
        self.set_line_width(1.1)
        self.rect(14, 14, w - 28, h - 28)
        self.set_line_width(0.3)
        self.rect(15.6, 15.6, w - 31.2, h - 31.2)
        self.set_line_width(0.2)
        self.ink(BLACK)
        y = 42.0
        if self.logo and self.brand:
            lw, lh = _logo_size(self.logo, 16, 50)
            if lw:
                self.image(io.BytesIO(self.logo), x=(w - lw) / 2, y=30, w=lw, h=lh)
                y = 30 + lh + 8
        if c.kicker:
            self.set_xy(25, y)
            self.f(10.5, "B")
            self.multi_cell(w - 50, 5.5, self.t(c.kicker.upper()), align="C", new_x="LMARGIN",
                            new_y="NEXT")  # fmt: skip
        self.set_xy(25, max(self.get_y() + 14, 70))
        self.f(24, "B")
        self.multi_cell(w - 50, 11, self.t(c.title), align="C", new_x="LMARGIN", new_y="NEXT")
        if c.subtitle:
            self.set_x(25)
            self.ln(3)
            self.f(12.5)
            self.multi_cell(w - 50, 6.5, self.t(c.subtitle), align="C", new_x="LMARGIN",
                            new_y="NEXT")  # fmt: skip
        self.hline(self.get_y() + 6, BLACK, 0.6, 70, w - 70)
        if c.rows:
            self.set_y(max(self.get_y() + 16, 132))
            self.set_fill_color(*WHITE)
            self.f(10)
            self.set_draw_color(*BLACK)
            self.set_line_width(0.3)
            with self.table(
                width=w - 60, col_widths=(36, 64), text_align=("LEFT", "LEFT"),
                borders_layout="ALL", first_row_as_headings=False, line_height=5.4,
                padding=(1.8, 2.4), markdown=True, align="CENTER",
            ) as t:  # fmt: skip
                for k, v in c.rows:
                    r = t.row()
                    r.cell(self.t(md(f"**{k}**")), style=FontFace(fill_color=(217, 217, 217)))
                    r.cell(self.t(md(v)))
        if self.brand and self.brand.name:
            self.set_xy(25, h - 62)
            self.f(12, "B")
            self.multi_cell(w - 50, 6, self.t(self.brand.name), align="C", new_x="LMARGIN",
                            new_y="NEXT")  # fmt: skip
            self.f(8.5)
            for line in (self.brand.reg_line(self.lang), self.brand.address_line()):
                if line:
                    self.set_x(25)
                    self.multi_cell(w - 50, 4.2, self.t(line), align="C", new_x="LMARGIN",
                                    new_y="NEXT")  # fmt: skip
        if c.note:
            self.set_xy(30, h - 36)
            self.f(8.8, "I")
            self.multi_cell(w - 60, 4.4, self.t(c.note), align="C")
        self.ink()

    def cover_corporate(self, c: M.Cover) -> None:
        w, acc = self.w, self.th.accent
        panel = 122.0
        self.set_fill_color(*acc)
        self.rect(0, 0, w, panel, style="F")
        self.set_fill_color(*tint(acc, 0.55))
        self.rect(0, panel, w, 2.2, style="F")
        if self.logo:
            lw, lh = _logo_size(self.logo, 14, 46)
            if lw:
                self.set_fill_color(*WHITE)
                self.rect(LM - 3, 16 - 3, lw + 6, lh + 6, style="F", round_corners=True,
                          corner_radius=2)  # fmt: skip
                self.image(io.BytesIO(self.logo), x=LM, y=16, w=lw, h=lh)
        elif self.brand and self.brand.name:
            self.set_xy(LM, 18)
            self.set_text_color(*WHITE)
            self.f(11, "B")
            self.cell(0, 6, self.t(self.brand.name.upper()))
        self.set_text_color(*WHITE)
        y = 58.0
        if c.kicker:
            self.set_xy(LM, y)
            self.f(9.5, "B")
            self.set_char_spacing(1.2)
            self.cell(0, 5, self.t(c.kicker.upper()))
            self.set_char_spacing(0)
            y += 9
        self.set_xy(LM, y)
        self.f(28 if len(c.title) < 48 else 22, "", display=True)
        if not self.has_display:
            self.f(26, "B")
        self.multi_cell(w - 2 * LM, 12, self.t(c.title), align="L", new_x="LMARGIN",
                        new_y="NEXT")  # fmt: skip
        if c.subtitle:
            self.ln(2)
            self.set_text_color(*tint(acc, 0.18))
            self.f(12.5)
            self.multi_cell(w - 2 * LM, 6.4, self.t(c.subtitle), align="L", new_x="LMARGIN",
                            new_y="NEXT")  # fmt: skip
        y = panel + 18
        for k, v in c.rows:
            self.set_xy(LM, y)
            self.ink(MUTED)
            self.f(7.8, "B")
            self.set_char_spacing(0.6)
            self.cell(60, 4, self.t(k.upper()))
            self.set_char_spacing(0)
            self.set_xy(LM, y + 4.5)
            self.ink()
            self.f(11.5, "B")
            self.multi_cell(w - 2 * LM, 5.6, self.t(md(v)), markdown=True, align="L",
                            new_x="LMARGIN", new_y="NEXT")  # fmt: skip
            y = self.get_y() + 3.5
            self.hline(y - 1.6, HAIR, 0.2)
            y += 1.5
        if self.brand and self.brand.name:
            self.set_fill_color(*acc)
            self.rect(LM, self.h - 46, 14, 1.4, style="F")
            self.set_xy(LM, self.h - 42)
            self.ink()
            self.f(10, "B")
            self.cell(0, 5, self.t(self.brand.name), new_x="LMARGIN", new_y="NEXT")
            self.f(8.2)
            self.ink(MUTED)
            for line in (self.brand.reg_line(self.lang), self.brand.address_line(),
                         self.brand.contact_line()):  # fmt: skip
                if line:
                    self.multi_cell(w - 2 * LM, 4, self.t(line), align="L", new_x="LMARGIN",
                                    new_y="NEXT")  # fmt: skip
        if c.note:
            self.set_xy(LM, self.h - 20)
            self.ink(MUTED)
            self.f(8, "I")
            self.cell(0, 4, self.t(c.note))
        self.ink()

    # ------------------------------------------------------------- blocks

    def section(self, name: str, level: int) -> None:
        lvl = max(0, min(level, self._level + 1))
        self._level = lvl
        self.start_section(self.t(name[:120]), lvl, strict=False)

    def block(self, b: M.Block) -> None:  # noqa: C901 - one dispatch, one place
        th = self.th
        if isinstance(b, M.Heading):
            self.heading(b)
        elif isinstance(b, M.Para):
            size = b.size or self.size
            self.room(self.lh(size) * 2)
            x = LM + b.indent
            al = {"justify": "J" if th.justify else "L", "left": "L", "center": "C",
                  "right": "R"}[b.align]  # fmt: skip
            self.ink(MUTED if b.muted else INK)
            if b.label:
                self.f(size, "B" if b.bold else "")
                lw = max(9.0, self.get_string_width(b.label) + 3.2)
                self.set_xy(x, self.get_y())
                self.cell(lw, self.lh(size), self.t(b.label))
                self.text_block(b.text, x + lw, self.w - RM - x - lw, size, al,
                                "B" if b.bold else "")  # fmt: skip
            else:
                self.text_block(b.text, x, self.w - RM - x, size, al, "B" if b.bold else "")
            self.ink()
            self.ln(b.space)
        elif isinstance(b, M.Bullets):
            self.bullets(b)
        elif isinstance(b, M.Lines):
            self.room(len(b.lines) * self.lh() + 2)
            for i, line in enumerate(b.lines):
                style = "B" if (b.bold_first and i == 0) else ""
                al = {"left": "L", "right": "R", "center": "C"}.get(b.align, "L")
                self.text_block(line, LM, self.width, self.size, al, style)
            self.ln(b.space)
        elif isinstance(b, M.Fields):
            self.fields(b)
        elif isinstance(b, M.Parties):
            self.parties(b)
        elif isinstance(b, M.Subject):
            self.room(self.lh() * 3)
            self.ink()
            self.text_block(f"**{b.prefix}{b.text.upper()}**", LM, self.width, self.size, "L")
            if th.name == "corporate":
                self.hline(self.get_y() + 0.8, th.accent, 0.5, LM, LM + 18)
                self.ln(2)
            self.ln(3)
        elif isinstance(b, M.Table):
            self.table_block(b)
        elif isinstance(b, M.Note):
            self.note(b)
        elif isinstance(b, M.Signature):
            self.signature(b)
        elif isinstance(b, M.SignBoxes):
            self.sign_boxes(b)
        elif isinstance(b, M.FormGrid):
            self.form_grid(b)
        elif isinstance(b, M.Checks):
            self.checks(b)
        elif isinstance(b, M.Gantt):
            self.gantt(b)
        elif isinstance(b, M.Spacer):
            if b.keep:
                self.room(b.keep)
            self.ln(b.mm)
        elif isinstance(b, M.Rule):
            self.ln(1)
            col = BLACK if th.formal else (th.accent if b.strong else HAIR)
            self.hline(self.get_y(), col, 0.5 if b.strong else 0.25)
            self.ln(3)
        elif isinstance(b, M.PageBreak):
            self.add_page()
        elif isinstance(b, M.Contents):
            self.contents(b)

    def heading(self, b: M.Heading) -> None:
        th = self.th
        text = b.text.upper() if b.upper else b.text
        full = f"{b.number} {text}".strip()
        self.section(full, b.level - 1)
        if b.level == 1:
            self.ln(3)
            self.room(24)
            size = 12.5 if th.formal else 13
            self.ink(th.accent if th.name == "corporate" else INK)
            self.text_block(f"**{full}**", LM, self.width, size, "L")
            if th.formal:
                self.hline(self.get_y() + 0.6, BLACK, 0.6)
                self.ln(3)
            elif th.name == "corporate":
                self.hline(self.get_y() + 0.6, tint(th.accent, 0.35), 0.35)
                self.ln(3)
            else:
                self.hline(self.get_y() + 0.6, th.accent, 0.7, LM, LM + 16)
                self.ln(3)
        elif b.level == 2:
            self.ln(2)
            self.room(18)
            self.ink()
            self.text_block(f"**{full}**", LM, self.width, 11 if not th.formal else 10.6, "L")
            self.ln(1.2)
        else:
            self.ln(1.2)
            self.room(14)
            self.ink()
            self.text_block(f"**__{full}__**" if False else f"**{full}**", LM, self.width,
                            self.size, "L")  # fmt: skip
            self.ln(0.8)
        self.ink()

    def bullets(self, b: M.Bullets) -> None:
        left = LM + b.indent
        for n, item in enumerate(b.items, b.start):
            if b.ordered:
                mark = _label(n, b.style)
            else:
                mark = "•" if b.indent < 5 else "–"
            self.room(self.lh() * 1.5)
            self.f(self.size)
            y = self.get_y()
            self.set_xy(left + 1.2, y)
            self.ink(self.th.accent if (self.th.name == "corporate" and not b.ordered) else INK)
            self.cell(8, self.lh(), self.t(mark))
            self.ink()
            gap = 9.0 if b.ordered else 6.5
            self.text_block(item, left + gap, self.w - RM - left - gap, self.size, "L")
            self.ln(1.1)
        self.ln(1.8)

    def fields(self, b: M.Fields) -> None:
        size = self.size
        if b.align == "right":
            x0 = self.w - RM - 82
            lw = 24.0
        else:
            x0, lw = LM, b.label_mm
        self.room(len(b.rows) * self.lh() + 2)
        for k, v in b.rows:
            y = self.get_y()
            self.set_xy(x0, y)
            self.f(size)
            self.ink()
            self.cell(lw, self.lh(size), self.t(k))
            self.cell(4, self.lh(size), ":")
            vx = x0 + lw + 4
            self.set_y(y)
            self.text_block(f"**{v}**" if b.bold_values and v else v, vx, self.w - RM - vx,
                            size, "L")  # fmt: skip
        if b.ruled:
            self.ln(1.5)
            self.hline(self.get_y(), BLACK if self.th.formal else self.th.accent, 0.6)
            self.ln(1)
        self.ln(b.space)

    def parties(self, b: M.Parties) -> None:
        th = self.th
        y0 = self.get_y()
        lw = self.width * 0.52
        self.set_xy(LM, y0)
        self.ink(th.accent if th.name == "corporate" else MUTED)
        self.f(7.6, "B")
        self.set_char_spacing(0.8)
        self.cell(lw, 4, self.t(b.title.upper()), new_x="LMARGIN", new_y="NEXT")
        self.set_char_spacing(0)
        self.ln(0.8)
        for i, line in enumerate(b.lines):
            self.ink()
            self.text_block(line, LM, lw - 4, 10 if i == 0 else 9.2, "L", "B" if i == 0 else "")
        if b.title2:
            self.ln(2.5)
            self.ink(th.accent if th.name == "corporate" else MUTED)
            self.f(7.6, "B")
            self.set_char_spacing(0.8)
            self.cell(lw, 4, self.t(b.title2.upper()), new_x="LMARGIN", new_y="NEXT")
            self.set_char_spacing(0)
            self.ln(0.8)
            for i, line in enumerate(b.lines2):
                self.ink()
                self.text_block(line, LM, lw - 4, 9.2, "L", "B" if i == 0 else "")
        y_left = self.get_y()
        x = LM + lw + 4
        rw = self.w - RM - x
        y = y0
        if th.name == "corporate":
            self.set_fill_color(*tint(th.accent, 0.06))
            self.rect(x - 2, y0 - 1.5, rw + 2, len(b.meta) * 6.4 + 3, style="F")
        for k, v in b.meta:
            self.set_xy(x, y)
            self.ink(MUTED)
            self.f(8.4)
            self.cell(rw * 0.45, 6.4, self.t(k))
            self.ink()
            self.f(9, "B")
            self.cell(rw * 0.55 - 2, 6.4, self.t(v), align="R")
            y += 6.4
            if th.formal:
                self.hline(y, (150, 150, 150), 0.15, x, x + rw)
        self.set_y(max(y_left, y + 2) + 5)
        self.ink()

    def _table_style(self) -> dict[str, Any]:
        th = self.th
        if th.formal:
            self.set_draw_color(*BLACK)
            self.set_line_width(0.3)
            return {"borders_layout": "ALL", "head": FontFace(emphasis="BOLD",
                    fill_color=th.head_fill, color=BLACK)}  # fmt: skip
        self.set_draw_color(*HAIR)
        self.set_line_width(0.2)
        return {
            "borders_layout": "HORIZONTAL_LINES",
            "head": FontFace(emphasis="BOLD", fill_color=th.head_fill, color=th.head_ink),
        }

    def table_block(self, b: M.Table) -> None:
        cols = len(b.header) or (len(b.rows[0]) if b.rows else 0)
        if not cols:
            return
        size = b.size or (9.0 if not self.doc.letter else 9.6)
        widths = b.widths or _auto_widths(b.header, b.rows)
        aligns = tuple(
            {"R": "RIGHT", "C": "CENTER"}.get((b.align[i] if i < len(b.align) else "L"), "LEFT")
            for i in range(cols)
        )
        if b.caption:
            self.room(16)
            self.f(8.8, "B")
            self.ink()
            self.cell(0, 5, self.t(b.caption), new_x="LMARGIN", new_y="NEXT")
        self.room(14)
        st = self._table_style()
        self.f(size)
        zebra = self.th.zebra if not b.label_col else None
        self.set_fill_color(*WHITE)
        stripe = FontFace(fill_color=zebra) if zebra else None
        label_fill = FontFace(emphasis="BOLD", fill_color=self.th.formal and (217, 217, 217)
                              or tint(self.th.accent, 0.08))  # fmt: skip
        with self.table(
            col_widths=tuple(widths), text_align=aligns, markdown=True,
            line_height=self.lh(size) * 0.92, padding=(1.6, 2.0),
            borders_layout=st["borders_layout"],
            headings_style=st["head"], first_row_as_headings=bool(b.header) and not b.plain_header,
            repeat_headings=1, v_align="MIDDLE",
        ) as t:  # fmt: skip
            if b.header:
                r = t.row()
                for c in b.header:
                    r.cell(self.t(md(c)))
            for n, row in enumerate(b.rows):
                r = t.row()
                for i, c in enumerate((row + [""] * cols)[:cols]):
                    if b.label_col and i == 0:
                        r.cell(self.t(md(c)), style=label_fill)
                    elif stripe is not None and n % 2 == 0:
                        r.cell(self.t(md(c)), style=stripe)
                    else:
                        r.cell(self.t(md(c)))
        if b.totals:
            self.totals(b.totals, size)
        self.ln(3.5)

    def totals(self, rows: list[tuple[str, str, bool]], size: float) -> None:
        th = self.th
        self.ln(1.5)
        self.room(len(rows) * 7 + 2)
        w = 84.0
        x = self.w - RM - w
        for label, value, strong in rows:
            y = self.get_y()
            h = 7.2 if strong else 6.0
            if strong:
                if th.formal:
                    self.set_fill_color(217, 217, 217)
                    self.set_draw_color(*BLACK)
                    self.rect(x, y, w, h, style="DF")
                    self.ink(BLACK)
                elif th.name == "corporate":
                    self.set_fill_color(*th.accent)
                    self.rect(x, y, w, h, style="F")
                    self.set_text_color(*WHITE)
                else:
                    self.hline(y, th.accent, 0.6, x, x + w)
                    self.ink()
            else:
                self.ink(MUTED if not th.formal else BLACK)
            self.set_xy(x + 2.5, y)
            self.f(size + (1 if strong else 0), "B" if strong else "")
            self.cell(w * 0.5, h, self.t(label))
            self.f(size + (1 if strong else 0), "B")
            if not strong:
                self.ink()
            self.cell(w * 0.5 - 5, h, self.t(value), align="R")
            self.set_y(y + h)
            if not strong and not th.formal:
                self.hline(self.get_y(), HAIR, 0.15, x, x + w)
        self.ink()

    def note(self, b: M.Note) -> None:
        th = self.th
        w = self.width - 8
        text = (f"**{b.title}**\n" if b.title else "") + b.text
        h = self.height_of(text, w, self.size - 0.6) + 6
        self.room(min(h, 120))
        y = self.get_y()
        if th.formal:
            self.set_draw_color(*BLACK)
            self.set_line_width(0.4)
            self.rect(LM, y, self.width, h)
        else:
            self.set_fill_color(*(tint(th.accent, 0.07) if th.name == "corporate"
                                  else (245, 245, 245)))  # fmt: skip
            self.rect(LM, y, self.width, h, style="F")
            self.set_fill_color(*th.accent)
            self.rect(LM, y, 1.3, h, style="F")
        self.set_y(y + 3)
        self.ink()
        self.text_block(text, LM + 4.5, w - 1, self.size - 0.6, "L")
        self.set_y(y + h + 4)

    def signature(self, b: M.Signature) -> None:
        need = len(b.lead) * self.lh() + b.space + 4 * self.lh()
        self.room(need)
        for line in b.lead:
            if not line:
                self.ln(self.lh() * 0.7)
                continue
            self.text_block(line, LM, self.width, self.size, "L")
        self.ln(b.space)
        if b.name:
            name = b.name.upper()
            self.text_block(f"**( {name} )**" if b.brackets else f"**{name}**", LM, self.width,
                            self.size, "L")  # fmt: skip
        for line in (b.title, b.org, *b.extra):
            if line:
                self.text_block(line, LM, self.width, self.size, "L")
        self.ln(4)

    def sign_boxes(self, b: M.SignBoxes) -> None:
        n = max(1, len(b.boxes))
        gap = 6.0
        bw = (self.width - gap * (n - 1)) / n if n > 1 else (self.width - gap) / 2
        rows = b.rows or (["Name", "Date"] if self.lang == "en" else ["Nama", "Tarikh"])
        h = 9 + 16 + len(rows) * 6.4 + 2
        self.room(h + 4)
        y = self.get_y() + 1
        col = BLACK if self.th.formal else (170, 170, 170)
        for i, label in enumerate(b.boxes):
            x = LM + i * (bw + gap)
            self.set_draw_color(*col)
            self.set_line_width(0.3 if self.th.formal else 0.2)
            self.rect(x, y, bw, h)
            if not self.th.formal:
                self.set_fill_color(*tint(self.th.accent, 0.08))
                self.rect(x, y, bw, 7, style="F")
            else:
                self.set_fill_color(217, 217, 217)
                self.rect(x, y, bw, 7, style="DF")
            self.set_fill_color(*WHITE)
            self.set_xy(x + 2.5, y + 1)
            self.f(8.4, "B")
            self.ink()
            self.cell(bw - 5, 5, self.t(label))
            ly = y + 7 + 15
            self.set_draw_color(*(BLACK if self.th.formal else (120, 120, 120)))
            self.line(x + 4, ly, x + bw - 4, ly)
            self.f(7.6)
            self.ink(MUTED)
            self.set_xy(x + 4, ly + 0.6)
            self.cell(bw - 8, 3.4, self.t("(Tandatangan & cop)" if self.lang == "ms"
                                          else "(Signature & stamp)"), align="C")  # fmt: skip
            yy = ly + 5
            for r in rows:
                self.set_xy(x + 3, yy)
                self.f(8.2)
                self.ink()
                self.cell(18, 5, self.t(r))
                self.set_draw_color(*(150, 150, 150))
                self.line(x + 21, yy + 4.4, x + bw - 4, yy + 4.4)
                yy += 6.4
        self.set_y(y + h + 5)
        self.ink()

    def form_grid(self, b: M.FormGrid) -> None:
        th = self.th
        if b.title:
            self.room(22)
            self.set_fill_color(*(th.head_fill if th.formal else
                                  (th.accent if th.name == "corporate" else
                                   tint(th.accent, 0.14))))  # fmt: skip
            self.set_text_color(*(WHITE if th.name == "corporate" else INK))
            if th.formal:
                self.set_text_color(*BLACK)
            self.f(9.2, "B")
            self.set_x(LM)
            self.cell(self.width, 6.6, self.t("  " + b.title.upper()), fill=True,
                      new_x="LMARGIN", new_y="NEXT")  # fmt: skip
            self.ink()
        self.set_draw_color(*(BLACK if th.formal else (175, 175, 175)))
        self.set_line_width(0.25)
        lab = FontFace(emphasis="BOLD", fill_color=(236, 236, 236) if not th.formal
                       else (242, 242, 242))  # fmt: skip
        cols = 2 if b.cols == 2 else 1
        widths = (22, 28, 22, 28) if cols == 2 else (32, 68)
        if not b.rows:
            self.ln(2)
            return
        self.set_fill_color(*WHITE)
        self.f(8.8)
        with self.table(
            col_widths=widths, first_row_as_headings=False, borders_layout="ALL",
            line_height=self.lh(8.8), padding=(1.8, 2.0), markdown=True,
            text_align="LEFT", v_align="MIDDLE",
        ) as t:  # fmt: skip
            pairs = list(b.rows)
            step = cols
            for i in range(0, len(pairs), step):
                r = t.row()
                for k, v in pairs[i : i + step]:
                    r.cell(self.t(md(k)), style=lab)
                    tall = k in b.tall
                    filler = "\n\n\n" if tall else " "
                    r.cell(self.t(md(v)) if v else filler)
                if len(pairs[i : i + step]) < step:
                    r.cell(" ", style=lab)
                    r.cell(" ")
        self.ln(4)

    def checks(self, b: M.Checks) -> None:
        self.room(self.lh() * 2)
        self.f(self.size - 0.5, "B")
        self.ink()
        x = LM
        y = self.get_y()
        if b.label:
            self.set_xy(x, y)
            lw = min(60.0, self.get_string_width(b.label) + 4)
            self.cell(lw, 6, self.t(b.label))
            x += lw
        self.f(self.size - 0.5)
        for opt in b.options:
            w = self.get_string_width(opt) + 11
            if x + w > self.w - RM:
                x = LM + 4
                y += 6.5
            self.set_draw_color(*(BLACK if self.th.formal else (80, 80, 80)))
            self.set_line_width(0.3)
            self.rect(x, y + 1.3, 3.4, 3.4)
            if opt in b.chosen:
                self.line(x + 0.6, y + 1.9, x + 2.8, y + 4.1)
                self.line(x + 2.8, y + 1.9, x + 0.6, y + 4.1)
            self.set_xy(x + 5, y)
            self.cell(w - 5, 6, self.t(opt))
            x += w
        self.set_y(y + 8)

    def gantt(self, b: M.Gantt) -> None:
        if not b.rows:
            return
        th = self.th
        start = min(r[1] for r in b.rows)
        end = max(r[2] for r in b.rows)
        periods = _periods(start, end, b.unit)
        label_w = 58.0
        cw = (self.width - label_w) / len(periods)
        rh = 7.0
        hh = 7.5
        grid = BLACK if th.formal else (200, 200, 200)
        bar = (70, 70, 70) if th.formal else th.accent

        def head() -> float:
            y = self.get_y()
            self.set_fill_color(*th.head_fill)
            self.set_draw_color(*grid)
            self.set_line_width(0.25)
            self.rect(LM, y, self.width, hh, style="DF" if th.formal else "F")
            self.set_text_color(*th.head_ink)
            self.f(7.6, "B")
            self.set_xy(LM + 1.5, y)
            self.cell(label_w - 2, hh, self.t("Aktiviti" if self.lang == "ms" else "Activity"))
            for i, (p0, _) in enumerate(periods):
                self.set_xy(LM + label_w + i * cw, y)
                lab = (_MONTHS[self.lang][p0.month - 1] + f" {p0:%y}" if b.unit == "month"
                       else f"W{i + 1}")  # fmt: skip
                self.cell(cw, hh, self.t(lab), align="C")
            self.ink()
            return y + hh

        if b.title:
            self.room(20)
            self.f(8.8, "B")
            self.cell(0, 5, self.t(b.title), new_x="LMARGIN", new_y="NEXT")
        self.room(hh + rh * 2)
        y = head()
        span = (periods[-1][1] - periods[0][0]).days or 1
        x0 = LM + label_w
        total_w = cw * len(periods)
        for i, (label, s, e) in enumerate(b.rows):
            if y + rh > self.page_break_trigger:
                self.add_page()
                y = head()
            if i % 2 == 1 and not th.formal:
                self.set_fill_color(248, 248, 248)
                self.rect(LM, y, self.width, rh, style="F")
            self.set_draw_color(*grid)
            self.set_line_width(0.15)
            for k in range(len(periods) + 1):
                self.line(x0 + k * cw, y, x0 + k * cw, y + rh)
            self.line(LM, y + rh, LM + self.width, y + rh)
            if th.formal:
                self.line(LM, y, LM, y + rh)
            self.f(7.8)
            self.ink()
            self.set_xy(LM + 1.5, y)
            text = label if self.get_string_width(label) < label_w - 3 else label[:44] + "…"
            self.cell(label_w - 2, rh, self.t(text))
            a = (s - periods[0][0]).days / span
            z = ((e - periods[0][0]).days + 1) / span
            self.set_fill_color(*bar)
            bx = x0 + total_w * max(0.0, a)
            bw = max(1.5, total_w * (min(1.0, z) - max(0.0, a)))
            self.rect(bx, y + 1.9, bw, rh - 3.8, style="F", round_corners=not th.formal,
                      corner_radius=0.8)  # fmt: skip
            y += rh
        if th.formal:
            self.set_draw_color(*BLACK)
            self.line(LM + self.width, y - rh * len(b.rows), LM + self.width, y)
        self.set_fill_color(*WHITE)
        self.set_y(y + 5)

    def contents(self, b: M.Contents) -> None:
        title = b.title or _LABELS[self.lang]["contents"]
        th = self.th

        def render(pdf: "_PDF", outline: list[Any]) -> None:
            pdf.set_y(26)
            pdf.ink(th.accent if th.name == "corporate" else INK)
            pdf.f(15, "B")
            pdf.cell(0, 9, pdf.t(title), new_x="LMARGIN", new_y="NEXT")
            pdf.hline(pdf.get_y() + 1, BLACK if th.formal else th.accent, 0.6)
            pdf.ln(6)
            for sec in outline:
                if sec.level > 1:
                    continue
                indent = 8.0 * sec.level
                size = 10.2 if sec.level == 0 else 9.4
                pdf.f(size, "B" if sec.level == 0 else "")
                pdf.ink()
                name = sec.name
                page = str(sec.page_number)
                pdf.set_x(LM + indent)
                nw = pdf.get_string_width(name)
                pw = pdf.get_string_width(page)
                avail = pdf.width - indent
                pdf.cell(nw + 1.5, 6.4, name, link=pdf.add_link(page=sec.page_number))
                dots_w = avail - nw - pw - 4
                if dots_w > 3:
                    pdf.f(size)
                    pdf.ink(MUTED)
                    n = int(dots_w / max(0.5, pdf.get_string_width(". ")))
                    pdf.cell(dots_w, 6.4, ". " * n, align="R")
                pdf.ink()
                pdf.f(size, "B" if sec.level == 0 else "")
                pdf.cell(pw + 2, 6.4, page, align="R", new_x="LMARGIN", new_y="NEXT")

        if self.get_y() > self.first_body_y + 2 and self.page_no() > 1:
            self.add_page()
        self.insert_toc_placeholder(render, pages=1, allow_extra_pages=True)


def _label(n: int, style: str) -> str:
    if style == "alpha":
        return f"({'abcdefghijklmnopqrstuvwxyz'[(n - 1) % 26]})"
    if style == "roman":
        vals = ((10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i"))
        out, k = "", n
        for v, s in vals:
            while k >= v:
                out, k = out + s, k - v
        return f"({out})"
    return f"{n}."


def _auto_widths(header: list[str], rows: list[list[str]]) -> list[float]:
    cols = len(header) or len(rows[0])
    lens = []
    for c in range(cols):
        cells = [header[c] if c < len(header) else ""] + [r[c] for r in rows if c < len(r)]
        longest = max((len(x) for x in cells), default=4)
        lens.append(max(5, min(46, longest)))
    return [float(x) for x in lens]


def _periods(start: date, end: date, unit: str) -> list[tuple[date, date]]:
    out: list[tuple[date, date]] = []
    if unit == "week":
        d = start - timedelta(days=start.weekday())
        while d <= end and len(out) < 30:
            out.append((d, d + timedelta(days=7)))
            d += timedelta(days=7)
        return out
    d = date(start.year, start.month, 1)
    while d <= end and len(out) < 24:
        nxt = date(d.year + (d.month == 12), d.month % 12 + 1, 1)
        out.append((d, nxt))
        d = nxt
    return out


def render(doc: M.Doc) -> bytes:
    pdf = _PDF(doc)
    pdf.add_page()
    if doc.cover is not None:
        pdf.draw_cover(doc.cover)
    pdf.first_body_y = pdf.get_y()
    for b in doc.blocks:
        pdf.block(b)
    return bytes(pdf.output())
