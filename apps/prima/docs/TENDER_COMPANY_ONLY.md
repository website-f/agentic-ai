# Tender work inside each company (rule TENDER-COMPANY-ONLY)

Owner decisions: Fauzan, 1 December 2026:
- "So for now off the marketing department first. Let tender agent be in each company."
- "Continue the director office. It just give the information and take back information. Company still choose enter
  or not."
- "Each company is a stand alone entity. Pwvsb just bill management fee only."
- "No only one group company per tender."
- "Yes add" (the bid wall below).

Source in the repository is not deployment, migration or legal advice.

## What the rule does while it is on

Rule `TENDER-COMPANY-ONLY` in `packages/core/src/rules.ts`, Policy, value `{ on: true }`.

- **Marketing department switched off, not deleted.** The CEO or the COO cannot start the Marketing desk. Marketing
  staff lose `tender.work` and `commercial.view`: they see no company's tenders, quotations or board, and cannot start
  proposals. The CEO and the COO still open the Marketing screen, which says it is switched off. All Marketing code,
  records and tests stay; turning the rule off brings the desk back as it was.
- **The Director Office stays.** It records the tenders and quotations it finds on the opportunities list, checks the
  drafted checklist, keeps the tender guide, sees the tender board and every company's entries, and gets the report.
- **Each company chooses.** The Director Office no longer puts a company into a tender: no setting companies on an
  opportunity and no joint entries. Each company enters a tender itself, and only its company manager decides to bid
  (teruskan, tangguh or tidak bida). Two group companies may both enter the same tender.
- **The tender agent sits in each company.** The company's own staff use the tender paper reader. The AI check of the
  checklist against the papers (still off until `TENDER_AI_CHECK_ENABLED=true`) runs on the company's own bid when the
  preparer signs, and the company manager answers each point (never the preparer) before signing.
- **Group leaders** keep monitoring to advise the board.
- **Bid wall (Fauzan, 1 Dec 2026: "Yes add").** When two or more group companies enter the same tender (same
  reference, not "no bid"), Director Office staff stop seeing each of those companies' own bid: the bid files, the
  proof files on each step, the slip, the price record and monthly estimate, the notes, the work plan and hours, and
  the quotations for that tender. They still see the buyer's papers, the checklist, the progress counts and the result,
  so they keep giving and taking back information. The company itself and the group leaders see everything. The
  Director Office screen says when a bid is behind the wall (`behindBidWall` in `service.ts`).

## The Director Office's tender brief to every company (1 Dec 2026)

Fauzan, 1 Dec 2026: "Let director office find tender using tender watcher bot. Then create a checklist from tender
instruction she opened. Then give to every company. To choose what to enter or not." And: "We do like tenderdirect.com
that give tender info to anyone who subscribed."

