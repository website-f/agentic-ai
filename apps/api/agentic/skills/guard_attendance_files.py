"""P167: the built-in skill for the monthly guard attendance report from JA's files (Fitri, 2 Dec
2026: another AI's Padang Terap report did not match the ZON BATU PAHAT report, guessed the cause
of a shortfall and mixed up deductions; "make sure the reports are correct, powerful, in detail:
find the shortfall, then check where the cause is"). The counting is code (agents/guard_listing);
this says when to use it and how to answer."""

NAME = "guard-attendance-files"
DESCRIPTION = (
    "The monthly guard attendance report (laporan kehadiran pengawal) for a zone from JA's "
    "'Attendance Listing Type 2' PDF and the clocking deductions PDF, in the ZON BATU PAHAT "
    "layout, with every shortfall traced to its day, shift and guard."
)
BODY = """## When to use
The person attaches or names JA's attendance listing ("Attendance Listing Type 2", "TYPE 2 -
GUARD ATTENDENCE LISTING", a zone such as "PKK ZON PADANG TERAP 2") and asks for the monthly
report, a summary, the man hours, the shortfall ("kekurangan jam"), billing remarks, or a report
like ZON BATU PAHAT. A clocking deductions PDF ("TOLAKAN BAGI PELANGGARAN RONDAAN DAN CLOCKING",
"PEMOTONGAN CLOCKING") may come with it. A payroll file may also be attached: it is not needed.

## Steps
1. guard_attendance_report with file_ids = every attached PDF (listing and deductions). Never
   read and count the listing yourself: the tool reads each code on its day and checks the
   printed totals.
2. Reply in the person's language, short, in this order:
   - the file link exactly as the tool gave it;
   - target hours, recorded hours, coverage %, short hours;
   - each shortfall: site, date, shift, how many on duty of how many, hours, the cause the tool
     named (for example "ALIF DANIAL BIN HARIS (PS001837): cuti sakit (MC), tiada pengganti");
   - MC, AL, UPL, ABS days and the clocking deduction total;
   - every line under "Checks to confirm", as things to confirm with operations.
3. If the person wants changes in wording or a different layout, keep the tool's figures and
   use make_report or make_document; never change a number.

## Pitfalls
- Never write "berkemungkinan" or guess a cause: the tool's cause is the record. If it says
  "not identified", say so and suggest checking the roster with operations.
- Do not mix months: a deduction file for another month is its own report or is left out.
- Report a printed total that does not match its rows (the tool's checks) instead of picking one.
- No IC numbers, phone numbers or addresses in the reply.
"""
