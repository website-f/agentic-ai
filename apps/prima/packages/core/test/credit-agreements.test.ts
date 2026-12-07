// PWVSB's own agreement set, replaced by the lawyer's version in the app (Fauzan, 2 Dec 2026). Synthetic data only.
import { describe, expect, it } from 'vitest';
import {
  AccessDenied,
  MemoryStore,
  OWN_AGREEMENTS,
  PrimaService,
  agreementSet,
  currentAgreement,
  fillAgreement,
  generateDataset,
  myt,
} from '../src';

const TODAY = '2026-11-02';
const NOW = myt(TODAY, '10:00');
const fresh = () => new PrimaService(new MemoryStore(generateDataset({ today: TODAY, now: NOW })), () => NOW);
const loan = {
  kind: 'LOAN' as const,
  purpose: 'Working capital (mock)',
  secured: true,
  principal: 100000,
  ratePct: 8,
  startOn: '2026-09-15',
  termMonths: 12,
  agreementRef: 'AGR-9 (mock)',
  templateId: '',
  collateral: 'BENEFICIAL_INTEREST' as const,
  collateralRef: 'BIA-9 (mock)',
  chargeCreatedOn: null,
};
const LAWYER_TEXT = 'LOAN AGREEMENT (lawyer). Between {{lender}} and {{company}} for RM{{principal}}. '.repeat(5);

describe('PWVSB agreement set', () => {
  it('has PWVSB’s own version 1 of every paper, marked as not yet checked by a lawyer, and fills the facts in', () => {
    expect(OWN_AGREEMENTS.map((a) => a.id)).toEqual([
      'loan@v1',
      'paid_on_behalf@v1',
      'beneficial_interest@v1',
      'asset_charge@v1',
      'notice_of_default@v1',
      'final_demand@v1',
    ]);
    for (const a of OWN_AGREEMENTS) expect(a.text).toMatch(/Not yet checked by a lawyer/);
    const text = fillAgreement(OWN_AGREEMENTS[0], { lender: 'PWVSB', company: 'Example Sdn Bhd', principal: '1,000.00' });
    expect(text).toContain('Example Sdn Bhd ("the Borrower")');
    expect(text).toContain('__________'); // a fact not given stays a blank to fill by hand
    const later = agreementSet([{ ...OWN_AGREEMENTS[0], id: 'loan@v2', version: 2, origin: 'lawyer', lawyer: 'Firm (mock)' }]);
    expect(currentAgreement(later, 'loan').id).toBe('loan@v2');
  });

  it('new financing uses the own paper, enforcement steps are open for it, and legal adds the lawyer’s version', async () => {
    const svc = fresh();
    const officer = await svc.user('u-credit');
    const l = await svc.addCreditLoan(officer, 'co-sasa', loan);
    expect(l.templateId).toBe('loan@v1');
    const paper = await svc.creditAgreementPaper(officer, l.id, 'loan');
    expect(paper.text).toContain('RM100,000.00');
    expect(paper.origin).toBe('own');
    // Only PWVSB legal or the CEO adds the lawyer's version.
    await expect(
      svc.addLawyerAgreement(officer, { key: 'loan', text: LAWYER_TEXT, lawyer: 'Firm (mock)', ref: 'L/1', reason: 'Lawyer sent it' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    const legal = await svc.user('u-legal');
    await expect(
      svc.addLawyerAgreement(legal, { key: 'loan', text: 'short', lawyer: 'Firm (mock)', ref: 'L/1', reason: 'Lawyer sent it' }),
    ).rejects.toThrow(/full wording/);
    const v2 = await svc.addLawyerAgreement(legal, {
      key: 'loan',
      text: LAWYER_TEXT,
      lawyer: 'Firm (mock)',
      ref: 'L/1',
      reason: 'Lawyer sent it',
    });
    expect(v2.id).toBe('loan@v2');
    const board = await svc.creditAgreementBoard(legal);
    expect(board.current.find((a) => a.key === 'loan')!.origin).toBe('lawyer');
    // The earlier loan keeps version 1; a new one takes version 2.
    expect((await svc.creditAgreementPaper(officer, l.id, 'loan')).id).toBe('loan@v1');
    expect((await svc.addCreditLoan(officer, 'co-sasa', { ...loan, agreementRef: 'AGR-10 (mock)' })).templateId).toBe('loan@v2');
  });
});
