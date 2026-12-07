import { describe, expect, it } from 'vitest';
import { RULES, deploymentProposal, recommendPosts } from '../src';

// Deployment proposal (Fauzan, 30 Nov 2026, after Shahirah's OPS 6 test; rule DEPLOY-PROPOSAL). Synthetic terms only.
const base = {
  title: 'Synthetic school',
  clientName: 'Synthetic client',
  posts: [
    { name: 'Main gate', guardsPerShift: 2 },
    { name: 'Back gate', guardsPerShift: 1 },
  ],
  shifts: [
    { name: 'Day', start: '08:00', end: '20:00' },
    { name: 'Night', start: '20:00', end: '08:00' },
  ],
  daysPerWeek: 7,
  ratePerGuardHour: 10,
  costPerGuardMonth: 2500,
  minCheckpoints: 4,
  siteCheckpoints: 3,
  officerVisitDays: 7,
  dailyReportBy: '09:00',
  coverHoursPerDay: 24,
};

describe('Deployment proposal (rule DEPLOY-PROPOSAL)', () => {
  it('works out guards on duty, relief, price and margin, and ticks each term', () => {
    expect(RULES.deployProposal.label).toBe('Policy');
    const p = deploymentProposal(base);
    expect(p.rows).toHaveLength(4);
    expect(p.onDutyPerDay).toBe(6);
    expect(p.guardHoursPerDay).toBe(72);
    expect(p.guardHoursPerMonth).toBe(2196);
    // 6 guards a day x 7 days / 6 working days x 1.1 = 7.7, so 8 guards: 2 relief.
    expect([p.headcount, p.relief]).toEqual([8, 2]);
    expect(p.monthlyPrice).toBe(21960);
    expect(p.monthlyCost).toBe(20000);
    expect(p.margin).toBe(1960);
    expect(p.coveredHoursPerDay).toBe(24);
    expect(p.officerVisitsPerMonth).toBe(5);
    const tick = (s: string) => p.ticks.find((t) => t.term.includes(s))!;
    expect(tick('Cover 24 hours').ok).toBe(true);
    expect(tick('guard tour points').ok).toBe(false);
    expect(tick('Patrol with one guard').ok).toBeNull();
    expect(tick('No shift longer').ok).toBe(true);
    // 12-hour shifts, 6 days: 72 - 45 = 27 hours a week, about 117 a month: over 104 without the exemption.
    expect(p.otHoursPerGuardMonth).toBe(117);
    expect(tick('Overtime').ok).toBe(false);
  });

  it('three 8-hour shifts stay within the overtime limit, and a gap in cover shows', () => {
    const p = deploymentProposal({
      ...base,
      shifts: [
        { start: '07:00', end: '15:00' },
        { start: '15:00', end: '23:00' },
        { start: '23:00', end: '07:00' },
      ],
    });
    expect(p.ticks.find((t) => t.term.startsWith('Overtime'))!.ok).toBe(true);
    const gap = deploymentProposal({ ...base, shifts: [{ start: '08:00', end: '18:00' }] });
    expect(gap.ticks.find((t) => t.term.startsWith('Cover'))!).toMatchObject({ ok: false, detail: expect.stringContaining('10 hours') });
  });

  it('refuses what cannot be planned, in plain words', () => {
    expect(() => deploymentProposal({ ...base, posts: [] })).toThrow(/1 to 30 posts/);
    expect(() => deploymentProposal({ ...base, shifts: [{ start: '8am', end: '20:00' }] })).toThrow(/HH:MM/);
    expect(() => deploymentProposal({ ...base, posts: [{ name: 'A', guardsPerShift: 0 }] })).toThrow(/guards on each shift/);
    expect(
      deploymentProposal({ ...base, shifts: [{ start: '06:00', end: '20:00' }] }).ticks.find((t) => t.term.startsWith('No shift'))!.ok,
    ).toBe(false);
  });

  it("works out guards from the post's own parameters and shows the client how (rule DEPLOY-SIZING)", () => {
    expect(RULES.deploySizing.label).toBe('Policy');
    const p = deploymentProposal({
      ...base,
      posts: [
        // 90 vehicles an hour at 60 a guard: 2; 50 visitors at 40 a guard: 2. The client asked for 2.
        { name: 'Main gate', guardsPerShift: 2, vehiclesPerHour: 90, visitorsPerHour: 50 },
        // 1,500 m at 50 m a minute plus 10 points at 1 minute = 40 minutes a round, due every 30: 2 patrolling guards.
        { name: 'Perimeter patrol', guardsPerShift: null, patrolMetres: 1500, patrolPoints: 10, patrolEveryMin: 30 },
        // 40 cameras at 32 a guard: 2.
        { name: 'Control room', guardsPerShift: 2, cameras: 40 },
        { name: 'Cash office', guardsPerShift: 1, twoPerson: true },
        { name: 'Back gate', guardsPerShift: 1 },
      ],
    });
    const z = (n: string) => p.sizing.find((x) => x.post === n)!;
    expect(z('Main gate')).toMatchObject({ needed: 4, planned: 2 });
    expect(z('Main gate').reasons).toHaveLength(2);
    expect(z('Perimeter patrol')).toMatchObject({ needed: 2, planned: 2 });
    expect(z('Perimeter patrol').reasons[0]).toContain('40 minutes a round');
    expect(z('Control room')).toMatchObject({ needed: 2, planned: 2 });
    expect(z('Cash office')).toMatchObject({ needed: 2, planned: 1 });
    expect(z('Back gate')).toMatchObject({ needed: null, planned: 1, reasons: [] });
    const tick = (s: string) => p.ticks.find((t) => t.term.startsWith(s))!;
    expect(tick('Main gate:')).toMatchObject({ ok: false, detail: expect.stringContaining('need 4') });
    expect(tick('Perimeter patrol:').ok).toBe(true);
    expect(tick('Cash office:').ok).toBe(false);
    // Planned guards (2+2+2+1+1 = 8 a shift) drive the headcount, not the needed ones.
    expect(p.onDutyPerDay).toBe(16);
  });

  it('flags a lone guard at night, and needs a round time for a patrol', () => {
    const lone = deploymentProposal({ ...base, posts: [{ name: 'Gate', guardsPerShift: 1 }] });
    expect(lone.ticks.find((t) => t.term.includes('at night'))).toMatchObject({ ok: false, detail: expect.stringContaining('Night') });
    const dayOnly = deploymentProposal({
      ...base,
      posts: [{ name: 'Gate', guardsPerShift: 1 }],
      shifts: [{ name: 'Day', start: '08:00', end: '18:00' }],
    });
    expect(dayOnly.ticks.find((t) => t.term.includes('at night'))).toBeUndefined();
    expect(() => deploymentProposal({ ...base, posts: [{ name: 'Gate', guardsPerShift: 1, patrolMetres: 800 }] })).toThrow(
      /how often a patrol round/,
    );
    expect(() => deploymentProposal({ ...base, posts: [{ name: 'Gate', guardsPerShift: null }] })).toThrow(/parameters for Prima/);
  });

  it('runs a post only on the shifts it is given', () => {
    const p = deploymentProposal({
      ...base,
      posts: [
        { name: 'Main gate', guardsPerShift: 2 },
        { name: 'Lobby', guardsPerShift: 1, shifts: ['Day'] },
      ],
    });
    expect(p.rows.map((r) => `${r.post}/${r.shift}`)).toEqual(['Main gate/Day', 'Main gate/Night', 'Lobby/Day']);
    expect(p.onDutyPerDay).toBe(5);
    expect(p.ticks.find((t) => t.term.startsWith('Lobby:'))!.term).toBe('Lobby: 1 guard on Day');
    expect(() => deploymentProposal({ ...base, posts: [{ name: 'Lobby', guardsPerShift: 1, shifts: ['Morning'] }] })).toThrow(
      /no shift named Morning/,
    );
    expect(() =>
      deploymentProposal({
        ...base,
        shifts: [
          { name: 'A', start: '08:00', end: '20:00' },
          { name: 'a', start: '20:00', end: '08:00' },
        ],
      }),
    ).toThrow(/its own name/);
  });
});

