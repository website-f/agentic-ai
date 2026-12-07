# Security checklist review (30 Nov 2026)

Fauzan, 30 Nov 2026: check Prima against the 18-item "vibe coded website" security checklist and fix what fails. This
is a review of the source on main at `9274476` plus this change. It is not a live security certification, and it says
nothing about what is deployed on staging: nothing here was deployed, migrated or switched on.

How it was checked: reading the code, a full local test run, `npm audit`, and a real PostgreSQL 16 database with the
base schema and all 88 database modules installed, asked which tables have row-level security.

| # | Item | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Row-level security (RLS) | Pass, with a known list | 325 of 353 tables have RLS, all of them forced (so even the table owner is walled). The 28 without it are group lists and settings the application checks: `users`, `grants` and `schema_info` (read-only for the API login, writes only through checked database functions), the IT tables, the website tables, memos, products, report and CMS settings, `ja_syncs` and `m365_usage_days`; `ai_spend` is reachable only through its own functions. They were listed on purpose in `docs/STAFF_DATA_SECURITY.md` after the 29 Nov penetration test. Walling the IT and website tables is the next slice and needs its own module. |
| 2 | Parameterised SQL | Pass | Every value goes in as a `$1` parameter. The only text built into SQL is table names from fixed lists, role names checked against a plain-name pattern, and passwords quoted by PostgreSQL's own `quote_literal`. |
| 3 | Protect admin routes | Pass | Every screen route sits behind `AuthGuard` (Microsoft sign-in, checked on the server). System feeds use their own signed guards. View as runs only on staging and is read only. Note: the `/api/health/*` routes answer without sign-in; they give names and versions only, never data, and the deploy job reads them. |
| 4 | API secrets on the server | Pass | The website bundle carries only three `VITE_` settings (the API address and two switches). All keys come from Azure Key Vault on the API. No keys found in the repository or its history. |
| 5 | Tokens out of local storage | Pass for staff, accepted for guard phones | Staff sign-in is kept in `sessionStorage` (one tab, gone when it closes) by Microsoft's own library. The shared guard phone keeps its sign-in in `localStorage` so it survives a restart; that sign-in lasts 14 hours, is checked against the database on every call, ends at once when the office retires the phone or the guard signs out, and the site's strict script policy blocks injected scripts. |
| 6 | `.env` out of Git | Pass | `.gitignore` drops `.env` and `.env.*`; only the example files are tracked, with no real values. |
| 7 | Validate form inputs | Pass | Every action checks its inputs in the core service (lengths, dates, amounts, allowed choices) before any write. |
| 8 | Validate file uploads | **Fixed here** | Each screen checked the file type only from the label the browser wrote. Now every request is also checked by its first bytes (`apps/api/src/upload-check.ts`): a file labelled a picture, PDF or video that is really something else (for example a web page renamed to `.pdf`) is refused. |
| 9 | Verify email addresses | Not applicable | Nobody signs up with an email. Staff sign in with company Microsoft accounts, linked by their Microsoft account ID; guards enrol a phone with a one-time code from their office. |
| 10 | Tighten CORS | Pass | Only the website addresses named in `WEB_ORIGIN` may call the API, with GET and POST only, and no cookies. With nothing set, no other site may call it at all. |
| 11 | Block cross-site scripting | Pass | React escapes every value. The website's script policy allows only its own scripts. The client report pages run no script and escape every value. The one raw HTML spot draws a barcode Prima made itself. |
| 12 | Rate-limit requests | Pass | 600 calls a minute per signed-in person, a per-address limit, a tighter limit on public client report links, and lock-outs after wrong PINs, faces and enrolment codes. |
| 13 | Hash passwords | Pass | Staff have no Prima password (Microsoft holds it). Guard PINs are kept only as a salted, keyed hash (HMAC-SHA256) with a secret from Key Vault; in production without that secret, PINs are switched off rather than kept weakly. A 4-6 digit PIN is short, so the lock-outs in item 12 matter as much as the hash. |
| 14 | Verify webhook signatures | Pass | WhatsApp checks Meta's signature on the exact bytes received. Every system feed (JA, doors, CMS, tracker, Asset Management, SQL connector, Planner) needs a key plus a signature over the time and body, and refuses calls older than 5 minutes. |
| 15 | Enforce permissions on the server | Pass | Every action checks the person's role and companies on the server, and the database walls check again. The tests include refusals for the wrong person and the wrong company. |
| 16 | Debugging off in production | Pass | The test sign-in cannot be switched on in production (the API stops). Errors show a fixed message, never a stack. The website ships without source maps. |
| 17 | Sensitive data out of logs | Pass | Errors are logged as fixed categories only. AI prompts and answers, PINs and tokens are never logged. |
| 18 | Update dependencies | **Fixed here** | `npm audit`: 0 known vulnerabilities in the main app and the guard app. NestJS moved to its latest 11.2 fix release (11.2.12). Dependabot now opens one grouped update a month and security fixes as they come (`.github/dependabot.yml`). Major upgrades (React 19, NestJS 12, Vite 8) are planned separately. |

