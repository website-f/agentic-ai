# Train my team

Fauzan, 28 Nov 2026: "The biggest problem now is staff that climb the ladder. Dont know how to train staff under him to
do the things needed."

Screen **Train my team** (People and HR menu, next to Staff posts), for office staff. It is built on the staff posts map
(`docs/STAFF_POSTS.md`): it adds no permission and changes nobody's post. Prima keeps who coached whom on which line of
their post, flags what is late, and people decide.

## What is built

1. **Skill list per post.** Each person's list is their post's lines from the staff posts map: what the post must do,
   what it decides ("Decides: ..., with a written reason") and HR's own job description lines. When HR changes a line on
   Staff posts, the list follows.
2. **Coaching in three steps** (rule TEAM-TRAINING): *Shown how*, then *Did it with the manager*, then *Does it alone*.
   The coach signs each step with a comment, in that order, once. *Does it alone* also needs what the coach saw (the
   proof, or the record it is in). The coach is the person's line manager (org chart, `lineManagerOf`), or that
   manager's own manager standing in. Nobody signs their own line.
3. **Handover.** The person leaving a post writes open work, contacts and how things are done for the new holder (a
   manager can write one for someone under them who has gone). Only the new holder answers: *I got it all*, or
   *Something is missing* with what. The handover goes to someone in the writer's own line or who holds the same post.
4. **New manager track** (90 days). Anyone with staff under them can be put on it by their own line manager, the HR
   Director or the CEO, never by themself. Ten leading habits, due by day 30, 60 or 90 (`LEAD_TRACK`): meet each person,
   get the handover, choose who to coach first, give work as tasks with proof, weekly 1:1s, take a skill through all
   three steps with each person, approve with reasons and never your own, name backups, the team doing at least half
   its lines alone, and a 90-day talk with their own manager. The same signers sign each item with a comment.
5. **Progress.** The coach sees their team (done alone, not started, no sign in 30 days). Their manager sees each team
   under them with the new manager's track and handover. The HR Director, central HR and the group leaders see every
   manager in the group, sorted by overdue track items and stuck people.

Tabs: My team, My new manager track, Teams under me, Whole group, Handovers, My own skills.

It does not rate, move, pay or discipline anyone, and it does not replace the HR training log (courses, hours, HRD Corp)
or the role competency matrix (licences and assessed skills, `docs/QUALITY_AND_COMPLIANCE.md`). Weekly 1:1s and tasks
with proof stay in My work; the track item is signed by the manager who saw them happen.

## Rule

`TEAM-TRAINING` in `packages/core/src/rules.ts`: `{ trackDays: 90, stuckDays: 30, teamReadyShare: 0.5 }`, label
**Policy** (decision card 28 Nov 2026: "Build all five parts"; the 30-day stuck flag and the half-ready target are the built defaults). Changing the numbers is a change to the rule.

## Database module (Fauzan runs it with the others after the merge)

| Module | File | Tables | Notes |
| --- | --- | --- | --- |
| `team_training` | `db/modules/team-training-v1.sql` | `prima.coach_signs`, `prima.lead_tracks`, `prima.post_handovers`; functions `prima.training_staff`, `prima.training_whole`; trigger `post_handovers_answer_only` | Not in `db/release-manifest.json`. Needs no other module (reads `prima.post_notes` from staff-posts-v1 when present). Repeat-safe. RLS forced. Signs and tracks: the app role only adds rows as itself and never for its own account (no update, no delete); readable by office staff accounts, and the app shows each person only their own line. Handovers: readable by the two people, the writer, the line managers named on the row, and the group leaders, the HR Director and central HR; only the new holder answers, and only the answer may change. |

Before the module is run the screen shows the skill lists and every sign is refused with a clear message.

## In the guide and Arisha

The guide cards `training.coach`, `training.track`, `training.handover` and `posts.set`
(`packages/core/src/team-training-guide.ts`) explain each job step by step. They show in the Guide tab, Arisha's
`task_guide`, the Prima helper and the trainer, only to the people allowed to do the job.

## Checks

- `packages/core/test/team-training.test.ts`: skill lists, who sees what, three steps in order with proof, no self-sign,
  only the line manager or their manager coaches, stuck after 30 days, the track (start, sign, overdue, HR Director),
  handovers (who writes, who answers, who sees).
- `apps/api/test/team-training-pg.test.ts` (PostgreSQL 16): refused in words before the module; repeat-safe, RLS forced;
  signs, audit and the manager's view; the database refuses own coaching, signing as someone else, "alone" without
  proof, changing or deleting a sign, a guard reading; a self-started track; handover readers and answer-only updates.
