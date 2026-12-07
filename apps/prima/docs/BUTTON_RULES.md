# Button rules on every screen (Fauzan, 5 Dec 2026)

Fauzan, 5 Dec 2026, after the research "Prima: best design for every screen and button" (Claude Doc) and the Figma plan
page "Plan · best design for every button": "Now do night build. I agree with all you propose. I approve what you
recommend. Test and retest all button. Test all workflow. Merge and go live for me."

Source only, no module, no new permission. Every server check (who may act, reasons, no self-approval, second approver)
stays exactly as it was: the changes below are how buttons look and what they say before the screen's own button runs.

## What changed

| # | Change | Where |
|---|--------|-------|
| 1 | The five toolbar links (How to use, Upload, Key in, Remove, Download) are now `?` and one `•••` menu above each screen. Each menu item says what it does; Remove is red and last. | `apps/web/src/ScreenTools.tsx` |
| 2 | Decision bar: on approval rows the reason box comes before the buttons, yes is solid, no is plain, 12 px apart (stacked on a phone). "Refuse" is now "Reject" (Tolak) and "Return"/"Hantar balik" on a decision is "Send back" (Kembalikan). | `styles.css`, word codemod |
| 3 | One solid button per group: a second solid button beside the first shows plain; end/remove buttons are red text on soft red, never the main blue (5 changed from blue to red); 18 broken class names (`btn ghost`, `btn primary`) fixed. | `styles.css`, codemod |
| 4 | A greyed-out button says why: pressing it shows a short note naming the empty boxes beside it, marks them red and moves to the first. | `apps/web/src/button-rules.ts` |
| 5 | One word per action: "Cancel" that only closes a form now says "Close" (Tutup) on 112 buttons; "Cancel" stays for cancelling a request. | word codemod |
| 6 | A step that cannot be undone (end, revoke, cancel X, withdraw, delete, void, cut off, sign someone out) asks once in a sheet naming the item, safe choice first in focus. No sheet when the person has already written a reason beside the button (a text area, or a reason, why, comment or note box), or when the button only opens the form where the step is done. A payment button (Pay, Release payment, Send to bank) shows a review sheet with the amount found on its card, and the go button carries the amount. A record just taken out with Remove can be put back with Undo for 8 seconds. | `button-rules.ts`, `ScreenTools.tsx` |
| 7 | On a phone a screen with more than five tabs shows its open section as one row; a tap lists the other sections, a choice opens it. Desktop keeps the tab strip. | `button-rules.ts` (`startTabMenus`) |
| 8 | On a phone a card row with exactly one Open/View button opens with a tap anywhere on the row (›). | `apps/web/src/long-tables.ts` |
| 9 | 62 labels that still showed in English on Bahasa Melayu screens now have Malay words; "Send back" reads "Kembalikan". | `apps/web/src/i18n.ts` |
| 10 | Two or more tiles that read 0 and are not a warning fold into one green "Semua baik" line naming them; one tap shows them. UNKNOWN never folds. | `apps/web/src/kpis.tsx` |

## How to keep it

- A button that must never ask (it has its own check, or it only opens a form) carries `data-no-confirm`.
- Marked on purpose (retest of 6 Dec 2026, step 5): the named sheet shows only for a button marked `data-step="final"`
  and the money review only for `data-step="money"`; the words on the button no longer decide. The old word guess for
  money matched no real button, so no payment ever showed its review sheet before this change. `scripts/button-steps.cjs`
  (in CI) fails when a button's words read like an ending or paying step, or it calls a payout action, and it has no
  mark: mark it, or give it `data-no-confirm` when the step can be undone. A screen component that takes its button
  words through a prop (`submit=`, `button=`) takes `step="final" | "money" | "safe"`. 49 buttons are marked final and
  7 money (asset rent paid, branch settlement paid, payout recorded, regular payment paid, guard advance and cash
  hand-out paid).
- Browser checks: tabs at phone width sit behind the section menu; `scripts/phone-tabs.cjs` opens it before a tab is pressed.
- A screen whose tabs must stay a strip on a phone wraps them in `[data-keep-tabs]`.
- The words: Close (form only), Cancel/Withdraw + what (a request), Send back (to fix), Reject (final no), Approve, Pay +
  amount. Malay: Tutup, Batalkan/Tarik balik, Kembalikan, Tolak, Luluskan, Bayar.
- Tests: `scripts/button-rules.test.mjs` (the sheet follows the mark, the check's words, folded tiles).

## Not done in this build

- A step-by-step approval timeline on every approval needs each flow's own step data; it is drawn in Figma (board 2)
  and left for a later pass per flow.
- The Telefon quick action on the no-show list needs guard phone numbers on the guard record, which Prima does not hold.
- Grouping department sections under headings (Figma board 7) needs each department's grouping; the phone section menu
  is a flat list for now.
