"""P159: one checked report spec (report_spec) drawn three ways, always the same layout:

- `fields`: the designed "report" document kind (doctemplates/office.build_report) for the
  PDF and Word copies on the company letterhead (cover, contents, numbered sections);
- `markdown`: the AI report's body (Prima's AI reports screen, the Library's text);
- `html`: a web page of the report: company colours and logo, key figure tiles, charts
  drawn as inline SVG, A4 print layout, readable in light and dark. It holds no script and
  no outside address: every value is escaped, so the page is safe to open anywhere.
"""

import base64
import html
from datetime import date
from typing import Any

from ..doctemplates.style import DEFAULT_ACCENT, Brand

L10N = {
    "summary": ("Executive summary", "Ringkasan eksekutif"),
    "kpis": ("Key figures", "Angka utama"),
    "findings": ("Findings", "Penemuan"),
    "risks": ("Risks", "Risiko"),
    "recs": ("Recommendations and next steps", "Cadangan dan langkah seterusnya"),
    "sources": ("Sources", "Sumber"),
    "not_found": ("Not found or not confirmed", "Tidak dijumpai atau belum disahkan"),
    "action": ("Action", "Tindakan"),
    "owner": ("Owner", "Pegawai"),
    "due": ("Due", "Tarikh"),
    "decide": ("to decide", "belum ditetapkan"),
    "severity": ("Severity", "Tahap"),
    "item": ("Item", "Perkara"),
    "mitigation": ("Mitigation", "Mitigasi"),
    "period": ("Period", "Tempoh"),
    "prepared": ("Prepared", "Disediakan"),
    "for": ("Prepared for", "Disediakan untuk"),
    "by": ("Prepared by", "Disediakan oleh"),
    "high": ("High", "Tinggi"),
    "medium": ("Medium", "Sederhana"),
    "low": ("Low", "Rendah"),
    "confidential": ("Confidential", "Sulit"),
    "change": ("Change", "Perubahan"),
    "page": ("p.", "ms."),
    "made_by_ai": (
        "Prepared with the office AI. Check figures against the sources.",
        "Disediakan dengan AI pejabat. Semak angka dengan sumbernya.",
    ),
}


def say(key: str, lang: str) -> str:
    en, ms = L10N[key]
    return ms if lang == "ms" else en


def _md_cell(v: Any) -> str:
    if isinstance(v, int | float) and not isinstance(v, bool):
        v = fmt_num(v)
    return str(v).replace("|", "/").replace("\n", " ").strip() or " "


def md_table(columns: list[str], rows: list[list[Any]]) -> str:
    head = "| " + " | ".join(_md_cell(c) for c in columns) + " |"
    rule = "|" + "|".join("---" for _ in columns) + "|"
    body = ["| " + " | ".join(_md_cell(c) for c in r) + " |" for r in rows]
    return "\n".join([head, rule, *body])


def fmt_num(n: float) -> str:
    if float(n).is_integer():
        return f"{int(n):,}"
    return f"{n:,.2f}"


def chart_table(chart: dict[str, Any]) -> tuple[list[str], list[list[Any]]]:
    unit = f" ({chart['unit']})" if chart.get("unit") else ""
    cols = [""] + [f"{s['name']}{unit}" for s in chart["series"]]
    rows = [
        [label] + [fmt_num(s["values"][i]) for s in chart["series"]]
        for i, label in enumerate(chart["labels"])
    ]
    return cols, rows


def _section_md(s: dict[str, Any]) -> str:
    parts = list(s["paragraphs"])
    if s["bullets"]:
        parts.append("\n".join(f"- {b}" for b in s["bullets"]))
    for t in s["tables"]:
        if t["title"]:
            parts.append(f"**{t['title']}**")
        parts.append(md_table(t["columns"], t["rows"]))
    if s["chart"]:
        c = s["chart"]
        if c["title"]:
            parts.append(f"**{c['title']}**")
        parts.append(md_table(*chart_table(c)))
    return "\n\n".join(parts)


def _src(s: dict[str, Any], lang: str) -> str:
    return f"{s['title']} {say('page', lang)}{s['page']}" if s.get("page") else s["title"]


