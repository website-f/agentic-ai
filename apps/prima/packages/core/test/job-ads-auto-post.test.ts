// Job posts sent by themselves to Facebook and LinkedIn pages (Fauzan, 2 Dec 2026: "Switch on"). Synthetic data only;
// the publisher here is a stand-in, nothing leaves the test.
import { describe, expect, it } from 'vitest';
import { MemoryStore, PrimaService, advertChannelState, generateDataset, myt, type JobAdPublisher } from '../src';

const TODAY = '2026-10-26';
const NOW = myt(TODAY, '09:00');
const fresh = () => {
  let t = Date.parse(NOW);
  return new PrimaService(new MemoryStore(generateDataset({ today: TODAY, now: NOW })), () => new Date((t += 1000)).toISOString());
};

function stand(connected: Record<string, string[]>, fail: string[] = [], lost: string[] = []) {
  const sent: { channel: string; companyId: string; text: string }[] = [];
  const p: JobAdPublisher = {
    mode: 'live',
    connected: (c, co) => (connected[co] ?? []).includes(c),
    publish: async (channel, companyId, text) => {
      sent.push({ channel, companyId, text });
      if (fail.includes(channel)) throw Object.assign(new Error(`${channel} did not take the post (400).`), { refused: true });
      if (lost.includes(channel)) throw new Error(`${channel} gave no answer in time.`);
      return {
        link: channel === 'facebook' ? 'https://www.facebook.com/1/posts/2' : 'https://www.linkedin.com/feed/update/urn:li:share:3/',
      };
    },
  };
  return { p, sent };
}

async function toApproval(svc: PrimaService) {
  const cm = await svc.user('u-cm-arsh');
  const v = await svc.raiseVacancy(cm, {
    companyId: 'co-arsh',
    title: 'Admin executive',
    department: 'Admin',
    headcount: 1,
    reason: 'New contract starting',
    payFrom: 1800,
    payTo: 2100,
    category: 'staff',
    state: null,
  });
  await svc.vacancyStep(await svc.user('u-fauzan'), v.id, 'ceo_approve', 'Approved');
  await svc.vacancyStep(cm, v.id, 'sign', 'Signed');
  await svc.advertStep(cm, v.id, 'draft', {
    channels: ['facebook', 'linkedin', 'jobstreet'],
    applyHow: 'Apply at the company careers form',
    closingDate: '2026-11-20',
  });
  await svc.advertStep(cm, v.id, 'submit', { version: 1 });
  return v.id;
}

