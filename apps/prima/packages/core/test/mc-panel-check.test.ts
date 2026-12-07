import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, generateDataset, myt, panelTypeOf, type User } from '../src';

// MC panel check (Fauzan, 30 Nov 2026, after Shahirah's OPS 4 test; rule LEAVE-MC-CHECK). Synthetic data only.
const today = '2026-11-30';
const NOW = myt(today, '10:00');
const doc = (n: string) => ({
  kind: 'document' as const,
  name: `mc-${n}.pdf`,
  data: `data:application/pdf;base64,${Buffer.from(`%PDF-1.4\n% ${n}\n`).toString('base64')}`,
});

function fresh() {
  const ds = generateDataset({ today, now: NOW });
  const svc = new PrimaService(new MemoryStore(ds), () => NOW);
  const user = (id: string) => ds.users.find((u) => u.id === id)! as User;
  const staff = ds.users.filter((u) => u.department === 'it' && u.personId) as User[];
  return { ds, svc, user, me: staff[0], other: staff[1], hr: user('u-pwvsb-hr') };
}
const mc = (clinic: string, from: string, to: string, mcNo: string) => ({
  kind: 'SICK' as const,
  from,
  to,
  reason: 'Demam (sintetik)',
  illness: 'Demam',
  clinic,
  mcNo,
  proof: [doc(mcNo)],
});

describe('MC panel check (rule LEAVE-MC-CHECK)', () => {
  it('reads the four kinds of panel from plain words', () => {
    expect(panelTypeOf('Hospital kerajaan')).toBe('government_hospital');
    expect(panelTypeOf('Klinik Kesihatan')).toBe('government_clinic');
    expect(panelTypeOf('Klinik panel swasta')).toBe('private_panel_clinic');
    expect(panelTypeOf('Private hospital')).toBe('private_hospital');
  });

  it('before HR keys in the panel, says so and does not hold the decision', async () => {
    const { svc, me, hr } = fresh();
    const q = (await svc.requestLeave(me, { personId: me.personId!, ...mc('Klinik Ujian', '2026-12-02', '2026-12-02', 'KU-0001') })) as {
      id: string;
      mcCheck: { flags: string[]; needsClinicCheck: boolean };
    };
    expect(q.mcCheck).toMatchObject({ flags: ['panel_not_set'], needsClinicCheck: false });
    expect((await svc.decideLeave(hr, q.id, true, 'MC seen')).status).not.toBe('rejected');
  });

  it('a short MC from a panel clinic passes; one off the panel or a long one waits for the clinic check', async () => {
    const { svc, me, other, hr } = fresh();
    await svc.hrLists.set(hr, 'mc_panel', {
      from: '2026-01-01',
      reason: 'Synthetic 2026 panel',
      items: [
        { name: 'Klinik Ujian', type: 'private_panel_clinic', place: 'Klang' },
        { name: 'Hospital Ujian', type: 'government_hospital', place: 'Shah Alam' },
      ],
    });
    const ok = (await svc.requestLeave(me, { personId: me.personId!, ...mc('klinik ujian', '2026-12-02', '2026-12-02', 'KU-0002') })) as {
      id: string;
      mcCheck: { panel: string; flags: string[]; needsClinicCheck: boolean };
    };
    expect(ok.mcCheck).toMatchObject({ panel: 'private_panel_clinic', flags: [], needsClinicCheck: false });

    const off = (await svc.requestLeave(other, {
      personId: other.personId!,
      ...mc('Klinik Lain', '2026-12-04', '2026-12-04', 'KL-0001'),
    })) as { id: string; mcCheck: { flags: string[]; needsClinicCheck: boolean } };
    expect(off.mcCheck.flags).toEqual(expect.arrayContaining(['not_on_panel', 'next_to_rest_day']));
    expect(off.mcCheck.needsClinicCheck).toBe(true);
    await expect(svc.decideLeave(hr, off.id, true, 'MC seen')).rejects.toThrow(/clinic/);
    // Only someone who may decide the leave records the check; the person on leave cannot.
    await expect(svc.recordMcClinicCheck(other, off.id, { how: 'phone', contact: 'Front desk', result: 'confirmed' })).rejects.toThrow();
    await expect(svc.recordMcClinicCheck(hr, off.id, { how: 'phone', contact: '', result: 'confirmed' })).rejects.toThrow(
      /who at the clinic/,
    );
    await svc.recordMcClinicCheck(hr, off.id, { how: 'phone', contact: 'Front desk', result: 'not_confirmed', note: 'No such MC number' });
    await expect(svc.decideLeave(hr, off.id, true, 'MC seen')).rejects.toThrow(/did not confirm/);
    await expect(svc.recordMcClinicCheck(hr, off.id, { how: 'phone', contact: 'Front desk', result: 'confirmed' })).rejects.toThrow(
      /already recorded/,
    );
    expect((await svc.decideLeave(hr, off.id, false, 'Clinic did not confirm the MC')).status).toBe('rejected');

    const long = (await svc.requestLeave(me, {
      personId: me.personId!,
      ...mc('Hospital Ujian', '2026-12-08', '2026-12-10', 'HU-0001'),
    })) as { id: string; mcCheck: { panel: string; flags: string[]; needsClinicCheck: boolean } };
    expect(long.mcCheck).toMatchObject({ panel: 'government_hospital', flags: ['long_mc'], needsClinicCheck: true });
    await svc.recordMcClinicCheck(hr, long.id, { how: 'email', contact: 'Records unit', result: 'confirmed' });
    expect((await svc.decideLeave(hr, long.id, true, 'MC confirmed by the hospital')).status).not.toBe('rejected');
  });
});
