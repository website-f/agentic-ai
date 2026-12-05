# Staff attendance for a month

Fauzan, 2 Dec 2026, plan "Finish the unfinished workflows", step 2 (card "Build steps 2-5, library 7 years"). Source
only, no module.

## What it shows

Staff clock has a day picker on the Today tab (past days) and a **Month** tab. The month shows one row per office person
and one cell per day, read from:

- the staff clock (worked time, late, left early, break over 1 hour, against rule HR-STAFF-HOURS);
- approved leave;
- working-from-home days HR allowed;
- the public holiday list of the person's company (if no list is set for the year, a notice says so).

Priority of a day: public holiday, rest day (Saturday and Sunday), leave, clocked, working from home, then **No record**.
A clock left open on a past day is counted only to the end of that day.

A day with no clock-in is **No record**: unknown, never absent. Prima never cuts pay, marks unpaid leave or opens a
discipline case from it (discipline is never automatic). The person deciding asks the staff member.

The month downloads as a spreadsheet (one column per day, then the totals; cells that start with = + - @ are written as
text). "Only people with No record days" narrows the list.

## Who sees it

The same people as the Today tab: central HR and group leaders (every office person), each Company Manager (their own
companies), and the IT Manager (the IT team, view only). Guards are never on it; they clock on the site device. Another
staff member is refused, and so is a month after this one.

On the 1st to 7th of each month central HR has a Home line, "Kehadiran staf", that opens the Month tab for last month.

## Code

`packages/core/src/staff-attendance.ts` (day cell, totals, download), `PrimaService.staffAttendanceMonth`, API
`GET /api/staff-attendance?month=YYYY-MM`, web `apps/web/src/views/StaffClock.tsx`. Tests:
`packages/core/test/staff-attendance.test.ts`.
