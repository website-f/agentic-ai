// Company job pages (Fauzan, 2 Dec 2026: "Job post. Let company head link its facebook, linkedin and jobstreet").
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { AccessDenied, MemoryStore, PrimaService, cleanJobPage, generateDataset, myt, postNowUrl, type PrimaService as Svc } from '../src';

const TODAY = '2026-10-26';
const NOW = myt(TODAY, '09:00');
const fresh = () => {
  let t = Date.parse(NOW);
  return new PrimaService(new MemoryStore(generateDataset({ today: TODAY, now: NOW })), () => new Date((t += 1000)).toISOString());
};

async function approvedPost(svc: Svc) {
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
  await svc.advertStep(await svc.user('u-cos'), v.id, 'approve', { version: 1, note: 'Wording fine' });
  return v.id;
}

describe('company job pages', () => {
  it("keeps only https links on each channel's own site", () => {
    expect(cleanJobPage('facebook', 'https://www.facebook.com/ExampleSecurity#top')).toBe('https://www.facebook.com/ExampleSecurity');
    expect(cleanJobPage('facebook', 'http://www.facebook.com/x')).toBeNull();
    expect(cleanJobPage('linkedin', 'https://evil.example/linkedin.com')).toBeNull();
    expect(cleanJobPage('jobstreet', 'https://my.employer.seek.com/')).toBe('https://my.employer.seek.com/');
    expect(cleanJobPage('jobstreet', 'https://user:pw@www.jobstreet.com.my/')).toBeNull();
    expect(cleanJobPage('linkedin', '  ')).toBe('');
    expect(postNowUrl('linkedin', 'https://www.linkedin.com/company/x', 'Hiring now')).toContain('shareActive=true&text=Hiring%20now');
    expect(postNowUrl('facebook', 'https://www.facebook.com/x', 'Hiring')).toBe('https://www.facebook.com/x');
  });

  it('the company head links the pages; an approved post then offers Post on each linked channel', async () => {
    const svc = fresh();
    const id = await approvedPost(svc);
    const cm = await svc.user('u-cm-arsh');
    // Not the head of another company, not HR, not IT.
    await expect(
      svc.setCompanyJobPages(await svc.user('u-cm-sasa'), 'co-arsh', { facebook: 'https://www.facebook.com/x', reason: 'New page' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await expect(
      svc.setCompanyJobPages(await svc.user('u-pwvsb-hr'), 'co-arsh', { facebook: 'https://www.facebook.com/x', reason: 'New page' }),
    ).rejects.toBeInstanceOf(AccessDenied);
    await expect(svc.setCompanyJobPages(cm, 'co-arsh', { facebook: 'https://www.facebook.com/x', reason: '' })).rejects.toThrow(/why/);
    await expect(svc.setCompanyJobPages(cm, 'co-arsh', { linkedin: 'https://example.com/x', reason: 'New page' })).rejects.toThrow(
      /LinkedIn page/,
    );
    let before = (await svc.vacancies(cm)).rows.find((r) => r.id === id)!;
    expect(before.postNow).toEqual([]);
    await svc.setCompanyJobPages(cm, 'co-arsh', {
      facebook: 'https://www.facebook.com/ArshCareers',
      linkedin: 'https://www.linkedin.com/company/arsh',
      reason: 'Company pages opened',
    });
    const board = await svc.vacancies(cm);
    expect(board.jobPages.find((p) => p.companyId === 'co-arsh')).toMatchObject({
      facebook: 'https://www.facebook.com/ArshCareers',
      jobstreet: null,
    });
    before = board.rows.find((r) => r.id === id)!;
    expect(before.postNow.map((p) => p.channel)).toEqual(['facebook', 'linkedin']);
    expect(before.canAdvertRecord).toBe(true);
    // The company head records the post made from the company's page.
    const rec = await svc.advertStep(cm, id, 'record_posted', {
      channel: 'facebook',
      link: 'https://www.facebook.com/ArshCareers/posts/1',
      version: 1,
    });
    expect(rec.advert!.manualPosts).toHaveLength(1);
    // A change keeps the earlier links in the history.
    const again = await svc.setCompanyJobPages(cm, 'co-arsh', {
      facebook: '',
      linkedin: 'https://www.linkedin.com/company/arsh',
      jobstreet: 'https://www.jobstreet.com.my/companies/arsh',
      reason: 'Moved to JobStreet',
    });
    expect(again.facebook).toBeNull();
    expect(again.history[0].facebook).toBe('https://www.facebook.com/ArshCareers');
  });
});
