# ISO pack: Prima makes the ISO evidence

Owner decision, Fauzan, 2 Dec 2026. Question: "What about iso. Can all the workflow generate the iso compliance
document?" Answer given: the workflows already keep most of the records an auditor asks for, but Prima did not yet put
them together. Decision card "Build the ISO pack so Prima makes the ISO evidence itself?", option chosen: **"Also add
ISO 18788/27001/45001"**.

Screen: **Quality and compliance**, two new tabs, **ISO pack** and **Procedures**, for the same people as the
requirements register (ACT; the company manager for their own company; group leaders view). Guards, officers, admin
executives and other staff do not see them. Code: `packages/core/src/iso-pack.ts`, the service method
`QualityService.isoPack`, the API `GET /quality/iso-pack`, the screen `apps/web/src/views/IsoPack.tsx`. Rule
`QMS-REGISTER` (Policy).

## 1. Five standards in one register

| Standard | Edition | Starter rows | Notes |
| --- | --- | --- | --- |
| ISO 9001 | 2015 | 31 | As before. |
| PIKM-KDN/SIRIM Parts 1 and 2 | 2022 drafts | 33 | As before. |
| ISO 18788 (security operations) | 2015 | 22 | **Waiting for the text**: every row stays "waiting for the code text" until ACT checks the clause number and summary against the bought standard and says which page it checked (the operations rows are named, not numbered). |
| ISO/IEC 27001 (information security) | 2022 | 22 | Clauses 4 to 10 and the Annex A controls that matter for Prima. |
| ISO 45001 (safety and health) | 2018 | 19 | Clauses 4 to 10. |

Rows are clause numbers with our own one-line summaries; the standards' text is not copied into Prima. On a running
install ACT presses **Load starter list** again; rows already there are left alone and the new standards are added.

## 2. ISO pack (records per clause)

ACT, a company manager or a group leader picks a company, a standard (or all) and a period (default the last 12 months,
at most two years, never past today) and presses **Make the pack**. For each clause Prima shows:

- the records its workflows keep for that clause, read from 40 sources (contracts, assignment instructions, client
  reports and ratings, roster, attendance, patrol, cases, service faults, ACT findings and audits, competency, licences,
  training, screening, acknowledgements, suppliers, purchases, memos, meetings, insurance, obligations, IT assets,
  tickets and access, PDPA, continuity, safety assessments, injuries, firearms, vault, site visits, inspections,
  speak-up, the quality items and the procedures). Each source gives a count, one line of detail and up to three
  record numbers;
- the evidence already linked in the register and whether ACT checked it;
- the register state (Unknown, not checked, checked, gap...);
- the procedures of the workflows that make those records.

**Download for the auditor** saves one page (HTML; print to PDF from the browser) with a summary, every clause and the
procedures it relies on.

What it keeps:

- **Never a compliant statement.** A found record is a pointer for ACT, not checked evidence. Nothing is saved or
  marked; states come only from the register.
- **Read as the person asking.** Every read goes through that person's own store, so a department wall still holds. A
  source whose database part is not installed, or that the person cannot read, shows **Not known**, never 0.
- **People's records are counts only**: competency, credentials, training, screening, acknowledgements, injuries and
  speak-up never show a record number or a name.
- Roster, attendance and patrol are counted for the period's **last 7 days** so a large company's year is not loaded.
- Clause to source mapping: `CLAUSE_SOURCES` in `iso-pack.ts`. A clause with no source shows "link by hand". Tests
  check that every mapping names a real starter row, every source opens a real screen and every source names real
  workflows.

## 3. Procedures written from the workflows

One procedure per workflow (191 today), code `SOP-<workflow code>`, written from the workflow catalogue
(`packages/core/src/workflow-catalogue.ts`): purpose, who starts it and when, responsibilities, each step and who does
it, the ways back, the proof, the records kept, the rules with their label and source (looked up in `rules.ts`), the
screens and whether it is in use or waiting for its database part. Each area has an owner by job title
(`PROCEDURE_OWNER`).

- **Download** one procedure, an area, or all of them.
- **Send for approval as a controlled document** (ACT or the Chief of Staff): it becomes a draft version in Controlled
  documents (7.5) with the procedure text, and a second person approves it, never its writer (the existing rule). Until
  then a procedure is a reference, not a controlled document.

The catalogue is generated from the workflow audit map's `workflows.json` (the same file the audit map is published
from): `node scripts/workflow-catalogue.cjs /mnt/project-files/workflow-audit/workflows.json`. Run it whenever the audit
map is updated, so the procedures follow how Prima runs the work. A test checks that every rule and screen it names
exists in Prima.

## Database

No new module. It reads tables that already exist and needs `db/modules/quality-compliance-v1.sql` (on the release
list) for the register. Sources whose own modules are not installed show Not known.

## Evidence

- Core: `packages/core/test/iso-pack.test.ts` (8 tests, synthetic data).
- PostgreSQL: a new test in `apps/api/test/quality-rls.test.ts` (pack read through the real store as ACT and a company
  manager, nothing written, officer refused).
- Not done: real-data run, staff UAT, staging.
