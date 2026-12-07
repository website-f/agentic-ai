# Operations (sites, guards, deployment, duties): owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## MC panel check and deployment proposal (Fauzan, 30 Nov 2026)

Shahirah's OPS 4 and OPS 6; "Agreed all your recommend. Panel also goverment hospital or clinic and panel of private
clinic. And also private hospital". Prima cannot tell a forged MC by itself: HR keys in the MC panel (government
hospitals and clinics, private panel clinics, private hospitals) as a fourth HR list; a sick or hospital leave from a
place off the panel, or of 3 days or more, waits for the person deciding to record the clinic check (how, who, the
answer, once); a clinic that did not confirm blocks approval; an MC next to a rest day is flagged only (rule
LEAVE-MC-CHECK, Unverified). Needs module `db/modules/mc-panel-v1.sql` after hr-lists-v1 (not on the release list).
Guard duty plans > Deployment proposal: the OM types the client's posts, shifts and terms; Prima works out guards on
duty, relief and the month's price, ticks each term and the law (12-hour shift, rest day, 104 hours of overtime a
month), and downloads a page for the client with the client's terms only (no cost, margin or law lines) (`packages/core/src/deployment-proposal.ts`,
rule DEPLOY-PROPOSAL, Unverified). Planning only, nothing saved, no module.
Site parameters (Fauzan, 1 Dec 2026: "so client has realistic in deploy amount of guards"): each post can carry the
premise's busiest-hour vehicles and visitors, cameras, patrol route and round interval, and a two-person tick; Prima
works out the guards each post needs (`sizePost`), flags a lower number and a lone guard at night, and the client's page
shows "Why this many guards" (rule DEPLOY-SIZING, Unverified). Premise survey (same day, combined with the site
parameters): the OM records gates (24 hours or by day), busiest-hour vehicles and visitors, lobbies, cameras, patrol
route and risk; Prima lists the posts the premise needs with the reason for each (`recommendPosts`), Use these posts fills
them in, each post runs on the shifts ticked, and a tick shows each shift's needed against planned guards. Still planning only, no module.

## Audit fixes from Shahirah's walkthrough (Fauzan, 1 Dec 2026)

"1. Proceed 2. Proceed 3. Proceed 4. Proceed 5. Read only names and staff number 6. Ok". Source only, no module
(`docs/AUDIT_FIXES_2026-12-01.md`): contract-end take-back goes to the OM for 7 days, then the OD or OGM, then the COO
after 14 days; the storekeeper counts what arrived and each missing item is explained, then recovered with proof or
written off by the COO (rule CLOSE-OUT); a missing client slip after the 10th is on the company manager's to-do by name
and the month's invoice waits for it or a COO go with a reason; sites heading over their man-hours or over without
approval are on the OD's or OGM's to-do and reach the COO from 3 days before pay; IT reads guard names and staff
numbers only, never a person's record.

## Guard duties run in Prima (Fauzan, 3 Dec 2026)

"Work run in prima need to be ready"; "Make it at all sites not just pilot" (replaces "work runs in JA" of 4 Nov for
guard duties). Guard duty plans are made from the published monthly roster (its duty times and, with the client's
permission, its break plan); a site with no published roster keeps the shift list. Each guard sees My duties on their
own phone and marks each duty done, or not done with a reason, once (rule OPS-DUTY-RUN, Policy; minutes confirmed 4 Dec 2026); the OM
sees done, late, not done and missed. Publishing again keeps marked duties. Needs module `db/modules/duty-marks-v1.sql`
after cleaning-ops-v1 (not on the release list; last on the staging catch-up list). `docs/CLEANING_AND_DUTY_PLANNER.md`.

## Arms trading switch (Fauzan, 7 Dec 2026)

"Arms trading can be off for now. Make sure the button can be turn on by cos." Arms trading and import stay off. The
CEO or the Chief of Staff (not the Deputy CoS) can switch it on or off on Arms control, with a reason that names an
approved, complete dealer licence; every switch is audited. The CoS sees only the switch, not arms detail
(`switchesArmsTrading` in `packages/core/src/access.ts`).
