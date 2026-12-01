"""P155: the built-in skill for an attendance summary or report from Prima (Fitri, 1 Dec 2026: a
task for "a full one-page report on the attendance records of the guards in Zon Jempol 4" stopped
on the allowance; "make the AI agents smarter ... find any skills for this"). The counting is
Prima's (agents/attendance_tools.py); the skill says how to write it up."""

NAME = "attendance-report"
DESCRIPTION = (
    "A one-page summary or report of guard attendance (kehadiran) for a site, zone, branch or "
    "company and a period, from Prima's records, as a PDF or Word file."
)
BODY = """## When to use
Someone asks for a summary, report or "rekod kehadiran" of guards for a place (site, zone such
as "Zon Jempol 4", branch, client, district) and a period (this month, last week, a date range),
in English or Malay ("boleh buat report full in one page tentang summary rekod kehadiran
pengawal zon ...").

## Steps
1. prima_attendance_summary with the place, the period (from, to) and the company if named.
   It reads and counts in Prima as the person; never read the attendance sheet day by day.
2. If it says no site matches, show the person the closest sites it listed and ask which
   (ask_human), then call again.
3. Write ONE page (make_document, PDF unless they asked for Word), in the language they wrote:
   - Title: "Ringkasan rekod kehadiran pengawal - <place>" / "Guard attendance summary -
     <place>", the period and the date made.
   - Key figures: shifts, present, attendance rate, late, no-shows, unfilled posts.
   - A table per site (site, shifts, present, late, no-show, unfilled, rate).
   - Guards to follow up: those with no-shows or repeated lateness (name, staff no, counts),
     at most 10 rows.
   - Problems Prima raised (by type), and 2-3 plain observations (worst day, a site below
     90%).
   - One line: "Source: Prima attendance records as seen by <person>."
4. Reply in two or three lines with the headline figures and the file link.

## Pitfalls
- Only Prima's figures: never invent or estimate attendance.
- Keep it to one page: totals and exceptions, not every guard every day.
- No IC numbers, phone numbers or addresses of guards in the report.
- If Prima refuses (the person cannot see that company's sites), say who can (the company
  manager, operations or HR) instead of trying another way.
"""
