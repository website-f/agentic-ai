import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  TeamsApprovalEvidenceReader,
  isVerifiedTeamsEvidence,
  teamsEvidenceMatchesCurrentAttempt,
  type TeamsPaymentAttempt,
  type TeamsSourceRead,
} from '../src/connections-teams/evidence-reader';
const guid = (n: string) => `${n.repeat(8)}-${n.repeat(4)}-${n.repeat(4)}-${n.repeat(4)}-${n.repeat(12)}`;
const now = new Date('2026-11-01T12:00:00Z');
const source = { tenantId: guid('1'), environmentId: 'env-selected', flowId: 'flow-selected', producerObjectId: guid('2') };
function attempt(): TeamsPaymentAttempt {
  return {
    tenantId: source.tenantId,
    companyId: 'co-1',
    paymentId: 'p-1',
    paymentVersion: 2,
    attemptId: 'attempt-2',
    fingerprint: 'a'.repeat(64),
    beneficiaryId: 'payee-1',
    beneficiaryVersion: 3,
    amountMinor: 10000,
    currency: 'MYR',
    reference: 'INV-2026-123',
    approvalId: 'approval-2',
    requiredApproverOids: [guid('3'), guid('4')],
    forbiddenActorOids: [guid('5')],
    createdAt: '2026-11-01T11:00:00Z',
    expiresAt: '2026-11-02T11:00:00Z',
    route: 'teams',
  };
}
function response(): TeamsSourceRead {
  const p = attempt();
  const {
    companyId,
    paymentId,
    paymentVersion,
    attemptId,
    fingerprint,
    beneficiaryId,
    beneficiaryVersion,
    amountMinor,
    currency,
    reference,
  } = p;
  return {
    authenticatedSource: { ...source },
    observedAt: now.toISOString(),
    record: {
      tenantId: source.tenantId,
      environmentId: source.environmentId,
      flowId: source.flowId,
      resultId: 'result-2',
      version: '2',
      approvalId: p.approvalId,
      payment: {
        companyId,
        paymentId,
        paymentVersion,
        attemptId,
        fingerprint,
        beneficiaryId,
        beneficiaryVersion,
        amountMinor,
        currency,
        reference,
      },
      outcome: 'Approved',
      completedAt: '2026-11-01T11:59:00Z',
      responses: p.requiredApproverOids.map((oid) => ({
        oid,
        decision: 'Approve',
        decidedAt: '2026-11-01T11:58:00Z',
        comment: 'Approved synthetic payment',
      })),
    },
  };
}
const reader = (r = response()) => new TeamsApprovalEvidenceReader({ identity: source, readSelected: async () => r }, () => now);
it('defaults unavailable, never applies finance or trusts a readiness flag', async () => {
  process.env.TEAMS_APPROVALS_READ = 'true';
  try {
    const r = new TeamsApprovalEvidenceReader();
    assert.equal(r.status().status, 'NotConfigured');
    assert.equal(r.status().canApplyFinanceApproval, false);
    assert.equal((await r.read(attempt())).state, 'NotConfigured');
  } finally {
    delete process.env.TEAMS_APPROVALS_READ;
  }
});
it('issues immutable evidence only for exact complete selected attempt; JSON copies are not verified', async () => {
  const r = await reader().read(attempt());
  assert.equal(r.state, 'Verified');
  if (r.state !== 'Verified') return;
  assert.equal(isVerifiedTeamsEvidence(r.evidence), true);
  assert.equal(isVerifiedTeamsEvidence(JSON.parse(JSON.stringify(r.evidence))), false);
  assert.equal(Object.isFrozen(r.evidence.payment.requiredApproverOids), true);
  assert.equal(teamsEvidenceMatchesCurrentAttempt(r.evidence, attempt(), now), true);
  for (const patch of [
    { attemptId: 'attempt-3' },
    { paymentVersion: 3 },
    { amountMinor: 10001 },
    { requiredApproverOids: [guid('6')] },
    { beneficiaryVersion: 4 },
  ])
    assert.equal(teamsEvidenceMatchesCurrentAttempt(r.evidence, { ...attempt(), ...patch }, now), false);
  assert.equal(teamsEvidenceMatchesCurrentAttempt(r.evidence, attempt(), new Date('2026-11-01T12:06:00Z')), false);
});
for (const field of ['tenantId', 'environmentId', 'flowId', 'producerObjectId'] as const)
  it(`rejects source ${field} mismatch`, async () => {
    const r = response();
    r.authenticatedSource[field] = field.endsWith('Id') && ['tenantId', 'producerObjectId'].includes(field) ? guid('9') : 'wrong';
    assert.equal((await reader(r).read(attempt())).state, 'VerificationRequired');
  });
