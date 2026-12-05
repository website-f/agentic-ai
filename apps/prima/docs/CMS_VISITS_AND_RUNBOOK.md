# CMS: officer visits and the site runbook

Fauzan, 2 Dec 2026: "Built". The audit had found two CMS jobs still only planned. Both are now in code, source only.

## Officer visits against the route (rule CMS-VISIT-WATCH, Unverified)

- The OM publishes each patrolling officer's route for the day (Guard duty plans > Officer routes).
- CMS > Officer visits lists every visit on today's routes against the site visit the officer started in Prima
  (Sites > site > Site visits), with one of these states:
  - Done.
  - Late: started more than 30 minutes after the planned end.
  - Due now.
  - Missed: nothing by 30 minutes after the planned end.
  - To come.
- Visits the officer made off the plan are listed apart.
- A missed visit is also an alert on CMS > Now, naming the OM who published the route.
- CMS calls the officer and the OM. It changes nothing, and nothing is held against the officer automatically.
- A visit started up to 60 minutes early still counts.
- No module is needed.

## Site runbook (rule CMS-RUNBOOK, Unverified; module `db/modules/site-runbooks-v1.sql`)

- Sites > site > CMS runbook. For each kind of alarm (Guard SOS, panic, intrusion, fire, camera tamper, link lost, AI on
  CCTV or sensor, vehicle on watch, and any other message with no alarm), the runbook holds:
  - the steps CMS takes, in order (up to 8);
  - the most CMS may send to the site device (nothing, an instruction, an alert or an urgent alert);
  - whether CMS may call the police, or Bomba for a fire, itself.
- Writing: the OM covering the site, or the operations managers above them, writes it.
- Approving: the company manager approves it or sends it back, with a comment. Nobody approves their own writing.
- Only the approved version counts. A new version does not change anything until it is approved.
- When CMS sends a message to a site device, the approved runbook for that kind of alarm shows beside the form:
  - A message above it is refused, and the company decides.
  - A message within it records the runbook version.
  - With no approved runbook, CMS may still ask the site to check, and the screen says the company decides.
- The module is not on the release list. It is last on the staging catch-up list. Before it runs, the section says it
  is not installed and CMS works as before.
