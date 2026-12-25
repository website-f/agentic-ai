"""Column widths for the tables we print (P217).

A column was as wide as its longest text had letters, so in a table of six columns the date
column was too narrow for a date: "Expir y Date", "2026- 12-31", "SSM_AN NUAL_RE TURN". Now every
column first gets the width of its widest word, and what is left goes to the long texts.
"""

from collections.abc import Callable, Sequence

SEEN = 200  # rows looked at
LONG = 46  # letters: a text longer than this may stand on more than one line


def about(size: float) -> Callable[[str, bool], float]:
    """How wide a text is in Arial of this size, in mm, where no font file can be asked (Word)."""

    def one(ch: str) -> float:
        return (
            0.72 if ch.isupper() or ch in "_@%&+=" else 0.3 if ch in " .,:;|!'()-/iljtfrI" else 0.56
        )

    return lambda text, bold: sum(map(one, text)) * size * 0.3528 * (1.06 if bold else 1.0)


def widths(
    header: Sequence[str],
    rows: Sequence[Sequence[str]],
    total: float,
    measure: Callable[[str, bool], float],
    pad: float = 0.0,
    one_line_head: bool = False,
) -> list[float]:
    """The width of each column, `total` together. `measure(text, bold)` is the width of a text
    as it is printed; `pad` the room a cell keeps free beside it."""
    n = len(header) or max((len(r) for r in rows), default=0)
    need, want = [], []
    for c in range(n):
        head = header[c] if c < len(header) else ""
        cells = {str(r[c] or "") for r in rows[:SEEN] if c < len(r)}
        words = sorted({w for x in cells for w in x.split()}, key=len)[-8:]
        longest = sorted(cells, key=len)[-3:]
        heads = [head] if one_line_head else head.split()
        wide = max([0.0, *(measure(w, True) for w in heads), *(measure(w, False) for w in words)])
        full = max([measure(head[:LONG], True), *(measure(x[:LONG], False) for x in longest)])
        need.append(wide + pad)
        want.append(max(full, wide) + pad)
    if sum(need) >= total:  # too many long words: only the widest columns give way
        out, left = [0.0] * n, total
        for i, c in enumerate(sorted(range(n), key=lambda c: need[c])):
            out[c] = min(need[c], left / (n - i))
            left -= out[c]
        return out
    room = total - sum(need)
    more = [w - m for w, m in zip(want, need, strict=True)]
    if sum(more) > room:
        return [m + room * x / sum(more) for m, x in zip(need, more, strict=True)]
    return [w + (total - sum(want)) * w / sum(want) for w in want]
