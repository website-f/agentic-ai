# Staging office account

Fauzan, 30 Nov 2026: "do it for me", for the staff account that uses staging View as (`docs/STAGING_VIEW_AS.md`).
**Staging only.** Production is never touched. In the real system an office account comes from Accounts and Access
(prepared by one person, approved by another); this one-off step exists because the CEO cannot both prepare and approve.

`infra/staging-office-account.sh` looks up the sign-in name's Microsoft object ID (`az ad user show`), then runs
`office-account.cjs` once as a one-off run of the staging database setup job (the same pattern as
`infra/staging-test-guard.sh`), and puts the job back to its own image and db-setup command.

1. `plan <sign-in name>` (read only): whether that Microsoft account is linked to a Prima account, and to whom.
2. `execute <sign-in name> new-hr-admin`: adds `u-hr-nurshahirah`, a central HR Admin (`pwvsb_officer`, department
   `hr`, no companies), linked to that Microsoft account. The same shape as the HR Admin in the made-up data. When
   that Microsoft account already has one account, the HR Admin becomes its second post (staging post switch,
   `docs/STAGING_VIEW_AS.md`; at most two).
3. `execute <sign-in name> new-sysdev` (Fauzan, 1 Dec 2026: "A new role as system developer and integrator. A global
   admin"; decision card "See all, act as himself"): adds `u-it-sysdev`, the System Developer and Integrator, a central IT
   account with the IT Lead's rights (`itRole` lead), linked to that Microsoft account. He sees every screen through
   staging View as (read only, `infra/view-as-staging-on.sh`) and never acts as another person. Data loading (Fauzan,
   1 Dec 2026: "Make sure it can push in all real data"): the account carries `dataLoader`, so he keys in and bulk loads
   the plain records of every department (`IMPORTABLE_KINDS`: sites, posts, checkpoints, licences, insurance policies
   and guarantees, vehicles, Goodwill's stock, hostels, office staff with IC, Asset Management units and assets, IT
   domains), and holds a monitor access line to every company for one year. Company master records, salary accounts,
   pay approval, arms records and every approval stay with their owners. Run on an account made before this, the step
   adds only the missing flag and lines (audit `STAGING_DATA_LOADER`); a second run changes nothing.
4. `execute <sign-in name> link <prima user id>`: links that Microsoft account to an existing office account that has
   none.

A person types ACCOUNT. One transaction as the restricted owner `prima_owner`, one audit entry
(`STAGING_OFFICE_ACCOUNT` or `ENTRA_LINK`); a second run changes nothing. Refused: linking a Microsoft account that is already linked, an account already linked to another Microsoft account, a system feed, a guard or a site device.
The report never prints the object ID, a URL or a password.

The account gets in through the `all_office` rollout on staging.

Rehearsal on fresh disposable local PostgreSQL only (UTF8):
`node --test --test-concurrency=1 ops/staging-office-account/office-account.pg.test.cjs`
