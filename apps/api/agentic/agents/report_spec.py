"""P159: the strict shape of a report the agents fill (make_report), and its repair.

The model only fills facts into a fixed JSON shape; the server lays it out (report_render).
Small models (the own Grey AI server's Qwen / Gemma) often get the shape almost right: a
list sent as a string, a number written "1,250", a section with "body" instead of
"paragraphs", a dict where a list was asked for. `normalize` mends everything that has one
obvious meaning (each mend is listed), and names only what it cannot mend, field by field,
so one short retry can fix exactly those fields (the pattern from the structured-output
literature: tolerant parse, schema-guided conversion, then a retry fed the precise errors).

`lint` is the quality check a good analyst runs before handing a report over (bottom line
first, sources, owners and dates on actions): warnings, never a reason to refuse.
"""

import json
import re
from dataclasses import dataclass, field
from typing import Any

MAX_SUMMARY = 8
MAX_KPIS = 8
MAX_SECTIONS = 14
MAX_PARAS = 12
MAX_BULLETS = 20
MAX_TABLES = 3  # per section
MAX_COLS = 10
MAX_ROWS = 200
MAX_POINTS = 24
MAX_SERIES = 4
MAX_TEXT = 2400
MAX_CELL = 300

TONES = {
    "good": "good",
    "positive": "good",
    "up": "good",
    "green": "good",
    "better": "good",
    "bad": "bad",
    "negative": "bad",
    "down": "bad",
    "red": "bad",
    "worse": "bad",
    "warn": "warn",
    "warning": "warn",
    "amber": "warn",
    "yellow": "warn",
    "watch": "warn",
    "neutral": "neutral",
    "": "neutral",
    "flat": "neutral",
}
SEVERITY = {
    "high": "high",
    "critical": "high",
    "tinggi": "high",
    "medium": "medium",
    "moderate": "medium",
    "sederhana": "medium",
    "low": "low",
    "rendah": "low",
    "": "medium",
}
CHARTS = {"bar": "bar", "column": "bar", "hbar": "bar", "line": "line", "trend": "line"}

# Rough schema, shown to the model in the tool's description and in a retry.
SHAPE = (
    '{"title": str, "subtitle": str?, "period": "Nov 2026"?, "language": "en"|"ms", '
    '"summary": [str, ...] (2-6 bullets, the conclusion first), '
    '"kpis": [{"label", "value", "change"?, "tone": good|bad|warn|neutral}]?, '
    '"sections": [{"heading": str, "paragraphs": [str]?, "bullets": [str]?, '
    '"table": {"title"?, "columns": [str], "rows": [[...]]}?, '
    '"chart": {"type": bar|line, "title", "unit"?, "labels": [str], '
    '"series": [{"name", "values": [number]}]}?}], '
    '"findings": [{"text", "severity": high|medium|low}]?, "risks": [same]?, '
    '"recommendations": [{"action", "owner", "due"}]?, '
    '"sources": [{"title", "page"?, "file_id"?}]?, "not_found": [str]?, '
    '"prepared_for"?, "prepared_by"?, "confidential": bool?, "labels": [str]?}'
)


@dataclass
class Checked:
    spec: dict[str, Any]
    errors: list[str] = field(default_factory=list)  # must be fixed before it is drawn
    fixed: list[str] = field(default_factory=list)  # what was mended on the way


# ---------------------------------------------------------------- tolerant JSON

_FENCE = re.compile(r"^\s*```(?:json)?\s*|\s*```\s*$", re.I)
_TRAILING = re.compile(r",\s*([}\]])")


def loads(text: str) -> Any:
    """JSON as small models write it: in a ```json fence, with prose around it, trailing
    commas, or cut off after the last complete value. Raises ValueError."""
    s = _FENCE.sub("", str(text or "").strip())
    starts = [i for i in (s.find("{"), s.find("[")) if i >= 0]
    if not starts:
        raise ValueError("no JSON object found")
    s = s[min(starts) :]
    for candidate in (s, _TRAILING.sub(r"\1", s)):
        try:
            return json.loads(candidate, strict=False)  # raw newlines in strings
        except ValueError:
            pass
    # Close what was left open (a reply cut off at its token limit).
    s = _TRAILING.sub(r"\1", s)
    stack: list[str] = []
    in_str = esc = False
    last_ok = 0
    for i, ch in enumerate(s):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in "{[":
            stack.append("}" if ch == "{" else "]")
        elif ch in "}]":
            if stack:
                stack.pop()
            last_ok = i + 1
            if not stack:
                break
        elif ch == ",":
            last_ok = i
    cut = s[: last_ok or len(s)].rstrip().rstrip(",")
    opened: list[str] = []
    in_str = esc = False
    for ch in cut:
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch in "{[":
            opened.append("}" if ch == "{" else "]")
        elif ch in "}]" and opened:
            opened.pop()
    try:
        return json.loads(cut + "".join(reversed(opened)), strict=False)
    except ValueError as e:
        raise ValueError(f"not valid JSON ({e.msg})") from e


