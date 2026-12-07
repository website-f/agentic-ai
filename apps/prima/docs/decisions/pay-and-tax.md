# Pay, tax and guard pay: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Budget 2027 tax changes (Fauzan, 29 Nov 2026)

Study round 4, decision card "Build both". The PCB estimate on staff and guard pay uses the bands and individual relief
of the wage month's year of assessment (`taxYear` in `packages/core/src/payroll.ts`; from YA 2027: 18% for
70,001-100,000, 24% for 100,001-150,000, 30% above RM1 million, relief RM12,000). The real PCB still comes from LHDN's
e-PCB. Cash pay for a company whose SME tax profile is not SME warns that cash salary is not tax-deductible from YA 2028
(`finCashNotDeductible`; exceptional guard cash shows it from 1 Oct 2027). Warning only, nothing is blocked.

## Pay checks (Fauzan, 29 Nov 2026)

"So they can upload ja payroll data to make our payroll run to check": the guard pay run is checked guard by guard
against JA's uploaded salary file (JA uploads > Salary file, also under Upload on every screen), falling back to JA's
company totals from the feed. EPF is never charged on overtime or on pay for work on rest days and public holidays
("Yes no need for public or rest day"; SOCSO, EIS and LINDUNG count it), and never on a board payment to a director
(director allowance, director management allowance; `isBoardPayment` in `packages/core/src/payroll.ts`). No module.
Group board pay ("group board like ceo, coo, chairman, vc, act director, fd, aset director, operation director. Dont
have deduction of epf, epf born by company"): for the posts in `BOARD_PAY_POSTS` the company pays the EPF employee
share (still the member's share at KWSP, not deducted from pay). "No need to pay or op out as directors no need socso":
no SOCSO, EIS or LINDUNG for these posts, and no choice for HR to record. The PCB check on the employer-paid share
shows only to the CEO ("Just put the flag on my view only"; `ceoChecks` on the staff pay run). Gap round (29 Nov 2026,
"Build all for"): board lines are left out of both PERKESO files, the company-paid share counts as income in the PCB
estimate and on the EA form, and no SOCSO claim opens for a board member. "Make sure FD have button to on or off about
board pay. Can change the amount or formula": Staff payroll > Board pay, where the Finance Director or the CEO switches
it on or off, picks the posts, sets the share the company pays (all, a percentage, or up to a fixed amount a month) and
whether SOCSO is taken, from a wage month with a reason (`packages/core/src/board-pay.ts`, kept on PWVSB's Finance
record; a draft made before a change must be recalculated, and a change cannot start in a month whose staff pay paying a board member is already sent for approval or paid). No module.

## Guard pay ways and shift lengths (Fauzan, 3 Dec 2026)

"Why there is only 3 type of pay for guard?"; "Some guard working 8 hours shift, some 11"; "We have shift for 13 14 16
19"; cards "Yes, build all six" and "Allow penalties". Source only (`docs/GUARD_PAY_WAYS.md`): JA's salary file keeps each
pay line; a pay formula keeps its pay method and engine settings; a post takes its own hours up to 24 (pattern X);
a roster takes D, N or the site's own shift codes (3 x 8 h, split shifts); a formula can apply to a post or one guard
(dated, the narrowest wins; module `db/modules/pay-formula-scopes-v1.sql`); pay items for fixed OT, daily pay, fixed
hour pay (non-Malaysian) and 31st-day pay; penalties only against a decided discipline record with its signed letter,
always flagged for the CEO (rule GUARD-PENALTY); the RM200 yearly foreign-worker medical ledger, receipts only (rule
FW-MEDICAL; module `db/modules/fw-medical-v1.sql`); contract billing by weekday hours or selected days. Neither module
is on the release list. Guard public holidays (4 Dec 2026, "Only sarawak different"): peninsula exactly 11, Sarawak at
least 18 (Sarawak Independence Day fixed), Sabah at least 15 per Act A1753 (card "15 for Sabah, as the Act says").

## Guard pay on everywhere, JA in parallel (Fauzan, 7 Dec 2026)

"Built trial only need to be fully build"; card "Full build, on now everywhere"; "Ja app also run. We do parallel. With
data import from ja app." Rule PAY-GUARD `primaPays` is on: every company's guard pay run is approved by the COO, paid
by Finance and gives payslips (replaces the 5 Nov 2026 "trial until the switch date"). The JA Group app keeps running
and its salary file and feed keep being imported and compared guard by guard. Before the bank, e-wallet or cash file
or "Mark paid", Finance ticks that it checked nobody is paid twice whenever JA shows a guard of that month already paid.
No module. `docs/GUARD_PAY_RUN.md`.
