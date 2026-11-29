# Site profit and loss (and the base for the OM allowance)

Fauzan, 27 Nov 2026: "A proper pnl for site. To calculate om elaunce".

Prima already worked an estimated profit per site inside the Operations monitors and Finance's "Profit per site"
(F2). This adds a proper statement per site per month, the totals for each Operations Manager (OM), and a month close
so the figures stop moving before any allowance is worked out. Prima monitors only: SQL Account stays the book of
record.

## The statement (per site, per month)

| Part | What is in it |
| --- | --- |
| Income | The invoice for the month (or the contract value when no invoice is recorded yet), less the 8% SST inside the invoice when the company is SST-registered (Fauzan, 28 Nov 2026: "Sst is 8% from billing in Malaysia"; the contract value used before an invoice is recorded is already before SST), less client deductions and penalties (credit notes) Finance records. Income is before SST (Model 4B) |
| Direct costs | Guard pay (without supervisors and patrol officers), additional payroll cash, employer EPF/SOCSO/EIS and levy, hostel, Goodwill items, shared costs per guard (uniform, equipment, foreign-guard transport), and site expenses Finance records (repairs, supplies, transport, equipment, other) |
| Gross profit | Net income less direct costs |
| Site overhead | The operations company's management fee and other group companies' fees (where the FD or the CEO put them in site profit), plus overhead Prima works out itself (below). Finance entries of the same kinds fill a line Prima cannot work out, or correct it |
| Net site profit | Gross profit less site overhead, before any team award, with the margin % (Model 4B "N") |


