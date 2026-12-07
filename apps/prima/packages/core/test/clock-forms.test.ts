import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  activeStints,
  clockFormKind,
  clockNameKey,
  generateDataset,
  myt,
  parseFormLine,
  readClockForm,
  readClockLines,
  redactClockLine,
  type ClockPdfItem,
} from '../src';

// The real GEP and TrackerHero report forms (Fauzan, 2 Dec 2026, samples for KPM school contracts), rebuilt here as
// pdf.js words with their place on the page. Synthetic names and numbers only; no real report is kept in the repository.
const TODAY = '2026-12-04';
const NOW = myt(TODAY, '10:00');
const w = (s: string, x: number, y: number, p = 1): ClockPdfItem => ({ s, x, y, p });

/** PKK 3: two guards side by side, each with Masuk/Keluar for shift 1 and shift 2, one row per day. */
function pkk3(opts: { tracker?: boolean } = {}): ClockPdfItem[] {
  const items = [
    w('BORANG PKK 3', 300, 800),
    w('SEKOLAH/INSTITUSI PENDIDIKAN: SK TAMAN CONTOH', 40, 780),
    w(opts.tracker ? 'PENGAWAL TETAP' : 'Nama PK', 40, 742),
    w('Ahmad Bin Contoh', 100, 742),
    w('Siti Binti Ujian', 400, 742),
    w('TETAP', 100, 732),
    w('GANTIAN', 400, 732),
    w('Tarikh', 40, 720),
  ];
  // Guard 1: shift 1 at x 100/140, shift 2 at 180/220; guard 2 at 400/440, 480/520.
  for (const x of [100, 180, 400, 480]) items.push(w('Masuk', x, 720), w('Keluar', x + 40, 720));
  items.push(
    w(opts.tracker ? '1/11/26' : '01', 40, 700),
    w('07:02', 101, 700),
    w('19:05', 141, 700),
    w('19:00', 401, 700),
    w('07:01', 441, 700),
  );
  items.push(w(opts.tracker ? '2/11/26' : '02', 40, 685), w('06:55', 99, 685), w('19:00', 403, 685));
  return items;
}

