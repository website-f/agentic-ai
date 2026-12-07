// Audit fix batch 2 (Fauzan, 1 Dec 2026: "Vc will not use team or prima. Just consent given to hr or cos"; "Same with
// chairman"): the CoS, the Deputy or HR records the board's answers in one list; each step keeps its own checks.
// Made-up data only, in memory.
import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, RULES, generateDataset, myt, type OfficeAmRec, type User } from '../src';

const TODAY = '2026-11-18';
const NOW = myt(TODAY, '10:00');
const PDF = (n: string) => [
  { kind: 'document' as const, name: `${n}.pdf`, data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4 ${n}`).toString('base64')}` },
];

function fresh() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  let t = Date.parse(NOW);
  const svc = new PrimaService(store, () => new Date((t += 1000)).toISOString());
  const unit = {
    id: 'amu-test-1',
    code: 'T-OFF-1',
    type: 'COMMERCIAL',
    name: 'Test office block',
    town: 'T',
    state: 'T',
    ownerEntity: 'co-sasa',
    sizeSqft: 1000,
    askingRent: 0,
    status: 'vacant',
    vacantSince: TODAY,
    insuranceExpiry: '2027-12-31',
    assessmentDue: '2027-06-30',
    quitRentDue: '2027-05-31',
    meters: [],
    tenancy: null,
    use: 'OWN_USE',
    ownUse: { companyId: 'co-sasa', department: 'HQ' },
    office: true,
  };
  ds.amUnits.push(unit as never);
  const u = (id: string) => ds.users.find((x) => x.id === id)!;
  const act = async (uid: string, op: string, i: Record<string, unknown>) => svc.officeAmAct(await svc.user(uid), op, i);
  return { ds, store, svc, u, act, unit };
}

async function repairWaitingForVc(f: ReturnType<typeof fresh>) {
  const r = (await f.act('u-asset-re1', 'repairRequest', {
    unitId: f.unit.id,
    damageType: 'roof',
    level: 'CRITICAL',
    description: 'Roof leaking over the server room',
    photos: PDF('roof'),
  })) as OfficeAmRec;
  await f.act('u-asset-mm', 'repairCheck', { id: r.id, outcome: 'accept', reason: 'critical' });
  await f.act('u-asset-mm', 'repairQuotes', { id: r.id, quotes: [{ contractor: 'Roofer A (test)', price: 20000 }], docs: PDF('q') });
  await f.act('u-asset-dir', 'repairPick', { id: r.id, reason: 'only one licensed roofer can come this week' });
  await f.act('u-asset-mm', 'repairPick', { id: r.id, contractor: 'Roofer A (test)', reason: 'the only quote' });
  await f.act('u-asset-dir', 'repairApprove', { id: r.id, reason: 'urgent' });
  return r;
}

