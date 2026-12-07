import { describe, expect, it } from 'vitest';
import { BRANCH_COST_KINDS, recruitmentCostLines, type FwCostCharge } from '../src';

// A billed FWM recruitment charge becomes a cost line of the host branch's month. Synthetic charges only.
const charge = (over: Partial<FwCostCharge> = {}): FwCostCharge =>
  ({
    id: 'fwc-1',
    direction: 'host_pays_fwm',
    companyId: 'co-host',
    branchId: null,
    month: '2026-11',
    rate: 100,
    total: 150,
    status: 'billed',
    invoiceRef: 'INV-SYN-1',
    lines: [
      {
        personId: 'p1',
        staffNo: 'S1',
        name: 'Worker 1',
        ownerCompanyId: 'co-own',
        hostCompanyId: 'co-host',
        hostBranchId: 'br-1',
        placementIds: ['pl1'],
        share: 1,
        amount: 100,
      },
      {
        personId: 'p2',
        staffNo: 'S2',
        name: 'Worker 2',
        ownerCompanyId: 'co-own',
        hostCompanyId: 'co-host',
        hostBranchId: 'br-1',
        placementIds: ['pl2'],
        share: 0.5,
        amount: 50,
      },
      {
        personId: 'p3',
        staffNo: 'S3',
        name: 'Worker 3',
        ownerCompanyId: 'co-own',
        hostCompanyId: 'co-host',
        hostBranchId: null,
        placementIds: ['pl3'],
        share: 1,
        amount: 100,
      },
    ],
    ...over,
  }) as FwCostCharge;

describe('recruitment cost on a branch month', () => {
  it('adds the branch share of a billed charge, citing the invoice', () => {
    expect(BRANCH_COST_KINDS).toContain('recruitment_cost');
    const [l] = recruitmentCostLines([charge()], 'br-1', '2026-11');
    expect(l).toMatchObject({ kind: 'recruitment_cost', ref: 'INV-SYN-1', amount: 150 });
    expect(l.note).toMatch(/2 worker/);
  });
  it('adds nothing for drafts, other months, other branches or the payback to an owner', () => {
    expect(recruitmentCostLines([charge({ status: 'approved' })], 'br-1', '2026-11')).toEqual([]);
    expect(recruitmentCostLines([charge()], 'br-1', '2026-10')).toEqual([]);
    expect(recruitmentCostLines([charge()], 'br-2', '2026-11')).toEqual([]);
    expect(recruitmentCostLines([charge({ direction: 'fwm_pays_owner' })], 'br-1', '2026-11')).toEqual([]);
    expect(recruitmentCostLines(undefined, 'br-1', '2026-11')).toEqual([]);
  });
});