describe('the GEP and TrackerHero report forms', () => {
  it("PKK 3 (GEP): each guard's times by name, a night shift ending the next day", () => {
    const r = readClockForm(pkk3(), '2026-11', 'GEP PKK3.pdf')!;
    expect(r.kind).toBe('pkk3');
    expect(r.source).toBe('gep');
    expect(r.lines).toEqual([
      '@Ahmad Bin Contoh | 2026-11-01 07:02 | 2026-11-01 19:05',
      '@Siti Binti Ujian | 2026-11-01 19:00 | 2026-11-02 07:01',
      '@Ahmad Bin Contoh | 2026-11-02 06:55 | -',
      '@Siti Binti Ujian | 2026-11-02 19:00 | -',
    ]);
  });

  it('PKK 3 (TrackerHero): dates printed as 1/11/26 and the status row is not a name', () => {
    const r = readClockForm(pkk3({ tracker: true }), '2026-11', 'tracker hero pkk3.pdf')!;
    expect(r.source).toBe('trackerhero');
    expect(r.lines).toHaveLength(4);
    expect(r.lines.every((l) => /^@(Ahmad Bin Contoh|Siti Binti Ujian) \|/.test(l))).toBe(true);
  });

  it("PKK 2 (GEP ticks): a tick under a shift is the guard on that shift with the form's times, marked planned", () => {
    const items = [
      w('BORANG PKK 2', 300, 800),
      w('Waktu Bertugas Setiap Syif', 40, 780),
      w('07:00 - 19:00', 200, 780),
      w('19:00 - 07:00', 300, 780),
      w('Nama PK', 40, 700),
      w('01', 219, 712),
      w('02', 282, 712),
    ];
    // As GEP prints it: Syif columns about 31 apart, the day number over each pair.
    for (const [x, n] of [
      [200, '1'],
      [231, '2'],
      [263, '1'],
      [294, '2'],
    ] as const)
      items.push(w('Syif', x, 700), w(n, x + 11, 700));
    items.push(w('Ahmad Bin Contoh', 40, 680), w('/', 206, 680), w('/', 269, 680));
    items.push(w('Siti Binti Ujian', 40, 665), w('/', 237, 665));
    const r = readClockForm(items, '2026-11', 'GEP PKK2.pdf')!;
    expect(r.kind).toBe('pkk2-ticks');
    expect(r.lines.sort()).toEqual([
      '@Ahmad Bin Contoh | 2026-11-01 07:00 | 2026-11-01 19:00 | planned',
      '@Ahmad Bin Contoh | 2026-11-02 07:00 | 2026-11-02 19:00 | planned',
      '@Siti Binti Ujian | 2026-11-01 19:00 | 2026-11-02 07:00 | planned',
    ]);
  });

  it('PKK 4: checkpoint scans, the date on the first row (GEP) or in the middle of the day (TrackerHero)', () => {
    const gep = [
      w('BORANG PKK 4', 300, 800),
      w('CHECKPOINT', 100, 760),
      w('01-11-2026', 20, 700),
      w('CP 1', 100, 700),
      w('08:01:10', 200, 700),
      w('CP 2', 100, 685),
      w('08:10:00', 200, 685),
      w('08:40:00', 200, 678),
    ];
    gep.push(w('02-11-2026', 20, 660), w('CP 1', 100, 660), w('09:00:00', 260, 660));
    const a = readClockForm(gep, '2026-11', 'GEP PKK4.pdf')!;
    expect(a.kind).toBe('pkk4');
    expect(a.lines).toEqual([
      '#CP 1 | 2026-11-01 08:01',
      '#CP 2 | 2026-11-01 08:10',
      '#CP 2 | 2026-11-01 08:40',
      '#CP 1 | 2026-11-02 09:00',
    ]);
    const th = [
      w('PKK 4', 300, 800),
      w('GUARDTOUR', 100, 760),
      w('CP 1', 100, 700),
      w('07:00:00', 200, 700),
      w('2026-11-05', 20, 690),
      w('CP 2', 100, 680),
      w('07:30:00', 200, 680),
    ];
    expect(readClockForm(th, '2026-11', 'x.pdf')!.lines).toEqual(['#CP 1 | 2026-11-05 07:00', '#CP 2 | 2026-11-05 07:30']);
  });

  it('TrackerHero summary attendance: numbered rows, the name wrapped over two lines', () => {
    const items = [
      w('SUMMARY ATTENDANCE', 200, 800),
      w('#', 20, 760),
      w('STAFF NAME', 60, 760),
      w('CHECKIN AT', 250, 760),
      w('CHECKOUT AT', 350, 760),
    ];
    items.push(
      w('1', 20, 740),
      w('AHMAD BIN', 60, 744),
      w('CONTOH', 60, 736),
      w('2026-11-01 07:02:11', 250, 740),
      w('2026-11-01 19:04:00', 350, 740),
    );
    items.push(w('2', 20, 720), w('SITI BINTI UJIAN', 60, 720), w('2026-11-01 19:00:00', 250, 720));
    const r = readClockForm(items, '2026-11', 'summary.pdf')!;
    expect(r.kind).toBe('th-attendance');
    expect(r.lines).toEqual(['@AHMAD BIN CONTOH | 2026-11-01 07:02 | 2026-11-01 19:04', '@SITI BINTI UJIAN | 2026-11-01 19:00 | -']);
  });

  it('PKK 5 (the IC list), PKK 1, PKK A and the monthly summary are recognised and nothing is sent', () => {
    const pkk5 = readClockForm(
      [w('BORANG PKK 5', 300, 800), w('Ahmad Bin Contoh', 40, 700), w('900101-01-1234', 200, 700), w('rujuk PKK 3', 40, 600)],
      '2026-11',
    )!;
    expect(pkk5.kind).toBe('not-clocking');
    expect(pkk5.lines).toEqual([]);
    expect(pkk5.note).toMatch(/PKK 5/);
    expect(clockFormKind([w('PKK 1', 300, 800), w('PKK 3', 300, 500)])).toBe('not-clocking');
    expect(clockFormKind([w('PKK A', 300, 800)])).toBe('not-clocking');
    expect(clockFormKind([w('MONTHLY SUMMARY CLOCKING', 300, 800)])).toBe('not-clocking');
    // Any other PDF is read line by line as before.
    expect(readClockForm([w('Staff No Date In Out', 10, 10)], '2026-11')).toBeNull();
  });

  it('a form line is read back by itself, and the sending step leaves it as it is', () => {
    expect(parseFormLine('@Ahmad Bin Contoh | 2026-11-01 07:02 | -')).toEqual({
      name: 'Ahmad Bin Contoh',
      in: '2026-11-01 07:02',
      out: null,
      planned: false,
    });
    expect(parseFormLine('@A B | 2026-11-01 07:00 | 2026-11-01 19:00 | planned')).toMatchObject({ planned: true });
    expect(parseFormLine('#CP 3 | 2026-11-01 08:00')).toEqual({ checkpoint: 'CP 3', at: '2026-11-01 08:00' });
    expect(parseFormLine('Ahmad 07:00')).toBeNull();
    expect(redactClockLine('@Ahmad Bin Contoh | 2026-11-01 07:02 | 2026-11-01 19:05')).toBe(
      '@Ahmad Bin Contoh | 2026-11-01 07:02 | 2026-11-01 19:05',
    );
  });

  it("names are matched through the numbers file; PKK 4 scans with no guard are the site's patrol; a real clocking wins over a tick", () => {
    const aliases = new Map([[clockNameKey('AHMAD BIN CONTOH'), 'G001']]);
    const r = readClockLines(
      [
        '@Ahmad Bin Contoh | 2026-11-01 07:02 | 2026-11-01 19:05',
        '@Nobody Known | 2026-11-01 07:00 | -',
        '#CP 1 | 2026-11-01 08:01',
        '@Ahmad Bin Contoh | 2026-12-01 07:00 | -',
      ],
      { month: '2026-11', staffNos: new Set(['G001']), checkpoints: new Map([['cp 1', 'Main gate']]), aliases },
    );
    expect(r.stints).toEqual([{ staffNo: 'G001', date: '2026-11-01', in: myt('2026-11-01', '07:02'), out: myt('2026-11-01', '19:05') }]);
    expect(r.scans).toEqual([{ staffNo: '', at: myt('2026-11-01', '08:01'), checkpoint: 'Main gate' }]);
    expect(r.unread.map((u) => u.line)).toEqual([2, 4]);
    const planned = {
      staffNo: 'G001',
      date: '2026-11-01',
      in: myt('2026-11-01', '07:00'),
      out: myt('2026-11-01', '19:00'),
      planned: true as const,
    };
    const real = { staffNo: 'G001', date: '2026-11-01', in: myt('2026-11-01', '07:02'), out: myt('2026-11-01', '19:05') };
    const batch = (id: string, at: string, stints: unknown[]) => ({ id, at, stints }) as never;
    // The tick sheet uploaded after PKK 3 still does not replace the real times.
    expect(
      activeStints([batch('a', '2026-12-01T01:00:00Z', [real]), batch('b', '2026-12-02T01:00:00Z', [planned])]).map((s) => s.in),
    ).toEqual([real.in]);
  });

  it('an upload of PKK 3 matches a guard by the unique full name and fills the duty', async () => {
    const store = new MemoryStore(generateDataset({ today: TODAY, now: NOW }));
    const svc = new PrimaService(store, () => NOW);
    const cm = await svc.user('u-cm-sasa');
    const site = (await svc.jaUploadOptions(cm)).rosterSites[0];
    const s = (await store.get('sites', site.id))!;
    const [a] = (await store.list('people', { companyId: [s.companyId] })).filter((p) => p.role !== 'office' && p.status === 'active');
    const post = (await store.list('posts', { companyId: [s.companyId] })).find((p) => p.siteId === s.id)!;
    await store.insert('shifts', {
      id: 'cform-1',
      companyId: s.companyId,
      siteId: s.id,
      postId: post.id,
      personId: a.id,
      date: '2026-11-03',
      start: myt('2026-11-03', '07:00'),
      end: myt('2026-11-03', '19:00'),
      status: 'published',
    });
    const lines = [`@${a.name.toUpperCase()} | 2026-11-03 07:01 | 2026-11-03 19:02`];
    const r = (await svc.clockFilesAct(cm, 'upload', {
      siteId: s.id,
      month: '2026-11',
      source: 'gep',
      fileName: 'GEP PKK3.pdf',
      lines,
    })) as { stints: number; numbers: { matched: number } };
    expect(r.numbers.matched).toBe(1);
    expect(r.stints).toBe(1);
    expect((await store.get('attendance', 'clockfile:cform-1'))?.flags).toContain('FROM_FILE');
  });
});

