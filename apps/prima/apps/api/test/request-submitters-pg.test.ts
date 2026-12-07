// Who submits payment requests, on PostgreSQL (Fauzan, 29 Nov 2026: "Company leader or the person needed"): the company
// head names a person who already works for the company; that person's request is saved through the restricted login.
// Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { myt } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-11-28', '09:00');
const base = {
  title: 'Mock HQ bond',
  purpose: 'Yearly bond renewal (mock data).',
  amount: 1500,
  payee: 'Mock insurer Bhd',
  dueOn: '2026-12-10',
  calc: 'Quote Q-9 (mock)',
  evidence: ['quote.pdf'],
  subject: 'finance',
};
let db: Db;

describe('Payment request submitters (PostgreSQL)', () => {
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('a person the company head names submits through the restricted login; removed, they cannot', async () => {
    const { co, staffId } = await db.asUser(
      'u-cm-sasa',
      async (svc, u) => {
        const list = await svc.financeRequests.list(u);
        const c = list.submitters[0];
        return { co: c?.companyId ?? '', staffId: c?.candidates.find((x) => !x.id.startsWith('u-cm-'))?.id ?? '' };
      },
      () => NOW,
    );
    assert.ok(staffId, 'a synthetic staff member with access to the company');
    await assert.rejects(
      db.asUser(
        staffId,
        (svc, u) => svc.financeRequests.create(u, co, base),
        () => NOW,
      ),
      /company head/,
    );
    await db.asUser(
      'u-cm-sasa',
      (svc, u) => svc.financeRequests.setSubmitter(u, co, { userId: staffId, on: true, reason: 'Keeps the HQ bond papers (mock)' }),
      () => NOW,
    );
    await assert.rejects(
      db.asUser(
        staffId,
        (svc, u) => svc.financeRequests.setSubmitter(u, co, { userId: staffId, on: false, reason: 'Removing myself (mock)' }),
        () => NOW,
      ),
      /company head/,
    );
    const r = await db.asUser(
      staffId,
      (svc, u) => svc.financeRequests.create(u, co, base),
      () => NOW,
    );
    assert.equal(r.created.byId, staffId);
    const seen = await db.asUser(
      'u-cm-sasa',
      (svc, u) => svc.financeRequests.list(u),
      () => NOW,
    );
    assert.ok(seen.requests.some((x) => x.id === r.id));
    await db.asUser(
      'u-cm-sasa',
      (svc, u) => svc.financeRequests.setSubmitter(u, co, { userId: staffId, on: false, reason: 'Moved to another desk (mock)' }),
      () => NOW,
    );
    await assert.rejects(
      db.asUser(
        staffId,
        (svc, u) => svc.financeRequests.create(u, co, base),
        () => NOW,
      ),
      /company head/,
    );
  });
});
