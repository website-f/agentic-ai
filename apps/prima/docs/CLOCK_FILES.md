# Clocking files: GEP, TrackerHero, thumbprint, punch cards and clocking devices

Owner decisions (Fauzan, 2 Dec 2026, plan doc "GEP, TrackerHero and clocking device uploads"):
"Let company or om choose what to upload as some site use gep, some use tracker hero and some use digital clocking with
punch card. So a universal upload part"; "Punch card use paper card only. So it will be scan copy"; "Let it be uploaded
monthly"; "No api for now"; "Make sure easy to use. Dont add much workflow"; "Use prima or ai more"; "Make sure it
filled for system wide data when uploaded". Later the same day: "Hr only see attendance of staff not guard. Its
operational"; "Old files are store in one library"; "Do ai reading"; "Use ai to coorelate staff numbering in our system,
with ja system. With gep with tracker hero. So each guard need a files of its numbering". Rule CLOCK-FILES (Policy): due
by the 3rd, 4-hour gap flag, the online reader takes at most 150 lines a file and 300 guards to match.

## How it works

Attendance > Clocking files (also Upload on every screen). The OM covering the site or the company office picks the
site, the month and the file(s) and presses Upload. Nothing else is asked: no column matching, preview or approval.

- The file is read on the person's phone or computer (`apps/web/src/paper-words.ts`): Excel, CSV, PDF, or a photo or
  scan of the punch cards (the phone's text reader). IC and long numbers are taken out before anything is sent, and only
  lines with a time (or a short numbered heading line) are sent.
- Prima finds the clockings by fixed rules (`readClockLines` in `packages/core/src/clock-files.ts`): the guard is a word
  that is one of the company's staff numbers (a number heading the lines under it counts, as on a punch card), the date
  is any date word or a day number 1-31 at the start of the line, and the times are the time words. Two times are in and
  out; single punches are paired in time order, across midnight. A line naming one of the site's checkpoints is a
  patrol scan. The system is guessed from the file name and words and can be changed.
- Lines Prima could not read are listed with the reason. The clockings are kept as staff numbers, dates, times and
  checkpoints. The lines not read yet are kept too (IC and long numbers already out) so they are read again by
  themselves once a guard's number is matched; never fingerprints. A punch card scan up to the evidence size is kept as
  proof.
- **One file library:** after the upload the file itself is kept in the Document desk under the company, folder
  Operations and reports, titled with the system, site and month, so old files sit in the one library under its keep
  periods (rule ARCHIVE-KEEP, 7 years). If the library is not switched on yet, the upload still counts and the person is told.
- **System-wide:** each clocking fills Prima's own records. A clocking matched to a duty (in from 3 hours before the
  start to the end) becomes that duty's attendance (flag "From clocking file", plus Late or Left early); one with no duty
  is kept as Not rostered; checkpoint scans become the site's patrol scans (method FILE). So the day sheet, the
  attendance lock, guard pay preparation, site man-hours and profit and loss, and the guard's file read them like any
  clock-in. A duty clocked on Prima itself and a locked day are never changed. The newest file wins per guard and day,
  so weekly files add up and a corrected file replaces the old lines.
- The check below the upload shows each duty against the clockings, guards whose rostered and clocked hours are more
  than 4 hours apart (with JA's overtime hours when JA's salary file is in), and days with duties and no patrol scan.
  Flags only: nothing pays, deducts or disciplines.
- From the 3rd, an uploader's sites that had duties last month and no file are one Home line (Fail kehadiran).

## Each guard's numbers file

Every guard has one numbers file: the number the JA Group app, GEP, TrackerHero, the thumbprint machine, the punch card
and the clocking device each give them (Clocking files > Guard numbers; Download gives the whole list).

- A file from one of these systems is read with the guards' numbers in that system first, then Prima's staff numbers.
- Prima fills what it is sure of on every upload (`matchClockNumbers`): the same number (letters in front and leading
  zeros aside) when the name beside it agrees, or the same full name held by one guard only. A guard already numbered in
  that system, or a number another guard holds, is never taken.
- Another system's staff list (JA, GEP, TrackerHero and the others) can be uploaded under Guard numbers to fill that
  system's numbers in one go.
- What is left goes to the online reader (below), which suggests a guard for each number. A suggestion shows "AI:
  check" and is used only after the OM or the company office presses Confirm (or Confirm all). A person can key in or
  change any number. Lines that waited for a number are read again and filled by themselves.