// Fauzan, 2 Dec 2026: "require the roster-only case to show zero clocked hours, then check that the actual PKK 3 times
// flow through to the draft pay once". Dummy records only.
describe('PKK 2 ticks are the roster, PKK 3 times are the clocking (through to the draft pay)', () => {
  it('a tick with no punch is zero hours; the PKK 3 times reach the draft pay once, even when uploaded twice', async () => {
    const { guardPayPrep } = await import('./guard-pay-preparer');
    const now = myt('2026-11-05', '10:00');
    const store = new MemoryStore(generateDataset({ today: '2026-11-05', now, daysBack: 40 }));
    const svc = new PrimaService(store, () => now);
    const cm = await svc.user('u-cm-arsh');
    const prep = await guardPayPrep(svc, ['co-arsh']);
    const before = await svc.prepareGuardPay(prep, 'co-arsh', '2026-10', []);
    const line0 = before.lines.find((l) => l.hours && !l.hours.notCompared && l.daysWorked > 5)!;
    const guard = (await store.get('people', line0.personId))!;
    // A day in October the guard has no shift and no attendance: a new duty at the guard's site.
    const theirs = (await store.list('shifts', { companyId: ['co-arsh'] })).filter(
      (s) => s.personId === guard.id && s.date.startsWith('2026-10'),
    );
    const site = theirs[0].siteId;
    const day = Array.from({ length: 31 }, (_, k) => `2026-10-${String(k + 1).padStart(2, '0')}`).find(
      (d) => !theirs.some((s) => s.date === d),
    )!;
    await store.insert('shifts', {
      id: 'dummy-shift',
      companyId: 'co-arsh',
      siteId: site,
      postId: theirs[0].postId,
      personId: guard.id,
      date: day,
      start: myt(day, '07:00'),
      end: myt(day, '19:00'),
      status: 'published',
    });
    // The guard's name in GEP is in the guard's numbers file (a person confirmed it).
    await svc.clockFilesAct(cm, 'setNumber', { personId: guard.id, system: 'gep', value: 'Dummy Guard Satu' });
    const hoursOf = async () =>
      (await svc.prepareGuardPay(prep, 'co-arsh', '2026-10')).lines.find((l) => l.personId === guard.id)!.hours!.recorded;
    const recorded0 = await hoursOf();

    // 1. PKK 2: the guard ticked under the day shift, no punch anywhere.
    const tick = (await svc.clockFilesAct(cm, 'upload', {
      siteId: site,
      month: '2026-10',
      source: 'gep',
      fileName: 'GEP PKK2.pdf',
      lines: [`@Dummy Guard Satu | ${day} 07:00 | ${day} 19:00 | planned`],
    })) as { stints: number; ticks: number };
    expect(tick).toMatchObject({ stints: 0, ticks: 1 });
    expect(await store.get('attendance', 'clockfile:dummy-shift')).toBeFalsy();
    const m1 = (await svc.clockFilesAct(cm, 'month', { siteId: site, month: '2026-10' })) as {
      duties: { shiftId: string; state: string }[];
      hours: { personId: string; clockedH: number }[];
      totals: { tickedOnly: number };
    };
    expect(m1.duties.find((d) => d.shiftId === 'dummy-shift')?.state).toBe('no_record');
    expect(m1.totals.tickedOnly).toBe(1);
    expect(await hoursOf()).toBe(recorded0);

    // 2. PKK 3: the real times. They fill the duty's attendance and reach the draft pay.
    const real = [`@Dummy Guard Satu | ${day} 06:58 | ${day} 19:03`];
    const up = (await svc.clockFilesAct(cm, 'upload', {
      siteId: site,
      month: '2026-10',
      source: 'gep',
      fileName: 'GEP PKK3.pdf',
      lines: real,
    })) as { stints: number; ticks: number };
    expect(up).toMatchObject({ stints: 1, ticks: 0 });
    const att = (await store.get('attendance', 'clockfile:dummy-shift'))!;
    expect(att).toMatchObject({ clockIn: myt(day, '06:58'), clockOut: myt(day, '19:03') });
    expect(att.flags).toContain('FROM_FILE');
    // Pay counts a day once the supervisor locks it (W11), as for any clock-in.
    expect(await hoursOf()).toBe(recorded0);
    await svc.lockAttendance(await svc.user('u-po-arsh-1'), 'co-arsh', day);
    expect((await store.get('attendance', 'clockfile:dummy-shift'))?.locked).toBe(true);
    const recorded1 = await hoursOf();
    expect(recorded1).toBeGreaterThan(recorded0);
    expect(recorded1 - recorded0).toBeLessThanOrEqual(12);
    const m2 = (await svc.clockFilesAct(cm, 'month', { siteId: site, month: '2026-10' })) as { totals: { tickedOnly: number } };
    expect(m2.totals.tickedOnly).toBe(0);

    // 3. The same PKK 3 uploaded again, and the tick sheet again: still one attendance, the same hours.
    await svc.clockFilesAct(cm, 'upload', { siteId: site, month: '2026-10', source: 'gep', fileName: 'GEP PKK3 again.pdf', lines: real });
    await svc.clockFilesAct(cm, 'upload', {
      siteId: site,
      month: '2026-10',
      source: 'gep',
      fileName: 'GEP PKK2 again.pdf',
      lines: [`@Dummy Guard Satu | ${day} 07:00 | ${day} 19:00 | planned`],
    });
    expect(
      (await store.list('attendance', { companyId: ['co-arsh'] })).filter((a) => a.personId === guard.id && a.shiftId === 'dummy-shift'),
    ).toHaveLength(1);
    expect(await hoursOf()).toBe(recorded1);
  });
});
