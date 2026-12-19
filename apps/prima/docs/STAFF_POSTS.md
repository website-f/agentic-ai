# Staff posts and hierarchy

Fauzan, 28 Nov 2026: "Staff mapping so we can set what staff for what post. What it need to do. What staff underhim",
and "Make sure you table out the mapping. So we can see the organizational hierarchy and structure and chart."

Decision card, 28 Nov 2026: **"HR Director or CEO sets directly"**: the Chief of Staff, the Deputy Chief of Staff or the
CEO sets a person's post straight away with a reason. No second approval.

"Post" here means a job position (jawatan), not a guard post at a site.

## What is built

Screen **Staff posts** (People and HR menu, next to Org chart), for office staff:

1. **Post map table**: every post in the group in hierarchy order (indented by level, CEO at the top). Columns: post and
   its status (Filled, Vacant, Short of plan, Over plan), unit, reports to, planned number, who fills it, how many staff
   are under the holders. Filters: leaders, central departments, operations, company offices; search by post, unit or
   name.
2. **Duties** (per row): what the post must do, what it approves or decides, the owner decision it comes from, then
   HR's own job description lines. Under it, each holder with their manager and the staff directly under them.
3. **My post**: the signed-in person's post, duties, who they report to and who is directly under them.
4. **Set a staff member's post** (CoS, DCoS, CEO, and the central staff the ACT Director switches on under "Who sets staff posts": the HR Administrator and the IT team at the start; a money post waits for the CoS, DCoS or CEO only while the ACT Director has the approval on, which starts off): choose the person and the post, plus the details the post needs
   (company for an office post, Finance team, ACT team, side, regions, states). It changes at once.
5. **Job description lines** (CoS, DCoS, CEO): up to 20 lines per post, added to the built-in duties.
6. **Staff with no post** and **Post changes** history (group leaders, the HR Director and central HR).

Who sees names: group leaders, the HR Director and central HR see every holder. Everyone else sees the whole list of
posts and duties, but names only in their own line (people above them, everyone under them, units they head; a company
head also sees their own office). Other holders show as a count.

## Structure changes from the best-practice comparison (Fauzan, 28 Nov 2026)

The comparison doc "PWVSB group structure: best practice compared" gave nine recommendations. Fauzan's answers:
"1. We create sector head direct to ceo. Sector head cover 5 companies head. Sector head is also companies head. 2. Yes.
Chairman and ceo also. 3. Yes 4. No need 5. Yes and he also one of finance team 6. Yes 7. Yes 8. Under ops director.
9. Yes. Automate raci".

| Point | What is built |
| --- | --- |
| 1 Sector heads | **Company sectors** section: the CEO or the HR Director (CoS, DCoS) sets a sector (name, 1 to 5 licensed companies, one sector per company) and its head, who must be the Company Manager of one of its companies and keeps that company. The sector head reports to the CEO; the other company heads (and GMs) in the sector report to the sector head (`lineManagerOf`), so their work, leave and claims go there. Companies in no sector stay under the COO. Rule ORG-SECTOR (`maxCompanies: 5`). A sector head's own post is not changed from here until another head is named. No new data access: another company's records still need a company access line. |
| 2 ACT | The ACT Director reports to the Chairman and the CEO (audit plan, findings, appointment to both; day-to-day admin to the CEO). |
| 3 Dotted lines | Each post lists its dotted (functional) lines, for example company heads to HR, their Finance team and Arms Control; Regional OMs and OMs to the company heads; CMS monitors only. Shown in the table and in each post's duties. |
| 4 Legal chart | Not built (Fauzan: "No need"). |
| 5 Deputy FD | Post **Account Manager (Deputy Finance Director, also leads a Finance team)** (Fauzan, 17 Dec 2026: "Account manager is the deputy finance director. It is called account manager"): the Finance team leader named deputy of Finance in the Org chart. The other 6 team leaders report to them; they report to the FD and still count as one of the 7 team leaders. A check flags a named deputy who is not a team leader. |
| 6 Layers | Rule ORG-LAYERS: at most 7 manager layers from the CEO to the front line, and a site officer wherever a patrolling officer has more than 30 guards rostered today. **Structure checks** shows both (group leaders, the HR Director and central HR). Prima never moves anyone. |
| 7 Headcount | The CoS, DCoS or CEO sets the planned number of any non-leader post in the app, with a reason; it replaces the built-in number. Sector heads are planned at one per 5 companies. |
| 8 PDPA | The PDPA office sits under the Operations Director (the line in `lineManagerOf` already did). |
| 9 RACI | **Who does what (RACI)**: 19 key decisions (`packages/core/src/raci.ts`) by post, each with its owner decision. Prima fills in who holds each post today and flags rows where nobody holds the deciding post or one person would prepare and decide, so the table follows every post change. Names follow the same visibility as the post map. Changing an approver is still a change to that module's rule. |

