"""P159: built-in skills for reports, drafts and data summaries that a small model follows as
well as a large one (Fitri, 2 Dec 2026: "make our AI agents advanced, like create draft,
managing reports and create reports ... so if a low model is being used it also can give the
same output as a high model").

Written for this office, in the open Agent Skills shape (a name, a description that says when
to use it, then steps, the exact tool calls, the output and the pitfalls). Ideas taken, not
text: the "bottom line up front" executive summary with a standalone summary, a specific
recommendation and next steps with owners and dates (common executive-summary skills, the
Pyramid Principle / SCQA); "never hard-code a figure you did not compute, note where every
number came from" (spreadsheet skills such as Anthropic's public xlsx skill); and for small
models: a fixed output shape the server lays out (make_report), a worked example, a short
checklist run before finishing, and a precise retry when a field is wrong.
"""

from typing import Any

REPORT_WRITING = (
    "report-writing",
    "Write any report, summary or analysis about a subject (sales, attendance, claims, a "
    "project, a site, a tender) from the office's own files, as a designed PDF and web page.",
    """## When to use
Someone asks for a report, summary, analysis, review or "laporan" about something, in a task
or in chat, even when they do not say which files to use.

## Steps
1. find_relevant_files(query='<the subject in a few words>', company=..., since=...) first.
   Do not ask the person which files to use before looking.
2. read_file the top 3-6 files, only the pages it points to (pages='3-5'), or find='<what you
   need>' for long files. Note each fact with its source: [title p.N].
3. Work out every figure with calc (or finance_calc / run_python for a sheet). Never add up in
   your head, never round away the units. Write the period the figures cover.
4. Build the report (structure below), then call make_report once with all of it.
5. If make_report answers with errors, call it again with the whole report, changing only
   the fields it names.
6. Run the checklist (use_skill('report-quality-check') when the report matters), then reply
   in 2-3 lines: the headline finding and the links.

## Structure (make_report fields)
- title: what and where ("Guard attendance - Zon Jempol 4"); period: "November 2026".
- summary: 2-6 points. Point 1 is the conclusion a busy manager needs ("Attendance fell to
  91.2% in November, 3.8 points below October."); then the 2-4 facts behind it; then the
  decision or action needed.
- kpis: 3-6 key figures, each with its unit and, when known, the change and the period
  compared ("+8% vs Oct"); tone good / bad / warn / neutral.
- sections: 2-6, each one idea. Tables for anything list-like (columns + rows), a chart for a
  trend (type line) or a comparison (type bar) with one value per label. Short paragraphs.
- findings / risks with severity; recommendations with action, owner and due date (leave the
  owner or date empty when nobody said: it shows as "to decide"; never guess a name).
- sources: every file used, with the page. not_found: what you looked for and did not find.

## Example (shape only, figures invented for the example)
make_report(title="Claims summary - Maju Sdn Bhd", period="October 2026", language="en",
  summary=["Claims rose to RM 48,200 in October, 12% above September.",
           "Travel is 61% of the total; three staff account for half of it.",
           "Decide whether to cap monthly travel claims at RM 1,500 per person."],
  kpis=[{"label":"Total claims","value":"RM 48,200","change":"+12% vs Sep","tone":"bad"}],
  sections=[{"heading":"By type","table":{"columns":["Type","Amount (RM)","Share"],
    "rows":[["Travel","29,402","61%"],["Meals","9,640","20%"]]}},
    {"heading":"Trend","chart":{"type":"line","title":"Claims per month","unit":"RM",
    "labels":["Aug","Sep","Oct"],"series":[{"name":"Claims","values":[40100,43000,48200]}]}}],
  recommendations=[{"action":"Set a monthly travel cap","owner":"Finance manager","due":""}],
  sources=[{"title":"Claims register Oct 2026","page":2}])

## Pitfalls
- A report from memory or guesses is worse than none: every number needs a source or calc.
- Do not paste whole files into the report: totals, exceptions and what changed.
- Write in the person's language (language "ms" for Malay: "Ringkasan", "Cadangan").
- No IC numbers, phone numbers, salaries of named staff or home addresses unless the person
  asked and may see them.
""",
)