def _closing(spec: dict[str, Any], lang: str) -> list[dict[str, str]]:
    """The fixed closing sections, as {heading, body} markdown."""
    out: list[dict[str, str]] = []
    rows = [[f["text"], say(f["severity"], lang)] for f in spec["findings"]]
    if rows:
        out.append(
            {
                "heading": say("findings", lang),
                "body": md_table([say("item", lang), say("severity", lang)], rows),
            }
        )
    if spec["risks"]:
        has_m = any(r["mitigation"] for r in spec["risks"])
        cols = [say("item", lang), say("severity", lang)] + ([say("mitigation", lang)] * has_m)
        rows = [
            [r["text"], say(r["severity"], lang)] + ([r["mitigation"] or "-"] if has_m else [])
            for r in spec["risks"]
        ]
        out.append({"heading": say("risks", lang), "body": md_table(cols, rows)})
    if spec["recommendations"]:
        dec = say("decide", lang)
        rows = [
            [str(i), r["action"], r["owner"] or dec, r["due"] or dec]
            for i, r in enumerate(spec["recommendations"], 1)
        ]
        out.append(
            {
                "heading": say("recs", lang),
                "body": md_table(
                    ["#", say("action", lang), say("owner", lang), say("due", lang)], rows
                ),
            }
        )
    if spec["not_found"]:
        out.append(
            {
                "heading": say("not_found", lang),
                "body": "\n".join(f"- {x}" for x in spec["not_found"]),
            }
        )
    if spec["sources"]:
        out.append(
            {
                "heading": say("sources", lang),
                "body": "\n".join(f"- [{_src(s, lang)}]" for s in spec["sources"]),
            }
        )
    return out


def kpi_table(spec: dict[str, Any], lang: str) -> tuple[list[str], list[list[Any]]]:
    cols = [say("kpis", lang), "", say("change", lang)]
    return cols, [[k["label"], k["value"], k["change"] or "-"] for k in spec["kpis"]]


def fields(spec: dict[str, Any], lang: str) -> dict[str, Any]:
    """The designed "report" kind's fields (make_document's PDF and Word)."""
    summary = "\n".join(f"- {s}" for s in spec["summary"])
    if spec["kpis"]:
        summary += "\n\n" + md_table(*kpi_table(spec, lang))
    secs = [{"heading": s["heading"], "body": _section_md(s)} for s in spec["sections"]]
    out: dict[str, Any] = {
        "title": spec["title"],
        "subtitle": " · ".join(x for x in (spec["subtitle"], spec["period"]) if x),
        "summary": summary,
        "sections": secs + _closing(spec, lang),
        "confidential": spec["confidential"],
        "toc": len(secs) >= 5,
    }
    for key in ("prepared_for", "prepared_by"):
        if spec[key]:
            out[key] = spec[key]
    return out


def markdown(spec: dict[str, Any], lang: str, links: list[tuple[str, str]]) -> str:
    """The AI report's body: the sections, then the closing parts and the files' links."""
    parts: list[str] = []
    if spec["period"]:
        parts.append(f"**{say('period', lang)}:** {spec['period']}")
    parts.append(f"## {say('summary', lang)}\n\n" + "\n".join(f"- {s}" for s in spec["summary"]))
    for s in spec["sections"]:
        parts.append(f"## {s['heading']}\n\n{_section_md(s)}")
    for c in _closing(spec, lang):
        parts.append(f"## {c['heading']}\n\n{c['body']}")
    if links:
        parts.append(" · ".join(f"[{label}]({url})" for label, url in links))
    return "\n\n".join(parts)


def report_tables(spec: dict[str, Any], lang: str) -> list[dict[str, Any]]:
    """Tables for the AI reports screen (sortable, CSV): key figures, then each section's."""
    out: list[dict[str, Any]] = []
    if spec["kpis"]:
        cols, rows = kpi_table(spec, lang)
        out.append(
            {
                "title": say("kpis", lang),
                "columns": [say("item", lang), "Value", cols[2]],
                "rows": rows,
            }
        )
    for s in spec["sections"]:
        for t in s["tables"]:
            out.append(
                {"title": t["title"] or s["heading"], "columns": t["columns"], "rows": t["rows"]}
            )
        if s["chart"]:
            cols, rows = chart_table(s["chart"])
            cols[0] = s["chart"]["title"] or s["heading"]
            out.append(
                {"title": s["chart"]["title"] or s["heading"], "columns": cols, "rows": rows}
            )
    return out