describe('Board answers recorded by the CoS, the Deputy or HR (audit fix batch 2)', () => {
  it('lists an office repair waiting for the Vice Chairman and records his answer with how, when and proof', async () => {
    const f = fresh();
    const r = await repairWaitingForVc(f);
    const cos = f.u('u-cos');
    const list = await f.svc.boardAnswersWaiting(cos);
    const line = list.items.find((x) => x.kind === 'officeRepair' && x.id === r.id)!;
    expect(line).toMatchObject({ who: ['vice_chairman'], mine: true, canRefuse: false });
    // Others cannot see or record the list.
    await expect(f.svc.boardAnswersWaiting(f.u('u-asset-mm'))).rejects.toBeInstanceOf(AccessDenied);
    await expect(
      f.svc.recordBoardAnswer(f.u('u-asset-dir'), {
        items: [{ kind: 'officeRepair', id: r.id }],
        consent: true,
        how: 'call',
        givenOn: TODAY,
        note: 'Called at 9am, he agreed to the roof repair',
      }),
    ).rejects.toBeInstanceOf(AccessDenied);
    // A message needs its screenshot; a day in the future is refused; a no is refused where he could only consent.
    await expect(
      f.svc.recordBoardAnswer(cos, {
        items: [{ kind: 'officeRepair', id: r.id }],
        consent: true,
        how: 'app',
        givenOn: TODAY,
        note: 'Setuju',
      }),
    ).rejects.toThrow(/screenshot/);
    await expect(
      f.svc.recordBoardAnswer(cos, {
        items: [{ kind: 'officeRepair', id: r.id }],
        consent: true,
        how: 'call',
        givenOn: '2026-11-19',
        note: 'Called at 9am, he agreed to the roof repair',
      }),
    ).rejects.toThrow(/today or earlier/);
    await expect(
      f.svc.recordBoardAnswer(cos, {
        items: [{ kind: 'officeRepair', id: r.id }],
        consent: false,
        how: 'call',
        givenOn: TODAY,
        note: 'Called at 9am, he said no to it',
      }),
    ).rejects.toThrow(/only consents/);
    const res = await f.svc.recordBoardAnswer(cos, {
      items: [{ kind: 'officeRepair', id: r.id }],
      consent: true,
      how: 'app',
      givenOn: TODAY,
      note: 'Setuju, teruskan',
      proof: PDF('vc-msg'),
    });
    expect(res).toMatchObject({ done: [{ id: r.id }], failed: [] });
    const after = (await f.store.get('officeAmRecs', r.id)) as OfficeAmRec;
    const vc = (
      after.d.approvals as Record<string, { by: string; recorded?: { who: string; how: string; proofIds: string[]; recordedById: string } }>
    ).vc;
    expect(vc.by).toMatch(/^The Vice Chairman \(recorded by .+, message on 2026-11-18\)$/);
    expect(vc.recorded).toMatchObject({ who: 'vice_chairman', how: 'app', recordedById: 'u-cos' });
    expect(vc.recorded!.proofIds.length).toBe(1);
    expect((await f.svc.boardAnswersWaiting(cos)).items.some((x) => x.id === r.id)).toBe(false);
  });

  it('third audit: the asset doors drop a board answer sent to them directly; recordBoardAnswer refuses a person who took a step', async () => {
    const f = fresh();
    const r = await repairWaitingForVc(f);
    // Straight to the office asset door with a made-up answer: the answer is dropped and the HR Administrator cannot approve.
    await expect(
      f.act('u-pwvsb-hr', 'repairApprove', {
        id: r.id,
        decision: 'approve',
        reason: 'ok',
        onBehalf: { who: 'vice_chairman', how: 'app', givenOn: TODAY, note: 'ok', proofIds: ['x'] },
      }),
    ).rejects.toThrow();
    const still = (await f.store.get('officeAmRecs', r.id)) as OfficeAmRec;
    expect((still.d.approvals as Record<string, unknown>).vc).toBeUndefined();
    // A recorder named as having taken an earlier step is refused by the server, not only by the screen.
    const cos = f.u('u-cos');
    const orig = f.svc.boardAnswersWaiting.bind(f.svc);
    f.svc.boardAnswersWaiting = async (u: User) => {
      const v = await orig(u);
      return { ...v, items: v.items.map((x) => ({ ...x, notBy: [...x.notBy, cos.id] })) };
    };
    await expect(
      f.svc.recordBoardAnswer(cos, {
        items: [{ kind: 'officeRepair', id: r.id }],
        consent: true,
        how: 'call',
        givenOn: TODAY,
        note: 'Called at 9am, he agreed to the roof repair',
      }),
    ).rejects.toThrow(/someone else records/);
  });

  it('the Asset Director who approved cannot record the consent even as a recorder; HR without Asset Management does not see it', async () => {
    const f = fresh();
    const r = await repairWaitingForVc(f);
    const hr = f.u('u-pwvsb-hr');
    expect((await f.svc.boardAnswersWaiting(hr)).items.some((x) => x.id === r.id)).toBe(false);
    // A recorder who also approved as the Asset Director (synthetic: give the CoS the AD role) is refused.
    const both = { ...f.u('u-cos'), assetRole: 'director' } as User;
    const at = (await f.store.get('officeAmRecs', r.id)) as OfficeAmRec;
    (at.d.approvals as Record<string, { byId: string }>).ad.byId = both.id;
    await f.store.update('officeAmRecs', r.id, { d: at.d } as never);
    const line = (await f.svc.boardAnswersWaiting(both)).items.find((x) => x.id === r.id)!;
    expect(line.mine).toBe(false);
    await expect(
      f.svc.recordBoardAnswer(both, {
        items: [{ kind: 'officeRepair', id: r.id }],
        consent: true,
        how: 'call',
        givenOn: TODAY,
        note: 'Called at 9am, he agreed to the roof repair',
      }),
    ).rejects.toThrow(/Asset Director|someone else/);
  });

  it('a promotion waits for the Vice Chairman; HR records his answer, the HR Director who approved before cannot', async () => {
    (RULES.pilot.value as { on: boolean }).on = false;
    try {
      const f = fresh();
      const hr = f.u('u-pwvsb-hr');
      const ceo = f.u('u-fauzan');
      const cos = f.u('u-cos');
      const staff = f.ds.users.find((x) => x.department === 'it' && x.personId && x.itRole !== 'manager' && x.itRole !== 'lead')!;
      const m = await f.svc.prepareStaffMovement(hr, {
        personId: staff.personId!,
        kind: 'promotion',
        toCompanyId: null,
        effectiveOn: TODAY,
        reason: 'Naik pangkat (synthetic)',
        jobTitle: 'Senior IT Executive',
        basicPay: 5123,
      });
      await f.svc.staffMovementStep(cos, m.id, true, 'Prestasi baik (synthetic)');
      await f.svc.staffMovementStep(ceo, m.id, true, 'Diluluskan (synthetic)');
      const line = (await f.svc.boardAnswersWaiting(cos)).items.find((x) => x.kind === 'staffMove' && x.id === m.id)!;
      expect(line.mine).toBe(false);
      await expect(
        f.svc.recordBoardAnswer(cos, {
          items: [{ kind: 'staffMove', id: m.id }],
          consent: true,
          how: 'meeting',
          givenOn: TODAY,
          note: 'Board meeting today, he agreed to the new pay',
        }),
      ).rejects.toThrow(/someone else/);
      // HR prepared it, so HR cannot record either: a second recorder is needed (the Deputy, synthetic here).
      await expect(
        f.svc.recordBoardAnswer(hr, {
          items: [{ kind: 'staffMove', id: m.id }],
          consent: true,
          how: 'meeting',
          givenOn: TODAY,
          note: 'Board meeting today, he agreed to the new pay',
        }),
      ).rejects.toThrow(/someone else/);
      const dcos = { ...cos, id: 'u-dcos-test', name: 'DCoS (test)', leadership: 'deputy_cos' } as User;
      f.ds.users.push(dcos);
      const res = await f.svc.recordBoardAnswer(dcos, {
        items: [{ kind: 'staffMove', id: m.id }],
        consent: true,
        how: 'meeting',
        givenOn: TODAY,
        note: 'Board meeting today, he agreed to the new pay',
      });
      expect(res.done.length).toBe(1);
      const done = (await f.store.get('staffMovements', m.id))!;
      expect(done.status).toBe('done');
      expect(done.steps.at(-1)).toMatchObject({ role: 'vice_chairman', approve: true, recorded: { who: 'vice_chairman', how: 'meeting' } });
    } finally {
      (RULES.pilot.value as { on: boolean }).on = true;
    }
  });
});