**Every cost from the record where it is entered once** (Fauzan, 28 Nov 2026: "capture all cost of site ... from
uniform to hostel, claim, salary, om itself"; "Use system wide data ... click once and all places will get the exact
number"). Each is shared to the sites by the person's hours there:

- Staff claims (travel, mileage, medical and others) approved for people who worked at the site; the OM's own approved
  claims go into site overhead, shared like the OM's pay.
- Training the company paid for (staff training records with a cost).
- Uniforms the company's own store issued, at the store's unit cost. A company whose store has recorded priced uniform
  issues in the last 12 months is charged what it issued instead of the FD's flat uniform rate.
- The foreign worker cost FWM charges the host company each month (approved, billed or paid charges).
- The foreign worker levy FWM recorded on the work permit renewal (instead of the rule's RM1,850 a year when recorded).
- Insurance premiums of the company's policies in force, a twelfth a month: foreign worker hospitalisation over the
  foreign guards; group hospitalisation, personal accident, public liability, professional indemnity, fidelity and
  armed service over everyone who worked at the company's sites. Office, vehicle and cash-in-transit policies are not
  site costs.

Guard pay is what the JA Group app actually paid (gross) for guards whose month JA has sent, shared by their hours at
the site over all their hours; other guards are estimated from basic pay and the hours clocked, as before. The
statement says which.

A site is **complete** only when nothing is missing (contract or invoice, attendance, pay, fees, cost rates, every
overhead line) and the month is invoiced. Unknown is never shown as zero or as fine.

### Overhead Prima works out itself (Fauzan, 28 Nov 2026)

Fauzan, 28 Nov 2026: "Make sure the system automatically calculate all the amount" (and chose "Fix 1-5, rounding,
automate" after the review of this PR).

| Line | How Prima works it out | When Prima cannot |
| --- | --- | --- |
| OM pay (allocated) | The OM's month in Prima's staff payroll (gross plus employer EPF, SOCSO, EIS, HRD levy and other employer parts), shared over every site the OM covered (in any company) by the guard-hours clocked there times the days covered | Unknown, so the site is incomplete, until Finance enters it (kind "OM pay"), for example while staff are still paid the old way |
| Supervisor and patrol officer pay (at this site) | Their pay for the hours they clocked at the site, moved out of guard pay | Always known |
| Vehicles and travel | The fuel each OM put in group vehicles (fuel records), shared the same way as OM pay; other vehicle costs as Finance entries | Always known |
| HQ administration, bad debt provision, financing | The FD's rates, percent of the site's income before SST, in force for the quarter | Unknown until the FD sets them |

**FD rates per quarter.** The FD or the CEO sets the three rates from the start of a quarter (January, April, July,
October). A quarter's rates are locked once it starts (Model 4B: cost drivers locked at quarter start): a change runs
from the next quarter, unless none was set for the running quarter yet. Every set is audited.

## Who does what

- **Finance** (the company's Finance team, the FD, the CEO) records client deductions and site expenses for a site and
  month, each with the SQL Account reference and a reason. Entries are never edited: a mistake is undone with a
  reversing entry, also with a reason. Every entry is audited.
- **The FD or the CEO** closes a company's month once it is over. Closing freezes every site's statement as it stands;
  later entries for that month are refused. **Only the CEO** reopens a closed month, with a reason.
- **Operations Managers** see their own sites and their own totals. Regional OMs, the OGM, the Operations Director, the
  COO and group leaders see the OMs and sites in their line. OMs cannot record or change any figure that feeds their
  own allowance.

## OM totals

For each OM: sites covered (their own site list, or every site in their area's states on their side), complete sites,
sites at a loss, sites shared with another OM, income, net profit and margin, the "firm so far" profit of complete
sites, and whether the month is ready (every site complete and closed).

## Team award (OM allowance), Model 4B

Fauzan chose "Percent of net site profit" (27 Nov 2026) and sent the Model 4B papers (Team Commission Masterplan 4B
v2.0, Framework and Financial Model, 25 Nov 2026). Rules `TEAM-COMMISSION` (Policy) and `TEAM-COMMISSION-PROPOSED`
(Unverified, still to confirm) in `packages/core/src/rules.ts`; calculator in `packages/core/src/team-commission.ts`.

- One pool per site and month, on private and government sites. Branch-partner (JV, Model A or C with a signed
  agreement) sites are out of scope.
- **Government sites** (Fauzan, 28 Nov 2026: "Ready the system for gov operations also. With marketing department also
  get a cut of it"; decision card "Shared by the whole department"; "Gov marketing get 3 month of it only. And
  operation get half percent from what private sector get"; rule `TEAM-COMMISSION`, `government`):
  - Same gates (gross over 20%, net over 10%) and split, but half the private rate: 1%, 2%, 3%, 4% or 5% of net site
    profit.
  - The OGM (or the Deputy OGM), the COO or the CEO records the checks; the Operations Director does not.
  - A site whose client came from a won Marketing desk tender in the company's name: the 20% marketing share goes to
    the whole Marketing department (Manager, Deputy and Tender Executives), equally, whoever worked the bid. Prima
    suggests it; the OGM, COO or CEO gives it with a reason ("Give the credit to the Marketing department"). Each month
    it is shared by the Marketing staff whose accounts were open that month, frozen when Finance closes the month.
  - The marketing credit on a government site runs 3 service months from the first contract, not 12.
  - Reading taken: "half percent" halves the whole pool rate, so Marketing's 20% is of the halved pool.
- Gates on the exact figures: gross margin strictly over 20%, net margin before the award strictly over 10%; loss or
  incomplete P&L pays nothing.
- Rate by net margin (private sites; government sites half): over 10% to under 12% = 2%, 12-14% = 4%, 14-16% = 6%, 16-18% = 8%, 18% and over = 10% of net
  site profit, rounded down to the cent. The rate is lowered until the company keeps strictly more than 10% after the
  award and the 15% employer cost reserve; if none fits, zero.
- Split: with a marketing credit 20/40/24/16 (marketing, OM, supervisors, patrol officers); without 0/50/30/20.
  Until a credit is recorded for a site (below), it uses 0/50/30/20.
- People: the OM(s) who covered the site in the month and the supervisors and patrol officers who clocked hours there.
  An OM covers a site on the days their access to its company was in force and their account was open, so an OM who
  takes over on 1 November does not cover October, and an OM who left keeps the days they covered. By default OMs
  share the OM pool by those days (equal when both covered the whole month) and supervisors and patrol officers by
  their hours at the site. A vacant role and cent rounding stay with the company. An OM's site list and states are
  set when the account is made; a change after that is a new access line with its own dates.
- All the gates and tiers are compared in whole cents and whole basis points, so a margin of exactly 14.00% reaches the
  14% tier.
- **Set duty weights** (Fauzan, 27 Nov 2026: "set weight"): the COO, the Operations Director or the CEO can set
  weights for a site's team, with a reason, from a month until changed. A role with set weights uses them, and anyone
  in that role left out gets no share (the screen names them); a role without set weights keeps the default. Saving
  with every box empty goes back to the defaults. The weights are frozen with the team when Finance closes the month.
- The checks before an award is released (Fauzan, 27 Nov 2026: "Yes proceed"), each with a reason and audited:
  - **Who brought in the client**: the COO, the Operations Director or the CEO names the originators (OMs,
    supervisors or patrol officers, with weights). Prima suggests the owner of the client's won sales lead. The credit
    needs a won sales lead or tender on the client's record, and runs 12 service months from the start of the first
    contract the site ever had (not a typed month, and renewals do not restart it); then the split goes back to
    0/50/30/20. HQ leaders cannot be originators and nobody records their own credit.
  - **Site KPI**: Prima proposes the six parts from its own records (coverage 30 from clocked against contracted
    hours; client service 20 from the share of the month's complaints resolved; retention 10 from whether a renewal is
    open when the contract ends within 90 days, in full when nothing is due; cost 10 from net margin against the FD's
    target; collection support 10 from the client's overdue days, full at 30 or less and none from 90). Patrols 20 are
    in the JA Group app, so that part is entered. The COO, the Operations Director or the CEO confirms or changes the
    proposal with a reason (rule TEAM-COMMISSION-PROPOSED, still to confirm). Under 80/100 = no award that month. The
    OM of the site cannot score it.
  - **Invoice fully paid**: worked out from Finance's own records: the month's SQL Account invoices Finance recorded
    for the site's contracts against the money in Finance allocated to those invoice numbers and someone else
    checked (paid, part paid or not paid). Finance records it by hand, with the receipt reference, only when no
    invoice is recorded in Finance; a hand record never overrides a part payment Prima can see.
- **The team is frozen with the figures.** Closing a month also freezes each site's team award base: the OMs who
  covered the site that month (with their days), the supervisors and patrol officers with their hours there, the
  sector, the branch agreement in force in the month, the duty weights, the marketing credit and the site KPI. After the
  close nobody can score the month's KPI or set its weights, and a later credit does not move it. If OM B takes over in October, September's award stays with OM A; the screen notes
  that today's cover differs. The only correction is the CEO reopening the month with a reason and Finance closing it
  again (both audited; the close record names the OMs frozen). An OM frozen on a closed month cannot score its KPI.
  An open month is worked live from that month's attendance and the branch agreement in force in the month.
- Status per site: out of scope, no award, not eligible (KPI under 80), **held** (month not closed, KPI not scored, or
  invoice not paid) or **ready** (all checks passed). Ready does not pay: nothing goes to payroll from Prima.
- An OM sees only their own name and amount in each site's split (and in the marketing credit); Finance and leaders see all.
- A site out of scope or with a KPI under 80 shows no amounts and adds nothing to an OM's total.

## Controls against cost bloating (Fauzan, 28 Nov 2026)

Fauzan: "One flaw of the plan is that, some om will bloated the cost earlier to make sure profit stay in range and they
take bloated cost for them". He chose "Build all six" on the decision card. The numbers are proposals in rule
`TEAM-COMMISSION-PROPOSED`, `controls` (Unverified). An OM never types a P&L amount; these controls are for the costs
an OM drives (overtime, fuel, repairs, purchases).

1. **Cost spike flags.** When Finance closes a month, Prima freezes each site's flags:
   - a cost line more than 20% and RM500 above its average over the site's last 3 closed months;
   - a direct cost line per clocked guard-hour more than 20% above the median of the other sites of the same side that
     month (at least 3), by more than RM500;
   - guard hours clocked more than 20% over the hours the contract asks for.
   Group fees, the FD's rates, OM pay from payroll and employer statutory are not compared. A flag holds the award
   until the COO, the head of the side (the OGM or the Operations Director) or the CEO clears the month's flags with a
   reason (`POST /api/site-pnl/cost-clear`). An OM of the site cannot clear them and does not see them.
2. **No dumping.** A Finance entry for repairs, supplies, equipment or other site cost over RM2,000 is spread evenly
   over 12 months from its month (the last month takes the cents left over).
3. **OM's own fuel.** An OM whose own fuel per site-day is more than 20% above the median of the other OMs of the side
   (at least 3), by more than RM300 in the month, flags every site they covered. Staff claims are not in the site P&L on
   this branch.
4. **Purchase order.** A Finance entry for repairs, supplies, equipment or other site cost needs a Procurement purchase
   order of the company with goods received, and the entries on one order never add up to more than it.
5. **ACT checks.** At the close Prima picks the sites ACT checks: every flagged site and 5% of the others (at least
   one), at random. ACT reads every site's P&L and records its check of a closed month (`POST /api/site-pnl/act-check`):
   clear, or costs bloated by an amount.
6. **Recovery.** A bloated finding names the people (by default the site's OMs at the close). Each one's award on the
   site that month is recovered from their later awards in the company. Each close takes what it can, frozen with the
   close. They get no award on the site for 3 months from the month of the finding, and their share stays with the
   company. Nothing is taken from salary. Counsel must check the recovery wording before any payout.

The module `db/modules/site-pnl-v1.sql` now allows the two new check kinds (`cost_clear`, `act_check`). It is not on
the release list and has not been installed; if it was, its kind check needs updating.

## Screens

- Finance > Sites tab: "Site profit and loss" below "Profit per site".
- Operations home: "Site profit and loss" below the government and private monitors.

API: `GET /site-pnl?month=YYYY-MM`, `POST /site-pnl/entry`, `POST /site-pnl/close` (with `reopen: true` for the CEO), `POST /site-pnl/team-mark` (credit, kpi, collection or weights), `POST /site-pnl/overhead-rates` (the FD or the CEO).

Still open (review of 28 Nov 2026, not part of the approved fixes): patrol officers and supervisors get a share only
when they clock in at the site (patrol visits from the JA app are not counted yet); set weights naming someone with no
hours at the site are ignored; the employer cost uses the 15% planning reserve, not the exact payroll amount; there is
no own statement or appeal for supervisors and patrol officers.

## Database module

`db/modules/site-pnl-v1.sql` (not on the release list): three append-only tables behind the company wall,
`prima.site_pnl_entries`, `prima.site_pnl_closes` and `prima.site_team_marks` (SELECT and INSERT only). Until it is installed the statements
and OM totals still show, worked live, but entries and month close say "not installed".

## Award gates and measures against gaming (Fauzan, 28 Nov 2026)

Fauzan asked "So what flaw of our plan?. Do research is this the best way to improve profitability. Find any way anyone can try to fools the system". He chose "All 7 incl. improvement" on the review (doc MQW6HotZW7VN7vXrtTv2NE). The settings are in rule TEAM-COMMISSION-PROPOSED, `guards`. They are proposals still to confirm.

| Measure | What Prima does |
| --- | --- |
| Coverage gate (G1, G2) | No award when face-verified clocked hours are under 95% of contracted hours. A clock-in counts only with a photo and none of these flags: no photo, face not matched, no liveness, no face enrolment. A fixed-fee contract counts its posts' hours. |
| Hold gates (G4, G5, G9, G10, G11) | The award is held while any of these is true: more than 10% of the hours have no roster shift at the site; guard pay is still an estimate because JA has not sent the month; cash payroll is awaiting evidence; a guard past their first year has no CSG; group accident or public liability insurance is not in force, or foreign worker hospitalisation is not in force where foreign guards worked; the client's signed monthly slip is missing. |
| Shared contracts (G3) | A contract or invoice for several sites is split by each site's contracted posts (guards x hours a day), not by hours clocked. It is split equally when the contract names no posts. |
| Late changes (G6, G8, G14) | Closed months are also worked live. If live net profit is more than RM1 below the close, the award is held and worked on the lower figure until the CEO reopens and closes the month again. A month can be closed only from the 10th of the next month. |
| KPI (F4, G12) | Cost control is now hours clocked over the contract: full marks at 2% or less, none from 10%. Client service scores 0 without the client's slip, and a slip with complaints counts as an unresolved complaint. A patrol score needs the JA patrol report reference. A duty weights change for the month is flagged at the close, and the person who set it cannot clear it. |
| Rolling 3 months (F2) | The gates and the rate use this month with the site's earlier closed complete months, 3 months in all. The rate runs on a straight line between the tiers (2% at 10% up to 10% at 18%). |
| Pay on improvement (F1) | The rate is paid on net profit above the site's own baseline. The baseline is its net margin over its last 12 closed months, with at least 3 needed. It is never under the 10% gate, which is also the baseline until the site has 3 closed months. The retained floor still applies. |
| Profit-lever board | Shows, per OM and per site: unbilled hours and their cost, overtime hours, contracts ending within 180 days, client overdue days and guards who left. Also shows each company's guard turnover over 12 months. |

Not checked yet, because Prima holds no data for them: whether uniforms meet the contract, and whether a renewal has a wage-rise clause (the board lists renewals due).

## Model 4B hold (register of 28 Nov 2026)

Fauzan sent the "Model 4B Remediation and Control Verification Register" (28 Nov 2026): no new live Model 4B
commission approvals or payments until all P1 controls are designed, tested, independently verified by Internal Audit
and released in writing. Prima's mapping of the 21 risks is in
`/mnt/project-files/site-pnl/Model_4B_Register_Prima_mapping_2026-11-28.xlsx`.

- The hold is **on by default**. While it is on, every award that passes its own checks stays **held** with the reason
  "Model 4B is on hold"; nothing reaches **ready**.
- **ACT** records that it tested the controls, with its test report reference and a reason (release gate GATE-03).
- **Only the CEO** lifts the hold, with the reference of the written authorisation and a reason (GATE-08), only after
  ACT's verification and never on a verification they recorded themselves.
- The CEO, ACT, the FD or the COO can put the hold back on at any time; ACT must then verify again before a new lift.
- The steps are append-only rows in `site_team_marks` on the group row (company `pwvsb`, site `model-4b`, kind `hold`)
  and audited. A person who cannot read the group row sees the hold as on.
- API: `POST /api/site-pnl/model-4b-hold` with `{ step: 'act_verified' | 'lift' | 'impose', ref, reason }`.

## Register gaps closed (28 Nov 2026)

- **G13 lead before quote.** A marketing credit from a sales lead needs the lead won and registered before the first
  contract of the site started and before any quotation to the client (matched by the client's or prospect's name).
  Crediting someone other than the lead owner needs a reason of at least 30 characters, and the credit is marked.
- **G14 outstanding costs at the close.** The close lists Procurement purchase orders received in the month but not
  fully entered on a site, and site statements still incomplete. The FD or the CEO ticks that they checked them and
  gives a reason of at least 30 characters; the list is frozen with the close.
- **G2 attendance spot checks.** At the close 10% of the company's sites (at least one) are picked at random (rule
  TEAM-COMMISSION-PROPOSED `guards.spotCheckPct`, Unverified). A picked site's award waits for ACT's spot check (the
  day, the guards rostered and seen, the report reference). Fewer guards seen than rostered: no award that month.
  API `POST /api/site-pnl/spot-check`. Module site-pnl-v1 allows the kinds `hold` and `spot_check`.
- **G10 cash payroll.** Cash paid at a site and still awaiting evidence leaves the statement incomplete, so the site
  pays no award that month (test added).
- **F3/G11 minimum training.** Fauzan, 28 Nov 2026: "Minimum is csg. Arm handling and csg for arm guard". Every guard
  needs CSG (within the first year, as before). On an armed site each guard who worked there also needs a police
  firearm permit in force (not suspended or cancelled) and arms handling (range practice) not yet due at the month end;
  otherwise the award is held and the guards are named. No equipment minimum is set.