# ---------------------------------------------------------------- HTML

E = html.escape
TONE_CLASS = {"good": "good", "bad": "bad", "warn": "warn", "neutral": "neutral"}


def _hex(rgb: tuple[int, int, int]) -> str:
    r, g, b = (max(0, min(255, int(c))) for c in rgb)
    return f"#{r:02x}{g:02x}{b:02x}"


def _logo(b: Brand | None) -> str:
    if b is None or not b.logo:
        return ""
    data = b.logo
    mime = (
        "image/png"
        if data[:8] == b"\x89PNG\r\n\x1a\n"
        else "image/jpeg"
        if data[:3] == b"\xff\xd8\xff"
        else ""
    )
    if not mime or len(data) > 400_000:
        return ""
    return f'<img class="logo" alt="" src="data:{mime};base64,{base64.b64encode(data).decode()}">'


PALETTE = ("var(--accent)", "#0f9d8a", "#d97706", "#7c3aed")


def _svg_bar(c: dict[str, Any]) -> str:
    n, k = len(c["labels"]), len(c["series"])
    vals = [v for s in c["series"] for v in s["values"]]
    top = max([0.0, *vals]) or 1.0
    low = min([0.0, *vals])
    span = (top - low) or 1.0
    row_h = 14 * k + 10
    label_w, plot_w, val_w = 150, 380, 90
    height = n * row_h + 8
    out = [
        f'<svg viewBox="0 0 {label_w + plot_w + val_w} {height}" role="img" '
        f'aria-label="{E(c["title"] or "chart")}" class="chart">'
    ]
    zero = label_w + (0 - low) / span * plot_w
    for i, label in enumerate(c["labels"]):
        y = 4 + i * row_h
        out.append(
            f'<text x="{label_w - 8}" y="{y + row_h / 2 + 4:.1f}" text-anchor="end" '
            f'class="ax">{E(label[:28])}</text>'
        )
        for j, s in enumerate(c["series"]):
            v = s["values"][i]
            x0 = zero if v >= 0 else zero - (-v) / span * plot_w
            w = abs(v) / span * plot_w
            by = y + 4 + j * 14
            out.append(
                f'<rect x="{x0:.1f}" y="{by}" width="{max(w, 1):.1f}" height="11" rx="2" '
                f'fill="{PALETTE[j % 4]}"/>'
            )
            out.append(
                f'<text x="{label_w + plot_w + 6}" y="{by + 10}" class="val">{E(fmt_num(v))}</text>'
            )
    out.append(f'<line x1="{zero:.1f}" x2="{zero:.1f}" y1="0" y2="{height}" class="zero"/>')
    out.append("</svg>")
    return "".join(out)


