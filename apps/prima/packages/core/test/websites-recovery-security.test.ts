// Independently authored synthetic recovery regressions; no live services.
import { it, expect } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';
const NOW = myt('2026-10-26', '10:30');
const fresh = () => {
  const ds = generateDataset({ today: '2026-10-26', now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  return { ds, svc, store, web: svc.websites };
};
it('scoped board excludes nested foreign sentinels', async () => {
  const { ds, svc, store, web } = fresh();
  await web.act(await svc.user('u-fauzan'), 'saveSettings', { autoSchedule: true });
  const s = (await store.get('webSettings', 'settings'))!;
  (s as any).spInbox = [{ id: 'foreign-request', title: 'FOREIGN_INBOX_SENTINEL', detail: 'FOREIGN_INBOX_SENTINEL', state: 'new' }];
  (s as any).connectorState = { cloudflare: { error: 'PRIVATE_PROVIDER_SENTINEL', ok: false } };
  const j = JSON.stringify(await web.board(await svc.user('u-cm-arsh')));
  expect(j).not.toContain('FOREIGN_INBOX_SENTINEL');
  expect(j).not.toContain('PRIVATE_PROVIDER_SENTINEL');
});
it('foreign company actor cannot note issue', async () => {
  const { ds, svc, web } = fresh();
  const mgr = await svc.user('u-it-mgr'),
    actor = await svc.user('u-cm-arsh');
  const co = ds.companies.find((x) => !actor.companyIds.includes(x.id))!;
  const x: any = await web.act(mgr, 'raiseIssue', {
    companyId: co.id,
    description: 'Foreign synthetic task',
    severity: 'normal',
    ownerId: 'u-it-ex1',
  });
  await expect(web.act(actor, 'issueStep', { issueId: x.id, step: 'note', note: 'foreign write' })).rejects.toThrow();
});
it('parallel social creates preserve both', async () => {
  const { ds, svc, web } = fresh();
  const mgr = await svc.user('u-it-mgr');
  await Promise.all(
    ['Review Alpha', 'Review Beta'].map((name) => web.act(mgr, 'saveSocial', { companyId: 'co-arsh', platform: 'facebook', name })),
  );
  const names = ds.webCompanies.find((x) => x.companyId === 'co-arsh')!.social!.map((x) => x.name);
  expect(names).toContain('Review Alpha');
  expect(names).toContain('Review Beta');
});
it('linked fix waits requester and reopening clears proof', async () => {
  const { ds, svc, web } = fresh();
  const mgr = await svc.user('u-it-mgr'),
    requester = await svc.user('u-cm-arsh');
  const x: any = await web.act(requester, 'raiseIssue', {
    companyId: 'co-arsh',
    description: 'Synthetic requester issue',
    severity: 'normal',
  });
  await svc.itAct(mgr, 'assignTicket', { id: x.itTicketId, toId: mgr.id });
  await web.act(mgr, 'issueStep', { issueId: x.id, step: 'resolve', note: 'Synthetic fixed', evidence: 'Mock screenshot' });
  const ticket = ds.itTickets.find((t) => t.id === x.itTicketId)!;
  expect(ticket.resolvedById).toBe(mgr.id);
  await expect(web.act(mgr, 'issueStep', { issueId: x.id, step: 'close' })).rejects.toThrow();
  await expect(svc.confirmItTicket(mgr, ticket.id, true)).rejects.toThrow();
  await svc.confirmItTicket(requester, ticket.id, true, 'Verified evidence', 1);
  expect(ds.webIssues.find((i) => i.id === x.id)!.status).toBe('closed');
  await expect(
    web.act(requester, 'issueStep', { issueId: x.id, step: 'reopen', note: 'Regression found', expectedResolutionVersion: 1 }),
  ).rejects.toThrow();
  await web.act(mgr, 'issueStep', { issueId: x.id, step: 'reopen', note: 'Regression found', expectedResolutionVersion: 1 });
  const t = ds.itTickets.find((t) => t.id === ticket.id)!;
  expect(t.confirmedAt).toBeNull();
  expect(t.resolvedById).toBeNull();
});
it('new IT issue-only assignee gets narrow board', async () => {
  const { ds, svc, store, web } = fresh();
  const template = await svc.user('u-it-ex1');
  const actor = { ...template, id: 'u-independent-assignee', name: 'Synthetic assignee', companyIds: [], siteIds: [] };
  await store.insert('users', actor);
  const mgr = await svc.user('u-it-mgr');
  const x: any = await web.act(mgr, 'raiseIssue', {
    companyId: 'co-arsh',
    description: 'Assigned only issue',
    severity: 'normal',
    ownerId: actor.id,
  });
  const b = await web.board(actor);
  expect(b.allowed).toBe(true);
  if (b.allowed) {
    expect(b.issues.some((i) => i.issue.id === x.id)).toBe(true);
    expect(b.companies).toHaveLength(0);
  }
});
it('social-only assignee sees/edits one account without companywide access', async () => {
  const { svc, store, web } = fresh();
  const actor = { ...(await svc.user('u-it-ex1')), id: 'u-social-only', name: 'Synthetic social owner', companyIds: [], siteIds: [] };
  await store.insert('users', actor);
  const mgr = await svc.user('u-it-mgr');
  const a: any = await web.act(mgr, 'saveSocial', {
    companyId: 'co-arsh',
    platform: 'facebook',
    name: 'Assigned social',
    itAdminId: actor.id,
  });
  await web.act(mgr, 'saveSocial', {
    companyId: 'co-arsh',
    platform: 'facebook',
    name: 'Other confidential account',
    itAdminId: 'u-it-ex2',
  });
  const b = await web.board(actor);
  expect(b.allowed).toBe(true);
  if (b.allowed) {
    expect(b.companies).toHaveLength(0);
    expect(b.social.map((s) => s.account.name)).toEqual(['Assigned social']);
  }
  await web.act(actor, 'saveSocial', { ...a, name: 'Updated own social' });
  await expect(
    web.act(actor, 'saveSocial', { companyId: 'co-arsh', platform: 'facebook', name: 'Unauthorized new account' }),
  ).rejects.toThrow();
});
it('unrelated approved DNS plan does not autoaccept new records across timezone offsets', async () => {
  const { ds, svc, web } = fresh();
  await web.act(await svc.user('u-fauzan'), 'setConnector', { key: 'cloudflare', on: true, note: 'Synthetic test only' });
  const mgr = await svc.user('u-it-mgr'),
    dom = ds.webDomains[0];
  const feed = (ip: string, at: string) => ({
    at,
    cloudflare: {
      ok: true as const,
      data: { projects: [], zones: [{ name: dom.name, records: [{ type: 'A', name: dom.name, content: ip }] }] },
    },
  });
  await web.syncFromFeed(mgr, feed('1.1.1.1', NOW));
  const base = ds.webDomains[0].observed!.dnsBaseline!;
  const hash = base.fingerprint;
  ds.webDnsChanges.push({
    id: 'unrelated-plan',
    domainId: dom.id,
    status: 'approved',
    approval: { at: new Date(Date.parse(base.at) + 1000).toISOString() },
  } as any);
  await web.syncFromFeed(mgr, feed('2.2.2.2', new Date(Date.parse(base.at) + 2000).toISOString()));
  expect(ds.webDomains[0].observed!.dnsBaseline!.fingerprint).toBe(hash);
  expect(ds.webIssues.some((i) => i.domainId === dom.id && i.category === 'DOMAIN')).toBe(true);
});
it('four overseers do not all acquire connector configuration or sync authority', async () => {
  const { svc, web } = fresh();
  for (const id of ['u-fd', 'u-coo', 'u-audit', 'u-fauzan']) {
    const u = await svc.user(id);
    const b = await web.board(u);
    expect(b.allowed).toBe(true);
    if (b.allowed) {
      expect(b.canConnect).toBe(id === 'u-fauzan');
      expect(b.canSync).toBe(id === 'u-fauzan');
    }
    if (id !== 'u-fauzan') {
      await expect(web.act(u, 'setConnector', { key: 'github', on: true, note: 'Synthetic unauthorized attempt' })).rejects.toThrow();
    }
  }
});
it('social canEdit mirrors existing save authority for unassigned and assigned accounts without widening it', async () => {
  const { ds, svc, web } = fresh();
  const mgr = await svc.user('u-it-mgr'),
    exec = await svc.user('u-it-ex1');
  await web.act(mgr, 'saveCompany', { companyId: 'co-arsh', websiteRequired: 'under_review', itAdminId: exec.id, note: 'Synthetic scope' });
  const row: any = await web.act(mgr, 'saveSocial', { companyId: 'co-arsh', platform: 'facebook', name: 'Unassigned social' });
  let b = await web.board(exec);
  expect(b.allowed).toBe(true);
  if (b.allowed) expect(b.social.find((x) => x.account.id === row.id)?.canEdit).toBe(false);
  await expect(web.act(exec, 'saveSocial', { ...row, name: 'Unauthorized change' })).rejects.toThrow(/administrator/);
  for (const id of ['u-it-mgr', 'u-it-lead', 'u-fauzan']) {
    b = await web.board(await svc.user(id));
    if (b.allowed) expect(b.social.find((x) => x.account.id === row.id)?.canEdit).toBe(true);
  }
  await web.act(mgr, 'saveSocial', { ...row, itAdminId: exec.id });
  b = await web.board(exec);
  if (b.allowed) expect(b.social.find((x) => x.account.id === row.id)?.canEdit).toBe(true);
  await web.act(exec, 'saveSocial', { ...row, itAdminId: exec.id, name: 'Assigned update' });
  expect(ds.webCompanies.find((p) => p.companyId === 'co-arsh')!.social!.find((x) => x.id === row.id)!.name).toBe('Assigned update');
});
it('unavailable M365 rejects activation but permits authorized legacy flag removal', async () => {
  const { svc, store, web } = fresh(),
    ceo = await svc.user('u-fauzan');
  await expect(web.act(ceo, 'setConnector', { key: 'm365', on: true, note: 'Synthetic activation' })).rejects.toThrow(/unavailable/);
  await web.act(ceo, 'saveSettings', { autoSchedule: true });
  const settings = (await store.get('webSettings', 'settings'))!;
  await store.update('webSettings', 'settings', { connectorsOn: { ...settings.connectorsOn, m365: true } });
  await web.act(ceo, 'setConnector', { key: 'm365', on: false, note: 'Remove legacy setting' });
  expect((await store.get('webSettings', 'settings'))!.connectorsOn.m365).toBe(false);
});
