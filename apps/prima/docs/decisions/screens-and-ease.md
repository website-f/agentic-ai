# Screens, menu, buttons and staff ease: owner decisions

Moved word for word from CLAUDE.md on 7 Dec 2026 (fix plan item 5: keep CLAUDE.md to the rules that apply now).
Each part keeps its date. Where two parts disagree, the newer dated decision wins. Read this file before changing
this area, and add new decisions here, not to CLAUDE.md.

## Staff ease recheck (Fauzan, 29 Nov 2026)

"Check also ui/ux of the system. Make my staff life easier. Let system do more work." Batches 1 and 2 are built, source only, no
module: `docs/STAFF_EASE.md`.
- Home to-do lines of one kind fold into one line with a count, and every line can be reached.
- The Company Manager gets a guard clock alert by name only after 30 minutes with no action (rule ATT-ESCALATE-CM,
  Policy).
- Menu screens with nothing for the person are hidden (`apps/web/src/quiet-screens.ts`).
- Home and alert lines are in Malay.
- Batch 2 is built too (decision card "Build both batches"; numbers confirmed 29 Nov 2026, "Proceed comfirm"): Prima picks a replacement for a guard who cannot work and the
  roster editor confirms; mileage rates carry forward (rule CLAIM-RATE-CARRY, Policy); guard paper lines for the
  officer at 60/30/14 days and a Monday 14-day renewal list (rule PAPER-REMIND, Policy); FWM Acknowledge all and
  the JA date suggestion; tables over 25 rows open with 20 and wide tables are cards on a phone
  (`apps/web/src/long-tables.ts`).

## Minimal menu (Fauzan, 29 Nov 2026)

"The interface need grouping. To minimize as minimalist as possible." The menu (`apps/web/src/NavMenu.tsx`) shows the
person's main screens, then six closed sections with a count (My work, Operations, People and HR, Money and buying,
Company and governance, IT and tools); one opens at a time, the section of the open screen opens by itself, and search
finds any screen. Browser checks open a closed section (`[data-nav-section]`) when a screen is not showing.

## Remove and How to use on every screen (Fauzan, 29 Nov 2026)

"Make sure staff can understand and use the system. Must be a way to key in or delete upload or download." The screen
toolbar is ? How to use, Upload, Key in, Remove, Download (`docs/SCREEN_TOOLS.md`). Remove takes out a plain record keyed
in by mistake (decision card "Take out of lists, keep on record"): its keepers only, with a reason, kept on record
(`entryRemoved`, audit `record.removed`), left out of lists by both stores, can be put back; refused while another table
points to it; never companies, office staff or tenancies. Only fresh mistakes (Fauzan, 29 Nov 2026: "not active
records"): keyed in through the form in the last 7 days and still at the first step (a claim not yet notified to the
insurer, a work order still open). No module.

## Home lines open where the work is (Fauzan, 1 Dec 2026)

"When it came out to my to do list at main page. Link it directly to pages for me to do." A Home line's link
(`HomeLink`) may name the screen's `tab` and a part of the screen (`anchor`, a `data-anchor` on the page); the screen
takes the tab once on opening (`apps/web/src/screenTarget.ts`, `takeScreenTab`) and the part is scrolled to. Give every
new Home line the tab or part where its work is done; `packages/core/test/home-links.test.ts` checks that each named tab
and part exists. No module.

## Button rules on every screen (Fauzan, 5 Dec 2026)

"Now do night build. I agree with all you propose." The ten changes of the button research are built, source only, no
module (`docs/BUTTON_RULES.md`): `?` and one `•••` screen menu instead of five toolbar links; reason before the decision
buttons, yes solid and no plain; one solid button per group, end/remove in red; a greyed button explains itself when
pressed; Close for a form, Send back (Kembalikan) and Reject (Tolak) for decisions; one named sheet before a step that
cannot be undone and a review sheet before money (`apps/web/src/button-rules.ts`, opt out with `data-no-confirm`), Undo
for 8 seconds after Remove; more than five tabs are a section menu on a phone; card rows with one Open button open on a
tap; zero tiles fold into "Semua baik". Browser checks pressing a final or money button must then press
`[data-confirm-go]`.
