# Workflow audit fixes (Fauzan, 1 December 2026)

Fauzan, 1 Dec 2026: "Do audit like what shahirah have done. On all workflow type. Like in inventory or procurement.
Minimize redundancy and easier to use. Us bot or ai to when needed"; decision card "All five in order"; "Test as all
type of staff doing all type of things. Make sure a correct button are there"; "Make sure we dont loose the reason it
was build in the first place. Essence of it must be there". The audit (198 workflows, main 94ea3a7) is the Claude Doc
"Prima workflow audit: less re-keying, easier steps". Each batch is source only until the CEO says merge.

Standing answers: the Vice Chairman and the Chairman will not use Prima or Teams; their consent is given to HR or the
Chief of Staff, who record it ("Vc will not use team or prima. Just consent given to hr or cos"; "Same with chairman").

## Batch 1: Let Prima fill it

Plain rules, no AI, no module, nothing saved or sent by itself.

| Fix | What changed | What is kept (why it was built) |
| --- | --- | --- |
| B6 Restock all | Procurement (the Inventory Manager and the executive) gets a Restock part on Purchases and Store: every item at or below its reorder level, per company, goes into one purchase form with the suggested quantity (usage and lead time, else up to Max) and the price from the item's cost or its last purchase line. Items already in an open purchase are left out and show "Already in PR-…". | Nothing is bought by itself. The purchase still needs 3 quotes, the online price check, the Inventory Manager's check and the COO and CEO approvals (rule PUR, 23 Nov 2026). Storekeepers, company staff and leaders do not get the button: the requester never approves and an approver never receives. |
| A4 Invoice amount | The company's invoice form for last month shows Prima's amount: the sum of the client's contracts' monthly amounts when every one is fixed (a fixed fee, or contracted hours times the rate), else the last invoice's amount to check against the hours. Use RM… puts it in the box. | The person still types or accepts the amount and attaches the proof of each way it was sent. The invoice still waits for the client's signed slip or the COO's go (audit fix 2, 1 Dec 2026). Part months and hour-billed contracts are never guessed from the contract. |

Found already built while building (no change): receiving opens with the ordered quantities filled and the three-way
match runs by itself when Finance enters the invoice (B5); IT's From HR list shows each joiner approved in Accounts and
Access with the checklist ready to start (H4). Papers from the company paper library (A3) moves to batch 5, since the
library needs module company-papers-v1.

Browser check (demo build, synthetic data): the Inventory Manager and the Procurement executive see Restock (3
companies), raise one purchase of 6 items from it, and the company drops off the list; both storekeepers, the company
manager, an admin executive, the COO and an OM do not see it. The company manager, the admin executive and the OM see
the invoice form; in the demo every client's November invoice is already recorded, so no amount shows there (the rule
is covered by `packages/core/test/fill-in.test.ts`).

## Batch 2: One leaver case, and the board's answers recorded by HR or the CoS

No module, no switch. Nothing is done from the leaver case; every board answer still runs through its own flow.

| Fix | What changed | What is kept (why it was built) |
| --- | --- | --- |
| H5 Leaver case | HR monitor > Leavers: one line per office person leaving (last day in the last 120 days or ahead), with each part read from where it is done: notice and last day, the post handover (when Train my team is installed), company items, Accounts and Access, IT's leave checklist, exit clearance and final pay. Each part opens its own screen. HR gets one Home line for leavers whose last day is within 14 days with parts open. | Each part keeps its owner and rules: HR records the leaving, IT closes access, the storekeeper takes items back, exit clearance still blocks final pay (integrity checks), the new holder still confirms the handover. Nothing is ticked from the case. |
| H1 and the Chairman: board answers | HR monitor > Board answers to record: every step waiting for the Vice Chairman or the Chairman, in one list for the Chief of Staff, the Deputy and the HR Administrator. Tick the steps one answer covers, say how (message, call, meeting, letter) and the day, write what was said, upload the screenshot or letter (needed for a message or letter). Each step shows "The Vice Chairman (recorded by …, call on …)". Covered: staff promotions, transfers and secondments (VC), successions (Chairman), Asset Management awards (VC) and variation orders (Chairman), rental home new tenants and money changes to an agreement (Chairman or VC), rental repairs over the limit and repair panels (VC), office repairs and disposals (VC). Recorders get a Home line. | The board member's consent is still a separate step after the approvers. Whoever raised the item or took an earlier step cannot record the answer (so two people still stand behind it), the answer cannot be dated before the step before it or in the future, and a step where the board member could only consent has no "Said no" (the Asset Director turns it down instead). Asset Management steps show only to the CoS and the Deputy (HR has no Asset Management access). Leave and pay answers keep their own recording lines (B1, 23 Nov 2026). The VC Consent list idea was dropped ("Vc will not use team or prima"). |

