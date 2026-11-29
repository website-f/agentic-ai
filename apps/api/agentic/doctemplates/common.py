"""Shared helpers for the templates: reading the model's fields, dates, money, parties,
the markdown subset inside sections, and the plain-text copy kept for search and checks."""

import re
from dataclasses import dataclass, field
from datetime import date
from typing import Any

from ..documents import blocks as mdb
from ..documents.fill import amount_in_words, clean_items, fmt_date, money, number
from . import model as M
from .style import Brand, Theme


class FieldError(ValueError):
    def __init__(self, problems: list[str]) -> None:
        super().__init__("; ".join(problems))
        self.problems = problems


@dataclass
class Ctx:
    """What a template builds from: the model's fields and the company's own facts."""

    kind: str
    f: dict[str, Any]
    lang: str
    theme: Theme
    brand: Brand | None
    today: date
    number: str = ""  # the office's next number for this kind (QT-2026-0007)
    notes: list[str] = field(default_factory=list)  # told back to the agent

    def L(self, en: str, ms: str) -> str:  # noqa: N802 - reads like a label table
        return ms if self.lang == "ms" else en

    def s(self, key: str, default: str = "") -> str:
        v = self.f.get(key)
        if v is None or isinstance(v, dict | list):
            return default
        return str(v).strip() or default

    def items(self, key: str) -> list[str]:
        """A list of short strings: a JSON list, or text with one item per line."""
        v = self.f.get(key)
        if isinstance(v, list):
            out = []
            for x in v:
                if isinstance(x, dict):
                    x = " — ".join(str(y) for y in x.values() if y not in (None, ""))
                if str(x).strip():
                    out.append(str(x).strip())
            return out
        if isinstance(v, str):
            return [re.sub(r"^\s*(?:[-*•]|\d{1,2}[.)])\s+", "", x).strip()
                    for x in v.splitlines() if x.strip()]  # fmt: skip
        return []

    def rows(self, key: str) -> list[dict[str, Any]]:
        v = self.f.get(key)
        return [x for x in v if isinstance(x, dict)] if isinstance(v, list) else []

    def date(self, key: str, default_today: bool = False) -> str:
        v = self.f.get(key)
        if v in (None, ""):
            return fmt_date(self.today, self.lang) if default_today else ""
        return fmt_date(v, self.lang)

    @property
    def currency(self) -> str:
        return (self.brand.currency if self.brand else "") or "RM"

    def company(self) -> str:
        return (
            self.brand.name
            if self.brand and self.brand.name
            else self.L("[[Company name]]", "[[Nama syarikat]]")
        )

    def signatory(self, key: str = "signatory") -> tuple[str, str]:
        v = self.f.get(key)
        name = title = ""
        if isinstance(v, dict):
            name, title = str(v.get("name") or ""), str(v.get("title") or v.get("position") or "")
        elif isinstance(v, str) and v.strip():
            parts = [p.strip() for p in re.split(r"[\n,]", v, maxsplit=1)]
            name, title = parts[0], parts[1] if len(parts) > 1 else ""
        if not name and self.brand:
            name, title = self.brand.signatory_name, title or self.brand.signatory_title
        if not name:
            name = self.L("[[Signatory name]]", "[[Nama penandatangan]]")
        return name, title


def party(v: Any) -> list[str]:
    """A recipient / client / supplier: an object (name, title, org, address, ...) or
    text, one line each. The name comes first."""
    if isinstance(v, dict):
        lines = []
        for k in ("name", "title", "position", "org", "company", "department"):
            if v.get(k):
                lines.append(str(v[k]).strip())
        addr = v.get("address")
        if isinstance(addr, list):
            lines += [str(x).strip() for x in addr if str(x).strip()]
        elif addr:
            lines += [x.strip() for x in str(addr).splitlines() if x.strip()]
        for k, lab in (("phone", "Tel: "), ("email", "")):
            if v.get(k):
                lines.append(f"{lab}{v[k]}")
        return lines
    if isinstance(v, list):
        return [str(x).strip() for x in v if str(x).strip()]
    return [x.strip() for x in str(v or "").splitlines() if x.strip()]


def attention(v: Any) -> str:
    if isinstance(v, dict):
        return str(v.get("attention") or v.get("attn") or v.get("up") or "").strip()
    return ""


@dataclass
class Money:
    items: list[dict[str, Any]]
    subtotal: float
    discount: float
    tax: float
    total: float
    tax_label: str
    rate: float


