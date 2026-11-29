"""The style system: three themes, the company's letterhead (Brand), and the type scale.

Themes (picked per kind; tender kinds are always "formal"):
- corporate: client paperwork (quotation, invoice, PO, DO, report, company profile). The
  company colour as a thin band at the top, the document's name large on the right, item
  tables with a coloured header row and light zebra rows, totals with a coloured total line.
- classic: letters, memos, HR letters, minutes, forms. Black text, a double rule under the
  letterhead in the company colour, tables with a lightly tinted header.
- formal: tender and government submissions (the owner's rule): black on white only, Arial,
  ruled tables with black grid lines and grey (#D9D9D9) header cells, a plain bordered
  cover, a running header with the reference, nothing in colour. Follows the office's own
  tender build kit (tender-fulfillment lamp_build: Arial 9.6-12.5 pt, grey headers, no text
  under 7 pt) and Malaysian surat rasmi practice (Arial 11-12, justified, PERKARA in bold
  capitals, numbered paragraphs from the second).

Brand is built from the company kit (Document Studio) only: nothing about a company is ever
written in code. A kind marked anonymous (a technical envelope that forbids identifying the
bidder) gets no Brand at all.
"""

import re
from dataclasses import dataclass, field, replace
from typing import Any

RGB = tuple[int, int, int]

INK: RGB = (26, 26, 26)
MUTED: RGB = (96, 96, 96)
HAIR: RGB = (205, 205, 205)
BLACK: RGB = (0, 0, 0)
WHITE: RGB = (255, 255, 255)
FORMAL_FILL: RGB = (217, 217, 217)  # #D9D9D9, the tender kit's header grey
DEFAULT_ACCENT: RGB = (31, 78, 121)  # a quiet navy when the company has no colour


def hex_rgb(value: str, default: RGB = DEFAULT_ACCENT) -> RGB:
    m = re.fullmatch(r"#?([0-9a-fA-F]{6})", (value or "").strip())
    if not m:
        return default
    h = m.group(1)
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def hexstr(rgb: RGB) -> str:
    return "".join(f"{v:02X}" for v in rgb)


def tint(rgb: RGB, amount: float) -> RGB:
    """Mix with white: amount 0.1 = a 10 % wash of the colour."""
    r, g, b = (int(round(255 - (255 - v) * amount)) for v in rgb)
    return r, g, b


def shade(rgb: RGB, amount: float) -> RGB:
    r, g, b = (int(round(v * (1 - amount))) for v in rgb)
    return r, g, b


def luminance(rgb: RGB) -> float:
    def ch(v: int) -> float:
        c = v / 255
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (ch(v) for v in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def readable_accent(rgb: RGB) -> RGB:
    """A brand colour dark enough for text and white-on-colour headers (WCAG 4.5:1)."""
    out = rgb
    for _ in range(12):
        if (1.05) / (luminance(out) + 0.05) >= 4.5:
            return out
        out = shade(out, 0.12)
    return out


@dataclass(frozen=True)
class Theme:
    name: str
    accent: RGB  # rules, titles, the band (formal: black)
    head_fill: RGB  # table header cells
    head_ink: RGB
    zebra: RGB | None  # every other table row
    grid: bool  # full black grid (formal) or horizontal hairlines
    band: bool  # the coloured band at the top of the first page
    title_display: bool  # the document's name in the display face (Poppins)
    body_size: float = 10.5
    letter_size: float = 11.0  # letters and memos (surat rasmi: Arial 11-12)
    small: float = 8.5
    justify: bool = True
    formal: bool = False

    @property
    def rule(self) -> RGB:
        return self.accent


def theme_for(name: str, accent: RGB | None = None) -> Theme:
    acc = readable_accent(accent or DEFAULT_ACCENT)
    if name == "formal":
        return Theme(
            "formal",
            BLACK,
            FORMAL_FILL,
            BLACK,
            None,
            grid=True,
            band=False,
            title_display=False,
            body_size=10.0,
            letter_size=11.0,
            formal=True,
        )
    if name == "classic":
        return Theme(
            "classic",
            acc,
            tint(acc, 0.12),
            INK,
            (247, 247, 247),
            grid=False,
            band=False,
            title_display=False,
        )
    return Theme(
        "corporate",
        acc,
        acc,
        WHITE,
        tint(acc, 0.05),
        grid=False,
        band=True,
        title_display=True,
        body_size=10.0,
    )


THEMES = ("corporate", "classic", "formal")


@dataclass
class Brand:
    """The letterhead: the company kit's facts (and its logo), nothing else."""

    name: str = ""
    reg_no: str = ""
    tax_no: str = ""
    address: list[str] = field(default_factory=list)
    phone: str = ""
    email: str = ""
    website: str = ""
    logo: bytes | None = None
    accent: RGB = DEFAULT_ACCENT
    signatory_name: str = ""
    signatory_title: str = ""
    bank_name: str = ""
    bank_account: str = ""
    bank_holder: str = ""
    currency: str = "RM"
    tax_label: str = ""
    tax_rate: float = 0.0
    payment_terms: str = ""
    footer_note: str = ""
    extra: dict[str, str] = field(default_factory=dict)  # custom kit rows (e.g. MOF no.)

    @classmethod
    def from_kit(cls, kit: dict[str, Any], logo: bytes | None = None) -> "Brand":
        def s(k: str) -> str:
            return str(kit.get(k) or "").strip()

        try:
            rate = float(str(kit.get("tax_rate") or 0).strip().rstrip("%") or 0)
        except ValueError:
            rate = 0.0
        extra = {}
        for c in kit.get("custom") or []:
            if isinstance(c, dict) and c.get("label") and c.get("value"):
                extra[str(c["label"])[:60]] = str(c["value"])[:200]
        return cls(
            name=s("legal_name") or s("trading_name"),
            reg_no=s("reg_no"),
            tax_no=s("tax_no"),
            address=[
                x.strip().rstrip(",")
                for x in s("address").replace(",\n", "\n").splitlines()
                if x.strip()
            ],
            phone=s("phone"),
            email=s("email"),
            website=s("website"),
            logo=logo,
            accent=hex_rgb(s("accent")),
            signatory_name=s("signatory_name"),
            signatory_title=s("signatory_title"),
            bank_name=s("bank_name"),
            bank_account=s("bank_account"),
            bank_holder=s("bank_holder") or s("legal_name"),
            currency=s("currency") or "RM",
            tax_label=s("tax_label"),
            tax_rate=rate,
            payment_terms=s("payment_terms"),
            footer_note=s("footer_note"),
            extra=extra,
        )

    def contact_line(self) -> str:
        return "  |  ".join(x for x in (self.phone, self.email, self.website) if x)

    def address_line(self) -> str:
        return ", ".join(self.address)

    def reg_line(self, lang: str) -> str:
        bits = []
        if self.reg_no:
            bits.append(("No. Syarikat " if lang == "ms" else "Reg. No. ") + self.reg_no)
        if self.tax_no:
            bits.append(("No. SST " if lang == "ms" else "SST No. ") + self.tax_no)
        return "  |  ".join(bits)

    def footer(self) -> str:
        foot = "  ·  ".join(x for x in (self.name, self.reg_no) if x)
        if self.footer_note:
            foot = f"{foot}  ·  {self.footer_note}" if foot else self.footer_note
        return foot[:150]

    def plain(self) -> "Brand":
        """The same company without its logo (formal letters keep the name, not the art)."""
        return replace(self, logo=None)
