> Current working rule (Fauzan, 23 Nov 2026, replaces the 11 and 15 Nov Fitri handover): every change is built directly in fauzan4377/prima-secure-app on a branch with a pull request; no new Fitri instruction files (the old ones in `/mnt/project-files/fitri-instructions/` stay as the record of past decisions). Staging runs once, after everything is merged; each PR lists the database modules it needs. Source in the repository is not deployment, migration or operational acceptance. Guard payroll pays from Prima since 7 Dec 2026 with the JA app running in parallel (`docs/decisions/pay-and-tax.md`); providers, grants, new database modules and real-data activation remain separately gated. Staff/device UAT is deferred, not waived.

# Prima Secure — implementation and review guidance

## Current work

Past record: Fitri built from the instruction files in `/mnt/project-files/fitri-instructions/` until 23 Nov 2026; those files and the master list's RESULTS LOG are the history of earlier decisions, not current work. Repository code and tests do not establish deployment, database migration, tenant permissions, runtime health, security certification or completed staff UAT. Check the current branch and exact candidate evidence before making claims.

Handover rule of 11 Nov 2026 (patch files on main, no PRs) is replaced by the 23 Nov rule above. A new table goes in `db/modules/`; migrations run only with `infra/run-db-migration.sh` or the staging catch-up job. Modules not yet in `db/release-manifest.json` are listed in the PR and installed only with Fauzan's go-ahead.

Rule values: change `packages/core/src/rules.ts`, write the source as the owner decision with its date, and change the label from Unverified to Policy. Lists that change each year (guard courses, claim clauses, discipline steps) are HR settings in the app, not rule values. A dated document's scope statement must be reconciled with the newest owner decision; do not infer live configuration from an old document. Actual staff and organizational data are entered by authorized staff through the application, not embedded in this guide.

## Workflow boundaries

- Staff workflow guidance is a deterministic, read-only in-app guide, not a new staff LLM permission or workflow executor. It shows scoped next steps and marks unavailable integrations honestly.
- Owner exception (Fauzan, 2 Nov 2026: "Use ai when needed. We use it in case basis"; he approved changing this rule): a manager may ask Arisha AI about one work-rebalancing case at a time. It is off unless `WORK_REBALANCE_AI_ENABLED=true` and Arisha AI is on, capped per manager per day (rule WORK-REBALANCE-AI), sends a pseudonymised minimal brief (Person A/B, no names, titles, task titles or leave details), offers the model no tools, and only advises: the manager decides and acts with a reason. Any other new staff AI use still needs his explicit approval.
- Owner approval (Fauzan, 23 Nov 2026, study doc "Where AI agents can help across Prima" and Part AG of the Fitri instruction files): helpers that read papers, draft words and check records, system first and AI last ("Use system more than ai"; "ai must also be there to help key in more needed. Staff do minimal work"). Rules, templates and free reading on the phone come first; the online reader fills only what they could not, never decides, and saves nothing. Each helper kind is off until listed in `AI_AGENT_KINDS`, is capped at USD 25 per agent a month (rule AI-AGENT-BUDGET) and is switched on separately with his go. Built so far: the key-in helper (`docs/KEY_IN_HELPER.md`), the data clean-up checker (`docs/DATA_CLEANUP.md`) and the Prima helper (`docs/PRIMA_HELPER.md`), source only. The Prima helper (Fauzan, 23 Nov 2026: "What prima app give permission for the person or department can do, agent can help it do") fills a job's form from the person's words with fixed rules and sends only when the person presses Send, through that job's own server action as the person; it never approves, signs, pays or disciplines. Its skill library and each person's style need module assistant-v1 (off the release list).
- Four leadership roles have bounded Arisha capabilities. Analysis and draft preparation do not grant operational write or final-approval authority. Enforce exact server identity, role and company grants; never substitute client claims.
- Human review of a draft is separate from IT work checking. Preserve existing explicit review semantics, no-self-check restrictions, technical checking, Manager acceptance/return and reasoned authorized oversight with notices.
- IT resolves a request; the requester confirms it. Keep open/history visibility and refuse premature, unrelated or duplicate confirmations. Do not replace requester confirmation with Manager/Lead status alone.
- Manual administrative intake covers joining/leaving, systems, existing devices and SharePoint guidance. Recording a checklist or access decision does not provision or revoke a provider account. Manual guidance is not a compliance certificate.
- Staff Send/reply stays in Outlook. Selected-message copying to a job is separate and requires explicit selection, current audience authorization and durable retry handling. Do not register autonomous reply or legacy Send routes implicitly.
- External connections stay unconfigured until separately verified. Never turn an entered URL, saved setup request or successful application login into a provider Connected claim.
- Offline work is deferred until after the online pilot. Do not interpret disconnected administrative records as offline synchronization.
- Rental rates and recurring asset inspections follow the latest reviewed owner-approved implementation. Never invent rates, purchase evidence, ownership, payments or inspection dates. Billing records do not establish payment.