def compute(c: Ctx, key: str = "items") -> Money:
    items = clean_items(c.f.get(key))
    sub = round(sum(i["amount"] for i in items), 2)
    disc = number(c.f.get("discount")) or 0.0
    rate = number(c.f.get("tax_rate"))
    if rate is None:
        rate = c.brand.tax_rate if c.brand else 0.0
    label = c.s("tax_label") or (c.brand.tax_label if c.brand and c.brand.tax_label else "SST")
    base = max(0.0, sub - disc)
    tax = round(base * rate / 100, 2) if rate else 0.0
    return Money(items, sub, disc, tax, round(base + tax, 2), label, rate or 0.0)


def qty(q: float) -> str:
    return str(int(q)) if float(q).is_integer() else f"{q:g}"


def items_table(c: Ctx, m: Money, priced: bool = True) -> M.Table:
    cur = c.currency
    if priced:
        head = [c.L("No.", "Bil."), c.L("Description", "Perihal"), c.L("Qty", "Kuantiti"),
                c.L("Unit", "Unit"), c.L(f"Unit Price ({cur})", f"Harga Seunit ({cur})"),
                c.L(f"Amount ({cur})", f"Jumlah ({cur})")]  # fmt: skip
        rows = [
            [str(i), it["description"], qty(it["qty"]), it["unit"] or "-", money(it["unit_price"]),
             money(it["amount"])]
            for i, it in enumerate(m.items, 1)
        ]  # fmt: skip
        totals = [(c.L("Subtotal", "Jumlah kecil"), money(m.subtotal), False)]
        if m.discount:
            totals.append((c.L("Discount", "Diskaun"), f"-{money(m.discount)}", False))
        if m.tax:
            totals.append((f"{m.tax_label} {m.rate:g}%", money(m.tax), False))
        totals.append((c.L(f"TOTAL ({cur})", f"JUMLAH BESAR ({cur})"), money(m.total), True))
        return M.Table(head, rows, [6, 42, 11, 8, 16, 17], ["C", "L", "C", "C", "R", "R"],
                       totals)  # fmt: skip
    head = [c.L("No.", "Bil."), c.L("Description", "Perihal"), c.L("Qty", "Kuantiti"),
            c.L("Unit", "Unit"), c.L("Remarks", "Catatan")]  # fmt: skip
    raw = c.f.get("items") if isinstance(c.f.get("items"), list) else []
    rows = []
    for i, it in enumerate(m.items, 1):
        src = raw[i - 1] if i - 1 < len(raw) and isinstance(raw[i - 1], dict) else {}
        rows.append([str(i), it["description"], qty(it["qty"]), it["unit"] or "-",
                     str(src.get("remarks") or src.get("note") or "")])  # fmt: skip
    return M.Table(head, rows, [6, 56, 9, 9, 20], ["C", "L", "C", "C", "L"])


def words(c: Ctx, amount: float) -> str:
    return amount_in_words(amount, c.currency, c.lang)


def md_blocks(text: str, number: str = "", justify: bool = True) -> list[M.Block]:
    """The markdown subset (documents/blocks.py) inside a section -> model blocks. With
    `number` ("3"), sub-headings are numbered 3.1, 3.2."""
    out: list[M.Block] = []
    sub = 0
    for b in mdb.parse(str(text or "")):
        if b.kind == "heading":
            if number and b.level <= 2:
                sub += 1
                out.append(M.Heading(b.lines[0], 2, f"{number}.{sub}"))
            else:
                out.append(M.Heading(b.lines[0], 3 if b.level >= 2 else 2))
        elif b.kind == "para":
            out.append(M.Para("\n".join(b.lines), align="justify" if justify else "left"))
        elif b.kind in ("bullets", "numbers"):
            out.append(M.Bullets(list(b.lines), b.kind == "numbers", b.start))
        elif b.kind == "table" and b.header:
            al = []
            for ci in range(len(b.header)):
                cells = [r[ci] for r in b.rows if ci < len(r) and r[ci].strip()]
                num = cells and sum(mdb.is_numeric(x) for x in cells) >= max(1, len(cells) * 0.6)
                short = cells and all(len(mdb.plain(x).strip()) <= 3 for x in cells)
                al.append(("C" if short else "R") if num else "L")
            out.append(M.Table(list(b.header), [list(r) for r in b.rows], align=al))
        elif b.kind == "note":
            out.append(M.Note("\n".join(b.lines)))
        elif b.kind == "rule":
            out.append(M.Rule())
        elif b.kind == "pagebreak":
            out.append(M.PageBreak())
    return out


