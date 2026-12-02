"""P150e: the built-in skill for EPF, SOCSO, EIS and PCB from a salary file. The figures are
Prima's (agents/contribution_tools.py, prima/contributions.py); the skill says when and how."""

NAME = "payroll-contributions"
DESCRIPTION = (
    "Work out EPF / KWSP, SOCSO / PERKESO, EIS / SIP, SKBBK and PCB from a salary file a person "
    "attached (Excel, CSV, PDF), through Prima, and give them the links to check and submit."
)
BODY = """## When to use
A person attaches a salary sheet (gaji, payroll, slip list) and asks for EPF, KWSP, SOCSO,
PERKESO, EIS, SIP, SKBBK, LINDUNG, PCB or "caruman" for a month, in English or Malay
("kira KWSP dan PERKESO untuk fail gaji ni").

## Steps
1. prima_contributions_check (file_id of the attached file; company and period if the person
   said them). Prima reads the file as the person and says which columns it read, which it did
   not, the month, the employer, the totals and the warnings.
2. If it says QUESTION (the month or the employer is not clear, or several files), ask the
   person with ask_human and call again with their answer. If a pay column was not read
   (an allowance under an odd heading), say which and, when the person confirms its meaning,
   pass columns {"<heading>": "<meaning>"} (allowance, ot, bonus, travel, basic...).
3. prima_contributions with the same file, company and period. Prima processes the file
   into Contribution files (Saved files) and LOCKS it, and a results workbook is saved with the
   task. Settle the columns, the month, the employer and the PERKESO employer code first: a
   processed file cannot be changed.
4. Reply in a few lines: employer, month, people, the totals (EPF, SOCSO, EIS, SKBBK, PCB
   estimate), the warnings, and both links (the Prima page and the workbook). Say that they
   view it in Prima, download the PERKESO file for ASSIST and the EPF list there, submit them
   themselves and mark it submitted.

## Pitfalls
- Never work out EPF, SOCSO, EIS or PCB yourself, with calc or in your head, and never read
  the salary rows (read_file shows none): only Prima's figures count.
- Never list names, IC numbers or anyone's pay in the reply: the workbook and Prima have them.
- If Prima refuses, say who can do it (HR, the Chief of Staff, the COO, Finance or the owner).
- You never submit to KWSP or PERKESO, pay, approve or sign: the person does.
- A processed file is locked (P170): never edit the results workbook, never process the same
  month again under another name. If Prima says the month is locked, tell the person: the
  Finance Director, the Chief of Staff or the CEO withdraws it in Prima with a reason first.
- PCB is Prima's estimate (single, no children); the real PCB comes from LHDN e-PCB.
"""
