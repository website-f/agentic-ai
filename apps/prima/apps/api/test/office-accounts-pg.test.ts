// P75: office accounts against a real local PostgreSQL (the tests reset it). Run with DATABASE_URL pointing at a
// throwaway local database, as rls.test.ts.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { Pool } from 'pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CENTRAL_EMPLOYER_IDS, dateOf, fromMs, verifyChain, type AuditEntry, type AuthorityGrant, type Person, type User } from '@prima/core';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';
import { OfficeController } from '../src/controllers';
import { linkEntra } from '../src/entra-link';
import { officePayload, officeSign, type OfficeCall } from '../src/office';
import { AccountRefused, FULL_ACCESS_BASIS, accountsHandler, checkAccountInput, mergeOfficeAccounts, fullAccessGrantId, upsertOfficeAccount } from '../src/office-accounts';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
process.env.DEV_TOKEN_SECRET = process.env.DEV_TOKEN_SECRET ?? 'test-secret';
const SECRET = 'o'.repeat(40);
const OID = '0a0a0a0a-0000-4000-8000-0000000000f1';

describe('office accounts in the database', () => {
  let pool: Pool;
  let db: Db;
  const user = async (id: string) => (await pool.query('SELECT data FROM prima.users WHERE id = $1', [id])).rows[0]?.data as User | undefined;
  const audits = async (id: string) =>
    (await pool.query(`SELECT data FROM prima.audit WHERE data->>'action' = 'OFFICE_ACCOUNT' AND data->>'entityId' = $1 ORDER BY seq`, [id])).rows.map((r) => r.data as AuditEntry);
  const upsert = async (input: unknown, by = 'Agentic Office') => {
    const c = await pool.connect();
    try {
      return await upsertOfficeAccount(c, input, by);
    } finally {
      c.release();
    }
  };

  before(async () => {
    await resetDb(URL);
    pool = new Pool({ connectionString: URL, max: 2 });
    db = new Db();
  });
  after(async () => {
    await pool.end();
    await db.onModuleDestroy();
  });

  it('creates the person their own u-off- account, audited, and nothing else', async () => {
    const before = (await pool.query('SELECT count(*)::int AS n FROM prima.users')).rows[0].n as number;
    const got = await upsert({ officeUserId: 'us_01jstaff', name: 'Siti Aminah', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-sasa'] });
    assert.deepEqual(got, { id: 'u-off-us_01jstaff', name: 'Siti Aminah', role: 'pwvsb_officer', companyIds: ['co-sasa'], created: true, closed: false });
    assert.deepEqual(await user('u-off-us_01jstaff'), { id: 'u-off-us_01jstaff', name: 'Siti Aminah', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-sasa'], siteIds: [] });
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM prima.users')).rows[0].n, before + 1);
    const a = await audits('u-off-us_01jstaff');
    assert.equal(a.length, 1);
    assert.equal(a[0].actor, 'Agentic Office');
    assert.equal(a[0].companyId, 'co-sasa');
    assert.match(a[0].summary, /created: pwvsb_officer for co-sasa/);
    const chain = (await pool.query('SELECT data FROM prima.audit ORDER BY seq')).rows.map((r) => r.data as AuditEntry);
    assert.equal(verifyChain(chain), null);
  });

  it('updates only the allowed fields; what IT recorded stays', async () => {
    const c = await pool.connect();
    try {
      await linkEntra(c, 'u-off-us_01jstaff', OID, 'IT Manager');
    } finally {
      c.release();
    }
    const got = await upsert({ officeUserId: 'us_01jstaff', name: 'Siti Aminah binti Ali', title: 'Branch manager', role: 'admin_exec', companyIds: ['co-arsh'] });
    assert.equal(got.created, false);
    const u = await user('u-off-us_01jstaff');
    assert.deepEqual(u, { id: 'u-off-us_01jstaff', name: 'Siti Aminah binti Ali', title: 'Branch manager', role: 'admin_exec', companyIds: ['co-arsh'], siteIds: [], entraOid: OID });
    assert.match((await audits('u-off-us_01jstaff'))[1].summary, /updated: admin_exec for co-arsh \(was pwvsb_officer for co-sasa\)/);
  });

  it('refuses other records, unknown companies, roles and fields, and changes nothing', async () => {
    const fauzan = await user('u-fauzan');
    const n = (await pool.query(`SELECT count(*)::int AS n FROM prima.audit`)).rows[0].n as number;
    const tries: [unknown, RegExp][] = [
      [{ id: 'u-fauzan', officeUserId: 'us_01jstaff', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['co-sasa'] }, /cannot set id/],
      [{ officeUserId: 'u-fauzan;', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['co-sasa'] }, /office user id/],
      [{ officeUserId: 'us_01jother', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['co-nowhere'] }, /No Prima company co-nowhere/],
      [{ officeUserId: 'us_01jother', name: 'X', title: '', role: 'company_manager', companyIds: ['co-sasa'] }, /role must be one of/],
      [{ officeUserId: 'us_01jother', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['co-sasa'], opsTier: 'ceo' }, /cannot set opsTier/],
      [{ officeUserId: 'us_01jother', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['co-sasa'], leadership: 'cos' }, /cannot set leadership/],
      [{ officeUserId: 'us_01jother', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['co-sasa'], integration: 'ja' }, /cannot set integration/],
      [{ officeUserId: 'us_01jother', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['co-sasa'], entraOid: OID }, /cannot set entraOid/],
      [{ officeUserId: 'us_01jother', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['co-sasa'], department: 'director_office' }, /department must be one of/],
      [{ officeUserId: 'us_01jother', name: 'X', title: '', role: 'admin_exec', companyIds: ['co-sasa'], department: 'hr' }, /in hr must be central staff/],
    ];
    for (const [input, why] of tries) await assert.rejects(upsert(input), (e: Error) => e instanceof AccountRefused && why.test(e.message));
    await assert.rejects(upsert({ officeUserId: 'us_01jother', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['co-sasa'] }, ' '), /who is making/);
    assert.deepEqual(await user('u-fauzan'), fauzan);
    assert.equal(await user('u-off-us_01jother'), undefined);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM prima.audit`)).rows[0].n, n);
  });

  it('leaves a closed account as it is', async () => {
    await pool.query(`UPDATE prima.users SET data = data || '{"accessClosedFrom":"2026-01-01"}'::jsonb WHERE id = 'u-off-us_01jstaff'`);
    const was = await user('u-off-us_01jstaff');
    const got = await upsert({ officeUserId: 'us_01jstaff', name: 'Someone Else', title: '', role: 'pwvsb_officer', companyIds: ['co-sasa'] });
    assert.equal(got.closed, true);
    assert.deepEqual(await user('u-off-us_01jstaff'), was);
    assert.equal((await audits('u-off-us_01jstaff')).length, 2);
  });

  it('serves the office system call over HTTP, and refuses a person-signed one', async () => {
    const env = { OFFICE_SIGNING_SECRET: SECRET } as NodeJS.ProcessEnv;
    const server = createServer((req, res) => void accountsHandler(pool, env)(req, res));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (call: OfficeCall, body: string) => {
      const ts = new Date().toISOString();
      return fetch(`${base}/accounts`, {
        method: 'POST',
        body,
        headers: { 'content-type': 'application/json', 'x-office-ts': ts, 'x-office-user': call.user, 'x-office-via': call.via, 'x-office-signature': officeSign(SECRET, officePayload(ts, 'POST', '/accounts', call, body)) },
      });
    };
    try {
      const body = JSON.stringify({ officeUserId: 'us_01jhttp', name: 'Ali bin Abu', title: 'Supervisor', role: 'pwvsb_officer', companyIds: ['co-sasa'] });
      const no = await post({ user: 'u-fauzan', via: 'person' }, body);
      assert.equal(no.status, 401);
      assert.equal(await user('u-off-us_01jhttp'), undefined);
      const r = await post({ user: '', via: 'system' }, body);
      assert.equal(r.status, 200);
      assert.equal(((await r.json()) as { id: string }).id, 'u-off-us_01jhttp');
      assert.equal((await user('u-off-us_01jhttp'))?.role, 'pwvsb_officer');
      const bad = await post({ user: '', via: 'system' }, JSON.stringify({ officeUserId: 'us_01jhttp2', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['co-nowhere'] }));
      assert.equal(bad.status, 400);
      assert.deepEqual(await bad.json(), { message: 'No Prima company co-nowhere.' });
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('lists the companies for the office: id, name and other names, nothing else', async () => {
    const list = await new OfficeController(db).companies();
    const all = (await pool.query(`SELECT id FROM prima.companies`)).rows.map((r) => r.id as string);
    // P81: the central employers first (no company record), then every company record.
    assert.deepEqual(list.map((c) => c.id).sort(), [...CENTRAL_EMPLOYER_IDS, ...all].sort());
    assert.ok(list.length > 0);
    for (const c of list) assert.deepEqual(Object.keys(c).sort(), ['aliases', 'id', 'name']);
    assert.ok(list.some((c) => c.id === 'co-sasa' && /Sasa/.test(c.name)));
    assert.ok(list.some((c) => c.id === 'pwvsb' && /PW Venture/.test(c.name) && c.aliases.includes('Unit HR')));
    assert.ok(list.some((c) => c.id === 'goodwill' && c.aliases.includes('Operasi Johor')));
  });

  it('a new office account signs in through the office like any staff record', async () => {
    const u = await db.asUser('u-off-us_01jhttp', async (_svc, me) => me);
    assert.equal(u.id, 'u-off-us_01jhttp');
  });

  it('P110: central staff mapped to a licensed company without a record accept the confidentiality rule (filed under the group)', async () => {
    // pwvsb_officer for co-sasa with no staff record, so co-sasa is not open to it at the database.
    const got = await upsert({ officeUserId: 'us_p110conf', name: 'Synthetic Demo Staff', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-sasa'] });
    assert.deepEqual([got.role, got.personId], ['pwvsb_officer', undefined]);
    const row = await db.asUser('u-off-us_p110conf', async (svc, me) => svc.acceptConfidentiality(me));
    assert.equal(row.userId, 'u-off-us_p110conf');
    assert.equal((await db.asUser('u-off-us_p110conf', async (svc, me) => svc.confidentiality(me))).accepted, true);
    const a = (await pool.query(`SELECT company_id FROM prima.audit WHERE data->>'action' = 'confidentiality.accept' AND data->>'entityId' = $1`, ['u-off-us_p110conf'])).rows;
    assert.deepEqual(a, [{ company_id: 'pwvsb' }]);
  });


  // P81: the real staff are loaded as office staff records; a sign-in the office makes is linked to its own record.
  describe('linking the account to the person', () => {
    const person = (id: string, companyId: string, name: string, extra: Partial<Person> = {}): Person => ({
      id,
      companyId,
      branchId: companyId === 'pwvsb' ? 'br-pwvsb-hq' : '',
      staffNo: '',
      name,
      nationality: '' as Person['nationality'],
      idMasked: '',
      dob: '',
      phone: '',
      role: 'office',
      status: 'active',
      hiredOn: '',
      faceEnrolledOn: null,
      ...extra,
    });
    const add = (p: Person) => pool.query(`INSERT INTO prima.people (id, company_id, data) VALUES ($1, $2, $3)`, [p.id, p.companyId, p]);

    before(async () => {
      await add(person('pr-p81-mail', 'pwvsb', 'Synthetic Mail Person', { email: 'mail.person@example.test', otherEmails: ['mail.hq@example.test'] }));
      await add(person('pr-p81-other', 'pwvsb', 'Synthetic Other Mailbox', { email: 'other.person@example.test', otherEmails: ['other.hq@example.test'] }));
      await add(person('pr-p81-name', 'co-sasa', 'Synthetic Name Only'));
      await add(person('pr-p81-twin1', 'co-arsh', 'Synthetic Twin'));
      await add(person('pr-p81-twin2', 'co-arsh', 'Synthetic Twin'));
      await add(person('pr-p81-inas', 'co-inas', 'Synthetic Inas Staff', { email: 'inas.staff@example.test' }));
      await add(person('pr-p81-left', 'pwvsb', 'Synthetic Leaver', { email: 'left@example.test', status: 'left' }));
      // A company's own office staff member whose facts HR has filled in, to use their own screens below.
      await add(
        person('pr-p81-hq', 'co-sasa', 'Synthetic Sasa HQ', {
          email: 'sasa.hq.staff@example.test',
          staffNo: 'SASAP81',
          nationality: 'MY',
          idMasked: '900101-**-***1',
          dob: '1990-01-01',
          phone: '012-000 0000',
          hiredOn: '2024-01-02',
          branchId: 'br-sasa-1',
          basicPay: 3000,
        }),
      );
    });

    it('links by email, any case, any of the person mailboxes; a central employer account is central staff', async () => {
      const got = await upsert({ officeUserId: 'us_p81mail', name: 'Mail Person', title: 'Branch manager', role: 'admin_exec', companyIds: ['pwvsb'], email: 'Mail.Person@Example.TEST' });
      assert.equal(got.personId, 'pr-p81-mail');
      assert.equal(got.role, 'pwvsb_officer');
      const u = await user('u-off-us_p81mail');
      assert.equal(u?.personId, 'pr-p81-mail');
      assert.equal(u?.role, 'pwvsb_officer');
      assert.equal((u as unknown as Record<string, unknown>).email, undefined, 'the email is never stored on the account');
      assert.match((await audits('u-off-us_p81mail'))[0].summary, /linked to staff record pr-p81-mail \(same email\)/);
      const other = await upsert({ officeUserId: 'us_p81other', name: 'Someone', title: 'Staff', role: 'pwvsb_officer', companyIds: ['pwvsb'], email: 'other.hq@example.test' });
      assert.equal(other.personId, 'pr-p81-other');
      // The linked sign-in reads its own record through the company wall.
      const mine = await db.asUser('u-off-us_p81mail', async (_svc, me, store) => (me.personId ? store.get('people', me.personId) : undefined));
      assert.equal(mine?.name, 'Synthetic Mail Person');
    });

    it('P109: a licensed company office staff member stays central staff with their own record; a branch manager manages it', async () => {
      const input = { officeUserId: 'us_p81inas', name: 'Inas Staff', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-inas'], email: 'inas.staff@example.test' };
      const got = await upsert(input);
      assert.deepEqual([got.personId, got.role, got.companyIds], ['pr-p81-inas', 'pwvsb_officer', ['co-inas']]);
      const u = await user('u-off-us_p81inas');
      assert.deepEqual([u?.role, u?.companyIds, u?.personId], ['pwvsb_officer', ['co-inas'], 'pr-p81-inas']);
      assert.match((await audits('u-off-us_p81inas'))[0].summary, /created: pwvsb_officer for co-inas; linked to staff record pr-p81-inas \(same email\)/);
      // Idempotent: the office's next call (still "staff") changes nothing.
      const again = await upsert(input);
      assert.deepEqual([again.role, again.companyIds, again.personId], ['pwvsb_officer', ['co-inas'], 'pr-p81-inas']);
      const a = await audits('u-off-us_p81inas');
      assert.equal(a.length, 2);
      assert.doesNotMatch(a[1].summary, /\(was /);
      assert.deepEqual(await user('u-off-us_p81inas'), u);
      // An account P81 made admin_exec from its record is brought to the level the office asks, audited, record kept.
      await pool.query(`UPDATE prima.users SET data = data || '{"role":"admin_exec"}'::jsonb WHERE id = 'u-off-us_p81inas'`);
      const down = await upsert(input);
      assert.deepEqual([down.role, down.companyIds, down.personId], ['pwvsb_officer', ['co-inas'], 'pr-p81-inas']);
      assert.match((await audits('u-off-us_p81inas'))[2].summary, /updated: pwvsb_officer for co-inas \(was admin_exec for co-inas\)/);
      // The office makes them a branch manager: the company manager view (admin_exec), that one company, same record.
      const bm = await upsert({ ...input, title: 'Branch manager', role: 'admin_exec' });
      assert.deepEqual([bm.role, bm.companyIds, bm.personId], ['admin_exec', ['co-inas'], 'pr-p81-inas']);
      // And back to staff.
      assert.equal((await upsert(input)).role, 'pwvsb_officer');
    });

    it('links by the same name in the same company when the record has no email', async () => {
      const got = await upsert({ officeUserId: 'us_p81name', name: '  synthetic   NAME only ', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-sasa'] });
      assert.deepEqual([got.personId, got.role, got.companyIds], ['pr-p81-name', 'pwvsb_officer', ['co-sasa']]);
      assert.match((await audits('u-off-us_p81name'))[0].summary, /\(same name\)/);
    });

    it('P176: links by the full name when the sign-in mailbox is not on the record, only when exactly one fits', async () => {
      await add(person('pr-p176-full', 'co-sasa', 'Synthetic Full Name Binti Test', { email: 'hr.listed@example.test' }));
      const got = await upsert({ officeUserId: 'us_p176full', name: 'SYNTHETIC FULL NAME BINTI TEST', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-sasa'], email: 'personal@example.test' });
      assert.deepEqual([got.personId, got.role, got.companyIds], ['pr-p176-full', 'pwvsb_officer', ['co-sasa']]);
      assert.match((await audits('u-off-us_p176full'))[0].summary, /\(same full name\)/);
      // A second sign-in of the same name: the record is held, so no link.
      const second = await upsert({ officeUserId: 'us_p176full2', name: 'Synthetic Full Name Binti Test', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-sasa'], email: 'other@example.test' });
      assert.equal(second.personId, undefined);
      // Two records of the name (one with an email): never a guess.
      await add(person('pr-p176-dup1', 'co-arsh', 'Synthetic Dup Person', { email: 'dup1@example.test' }));
      await add(person('pr-p176-dup2', 'co-arsh', 'Synthetic Dup Person', { email: 'dup2@example.test' }));
      const dup = await upsert({ officeUserId: 'us_p176dup', name: 'Synthetic Dup Person', title: '', role: 'pwvsb_officer', companyIds: ['co-arsh'], email: 'x@example.test' });
      assert.equal(dup.personId, undefined);
      // A leaver of that name is not theirs; nor a record in a company the office did not name.
      await add(person('pr-p176-left', 'co-arsh', 'Synthetic Gone Person', { email: 'gone@example.test', status: 'left' }));
      assert.equal((await upsert({ officeUserId: 'us_p176left', name: 'Synthetic Gone Person', title: '', role: 'pwvsb_officer', companyIds: ['co-arsh'], email: 'y@example.test' })).personId, undefined);
      assert.equal((await upsert({ officeUserId: 'us_p176else', name: 'Synthetic Full Name Binti Test', title: '', role: 'pwvsb_officer', companyIds: ['co-arsh'], email: 'z@example.test' })).personId, undefined);
    });

    it('never guesses, never takes a held record, never a company the office did not name, never a leaver', async () => {
      const twin = await upsert({ officeUserId: 'us_p81twin', name: 'Synthetic Twin', title: '', role: 'pwvsb_officer', companyIds: ['co-arsh'] });
      assert.deepEqual([twin.personId, twin.role], [undefined, 'pwvsb_officer'], 'two records of that name: the owner links by hand');
      const held = await upsert({ officeUserId: 'us_p81held', name: 'X', title: '', role: 'pwvsb_officer', companyIds: ['pwvsb'], email: 'mail.person@example.test' });
      assert.equal(held.personId, undefined, 'already linked to another sign-in');
      // The office mapped this person to Sasa; their record is in Inas: no link and no Inas access.
      const elsewhere = await upsert({ officeUserId: 'us_p81else', name: 'X', title: '', role: 'admin_exec', companyIds: ['co-sasa'], email: 'inas.staff@example.test' });
      assert.deepEqual([elsewhere.personId, elsewhere.role, elsewhere.companyIds], [undefined, 'admin_exec', ['co-sasa']]);
      // A branch manager of a licensed company never reaches a central staff record.
      const bm = await upsert({ officeUserId: 'us_p81bm', name: 'Synthetic Other Mailbox', title: '', role: 'admin_exec', companyIds: ['co-arsh'], email: 'other.person@example.test' });
      assert.deepEqual([bm.personId, bm.role, bm.companyIds], [undefined, 'admin_exec', ['co-arsh']]);
      const left = await upsert({ officeUserId: 'us_p81left', name: 'Synthetic Leaver', title: '', role: 'pwvsb_officer', companyIds: ['pwvsb'], email: 'left@example.test' });
      assert.equal(left.personId, undefined);
      for (const id of ['u-off-us_p81twin', 'u-off-us_p81held', 'u-off-us_p81else', 'u-off-us_p81bm', 'u-off-us_p81left'])
        assert.equal((await user(id))?.personId, undefined, id);
    });

    it('links later: an account made before the record existed is linked to it when it is found, at the same level', async () => {
      const input = { officeUserId: 'us_p81later', name: 'Synthetic Later', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-arsh'], email: 'later@example.test' };
      const first = await upsert(input);
      assert.deepEqual([first.personId, first.role], [undefined, 'pwvsb_officer']);
      await add(person('pr-p81-later', 'co-arsh', 'Synthetic Later', { email: 'later@example.test' }));
      const second = await upsert(input);
      assert.deepEqual([second.personId, second.role, second.companyIds], ['pr-p81-later', 'pwvsb_officer', ['co-arsh']]);
      assert.match((await audits('u-off-us_p81later'))[1].summary, /updated: pwvsb_officer for co-arsh; linked to staff record pr-p81-later/);
    });

    it('P92: relink after the office corrected the email: the wrong record and Microsoft link go, the id stays', async () => {
      await add(person('pr-p92-wrong', 'pwvsb', 'Synthetic Wrong Record', { email: 'wrong.p92@example.test' }));
      await add(person('pr-p92-right', 'pwvsb', 'Synthetic Right Record', { email: 'right.p92@example.test' }));
      const base = { officeUserId: 'us_p92fix', name: 'Synthetic Fixed', title: 'HR', role: 'pwvsb_officer', companyIds: ['pwvsb'] };
      const first = await upsert({ ...base, email: 'wrong.p92@example.test' });
      assert.equal(first.personId, 'pr-p92-wrong', 'the typo found someone else');
      const c = await pool.connect();
      try {
        await linkEntra(c, 'u-off-us_p92fix', '0a0a0a0a-0000-4000-8000-0000000000f2', 'IT Manager');
      } finally {
        c.release();
      }
      // Without relink, a linked account keeps its record (P81): the stale link the office must clear.
      const plain = await upsert({ ...base, email: 'right.p92@example.test' });
      assert.equal(plain.personId, 'pr-p92-wrong');
      const fixed = await upsert({ ...base, email: 'right.p92@example.test', relink: true });
      assert.equal(fixed.id, 'u-off-us_p92fix', 'the same account, so its Prima history stays');
      assert.equal(fixed.personId, 'pr-p92-right');
      assert.equal(fixed.relinked, true);
      const u = await user('u-off-us_p92fix');
      assert.equal(u?.personId, 'pr-p92-right');
      assert.equal(u?.entraOid, undefined, 'the old Microsoft account is let go of');
      const a = await audits('u-off-us_p92fix');
      assert.match(a[a.length - 1].summary, /linked to staff record pr-p92-right \(same email\); relinked after the office corrected their details \(let go of staff record pr-p92-wrong and a Microsoft account\)/);
      // The wrong record is free again for its own person.
      const theirs = await upsert({ officeUserId: 'us_p92wrong', name: 'Synthetic Wrong Record', title: '', role: 'pwvsb_officer', companyIds: ['pwvsb'], email: 'wrong.p92@example.test' });
      assert.equal(theirs.personId, 'pr-p92-wrong');
      // Nothing matches the corrected details: no record at all, never the old one.
      const none = await upsert({ ...base, officeUserId: 'us_p92wrong', email: 'nobody.p92@example.test', relink: true });
      assert.equal(none.personId, undefined);
      assert.equal((await user('u-off-us_p92wrong'))?.personId, undefined);
      const chain = (await pool.query('SELECT data FROM prima.audit ORDER BY seq')).rows.map((r) => r.data as AuditEntry);
      assert.equal(verifyChain(chain), null);
    });

    it('P109: the company office staff member has their own details, clock, leave and claims, and no company screen', async () => {
      const got = await upsert({ officeUserId: 'us_p81hq', name: 'Sasa HQ', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-sasa'], email: 'sasa.hq.staff@example.test' });
      assert.deepEqual([got.personId, got.role, got.companyIds], ['pr-p81-hq', 'pwvsb_officer', ['co-sasa']]);
      await db.asUser('u-off-us_p81hq', async (svc, me) => {
        assert.ok(JSON.stringify(await svc.myDuty(me)).includes('Synthetic Sasa HQ'), 'My details shows their own record');
        assert.equal((await svc.myStaffClock(me)).allowed, true, 'staff clock');
        assert.equal((await svc.staffClaims(me)).canClaim, true, 'claims');
        const leave = await svc.requestLeave(me, { personId: 'pr-p81-hq', kind: 'ANNUAL', from: '2099-01-05', to: '2099-01-05', reason: 'Family matter (synthetic)' } as never);
        assert.equal((leave as { personId: string }).personId, 'pr-p81-hq', 'leave');
      });
      // Own records only: no company is visible and the company screens are refused (separate requests: a refusal
      // ends the request's transaction).
      const as = <R>(fn: Parameters<typeof db.asUser<R>>[1]) => db.asUser('u-off-us_p81hq', fn);
      assert.deepEqual(await as(async (svc, me) => svc.visibleCompanies(me)), []);
      await assert.rejects(as(async (svc, me) => svc.people(me, 'co-sasa')), 'the company staff list');
      await assert.rejects(as(async (svc, me) => svc.sites(me, 'co-sasa')), 'the company sites');
      await assert.rejects(as(async (svc, me) => svc.attendance(me, 'co-sasa', '2026-11-17')), 'the company attendance');
      assert.deepEqual((await as(async (svc, me) => svc.leaveRequests(me, { status: 'all' }))).rows, [], 'nobody else leave to decide');
      // Another office staff record of the same company is not theirs to ask leave for.
      await assert.rejects(as(async (svc, me) => svc.requestLeave(me, { personId: 'pr-p81-name', kind: 'ANNUAL', from: '2099-01-06', to: '2099-01-06', reason: 'Synthetic' } as never)));
      // A branch manager of the same company (admin_exec) has the company manager view.
      const bm = await upsert({ officeUserId: 'us_p109bm', name: 'Synthetic Sasa Manager', title: 'Branch manager', role: 'admin_exec', companyIds: ['co-sasa'] });
      assert.equal(bm.role, 'admin_exec');
      await db.asUser('u-off-us_p109bm', async (svc, me) => {
        assert.deepEqual((await svc.visibleCompanies(me)).map((c) => c.id), ['co-sasa']);
        assert.ok(Array.isArray(await svc.sites(me, 'co-sasa')));
      });
    });

    it('P106: hr for central staff, refused on admin_exec (asked or from the staff record), department changed on relink', async () => {
      const base = { officeUserId: 'us_p106dev', name: 'Synthetic Developer', title: 'Owner', role: 'pwvsb_officer', companyIds: ['pwvsb'] };
      // Central staff in procurement first (the Goodwill item import), then hr (the staff directory), then none.
      const first = await upsert({ ...base, department: 'procurement' });
      assert.deepEqual([first.id, first.role, first.created], ['u-off-us_p106dev', 'pwvsb_officer', true]);
      assert.equal((await user('u-off-us_p106dev'))?.department, 'procurement');
      const hr = await upsert({ ...base, department: 'hr' });
      assert.deepEqual([hr.id, hr.role, hr.created], ['u-off-us_p106dev', 'pwvsb_officer', false]);
      assert.equal((await user('u-off-us_p106dev'))?.department, 'hr');
      // The HR wall is theirs now (the staff directory's preparer).
      const walls = await db.asUser('u-off-us_p106dev', async (_svc, me) => me.department);
      assert.equal(walls, 'hr');
      // Idempotent: the same call again changes nothing on the account.
      const before = await user('u-off-us_p106dev');
      await upsert({ ...base, department: 'hr' });
      assert.deepEqual(await user('u-off-us_p106dev'), before);
      // A department change on relink (the office corrected their details) is applied too, and none drops it.
      await add(person('pr-p106-dev', 'pwvsb', 'Synthetic Developer', { email: 'p106.dev@example.test' }));
      const relinked = await upsert({ ...base, email: 'p106.dev@example.test', relink: true, department: 'transport' });
      assert.deepEqual([relinked.personId, relinked.relinked, relinked.role], ['pr-p106-dev', true, 'pwvsb_officer']);
      assert.equal((await user('u-off-us_p106dev'))?.department, 'transport');
      await upsert({ ...base, email: 'p106.dev@example.test' });
      assert.equal((await user('u-off-us_p106dev'))?.department, undefined);
      const a = await audits('u-off-us_p106dev');
      assert.match(a[0].summary, /created: pwvsb_officer for pwvsb, procurement/);
      assert.match(a[1].summary, /updated: pwvsb_officer for pwvsb, hr/);
      assert.ok(a.some((x) => /pwvsb, transport.*relinked/.test(x.summary)), 'the relink names the new department');

      // Never on admin_exec (asked by the office), nor on a licensed company's own office staff (their staff record).
      const n = (await pool.query(`SELECT count(*)::int AS n FROM prima.audit`)).rows[0].n as number;
      await assert.rejects(upsert({ officeUserId: 'us_p106bm', name: 'X', title: '', role: 'admin_exec', companyIds: ['co-sasa'], department: 'hr' }), /in hr must be central staff/);
      await add(person('pr-p106-inas', 'co-inas', 'Synthetic Inas HR', { email: 'p106.inas@example.test' }));
      await assert.rejects(
        upsert({ officeUserId: 'us_p106inas', name: 'Synthetic Inas HR', title: '', role: 'pwvsb_officer', companyIds: ['co-inas'], email: 'p106.inas@example.test', department: 'hr' }),
        /in hr must be central staff.*co-inas/,
      );
      assert.equal(await user('u-off-us_p106bm'), undefined);
      assert.equal(await user('u-off-us_p106inas'), undefined);
      assert.equal((await pool.query(`SELECT count(*)::int AS n FROM prima.audit`)).rows[0].n, n, 'a refusal changes nothing');
      // The same person in procurement is fine (central staff with their own record in that company).
      const inas = await upsert({ officeUserId: 'us_p106inas', name: 'Synthetic Inas HR', title: '', role: 'pwvsb_officer', companyIds: ['co-inas'], email: 'p106.inas@example.test', department: 'procurement' });
      assert.deepEqual([inas.role, inas.personId], ['pwvsb_officer', 'pr-p106-inas']);
      const chain = (await pool.query('SELECT data FROM prima.audit ORDER BY seq')).rows.map((r) => r.data as AuditEntry);
      assert.equal(verifyChain(chain), null);
    });
  });
  it('P178: once Prima sets (or clears) a post on Staff posts, the office no longer asks its own level over it', async () => {
    const mod = (name: string) => readFileSync(resolve(__dirname, `../../../../db/modules/${name}.sql`), 'utf8');
    for (const m of ['accounts-access-v1', 'staff-posts-v1', 'office-staff-posts-clear-v1']) await pool.query(mod(m));
    await upsert({ officeUserId: 'us_01jpost', name: 'Nur Post', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-sasa'] });
    // P191: with Staff posts switched on, the office's level never sets the role, even before any post change.
    await upsert({ officeUserId: 'us_01jpost', name: 'Nur Post', title: 'Branch manager', role: 'admin_exec', companyIds: ['co-arsh'] });
    assert.equal((await user('u-off-us_01jpost'))!.role, 'pwvsb_officer');
    assert.equal((await user('u-off-us_01jpost'))!.title, 'Staff');
    // A new account starts as staff with no post, whatever level the office asks.
    await upsert({ officeUserId: 'us_01jp191new', name: 'Synthetic New', title: 'Group HOD', role: 'admin_exec', companyIds: ['co-arsh'] });
    const fresh = (await user('u-off-us_01jp191new'))!;
    assert.equal(fresh.role, 'pwvsb_officer');
    assert.equal(fresh.title, 'Staff');
    assert.equal(fresh.department, undefined);
    await db.asUser('u-fauzan', (svc, u) => svc.posts.setPost(u, { userId: 'u-off-us_01jpost', post: 'hr', reason: 'Synthetic post from Staff posts' }));
    const set = (await user('u-off-us_01jpost'))!;
    assert.equal(set.role, 'pwvsb_officer');
    assert.equal(set.department, 'hr');
    // The office calls again with its own level: the post stays, only the name follows the office.
    await upsert({ officeUserId: 'us_01jpost', name: 'Nur Post binti Ali', title: 'Branch manager', role: 'admin_exec', companyIds: ['co-arsh'] });
    const kept = (await user('u-off-us_01jpost'))!;
    assert.equal(kept.role, 'pwvsb_officer');
    assert.equal(kept.department, 'hr');
    assert.equal(kept.title, set.title);
    assert.deepEqual(kept.companyIds, set.companyIds);
    assert.equal(kept.name, 'Nur Post binti Ali');
    // Taken out of the post on Staff posts: plain staff, and the office still does not put its level back.
    await db.asUser('u-fauzan', (svc, u) => svc.posts.clearPost(u, { userId: 'u-off-us_01jpost', reason: 'Synthetic start again' }));
    await upsert({ officeUserId: 'us_01jpost', name: 'Nur Post binti Ali', title: 'Branch manager', role: 'admin_exec', companyIds: ['co-arsh'] });
    const cleared = (await user('u-off-us_01jpost'))!;
    assert.equal(cleared.role, 'pwvsb_officer');
    assert.equal(cleared.department, undefined);
    assert.equal(cleared.title, 'Staff');
  });

  it('P183g: a full-access account mirrors the CEO company grants, follows their changes, and loses only those', async () => {
    const today = dateOf(fromMs(Date.now()));
    const grantsOf = async (userId: string) =>
      (await pool.query(`SELECT id, company_id, data FROM prima.grants WHERE data->>'userId' = $1 ORDER BY id`, [userId])).rows as { id: string; company_id: string; data: AuthorityGrant }[];
    const ceo = (await grantsOf('u-fauzan')).filter((g) => g.data.validFrom <= today && today <= g.data.validTo);
    assert.ok(ceo.length > 2, 'the seeded CEO holds company grants');
    const id = 'u-off-us_p183full';
    // A grant the account got another way (Accounts and Access): never touched by the mirror.
    const other: AuthorityGrant = { id: 'gr-acc-p183-1', userId: id, companyId: ceo[0].company_id, scope: 'monitor', basis: 'Accounts and Access synthetic', validFrom: today, validTo: today };
    await pool.query(`INSERT INTO prima.grants (id, company_id, data) VALUES ($1, $2, $3)`, [other.id, other.companyId, other]);
    const input = { officeUserId: 'us_p183full', name: 'Synthetic Global Admin', title: 'Owner', role: 'pwvsb_officer', companyIds: ['pwvsb'], fullAccess: true };
    const mirrored = async () => (await grantsOf(id)).filter((g) => g.data.basis === FULL_ACCESS_BASIS);
    const expectMirror = async (from: typeof ceo) => {
      const got = await mirrored();
      assert.deepEqual(
        got.map((g) => [g.id, g.company_id, g.data]),
        from
          .map((c) => {
            const gid = fullAccessGrantId(id, c.company_id);
            return [gid, c.company_id, { id: gid, userId: id, companyId: c.company_id, scope: c.data.scope, basis: FULL_ACCESS_BASIS, validFrom: c.data.validFrom, validTo: c.data.validTo }];
          })
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      );
    };

    const got = await upsert(input);
    assert.deepEqual([got.role, got.created], ['director', true]);
    const u = (await user(id))!;
    assert.deepEqual([u.role, u.opsTier], ['director', 'ceo']);
    await expectMirror(ceo);
    assert.match((await audits(id))[0].summary, new RegExp(`created: director with the CEO access and the CEO's ${ceo.length} company grants \\(${ceo.length} added\\) for pwvsb`));
    // The CEO's companies open to them now (can() found a grant), as themselves.
    const co = ceo.find((g) => g.data.scope === 'act')!.company_id;
    assert.ok(Array.isArray(await db.asUser(id, async (svc, me) => svc.sites(me, co))));
    assert.ok((await db.asUser(id, async (svc, me) => svc.visibleCompanies(me))).some((c) => c.id === co));

    // Idempotent: the office's periodic re-ask changes nothing and adds no audit row.
    const n = (await audits(id)).length;
    await upsert(input);
    await expectMirror(ceo);
    assert.deepEqual(await user(id), u);
    assert.equal((await audits(id)).length, n);

    // The CEO's grants change: one longer, one ended. The account follows on the next ask, audited.
    const [longer, ended] = [ceo[1], ceo[2]];
    await pool.query(`UPDATE prima.grants SET data = jsonb_set(data, '{validTo}', '"2099-12-31"') WHERE id = $1`, [longer.id]);
    await pool.query(`UPDATE prima.grants SET data = jsonb_set(data, '{validTo}', to_jsonb($2::text)) WHERE id = $1`, [ended.id, '2000-01-01']);
    try {
      await upsert(input);
      const now = (await grantsOf('u-fauzan')).filter((g) => g.data.validFrom <= today && today <= g.data.validTo);
      await expectMirror(now);
      assert.equal(now.length, ceo.length - 1);
      const a = await audits(id);
      assert.equal(a.length, n + 1);
      assert.match(a[a.length - 1].summary, new RegExp(`the CEO's ${ceo.length - 1} company grants \\(1 changed, 1 removed\\)`));
    } finally {
      for (const g of [longer, ended]) await pool.query(`UPDATE prima.grants SET data = $2 WHERE id = $1`, [g.id, g.data]);
    }
    await upsert(input);
    await expectMirror(ceo);

    // Full access taken away: exactly the copied grants go; the other grant stays.
    const off = await upsert({ ...input, fullAccess: false });
    assert.equal(off.role, 'pwvsb_officer');
    assert.equal((await user(id))!.opsTier, undefined);
    assert.deepEqual(await mirrored(), []);
    assert.deepEqual((await grantsOf(id)).map((g) => g.data), [other]);
    const a = await audits(id);
    assert.match(a[a.length - 1].summary, new RegExp(`updated: pwvsb_officer for pwvsb \\(was director for pwvsb\\); the CEO's ${ceo.length} company grants removed`));
    assert.deepEqual((await grantsOf('u-fauzan')).filter((g) => g.data.validFrom <= today && today <= g.data.validTo), ceo, 'the CEO keeps theirs');

    // An account without full access gets none.
    await upsert({ officeUserId: 'us_p183plain', name: 'Synthetic Plain Admin', title: 'Staff', role: 'pwvsb_officer', companyIds: ['pwvsb'] });
    assert.deepEqual(await grantsOf('u-off-us_p183plain'), []);
    const chain = (await pool.query('SELECT data FROM prima.audit ORDER BY seq')).rows.map((r) => r.data as AuditEntry);
    assert.equal(verifyChain(chain), null);
  });

  it('P189: a full-access account holds the post its job title names, until Staff posts sets it; none without full access', async () => {
    const id = 'u-off-us_p189full';
    const base = { officeUserId: 'us_p189full', name: 'Synthetic Act Admin', title: 'Admin', role: 'pwvsb_officer', companyIds: ['pwvsb'], fullAccess: true };
    await upsert({ ...base, jobTitle: 'ACT Director' });
    let u = await user(id);
    assert.equal(u?.heldPost, 'act_director');
    assert.equal(u?.opsTier, 'ceo');
    assert.match((await audits(id)).at(-1)!.summary, /holding the act_director post/);
    await upsert({ ...base, jobTitle: 'Director of Finance' });
    assert.equal((await user(id))?.heldPost, 'finance_director');
    await upsert({ ...base, jobTitle: 'Chief Executive Officer' });
    assert.equal((await user(id))?.heldPost, undefined, 'never the CEO post');
    await upsert({ ...base, jobTitle: 'Chief Operating Officer' });
    assert.equal((await user(id))?.heldPost, 'coo');
    assert.throws(() => checkAccountInput({ ...base, jobTitle: 'x'.repeat(121) }), AccountRefused);
    // Staff posts set it (post_changes, from the P178 test's modules): the office's job title no longer changes it.
    await pool.query(`INSERT INTO prima.post_changes (id, data) VALUES ('post-${'e'.repeat(16)}', $1)`, [{ userId: id, post: 'ogm' }]);
    await pool.query(`UPDATE prima.users SET data = data || '{"heldPost":"ogm"}' WHERE id = $1`, [id]);
    await upsert({ ...base, jobTitle: 'ACT Director' });
    assert.equal((await user(id))?.heldPost, 'ogm');
    await upsert({ ...base, fullAccess: false, jobTitle: 'ACT Director' });
    u = await user(id);
    assert.equal(u?.heldPost, undefined);
    assert.notEqual(u?.opsTier, 'ceo');
  });
  it('P191b: Same person keeps the account with the post, closes the other and moves its staff record link', async () => {
    // Under row security, as the accounts service runs on live as prima_owner (13 Dec: its audit row was refused):
    // a role that may write every Prima table but does not bypass row security.
    await pool.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'p191b_rls') THEN CREATE ROLE p191b_rls NOLOGIN NOBYPASSRLS; END IF;
    END $$`);
    await pool.query(`GRANT USAGE ON SCHEMA prima TO p191b_rls; GRANT ALL ON ALL TABLES IN SCHEMA prima TO p191b_rls;
      GRANT USAGE ON ALL SEQUENCES IN SCHEMA prima TO p191b_rls; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA prima TO p191b_rls`);
    const merge = async (input: unknown) => {
      const c = await pool.connect();
      try {
        await c.query('SET ROLE p191b_rls');
        return await mergeOfficeAccounts(c, input, 'Agentic Office');
      } finally {
        await c.query('RESET ROLE').catch(() => undefined);
        c.release();
      }
    };
    await upsert({ officeUserId: 'us_p191s1', name: 'Synthetic Same', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-sasa'] });
    await upsert({ officeUserId: 'us_p191s2', name: 'Synthetic Same', title: 'Staff', role: 'pwvsb_officer', companyIds: ['co-sasa'] });
    await pool.query(`UPDATE prima.users SET data = data || '{"personId":"pr-p191same"}' WHERE id = 'u-off-us_p191s1'`);
    await db.asUser('u-fauzan', (svc, u) => svc.posts.setPost(u, { userId: 'u-off-us_p191s2', post: 'hr', reason: 'Synthetic post' }));
    // The post decides, whichever way round the office asks.
    const r = await merge({ fromOfficeUserId: 'us_p191s2', intoOfficeUserId: 'us_p191s1' });
    assert.deepEqual(r, { keptId: 'u-off-us_p191s2', closedId: 'u-off-us_p191s1', recordMoved: true });
    const kept = (await user('u-off-us_p191s2'))!;
    const gone = (await user('u-off-us_p191s1'))!;
    assert.equal(kept.personId, 'pr-p191same');
    assert.equal(kept.department, 'hr');
    assert.equal(gone.personId, undefined);
    assert.equal(gone.accessClosedFrom, dateOf(fromMs(Date.now())));
    assert.match((await audits('u-off-us_p191s2')).at(-1)!.summary, /Same person/);
    // Again: the closed one never wins back.
    assert.equal((await merge({ fromOfficeUserId: 'us_p191s2', intoOfficeUserId: 'us_p191s1' })).keptId, 'u-off-us_p191s2');
    await assert.rejects(merge({ fromOfficeUserId: 'us_p191s2', intoOfficeUserId: 'us_p191s2' }), AccountRefused);
    await assert.rejects(merge({ fromOfficeUserId: 'us_p191s2', intoOfficeUserId: 'us_p191nobody' }), /opens Prima once/);
    await assert.rejects(merge({ fromOfficeUserId: 'us_p191s2', intoOfficeUserId: 'us_p191s1', role: 'director' }), /cannot set role/);
  });
});
