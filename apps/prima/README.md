# Prima Secure App

Group operations platform for PWVSB Security Group and its licensed security companies: people, sites and rosters,
attendance and clocking files, cases and CMS, HR and staff payroll, guard pay (trial), finance, procurement and store,
tenders, assets, IT, governance and the audit trail. Each company's records sit behind its own database wall.

> **Status (6 Dec 2026): staging only. Not approved for production or real personal data.**
> Source on `main` is not deployment: many workflows need a database module that the CEO runs in the one staging run
> after everything is merged, and outside services (SQL Account, Planner, Teams, job-ad posting, Azure OpenAI) stay off
> until each is switched on. Guard pay stays trial-only in production. Current rules: [CLAUDE.md](CLAUDE.md); what each
> part does: [docs/system](docs/system/README.md); old hand-overs and test reports: [docs/archive](docs/archive/README.md).

## Layout

| Path | What it is |
|---|---|
| `packages/core` | Business rules, access rules, audit chain, case engine, mock data, and the `PrimaService` used by both the API and the browser demo |
| `apps/api` | NestJS API on PostgreSQL. Every request runs inside a transaction with row-level security set to the user's companies |
| `apps/web` | React PWA. Builds either the installable app (talks to the API) or a single-file test version that runs the same core in the browser |
| `apps/cms` | CMS command-centre dashboard server |
| `apps/guard-app` | Guard phone app shell (Capacitor, Android and iOS) |
| `apps/sql-connector` | SQL Account office connector (runs on the office PC, calls Prima outbound only) |
| `db/modules` | Database modules installed by the staging catch-up job; the release list is `db/release-manifest.json` |
| `db/migrations` | SQL schema, row-level security policies, append-only audit log |
| `docs/adr` | Architecture decisions |

## Run it locally

Needs Node 20+ and PostgreSQL 16.

```sh
npm install
cp apps/api/.env.example apps/api/.env   # then set your own values
export DATABASE_URL=postgres://postgres:<password>@localhost:5432/prima
export DEV_TOKEN_SECRET=<any local secret> ALLOW_DEV_LOGIN=true
npm run build -w @prima/core
npm run db:reset          # local databases only; creates mock data dated today
npm run dev:api           # http://localhost:3000
npm run dev:web           # http://localhost:5173, proxies /api to the API
```

Single-file test version (no server needed):

```sh
npm run demo:build        # apps/web/dist-demo/index.html
```

## Tests

```sh
npm test -w @prima/core                                         # rules, walls, workflows
DATABASE_URL=postgres://.../prima_test npm test -w @prima/api   # database company wall
```

The API tests reset the database they point at. Use a throwaway local database.

```sh
npm test -w @prima/cms        # CMS dashboard server
npm run lint                  # correctness lint (eslint.config.mjs)
npm run format:check          # Prettier on the files already formatted (.prettierignore lists them)
node scripts/button-steps.cjs # final and money buttons carry their mark
```

Browser checks (`scripts/*-browser-*.{cjs,mjs}`) run against the test version on 127.0.0.1:4179 with
`CI_SYNTHETIC_BROWSER=true`; screenshots go to the folder given, else `$UAT_SHOTS_DIR`, else the system temp folder.

## Rules the code enforces

- A record belongs to exactly one company. The database refuses reads and writes outside
  the companies set for the request (`db/migrations/001_init.sql`).
- PWVSB and the Director Office see a company only through a dated authority grant;
  `act` grants allow roster and case work, closing a case stays with the company.
- Guards are blocked from rostering when papers are missing or expired, when over 60,
  when it would exceed 12 hours in a day, or overlap another shift. Rest-day and short
  rest are warnings. Rule sources are in `packages/core/src/rules.ts`.
- Missing data shows as Unknown, never as compliant.
- Every change writes a hash-chained audit entry; the audit table is append-only.
- No pay, deduction, discipline or contract decision is automated.

## Sign-in

Office staff sign in with Microsoft 365 (Entra ID). Setup steps for IT: `docs/MICROSOFT_SIGN_IN.md`;
design: `docs/adr/0004-microsoft-sign-in.md`.

## Not done yet

What is built, off, waiting for a module or not built is kept in `docs/system/05-status-and-gaps.md` and in CLAUDE.md.
Items marked WAIT or DECIDE FIRST are not built.