for (const field of [
  'companyId',
  'paymentId',
  'paymentVersion',
  'attemptId',
  'fingerprint',
  'beneficiaryId',
  'beneficiaryVersion',
  'amountMinor',
  'currency',
  'reference',
])
  it(`binds payment ${field}`, async () => {
    const r = response(),
      b = (r.record as any).payment;
    b[field] = typeof b[field] === 'number' ? b[field] + 1 : 'changed';
    assert.equal((await reader(r).read(attempt())).state, 'VerificationRequired');
  });
for (const state of ['Pending', 'Rejected', 'Cancelled'])
  it(`never promotes ${state}`, async () => {
    const r = response();
    (r.record as any).outcome = state;
    assert.equal((await reader(r).read(attempt())).state, state);
  });
for (const mutate of [
  (r: any) => r.responses.pop(),
  (r: any) => r.responses.push(r.responses[0]),
  (r: any) => (r.responses[1].oid = r.responses[0].oid),
  (r: any) => (r.responses[0].oid = guid('5')),
  (r: any) => (r.responses[0].decision = 'approve'),
  (r: any) => (r.responses[0].decidedAt = '2099-01-01T00:00:00Z'),
  (r: any) => (r.extra = 'unrecognized'),
])
  it('holds incomplete, forged, stale or extra decision evidence', async () => {
    const r = response();
    mutate(r.record);
    assert.equal((await reader(r).read(attempt())).state, 'VerificationRequired');
  });
it('holds stale source and expired current attempt', async () => {
  const r = response();
  r.observedAt = '2026-11-01T11:54:00Z';
  assert.equal((await reader(r).read(attempt())).state, 'VerificationRequired');
  assert.equal((await reader().read({ ...attempt(), expiresAt: '2026-11-01T11:59:00Z' })).state, 'Expired');
});
it('does not leak provider exceptions and aborts an adapter that ignores cancellation', async () => {
  const r = new TeamsApprovalEvidenceReader(
    {
      identity: source,
      readSelected: async () => {
        throw new Error('SECRET');
      },
    },
    () => now,
  );
  assert.deepEqual(await r.read(attempt()), { state: 'Unavailable', reason: 'EvidenceReadUnavailable' });
  const c = new AbortController();
  const hanging = new TeamsApprovalEvidenceReader({ identity: source, readSelected: () => new Promise(() => {}) }, () => now);
  const pending = hanging.read(attempt(), c.signal);
  c.abort();
  assert.equal((await pending).state, 'Unavailable');
});
it('copies the current attempt before an asynchronous source read', async () => {
  const p = attempt();
  let release!: (r: TeamsSourceRead) => void;
  const r = new TeamsApprovalEvidenceReader(
    { identity: source, readSelected: () => new Promise((resolve) => (release = resolve)) },
    () => now,
  );
  const pending = r.read(p);
  p.amountMinor = 999;
  release(response());
  const result = await pending;
  assert.equal(result.state, 'Verified');
  if (result.state === 'Verified') assert.equal(result.evidence.payment.amountMinor, 10000);
});
it('rejects decisions after attempt expiry even within permitted source clock skew', async () => {
  const p = { ...attempt(), expiresAt: '2026-11-01T12:00:10Z' },
    r = response();
  r.observedAt = '2026-11-01T12:00:20Z';
  (r.record as any).completedAt = '2026-11-01T12:00:15Z';
  (r.record as any).responses.forEach((x: any) => (x.decidedAt = '2026-11-01T12:00:15Z'));
  assert.equal((await reader(r).read(p)).state, 'VerificationRequired');
});
it('fails closed for an invalid server clock', async () => {
  const r = new TeamsApprovalEvidenceReader({ identity: source, readSelected: async () => response() }, () => new Date(NaN));
  assert.equal((await r.read(attempt())).state, 'VerificationRequired');
});