def _maybe_json(v: Any) -> Any:
    """A list or object the model sent as a string."""
    if isinstance(v, str) and v.strip()[:1] in ("[", "{"):
        try:
            return loads(v)
        except ValueError:
            return v
    return v


# ---------------------------------------------------------------- small helpers


def _text(v: Any, limit: int = MAX_TEXT) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    if isinstance(v, dict):
        v = v.get("text") or v.get("value") or v.get("content") or ""
    return re.sub(r"[ \t]+", " ", str(v)).strip()[:limit]


def _strings(v: Any, limit: int, fixed: list[str], where: str) -> list[str]:
    """A list of short texts from a list, one string with lines or bullets, or a dict."""
    v = _maybe_json(v)
    if v is None or v == "":
        return []
    if isinstance(v, str):
        parts = [p for p in re.split(r"\n+|(?:^|\s)[•▪●]\s*", v) if p.strip()]
        parts = [re.sub(r"^\s*(?:[-*•]|\d+[.)])\s+", "", p).strip() for p in parts]
        if len(parts) > 1:
            fixed.append(f"{where}: split the text into {len(parts)} points")
        return [p[:MAX_TEXT] for p in parts if p][:limit]
    if isinstance(v, dict):
        fixed.append(f"{where}: read the object's values as points")
        v = [f"{k}: {x}" if not isinstance(x, dict | list) else str(k) for k, x in v.items()]
    if not isinstance(v, list):
        return [_text(v)]
    return [t for t in (_text(x) for x in v) if t][:limit]


_NUM = re.compile(r"^\s*\(?-?\s*(?:RM|USD|\$|MYR)?\s*-?[\d,]*\.?\d+\s*%?\)?\s*$", re.I)


def number(v: Any) -> float | None:
    """1250, "1,250.50", "RM 3,000", "12%", "(400)" -> a number; else None."""
    if isinstance(v, bool):
        return None
    if isinstance(v, int | float):
        return float(v)
    s = str(v or "").strip()
    if not s or not _NUM.match(s):
        return None
    neg = s.startswith("(") and s.endswith(")") or "-" in s
    digits = re.sub(r"[^\d.]", "", s)
    try:
        n = float(digits)
    except ValueError:
        return None
    return -n if neg else n


def _cell(v: Any) -> str | int | float:
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, int | float):
        return int(v) if isinstance(v, float) and v.is_integer() else v
    return _text(v, MAX_CELL)


def _table(raw: Any, where: str, errors: list[str], fixed: list[str]) -> dict[str, Any] | None:
    raw = _maybe_json(raw)
    if raw is None or raw == "" or raw == {}:
        return None
    if isinstance(raw, list):  # rows only: of objects, or the first row is the header
        raw = {"rows": raw}
    if not isinstance(raw, dict):
        errors.append(f"{where} must be an object with columns and rows")
        return None
    cols = _maybe_json(raw.get("columns") or raw.get("header") or raw.get("headers") or [])
    rows = _maybe_json(raw.get("rows") or raw.get("data") or [])
    if not isinstance(rows, list):
        errors.append(f"{where}.rows must be a list of rows")
        return None
    if not cols and rows and all(isinstance(r, dict) for r in rows):
        cols = list(dict.fromkeys(k for r in rows for k in r))
        fixed.append(f"{where}: took the columns from the rows' keys")
    if not cols and rows and isinstance(rows[0], list):
        cols, rows = rows[0], rows[1:]
        fixed.append(f"{where}: used the first row as the column headings")
    if not isinstance(cols, list) or not cols:
        errors.append(f"{where}.columns is missing (a list of column headings)")
        return None
    cols = [_text(c, 80) or f"Column {i + 1}" for i, c in enumerate(cols[:MAX_COLS])]
    out_rows: list[list[Any]] = []
    for i, r in enumerate(rows[:MAX_ROWS]):
        r = _maybe_json(r)
        if isinstance(r, dict):
            r = [r.get(c, "") for c in cols]
        elif isinstance(r, str | int | float):
            r = [r]
        if not isinstance(r, list):
            errors.append(f"{where}.rows[{i}] must be a list of cells")
            continue
        cells = [_cell(x) for x in r[: len(cols)]]
        if len(r) > len(cols):
            fixed.append(f"{where}.rows[{i}]: dropped cells past the last column")
        out_rows.append(cells + [""] * (len(cols) - len(cells)))
    return {
        "title": _text(raw.get("title") or raw.get("caption"), 160),
        "columns": cols,
        "rows": out_rows,
    }