// Premise survey (Fauzan, 1 Dec 2026: "parameters included in deployment guards, so client has realistic in deploy amount of guards").
const survey = {
  premiseType: 'factory',
  risk: 'medium',
  vehicleGates24h: 1,
  vehicleGatesDay: 1,
  vehiclesPerHour: 90,
  pedestrianGates: 1,
  visitorsPerHour: 50,
  lobbies: 1,
  cameras: 40,
  patrolMetres: 1500,
  tourPoints: 10,
  roundEveryMin: 60,
};
const shifts = [
  { name: 'Day', start: '08:00', end: '20:00' },
  { name: 'Night', start: '20:00', end: '08:00' },
];

describe('Premise survey picks the posts and sizes them (rules DEPLOY-PROPOSAL, DEPLOY-SIZING)', () => {
  it('lists each post the premise needs with its reason and guards', () => {
    const p = deploymentProposal({ ...base, shifts, posts: [{ name: 'Main gate', guardsPerShift: 2 }], survey });
    const s = p.survey!;
    expect(s.posts.map((x) => `${x.post.name}:${x.needed}:${x.when}`)).toEqual([
      'Main vehicle gate:1:all',
      'Day vehicle gate 1:1:day',
      'Pedestrian gate 1:2:day',
      'Lobby:1:day',
      'Control room:2:all',
      'Roving patrol:1:all',
      'Shift supervisor:1:all',
    ]);
    expect(s.posts[0].why).toContain('about 45 in the busiest hour');
    expect(s.perShift).toEqual([
      { shift: 'Day', needed: 9, planned: 2 },
      { shift: 'Night', needed: 5, planned: 2 },
    ]);
    const tick = p.ticks.find((t) => t.term === 'Guards meet the premise survey')!;
    expect(tick).toMatchObject({ ok: false, kind: 'client' });
    expect(tick.detail).toContain('Day (2 planned, 9 needed)');
  });

  it('taking the recommended posts meets the survey', () => {
    const rec = recommendPosts(deploymentProposal({ ...base, shifts, survey }).input.survey!, shifts);
    const p = deploymentProposal({ ...base, shifts, posts: rec.map((x) => x.post), survey });
    expect(p.survey!.short).toBe(false);
    expect(p.onDutyPerDay).toBe(14);
    expect(p.ticks.find((t) => t.term === 'Guards meet the premise survey')!.ok).toBe(true);
    expect(p.ticks.find((t) => t.term.startsWith('Lobby:'))!.term).toBe('Lobby: 1 guard on Day');
  });

  it('a high-risk premise puts two guards together at the main gate and on patrol', () => {
    const rec = recommendPosts(deploymentProposal({ ...base, shifts, survey: { ...survey, risk: 'high' } }).input.survey!, shifts);
    const by = Object.fromEntries(rec.map((x) => [x.post.name, x.needed]));
    expect([by['Main vehicle gate'], by['Roving patrol'], by['Shift supervisor']]).toEqual([2, 2, 1]);
  });

  it('refuses a survey with nothing in it or a patrol with no round time', () => {
    expect(() => deploymentProposal({ ...base, survey: { premiseType: 'office' } })).toThrow(/at least one gate/);
    expect(() => deploymentProposal({ ...base, survey: { ...survey, roundEveryMin: null } })).toThrow(/how often a patrol round/);
  });
});
