import { it, expect } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt } from '../src';
import { socialInactivityDays } from '../src/web-ticket-policy';
const now = myt('2026-11-01', '10:00');
function fresh() {
  const ds = generateDataset({ today: '2026-11-01', now });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => now);
  const u = (id: string) => ds.users.find((u) => u.id === id)!;
  return { ds, svc, store, u, web: svc.websites };
}
async function issue(f: ReturnType<typeof fresh>, requester = 'u-it-ex1', fixer = 'u-it-ex2') {
  const x = (await f.web.act(f.u(requester), 'raiseIssue', {
    companyId: 'co-arsh',
    description: 'Synthetic website defect',
    severity: 'normal',
  })) as any;
  await f.svc.itAct(f.u('u-it-mgr'), 'assignTicket', { id: x.itTicketId, toId: fixer });
  return x;
}
async function resolve(f: ReturnType<typeof fresh>, x: any, fixer = 'u-it-ex2') {
  return f.svc.itTicketStep(f.u(fixer), x.itTicketId, 'resolve', 'Fixed with synthetic evidence');
}
const check = (f: ReturnType<typeof fresh>, x: any, id: string, fixed: unknown = true, version = 1) =>
  f.svc.itAct(f.u(id), 'confirmTicket', {
    id: x.itTicketId,
    fixed,
    note: 'Verified independent synthetic evidence',
    expectedResolutionVersion: version,
  });