describe('job posts sent by themselves', () => {
  it('off by default: approval posts nothing and the channels say so', async () => {
    const svc = fresh();
    const id = await toApproval(svc);
    const v = await svc.advertStep(await svc.user('u-cos'), id, 'approve', { version: 1, note: 'Wording fine' });
    expect(v.advert!.outbox!.every((o) => o.status === 'waiting_connection')).toBe(true);
    expect(advertChannelState('facebook').publishing).toBe('off');
    expect(advertChannelState('jobstreet').why).toMatch(/No posting service/);
    const row = (await svc.vacancies(await svc.user('u-cm-arsh'))).rows.find((r) => r.id === id)!;
    expect(row.canAdvertSend).toBe(false);
    await expect(svc.advertStep(await svc.user('u-cm-arsh'), id, 'send', { version: 1 })).rejects.toThrow(/Nothing to send/);
  });

  it('on approval the exact wording goes to each connected page; JobStreet waits for Post on', async () => {
    const svc = fresh();
    const { p, sent } = stand({ 'co-arsh': ['facebook', 'linkedin'] });
    svc.jobAdPublisher = p;
    const id = await toApproval(svc);
    const v = await svc.advertStep(await svc.user('u-cos'), id, 'approve', { version: 1, note: 'Wording fine' });
    expect(sent.map((s) => s.channel).sort()).toEqual(['facebook', 'linkedin']);
    expect(sent[0].text).toBe(v.advert!.text);
    const by = Object.fromEntries(v.advert!.outbox!.map((o) => [o.channel, o]));
    expect(by.facebook).toMatchObject({ status: 'posted', link: 'https://www.facebook.com/1/posts/2' });
    expect(by.linkedin.status).toBe('posted');
    expect(by.jobstreet.status).toBe('waiting_connection');
    expect(v.advert!.history.at(-1)!.action).toBe('auto_post');
    // Nothing is posted twice.
    const row = (await svc.vacancies(await svc.user('u-cm-arsh'))).rows.find((r) => r.id === id)!;
    expect(row.canAdvertSend).toBe(false);
    expect(sent).toHaveLength(2);
    // Another company's head sees nothing to send here.
    expect((await svc.vacancies(await svc.user('u-cm-sasa'))).rows.find((r) => r.id === id)).toBeUndefined();
  });

  it('a failed page keeps its reason and can be sent again; only that page is tried', async () => {
    const svc = fresh();
    const s1 = stand({ 'co-arsh': ['facebook', 'linkedin'] }, ['linkedin']);
    svc.jobAdPublisher = s1.p;
    const id = await toApproval(svc);
    const v = await svc.advertStep(await svc.user('u-cos'), id, 'approve', { version: 1, note: 'Wording fine' });
    expect(v.advert!.outbox!.find((o) => o.channel === 'linkedin')).toMatchObject({
      status: 'failed',
      error: 'linkedin did not take the post (400).',
    });
    const s2 = stand({ 'co-arsh': ['facebook', 'linkedin'] });
    svc.jobAdPublisher = s2.p;
    const cm = await svc.user('u-cm-arsh');
    expect((await svc.vacancies(cm)).rows.find((r) => r.id === id)!.canAdvertSend).toBe(true);
    const again = await svc.advertStep(cm, id, 'send', { version: 1 });
    expect(s2.sent.map((s) => s.channel)).toEqual(['linkedin']);
    expect(again.advert!.outbox!.every((o) => o.channel === 'jobstreet' || o.status === 'posted')).toBe(true);
  });

  it('a page with no clear answer is not sent again until a person checks the page', async () => {
    const svc = fresh();
    const s1 = stand({ 'co-arsh': ['facebook'] }, [], ['facebook']);
    svc.jobAdPublisher = s1.p;
    const id = await toApproval(svc);
    const v = await svc.advertStep(await svc.user('u-cos'), id, 'approve', { version: 1, note: 'Wording fine' });
    expect(v.advert!.outbox!.find((o) => o.channel === 'facebook')).toMatchObject({ status: 'unknown' });
    const s2 = stand({ 'co-arsh': ['facebook'] });
    svc.jobAdPublisher = s2.p;
    const cm = await svc.user('u-cm-arsh');
    await svc.advertStep(cm, id, 'send', { version: 1 }).catch(() => null);
    expect(s2.sent).toEqual([]);
    const again = await svc.advertStep(cm, id, 'send', { version: 1, checked: true });
    expect(s2.sent.map((s) => s.channel)).toEqual(['facebook']);
    expect(again.advert!.outbox!.find((o) => o.channel === 'facebook')).toMatchObject({ status: 'posted' });
  });

  it('recording the link found on a page with no clear answer settles it: it is never sent again', async () => {
    const svc = fresh();
    const s1 = stand({ 'co-arsh': ['facebook'] }, [], ['facebook']);
    svc.jobAdPublisher = s1.p;
    const id = await toApproval(svc);
    await svc.advertStep(await svc.user('u-cos'), id, 'approve', { version: 1, note: 'Wording fine' });
    const cm = await svc.user('u-cm-arsh');
    await expect(svc.advertStep(cm, id, 'send', { version: 1 })).rejects.toThrow(/Check facebook first/);
    const rec = await svc.advertStep(cm, id, 'record_posted', {
      version: 1,
      channel: 'facebook',
      link: 'https://www.facebook.com/arsh/posts/123',
    });
    expect(rec.advert!.outbox!.find((o) => o.channel === 'facebook')).toMatchObject({ status: 'posted' });
    const s2 = stand({ 'co-arsh': ['facebook'] });
    svc.jobAdPublisher = s2.p;
    await svc.advertStep(cm, id, 'send', { version: 1, checked: true }).catch(() => null);
    expect(s2.sent).toEqual([]);
  });

  it('an edit after approval clears the queue: the old wording is never sent', async () => {
    const svc = fresh();
    const { p, sent } = stand({ 'co-arsh': ['facebook'] }, ['facebook']);
    svc.jobAdPublisher = p;
    const id = await toApproval(svc);
    await svc.advertStep(await svc.user('u-cos'), id, 'approve', { version: 1, note: 'Wording fine' });
    const cm = await svc.user('u-cm-arsh');
    await svc.advertStep(cm, id, 'draft', {
      text: 'We are hiring an admin executive. Apply at the company careers form.',
      channels: ['facebook'],
      applyHow: 'Apply at the company careers form',
      closingDate: '2026-11-20',
      version: 1,
    });
    expect((await svc.vacancies(cm)).rows.find((r) => r.id === id)!.canAdvertSend).toBe(false);
    await expect(svc.advertStep(cm, id, 'send', { version: 2 })).rejects.toThrow(/Nothing to send/);
    expect(sent).toHaveLength(1);
  });
});