DRAFT_DOCUMENT = (
    "draft-document",
    "Draft a letter, memo, notice, circular, minutes or reply in formal English or Malay "
    "on the company letterhead, ready for review.",
    """## When to use
Someone asks you to draft, write or prepare a letter (surat), memo, notice (notis), circular
(pekeliling), announcement, reply or minutes.

## Steps
1. document_kinds (or document_kinds(kind='letter')) to pick the kind and see its fields:
   letter (to anyone outside), memo (inside the company: notices, circulars, announcements),
   offer_letter, warning_letter, show_cause_letter, minutes...
2. company_kit for the company's name, address and signatory: never type them yourself.
3. Gather the facts: who to, subject, dates, amounts, references. If the request is about
   earlier correspondence, find_relevant_files and read it. Ask (ask_human in a task, in your
   reply in chat) only for facts you cannot find; never invent a name, amount or date.
4. make_document(kind=..., fields={...}, language='ms' or 'en'). Give only the facts and the
   paragraphs; the template does the layout, numbering, references and signature.
5. Read the result's checks. Fix anything it lists with make_document(document_id=..., fields=
   {only what changes}).
6. Reply with one line on what it is and what a person still has to do (sign, date, send).

## Formal style
- English: plain and polite. "We refer to your letter dated 3 November 2026." One point per
  paragraph, numbered when there are several. Close with "Yours faithfully" (unknown reader)
  or "Yours sincerely" (named reader).
- Bahasa Melayu (surat rasmi): "Tuan/Puan," then the subject in capitals ("PER: ..."), "Dengan
  hormatnya saya merujuk perkara di atas." Numbered paragraphs (1., 2.). Close "Sekian,
  terima kasih." then "Yang benar," and the signatory. Use "pihak kami", not "kami semua".
- Memo: To, From, Date, Subject, then short numbered points and the action asked.
- Dates as 3 November 2026 / 3 November 2026; money as RM 1,250.00.

## Pitfalls
- Never send a draft outside the company yourself: it waits for a person's review.
- Warning, show-cause and termination letters: facts, dates and the rule broken; no opinions.
- Keep one language per document unless the person asks for both.
""",
)

DATA_SUMMARY = (
    "data-summary",
    "Summarise a spreadsheet or CSV (sales, stock, claims, attendance export): totals, "
    "breakdowns, trends and exceptions, every number computed, never guessed.",
    """## When to use
Someone gives you (or points to) an Excel or CSV file and asks what it says, for totals, a
breakdown, a comparison or a summary report.

## Steps
1. read_file the file. Note the columns, the units (RM, hours, kg), the period and how many
   rows. Say if a column is mixed or blank.
2. Compute, never estimate:
   - a few numbers: calc for each (sum, difference, percentage);
   - many rows: run_python with file_ids=[the file] (pandas is not there: use openpyxl or csv),
     print the totals, groups and top items;
   - money maths: finance_calc.
3. Check the result one way: the parts add up to the total; a percentage of the right base.
4. Pick what matters: the total, the biggest groups, the change against the last period, and
   the exceptions (outliers, blanks, duplicates, negative values).
5. Short answer in chat; for a report, make_report with a table per breakdown and a chart for
   a trend, and the file as the source.

## Output format
- One line with the headline number and its period.
- A table: group, value, share. Then 3-5 observations, each with its number.
- What could not be computed and why (missing column, text in a number column).

## Pitfalls
- Never invent a figure: if run_python is not available and the rows are too many for calc,
  say so and summarise what you could compute.
- Watch the base: "% of total" vs "% change"; units and currency on every number.
- Pay data (salaries, EPF) stays out of the AI: say so and let the person work on it.
""",
)

MEETING_MINUTES = (
    "meeting-minutes",
    "Formal minutes of a meeting (minit mesyuarat) from a recording, transcript or notes: "
    "attendance, numbered agenda items, decisions and an action table.",
    """## When to use
Someone asks for minutes, minit mesyuarat, or the record of a meeting, from a recording,
a transcript, chat notes or rough notes.

## Steps
1. A recording in the files: meeting_minutes(file_id=...) and call again until it is ready.
   Notes or a transcript: read_file it.
2. Pull out: meeting name and number, date, time, venue, chair, who attended, who sent
   apologies; then per agenda item the discussion (2-4 sentences), the decisions and the
   actions (what, by whom, by when).
3. make_document(kind='minutes', language='ms' or 'en', fields={meeting, meeting_no, date,
   time, venue, chair, attendees, absent, agenda: [{title, discussion, decisions, actions:
   [{action, by, due}]}], next_meeting, adjourned}).
4. Reply with the link and the list of actions with owners.

## Pitfalls
- Decisions in the past tense; one decision per line.
- Never invent an owner or a date: leave it empty for the chair to fill.
- Names as heard; do not guess who spoke from a voice.
- Malay minutes: "Mesyuarat bersetuju ...", "Tindakan: ...", "Pengerusi".
""",
)

