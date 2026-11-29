"""The document model both renderers share (PDF with fpdf2, Word with python-docx).

A template builds a Doc: page furniture (letterhead, cover, running header, page numbers)
plus a list of blocks. Inline text in any block may use **bold** and *italic*; [[What is
needed]] marks a fact nobody gave (the checks list it, people fill it in).
"""

from dataclasses import dataclass, field
from datetime import date

from .style import Brand, Theme


@dataclass
class Heading:
    text: str
    level: int = 1  # 1 section, 2 sub-section, 3 minor
    number: str = ""  # "1.", "2.3" (kept apart so the text aligns)
    upper: bool = False


@dataclass
class Para:
    text: str  # line breaks are kept
    label: str = ""  # a hanging number: "2.", "(a)"
    indent: float = 0.0  # mm from the left margin (before the label)
    align: str = "justify"  # justify | left | center | right
    bold: bool = False
    size: float = 0.0  # 0 = the theme's body size
    space: float = 2.6  # mm after
    muted: bool = False
    keep: bool = False  # stay on the page of what follows (Word: keep with next)


@dataclass
class Bullets:
    items: list[str]
    ordered: bool = False
    start: int = 1
    style: str = ""  # "alpha" -> (a) (b), "roman" -> (i) (ii)
    indent: float = 0.0


@dataclass
class Lines:
    """A block of short lines kept together: a recipient's address, a sender block."""

    lines: list[str]
    bold_first: bool = False
    align: str = "left"
    space: float = 4.0


@dataclass
class Fields:
    """Label : value rows, borderless (a letter's reference block, a memo header)."""

    rows: list[tuple[str, str]]
    align: str = "left"  # "right": the block sits on the right half (references, date)
    label_mm: float = 26.0
    bold_values: bool = False
    space: float = 4.0
    ruled: bool = False  # a hairline under the block (memo)


@dataclass
class Parties:
    """Two columns: who it is for (left) and the document's details (right)."""

    title: str
    lines: list[str]
    meta: list[tuple[str, str]]
    title2: str = ""  # a second party under the first (e.g. "Deliver to")
    lines2: list[str] = field(default_factory=list)


@dataclass
class Subject:
    text: str
    prefix: str = ""  # "RE: "


@dataclass
class Table:
    header: list[str]
    rows: list[list[str]]
    widths: list[float] = field(default_factory=list)  # relative
    align: list[str] = field(default_factory=list)  # L | R | C per column
    totals: list[tuple[str, str, bool]] = field(default_factory=list)  # label, value, strong
    size: float = 0.0
    caption: str = ""
    label_col: bool = False  # the first column is a label column (shaded like a header)
    plain_header: bool = False  # no header row style (key/value sheets)


@dataclass
class Note:
    text: str
    title: str = ""


@dataclass
class Signature:
    lead: list[str] = field(default_factory=list)  # "Sekian, terima kasih.", slogan, "Yang benar,"
    name: str = ""
    title: str = ""
    org: str = ""
    brackets: bool = False  # ( NAME ) the Malay official way
    extra: list[str] = field(default_factory=list)  # lines after (date, stamp)
    space: float = 16.0  # room to sign, mm


@dataclass
class SignBoxes:
    """Side-by-side signature boxes: Prepared by / Approved by / Received by."""

    boxes: list[str]
    rows: list[str] = field(default_factory=list)  # lines in each box (Name, Date, Stamp)


@dataclass
class FormGrid:
    """A form section: label cells and answer cells (blank answers are lines to write on)."""

    rows: list[tuple[str, str]]
    title: str = ""
    cols: int = 1  # 2: two label/answer pairs per row
    tall: list[str] = field(default_factory=list)  # labels whose answer needs room


@dataclass
class Checks:
    label: str
    options: list[str]
    chosen: list[str] = field(default_factory=list)


@dataclass
class Gantt:
    rows: list[tuple[str, date, date]]
    unit: str = "month"  # month | week
    title: str = ""


@dataclass
class Spacer:
    mm: float = 4.0
    keep: float = 0.0  # start a new page unless this many mm still fit (keeps a block whole)


@dataclass
class Rule:
    strong: bool = False


@dataclass
class PageBreak:
    pass


@dataclass
class Contents:
    title: str = ""  # default: Contents / Kandungan


Block = (
    Heading
    | Para
    | Bullets
    | Lines
    | Fields
    | Parties
    | Subject
    | Table
    | Note
    | Signature
    | SignBoxes
    | FormGrid
    | Checks
    | Gantt
    | Spacer
    | Rule
    | PageBreak
    | Contents
)


@dataclass
class Cover:
    title: str
    subtitle: str = ""
    kicker: str = ""  # small capitals above the title
    rows: list[tuple[str, str]] = field(default_factory=list)
    note: str = ""  # at the bottom (confidentiality, "Penyebut Harga")


@dataclass
class Doc:
    title: str  # the document's name (metadata, running header)
    theme: Theme
    lang: str = "en"
    brand: Brand | None = None  # None: anonymous (no letterhead, no company in metadata)
    big_title: str = ""  # the corporate layout's word on the right ("QUOTATION")
    big_number: str = ""
    cover: Cover | None = None
    running: str = ""  # page 2+ header text
    ref: str = ""  # page 2+ header, right
    blocks: list[Block] = field(default_factory=list)
    letter: bool = False  # letter type scale (11 pt)
    numbered: bool = True  # page numbers (off inside a compiled pack)
    landscape: bool = False

    def add(self, *blocks: Block | None) -> "Doc":
        self.blocks.extend(b for b in blocks if b is not None)
        return self