## Merge rules (Fauzan, 7 Dec 2026)

"Adopt what you proposed", after an outside review found merges outpacing reading. Keep each pull request small (about
500 changed lines or fewer, lockfiles and generated files aside), open it with a short plain summary written for the
owner (what changes for staff, risk, database modules needed), and do not merge it on the day it is opened unless he
says so. main is protected: a pull request merges only when `ci_passed` is green and the branch is up to date with main,
admins included; no force-push. Never batch-merge without each pull request re-tested on top of the ones before it.

## Owner decisions by area

Dated owner decisions live in `docs/decisions/`, one file per area (moved from this file on 7 Dec 2026). Before changing an
area, read its file; record a new decision there with its date and the owner's words. The newest dated decision wins.

- `docs/decisions/reports.md`: Reports Prima makes.
- `docs/decisions/tenders.md`: Tenders.
- `docs/decisions/org-and-staff.md`: Posts, team training and the guide.
- `docs/decisions/integrity-and-flows.md`: Integrity checks and workflow gaps.
- `docs/decisions/sign-in-and-devices.md`: Sign-in, signed-in computers and site devices.
- `docs/decisions/integrations.md`: Integrations (SQL Account, CMS alarms, weekly reports).
- `docs/decisions/screens-and-ease.md`: Screens, menu, buttons and staff ease.
- `docs/decisions/pay-and-tax.md`: Pay, tax and guard pay.
- `docs/decisions/documents.md`: Document desk.
- `docs/decisions/staging.md`: Staging runs.
- `docs/decisions/security.md`: Security and location privacy.
- `docs/decisions/operations.md`: Operations (sites, guards, deployment, duties).
- `docs/decisions/quality.md`: ISO and quality.
- `docs/decisions/attendance.md`: Attendance and clocking files.
- `docs/decisions/unfinished-workflows-2026-12.md`: Finish-everything rounds (2 Dec 2026).
- `docs/decisions/cms.md`: CMS.
- `docs/decisions/store.md`: Store papers.
- `docs/decisions/prima-home.md`: Prima Home link.

## Engineering rules

1. Inspect the exact base, working diff, applicable instructions and test setup before editing. Keep unrelated work separate.
2. Use synthetic data for tests. Never use live staff records, credentials or provider calls as test fixtures.
3. Enforce permissions in backend actions, including direct tool/action calls. Preserve transaction locks, source/version binding, immutable receipts, replay protection and audit boundaries.
4. Minimize AI context. Do not include secrets, raw identity data or arbitrary screen content. Distinguish draft origin that is unverified from verified evidence.
5. Run applicable aggregate tests, builds and negative authorization tests. PostgreSQL/RLS and interactive-browser results must be reported separately from mocks and source inspection.
6. Opening a draft PR does not authorize merge, migration, deployment, tenant grants, provider activation or charges. Follow the specific owner authorization and stop on denied operations.
7. Record exact source hashes, actual test outcomes and unresolved gates. Keep local checkpoints; do not claim a restored artifact is byte-identical without verifying its manifest.

## Configuration references

Use generic placeholders in documentation: `<tenant-id>`, `<application-id>`, `<approved-site-id>`, `<approved-library-id>`, `<staging-api-url>` and `<staff-account>`. Resolve real values through approved configuration and authorized in-app setup, never by guessing or copying identity values from historical prose. Do not put passwords, tokens, private keys or personal account identifiers into review guidance.

## HR (merged to main; database modules need the CEO-run migration)

Office-staff HR is on main. The decisions and what is built are in `docs/HR_PHASE3.md`, `docs/HR_SCREENING_AND_CONDUCT.md` and `docs/HR_POLICY_LANGUAGES_AND_APPEALS.md`. Standing decisions:
- HR governs HR in every company, and companies monitor only. The CoS or DCoS is the HR Director; PWVSB HR is the HR Administrator.
- Staff payroll: the CoS approves, then the COO. The Vice Chairman consents to salary amounts.
- Every approval needs a comment, and nobody approves their own.
- Working from home is only for staff HR allows; vacancies are approved by the CEO and signed by the company head.
- Face sign-in and location need the person's signed PDPA consent, collected on paper by the PDPA officer; Prima keeps only a small record (the gate is a switch, off until the PDPA officer or the CoS turns it on).
- Unused annual leave lapses on 31 December (no carry-forward); staff see a reminder in November and December.
- Minimum wage per company (Fauzan, 6 Dec 2026: "New minimum wage is for 50 mil company only"): Budget 2027's RM2,000 from June 2027 covers only companies with yearly sales of RM50 million or more (gross income under Finance > tax size; none recorded stays at RM1,700, as no company is there yet). Every check reads rule HR-MIN-WAGE through `packages/core/src/minimum-wage.ts` (`docs/MINIMUM_WAGE.md`).
