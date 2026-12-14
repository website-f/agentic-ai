"""P197 (Fitri, 14 Dec 2026): people's names in one format, "like Mohd Fitri bin
Mansor, not MOHD FITRI or mohd fitri", everywhere on the live site.

Each word gets a capital first letter and small letters after it (a letter after "-", "."
or "/" starts a word too: Al-Amin, Md.Ramli; a leading ' is skipped: 'Iffah); the Malay and
Indian name links stay small (bin, binti, b., bt, bt., bte, binte, a/l, a/p, s/o, d/o);
spaces are tidied. A name with a bracket is formatted before the bracket when it holds one of
those links (a person with their company: "Siti binti Ali (Promaster)"); otherwise it is an
account's label (practice and demo accounts: "Group HOD (practice · ...)") and left as it is.

Prima's copy of the same rule is the database function prima.person_name_format
(apps/prima/db/modules/office-name-format-v1.sql); keep the two the same.
"""

import re

LINKS = frozenset({"bin", "binti", "b.", "bt", "bt.", "bte", "binte", "a/l", "a/p", "s/o", "d/o"})
_SPACES = re.compile(r"\s+")


def person_name(name: str | None) -> str | None:
    if name is None:
        return None
    n = _SPACES.sub(" ", name).strip()
    if not n:
        return n
    if "(" in n:
        head, _, tail = n.partition("(")
        if not LINKS.intersection(head.lower().split()):
            return n
        return f"{_words(head.strip())} ({tail}"
    return _words(n)


def _words(n: str) -> str:
    out: list[str] = []
    for w in n.split(" "):
        lw = w.lower()
        if lw in LINKS:
            out.append(lw)
            continue
        r: list[str] = []
        prev, seen = "", False
        for c in lw:
            r.append(c.upper() if (not seen or prev in ("-", ".", "/")) and c.upper() != c else c)
            if c.upper() != c.lower():
                seen = True
            prev = c
        out.append("".join(r))
    return " ".join(out)
