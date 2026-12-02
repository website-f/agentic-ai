"""P169: the built-in skill for dashboard reports of any kind (Fitri, 2 Dec 2026: "enhance the
reporting skills ... like the dashboard report and any kind of report"). The figures come from the
agent's tools; make_dashboard_report draws them in the ZON BATU PAHAT layout every time."""

NAME = "dashboard-report"
DESCRIPTION = (
    "A one-page dashboard report with figures (attendance, sales, claims, stock, tenders, KPIs, "
    "billing): key figure tiles, the table by site or person with totals, what is short or late "
    "and its exact cause, remarks and data checks, as a designed PDF."
)
BODY = """## When to use
The person asks for a report, summary, dashboard, "laporan", "rumusan" or "report full in one
page" about figures over a period, or attaches data files (Excel, CSV, PDF listings) and asks what
they show. For JA "Attendance Listing Type 2" PDFs use guard_attendance_report (it does all of
this by code); for everything else follow these steps.

## Steps
1. Get the figures, never estimate them:
   - attached or named files: read them (read_file / read_pdf / read_spreadsheet), then add up
     and compare with calc or run_python, not in your head;
   - Prima data: prima_attendance_summary or prima_read; the Library: find_relevant_files.
2. Work out, for each site / person / item: the target (planned, budget, contract), the actual,
   the difference and the % achieved. List every row that is short, late, over or missing.
3. Find the cause of each exception in the data itself: the date, the entity, the record that
   explains it (leave code, missing entry, late approval, unpaid invoice...). If the data does
   not show a cause, write "not identified in the data" and say what to check. Never write
   "probably" or "berkemungkinan".
4. Check the data: printed totals against the rows you added, counts against the contract,
   names or sites that appear in one file but not the other. Each mismatch is a check line.
5. make_dashboard_report with:
   - org (company or zone), title, subtitle "period | scope", lang (ms when they wrote Malay);
   - 6 to 12 tiles: the headline counts, target, actual, % achieved, the exception counts, money.
     tone: good when on target, warn when watch, bad when short, neutral for plain counts;
   - section 1: the table by entity (columns: name, target, actual, difference, and the counts
     that matter), a total row, highlight [row, column] for every short cell;
   - section 2: exceptions and causes as bullets ("**SK Tualak**, 27/11 night shift: 1 of 2
     on duty; cause: Alif (PS001837) MC, no relief");
   - more sections only if asked (by person, by day, deductions...);
   - remarks: daily deployment or operating picture, leave and relief or exceptions handled,
     billing or money remark, next steps with an owner; checks: every mismatch from step 4.
6. Reply in two or three lines: the link exactly as the tool gave it, the headline (target,
   actual, %), each exception with its cause, and any checks to confirm.

## Pitfalls
- One number, one source: copy figures from tool results, never retype them from memory.
- Keep the table readable: at most 12 columns; split long tables by group.
- Do not mix periods or companies in one table; make two reports if asked for both.
- No IC numbers, phone numbers, salaries of named people or addresses unless the person asked
  and may see them.
"""
