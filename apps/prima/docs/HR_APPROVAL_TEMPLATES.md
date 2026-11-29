# HR's Teams Approvals templates in Prima

**Status (28 Nov 2026):** merged to main (PR #184), not deployed. The request types are **held off** until the ACT Director checks them and turns them on (below). They need module `db/modules/request-types-v1.sql` (not on the release list; Fauzan's single staging pass). Until it runs, the types stay off. Official time slips need no new module.

## Where this comes from

On 28 Nov 2026 Fauzan shared HR's OneNote notebook "APPROVAL APP TEMPLATE" (Nurshahirah). It records about 25 Microsoft Teams Approvals templates in use today, with their memos, circulars and policies (31 Jul to 27 Nov 2026), in these sections: Finance, FWM, Goodwill, HR Admin, HR related finance, JV or Loan, Logistic and Sasa Teams. The pages could not be opened yet. The Microsoft 365 connector gives the page titles and short snippets only, and the notebook needs a PWVSB sign-in. Fauzan then said "Settle the gap". Prima already covered most templates (Finance payments, intercompany, PWVSB loans, HQ staff pay, mileage and fuel claims, fuel cards, fleet records, hostel bills and time slips). This change closes the six gaps.

**Unverified:** each type's fields and approvers come from the template titles and Prima's existing chain, not from the pages. Check them against the real Teams forms before staff use them (rule `FIN-REQUEST-KINDS`).

## The on/off button (Fauzan, 28 Nov 2026)

"Let the button turn on by act director." Nurshahirah, the ACT Director, reviews these flows. She sees a panel at the top of **Payment requests**, and only she can switch the types on or off. Each switch needs a reason of at least 10 characters, and every switch is kept. The database refuses rewriting or deleting the history.

While the types are off, company heads see only "Other payment". A request already made with a type keeps that type if it is returned and corrected. The test version (demo) starts off too, so she can try the button there.

## Checklist for the ACT Director before turning them on

1. **Who submits HQ payments: settled.** Fauzan, 28 Nov 2026: "Company head". The company head submits every payment request, including the HQ templates (asset maintenance, insurance and bond; JV expenses; loan disbursements), as Prima already does. Fauzan, 29 Nov 2026: "Company leader or the person needed". On Payment requests the company head can also name the person a payment needs (for example whoever keeps the HQ insurance or the hostel bills) to submit for that company, with a reason, and remove them again. The person must already have access to that company. The request then follows the same chain, and nobody acts twice on one request. Server: `setSubmitter` (`POST /finance/request-submitters/:companyId`). No module.
2. **Who signs off hostel transit refunds: settled and built.** Fauzan, 28 Nov 2026: "Azri is the operation director". The chain is now the FWM Manager, then the Operations Director, then Finance checks the calculation, then **the CEO alone** gives the final approval. The COO and the Finance Director cannot give the final approval, and automated tests cover it. When there is no Operations Director, the COO covers that step, as elsewhere in Prima.
3. **JV expenses and loan disbursements: the CEO is the only approver.** Prima does this today. Finance checks the calculation, and only the CEO gives the approval. The Finance Director, the COO and the company head are refused, and automated tests cover it. Confirm Finance's calculation check is wanted. It is a check, not an approval.
4. **The fields on each form.** Compare each type's fields in the table above with the Teams form, and list any that are missing or wrong.
5. **Approvers for the other types.** Guard pay, cleaner pay, operations fuel and claims, and vehicle servicing follow the department head, then Finance, then the COO or the CEO. Confirm this matches each Teams template.
6. **"Kebenaran urusan selain mengambil dan menghantar".** Check whether an official time slip covers it.

Items 1 and 2 are settled. When items 3 to 5 are confirmed or fixed, turn the types on with a reason that says what was checked.

## 1. Request types on Payment requests

The company head picks a **request type**. The type fixes which department the request goes under, so the chain stays the same: the department head, then Finance checks the calculation, then the COO or the CEO (or the Finance Director or the CEO for Finance). Then Finance pays. Each type asks for its own fields, which are kept on the request and shown to every approver.

| Type | Filed under | Own fields | From HR's template |
|---|---|---|---|
| Guard pay | Goodwill (government) or Operations (private) | pay month, number of guards, payroll source | Emolumen pengawal keselamatan; private sector payroll |
| Cleaner pay | Goodwill | pay month, number of cleaners, sites | Emolumen pekerja pembersihan (memo 3 Aug 2026) |
| Operations fuel | Goodwill, Operations or Transport | month, vehicles or sites | Tuntutan bahan api operasi; fuel opex, site management |
| Operations claim | Goodwill or Operations | month, state office or site | Tuntutan operasi negeri; private sector operational claim |
| Company vehicle servicing | Transport, Goodwill or Operations | vehicle number, workshop, service date | Servis kenderaan milik syarikat (memo 6 Aug 2026) |
| Asset maintenance, insurance or bond | Finance | asset, policy or bond, covers until | Asset maintenance, insurance and bond, by HQ (memo 24 Aug 2026) |
| Hostel transit refund | FWM, then **the Operations Director**, and **the CEO alone approves** | hostel, first and last night, number of workers | Hostel transit, approver FWM, En Azri, En Fauzan (memo 31 Jul 2026) |
| Joint venture project expense | Finance, **the CEO alone approves** | project | "Solely Fauzan as approver" |
| Loan disbursement | Finance, **the CEO alone approves** | borrower, agreement reference | "Solely En Fauzan as approver" (memo 3 Sep 2026) |
| Other payment | any | none | the previous behaviour |

Prima does not work out guard or cleaner pay. Guard pay stays in JA and trial-only. The request carries the amount and how it was worked out, so Finance can check it. Older requests read as "Other payment".

## 2. Official time slips

HR Admin's templates "Kebenaran urusan rasmi keluar pejabat" and "Kebenaran keluar pejabat (dalam waktu pejabat)" are covered by the existing time slip, which now has a **What for** choice:

- **My own matters:** this works as before. A slip is at most 4 hours, and the hours are worked back within 30 days or taken from annual leave.
- **Official work out of the office:** the staff member says where they are going. The slip may run the whole office day. The same person approves it with a comment, and HR is told. Nothing is worked back, and nothing is taken from leave.

## Earlier open questions (now in the checklist above)

1. The fields on each Teams form, and whether any are missing here.
2. The exact approvers for each template, especially where Teams has more steps than Prima's chain.
3. Who submits the HQ templates (asset cover, JV, loans). Today only a company head creates a payment request.
4. The template "Kebenaran urusan selain mengambil dan menghantar" (errands other than pick-up and drop-off), and whether it needs more than an official slip.
