# Integrations (SQL Account, CMS alarms, weekly reports): owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Known gaps built (Fauzan, 29 Nov 2026)

"Can we build known gap"; "Proceed. Automate this"; "Can we tunnel to on premise server that host the sql?"; "Ok".
Source only:
- Weekly reports made by Prima (rule RPT-AUTO-WEEKLY, Unverified proposals): every weekly report on the Director
  Office's list plus a weekly group report for the CEO, covering the 7 days before the due day, under the ISO week the
  report list counts; Prima sends unsent company and department ones the day after the due day. `docs/AUTO_MONTHLY_REPORTS.md`.
- SQL Account office connector (`apps/sql-connector`, `docs/SQL_ACCOUNT_CONNECTOR.md`): runs on the office PC, calls
  Prima outbound only (no port forwarding), posts through SQL's API Service; an unanswered job is looked up, never
  posted twice. SQL field names and paths are TO CHECK against a SQL sandbox. Off unless `SQL_POSTING_ENABLED=true`.
  Upload file first (Fauzan, 1 Dec 2026: "Sql we use upload document first in test. But build connector to see
  also"): Finance downloads checked waiting documents as a file for SQL Account's own import into the test book and
  pastes SQL's listing back, which marks each job posted by its Prima reference; `npm run demo:sql-connector` shows the
  connector working against a pretend or sandbox SQL Account. No module, no switch.
- CMS ONVIF camera alarms and access-control door alarms (`apps/cms/src/adaptors/onvif.ts`, `doors.ts`).
