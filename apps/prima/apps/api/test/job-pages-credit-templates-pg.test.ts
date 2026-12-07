// Company job pages and the lawyer's agreement versions on PostgreSQL (Fauzan, 2 Dec 2026: "Build all"). Synthetic
// data on the throwaway test database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { myt, type PrimaService, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const NOW = myt('2026-11-02', '10:00');
const LAWYER_TEXT = 'LOAN AGREEMENT (lawyer, synthetic). Between {{lender}} and {{company}} for RM{{principal}}. '.repeat(4);

async function admin(sql: string, params: unknown[] = []) {
  const c = new Client({ connectionString: URL });
  await c.connect();
  try {
    return await c.query(sql, params);
  } finally {
    await c.end();
  }
}
const mod = (f: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${f}`), 'utf8');

describe('Company job pages and lawyer agreement versions (PostgreSQL)', () => {
  let db: Db;
  const as = <R>(id: string, fn: (svc: PrimaService, u: User) => Promise<R>) => db.asUser(id, fn, () => NOW);

  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('job pages: refused before the module, then the company head saves links behind the company wall', async () => {
    await assert.rejects(
      as('u-cm-arsh', (svc, u) =>
        svc.setCompanyJobPages(u, 'co-arsh', { facebook: 'https://www.facebook.com/ArshCareers', reason: 'Company page opened' }),
      ),
      /not (installed|switched on)/,
    );
    await admin(mod('company-job-pages-v1.sql'));
    await admin(mod('company-job-pages-v1.sql'));
    await as('u-cm-arsh', (svc, u) =>
      svc.setCompanyJobPages(u, 'co-arsh', {
        facebook: 'https://www.facebook.com/ArshCareers',
        linkedin: 'https://www.linkedin.com/company/arsh',
        reason: 'Company pages opened (synthetic)',
      }),
    );
    await as('u-cm-arsh', (svc, u) =>
      svc.setCompanyJobPages(u, 'co-arsh', {
        facebook: '',
        linkedin: 'https://www.linkedin.com/company/arsh',
        reason: 'Facebook page closed (synthetic)',
      }),
    );
    const board = await as('u-cm-arsh', (svc, u) => svc.vacancies(u));
    assert.equal(board.jobPagesInstalled, true);
    const mine = board.jobPages.find((p) => p.companyId === 'co-arsh')!;
    assert.equal(mine.facebook, null);
    assert.equal(mine.linkedin, 'https://www.linkedin.com/company/arsh');
    // Another company's head cannot read or write it.
    await assert.rejects(
      as('u-cm-sasa', (svc, u) =>
        svc.setCompanyJobPages(u, 'co-arsh', { facebook: 'https://www.facebook.com/x', reason: 'Not mine (synthetic)' }),
      ),
    );
    await assert.rejects(
      db.asUser(
        'u-cm-sasa',
        async (_svc, _u, store) => {
          await store.insert('companyJobPages', {
            id: 'co-arsh',
            companyId: 'co-arsh',
            facebook: null,
            linkedin: null,
            jobstreet: null,
            by: 'x',
            byId: 'u-cm-sasa',
            at: NOW,
            reason: 'Wall test (synthetic)',
            history: [],
          } as never);
        },
        () => NOW,
      ),
    );
    // A link off the channel's own site is refused by the database too.
    await assert.rejects(
      admin(
        `INSERT INTO prima.company_job_pages (id, company_id, data) VALUES ('co-sasa', 'co-sasa', '{"id":"co-sasa","companyId":"co-sasa","facebook":"https://evil.example/","reason":"bad link"}')`,
      ),
    );
    const del = (await admin(`SELECT has_table_privilege('prima_app', 'prima.company_job_pages', 'DELETE') AS d`)).rows[0].d;
    assert.equal(del, false);
  });

  it('agreement papers: own wording until PWVSB legal adds the lawyer version; loans keep their version', async () => {
    const loan = {
      kind: 'LOAN' as const,
      purpose: 'Working capital (synthetic)',
      secured: true,
      principal: 50000,
      ratePct: 8,
      startOn: '2026-09-15',
      termMonths: 12,
      agreementRef: 'AGR-PG-1 (synthetic)',
      templateId: '',
      collateral: 'BENEFICIAL_INTEREST' as const,
      collateralRef: 'BIA-PG-1 (synthetic)',
      chargeCreatedOn: null,
    };
    const first = await as('u-credit', (svc, u) => svc.addCreditLoan(u, 'co-sasa', loan));
    assert.equal(first.templateId, 'loan@v1');
    await assert.rejects(
      as('u-legal', (svc, u) =>
        svc.addLawyerAgreement(u, { key: 'loan', text: LAWYER_TEXT, lawyer: 'Firm (synthetic)', ref: 'L/PG/1', reason: 'Lawyer sent it' }),
      ),
      /not (installed|switched on)/,
    );
    await admin(mod('credit-templates-v1.sql'));
    await admin(mod('credit-templates-v1.sql'));
    await assert.rejects(
      as('u-credit', (svc, u) =>
        svc.addLawyerAgreement(u, { key: 'loan', text: LAWYER_TEXT, lawyer: 'Firm (synthetic)', ref: 'L/PG/1', reason: 'Lawyer sent it' }),
      ),
    );
    const v2 = await as('u-legal', (svc, u) =>
      svc.addLawyerAgreement(u, { key: 'loan', text: LAWYER_TEXT, lawyer: 'Firm (synthetic)', ref: 'L/PG/1', reason: 'Lawyer sent it' }),
    );
    assert.equal(v2.id, 'loan@v2');
    const board = await as('u-credit', (svc, u) => svc.creditAgreementBoard(u));
    assert.equal(board.current.find((a) => a.key === 'loan')!.origin, 'lawyer');
    const second = await as('u-credit', (svc, u) => svc.addCreditLoan(u, 'co-sasa', { ...loan, agreementRef: 'AGR-PG-2 (synthetic)' }));
    assert.equal(second.templateId, 'loan@v2');
    assert.equal((await as('u-credit', (svc, u) => svc.creditAgreementPaper(u, first.id, 'loan'))).id, 'loan@v1');
    const priv = (
      await admin(
        `SELECT has_table_privilege('prima_app', 'prima.credit_templates', 'UPDATE') AS u, has_table_privilege('prima_app', 'prima.credit_templates', 'DELETE') AS d`,
      )
    ).rows[0];
    assert.equal(priv.u, false);
    assert.equal(priv.d, false);
  });
});
