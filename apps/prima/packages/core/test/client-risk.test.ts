import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, addDays, clientRisk, generateDataset, myt } from '../src';

// Clients at risk (12 Dec 2026, rule CRM-RISK, proposed). Synthetic data only.
const TODAY = '2026-11-04';
const NOW = myt(TODAY, '10:00');

describe('clientRisk (pure)', () => {
  const crit = { tone: 'crit' as const, what: 'red' };
  const warn = { tone: 'warn' as const, what: 'amber' };
  const unknown = { tone: 'unknown' as const, what: 'unknown' };
  it('counts red 3 and amber 1, never unknown', () => {
    const r = clientRisk({ stage: 'active', contractEndsOn: null, renewalOpen: false, issues: [crit, warn, unknown, unknown] }, TODAY);
    expect(r.score).toBe(4);
    expect(r.level).toBe('watch');
    expect(r.reasons).toEqual(['red', 'amber']);
  });
  it('doubles near the contract end or with a renewal open', () => {
    const near = clientRisk({ stage: 'active', contractEndsOn: addDays(TODAY, 120), renewalOpen: false, issues: [crit] }, TODAY);
    expect(near).toMatchObject({ score: 6, level: 'high', nearEnd: true });
    const far = clientRisk({ stage: 'active', contractEndsOn: addDays(TODAY, 400), renewalOpen: false, issues: [crit] }, TODAY);
    expect(far).toMatchObject({ score: 3, level: 'watch', nearEnd: false });
    const renewal = clientRisk({ stage: 'renewal', contractEndsOn: null, renewalOpen: true, issues: [crit] }, TODAY);
    expect(renewal.score).toBe(6);
  });
  it('does not score clients already leaving or ended', () => {
    for (const stage of ['offboarding', 'ended'] as const)
      expect(clientRisk({ stage, contractEndsOn: null, renewalOpen: false, issues: [crit, crit, crit] }, TODAY).level).toBe('none');
  });
});

async function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  const om = await svc.user('u-om-klang');
  const acct = (await svc.clientBoard(om)).accounts.find((a) => a.canAct && a.stage === 'active' && a.companyId === 'co-sasa')!;
  // Two complaints open for 20 days (red each) and the contract ending in 100 days: well past the At risk line.
  const old = myt(addDays(TODAY, -20), '09:00');
  await store.update('clientAccounts', acct.id, {
    contractEndsOn: addDays(TODAY, 100),
    complaints: [1, 2].map((n) => ({
      id: `cc-risk-${n}`,
      at: old,
      by: 'Synthetic OM',
      from: 'Synthetic client',
      via: 'call' as const,
      what: `Synthetic complaint ${n}`,
      siteId: null,
      resolvedAt: null,
      resolvedBy: null,
      resolution: null,
      docIds: [],
    })),
  });
  return { svc, acct, cm: await svc.user('u-cm-sasa'), cmOther: await svc.user('u-cm-arsh'), coo: await svc.user('u-coo') };
}

describe('Clients at risk in the CRM', () => {
  it('ranks the client At risk on the CRM board and marks the client board row', async () => {
    const { svc, acct, cm } = await setup();
    const row = (await svc.crmBoard(cm)).clients.find((c) => c.id === acct.id)!;
    expect(row.risk.level).toBe('high');
    expect(row.risk.nearEnd).toBe(true);
    expect(row.risk.reasons.some((r) => r.includes('Synthetic complaint'))).toBe(true);
    const board = (await svc.clientBoard(cm)).accounts.find((a) => a.id === acct.id)!;
    expect(board.risk.level).toBe('high');
  });
  it('never shows another company their risk list', async () => {
    const { svc, acct, cmOther } = await setup();
    const other = await svc.crmBoard(cmOther);
    expect(other.clients.some((c) => c.id === acct.id)).toBe(false);
  });
  it('gives the COO one line in the existing list, opening the At risk tab', async () => {
    const { svc, coo } = await setup();
    const home = await svc.home(coo);
    const items = 'todo' in home ? (home as { todo: { title: string; go: { view: string; tab?: string } }[] }).todo : [];
    const line = items.find((t) => t.title.startsWith('Clients at risk:'));
    expect(line?.go).toEqual({ view: 'clients', tab: 'risk' });
  });
});