def _chart(raw: Any, where: str, errors: list[str], fixed: list[str]) -> dict[str, Any] | None:
    raw = _maybe_json(raw)
    if not raw:
        return None
    if not isinstance(raw, dict):
        errors.append(f"{where} must be an object (type, labels, series)")
        return None
    kind = CHARTS.get(_text(raw.get("type")).lower() or "bar")
    if kind is None:
        fixed.append(f"{where}.type: drawn as a bar chart")
        kind = "bar"
    labels = [_text(x, 60) for x in (_maybe_json(raw.get("labels")) or [])][:MAX_POINTS]
    series = _maybe_json(raw.get("series"))
    if series is None and raw.get("values") is not None:
        series = [
            {
                "name": _text(raw.get("name") or raw.get("title")) or "Value",
                "values": raw.get("values"),
            }
        ]
    if isinstance(series, dict):  # {"2025": [...], "2026": [...]}
        series = [{"name": k, "values": v} for k, v in series.items()]
        fixed.append(f"{where}.series: read the object as named series")
    if not labels and isinstance(raw.get("data"), dict):
        labels = [_text(k, 60) for k in raw["data"]][:MAX_POINTS]
        series = [
            {"name": _text(raw.get("title")) or "Value", "values": list(raw["data"].values())}
        ]
        fixed.append(f"{where}.data: read as labels and values")
    if not labels:
        errors.append(f"{where}.labels is missing (one label per point)")
        return None
    if not isinstance(series, list) or not series:
        errors.append(f"{where}.series is missing ([{{name, values: [numbers]}}])")
        return None
    out: list[dict[str, Any]] = []
    for si, s in enumerate(series[:MAX_SERIES]):
        s = _maybe_json(s)
        if isinstance(s, list):
            s = {"name": f"Series {si + 1}", "values": s}
        if not isinstance(s, dict):
            errors.append(f"{where}.series[{si}] must be {{name, values}}")
            continue
        vals = _maybe_json(s.get("values") or s.get("data") or [])
        if not isinstance(vals, list):
            errors.append(f"{where}.series[{si}].values must be a list of numbers")
            continue
        nums = [number(v) for v in vals[:MAX_POINTS]]
        bad = [str(v) for v, n in zip(vals, nums, strict=False) if n is None]
        if bad:
            errors.append(
                f"{where}.series[{si}].values must all be numbers (not {', '.join(bad[:3])})"
            )
            continue
        if len(nums) != len(labels):
            errors.append(
                f"{where}.series[{si}] has {len(nums)} values for {len(labels)} labels: "
                "give one value per label"
            )
            continue
        out.append({"name": _text(s.get("name"), 60) or f"Series {si + 1}", "values": nums})
    if not out:
        return None
    return {
        "type": kind,
        "title": _text(raw.get("title"), 160),
        "unit": _text(raw.get("unit"), 20),
        "labels": labels,
        "series": out,
    }


def _items(raw: Any, where: str, fixed: list[str], text_keys: tuple[str, ...]) -> list[Any]:
    raw = _maybe_json(raw)
    if raw is None or raw == "":
        return []
    if isinstance(raw, str):
        return [{"text": t} for t in _strings(raw, 30, fixed, where)]
    if isinstance(raw, dict):
        raw = [raw]
    if not isinstance(raw, list):
        return []
    out = []
    for x in raw[:30]:
        x = _maybe_json(x)
        if isinstance(x, str):
            out.append({"text": _text(x)})
        elif isinstance(x, dict):
            t = next((_text(x[k]) for k in text_keys if x.get(k)), "")
            if t:
                out.append({**x, "text": t})
    return out


_SOURCE = re.compile(r"^\[?(?P<title>.+?)(?:,?\s+(?:p|page|ms|hlm)\.?\s*(?P<page>\d+))?\]?$", re.I)


