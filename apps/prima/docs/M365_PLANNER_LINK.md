# Microsoft Planner link: set-up guide

Status (2 Dec 2026): **both ways built, both off.** Changes coming back from Planner into Prima are built and tested.
Sending Prima tasks out to Planner is built too (`apps/api/src/planner-graph.ts`, plan step 7; Fauzan, 2 Dec 2026,
card "Build now, switch on in January"). It stays off until `PLANNER_OUT_ENABLED=true`; until then the stand-in
(`mockPlannerGateway`) is used and nothing reaches Microsoft. The Microsoft use board shows this link On only when
both ways are set.

Owner rule WORK-PLANNER (Fauzan, 27 Oct 2026, P1): remote and branch work tasks live in both Prima and Planner,
Planner preferred. A change made in Planner wins when it is newer than the last change in Prima.

## What already works: Planner to Prima

- Route: `POST /api/integrations/planner/v1/tasks` with body `{ "records": [ ... ] }`, up to 1,000 tasks per call.
- Each record needs the Planner task `id` and `lastModifiedDateTime`. Optional fields: `title` (5 or more characters),
  `dueDateTime`, `percentComplete`.
- A task that reaches 100% in Planner is marked done in Prima with "Completed in Microsoft Planner" as its proof. It
  still goes to the manager to accept. A change older than Prima's last change is skipped.
- Every call is signed like the other feeds (`verifyFeed` in `apps/api/src/auth.ts`):
  - header `x-api-key` = the Planner feed key;
  - header `x-timestamp` = the current time (ISO 8601); calls more than 5 minutes off are refused;
  - header `x-signature` = HMAC-SHA256, in hex, of `<timestamp>.<raw body>` made with the Planner signing secret.
- The call runs as the integration user `u-planner-sync` (or `PLANNER_FEED_USER_ID`), which can only send this feed.

## Set-up steps (joint set-up day, staging first)

1. The IT admin creates the two secrets and types them straight into the staging server settings:
   `PLANNER_API_KEY` and `PLANNER_SIGNING_SECRET`. They never go in chat, a document or a flow's plain text.
2. The IT admin builds the sender on the Microsoft side. Power Automate cannot make the HMAC signature by itself, so
   use a Logic App (Standard, with an inline code step) or a small Azure Function that:
   - reads changed tasks from the one approved Planner plan, using Microsoft Graph (`Tasks.Read.All`, application, admin consent);
   - signs and posts them to the route above, at most every 15 minutes;
   - keeps the two secrets in Azure Key Vault.
3. Check with one IT staff test task: finish it in Planner, then confirm it shows as done in Prima with the Planner proof.

## Prima to Planner: the sender (built, off)

- Every 15 minutes (`PLANNER_SYNC_MINUTES`, at least 5) the Planner system sign-in `u-planner-sync` (or
  `PLANNER_FEED_USER_ID`) sends the work tasks waiting for Planner, the same as IT pressing Send to Planner.
- A new task is created in the approved plan with its title, due date (5.30 pm Malaysia time on the due day) and the
  person assigned by their Microsoft link (their Entra account id); a person with no link goes in unassigned.
- A task Prima already sent is updated with Planner's version check (`If-Match`): title, due date, and 100% when done
  in Prima. A task deleted in Planner is made again.
- A refusal is kept on the task as an error with Microsoft's status number only (never Microsoft's reply or the
  secret) and is tried again on the next run.
- Settings, typed straight into the server settings by the IT admin:
  - `PLANNER_OUT_ENABLED=true` (with the owner's go);
  - `ENTRA_TENANT_ID`;
  - `PLANNER_CLIENT_ID` and `PLANNER_CLIENT_SECRET`: an app with `Tasks.ReadWrite.All` (application) and admin consent;
  - `PLANNER_PLAN_ID`: the approved plan's id from Planner. Prima uses this plan for new tasks, not the stand-in id
    `mock-plan-pwvsb` in rule WORK-PLANNER.
- Check on staging with one IT staff test task: send it, see it in Planner assigned to that person, finish it in
  Planner and see it done in Prima with the Planner proof.

Switch-on: on in staging now (Fauzan, 2 Dec 2026: "Yes but switch must on"), once the Planner settings above are given.
