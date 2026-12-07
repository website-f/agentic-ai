// The System Developer and Integrator's data loading under the real walls (Fauzan, 1 Dec 2026: "Make sure it can push
// in all real data"). Signed in through the restricted NOINHERIT API login, with the access lines the staging step
// gives him (one monitor line per company), he keys in the plain records of every department; the IT Lead without the
// flag cannot; company master records and stock outside Goodwill's store stay refused. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client } from 'pg';
import { GOV_OPS_COMPANY_ID, myt, type PrimaService, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const BASE = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
const LOGIN = 'prima_data_loader_test';
const PASSWORD = 'local-data-loader-test-only';
const TODAY = '2026-12-01';
const NOW = myt(TODAY, '10:00');
const DEV = 'u-it-sysdev';

describe('System Developer and Integrator data loading (PostgreSQL)', () => {
  let db: Db;
  let company: string;
  const sql = async (q: string, p: unknown[] = []) => {
    const c = new Client({ connectionString: BASE });
    await c.connect();
    try {
      return await c.query(q, p);
    } finally {
      await c.end();
    }
  };
  const as = <T>(id: string, fn: (svc: PrimaService, u: User) => Promise<T>) => db.asUser(id, fn, () => NOW);

  before(async () => {
    process.env.DATABASE_URL = BASE;
    await resetDb(BASE, myt(TODAY, '08:00'));
    const dev = {
      id: DEV,
      name: 'Synthetic System Developer',
      title: 'System Developer and Integrator, IT',
      role: 'pwvsb_officer',
      department: 'it',
      itRole: 'lead',
      dataLoader: true,
      companyIds: [],
      siteIds: [],
    };
    await sql('INSERT INTO prima.users (id, data) VALUES ($1, $2)', [DEV, dev]);
    // The access lines the staging step adds: one monitor line per company.
    const ids = (await sql('SELECT id FROM prima.companies ORDER BY id')).rows.map((r) => r.id as string);
    company = ids.find((x) => x.startsWith('co-'))!;
    for (const id of ids)
      await sql('INSERT INTO prima.grants (id, company_id, data) VALUES ($1, $2, $3)', [
        `g-sysdev-${id}`,
        id,
        {
          id: `g-sysdev-${id}`,
          userId: DEV,
          companyId: id,
          scope: 'monitor',
          basis: 'Synthetic data loading test',
          validFrom: TODAY,
          validTo: '2027-12-01',
        },
      ]);
    if (!(await sql('SELECT 1 FROM pg_roles WHERE rolname = $1', [LOGIN])).rowCount)
      await sql(`CREATE ROLE ${LOGIN} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${PASSWORD}'`);
    await sql(`GRANT prima_app TO ${LOGIN}`);
    await sql(`GRANT USAGE ON SCHEMA prima TO ${LOGIN}`);
    await sql(`GRANT SELECT ON prima.users, prima.grants, prima.schema_info TO ${LOGIN}`);
    const url = new URL(BASE);
    url.username = LOGIN;
    url.password = PASSWORD;
    process.env.DATABASE_URL = url.toString();
    db = new Db();
    process.env.DATABASE_URL = BASE;
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  const rows: [string, (c: string) => [string | null, Record<string, unknown>]][] = [
    [
      'site',
      (c) => [
        c,
        {
          code: 'SYN-LOAD-1',
          name: 'Synthetic loaded site',
          client: 'Synthetic client',
          address: '1 Synthetic Road',
          state: 'Selangor',
          lat: 3.1,
          lng: 101.6,
          geofenceM: 150,
          risk: 'low',
          sector: 'private',
        },
      ],
    ],
    ['licence', (c) => [c, { type: 'MOF_REGISTRATION', reference: 'SYN-MOF-0001' }]],
    [
      'vehicle',
      (c) => [
        c,
        {
          plate: 'SYN 1001',
          model: 'Synthetic van',
          kind: 'VAN',
          odometerKm: 1000,
          roadTax: '2027-06-01',
          insurance: '2027-06-01',
          serviceDueOn: '2027-03-01',
          serviceDueKm: 5000,
        },
      ],
    ],
    ['hostel', (c) => [c, { name: 'Synthetic hostel', address: '2 Synthetic Road', beds: 10, tenure: 'RENTED', sector: 'private' }]],
    [
      'insurancePolicy',
      (c) => [
        c,
        {
          kind: 'PUBLIC_LIABILITY',
          insurer: 'Synthetic Insurer',
          policyNo: 'SYN-PL-1',
          sumInsured: 1000000,
          premium: 1000,
          startsOn: '2026-12-01',
          expiresOn: '2027-11-30',
          premiumDueOn: '2026-12-15',
          renewal: 'not_started',
        },
      ],
    ],
    ['stockItem', () => [GOV_OPS_COMPANY_ID, { sku: 'SYN-SKU-1', name: 'Synthetic torch', kind: 'EQUIPMENT', reorderAt: 5, onHand: 10 }]],
    [
      'amUnit',
      () => [
        null,
        {
          code: 'SYN-AM-1',
          type: 'RESIDENTIAL',
          name: 'Synthetic unit',
          town: 'Shah Alam',
          state: 'Selangor',
          ownerEntity: 'Synthetic owner',
          sizeSqft: 900,
          askingRent: 1200,
          status: 'vacant',
          insuranceExpiry: '2027-06-01',
          assessmentDue: '2027-02-28',
          quitRentDue: '2027-05-31',
        },
      ],
    ],
    ['itDomain', () => [null, { name: 'synthetic-load.example', kind: 'domain', registrar: 'Synthetic registrar' }]],
  ];

  it('keys in the plain records of every department under the walls', async () => {
    for (const [kind, make] of rows) {
      const [cid, values] = make(company);
      await as(DEV, (svc, u) => svc.saveRecord(u, kind as never, null, cid, values as never)).catch((e) =>
        assert.fail(`${kind}: ${(e as Error).message}`),
      );
    }
    assert.equal((await sql(`SELECT count(*)::int n FROM prima.sites WHERE data->>'code' = 'SYN-LOAD-1'`)).rows[0].n, 1);
    assert.equal((await sql(`SELECT count(*)::int n FROM prima.am_units WHERE data->>'code' = 'SYN-AM-1'`)).rows[0].n, 1);
    // The office staff form opens for him (IC numbers are his to type when loading staff).
    await as(DEV, (svc, u) => svc.recordForm(u, 'officeStaff', null, company));
  });

  it('the IT Lead without the flag cannot; company master records and stock outside the store stay refused', async () => {
    const [cid, values] = rows[0][1](company);
    await assert.rejects(as('u-it-lead', (svc, u) => svc.saveRecord(u, 'site', null, cid, { ...values, code: 'SYN-LOAD-2' } as never)));
    await assert.rejects(as(DEV, (svc, u) => svc.recordForm(u, 'company', company, company)));
    await assert.rejects(
      as(DEV, (svc, u) =>
        svc.saveRecord(u, 'stockItem', null, company, { sku: 'SYN-SKU-2', name: 'x', kind: 'EQUIPMENT', reorderAt: 1, onHand: 1 } as never),
      ),
    );
  });
});
