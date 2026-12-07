import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { PoolClient } from 'pg';
import { PgStore } from '../src/pg-store';
import type { MetricRef } from '@prima/core';
const ref: MetricRef = { workflow: 'job', recordId: 'synthetic', stage: 'work', cycle: 1, coverageSegment: 1, complexity: 'unclassified' };
it('metrics lock and boundary pass no caller identity/time to trusted database helpers', async () => {
  const calls: any[] = [];
  const s = new PgStore({
    query: async (...args: any[]) => {
      calls.push(args);
      return { rows: [{ changed: true }] };
    },
  } as unknown as PoolClient);
  await s.workflowMetricLock(ref);
  await s.workflowMetricLock(null);
  assert.equal(await s.workflowMetricBoundary('stream', 'forged-user', '1900-01-01'), true);
  assert.deepEqual(calls, [
    ['SELECT prima.wm_lock($1::jsonb)', [ref]],
    ['SELECT prima.wm_lock($1::jsonb)', [null]],
    ['SELECT prima.wm_boundary($1) AS changed', ['stream']],
  ]);
});
it('metrics scalar rejects absent, string, nonfinite, negative or fractional answers', async () => {
  for (const n of [undefined, '2', NaN, Infinity, 0, -1, 1.5]) {
    const s = new PgStore({ query: async () => ({ rows: [{ segment: n }] }) } as unknown as PoolClient);
    await assert.rejects(s.workflowMetricNextSegment(ref));
  }
  const calls: any[] = [];
  const s = new PgStore({
    query: async (...args: any[]) => {
      calls.push(args);
      return { rows: [{ segment: 2 }] };
    },
  } as unknown as PoolClient);
  assert.equal(await s.workflowMetricNextSegment(ref), 2);
  assert.deepEqual(calls, [['SELECT prima.wm_next_segment($1::jsonb) AS segment', [ref]]]);
});
it('metrics table mappings preserve existing generic RLS queries, with no definer read bypass', async () => {
  const calls: any[] = [];
  const s = new PgStore({
    query: async (...args: any[]) => {
      calls.push(args);
      return { rows: [] };
    },
  } as unknown as PoolClient);
  for (const t of ['itMetricStreams', 'itMetricReceipts', 'itMetricTargets', 'itMetricCalendars'] as const) await s.list(t, {});
  assert.deepEqual(
    calls.map((x) => x[0]),
    [
      'SELECT data FROM prima.it_metric_streams',
      'SELECT data FROM prima.it_metric_receipts',
      'SELECT data FROM prima.it_metric_targets',
      'SELECT data FROM prima.it_metric_calendars',
    ],
  );
});