- Table `clock_numbers` (one row per guard, history kept in the row, company wall, no delete).
- JA's own imports use it too (plan step 3, 2 Dec 2026): a line JA sends with the guard's JA number (salary file, roster
  file, the live feed's worker and pay lines, and a JA history file staged for the switch-over) finds the guard by Prima's
  staff number first, then by a JA number a person confirmed in the guard's numbers file. Prima's staff number is kept on
  the record (the JA number beside it on feed lines). A suggested JA number is never used, and a JA number on two guards'
  files matches neither; the line is rejected with the reason. The upload result counts the lines matched by JA number.

## The GEP and TrackerHero report forms (Fauzan, 2 Dec 2026)

The samples sent for the KPM school contracts are PDF forms laid out in columns (two guards side by side, ticks under a
day and a shift, names wrapped over lines). Read as plain lines the columns run into each other, so the device reads
the PDF's words with their place on the page (`readPdfItems` in `apps/web/src/paper-words.ts`) and
`packages/core/src/clock-forms.ts` turns each known form into plain clocking lines. The upload shows the form's name.

| Form | What Prima takes |
|---|---|
| PKK 3 (GEP and TrackerHero) | Each guard's Masuk and Keluar for shift 1 and 2, per day. |
| PKK 2 with ticks (GEP) | A tick under a day's Syif is the roster, not a clocking (Fauzan, 2 Dec 2026). It is kept on the file as planned and shown as "ticked on the roster sheet only, zero hours"; it never fills attendance, clocked hours or pay. Only real times (PKK 3 or any other file) do. |
| PKK 4 (GEP and TrackerHero) | Each checkpoint scan. No guard is named, so these are the site's patrol scans only. |
| TrackerHero summary attendance | Each numbered row: name, check-in and check-out. |
| PKK 1, PKK 2 counts, PKK 5, PKK A, monthly summary | Recognised; nothing is sent. PKK 5 holds IC numbers and stays on the device. |

None of these reports prints a staff number, only the guard's name. The name is the guard's "number" in that system:
Prima matches a full name held by one guard only, by itself; the rest go to the online reader and wait for a person's
Confirm under Guard numbers. The lines sent look like `@<name> | <date time in> | <date time out>` and
`#CP n | <date time>`. Any other PDF is read line by line as before. The month picked is used for forms that print only
the day; changing the month reads the form again. Synthetic copies of each layout are in
`packages/core/test/clock-forms.test.ts`; the real samples are not kept in the repository.

## The online reader ("Do ai reading")

System first, AI last. After the rules, the lines still not read and the numbers with no guard go to the online reader
once per file (and once per staff list), IC and long numbers already out (`apps/api/src/clock-files-ai.ts`). It
answers where the guard number, date and times are in each line and which guard each number belongs to. Prima keeps a
line only when the guard number is written in that line and known, the date is in the month and the minutes are in the
line; a match only pairs a number and a guard it was given, each once. Guard names (no IC) are sent only when there are
numbers to match. One request, no tools, nothing saved by the reader; each read is audited as metadata only.

Off until `clock-files` is listed in `AI_AGENT_KINDS` with the Azure settings and price per million tokens, and module
`ai-budget-v1` keeps the spend: capped at USD 25 a month per team (rule AI-AGENT-BUDGET), switched on with the CEO's go.
When it is off the upload works the same and the person is told.

## The 12-month clean-up (plan step 4, 2 Dec 2026)

The read lines kept in `clock_files` (clockings, checkpoint scans and lines not read) are cleared 12 months after the
file's month (rule CLOCK-FILES `keepMonths: 12`); the file's name, site, month, counts and who uploaded it stay, and the
listing shows "read lines cleared after 12 months". The attendance and patrol records the file filled are not touched,
and the library copy keeps the 7-year period (Fauzan's card "Build steps 2-5, library 7 years"). A file is held while a
case at its site is open, or while a real (not trial) guard pay run for its company and month is unpaid. The job is
`npm run clockfiles:purge -w @prima/api -- --by <name>` (dry run; add `--apply` to clear), with the admin database
login and the PDPA officer's weekly OK, like the other clean-ups; each run is audited as `CLOCK_FILES_CLEARED`.

## HR

HR sees office staff attendance only. Guard clocking files are operations: central HR cannot open them (group leaders
still can).

## Needs

Module `db/modules/clocking-files-v1.sql` (tables `clock_files` and `clock_numbers`, company wall, no delete; not on the
release list). The file library needs module `archive-v1` and file storage switched on; the online reader needs
`ai-budget-v1` and `AI_AGENT_KINDS=clock-files`.

## Not yet

- Automatic links to GEP or TrackerHero ("No api for now").
- Reading a photo directly by the online reader: the phone reads the photo into words first, and the reader gets those
  words. A photo the phone cannot read at all still needs a clearer photo.
