import assert from 'node:assert/strict';
import { it } from 'node:test';
import { RequestMethod } from '@nestjs/common';
import { AppModule } from '../src/app.module';
import { AppController } from '../src/controllers';

// Agentic Office (P217): Nest answers with the first address that fits, in the order they are registered. An address
// with a variable part (cases/:id/:action) before one with fixed words (cases/:id/insurance) answers for both, and the
// second is never reached: seven screens' buttons always failed. A new one after a merge shows here by name.

/** Every address of the API, in the order it is registered: "POST cases/:id/:action". */
function addresses(): { method: string; parts: string[] }[] {
  const all: { method: string; parts: string[] }[] = [];
  for (const c of Reflect.getMetadata('controllers', AppModule) as { prototype: object }[]) {
    const at = [Reflect.getMetadata('path', c)].flat()[0] ?? '';
    for (const name of Object.getOwnPropertyNames(c.prototype)) {
      const f = Object.getOwnPropertyDescriptor(c.prototype, name)?.value;
      const method = typeof f === 'function' ? Reflect.getMetadata('method', f) : undefined;
      if (method === undefined) continue;
      for (const p of [Reflect.getMetadata('path', f)].flat())
        all.push({ method: RequestMethod[method], parts: `${at}/${p}`.split('/').filter(Boolean) });
    }
  }
  return all;
}

const HANDED_ON = [
  'POST api/cases/:id/insurance',
  'POST api/grc/reports/:id/message',
  'POST api/grc/reports/:id/review',
  'POST api/pay-changes/:id/vc-record',
  'POST api/quality/risk-briefing',
  'POST api/registers/:op',
  'POST api/renewals/kdn/:op',
];

it('no address is answered by another one, but for those handed on by hand', () => {
  const all = addresses();
  assert.ok(all.length > 1200, `only ${all.length} addresses found`);
  const free = (x: string) => x.startsWith(':');
  const fits = (first: string[], own: string[]) =>
    first.length === own.length && first.every((x, i) => free(x) || (!free(own[i]!) && x === own[i]));
  const lost = all.filter((a, i) => all.slice(0, i).some((b) => b.method === a.method && fits(b.parts, a.parts)));
  assert.deepEqual(lost.map((a) => `${a.method} ${a.parts.join('/')}`).sort(), HANDED_ON);
});

it('hands each of them on to its own action', async () => {
  const calls: string[] = [];
  const own =
    (name: string) =>
    (_u: unknown, ...more: unknown[]) =>
      calls.push(`${name} ${JSON.stringify(more)}`);
  const svc = {
    ...Object.fromEntries(
      ['whistleMessage', 'whistleReview', 'recordRiskBriefing', 'recordVcConsent', 'kdnAct', 'caseInsurance', 'registerAct'].map((x) => [
        x,
        own(x),
      ]),
    ),
    registers: { act: own('registers.act') },
  };
  const c = new AppController({ asUser: async (_id: string, fn: (s: unknown, u: unknown) => unknown) => fn(svc, {}) } as never);
  await c.whistleStep('u', 'r1', 'message', { text: 'Hai' });
  await c.whistleStep('u', 'r1', 'review', { agree: true, note: 'ok' } as never);
  await c.qualityAction('u', 'risk-briefing', { personId: 'p', siteId: 's', on: '2026-12-01', note: 'done' });
  await c.decidePayChange('u', 'pc1', 'vc-record', { consent: true, how: 'app', givenOn: '2026-12-01' } as never);
  await c.renewalStep('u', 'kdn', 'board', {});
  await c.updateCase('u', 'c1', 'insurance', { action: 'no_claim', note: 'small' } as never);
  await c.registerAction('u', 'list', { kind: 'k' });
  await c.registerAction('u', 'addRisk', {});
  assert.deepEqual(
    calls.map((x) => x.split(' ')[0]),
    ['whistleMessage', 'whistleReview', 'recordRiskBriefing', 'recordVcConsent', 'kdnAct', 'caseInsurance', 'registerAct', 'registers.act'],
  );
  assert.equal(calls[1], 'whistleReview ["r1",true,"ok"]');
  assert.equal(calls[4], 'kdnAct ["board",{}]');
  assert.throws(() => c.renewalStep('u', 'kdn', 'b/../x', {}), /Unknown KDN/);
  assert.throws(() => c.updateCase('u', 'c1', 'nothing', {}), /unknown action/);
});
