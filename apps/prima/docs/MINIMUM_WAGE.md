# Minimum wage per company

Fauzan, 6 Dec 2026: "New minimum wage is for 50 mil company only."

Budget 2027 raises the minimum wage to RM2,000 a month from 1 June 2027, but only for employers with yearly sales of
RM50 million or more. Smaller employers stay at RM1,700 for now. Each group company is its own employer, so Prima reads
the line from that company's own gross income, as the Finance Director records it under Finance > tax size.

## One place

Rule HR-MIN-WAGE (`packages/core/src/rules.ts`) holds the rate in force and the next step (amount, first month,
gazetted or not, and the sales line). `packages/core/src/minimum-wage.ts` answers every check from it:

| Where | What it uses |
| --- | --- |
| Staff payslip flag (`buildStaffPayLine`) | the rate in force for the company; a note when the announced step will cover it |
| Guards below the minimum wage (HR monitor) | the rate in force for each guard's company |
| Guard pay engine (`guard-pay.ts`) | the CEO's pay law, with the step only for covered companies |
| Pay formula law check | the step's flag names the sales line (formulas are group-wide, so they are flagged) |
| Job advert check | the rate in force for the vacancy's company |
| Quotation cost | the announced step as soon as it is announced, for a covered company (contracts run past June 2027) |
| Contract cost (profit controls) | the rate in force today for the company |

## Sales not recorded

Fauzan, 6 Dec 2026: "All company now still could not reach 50 mil. As we budget for next year. Still no company achive
50 mil yet." A company with no gross income recorded stays at RM1,700. Once the Finance Director records sales of RM50
million or more for a company under Finance > tax size, its checks and quotations move to RM2,000.

## The CEO's pay law

Pay formulas > Pay law shows and sets the sales line beside the next minimum wage (blank: every employer). A pay law
version saved before the line existed keeps the rule's line.

Until the step is gazetted it only flags; nothing is refused and Prima never pays less on its own. No module.
