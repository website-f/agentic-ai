// One guide for the whole system (Fauzan, 28 Nov 2026: "Make sure the ai guide also knows about all of this. And all of
// the system"). Synthetic data only.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEPARTMENT_GUIDE_SETS,
  DEPT_LINE,
  MemoryStore,
  OFFICE_ALWAYS,
  PrimaService,
  SCREEN_ROWS,
  allGuideCards,
  generateDataset,
  guideCardProblems,
  myt,
} from '../src';

const NOW = myt('2026-11-28', '10:00');
const app = readFileSync(resolve(__dirname, '../../../apps/web/src/App.tsx'), 'utf8');
const LETTER: Record<string, string> = {
  director: 'D',
  pwvsb_officer: 'P',
  company_manager: 'C',
  admin_exec: 'A',
  supervisor: 'S',
  guard: 'G',
  site_device: 'V',
};
/** Every menu entry in App.tsx: view and roles. */
const menu = (() => {
  const nav = app.slice(app.indexOf('const NAV'), app.indexOf('\n];', app.indexOf('const NAV')));
  const out = new Map<string, string[]>();
  for (const m of nav.matchAll(/view:\s*'([^']+)'[\s\S]*?roles:\s*\[([^\]]*)\]/g))
    out.set(
      m[1],
      [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]),
    );
  // The staged HR-IT intake left the menu for everyone (IT gaps D1, 23 Nov 2026): Accounts and Access is the door.
  expect(app).toContain("n.view !== 'hr-it-intake' &&");
  out.delete('hr-it-intake');
  return out;
})();

describe('guide registry: the whole system', () => {
  it('every menu screen has a screen card with the same roles, and no card for a screen that is not in the menu', () => {
    expect(menu.size).toBeGreaterThan(80);
    const rows = new Map(SCREEN_ROWS.map((r) => [r[0], r]));
    for (const [view, roles] of menu) {
      const r = rows.get(view);
      expect(r, `screen card for ${view}`).toBeTruthy();
      expect([...r![2]].sort().join(''), `roles of ${view}`).toBe(
        roles
          .map((x) => LETTER[x])
          .sort()
          .join(''),
      );
    }
    for (const view of rows.keys()) expect(menu.has(view), `${view} is in the menu`).toBe(true);
  });

  it("the central staff's own-line lists match the menu", () => {
    const line = app.slice(app.indexOf('const LINE'), app.indexOf('\n  };', app.indexOf('const LINE')));
    for (const [dept, views] of Object.entries(DEPT_LINE)) {
      const at = line.search(new RegExp(`\\n\\s*${dept}: \\[`));
      expect(at, dept).toBeGreaterThan(-1);
      const list = line.slice(at, line.indexOf(']', at));
      expect([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort(), dept).toEqual([...views].sort());
    }
    const filter = app.slice(app.indexOf("(role !== 'pwvsb_officer' ||"), app.indexOf("(n.view === 'payreq'"));
    expect([...filter.matchAll(/n\.view === '([^']+)'/g)].map((m) => m[1]).sort()).toEqual(
      [...OFFICE_ALWAYS.filter((v) => v !== 'clock' && v !== 'work'), 'hr-it-intake'].sort(),
    );
    expect(app).toContain("n.view === 'work' ||");
  });

  it('every department set is in the guide, once, in both languages', () => {
    const all = allGuideCards();
    const ids = all.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [name, set] of Object.entries(DEPARTMENT_GUIDE_SETS)) for (const c of set) expect(ids, `${name}: ${c.id}`).toContain(c.id);
    expect(all.flatMap(guideCardProblems)).toEqual([]);
  });

  it('each person gets their own line: an IT executive is not told about Finance; the new cards reach the right people', async () => {
    const svc = new PrimaService(new MemoryStore(generateDataset({ today: '2026-11-28', now: NOW })), () => NOW);
    const ids = async (u: string) => svc.guideCards(await svc.user(u)).cards.map((c) => c.id);
    const ex = await ids('u-it-ex1');
    expect(ex).toContain('screen.it');
    expect(ex).toContain('screen.training');
    expect(ex).toContain('training.coach');
    expect(ex).not.toContain('screen.finance');
    expect(ex).not.toContain('posts.set');
    expect(ex.some((id) => id.startsWith('fin'))).toBe(false);
    const cos = await ids('u-cos');
    expect(cos).toContain('posts.set');
    expect(cos.filter((id) => id.startsWith('hr.')).length).toBeGreaterThan(5);
    const ceo = await ids('u-fauzan');
    for (const v of ['finance', 'hr', 'arms', 'training', 'posts', 'assets']) expect(ceo).toContain(`screen.${v}`);
    // A guard sees only the screens a guard has.
    const guard = svc
      .guideCards(await svc.user((await svc.store.list('users', {})).find((u) => u.role === 'guard')!.id))
      .cards.map((c) => c.id)
      .filter((id) => id.startsWith('screen.'));
    // Office (P121): guards also have the read-only SOP and workflows screen.
    expect(guard.sort()).toEqual(
      ['screen.grc', 'screen.it-metrics', 'screen.items', 'screen.memos', 'screen.mine', 'screen.sop']
        .filter((v) => menu.get(v.slice(7))!.includes('guard'))
        .sort(),
    );
  });

  it("Arisha's first read is a short index of the whole guide, not every card in full", async () => {
    const svc = new PrimaService(new MemoryStore(generateDataset({ today: '2026-11-28', now: NOW })), () => NOW);
    const ceo = await svc.user('u-fauzan');
    const idx = svc.arishaGuide(ceo);
    expect(idx.index.length).toBe(svc.guideCards(ceo).cards.length);
    expect(JSON.stringify(idx).length).toBeLessThan(60_000);
    expect(svc.arishaGuide(ceo, 'training.track').cards[0].steps.save.en).toMatch(/start date/);
  });
});
