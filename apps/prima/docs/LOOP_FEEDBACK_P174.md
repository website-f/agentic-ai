# Loop feedback builds (Agentic Office P174, 3 December 2026)

Four items from the go-live checklist and the Loop feedback, built in the Agentic Office copy of Prima.

## 1. Close account and the sample-account check

Accounts and Access can now close an account with a date. Close lines go in a request of their own and the usual second
person approves it. Never: the CEO's account, integration accounts, site devices, guards or your own. A leader's account
needs the CEO.

The Sample check card lists open accounts that look like sample data: not linked to the office, no account request, no
Microsoft sign-in and no directory link. "Close all N in one request" closes them together.

Needs module `db/modules/office-accounts-close-v1.sql` (function `prima.apply_account_close`). Details are in
`ACCOUNTS_AND_ACCESS.md`.

## 2. One settings sheet and the start-up check (W14)

`apps/api/src/settings-sheet.ts` lists every setting the server reads (171 rows) and its value per stage. Secrets and
IDs are recorded only as set or unset. A test fails when the code reads a setting the sheet does not list.

At start-up `SETTINGS_SHEET_CHECK` controls what happens when a value differs from the sheet:

| Value | What happens |
|---|---|
| `enforce` | The API refuses to start on a differing switch, secret or ID. A plain setting is only logged. |
| `warn` (default) | The difference is logged only. |
| `off` | No check. |

`SETTINGS_SHEET_STAGE` says which column to compare: `office`, `staging` or `production`. The staging column is still
empty.

## 3. Receipt checks (W15): duplicate claims and changed papers

Every claim receipt keeps a mark, in module `db/modules/receipt-marks-v1.sql`. The table is write-once: no update and no
delete. Each mark holds:

- the file fingerprint and a picture fingerprint;
- the camera time;
- editor traces;
- the LHDN e-invoice QR code;
- the date, amount, shop and receipt number that were read.

The phone reads the camera time and the QR code before it shrinks the photo.

The checker sees these flags beside each claim:

- looks like another receipt;
- figures differ from what was read;
- dated on a day of approved leave;
- photo taken before the receipt date;
- edited in a photo editor;
- QR code is not an LHDN link.

Integrity checks show the patterns of the last 7 days:

- receipts that look alike;
- the same shop and amount from 3 or more staff;
- amounts just under a limit;
- round amounts;
- receipt numbers in sequence.

A flag is for a person to look at. It never refuses a claim by itself.

## 4. LHDN CP39 file and the quotation sheet

**CP39.** Staff payroll > Files > "LHDN CP39 file (HR)". This is LHDN's 2026 MTD text layout: a header of 57 characters
and one 136-character line per person with PCB. HR only. The file is refused while any PCB line is still an Estimate, so
HR keys each PCB from LHDN's calculator first. It also lists any missing E number, TIN, IC or passport. CP38 is written as
0 because Prima does not keep CP38 yet. Prima never uploads the file.

**Quotation sheet.** Asset Management > Quotation sheet (Asset team and the people who oversee it).

1. Add many quotations at once: PDF, photo, Word or Excel. Each file is read on the person's own device.
2. Fixed rules fill in:
   - the supplier (never the "To" company);
   - the quotation number, date and validity;
   - the item lines, where quantity x unit price must equal the amount;
   - the sub-total, SST and total.
3. "Fill gaps with AI" asks the office AI only for the empty fields. It is used only when `QUOTE_SHEET_AI_ENABLED=true`.
   - ID, bank, card and phone numbers are removed before anything is sent.
   - The AI's answer only fills boxes that are still empty, and those boxes show in blue.
   - Each person has up to 120 AI reads a day.
4. The person checks and corrects every box.
5. Download Excel. The file has a Quotations sheet and an Items sheet. Put it in the Asset folder on OneDrive or
   SharePoint.

Nothing is kept in Prima, and the download is logged like any other.
