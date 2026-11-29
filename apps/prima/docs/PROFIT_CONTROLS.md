# Profit controls

Fauzan, 28 Nov 2026, on the study "Making Prima secure group profit": "1. Ok 2. Ok 3. Ok 4. Ok but add also make sure staff dont put extra hours than what client wanted to be billed", "5. Yes".

Prima already measured profit (site P&L, costs from records entered once, the OM award on improvement). These controls make a person decide when profit goes wrong. Values are rule `PROFIT-CONTROLS` in `packages/core/src/rules.ts`; the workings are `packages/core/src/profit-controls.ts`; the page is the **Profit controls** panel (Finance sites tab, the Operations home, and the company page for the company manager).

| # | Control | What Prima does | Who acts |
| --- | --- | --- | --- |
| 1 | Live contract cost check | Every live contract is checked against today's minimum wage and statutory cost, on the coverage basis: a post of G guards for H hours a day needs G x ceil(H / 12) x 30.4 / 26 guards on the books, each costed as a quotation is (wage, overtime for the shift, EPF, SOCSO, EIS, uniform, equipment, hostel and transport for foreign guards). Price = RM per guard-hour x G x H x 30.4 (Method 2: contracted hours; fixed fee: the fee). Below cost, or under the 20% floor over the guards' cost, goes on the reprice list with the rise that reaches the floor. A wage or EPF change moves the cost at once. | The company manager proposes the rise; the CEO approves or returns it (never their own). The signed variation is then recorded in Contracts. |
| 2 | Renewal pricing | Renewals within 180 days show the margin now and the suggested rise. Renewing at the same price, or below the suggested rise, needs the CEO before the offer can go. | The company manager decides in Clients; the CEO approves the price. |
| 3 | Fix or exit | A site under its net target (the FD's target, else 10%) in each of the last 3 closed months needs a plan: reprice, change posts, cut overtime, cut other costs, or exit, with an owner and a due date within 3 months. The result is read from the 3 closed months after the plan. | The OM, the company manager, the Operations line, the COO or the CEO makes the plan; exit waits for the CEO, who may return any plan. |
| 4 | Extra hours | Hours above the contract are billed only on the client's signed extra work order (site, month, hours, RM an hour, signer, the signed paper). The Operations Director (private sites; the deputy or the COO covering) or the OGM (government sites) then sets the extra hours, up to what the client signed, with a reason; until then the order counts for nothing. A roster whose hours for a month pass the contract plus the set hours is not published. Hours worked above both show as "not ordered". The set hours worked go to Finance to invoice. | The company manager records the client's signed order (Fauzan, 28 Nov 2026: "Client comfirmation done by company manager who also deal with all client relations"); the OD or OGM sets the hours ("Extra site hours are set by od or ogm on its respective lines"); Finance records the invoice. |
| 5 | Collections | Private invoices recorded in Finance billing are aged from the due date (invoice date + 30 days) until a checked money-in allocation names the invoice. Steps by days overdue: reminder at 7, statement of account at 30, final letter at 60, and the CEO decides at 90 (stop the service, send to legal, or continue until a date). Days to collect per company. Government invoices stay with the government claims follow-up. | Finance records each step; the CEO decides at 90 days. |

## Limits

- The cost rates sit on the group Finance row, which the company wall shows to Finance and group leaders. On PostgreSQL a company manager or an OM sees "Rate not set" for the cost until that is opened to them (the same as the quotation cost check today); Finance and the CEO see the full check.
- Rosters that come from the JA Group app are records of what JA rostered and are not refused; the monthly "not ordered" hours still show them.
- The cost check counts guards' cost only (the same basis as quotations), not supervision, patrol or group fees; the site P&L carries those.
- No new database table: reprices are kept on the contract record, plans on the site record, extra work orders, collection steps and the CEO's overdue decision on the client account. The fix-or-exit check reads closed months, so it needs module `site-pnl-v1` installed.
- Nothing is merged, migrated or deployed by this change.

## Build 6: margin floor on quotations (Fauzan, 28 Nov 2026: "Yes proceed")

A quotation's margin over the guards' cost (the quotation cost check) is compared with a floor: the net target of 10%
(rule PROFIT-CONTROLS `bidFloorNetPct`) plus the FD's overhead rates in force (HQ administration, bad debt, financing).
Under the floor, only the CEO approves it, with a reason of at least 20 characters; the floor, the margin and the CEO's
reason are kept on the quotation (`marginFloor`) and shown to approvers on the tender board. A quotation that meets the
floor is approved by the company as before. A cost that cannot be checked yet (a rate not set) is shown, not stopped.
Tenders are priced through the company's quotation, so the same floor covers them.

## Build 7: cover at normal rate before overtime

When a supervisor or Operations fills a shift, the guards who could take it are listed with their hours that week
(Monday to Sunday). A guard whose week would pass 45 normal hours (Employment Act) would be paid part of the shift as
overtime: the list shows those hours and their cost at 1.5 times the hourly basic rate (basic pay / 26 / 8), and puts
guards at normal rate first. The drawer says how many can take the shift at normal rate, or what the cheapest overtime
choice adds. The 4 hours past 8 in a 12-hour shift are overtime for anyone and are not compared.

## Build 8: cost of leavers and exit reasons

HR picks the main cause of leaving on the staff record (pay, better offer, hours, site conditions, supervisor or OM,
personal, health, discipline, other) next to the reason. The profit-lever board shows, per site and per OM, the guards
who left this month with their cost and causes, and per company over 12 months the turnover, the number who left, the
cost per leaver and the main causes. The cost per leaver is what Prima holds since they joined: training paid (CSG and
other courses), uniform issued from the store at unit cost, and the levy paid on the work permit. Hiring adverts and
agency fees are not in Prima, so they are not counted. Transfers within the group are not leavers.

## Build 9: profit against budget per company

The Profit controls panel (Finance, the CEO, and the company manager for their own company) shows each company's
profit for the month against its approved budget: revenue less every cost line (capex is not a month's cost), from
the budget in force and the SQL Account actuals Finance loads. A gap past the Finance variance settings (at least RM
and %) is explained by the company manager (at least 20 characters) and accepted by the Finance Director or the CEO,
never by the person who explained it. The explanation is kept with the plan's variances under the key `YYYY-MM:profit`
and bound to the figures, so a change in the figures needs a new explanation.
