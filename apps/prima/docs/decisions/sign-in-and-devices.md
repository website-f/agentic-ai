# Sign-in, signed-in computers and site devices: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Signed-in computers and Microsoft Intune (Fauzan, 29 Nov 2026)

Gap review round 3 item 3 "Yes"; decision card "Remote sign-out and lock"; "Yes intune"; "To laptop". A Prima tab left
alone locks (rule WEB-IDLE-LOCK: 60 minutes for money and HR jobs, 120 for others; Fauzan, 1 Dec 2026) and needs a new Microsoft sign-in with
the password. IT > Signed-in computers lists each person's tabs; anyone signs out their own from another device, the CEO
or the IT Manager signs out anyone's with a reason (only the CEO a group leader's). Only the browser label and times are
kept. Needs module `db/modules/web-sessions-v1.sql` (not on the release list); `WEB_SESSION_REQUIRED=true` once every
browser runs the current Prima. Remote control of company PCs and laptops is Microsoft Intune and Remote Help, set up by
IT, not Prima: `docs/IT_MICROSOFT_AND_PRIMA.md` and the IT guide cards in `packages/core/src/it-microsoft-guide.ts`.
Fauzan, 29 Nov 2026: unused annual leave still lapses on 31 December; daily cash workers' statutory cover "no need for now".

## Site phone sign-in and site log lock (Fauzan, 30 Nov 2026)

Shahirah's OPS 1-12 test: "who is gonna sign in as site devices?" Decision card "Prima device code": no person signs in as
the shared site phone. The OM covering the site asks (Sites > site > Site phone), the IT Manager or IT Lead approves with a
comment (never their own; IT > Systems and access), the OM shows a one-time code at the post, the phone keeps its own key,
and IT, the CEO or the OM cuts it off with a reason (rule SITE-DEVICE-LINK, Unverified values). Off unless
`SITE_DEVICE_SIGNIN=on` with `SITE_DEVICE_SECRET` and rollout `site_devices`. Needs module
`db/modules/site-device-links-v1.sql`; `db/modules/site-log-lock-v1.sql` makes post log lines and task sign-offs
write-once and gate records gain only their exit (no delete before 2 years). Neither is on the release list.
`docs/SITE_DEVICE_DUTY.md` section 6. Office staff see My work > Duty as "My details" (Duty is the guard's own screen);
the OM sets site tasks in Sites > site > "Site tasks for the site device".

## Sign-in check set by HR (Fauzan, 1 Dec 2026)

"authenticator requested once a day or a week"; "let hr set what needed for each staff"; decision card "HR sets per
staff in Prima"; "Let act director and ceo wont need authenticator. Just done once a month". HR (the HR Administrator
or the HR Director, never their own line) sets each office person's idle lock (30/60/120/240 minutes) and how often a
fresh Microsoft sign-in with the password is needed (daily or weekly; defaults daily for money and HR jobs, weekly for
others); the CEO and the ACT Director are fixed at monthly (rule SIGNIN-CHECK, `packages/core/src/web-sessions.ts`).
The API reads `auth_time` from the web app's ID token on a new tab line; a due check is 401 code `signin_check` and
the web signs in with `prompt=login`. Whether the Authenticator shows is the tenant's MFA policy (IT). Needs module
`db/modules/sign-in-checks-v1.sql` after web-sessions-v1 (not on the release list) and `SIGNIN_CHECK=on`, each with
the CEO's go. `docs/IT_MICROSOFT_AND_PRIMA.md` section 2.

## Guard phone app for every guard (Fauzan, 7 Dec 2026)

"Built trial only need to be fully build"; card "Full build, on now everywhere"; "Ja app also run. We do parallel. With
data import from ja app." The guard phone app is no longer limited to the synthetic test guard: rollout `guard_phones`
(every guard and site supervisor, with `GUARD_PHONE=on`) is set on staging by `infra/staging-all-on.sh` and in
production's first setup (`ops/production/README.md`). JA keeps running beside it and its data keeps being imported.
No module. `docs/GUARD_PHONE.md`.