def sections(c: Ctx, key: str = "sections", start: int = 1, numbered: bool = True,
             upper: bool = False) -> list[M.Block]:  # fmt: skip
    """[{heading, body}] -> numbered sections (1. Heading, 1.1 sub-heading...)."""
    out: list[M.Block] = []
    n = start - 1
    for s in c.rows(key):
        head = str(s.get("heading") or s.get("title") or "").strip()
        body = s.get("body") or s.get("text") or ""
        if isinstance(body, list):
            body = "\n".join(f"- {x}" for x in body)
        if not head and not str(body).strip():
            continue
        n += 1
        num = str(n) if numbered else ""
        out.append(M.Heading(head or "—", 1, f"{num}." if num else "", upper))
        out.extend(md_blocks(str(body), num))
        if isinstance(s.get("table"), dict):
            t = s["table"]
            hdr = [str(x) for x in t.get("header") or t.get("columns") or []]
            rows = [[str(x) for x in r] for r in t.get("rows") or [] if isinstance(r, list)]
            if hdr:
                out.append(M.Table(hdr, rows))
    return out


# ---------------------------------------------------------------- plain copy


def to_markdown(doc: M.Doc) -> str:
    """The document as the office's markdown subset: what people preview, search and what
    the checks read ([[gaps]], totals). The PDF and Word files are drawn from the model."""
    out: list[str] = []
    b = doc.brand
    if doc.cover:
        out.append(f"# {doc.cover.title}")
        if doc.cover.subtitle:
            out.append(doc.cover.subtitle)
        out += [f"**{k}:** {v}" for k, v in doc.cover.rows]
    elif doc.big_title:
        out.append(f"# {doc.big_title}" + (f" {doc.big_number}" if doc.big_number else ""))
    for x in doc.blocks:
        if isinstance(x, M.Heading):
            t = x.text.upper() if x.upper else x.text
            out.append("#" * min(3, x.level + 1) + f" {(x.number + ' ') if x.number else ''}{t}")
        elif isinstance(x, M.Para):
            out.append(f"{x.label} {x.text}".strip())
        elif isinstance(x, M.Bullets):
            out.append("\n".join(f"- {i}" for i in x.items))
        elif isinstance(x, M.Lines):
            out.append("\n".join(x.lines))
        elif isinstance(x, M.Fields):
            out.append("\n".join(f"{k}: {v}" for k, v in x.rows))
        elif isinstance(x, M.Parties):
            out.append(f"**{x.title}:**\n" + "\n".join(x.lines))
            if x.title2:
                out.append(f"**{x.title2}:**\n" + "\n".join(x.lines2))
            out.append("\n".join(f"{k}: {v}" for k, v in x.meta))
        elif isinstance(x, M.Subject):
            out.append(f"**{x.prefix}{x.text.upper()}**")
        elif isinstance(x, M.Table):
            if x.caption:
                out.append(f"**{x.caption}**")
            cols = len(x.header) or (len(x.rows[0]) if x.rows else 0)
            if cols:
                head = x.header or [""] * cols
                lines = ["| " + " | ".join(_cell(h) for h in head) + " |", "|" + "---|" * cols]
                lines += ["| " + " | ".join(_cell(v) for v in (r + [""] * cols)[:cols]) + " |"
                          for r in x.rows]  # fmt: skip
                lines += ["| " + " | ".join([""] * (cols - 2) + [f"**{k}**", f"**{v}**"]) + " |"
                          for k, v, _ in x.totals] if cols >= 2 else []  # fmt: skip
                out.append("\n".join(lines))
        elif isinstance(x, M.Note):
            out.append("> " + (f"**{x.title}** " if x.title else "") + x.text.replace("\n", " "))
        elif isinstance(x, M.Signature):
            name = x.name.upper()
            out.append("\n".join([*x.lead, "", f"( {name} )" if x.brackets else f"**{name}**",
                                  *[y for y in (x.title, x.org, *x.extra) if y]]))  # fmt: skip
        elif isinstance(x, M.SignBoxes):
            out.append(" | ".join(x.boxes) + "\n\n_____")
        elif isinstance(x, M.FormGrid):
            if x.title:
                out.append(f"## {x.title}")
            out.append("\n".join(f"{k}: {v or '________'}" for k, v in x.rows))
        elif isinstance(x, M.Checks):
            out.append(f"{x.label} " + "  ".join(
                ("[x] " if o in x.chosen else "[ ] ") + o for o in x.options))  # fmt: skip
        elif isinstance(x, M.Gantt):
            out.append("\n".join(f"- {r[0]}: {r[1].isoformat()} to {r[2].isoformat()}"
                                 for r in x.rows))  # fmt: skip
        elif isinstance(x, M.Rule):
            out.append("---")
        elif isinstance(x, M.PageBreak):
            out.append("\\pagebreak")
    if b and b.name and not doc.cover:
        out.insert(0, f"{b.name}" + (f" ({b.reg_no})" if b.reg_no else ""))
    return "\n\n".join(s for s in out if s.strip()) + "\n"


def _cell(v: str) -> str:
    return str(v).replace("|", "/").replace("\n", " ")