it('internal requester gets independent Manager check and persistent exact resolution evidence', async () => {
  const f = fresh(),
    x = await issue(f);
  await resolve(f, x);
  await expect(check(f, x, 'u-it-ex1')).rejects.toThrow();
  await check(f, x, 'u-it-mgr');
  const t = f.ds.itTickets.find((t) => t.id === x.itTicketId)!;
  expect(t.confirmedAt).toBe(now);
  expect(t.webHistory?.at(-1)).toMatchObject({
    actorId: 'u-it-mgr',
    action: 'confirm',
    resolutionVersion: 1,
    resolution: 'Fixed with synthetic evidence',
  });
});
it('Manager resolver requires current Lead, not self or another Manager', async () => {
  const f = fresh(),
    x = await issue(f, 'u-it-ex1', 'u-it-mgr');
  await resolve(f, x, 'u-it-mgr');
  await expect(check(f, x, 'u-it-mgr', false)).rejects.toThrow();
  await check(f, x, 'u-it-lead');
});
it('outside IT requester retains Mine and confirms, unrelated Manager and Lead denied', async () => {
  const f = fresh(),
    x = await issue(f, 'u-ae-arsh');
  await resolve(f, x);
  for (const id of ['u-it-mgr', 'u-it-lead', 'u-ae-sasa']) if (f.u(id)) await expect(check(f, x, id)).rejects.toThrow();
  expect((await f.svc.itBoard(f.u('u-ae-arsh'))).mine.find((t) => t.id === x.itTicketId)?.canConfirm).toBe(true);
  await check(f, x, 'u-ae-arsh');
});
it('strict boolean/version/comment fail closed, duplicate confirmation fails', async () => {
  const f = fresh(),
    x = await issue(f);
  await resolve(f, x);
  await expect(check(f, x, 'u-it-mgr', 'false')).rejects.toThrow(/true or false/);
  await expect(check(f, x, 'u-it-mgr', true, 0)).rejects.toThrow(/changed/);
  await expect(
    f.svc.itAct(f.u('u-it-mgr'), 'confirmTicket', { id: x.itTicketId, fixed: true, expectedResolutionVersion: 1, note: '' }),
  ).rejects.toThrow(/comment/);
  await check(f, x, 'u-it-mgr');
  await expect(check(f, x, 'u-it-mgr')).rejects.toThrow();
});
it('return and re-resolution increment version, old checker payload cannot check new fix', async () => {
  const f = fresh(),
    x = await issue(f);
  await resolve(f, x);
  await check(f, x, 'u-it-mgr', false);
  await resolve(f, x);
  await expect(check(f, x, 'u-it-mgr', true, 1)).rejects.toThrow();
  await check(f, x, 'u-it-mgr', true, 2);
  expect(f.ds.itTickets.find((t) => t.id === x.itTicketId)?.webHistory?.filter((h) => h.action === 'return')).toHaveLength(1);
});
it('current checker role and closed identities revalidated', async () => {
  const f = fresh(),
    x = await issue(f);
  await resolve(f, x);
  const stale = { ...f.u('u-it-mgr') };
  f.u('u-it-mgr').itRole = 'executive';
  await expect(
    f.svc.itAct(stale, 'confirmTicket', { id: x.itTicketId, fixed: true, note: 'Reviewed evidence', expectedResolutionVersion: 1 }),
  ).rejects.toThrow();
  f.u('u-it-mgr').itRole = 'manager';
  f.u('u-it-mgr').accessClosedFrom = '2026-11-01';
  await expect(check(f, x, 'u-it-mgr')).rejects.toThrow();
});
it('only Manager delegates active ordinary IT, no takeover and no integration assignee', async () => {
  const f = fresh(),
    x = await issue(f);
  await expect(f.svc.itAct(f.u('u-it-lead'), 'assignTicket', { id: x.itTicketId, toId: 'u-it-ex1' })).rejects.toThrow();
  await expect(f.svc.itTicketStep(f.u('u-it-lead'), x.itTicketId, 'take')).rejects.toThrow();
  f.u('u-it-ex1').accessClosedFrom = '2026-11-01';
  await expect(f.svc.itAct(f.u('u-it-mgr'), 'assignTicket', { id: x.itTicketId, toId: 'u-it-ex1' })).rejects.toThrow();
});
it('legacy resolution needs explicit Manager reopen preserving old evidence before new fix', async () => {
  const f = fresh(),
    x = await issue(f);
  const t = f.ds.itTickets.find((t) => t.id === x.itTicketId)!;
  Object.assign(t, { status: 'resolved', resolution: 'Legacy proof', resolvedAt: now, resolvedById: null });
  await expect(check(f, x, 'u-it-mgr')).rejects.toThrow(/Legacy/);
  await expect(
    f.svc.itAct(f.u('u-it-lead'), 'reopenWebTicket', { id: t.id, note: 'Recheck legacy proof', expectedResolutionVersion: 0 }),
  ).rejects.toThrow();
  await f.svc.itAct(f.u('u-it-mgr'), 'reopenWebTicket', { id: t.id, note: 'Recheck legacy proof', expectedResolutionVersion: 0 });
  expect(f.ds.itTickets.find((row) => row.id === t.id)?.webHistory?.at(-1)?.resolution).toBe('Legacy proof');
  await resolve(f, x);
  await check(f, x, 'u-it-mgr');
});
it('concurrent confirmation serializes with reopen; never preserves stale confirmed state', async () => {
  const f = fresh(),
    x = await issue(f);
  await resolve(f, x);
  await Promise.allSettled([
    check(f, x, 'u-it-mgr'),
    f.svc.itAct(f.u('u-it-mgr'), 'reopenWebTicket', { id: x.itTicketId, note: 'Explicit recheck', expectedResolutionVersion: 1 }),
  ]);
  const t = f.ds.itTickets.find((t) => t.id === x.itTicketId)!;
  expect(t.status).toBe('open');
  expect(t.confirmedAt).toBeNull();
});
it('known valid 180-day boundary only; malformed, missing, future dates unknown', () => {
  expect(socialInactivityDays('2026-05-05', '2026-11-01')).toBe(180);
  expect(socialInactivityDays('2026-05-06', '2026-11-01')).toBe(179);
  for (const v of [null, '', 'bad', '2026-02-30', '2027-01-01']) expect(socialInactivityDays(v, '2026-11-01')).toBeNull();
});
it('new or changed dormant/closed status requires persisted reason', async () => {
  const f = fresh();
  await expect(
    f.web.act(f.u('u-it-mgr'), 'saveSocial', { companyId: 'co-arsh', platform: 'facebook', name: 'Synthetic account', status: 'dormant' }),
  ).rejects.toThrow(/reason/);
  const a = (await f.web.act(f.u('u-it-mgr'), 'saveSocial', {
    companyId: 'co-arsh',
    platform: 'facebook',
    name: 'Synthetic account',
    status: 'dormant',
    statusReason: 'Company paused publishing',
  })) as any;
  expect(a.statusReason).toBe('Company paused publishing');
});
it('180-day notices choose current company Manager, fallback IT Manager, dedupe repeat run', async () => {
  const f = fresh();
  await f.web.act(f.u('u-it-mgr'), 'saveSocial', {
    companyId: 'co-arsh',
    platform: 'facebook',
    name: 'Synthetic inactive account',
    status: 'active',
    lastPostOn: '2026-05-05',
  });
  await f.web.act(f.u('u-it-mgr'), 'runSchedule', { force: true });
  const notices = () => f.ds.webNotices.filter((n) => n.key?.startsWith('so-inactive-'));
  expect(notices().length).toBeGreaterThan(0);
  const count = notices().length;
  expect(
    notices().every((n) => {
      const u = f.u(n.toUserId);
      return u.role === 'company_manager' || u.itRole === 'manager';
    }),
  ).toBe(true);
  await f.web.act(f.u('u-it-mgr'), 'runSchedule', { force: true });
  expect(notices()).toHaveLength(count);
});
it('revoked requester company scope denies both entrypoints while Mine stays visible without action', async () => {
  const f = fresh(),
    x = await issue(f, 'u-ae-arsh');
  await resolve(f, x);
  const u = f.u('u-ae-arsh');
  u.companyIds = [];
  for (const p of f.ds.webCompanies) {
    if (p.contentOwnerId === u.id) p.contentOwnerId = null;
    if (p.approverId === u.id) p.approverId = null;
  }
  for (const s of f.ds.webSites) {
    if (s.contentOwnerId === u.id) s.contentOwnerId = null;
    if (s.approverId === u.id) s.approverId = null;
  }
  await expect(check(f, x, u.id)).rejects.toThrow(/scope/);
  await expect(
    f.web.act(u, 'issueStep', { issueId: x.id, step: 'close', fixed: true, note: 'Evidence reviewed', expectedResolutionVersion: 1 }),
  ).rejects.toThrow(/scope/);
  expect((await f.svc.itBoard(u)).mine.find((t) => t.id === x.itTicketId)).toMatchObject({ canConfirm: false });
});
it('unrelated ordinary IT cannot mutate via generic or website route, assigned exception remains valid', async () => {
  const f = fresh(),
    x = await issue(f);
  await expect(f.svc.itTicketStep(f.u('u-it-ex1'), x.itTicketId, 'resolve', 'Unrelated evidence')).rejects.toThrow();
  await expect(
    f.web.act(f.u('u-it-ex1'), 'issueStep', { issueId: x.id, step: 'resolve', note: 'Unrelated fix', evidence: 'Synthetic proof' }),
  ).rejects.toThrow();
  await resolve(f, x);
  expect(f.ds.itTickets.find((t) => t.id === x.itTicketId)?.resolvedById).toBe('u-it-ex2');
});
it('resolver Manager role snapshot cannot become a Manager self-check by later role editing', async () => {
  const f = fresh(),
    x = await issue(f, 'u-it-ex1', 'u-it-mgr');
  await resolve(f, x, 'u-it-mgr');
  f.u('u-it-mgr').itRole = 'executive';
  expect(f.ds.itTickets.find((t) => t.id === x.itTicketId)?.webResolution?.resolverRole).toBe('manager');
  await check(f, x, 'u-it-lead');
});
it('integration assignee and closed current Lead checker are rejected', async () => {
  const f = fresh(),
    x = await issue(f);
  (f.u('u-it-ex1') as any).integration = { kind: 'synthetic' };
  await expect(f.svc.itAct(f.u('u-it-mgr'), 'assignTicket', { id: x.itTicketId, toId: 'u-it-ex1' })).rejects.toThrow();
  const y = await issue(f, 'u-it-ex2', 'u-it-mgr');
  await resolve(f, y, 'u-it-mgr');
  f.u('u-it-lead').accessClosedFrom = '2026-11-01';
  await expect(check(f, y, 'u-it-lead')).rejects.toThrow();
});
it('unknown social dates do not trigger inactivity and closed company Managers use active IT fallback', async () => {
  const f = fresh();
  const p = f.ds.webCompanies.find((p) => p.companyId === 'co-arsh')!;
  p.social = [];
  for (const [name, lastPostOn] of [
    ['Known', '2026-05-05'],
    ['Missing', null],
    ['Invalid', '2026-02-30'],
    ['Recent', '2026-05-06'],
  ] as const) {
    p.social.push({
      id: 'syn-' + name,
      companyId: p.companyId,
      platform: 'facebook',
      name,
      status: 'active',
      lastPostOn,
      admins: [],
      ownership: 'unknown',
    } as any);
  }
  for (const u of f.ds.users) if (u.role === 'company_manager' && u.companyIds.includes(p.companyId)) u.accessClosedFrom = '2026-11-01';
  await f.web.act(f.u('u-it-mgr'), 'runSchedule', { force: true });
  const n = f.ds.webNotices.filter((n) => n.key?.startsWith('so-inactive-syn-'));
  expect(n).toHaveLength(1);
  expect(n[0].toUserId).toBe('u-it-mgr');
  expect(n[0].key).toContain('syn-Known');
});
it('stale reopen cannot erase a newer resolution and duplicate resolve is rejected', async () => {
  const f = fresh(),
    x = await issue(f);
  await resolve(f, x);
  await expect(resolve(f, x)).rejects.toThrow();
  await check(f, x, 'u-it-mgr', false);
  await resolve(f, x);
  await expect(
    f.svc.itAct(f.u('u-it-mgr'), 'reopenWebTicket', { id: x.itTicketId, note: 'Old payload', expectedResolutionVersion: 1 }),
  ).rejects.toThrow(/changed/);
  expect(f.ds.itTickets.find((t) => t.id === x.itTicketId)?.webResolutionVersion).toBe(2);
});
it('initial delegation capability is current Manager-only and validates explicit active staff selection', async () => {
  const f = fresh();
  for (const id of ['u-it-mgr', 'u-it-lead', 'u-fauzan']) {
    const b = await f.web.board(f.u(id));
    expect(b.allowed).toBe(true);
    if (b.allowed) expect(b.role.canDelegateIssue).toBe(id === 'u-it-mgr');
    if (id !== 'u-it-mgr')
      await expect(
        f.web.act(f.u(id), 'raiseIssue', {
          companyId: 'co-arsh',
          description: 'Synthetic delegated work',
          severity: 'normal',
          ownerId: 'u-it-ex1',
        }),
      ).rejects.toThrow(/Manager/);
  }
  f.u('u-it-ex1').accessClosedFrom = '2026-11-01';
  await expect(
    f.web.act(f.u('u-it-mgr'), 'raiseIssue', {
      companyId: 'co-arsh',
      description: 'Synthetic delegated work',
      severity: 'normal',
      ownerId: 'u-it-ex1',
    }),
  ).rejects.toThrow();
});
it('overlength combined resolution rejects without truncating evidence or changing state', async () => {
  const f = fresh(),
    x = await issue(f);
  await expect(
    f.web.act(f.u('u-it-ex2'), 'issueStep', { issueId: x.id, step: 'resolve', note: 'N'.repeat(900), evidence: 'E'.repeat(200) }),
  ).rejects.toThrow(/never truncated/);
  expect(f.ds.itTickets.find((t) => t.id === x.itTicketId)?.status).toBe('open');
  await f.web.act(f.u('u-it-ex2'), 'issueStep', { issueId: x.id, step: 'resolve', note: 'N'.repeat(600), evidence: 'E'.repeat(300) });
  expect(f.ds.itTickets.find((t) => t.id === x.itTicketId)?.resolution).toContain('E'.repeat(300));
});
it('legacy dormant account can gain reason without artificial status toggle and preserves valid reason', async () => {
  const f = fresh();
  const a: any = await f.web.act(f.u('u-it-mgr'), 'saveSocial', {
    companyId: 'co-arsh',
    platform: 'facebook',
    name: 'Legacy dormant account',
    status: 'dormant',
    statusReason: 'Original documented reason',
  });
  const p = f.ds.webCompanies.find((p) => p.companyId === 'co-arsh')!;
  delete p.social!.find((x) => x.id === a.id)!.statusReason;
  const payload = { companyId: 'co-arsh', id: a.id, platform: 'facebook', name: a.name, status: 'dormant' };
  await expect(f.web.act(f.u('u-it-mgr'), 'saveSocial', payload)).rejects.toThrow(/reason/);
  const fixed: any = await f.web.act(f.u('u-it-mgr'), 'saveSocial', { ...payload, statusReason: 'Evidence confirms business pause' });
  expect(fixed.statusReason).toBe('Evidence confirms business pause');
  const retained: any = await f.web.act(f.u('u-it-mgr'), 'saveSocial', payload);
  expect(retained.statusReason).toBe(fixed.statusReason);
  const changed: any = await f.web.act(f.u('u-it-mgr'), 'saveSocial', { ...payload, statusReason: 'Updated documentary reason' });
  expect(changed.statusReason).toBe('Updated documentary reason');
  expect(JSON.stringify(f.ds.audit)).toContain('Updated documentary reason');
});
it('unlinked legacy issue capabilities preserve scoped prior authority without inventing a linked checker', async () => {
  const f = fresh(),
    x = f.ds.webIssues.find((i) => !i.itTicketId)!;
  x.status = 'resolved';
  x.resolution = { note: 'Legacy fix', evidence: 'Legacy proof', by: 'Legacy staff', at: now };
  const mgr = f.u('u-it-mgr');
  const b = await f.web.board(mgr);
  expect(b.allowed).toBe(true);
  if (!b.allowed) throw Error('board');
  const row = b.issues.find((r) => r.issue.id === x.id)!;
  expect(row.ticketPolicy).toBeNull();
  expect(row.legacyActions).toMatchObject({ canAssign: true, canClose: true, canReopen: true });
  await f.web.act(mgr, 'issueStep', { issueId: x.id, step: 'close' });
  expect(f.ds.webIssues.find((i) => i.id === x.id)?.status).toBe('closed');
  await f.web.act(mgr, 'issueStep', { issueId: x.id, step: 'reopen', note: 'Existing authorized legacy reopen' });
  expect(f.ds.webIssues.find((i) => i.id === x.id)?.status).toBe('open');
});
it('unlinked requester Mine visibility does not grant mutation after company scope is removed', async () => {
  const f = fresh(),
    x = f.ds.webIssues.find((i) => !i.itTicketId)!,
    u = f.u('u-ae-arsh');
  x.reportedById = u.id;
  x.companyId = 'co-arsh';
  x.status = 'resolved';
  u.companyIds = [];
  for (const p of f.ds.webCompanies) {
    if (p.contentOwnerId === u.id) p.contentOwnerId = null;
    if (p.approverId === u.id) p.approverId = null;
  }
  for (const s of f.ds.webSites) {
    if (s.contentOwnerId === u.id) s.contentOwnerId = null;
    if (s.approverId === u.id) s.approverId = null;
  }
  const b = await f.web.board(u);
  expect(b.allowed).toBe(true);
  if (b.allowed)
    expect(b.issues.find((r) => r.issue.id === x.id)?.legacyActions).toEqual({ canAssign: false, canClose: false, canReopen: false });
  await expect(f.web.act(u, 'issueStep', { issueId: x.id, step: 'close' })).rejects.toThrow();
});