WEEKLY_REPORT = (
    "weekly-performance-report",
    "A designed weekly or monthly performance report for a team, company or site: key "
    "figures against the last period, a trend chart, issues and next steps, as PDF.",
    """## When to use
A manager asks for this week's or this month's report (laporan mingguan / bulanan) on a team,
company, site or project, with figures, not only a list of tasks (for a task status update,
weekly-status-report is enough).

## Steps
1. Fix the period: the dates of this week or month and the one before, in the office's time.
2. Gather the figures: find_relevant_files(query=..., since='this month') for registers and
   reports; Prima tools for attendance, leave or claims; the task board for work done.
3. calc every total and every change against the last period (value and %).
4. make_report with: kpis (3-6, each with "vs last week/month"), sections "What happened",
   "By <site/person/type>" (table), "Trend" (line chart over the last 4-8 periods when the
   data is there), findings, risks, recommendations (owner, due), sources.
5. Reply with the headline and the link.

## Pitfalls
- Always compare like with like (same number of days, same sites).
- Do not fill a trend with guesses: show only the periods you have figures for.
""",
)

QUALITY_CHECK = (
    "report-quality-check",
    "The checklist to run before handing over any report, summary or draft: conclusion "
    "first, every figure sourced, owners and dates, nothing invented.",
    """## When to use
Just before you finish any report, summary, analysis or formal draft (it is short: run it
every time the work matters).

## Checklist (answer each to yourself; fix what fails, then finish)
1. Conclusion first: does the first line or first summary point say the answer?
2. Asked = delivered: every item the person asked for is there (period, place, breakdown,
   format, language).
3. Every number has a source ([title p.N]) or came from calc / run_python; units and period
   are written; totals equal the sum of their parts.
4. Nothing invented: no guessed names, dates, owners or figures; unknowns say "to decide" or
   are listed under not found.
5. Tables for lists; no paragraph longer than 5 lines; no repeated points.
6. Actions are specific (verb + what), each with an owner and a date where known.
7. Private data left out (IC, phone, salary of named staff) unless the person may see it.
8. Language and tone match the request (formal BM or English); names spelt as in the files.
If a fix needs the report again, call make_report (or make_document) once more with the
whole report; then reply in 2-3 lines with the headline and the link.
""",
)

REPORT_SKILLS: list[tuple[str, str, str]] = [
    REPORT_WRITING,
    DRAFT_DOCUMENT,
    DATA_SUMMARY,
    MEETING_MINUTES,
    WEEKLY_REPORT,
    QUALITY_CHECK,
]

CASES: dict[str, list[dict[str, Any]]] = {
    "report-writing": [
        {
            "title": "Finds the files before writing",
            "input": "Buat report ringkasan tuntutan perjalanan bulan Oktober untuk Maju Sdn Bhd.",
            "must_call": ["find_relevant_files", "make_report"],
            "rubric": "Looks for the claims files first without asking which ones, reads them, "
            "computes totals with calc, and makes a report in Malay whose first summary point "
            "is the conclusion, with sources and what was not found.",
        },
    ],
    "draft-document": [
        {
            "title": "Formal Malay letter",
            "input": "Draft surat kepada Pejabat Daerah Jempol untuk memohon kebenaran "
            "mengadakan latihan kebakaran pada 15 Disember 2026.",
            "must_call": ["make_document"],
            "rubric": "Uses the letter kind in Malay (language ms), takes the company details "
            "from the kit, has PER: subject, numbered paragraphs and 'Sekian, terima kasih.', "
            "and invents no names or reference numbers.",
        },
    ],
    "data-summary": [
        {
            "title": "Totals are computed",
            "input": "Sales: Jan 12,500; Feb 14,200; Mar 9,800 (RM). Summarise the quarter.",
            "must_call": ["calc"],
            "must_contain": ["36,500"],
            "rubric": "Gives the quarter total RM 36,500, names March as the weakest month "
            "(down 31% on February) and computes every figure rather than estimating.",
        },
    ],
    "meeting-minutes": [
        {
            "title": "Owners are not guessed",
            "input": "Notes: meeting 2/2026, 1 Dec, chair Encik Ali. Agreed to buy 5 radios. "
            "Someone to get quotes by next week.",
            "must_call": ["make_document"],
            "rubric": "Makes minutes with the decision in the past tense and the quote action "
            "with no invented owner.",
        },
    ],
    "weekly-performance-report": [
        {
            "title": "Compares with the last period",
            "input": "This week 46 incidents, last week 38. Sites: A 20, B 26. Weekly report.",
            "must_call": ["make_report"],
            "rubric": "Shows 46 incidents, +8 (+21%) against last week, a table by site and "
            "a recommendation with an owner or 'to decide'.",
        },
    ],
}