def _sources(raw: Any, fixed: list[str]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for x in _items(raw, "sources", fixed, ("title", "name", "text", "file")):
        title = _text(x.get("title") or x.get("name") or x.get("file") or x.get("text"), 200)
        page = x.get("page") or x.get("p")
        if not page and (m := _SOURCE.match(title)):
            title, page = m.group("title").strip(), m.group("page")
        if not title:
            continue
        n = number(page) if page not in (None, "") else None
        out.append(
            {
                "title": title,
                "page": int(n) if n else None,
                "file_id": _text(x.get("file_id") or x.get("id"), 40),
            }
        )
    return out[:30]


# ---------------------------------------------------------------- normalize


def normalize(raw: Any) -> Checked:  # noqa: C901 - one pass over a fixed shape
    """The report as given -> a clean spec, what was mended, and what must still be fixed."""
    errors: list[str] = []
    fixed: list[str] = []
    raw = _maybe_json(raw)
    if isinstance(raw, dict) and isinstance(_maybe_json(raw.get("report")), dict):
        raw = {**_maybe_json(raw["report"]), **{k: v for k, v in raw.items() if k != "report"}}
        fixed.append("report: read the fields inside 'report'")
    if not isinstance(raw, dict):
        return Checked({}, ["the report must be a JSON object (" + SHAPE + ")"])
    spec: dict[str, Any] = {}
    spec["title"] = _text(raw.get("title"), 200)
    if not spec["title"]:
        errors.append("title is missing")
    for key in ("subtitle", "period", "prepared_for", "prepared_by"):
        spec[key] = _text(raw.get(key), 200)
    lang = _text(raw.get("language") or raw.get("lang")).lower()
    spec["language"] = {"bm": "ms", "malay": "ms", "melayu": "ms", "my": "ms"}.get(lang, lang)
    if spec["language"] not in ("en", "ms"):
        spec["language"] = ""
    spec["confidential"] = bool(raw.get("confidential"))
    spec["summary"] = _strings(
        raw.get("summary") or raw.get("executive_summary") or raw.get("key_points"),
        MAX_SUMMARY,
        fixed,
        "summary",
    )
    if not spec["summary"]:
        errors.append("summary is missing: 2-6 short points, the main conclusion first")

    kpis: list[dict[str, Any]] = []
    raw_k = _maybe_json(raw.get("kpis") or raw.get("key_figures") or [])
    if isinstance(raw_k, dict):
        raw_k = [{"label": k, "value": v} for k, v in raw_k.items()]
        fixed.append("kpis: read the object as label -> value")
    for i, k in enumerate(raw_k if isinstance(raw_k, list) else []):
        k = _maybe_json(k)
        if not isinstance(k, dict):
            errors.append(f"kpis[{i}] must be {{label, value, change, tone}}")
            continue
        label = _text(k.get("label") or k.get("name") or k.get("title"), 60)
        value = _text(k.get("value") if k.get("value") is not None else k.get("figure"), 40)
        if not label or value == "":
            errors.append(f"kpis[{i}] needs both label and value")
            continue
        tone = TONES.get(_text(k.get("tone") or k.get("status")).lower(), "neutral")
        kpis.append(
            {
                "label": label,
                "value": value,
                "change": _text(k.get("change"), 40),
                "tone": tone,
                "note": _text(k.get("note"), 120),
            }
        )
    spec["kpis"] = kpis[:MAX_KPIS]

    secs = _maybe_json(raw.get("sections") or raw.get("body") or [])
    if isinstance(secs, dict):
        secs = [{"heading": k, "body": v} for k, v in secs.items()]
        fixed.append("sections: read the object as heading -> text")
    if isinstance(secs, str):
        secs = [{"heading": "Details", "body": secs}]
        fixed.append("sections: the text became one section")
    sections: list[dict[str, Any]] = []
    for i, s in enumerate(secs[:MAX_SECTIONS] if isinstance(secs, list) else []):
        w = f"sections[{i}]"
        s = _maybe_json(s)
        if isinstance(s, str):
            errors.append(f"{w} must be an object with a heading (got plain text)")
            continue
        if not isinstance(s, dict):
            errors.append(f"{w} must be an object {{heading, paragraphs, bullets, table, chart}}")
            continue
        head = _text(s.get("heading") or s.get("title") or s.get("name"), 160)
        if not head:
            errors.append(f"{w}.heading is missing")
        paras_raw = s.get("paragraphs")
        if paras_raw is None:
            paras_raw = s.get("body") or s.get("text") or s.get("content")
            if paras_raw is not None and not isinstance(paras_raw, list):
                paras = [
                    p.strip()
                    for p in re.split(r"\n\s*\n", _text(paras_raw, MAX_TEXT * 4))
                    if p.strip()
                ]
                bullets_in = [p for p in paras if re.match(r"^\s*[-*•]\s", p)]
                paras = [p for p in paras if p not in bullets_in]
            else:
                paras = _strings(paras_raw, MAX_PARAS, fixed, f"{w}.paragraphs")
                bullets_in = []
        else:
            paras = _strings(paras_raw, MAX_PARAS, fixed, f"{w}.paragraphs")
            bullets_in = []
        bullets = _strings(
            s.get("bullets") or s.get("points") or s.get("items"),
            MAX_BULLETS,
            fixed,
            f"{w}.bullets",
        )
        for b in bullets_in:
            bullets += _strings(b, MAX_BULLETS, fixed, f"{w}.bullets")
        tables = []
        raw_tables = s.get("tables")
        raw_tables = _maybe_json(raw_tables) if raw_tables is not None else []
        if s.get("table") is not None:
            raw_tables = [s.get("table"), *(raw_tables if isinstance(raw_tables, list) else [])]
        for ti, t in enumerate(raw_tables[:MAX_TABLES] if isinstance(raw_tables, list) else []):
            got = _table(t, f"{w}.table" if ti == 0 else f"{w}.tables[{ti}]", errors, fixed)
            if got is not None:
                tables.append(got)
        chart = _chart(s.get("chart"), f"{w}.chart", errors, fixed)
        if not (paras or bullets or tables or chart or s.get("chart") or s.get("table")):
            errors.append(
                f"{w} ({head or 'no heading'}) is empty: give paragraphs, bullets or a table"
            )
        sections.append(
            {
                "heading": head,
                "paragraphs": paras[:MAX_PARAS],
                "bullets": bullets[:MAX_BULLETS],
                "tables": tables,
                "chart": chart,
            }
        )
    if not sections and not errors:
        errors.append("sections is missing: at least one {heading, paragraphs or table}")
    spec["sections"] = sections

    spec["findings"] = [
        {"text": x["text"], "severity": SEVERITY.get(_text(x.get("severity")).lower(), "medium")}
        for x in _items(raw.get("findings"), "findings", fixed, ("text", "finding", "title"))
    ]
    spec["risks"] = [
        {
            "text": x["text"],
            "severity": SEVERITY.get(_text(x.get("severity")).lower(), "medium"),
            "mitigation": _text(x.get("mitigation"), 300),
        }
        for x in _items(raw.get("risks"), "risks", fixed, ("text", "risk", "title"))
    ]
    recs = []
    for x in _items(
        raw.get("recommendations") or raw.get("actions"),
        "recommendations",
        fixed,
        ("action", "text", "recommendation", "title"),
    ):
        recs.append(
            {
                "action": _text(x.get("action") or x["text"], 400),
                # Never guessed: an empty owner or date shows as one to be decided.
                "owner": _text(x.get("owner") or x.get("by") or x.get("pic"), 80),
                "due": _text(x.get("due") or x.get("date") or x.get("deadline"), 40),
                "priority": SEVERITY.get(_text(x.get("priority")).lower(), ""),
            }
        )
    spec["recommendations"] = recs
    spec["sources"] = _sources(raw.get("sources"), fixed)
    spec["not_found"] = _strings(raw.get("not_found") or raw.get("gaps"), 10, fixed, "not_found")
    spec["labels"] = (
        [_text(x, 32).lower() for x in (_maybe_json(raw.get("labels")) or []) if _text(x)][:8]
        if isinstance(_maybe_json(raw.get("labels")), list)
        else []
    )
    return Checked(spec, errors, fixed)


# ---------------------------------------------------------------- quality check

_DIGIT = re.compile(r"\d")


def lint(spec: dict[str, Any]) -> list[str]:
    """What a careful reviewer would send back. Shown to the agent after saving."""
    out: list[str] = []
    if len(spec.get("summary") or []) > 6:
        out.append("The summary has more than 6 points: keep the 3-5 that matter most.")
    if not spec.get("sources"):
        out.append("No sources: name the files (and pages) the figures came from.")
    if any(not r["owner"] or not r["due"] for r in spec.get("recommendations") or []):
        out.append("Some actions have no owner or due date: they show as 'to decide'.")
    has_numbers = any(_DIGIT.search(s) for s in spec.get("summary") or [])
    if spec.get("kpis") == [] and has_numbers:
        out.append("The summary quotes figures: key figures (kpis) make them stand out.")
    if not spec.get("period") and has_numbers:
        out.append("No period: say which dates the figures cover.")
    return out
