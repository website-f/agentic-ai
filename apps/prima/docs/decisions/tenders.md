# Tenders: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Tender work inside each company (Fauzan, 1 Dec 2026)

"So for now off the marketing department first. Let tender agent be in each company"; "Continue the director office. It
just give the information and take back information. Company still choose enter or not"; "No only one group company per
tender" (each company is stand-alone; PWVSB bills a management fee only). Rule TENDER-COMPANY-ONLY (Policy, `on: true`)
pauses the Marketing desk below (kept, not deleted; Marketing loses `commercial.view` and `tender.work`). The Director
Office stays (records opportunities, checks checklists, board, report) but never puts a company into a tender: no setting
companies, no joint entries, and only the company manager decides to bid. The AI check runs on the company's own bids and
the company manager answers its points. Bid wall ("Yes add"): when two or more group companies enter the same tender, Director Office staff do not see those companies' bid files, prices, notes or quotations (`behindBidWall`); leaders and the company still do. TENDER-FILES, leaders' monitoring and related-company points: owner answered, no
change. Tender brief (Fauzan, 1 Dec 2026: "Let director office find tender using tender watcher bot. Then create a
checklist from tender instruction she opened. Then give to every company"; "like tenderdirect.com"): the Director Office
runs the watcher (it also lists each new notice's document links and reads up to 3 public PDF papers on the same site,
text only, so recording a find starts the brief already drafted; "Automate this to the bot"), adds the arahan to an
opportunity, Prima drafts the checklist, the Director Office checks it and shares
it with every company at once (fixed after sharing; only paper text kept, never the file); each company enters (its tender
starts with that checklist and the facts) or says "not entering" with a reason, which only the Director Office and leaders
see. The brief carries the buyer's budget and the ceiling and floor price the tender gives, never a price of ours ("Each
company prices its own", decision card 1 Dec 2026), and shows the tender guide.
`docs/TENDER_COMPANY_ONLY.md`. No module. Staging switch-on ("Merge. Than on the tender watcher"):
`infra/tender-watcher-staging-on.sh --apply` adds the system sign-in and sets `TENDER_WATCHER_ENABLED=true`.
Filling and submission, shorter (Fauzan, 1 Dec 2026, "Build all 8"; `packages/core/src/tender-flow.ts`, no module): one
next step on each bid and on Home for whoever it waits on; the company manager's entry with a comment is the teruskan;
Prima ticks 02.01, 02.07, 05.01 and 05.04 from its own records (never stored); Tick several; Use from paper library; the
slip needs the receipt number and the time lodged, refused after the closing time (record's time, else 12 noon).
Tender bot (Fauzan, 1-2 Dec 2026, "Build A to D"; "helper to rake files, enter edge to help in opening eperolehan";
`packages/core/src/tender-bot.ts`, rules not AI, no module): bid files saved under the asked name; Bot: fill from the
papers (only empty fields, each find with its sentence, warns on another closing date); Bot makes this file (library
paper or a draft from Prima's records, marked to check); Gather all bid files (ZIP per envelope with the upload list,
own team and manager only); Lodge on ePerolehan helper (Edge link, copy buttons, steps; Prima never signs in there). Join
several PDFs into one bid file (pdf-lib, card "Add pdf-lib", 2 Dec 2026; up to 10, order chosen, company name still checked).
KKM tenders (Fauzan, 2 Dec 2026, "Kkm ruling", card "All four"; `packages/core/src/kkm-tender.ts`, rule KKM-TENDER,
no module): for a KKM buyer the tender carries the KKM guide's checklist (TCC fails at opening, Wajib/Am papers), a
score estimate against the 70% pass marks with where marks are lost, the HIJ (PGM 2024) beside the company's own price,
a warning on named papers in the technical envelope, and a Home line for KKM contracts ending within 8 months.
Companies see and answer the shared tenders on the real database only with module `db/modules/tender-brief-walls-v1.sql`
(off the release list, last on the staging catch-up list); every tender save returns only `{ id, ok }`.

## Marketing tender desk (Fauzan, 22-23 Nov 2026; switched off 1 Dec 2026)

One central Marketing department (Manager, Deputy, Tender Executives, under the COO) prepares and lodges every tender in each company's name; the company manager approves once; quotations stay with the company. Part 1 is in code and described in `docs/MARKETING_TENDER_DESK.md`. It is off until the CEO or the COO starts the desk in the app, and Marketing accounts need the add-on module `db/modules/marketing-accounts-v1.sql` (not on the release list). The company paper library (AH7) needs `db/modules/company-papers-v1.sql` (not on the release list). An executive's companies are their company access lines; do not add a second assignment list. The tender watcher (AH11) reads only public pages of sites a Marketing lead allowed, follows the robots file, never logs in, and is off until `TENDER_WATCHER_ENABLED=true`. Marketing gets `tender.work` only, never `commercial.prepare` or `commercial.approve`.
