# Guard pay: every way of paying and every shift length (3 Dec 2026)

Fauzan, 3 Dec 2026: "Why there is only 3 type of pay for guard?"; "We have a lot of ways and formula. Some guard working
8 hours shift, some 11, many more"; "We have shift for 13 14 16 19". Decision cards "Yes, build all six" and "Allow
penalties". Source only. Guard pay stays trial-only in production (Prima runs side by side from January 2027; JA pays).

## JA's salary file, line by line

JA Monthly Salary Type 2 keeps each pay line on its own (`payLines` on the salary summary): fixed OT (FOT), daily pay,
basic, normal OT and fixed hour pay (OTP), extra OT, off-day pay (ODP), public holiday pay (PHP), 31st-day pay (31P),
allowances (ADE, OA), advances, deductions (DED, ABD). The guard-by-guard check shows each line beside Prima's.

## 1. A pay formula keeps its pay method and engine settings

Pay formulas > the formula form has the pay method (count days, roster hybrid, hourly) and the roster engine settings:
fixed OT base and its rounding, normal working days a month (22, 24, 26), how a part month is paid, rest-day pay base and
multiplier, hourly rate. They are kept on save, also when a formula is made from Pay learnt from JA. What the engine
cannot pay is refused (a fixed OT base with no amount, an hourly site with no rate).

## 2. A post takes any shift length

Sites > post > Shift pattern "Own hours": the hours of each shift (1 to 24: 8, 11, 13, 14, 16, 19 ...), the shifts a
day (shifts x hours at most 24), the rest inside each shift (0 to 3.5 hours) and the first start. Man-hours, the
deployment proposal and the contract's site posts use these hours. JA roster uploads and clocking files take duties
up to 24 hours; over 12 hours is a flag, never a block (guards are exempt, 5 and 13 Nov 2026).

## 3. A roster takes any number of shifts a day

Guard roster > Coverage and breaks: shifts D (day), N (night) or the site's own codes (M, A, S1 ...), each with its
times and posts, up to 8 a day: 3 x 8 hours, split shifts. A duty on the site's own shift carries its code; the
checker counts each shift and names it ("1 shift A post(s) not covered"); the auto-roster fills every shift, and the
OM can keep a guard on any shift's team.

## 4. A formula for a post or for one guard

Pay formulas > where a formula is used: the whole group, a region, a company, a site, a post, or one guard (by staff
number). The narrowest wins: the guard, then the post, the site, the company, the region, the group. Each choice keeps
its from-month, so a guard's own shift terms are a dated history. Set by the ACT Director (or the CEO) with a reason.
Needs module `db/modules/pay-formula-scopes-v1.sql` (widens the scope check; not on the release list).

## 5. Prima's own pay items

A formula can carry fixed OT hours a month, a daily rate (daily-rated guards), fixed hour pay for non-Malaysian guards
and 31st-day pay; each shows as its own line on the guard pay run. Penalties (card "Allow penalties", rule
GUARD-PENALTY): a penalty line is taken only against the guard's own decided discipline record with its signed letter,
never while an appeal is open, one per record, inside the 50% deduction limit, and always carries a labour law flag for
the CEO (EA s.24 allows no penalty deductions; RBA and IWAY clients audit fines).

## 6. RM200 medical ledger and billing by weekday

Foreign workers > Medical RM200 (rule FW-MEDICAL): FWM, the OM or the company office records a clinic visit with its
receipt (receipts only, no diagnosis kept); FWM or HR approves or refuses with a comment, never their own line; the
approved part is capped at what is left of the worker's RM200 for the calendar year and the rest is not reimbursed.
Needs module `db/modules/fw-medical-v1.sql` (not on the release list).

Contracts > posts (Methods 1 and 3): hours by weekday (Sunday first, for example `0 12 12 12 12 12 5`) and "only these
days" (a school calendar). Method 3 and selected days bill the actual dates; Method 1 bills the week's hours / 7 x 30.5.

## Public holidays by state (Fauzan, 4 Dec 2026)

"Only sarawak different. Sabah same as semenanjung." Rule PAY-PUBLIC-HOLIDAYS: peninsular guards exactly 11 (EA
s.60D). Sarawak at least 18, six fixed including Sarawak Independence Day on 22 July (JTK Sarawak leaflet on the
Sarawak Labour Ordinance, Cap. 76), plus extra days the state declares. Sabah at least 15, five fixed (Act A1753, s.31
amending Sabah Labour Ordinance s.103(1)(a) from fourteen to fifteen); confirmed on the decision card "15 for Sabah,
as the Act says" (4 Dec 2026).
