# The guide knows the whole system (Fauzan, 28 Nov 2026)

Fauzan, 28 Nov 2026: "Review all. Make sure the ai guide also knows about all of this. And all of the system".

Before this, the AI guide (Arisha's `task_guide`, the Prima helper, the trainer and the Guide tab) read only the cards
that had been registered, and most department card sets had never been registered. Now:

- `packages/core/src/guide-registry.ts` registers every department's cards in one place: HR, Finance, Central Admin,
  Special Ops, ACT, Operations, the company office, work rebalancing, Train my team and Staff posts, and the screens.
  A new card set is added there, and the test fails if a set is left out.
- `packages/core/src/screen-guide.ts` gives every screen in the menu a short card (`screen.<view>`): what it is for and
  who uses it, in English and BM. A person sees only the cards for screens in their own menu, using the same roles,
  always-visible list and department lines as `apps/web/src/App.tsx`. The test compares the two so they cannot drift.
- Arisha first gets a short index (id, title, screen, purpose) and then reads one card in full by its id. That keeps
  each question small (the whole index is under 60 KB).
- The trainer prefers a task card over a screen card when both match, and walk-throughs use task cards only.
- In the Guide tab the screen cards sit in a folded section "Skrin saya / My screens".

Nothing here gives anyone a new permission: the guide only describes what the person may already do, and every action
is still checked by the server. No new database module.

Checks: `packages/core/test/guide-registry.test.ts` and `packages/core/test/guide-cards.test.ts`.