The two red crosses in the video (tokens in local storage, and permission checks only in the browser) are items 5
and 15: Prima passes both for staff.

## What still needs a decision

Both open items were built on 1 Dec 2026 (Fauzan: "Can we fix them?"), source only, nothing deployed or migrated:

- **Item 1, database walls for the last group lists:** module `db/modules/group-lists-walls-v1.sql` (not on the release
  list; last on `ops/staging-catch-up/off-list.json`, after `more-walls-v1`). It walls the 23 of the 28 tables the app
  login can change. With it, 349 of 354 tables have forced RLS; the 5 left (`users`, `grants`, `schema_info`,
  `speak_up_handlers`, `ai_spend`) cannot be changed by the app login at all. Who sees what is in
  `docs/STAFF_DATA_SECURITY.md` ("Group lists"). Tests: `apps/api/test/group-lists-walls-pg.test.ts`, the whole API
  suite run once with the module on every test database, and the staging catch-up rehearsal
  (`ops/staging-catch-up/catch-up.pg.test.cjs`), whose API release check stays ready.
- **Item 3, health detail key:** `/api/health` stays open for the probes. The detail pages (`release`, `schema`,
  `files`, `company-office`, `org-links`) answer Not found without the key once `HEALTH_DETAIL_KEY` (16+ characters)
  is set on the API (`apps/api/src/health-key.ts`). The deploy job sends the GitHub secret `HEALTH_DETAIL_KEY` and the
  infra checks send `$HEALTH_DETAIL_KEY` in the `x-prima-health-key` header. Off until the same key is set in both
  places (set the GitHub secret first, then the API setting). The old `deploy-exact-spa.yml` check, pinned to the
  2 Nov base, does not send it.

## Second retest, cyber security check (6 Dec 2026)

Fauzan, 6 Dec 2026: "Make sure all wall properly. Do cyber security check." On a full staging-style install (base,
release list and every off-list module through the catch-up rehearsal), 378 of 384 tables have forced row walls; the six
without one (`users`, `grants`, `schema_info`, `speak_up_handlers`, `ai_spend`, `primahome_nonces`) give the app login
read or nothing. The API and app logins never bypass the walls, and every security-definer function pins its search
path. Fixed here, source only:

- **Quality and compliance group lists:** the release module `quality-compliance-v1` let any app session write
  `qms_requirements`, `qms_foundation`, `comp_profiles` and `qms_items` (`USING (true) WITH CHECK (true)`); only the
  service said no. Module `db/modules/qms-lists-walls-v1.sql` (not on the release list; last on the staging catch-up
  list) makes them like the other group lists: every signed-in person reads, group staff save. All their keepers (ACT,
  central HR, the HR Director, the Chief of Staff, the CEO) are group staff. The release check accepts it as a whole
  overlay (`MODULE_OVERLAYS`). Test: `apps/api/test/qms-lists-walls-pg.test.ts`.
- **Website API address:** the checked-in website policy lets the page call any Azure container app
  (`https://*.azurecontainerapps.io`). A server build now narrows it to the exact API address it was built for
  (`pinApiInCsp` in `apps/web/vite.config.ts`; test `scripts/csp-pin.test.mjs`).
- **Guard phone app build tools:** `npm audit fix` in `apps/guard-app` clears the critical `cross-spawn` and the low
  `minimatch` advisories. `tar` 7 (high, 20 Dependabot
  alerts) was cleared on 7 Dec 2026 (PR #296): an `overrides` entry pins `tar` 8.1.4, since the Capacitor command line
  still asks for `tar` 7. It only unpacks Capacitor's own templates on the build computer; all five unpack the same
  under `tar` 8 and `cap sync` works. Drop the override once Capacitor asks for `tar` 8 itself.

Checked and left as they are: no secrets in the repository; the API image runs as the `node` user; every route without
the sign-in guard checks a key with a constant-time compare, a signature, a share token or the guard phone lock; SQL
built from text uses internal names only; the only `dangerouslySetInnerHTML` is SVG Prima draws itself; root
`npm audit` is clean. The `hr_it_*` insert policies check nothing on insert (rows are read back only by their walls);
low, noted.