Browser check (demo build, synthetic data): with a promotion approved by the Deputy (as HR Director) and the CEO, the
Chief of Staff sees "1 step waiting for the Chairman or the Vice Chairman" on Home and the step in Board answers to
record, records a call and the list empties; the HR Administrator (who prepared it) and the Deputy see it marked
"someone else records it" with no tick box; the CEO and the Vice Chairman do not see the list. Leavers shows for the
CoS, the Deputy, HR and the CEO, and not for the Vice Chairman.

## Batch 3: One way to buy

No module, no switch.

| Fix | What changed | What is kept (why it was built) |
| --- | --- | --- |
| B1 Office supplies through Procurement | A draft or returned office request for supplies has "Buy through Procurement" next to Submit. Only the person who prepared it can press it: Prima raises an office purchase in Procurement with the same lines (quantity 1, the amount as the unit price) and takes the office request out with the reason "Moved to Procurement as PR-…". | Utilities and rent stay office requests (company manager, CoS, COO, 26 Oct 2026). A request already sent for approval is not moved. The purchase gets 3 quotes, the online price check and the COO and CEO approvals like any other. The office request is kept on record. |
| B4 One uniform allowance | The OM's uniform request now counts the pieces of the same item already waiting for the guard on any open site supplies request, at any site, against the 12-month allowance. | Both doors stay: the OM's uniform request for one guard, and the site supplies request for a site. The allowance numbers do not change. |

Kept separate on purpose (no change): one repair or disposal flow for IT, office, hostel and rental items (B2, A1).
Each has its own owner and legal steps: IT wipes data before a device goes, the store needs a witness, office items
follow the Asset Director and Vice Chairman ladder, hostels the OD or OGM. Merging them would drop those steps.

## Batch 4: Lighter approvals, still owner's choice

Fauzan, 2 Dec 2026 ("2. Yes and yes stop at company head"): only unpaid staff leave goes to the Vice Chairman (rule
LEAVE-VC-SCOPE, Policy) and guard leave stops at the company head (rule LEAVE-ESCALATE-TOP, Policy). The table below is
the batch as built on 1 Dec, when both defaults kept the old behaviour.

New limits keep today's behaviour until the CEO changes them (Fauzan, 1 Dec 2026: "Proceed to do all"; the values are
proposals, Unverified).

| Fix | What changed | What is kept (why it was built) |
| --- | --- | --- |
| H3 VC on staff leave | Approval limits > Vice Chairman on staff leave can now send only unpaid leave to the Vice Chairman ("Only unpaid leave to the Vice Chairman"), or all leave as now. Default: all. | The CEO switches it, with a reason. HR still records the VC's answer. |
| O1 Guard leave ladder top | Rule LEAVE-ESCALATE-TOP (Unverified, default CEO): the highest rung an unanswered guard leave climbs to. Set to the company head or the COO, it stops there and shows "(waiting N hours)". | The OM still decides first; the ladder still climbs every 12 hours up to the top. With the default nothing changes. |
| O2 ACT checks only what people wrote | A department's monthly report shows which parts Prima filled from records and which a person wrote or added; ACT checks only the second kind. | ACT still checks every department report; parts from records are Prima's own numbers. |

Found already built (no change): the CEO's Approval limits end a staff claim within the claim limit at HR and the head
(H2).

## Batch 5: Use what is already there

Nothing new to build: every item was already in Prima when checked on 1 Dec 2026.

- A3 papers from the company library in a bid: built by the tender bot (main a95838e, "Or a paper from the company
  library" on each bid file; the paper is pointed to, not stored again, and the technical part is still scanned for
  the company name). Needs module company-papers-v1.
- B3 one item register: My items and the item register (6 Nov 2026). The old lists keep their own rows until a
  migration moves them.
- O3 meetings: toolbox and monthly meetings are kinds on the Meetings screen, and My actions lists the actions from
  every meeting.

Kept separate on purpose: rental homes and office tenancies (A2) have different owners (Asset Management and the
company), bills and agreements.