def _svg_line(c: dict[str, Any]) -> str:
    n = len(c["labels"])
    vals = [v for s in c["series"] for v in s["values"]]
    top, low = max(vals), min([0.0, *vals])
    span = (top - low) or 1.0
    w, h, left, bottom = 620, 220, 54, 28
    pw, ph = w - left - 12, h - bottom - 12

    def xy(i: int, v: float) -> tuple[float, float]:
        x = left + (pw * i / (n - 1) if n > 1 else pw / 2)
        return x, 12 + ph - (v - low) / span * ph

    out = [
        f'<svg viewBox="0 0 {w} {h}" role="img" aria-label="{E(c["title"] or "chart")}" '
        'class="chart">'
    ]
    for g in range(5):
        v = low + span * g / 4
        _, y = xy(0, v)
        out.append(f'<line x1="{left}" x2="{w - 12}" y1="{y:.1f}" y2="{y:.1f}" class="grid"/>')
        out.append(
            f'<text x="{left - 6}" y="{y + 4:.1f}" text-anchor="end" class="ax">'
            f"{E(fmt_num(round(v, 2)))}</text>"
        )
    step = max(1, n // 8)
    for i, label in enumerate(c["labels"]):
        if i % step == 0 or i == n - 1:
            x, _ = xy(i, low)
            out.append(
                f'<text x="{x:.1f}" y="{h - 8}" text-anchor="middle" class="ax">'
                f"{E(label[:12])}</text>"
            )
    for j, s in enumerate(c["series"]):
        pts = " ".join(f"{x:.1f},{y:.1f}" for x, y in (xy(i, v) for i, v in enumerate(s["values"])))
        out.append(
            f'<polyline points="{pts}" fill="none" stroke="{PALETTE[j % 4]}" '
            'stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>'
        )
        for i, v in enumerate(s["values"]):
            x, y = xy(i, v)
            out.append(
                f'<circle cx="{x:.1f}" cy="{y:.1f}" r="3" fill="{PALETTE[j % 4]}">'
                f"<title>{E(c['labels'][i])}: {E(fmt_num(v))}</title></circle>"
            )
    out.append("</svg>")
    return "".join(out)


def _chart_html(c: dict[str, Any]) -> str:
    svg = _svg_line(c) if c["type"] == "line" and len(c["labels"]) > 1 else _svg_bar(c)
    legend = ""
    if len(c["series"]) > 1:
        legend = (
            '<div class="legend">'
            + "".join(
                f'<span><i style="background:{PALETTE[j % 4]}"></i>{E(s["name"])}</span>'
                for j, s in enumerate(c["series"])
            )
            + "</div>"
        )
    unit = f'<span class="unit">{E(c["unit"])}</span>' if c["unit"] else ""
    title = f"<figcaption>{E(c['title'])} {unit}</figcaption>" if c["title"] or unit else ""
    return f'<figure class="fig">{title}{svg}{legend}</figure>'


def _num_cell(v: Any) -> bool:
    from .report_spec import number

    return isinstance(v, int | float) or number(v) is not None


def _table_html(t: dict[str, Any]) -> str:
    cols = t["columns"]
    numeric = [
        bool(cells) and all(_num_cell(x) for x in cells)
        for cells in ([r[i] for r in t["rows"] if str(r[i]).strip()] for i in range(len(cols)))
    ]
    head = "".join(
        f'<th class="{"n" if numeric[i] else ""}">{E(str(c))}</th>' for i, c in enumerate(cols)
    )
    body = "".join(
        "<tr>"
        + "".join(
            f'<td class="{"n" if numeric[i] else ""}">'
            f"{E(fmt_num(v) if isinstance(v, int | float) else str(v))}</td>"
            for i, v in enumerate(r)
        )
        + "</tr>"
        for r in t["rows"]
    )
    cap = f"<caption>{E(t['title'])}</caption>" if t.get("title") else ""
    table = f"<table>{cap}<thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>"
    return f'<div class="tbl">{table}</div>'


def _p(text: str) -> str:
    return "".join(f"<p>{E(p)}</p>" for p in str(text).split("\n\n") if p.strip())


CSS = """
:root{--accent:%(accent)s;--bg:#ffffff;--paper:#ffffff;--fg:#14181f;--muted:#5b6472;
--line:#e3e6eb;--soft:#f5f7fa;--good:#15803d;--bad:#b91c1c;--warn:#b45309;
--good-bg:#ecfdf3;--bad-bg:#fef2f2;--warn-bg:#fffbeb;color-scheme:light}
@media screen and (prefers-color-scheme:dark){:root{--bg:#0e1116;--paper:#151a21;--fg:#e8ebf0;
--muted:#9aa4b2;--line:#2a313b;--soft:#1b2129;--good:#4ade80;--bad:#f87171;--warn:#fbbf24;
--good-bg:#12261a;--bad-bg:#2a1414;--warn-bg:#2a2210;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 "Segoe UI",Roboto,
"Helvetica Neue",Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{max-width:210mm;margin:0 auto;background:var(--paper);padding:18mm 16mm}
header.top{display:flex;align-items:center;gap:14px;border-bottom:3px solid var(--accent);
padding-bottom:12px;margin-bottom:22px}
.logo{max-height:46px;max-width:140px;object-fit:contain}
.org{font-weight:600;font-size:13px;color:var(--muted);letter-spacing:.02em}
.conf{margin-left:auto;border:1px solid var(--bad);color:var(--bad);font-size:11px;
font-weight:700;padding:2px 8px;border-radius:4px;text-transform:uppercase;letter-spacing:.08em}
h1{font-size:26px;line-height:1.2;margin:0 0 4px}
.sub{color:var(--muted);margin:0 0 4px}
.meta{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12.5px;color:var(--muted);margin:10px 0 0}
.meta b{color:var(--fg);font-weight:600}
h2{font-size:17px;margin:30px 0 10px;padding-bottom:6px;border-bottom:1px solid var(--line);
break-after:avoid}
h2 .no{color:var(--accent);margin-right:8px}
.summary{background:var(--soft);border-left:4px solid var(--accent);border-radius:6px;
padding:12px 16px 12px 14px;margin-top:20px}
.summary h2{border:0;margin:0 0 6px;padding:0;font-size:14px;text-transform:uppercase;
letter-spacing:.06em;color:var(--accent)}
.summary ul{margin:0;padding-left:20px}.summary li{margin:3px 0}
.summary li:first-child{font-weight:600}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;
margin:18px 0 4px}
.kpi{border:1px solid var(--line);border-radius:8px;padding:10px 12px;break-inside:avoid;
border-top:3px solid var(--line)}
.kpi.good{border-top-color:var(--good)}.kpi.bad{border-top-color:var(--bad)}
.kpi.warn{border-top-color:var(--warn)}.kpi.neutral{border-top-color:var(--accent)}
.kpi .l{font-size:12px;color:var(--muted)}.kpi .v{font-size:22px;font-weight:700;line-height:1.25}
.kpi .c{font-size:12px;font-weight:600}.kpi.good .c{color:var(--good)}.kpi.bad .c{color:var(--bad)}
.kpi.warn .c{color:var(--warn)}.kpi .note{font-size:11.5px;color:var(--muted)}
ul{padding-left:20px}li{margin:2px 0}
.tbl{overflow-x:auto;margin:12px 0}
table{border-collapse:collapse;width:100%;font-size:13px;break-inside:auto}
caption{text-align:left;font-weight:600;padding:0 0 6px;font-size:13px}
th{background:var(--accent);color:#fff;text-align:left;font-weight:600;padding:7px 9px}
td{padding:6px 9px;border-bottom:1px solid var(--line);vertical-align:top}
tbody tr:nth-child(even) td{background:var(--soft)}
th.n,td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
tr{break-inside:avoid}
.fig{margin:14px 0;break-inside:avoid}
.fig figcaption{font-weight:600;font-size:13px;margin-bottom:6px}
.unit{color:var(--muted);font-weight:400}
.chart{width:100%;height:auto}.chart .ax{font-size:11px;fill:var(--muted)}
.chart .val{font-size:11px;fill:var(--fg)}.chart .grid{stroke:var(--line)}
.chart .zero{stroke:var(--muted);stroke-width:1}
.legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:var(--muted);margin-top:4px}
.legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px}
.sev{display:inline-block;font-size:11px;font-weight:700;padding:1px 8px;border-radius:99px}
.sev.high{background:var(--bad-bg);color:var(--bad)}.sev.medium{background:var(--warn-bg);color:var(--warn)}
.sev.low{background:var(--good-bg);color:var(--good)}
.tbd{color:var(--warn);font-style:italic}
.gaps{border:1px dashed var(--warn);border-radius:6px;padding:8px 14px;background:var(--warn-bg)}
.sources li{font-size:13px}
footer{margin-top:34px;padding-top:10px;border-top:1px solid var(--line);font-size:11.5px;
color:var(--muted);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
@media (max-width:640px){.page{padding:20px 16px}h1{font-size:22px}.kpi .v{font-size:19px}}
@page{size:A4;margin:14mm 13mm}
@media print{body{background:#fff}.page{padding:0;max-width:none}h2{break-after:avoid}
.summary,.kpis,.fig{break-inside:avoid}}
"""


def html_page(spec: dict[str, Any], lang: str, brand: Brand | None, made: date) -> str:
    accent = _hex(brand.accent if brand is not None else DEFAULT_ACCENT)
    org = E(brand.name) if brand is not None and brand.name else ""
    conf = f'<span class="conf">{say("confidential", lang)}</span>' if spec["confidential"] else ""
    meta = []
    if spec["period"]:
        meta.append(f"<span>{say('period', lang)}: <b>{E(spec['period'])}</b></span>")
    for key, label in (("prepared_for", "for"), ("prepared_by", "by")):
        if spec[key]:
            meta.append(f"<span>{say(label, lang)}: <b>{E(spec[key])}</b></span>")
    meta.append(f"<span>{say('prepared', lang)}: <b>{made.strftime('%d %b %Y')}</b></span>")
    out = [
        f'<!doctype html><html lang="{lang}"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f"<title>{E(spec['title'])}</title>"
        f"<style>{CSS.replace('%(accent)s', accent)}</style></head>"
        '<body><main class="page">',
        f'<header class="top">{_logo(brand)}<span class="org">{org}</span>{conf}</header>',
        f"<h1>{E(spec['title'])}</h1>",
        f'<p class="sub">{E(spec["subtitle"])}</p>' if spec["subtitle"] else "",
        f'<div class="meta">{"".join(meta)}</div>',
        f'<section class="summary"><h2>{say("summary", lang)}</h2><ul>'
        + "".join(f"<li>{E(s)}</li>" for s in spec["summary"])
        + "</ul></section>",
    ]
    if spec["kpis"]:
        out.append('<section class="kpis" aria-label="' + say("kpis", lang) + '">')
        for k in spec["kpis"]:
            out.append(
                f'<div class="kpi {TONE_CLASS[k["tone"]]}"><div class="l">{E(k["label"])}</div>'
                f'<div class="v">{E(k["value"])}</div>'
                + (f'<div class="c">{E(k["change"])}</div>' if k["change"] else "")
                + (f'<div class="note">{E(k["note"])}</div>' if k["note"] else "")
                + "</div>"
            )
        out.append("</section>")
    n = 0
    for s in spec["sections"]:
        n += 1
        out.append(f'<section><h2><span class="no">{n}.</span>{E(s["heading"])}</h2>')
        out.extend(_p(p) for p in s["paragraphs"])
        if s["bullets"]:
            out.append("<ul>" + "".join(f"<li>{E(b)}</li>" for b in s["bullets"]) + "</ul>")
        if s["chart"]:
            out.append(_chart_html(s["chart"]))
        out.extend(_table_html(t) for t in s["tables"])
        out.append("</section>")

    def head(key: str) -> str:
        nonlocal n
        n += 1
        return f'<h2><span class="no">{n}.</span>{say(key, lang)}</h2>'

    def sev(x: str) -> str:
        return f'<span class="sev {x}">{say(x, lang)}</span>'

    if spec["findings"]:
        out.append(
            "<section>"
            + head("findings")
            + "<ul>"
            + "".join(f"<li>{sev(f['severity'])} {E(f['text'])}</li>" for f in spec["findings"])
            + "</ul></section>"
        )
    if spec["risks"]:
        out.append(
            "<section>"
            + head("risks")
            + "<ul>"
            + "".join(
                f"<li>{sev(r['severity'])} {E(r['text'])}"
                + (
                    f" <em>({say('mitigation', lang)}: {E(r['mitigation'])})</em>"
                    if r["mitigation"]
                    else ""
                )
                + "</li>"
                for r in spec["risks"]
            )
            + "</ul></section>"
        )
    if spec["recommendations"]:
        tbd = f'<span class="tbd">{say("decide", lang)}</span>'
        rows = "".join(
            f"<tr><td class='n'>{i}</td><td>{E(r['action'])}</td>"
            f"<td>{E(r['owner']) if r['owner'] else tbd}</td>"
            f"<td>{E(r['due']) if r['due'] else tbd}</td></tr>"
            for i, r in enumerate(spec["recommendations"], 1)
        )
        out.append(
            "<section>" + head("recs") + '<div class="tbl"><table><thead><tr><th class="n">#</th>'
            f"<th>{say('action', lang)}</th><th>{say('owner', lang)}</th>"
            f"<th>{say('due', lang)}</th></tr></thead><tbody>{rows}</tbody></table></div></section>"
        )
    if spec["not_found"]:
        out.append(
            "<section>"
            + head("not_found")
            + '<ul class="gaps">'
            + "".join(f"<li>{E(x)}</li>" for x in spec["not_found"])
            + "</ul></section>"
        )
    if spec["sources"]:
        out.append(
            "<section>"
            + head("sources")
            + '<ol class="sources">'
            + "".join(f"<li>{E(_src(s, lang))}</li>" for s in spec["sources"])
            + "</ol></section>"
        )
    out.append(f"<footer><span>{org}</span><span>{say('made_by_ai', lang)}</span></footer>")
    out.append("</main></body></html>")
    return "".join(x for x in out if x)
