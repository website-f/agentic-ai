// Cleaners kept the same as guard records (Fauzan, 12 Dec 2026: "Same as guard record. Paid through prima and through
// JA"): no KDN card or CSG, not held to the guard age limit, paid in the guard pay run. Mock data only.
import { describe, expect, it } from 'vitest';
import { GUARD_PAY_ROLES, deployability, generateDataset, jaGuardParse, myt, requiredCredentials, type Person } from '../src';

const base: Person = {
  id: 'p-x',
  companyId: 'co-arsh',
  branchId: 'b',
  staffNo: 'X1',
  name: 'Test Cleaner',
  nationality: 'MY',
  idMasked: '',
  dob: '1960-01-01',
  phone: '',
  role: 'cleaner',
  status: 'active',
  hiredOn: '2025-01-02',
  faceEnrolledOn: null,
};

describe('cleaners as staff', () => {
  it('needs no guard papers, only the work papers of a foreign worker', () => {
    expect(requiredCredentials(base, false)).toEqual([]);
    expect(requiredCredentials({ ...base, nationality: 'NP' }, false)).toContain('PLKS_PERMIT');
    expect(requiredCredentials({ ...base, nationality: 'NP' }, false)).not.toContain('KDN_GUARD_CARD');
    expect(requiredCredentials({ ...base, role: 'guard' }, false)).toContain('KDN_GUARD_CARD');
  });

  it('is not held to the guard age limit', () => {
    const f = deployability(base, [], '2026-12-12', false);
    expect(f.some((x) => x.code === 'OVER_AGE')).toBe(false);
    expect(deployability({ ...base, role: 'guard' }, [], '2026-12-12', false).some((x) => x.code === 'OVER_AGE')).toBe(true);
  });

  it('is paid in the guard pay run and comes in from the JA app', () => {
    expect(GUARD_PAY_ROLES).toContain('cleaner');
    expect(() => jaGuardParse({ role: 'janitor' })).toThrow(/cleaner/);
  });

  it('links each demo cleaning crew member to a cleaner record', () => {
    const ds = generateDataset({ today: '2026-10-26', now: myt('2026-10-26', '06:00') });
    const crew = ds.cleaningSites.flatMap((s) => s.crew);
    expect(crew.length).toBeGreaterThan(0);
    expect(crew.every((c) => ds.people.find((p) => p.id === c.personId)?.role === 'cleaner')).toBe(true);
  });
});
