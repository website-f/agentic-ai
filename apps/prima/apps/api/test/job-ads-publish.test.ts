import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LiveJobAdPublisher, jobAdsConfiguration } from '../src/job-ads-publish';

// Job posts to Facebook and LinkedIn pages (Fauzan, 2 Dec 2026: "Switch on"). Synthetic ids and a pretend channel only;
// no provider is called.
const keys = {
  'co-syn': { facebook: { pageId: '100200300400', token: 'f'.repeat(40) }, linkedin: { organizationId: '5550001', token: 'l'.repeat(40) } },
  'co-half': { facebook: { pageId: '100200300401', token: 'g'.repeat(40) } },
  'co-bad': { facebook: { pageId: 'not-a-number', token: 'x'.repeat(40) } },
};
const env = { JOB_ADS_PUBLISH: 'true', JOB_ADS_PAGES_JSON: JSON.stringify(keys) };

type Call = { url: string; method: string; headers: Record<string, string>; body: string };
function fake(answer: (c: Call) => Response) {
  const calls: Call[] = [];
  const http = (async (url: string, init: RequestInit = {}) => {
    const c: Call = {
      url,
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      body: typeof init.body === 'string' ? init.body : String(init.body ?? ''),
    };
    calls.push(c);
    return answer(c);
  }) as typeof fetch;
  return { http, calls };
}

describe('job posts to company pages', () => {
  it('is off unless switched on with readable page keys; bad entries are left out', () => {
    assert.equal(jobAdsConfiguration({}), null);
    assert.equal(jobAdsConfiguration({ JOB_ADS_PUBLISH: 'true' }), null);
    assert.equal(jobAdsConfiguration({ JOB_ADS_PUBLISH: 'true', JOB_ADS_PAGES_JSON: '{not json' }), null);
    assert.equal(jobAdsConfiguration({ ...env, JOB_ADS_PUBLISH: 'false' }), null);
    const cfg = jobAdsConfiguration(env)!;
    assert.deepEqual([...cfg.pages.keys()].sort(), ['co-half', 'co-syn']);
    const p = new LiveJobAdPublisher(cfg);
    assert.equal(p.connected('facebook', 'co-half'), true);
    assert.equal(p.connected('linkedin', 'co-half'), false);
    assert.equal(p.connected('jobstreet', 'co-syn'), false);
    assert.equal(p.connected('facebook', 'co-bad'), false);
  });

  it('posts the wording to the Facebook page and returns the post link; no key in the error', async () => {
    const f = fake(() => new Response(JSON.stringify({ id: '100200300400_777' }), { status: 200 }));
    const p = new LiveJobAdPublisher(jobAdsConfiguration(env)!, f.http);
    const r = await p.publish('facebook', 'co-syn', 'We are hiring a guard. Apply at the careers form.');
    assert.equal(r.link, 'https://www.facebook.com/100200300400/posts/777');
    assert.equal(f.calls[0].url, 'https://graph.facebook.com/v21.0/100200300400/feed');
    assert.match(f.calls[0].body, /message=We\+are\+hiring/);
    const bad = new LiveJobAdPublisher(
      jobAdsConfiguration(env)!,
      fake(() => new Response('{"error":{"message":"token xyz"}}', { status: 400 })).http,
    );
    await assert.rejects(
      bad.publish('facebook', 'co-syn', 'x'.repeat(30)),
      (e: Error) => e.message === 'Facebook did not take the post (400).' && !e.message.includes('f'.repeat(20)),
    );
  });

  it('posts to the LinkedIn company page with the escaped wording and reads the post id from the header', async () => {
    const f = fake(() => new Response(null, { status: 201, headers: { 'x-restli-id': 'urn:li:share:7000' } }));
    const p = new LiveJobAdPublisher(jobAdsConfiguration({ ...env, JOB_ADS_LINKEDIN_VERSION: '202604' })!, f.http);
    const r = await p.publish('linkedin', 'co-syn', 'Hiring (2 posts) #jobs');
    assert.equal(r.link, 'https://www.linkedin.com/feed/update/urn:li:share:7000/');
    const c = f.calls[0];
    assert.equal(c.url, 'https://api.linkedin.com/rest/posts');
    assert.equal(c.headers['linkedin-version'], '202604');
    const body = JSON.parse(c.body);
    assert.equal(body.author, 'urn:li:organization:5550001');
    assert.equal(body.commentary, 'Hiring \\(2 posts\\) \\#jobs');
    const none = new LiveJobAdPublisher(jobAdsConfiguration(env)!, fake(() => new Response(null, { status: 201 })).http);
    await assert.rejects(none.publish('linkedin', 'co-syn', 'x'.repeat(30)), /no post id/);
    await assert.rejects(none.publish('linkedin', 'co-half', 'x'.repeat(30)), /not connected/);
  });
});
