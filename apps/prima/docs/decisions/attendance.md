# Attendance and clocking files: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Clocking files (Fauzan, 2 Dec 2026)

"So a universal upload part"; "Punch card use paper card only. So it will be scan copy"; "Make sure easy to use. Dont add
much workflow"; "Use prima or ai more"; "Make sure it filled for system wide data when uploaded". Attendance > Clocking
files (and Upload on every screen): the OM or the company office picks site, month and file (GEP, TrackerHero,
thumbprint, punch card photo or scan, clocking device; Excel, CSV, PDF or photo) and presses Upload. The file is read on
the device; Prima finds staff numbers, dates, times and checkpoints by rules (`packages/core/src/clock-files.ts`), lists
lines it could not read, and fills Prima's own attendance (flag FROM_FILE) and patrol scans (method FILE), never over a
Prima clock-in or a locked day. Rule CLOCK-FILES (Policy). Same day: "Hr only see attendance of staff not guard. Its
operational" (central HR cannot open guard clocking files); "Old files are store in one library" (each file is kept in
the Document desk); "Do ai reading" and "So each guard need a files of its numbering": each guard has a numbers file
(JA, GEP, TrackerHero, thumbprint, punch card, clocking device) that Prima fills when sure, the online reader suggests
the rest (kind `clock-files` in `AI_AGENT_KINDS`, USD 25 cap) and a person confirms each suggestion before it is used.
Real GEP and TrackerHero forms (samples, 2 Dec 2026) are read by the place of each word on the PDF page
(`packages/core/src/clock-forms.ts`): PKK 3 times, PKK 2 ticks (the roster only: zero clocked hours, never attendance or pay), PKK 4 checkpoint scans
(site patrol, no guard), the TrackerHero summary; PKK 1, PKK 5 (IC list), PKK A and monthly summaries send nothing.
They print names only, matched through the numbers file. Never commit the real samples.
Needs module `db/modules/clocking-files-v1.sql` (not on the release list). `docs/CLOCK_FILES.md`.
