"""3-way sync of upstream prima-secure-app (BASE..NEW) into the office copy at <office>/apps/prima.

ours = office file, base = upstream@BASE, theirs = upstream@NEW. Writes merged files in place
(LF kept as in the source bytes), prints a report of conflicts and special cases.
"""
import json
import os
import subprocess
import sys
import tempfile

UP, OFFICE, BASE, NEW, REPORT = sys.argv[1:6]
DEST = os.path.join(OFFICE, "apps", "prima")


def show(rev: str, path: str) -> bytes | None:
    r = subprocess.run(["git", "-C", UP, "show", f"{rev}:{path}"], capture_output=True)
    return r.stdout if r.returncode == 0 else None


def is_text(b: bytes) -> bool:
    return b"\0" not in b[:8000]


changes = subprocess.run(
    ["git", "-C", UP, "diff", "--name-status", "--no-renames", BASE, NEW], capture_output=True, text=True, check=True
).stdout.splitlines()
rep: dict[str, list] = {"taken": [], "same": [], "merged": [], "conflict": [], "office_missing": [], "deleted": [], "binary_conflict": [], "added_both": []}
for line in changes:
    status, path = line.split("\t", 1)
    dest = os.path.join(DEST, path)
    ours = open(dest, "rb").read() if os.path.exists(dest) else None
    base = show(BASE, path)
    theirs = show(NEW, path)
    if status == "D":
        if ours is None:
            continue
        if ours == base:
            os.remove(dest)
            rep["deleted"].append(path)
        else:
            rep["conflict"].append(path + "  (upstream deleted, office changed)")
        continue
    if ours == theirs:
        rep["same"].append(path)
        continue
    if ours is None:
        if base is not None:
            rep["office_missing"].append(path)  # office removed it on purpose (or moved it)
            continue
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        open(dest, "wb").write(theirs)
        rep["taken"].append(path)
        continue
    if ours == base:
        open(dest, "wb").write(theirs)
        rep["taken"].append(path)
        continue
    if not (is_text(ours) and is_text(theirs)):
        rep["binary_conflict"].append(path)
        continue
    with tempfile.TemporaryDirectory() as d:
        po, pb, pt = (os.path.join(d, n) for n in ("o", "b", "t"))
        open(po, "wb").write(ours)
        open(pb, "wb").write(base or b"")
        open(pt, "wb").write(theirs)
        r = subprocess.run(["git", "merge-file", "-L", "office", "-L", "base", "-L", "upstream", po, pb, pt], capture_output=True)
        merged = open(po, "rb").read()
    open(dest, "wb").write(merged)
    key = "added_both" if base is None and r.returncode else ("conflict" if r.returncode else "merged")
    rep[key].append(path + (f"  ({r.returncode} conflicts)" if r.returncode else ""))

json.dump(rep, open(REPORT, "w", encoding="utf-8"), indent=1)
print({k: len(v) for k, v in rep.items()})
for k in ("conflict", "added_both", "binary_conflict", "office_missing"):
    for p in rep[k]:
        print(k.upper(), p)
