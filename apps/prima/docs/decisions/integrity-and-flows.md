# Integrity checks and workflow gaps: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Integrity checks (Fauzan, 28 Nov 2026)

The recheck "ways to fool Prima" (decision card "All three batches") is in code, source only (`docs/INTEGRITY_CHECKS.md`). It covers:
- the bank result file matched against the approved pay;
- no two people on one salary account;
- the HR Director's real-person check before a first salary;
- the client slip callbacks by the company manager (the COO when the manager uploaded the slip);
- money posts that wait for a second of the CoS, DCoS or CEO;
- the weekly "done as the CEO" list;
- the proof-of-life sample, clock photo spot checks and the office code for the day;
- exit clearance before final pay;
- overpayment recovery, client price revisions and the 90-day access review;
- discounts over 10% entered only by the Asset Director;
- signed supplier COI/ABC forms;
- flag-only ACT lists.

Extra site hours stay with the OD or OGM on their own lines, with no second approval; ACT gets a flag list only. Numbers are in rule INTEGRITY-CHECKS (Policy, confirmed by Fauzan 28 Nov 2026). Every hook is skipped until module `db/modules/integrity-v1.sql` runs (not on the release list). T16, W7, W8 and W9 were built later (flow gaps batch 5).

## Flow gaps: the way back and the hand-offs (Fauzan, 28 Nov 2026)

"Find all the gap in system wide app. What flow should have"; decision card "All 9 gaps". Source only, described in
`docs/FLOW_GAPS.md`: withdraw, cancel or cut short leave; arrears and bank-rejected pay after payday (paid in the next
run, not an off-cycle run); send back, withdraw and cancel on claims, purchases, IT access and flexible hours; won tender
or accepted quotation becomes the contract (COO confirms a price more than 1% below; rule FLOW-HANDOFFS); serious cases
to insurance and client loss claims (guard recovery only with signed consent, Prima never changes pay); supplier returns
(no payment while a return is open); the yearly pay review (HR, HR Director, Vice Chairman consent, increments to basic
pay, bonus in the month's payroll; module `db/modules/pay-review-v1.sql`, not on the release list); company status set
by the CEO (paused, closing or closed takes no new work; closing checklist); cancelling an armed job before it starts.
Batch 4 (29 Nov 2026, no module): withdraw or cancel a trip, withdraw an office request or an arms request before
approval, reopen a client complaint the client says is not fixed, shifts after a contract's last day come off the roster
when it ends, and a hired applicant is linked to the staff record HR added.
Batch 5 (29 Nov 2026, module `db/modules/five-gaps-v1.sql`, not on the release list; rule FIVE-GAPS): a company or
department head names who acts for them for up to 30 days (the acting person holds the head's job for those dates,
never their own work); purchases split to stay under the CEO's limit go to the full chain; the CoS sets mandatory leave
for money posts; a keys register; lost and found with a photo and the owner's signed slip.

## Workflow audit fixes (Fauzan, 1 Dec 2026)

"Do audit like what shahirah have done. On all workflow type"; decision card "All five in order"; "Test as all type of
staff doing all type of things"; "Make sure we dont loose the reason it was build in the first place". Five batches, one
pull request each, each tested in the browser as every staff kind it touches and listing what each flow keeps
(`docs/WORKFLOW_AUDIT_FIXES.md`). The Vice Chairman and the Chairman never use Prima or Teams: HR or the CoS records
their consent. Batch 1 (no module): Restock all low items in one purchase for Procurement, and the client invoice
amount filled from the contracts or the last invoice (`packages/core/src/fill-in.ts`).
Batch 2 (no module): HR monitor > Leavers shows one case per leaver read from each part's own flow (`leaver-case.ts`),
and HR monitor > Board answers to record lists every step waiting for the VC or the Chairman; the CoS, the DCoS or the
HR Administrator records how and when the answer came with proof, never someone who took an earlier step
(`board-answer.ts`, `recordBoardAnswer`).
Batch 3 (no module): office supplies drafts go to Procurement ("Buy through Procurement", preparer only;
utilities and rent stay office requests), and the OM's uniform request counts pieces waiting on open site supplies.
Batch 4 (no module): only unpaid staff leave goes to the VC (rule LEAVE-VC-SCOPE, Policy; Fauzan, 2 Dec 2026 "Yes";
the CEO can send all leave again in the app), guard leave stops at the company head (rule LEAVE-ESCALATE-TOP, Policy;
"yes stop at company head"), and ACT checks only the parts of a department report a person wrote. Batch 5: nothing new (library papers in bids came with the tender bot; item register and meetings
already there). Repair/disposal flows and tenancies kept separate on purpose.

## Lost-features check (12 Dec 2026)

Fauzan, 12 Dec 2026: "Check back all features we created from before... Find anything lost or bundled together
wrongfully like happen with cleaner." Nothing was deleted; four things were fixed after his card "F1, F2, F3 and F4":
- F1: "Buy through Procurement" on an office request let an executive skip the company head (Finance study D1, 23 Nov)
  and the CoS. An executive's request now goes to the company head to agree (with a reason) before Procurement raises the
  purchase; the head's own request moves straight away. Procurement's own approvals are unchanged.
- F2: the menu search also finds a screen by everyday BM/English words and by the workflows run on it
  (`apps/web/src/nav-words.ts`, `scripts/nav-search-words.cjs`). Who sees which screen is unchanged.
- F3: workflow OPS-6 is the cleaning plan only; the guard contract terms are OPS-16 (Guard duty plans).
- F4: IT looks up guards across the whole group by name or staff number (module it-guard-names-v1, off the release list).
- Kept as built (Fauzan, 12 Dec 2026 "Q1. Its ok Q2. Its ok"): wage cash is given by the CEO only, and guard leave
  escalation stops at the Operations Director or OGM.
