# Staging View as (read only)

Fauzan, 30 Nov 2026: "create global admin for `<staff-account>` so it can view as all staff to see all workflow";
decision card "Build View as on real staging".

## What it is

A named Microsoft account, signed in to the **staging** website, gets a red **View as** bar at the top of every
screen. Picking anyone from the list opens Prima as that person sees it, under that person's own rules, so every
department's, company's and role's workflow can be followed and audited. **Back to me** returns to the viewer's own
account. The choice is kept in that browser tab only.

## What it cannot do

- **Change anything.** While viewing someone, every request other than GET is refused by the server ("View as is read
  only"), and every database transaction of the request is opened `READ ONLY`, so a screen that would save, approve,
  send, sign or pay cannot. To do real work the viewer goes **Back to me**.
- **Act in Microsoft 365 as the person.** The request carries no Microsoft assertion for the person viewed, so
  Outlook, Teams and SharePoint routes refuse.
- **Run outside staging.** It is on only when the API has `VIEW_AS=on` and `PRIMA_STAGE=staging`; the API refuses to
  start with `VIEW_AS=on` anywhere else. Production never sets `PRIMA_STAGE=staging`.
- **Be used by anyone not listed.** Only the Microsoft object IDs in `VIEW_AS_VIEWERS`, signed in with Microsoft. A
  test token, a guard phone, or anyone else asking is refused.
- **View a system feed or a closed account.**

Every time the viewer starts looking as a person, the audit chain records `VIEW_AS` under the viewer, naming the
person (at most once per person every 30 minutes per server). No view is served until that line is saved: a request
that arrives while the first save is still running waits for it, and if the save fails every waiting request is
refused ("could not be saved, so nothing is shown") and the next one tries again (review, 30 Nov 2026).

## The confidentiality prompt while viewing

The SULIT confidentiality prompt shown while viewing as someone is the viewer's own (Fauzan, 30 Nov 2026: viewing as
the CoS showed the CoS's prompt, and agreeing was refused as a write, so the viewer was stuck). `GET
/api/me/confidentiality` answers with the viewer's own agreement and `viewAs: true`; if the viewer has not agreed, the
prompt offers "Back to me to agree". Nothing is ever recorded for the person viewed.

## Two posts on one sign-in (staging post switch)

Fauzan, 30 Nov 2026: "make her both"; decision card "Switch posts, staging only". The HR Admin who audits staging is
also the ACT Director in real life, so a Microsoft account on the View as list may be linked to up to two Prima
accounts, one per post. The bar then shows **My post**: she picks the post and works fully as it (its own rules,
records and audit name, with saving and Microsoft as usual; the choice is kept in this tab only and sent as
`x-prima-post`). With no post picked, the first by account ID is used; naming an account that is not hers is refused.

Staging only: it rides on the View as switch (`VIEW_AS=on`, `PRIMA_STAGE=staging`, `VIEW_AS_VIEWERS`). Any other
Microsoft account linked to two accounts is still refused at sign-in, and production never has it, because one
person's two posts could approve each other's work. `apps/api/src/posts.ts`.

The second account comes from `infra/staging-office-account.sh execute <sign-in name> new-hr-admin`, which may add the
HR Admin as a second post on a Microsoft account that already has one account (at most two; links to existing
accounts stay one to one).

## Switching it on (staging)

1. Deploy the API and the website from main (this change) to staging.
2. The viewer needs their own staging Prima account linked to their Microsoft account (Accounts and Access), and must
   be let in by the pilot or a rollout like any other sign-in.
   On staging the one-off `infra/staging-office-account.sh` can add or link it (`ops/staging-office-account/README.md`).
3. On the Mac with `az` signed in: `infra/view-as-staging-on.sh <sign-in name>` shows the plan;
   add `--apply` to do it. It looks up the object ID and sets `VIEW_AS=on`, `PRIMA_STAGE=staging` and
   `VIEW_AS_VIEWERS` on `ca-prima-api-staging` only.
4. Off again: `infra/view-as-staging-on.sh --off --apply`.

## Code and checks

- `apps/api/src/view-as.ts` (rules, per-request read-only scope, audit), `apps/api/src/view-as.controller.ts`
  (`GET /api/view-as`, `GET /api/view-as/people`), hooked into `AuthGuard` (`auth.ts`), `Db.asUser` (`db.ts`,
  `BEGIN READ ONLY`) and `main.ts` (scope middleware, start-up refusal, CORS header `x-prima-view-as`).
- Website: `apps/web/src/StaffViewAs.tsx`, `apps/web/src/api/view-as.ts` (header added with the tab's session
  headers).
- `apps/api/test/view-as-pg.test.ts` (PostgreSQL 16, synthetic data): staging-only config, read as the person with no
  Microsoft assertion, writes refused in the database, one audit line, POST/PUT/DELETE/PATCH refused, unlisted and
  switched-off refused, test token / feed / closed / unknown refused, no scope refused, and the same over real HTTP.

Database modules needed: none. No new permission in `packages/core`.