- **Finding.** While the Marketing desk is off, the Director Office lets the tender watcher read each site (after reading
  the site's terms) and records or drops each find under Director Office > Tender sites. It adds sites and changes a
  site's pages (up to 6); a page on a new site waits until that site's terms are read again. The watcher is off
  until `TENDER_WATCHER_ENABLED=true`. On staging, `infra/tender-watcher-staging-on.sh --apply` (after deploying main)
  adds its system sign-in `u-tender-watcher` and sets the switch (Fauzan, 1 Dec 2026: "Merge. Than on the tender
  watcher"; `ops/staging-tender-watcher/README.md`).
- **The bot finds the papers** (Fauzan, 1 Dec 2026: "Director office can add more tender link for tender bot to watch for
  new tender. Bot help in finding the document needed"; "Automate this to the bot"). For each new notice on the same
  site, the watcher opens the notice page once (robots allowing) and lists its document links (PDF, Word, Excel, zip, or
  links named arahan, iklan, dokumen, lampiran, jadual and so on). It fetches up to 3 public PDF papers of a notice (6 a
  site a run, 10 MB each) and reads their text by rules; only the text is kept. When the Director Office records the
  notice, the links go on the opportunity as "Where to get the tender papers" for every company, and the papers start
  the brief with the checklist already drafted; the Director Office only checks it, keys in the facts and shares.
  Papers behind a portal login or a purchase are never reached: a person gets those. Notices on another site are not
  opened, because that site's terms were not read.
- **The brief.** On the opportunities list the Director Office adds the papers it opened (the arahan petender first).
  Prima reads the text it can read and drafts the checklist with the same reader the companies use; the Director Office
  removes wrong items, adds missing ones and writes a note. Only the papers' text is kept, never the file: each company
  gets its own copy of the papers from the buyer.
- **Tender facts and the buyer's figures** (Fauzan, 1 Dec 2026: "Follow what checklist we do. With budget and estimate
  pricing"; "Yes with estimate ceiling and floor price given by tender already"; decision card "Each company prices its
  own"). The Director Office keys in from the papers the buyer's budget (and where it is), the ceiling and floor price
  the tender gives with their unit, the term, posts and shifts, closing time, briefing and site visit, the last day for
  the documents, MOF codes and KDN area. Prima shows the budget a month, the guards needed (posts with one rest day a
  week) and the budget per guard a month. These are the buyer's figures only: the Director Office never gives a price,
  and each company works out its own price behind the bid wall. The brief also shows our tender guide (Panduan Kerja
  Tender), the steps every company's bid follows. On entering, the facts start the company's own tender record.
- **Shared with every company at once.** "Share with every company" fixes the brief; it no longer changes. Every company
  sees the same notice and checklist, and its manager and admin team get a home line "tenders from the Director Office:
  enter or not" until they answer.
- **Each company answers by itself.** "We are entering this" starts the company's own tender with the shared checklist
  (the company may draft it again from its own papers). "We are not entering" sends the reason. The Director Office sees
  every answer and how many companies answered; a company sees only its own. Entering later clears a "not entering".
- **What the brief never carries.** No company's prices, files, notes or bid; the bid wall above still applies.

Code: `addOpportunityPapers`, `reviewOpportunityChecklist`, `setOpportunityFacts`, `briefSums`, `briefRecord`, `shareOpportunityBrief`, `passTenderOpportunity` and
`sharedTenderHome` in `packages/core/src/service.ts`; `BriefPanel` and `PassForm` in
`apps/web/src/views/TenderOpportunities.tsx`; tests in `packages/core/test/tender-brief.test.ts`. Kept in the
opportunity's own record (`tender_opportunities.data`), so no database module.

## Filling and submitting a company bid, shorter (Fauzan, 1 Dec 2026)

"Perkemaskan flow untuk pengisian tender. And submission." Decision card "Build all 8". Source only, no module, no
switch (`packages/core/src/tender-flow.ts`).

1. **Next step.** Each bid shows one next step at the top: what, who (company manager, admin team, Director Office), the
   closing date and time, and Go there to the part of the screen. The tender list shows it too.
2. **Brief tenders.** A tender started from the Director Office's brief no longer says "Upload papers and arahan
   petender" first; the checklist came with the brief.
3. **Enter = teruskan.** When the company manager enters a shared tender with a comment, that is the decision to
   teruskan. An admin executive's entry still waits for the manager's decision.
4. **Prima ticks** what it proves from its own records, with the reason, never stored and gone by itself when the reason
   stops being true: 02.01 (arahan on file, or the brief made from it), 02.07 (every mandatory briefing and site visit
   has its slip), 05.01 (every checklist item done), 05.04 (every file named as the tender asks, uploaded, technical files
   checked). Staff cannot tick these again. 02.03 MOF and 02.04 KDN stay with staff: Prima does not hold the field codes
   or the KDN area.
5. **Tick several**: choose the open items and tick them together with one note. Same rules as one tick (not the app's
   own steps, 04.09 only by the company manager).
6. **Paper library**: on an item that asks for a company paper, Use from paper library ticks it with the library's
   current copy (same company only; a replaced copy or one ending before closing is refused). Needs module
   `company-papers-v1` (already on the staging catch-up list); without it the screen says so.
7. **Closing time and slip.** The slip records the receipt or transaction number (required) and the time lodged. A bid
   lodged after the closing time (the tender record's time, or 12 noon) is refused; a bid lodged on time can be recorded
   the next day.
8. **Home lines.** The company manager and the admin team each get a line for the tender step that waits on them, opening
   the tender at that part. Briefings and site visits keep their own lines.

Tests: `packages/core/test/tender-flow.test.ts`, `apps/api/test/tender-flow-pg.test.ts` (PostgreSQL),
`scripts/tender-flow-browser-uat.cjs` (desktop and phone, every button from entering to the slip).

## The tender bot: fill forms, make files, gather them, lodge on ePerolehan (Fauzan, 1 and 2 Dec 2026)

"Let ai or tender bot do more work. Like filling form or creating file. Make sure files name correctly follow"; decision
card "Build A to D"; "Make sure tender bot have helper to rake files, enter edge to help in opening eperolehan". System
first, no AI and no AI switch: fixed reading rules and Prima's own records (`packages/core/src/tender-bot.ts`). No
module beyond `company-papers-v1` for the library. The bot fills and drafts; a person checks, signs and prices.

A. **Names.** Every bid file is saved under the exact name the tender asks for, whatever it was called on the computer.
   A file of another kind (a .docx for a .pdf slot) is refused.
B and C. **Bot: fill from the papers** (Bid files). Reads the company's tender papers and the Director Office's brief and
   fills only what is still empty: closing time, briefing and site visit (and whether compulsory), last day to buy the
   documents, MOF codes, contract months, Bumiputera only, how to submit, and the list of bid file names (only when no
   names are listed yet; a name with the company name in it is never used). Each find shows the sentence it came from.
   If the papers give another closing date than the tender, it says so and changes nothing. Papers it cannot read
   (pictures, scans) are named so staff key those in.
D. **Bot makes this file** (each bid file slot): a current paper from the company library (the slot points to the
   library's own copy, shown under the asked name; a paper kept as several files must be joined by hand), or a draft
   PDF from Prima's records: experience list (the company's contracts), guard strength (guards, CSG, KDN cards, local
   and foreign, age bands) or operation plan (from the tender record). It is marked "Made by Prima, check it" and goes
   through the same technical-file name check as any upload.
E. **Gather all bid files (ZIP)**: one file named by the tender number, one folder per envelope (1 Teknikal, 2 Kewangan,
   3 Harga, 4 Lain-lain), every file under the asked name, and "0 SENARAI FAIL - file list.txt" with the upload order,
   which technical files are not yet checked, and what is still missing. Only the company's own team and its manager;
   never the Director Office or another company. Audited as `tender.pack`.
F. **Lodge on ePerolehan** (above the slip, government tenders or "ePerolehan" in how to submit): Open ePerolehan in Edge
   (`microsoft-edge:` link, with an ordinary link beside it for phones and Macs), copy the tender number and each file
   name, and the steps: sign in with the digital certificate of the person on the MOF certificate (Prima never keeps it),
   find the tender, upload each envelope in order, download the acknowledgement slip, record it in Prima. Prima does
   not sign in to ePerolehan or upload for the company.

G. **Join several PDFs into one bid file** (Fauzan, 2 Dec 2026, card "Add pdf-lib"; library pdf-lib 1.17.1, MIT):
   choose up to 10 PDFs on Upload, or tick several library papers in Bot makes this file; pages go in the order chosen,
   the file is saved under the asked name with "joined from ..." or "library: A + B", and a joined technical file is
   still read for the company name. A file that is not a PDF, is locked with a password or cannot be read is refused by
   its name. Uploads still fit in one 3 MB request; library joins are made on the server.

Tests: `packages/core/test/tender-bot.test.ts`, the bot part of `apps/api/test/tender-flow-pg.test.ts`, and
`scripts/tender-flow-browser-uat.cjs` (bot read, bot file with Cancel, the ZIP download, the Edge link and copy).

## KKM guarding tenders (Fauzan, 2 Dec 2026: "Kkm ruling"; decision card "All four")

The Ministry of Health's own guide for its departments, "Garis Panduan Skema Pematuhan Dokumen Tender, Kriteria
Penilaian Teknikal dan Kewangan Tender Perkhidmatan Kawalan Keselamatan KKM", Edisi 2, 30 Sep 2025 (KKM-57/T4/30
Jld.55(31)), is built into the tender screen for any tender whose buyer is KKM, a JKN, a hospital, a PKD or a klinik
kesihatan (`isKkmBuyer`). Rule KKM-TENDER (Policy) holds its values. Rules, not AI; the tender document decides.

1. **KKM checklist** (`KKM_CHECKLIST`): TCC (missing, "Tidak Patuh", expired or false fails the bid at opening),
   Jadual 2 technical papers with Wajib or Am, Jadual 3 financial papers (all Wajib), and covering the company name
   on technical papers. Added by itself when the checklist is drafted (company tender or Director Office brief); a
   tender entered earlier gets it with **Add KKM checklist**.
2. **Score estimate** (`kkmScore`): Jadual 4 technical and Jadual 6 financial marks, each against the 70% pass mark,
   with a table of where marks are lost and how to get them. Prima prefills contracts in the last 5 years, office
   staff and the KDN licence from its records; the company's own answers win. Unknown counts as none. The bank
   balance is compared with the HIJ for the whole contract (the guide does not say monthly or whole; Prima takes the
   stricter reading).
3. **HIJ** (`kkmHij`, Jadual 1 on PGM 2024): RM1,700, 26 days, 7.5 normal and 4.5 overtime hours, 3.5 rest days,
   1 public holiday: net wage RM3,913.79 (c), overheads RM298.65 (d), RM4,212.44 a guard a month (e), RM11.84 an hour
   with 10%. Guards and months come from the tender (36 months by default), with the 8% service tax total. The company
   enters its own price a guard a month and the variance the tender gives; Prima shows the gap (`kkmPriceCheck`).
   Each company prices its own; Prima never sets the price.
4. **Warnings**: a technical-envelope file named like KDN, CSG, PIKM, TCC or a firearm licence is flagged
   (`kkmEnvelopeWarnings`), since the guide judges these in the financial evaluation where the company name is
   checked. The company manager gets a Home line **KKM re-tender** for each KKM contract ending within 8 months
   (`kkmRetender`; urgent at 3 months, when KKM wants the papers).

Saves return only `{ id, ok }`. Answers sit on the tender (`kkm`), hidden behind the bid wall. No module.

## Owner answers on the open questions (1 Dec 2026)

1. The no-company-name rule (TENDER-FILES) follows the government tender guide: some tenders ask for the company name,
   some ask for it to be hidden. Unchanged.
2. Group leaders monitoring every company's bids is fine: they monitor to advise the board.
3. The group companies are not related to each other, so no related-company declaration issue.

## Code

- `packages/core/src/rules.ts`: rule `tenderCompanyOnly`.
- `packages/core/src/access.ts`: `commercial.view` and `tender.work` for Marketing.
- `packages/core/src/service.ts`: `tenderCompanyOnly()`, `marketingDeskOn`, `canDecideTender`, the Director Office
  set-companies refusals, joint entries, `canSetCompanies` on the opportunities list and the tender board, the AI check
  on company bids and the Marketing board.
- `apps/web/src/views/TenderOpportunities.tsx` (also the brief), `JointTenders.tsx`, `TenderFlow.tsx`, `Marketing.tsx`.
- Tests: `packages/core/test/tender-company-only.test.ts`. Older tests of the paused flows switch the rule off at the
  top of their file, so those flows stay ready to return.

No database module. Nothing deployed.

## Checks before switching on (Fauzan, 1 Dec 2026: "Test from every angle and every button before we proceed")

- **Saves send back a confirmation only** (Arisha main review, 1 Dec 2026). Recording, entering, "not entering", the
  papers, the facts, the check, sharing, and the tender site and watcher answers return `{ id, ok }`, never the stored
  record, which holds every company's entries and reasons and the papers' text. Each screen reads the list again, which
  shows each company only its own entries and answers (`apps/api/test/tender-brief-pg.test.ts`).
- **Companies can see and answer the Director Office's tenders on the real database.** `business-walls-v1` let a
  company read a tender only once it had an entry, so no company could see the shared list. Module
  `db/modules/tender-brief-walls-v1.sql` (off the release list; last on the staging catch-up list, accepted by the
  release check as an overlay) adds two allow policies beside the business wall: every company reads a tender the
  Director Office recorded, and answers it only with its own entry or its own "not entering".
- **A wrong MOF code is refused** with the reason, never dropped quietly.
- A company that has not answered sees "Your company has not answered yet", never whether other companies entered.
- Browser test of every button, as the Director Office and two companies, on a laptop and a phone:
  `scripts/tender-brief-browser-uat.cjs` (demo build; the watcher's run is recorded as its own system sign-in).

