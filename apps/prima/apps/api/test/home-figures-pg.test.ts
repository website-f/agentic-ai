// Prima Home figures and reports back against the real local PostgreSQL 16 with row-level security
// (docs/prima-home/07; Fauzan, 5 Dec 2026 "Proceed"; tables home_figures and home_reports in module primahome-link-v1).
// The OM's figures and the monthly report go out as signed outbox messages; the report page is behind a signed 7-day
// link. Synthetic data only; the test resets the throwaway database. Prima Home is never called.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { gateKit, type User } from '@prima/core';
import { Client } from 'pg';
import { Db } from '../src/db';
import { createApp } from '../src/main';
import { primaHomeReportLink } from '../src/primahome-link.controller';
import { resetDb } from '../src/reset-db';

const URL_ = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL_;
const SECRET = 'synthetic-ph-figures-secret-0123456789abcdef';
const KEY = 'ph-test-in-figures';
const moduleSql = (f: string) => readFileSync(resolve(__dirname, '../../../../db/modules', f), 'utf8');

describe('Prima Home figures and monthly reports on PostgreSQL', () => {
  let db: Db;
  let owner: Client;
  let app: INestApplication;
  let base: string;
  let site: { id: string; companyId: string };
  const saved = { ...process.env };
  const boss = <R>(fn: Parameters<Db['asUser']>[1]) => db.asUser('u-fauzan', fn) as Promise<R>;

  const send = async (kind: string, subjectId: string, payload: Record<string, unknown>, revision = 1) => {
    const now = new Date().toISOString();
    const body = JSON.stringify({
      messages: [
        {
          messageId: randomUUID(),
          kind,
          version: 1,
          estateId: 'est-pg',
          companyId: site.companyId,
          siteId: site.id,
          source: 'prima-home',
          subjectId,
          revision,
          correlationId: null,
          occurredAt: now,
          sentAt: now,
          keyId: KEY,
          payload,
        },
      ],
    });
    const path = '/api/integrations/primahome/v1/messages';
    const headers = await gateKit.signFeedRequest({ method: 'POST', path, body, keyId: KEY, secret: gateKit.utf8(SECRET) });
    const res = await fetch(`${base}${path}`, { method: 'POST', headers, body });
    assert.equal(res.status, 200);
    return ((await res.json()) as { results: { status: string; reason?: string }[] }).results[0];
  };

  before(async () => {
    await resetDb(URL_);
    owner = new Client({ connectionString: URL_ });
    await owner.connect();
    for (const f of ['site-log-lock-v1.sql', 'primahome-link-v1.sql', 'gate-home-v1.sql']) await owner.query(moduleSql(f));
    const d = (await owner.query("SELECT data FROM prima.users WHERE id = 'u-dev-sasa-001'")).rows[0].data as User;
    site = (await owner.query('SELECT data FROM prima.sites WHERE id = $1', [d.siteIds[0]])).rows[0].data;
    await owner.query('INSERT INTO prima.grants (id, company_id, data) VALUES ($1, $2, $3)', [
      'gr-ph-fig',
      site.companyId,
      {
        id: 'gr-ph-fig',
        userId: 'u-primahome-link',
        companyId: site.companyId,
        scope: 'monitor',
        basis: 'Synthetic link test only',
        validFrom: '2026-01-01',
        validTo: '2027-12-31',
      },
    ]);
    const tie = {
      id: 'phs-FGPGXXXX',
      companyId: site.companyId,
      siteId: site.id,
      siteCode: 'S',
      siteName: 'Site',
      estateId: 'est-pg',
      from: '2026-01-01',
      until: null,
      status: 'active',
      reason: 'Synthetic tie',
      requestedBy: 'OM',
      requestedById: 'u-om',
      requestedAt: '2026-01-01T09:00:00+08:00',
      decidedBy: 'CM',
      decidedById: 'u-cm',
      decidedAt: '2026-01-01T10:00:00+08:00',
      decisionNote: 'ok',
      screensOn: true,
      screensLog: [],
      endedBy: null,
      endedById: null,
      endedAt: null,
      endReason: null,
      keyScopeRemovedAt: null,
      keyScopeRemovedBy: null,
    };
    await owner.query('INSERT INTO prima.primahome_sites (id, company_id, data) VALUES ($1, $2, $3)', [tie.id, site.companyId, tie]);
    const keys = [
      { keyId: KEY, secret: SECRET, companyId: site.companyId, sites: [{ siteId: site.id, estateId: 'est-pg' }], notAfter: null },
    ];
    Object.assign(process.env, { PRIMAHOME_LINK: 'on', PRIMAHOME_IN_KEYS_JSON: JSON.stringify(keys) });
    db = new Db();
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    process.env.SHARE_LINK_BASE = base;
  });

  after(async () => {
    await app?.close();
    await owner?.end();
    await db?.onModuleDestroy();
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  it('approved figures go out once per period; a correction needs a reason and carries a higher revision', async () => {
    const board = await boss<{ installed: boolean; canSend: boolean; period: { kind: 'day'; from: string; to: string } }>((svc, u) =>
      svc.homeFiguresBoard(u, site.id, { kind: 'day' }),
    );
    assert.equal(board.installed, true);
    assert.equal(board.canSend, true);
    const input = {
      period: board.period,
      figures: [
        { name: 'guards_present' as const, shift: 'D' as const, value: 4 },
        { name: 'incidents_closed' as const, value: 0 },
      ],
      source: 'roster' as const,
    };
    await boss((svc, u) => svc.homeFiguresSend(u, site.id, input));
    await assert.rejects(
      boss((svc, u) => svc.homeFiguresSend(u, site.id, input)),
      /already sent/,
    );
    await boss((svc, u) => svc.homeFiguresSend(u, site.id, { ...input, note: 'Night shift count corrected' }));
    const out = (
      await owner.query(
        `SELECT data->'envelope' AS e FROM prima.primahome_outbox WHERE data->>'kind' = 'service.figures' ORDER BY data->'envelope'->>'revision'`,
      )
    ).rows.map((r) => r.e);
    assert.deepEqual(
      out.map((e) => e.revision),
      [1, 2],
    );
    assert.equal(out[0].payload.checkedByRole, 'om');
    assert.ok(!JSON.stringify(out).includes('Fauzan'), 'no staff names go to Prima Home');
    // Write-once rows.
    await assert.rejects(owner.query(`UPDATE prima.home_figures SET data = jsonb_set(data, '{source}', '"clock"')`));
    await assert.rejects(owner.query('DELETE FROM prima.home_figures'));
  });

  it("the sweep drafts last month's report; the OM's check sends it with a signed link that opens the page", async () => {
    const r = await db.asUser('u-primahome-link', (svc, u) => svc.homeFeedsSweep(u));
    assert.ok(r.deviceStatus >= 1);
    assert.equal(r.drafts, 1);
    assert.equal((await db.asUser('u-primahome-link', (svc, u) => svc.homeFeedsSweep(u))).drafts, 0, 'one draft per month');
    const rep = (await owner.query('SELECT data FROM prima.home_reports')).rows[0].data as { id: string; status: string };
    assert.equal(rep.status, 'draft');
    await boss((svc, u) => svc.homeReportSend(u, rep.id, { note: 'Checked', linkFor: primaHomeReportLink }));
    const msg = (
      await owner.query(`SELECT data->'envelope'->'payload' AS p FROM prima.primahome_outbox WHERE data->>'kind' = 'report.monthly'`)
    ).rows[0].p as { fileRef: string; summary: string[] };
    assert.ok(msg.fileRef.startsWith(`${base}/api/integrations/primahome/v1/report/`));
    const page = await fetch(msg.fileRef);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Monthly security report/);
    const bad = new URL(msg.fileRef);
    bad.searchParams.set('s', '0'.repeat(64));
    assert.equal((await fetch(bad)).status, 404);
    // A sent report never changes and is never deleted.
    await assert.rejects(owner.query(`UPDATE prima.home_reports SET data = jsonb_set(data, '{lines}', '[]'::jsonb)`));
    await assert.rejects(owner.query('DELETE FROM prima.home_reports'));
    await assert.rejects(
      boss((svc, u) => svc.homeReportSend(u, rep.id, {})),
      /already sent/,
    );
  });

  it('a service complaint and a guarding change land on the client board, or are held without a client account', async () => {
    const acct = (
      await owner.query("SELECT id FROM prima.client_accounts WHERE data->>'companyId' = $1 AND data->'siteIds' ? $2 LIMIT 1", [
        site.companyId,
        site.id,
      ])
    ).rows[0];
    const res = await send('complaint.service', 'cmp-pg-1', {
      complaintId: 'cmp-pg-1',
      kind: 'late_patrol',
      text: 'Patrol did not pass Block C last night',
    });
    if (!acct) {
      assert.deepEqual(res, { status: 'held', reason: 'no_client_account' });
      return;
    }
    assert.equal(res.status, 'saved');
    assert.equal(
      (
        await send('guarding.change_request', 'gcr-pg-1', {
          requestId: 'gcr-pg-1',
          kind: 'more_guards',
          text: 'One more guard for the festival week',
          from: '2026-12-20',
          to: '2026-12-27',
        })
      ).status,
      'saved',
    );
    const a = (await owner.query('SELECT data FROM prima.client_accounts WHERE id = $1', [acct.id])).rows[0].data as {
      complaints: { id: string; via: string }[];
      requests: { id: string; status: string }[];
    };
    assert.equal(a.complaints.find((c) => c.id === 'ph-cc-cmp-pg-1')?.via, 'portal');
    assert.equal(a.requests.find((x) => x.id === 'ph-req-gcr-pg-1')?.status, 'open');
    await send('guarding.change_request', 'gcr-pg-1', { requestId: 'gcr-pg-1', kind: 'more_guards', withdrawn: true }, 2);
    const b = (await owner.query('SELECT data FROM prima.client_accounts WHERE id = $1', [acct.id])).rows[0].data as {
      requests: { id: string; status: string }[];
    };
    assert.equal(b.requests.find((x) => x.id === 'ph-req-gcr-pg-1')?.status, 'declined');
  });

  it("another company never sees the site's figures or reports", async () => {
    const seen = await db.asUser('u-cm-arsh', async (_svc, _u, store) => [
      ...(await store.list('homeFigures', {})),
      ...(await store.list('homeReports', {})),
    ]);
    assert.equal(seen.length, 0);
  });
});
