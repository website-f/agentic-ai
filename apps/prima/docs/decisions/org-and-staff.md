# Posts, team training and the guide: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Staff posts (Fauzan, 28 Nov 2026)

Screen Staff posts: one table of every post (jawatan) in hierarchy order, who fills it, who it reports to, who is under each holder, and what it must do and approve (`docs/STAFF_POSTS.md`). A post is the account's job fields; the settable posts are the Accounts and Access kinds, so there is one role model. The Chief of Staff, the Deputy or the CEO sets a post directly with a reason (decision card, 28 Nov 2026: "HR Director or CEO sets directly"); never their own, a leader's or the CEO's. Needs module `db/modules/staff-posts-v1.sql` after accounts-access-v1 (not on the release list). Structure answers (Fauzan, 28 Nov 2026): sector heads (a Company Manager leading up to 5 companies' heads, reporting to the CEO; rule ORG-SECTOR), ACT reports to the Chairman and the CEO, dotted lines per post, a Deputy FD who also leads a Finance team (named deputy of Finance in the Org chart), at most 7 manager layers and a site officer over 30 guards (rule ORG-LAYERS, checks only), planned numbers set in the app, PDPA under the Operations Director, and an automatic RACI table (`packages/core/src/raci.ts`). No legal chart ("No need").

## Train my team (Fauzan, 28 Nov 2026)

"The biggest problem now is staff that climb the ladder. Dont know how to train staff under him to do the things needed." Screen Train my team (`docs/TEAM_TRAINING.md`), source only: each person's skill list is their post's lines from Staff posts; the line manager (or that manager's manager) coaches each line in three signed steps (shown how, did it with the manager, does it alone with proof), never their own; the person leaving a post writes a handover the new holder confirms; a 90-day new manager track is started and signed by the person's own manager, the HR Director or the CEO; progress shows to the coach, their manager and the HR Director, central HR and leaders. Rule TEAM-TRAINING is Policy (decision card 28 Nov 2026: "Build all five parts"). Needs module `db/modules/team-training-v1.sql` (not on the release list).

## The guide knows the whole system (Fauzan, 28 Nov 2026)

"Make sure the ai guide also knows about all of this. And all of the system." Every department's guide cards are registered in `packages/core/src/guide-registry.ts`, and every menu screen has a screen card (`packages/core/src/screen-guide.ts`, kept in step with `apps/web/src/App.tsx` by a test). Arisha reads a short index first, then one card. Register any new card set there (`docs/GUIDE_FOR_THE_WHOLE_SYSTEM.md`). No new permission and no module.