## One role model

A post is the set of job fields on the account (`role`, `department`, `itRole`, `financeRole`, `fwmRole`, `procRole`,
`actRole`, `opsTier`, `marketingRole`, ...). These are the fields every screen and approval already checks, so this adds
no new permission. The settable posts are exactly the kinds of account in Accounts and Access (`ACCOUNT_TEMPLATES`,
`prima.acc_templates()`). The reporting lines come from the org chart (`lineManagerOf`, `docs/ORG_STRUCTURE.md`); a
post's "reports to" is the default, and a head or the HR Director can still set another line for one person there.

Not set here: leaders' posts (Chairman, Vice Chairman, CEO, COO, FD, CoS, DCoS, OGM, Operations Director), posts set by
their own decision (ACT Director, Asset Director, credit officer, branch manager), patrolling and site officers (JA
app), and nobody's own post. Setting a post keeps the person's org chart line and any unit they head. Moving into a
company office post sets the one company and ends their other company access lines (office staff see their own company
only); moving out of an office post clears the company, and company access is then given in Accounts and access.

The planned numbers come from the owner decisions: IT 1 + 1 + 4, FWM 1 + 1 + 3 + 1, Finance 7 leaders, 7 deputies, 14
data entry, ACT 1 + 1 + 2 + 2, Procurement 1 + 1 + 2, Marketing 1 + 1 + 7, each licensed company 1 head and 2 to 8
executives. Where no number is decided the table shows "Not set".

## Database module (Fauzan runs it with the others after the merge)

| Module | File | Tables | Notes |
| --- | --- | --- | --- |
| `staff_posts` | `db/modules/staff-posts-v1.sql` | `prima.post_changes`, `prima.post_notes`, `prima.post_sectors` (with trigger `post_sectors_check`: one sector per company, licensed companies only, head is a Company Manager of one of them), `prima.post_plans`, function `prima.set_staff_post` | Not in `db/release-manifest.json`. Run **after** `accounts-access-v1` (and after `marketing-accounts-v1` and `finance-account-manager-v1` if those posts should be settable). Repeat-safe. RLS forced. The app role only reads `post_changes`; `prima.set_staff_post` is the only way it changes a post and checks every rule again. `post_notes` written only by the CoS, DCoS or CEO as themselves. No delete. |

Before the module is run the table shows the posts from each account and every change is refused with a clear message.

## Checks

- `packages/core/test/staff-posts.test.ts`: the catalogue and tree, every sample account holds a post, who sees what,
  setting a post (history, audit, office move ending access, details each post needs), refusals, job description lines;
  sectors and their lines, sector rules, ACT and PDPA lines, dotted lines, the Deputy FD, planned numbers, checks and RACI.
- `apps/api/test/staff-posts-pg.test.ts` (PostgreSQL 16): refused in words before the module; needs accounts-access-v1;
  repeat-safe, RLS forced; the account, history and audit written; office move ends access; the database refuses
  bypasses (other people, own account, leaders, the CEO, Asset Director, unknown post, missing team, direct writes);
  job description lines; history hidden from IT; sectors (chart follows, sector head's post refused, direct writes by IT,
  a company in two sectors and an outside head refused, more than 5 companies refused); planned numbers.

## New posts on an existing access (Fauzan, 7 Dec 2026)

"Orbit doesnt have assistant post & Nova doesnt has data entry in staff post. Can cos create a new post for this";
decision card "New post on an existing access". The Chief of Staff, the Deputy or the CEO adds a post (name, company
or central unit, reports to, duties) under Staff posts > Add a post and picks the existing post whose access it uses.
It gives no new permission: a person is put in it only if they already hold that post (in that company when one is
set), and their access still comes from their account. One added post per person; a post with holders keeps its base
and company; an empty post with nothing under it can be ended. Every change needs a reason and is audited
(`org.post_custom_added`, `org.post_custom_changed`, `org.post_custom_holder`, `org.post_custom_ended`). Needs module
`db/modules/custom-posts-v1.sql` after staff-posts-v1 (not on the release list; last on the staging catch-up list).
