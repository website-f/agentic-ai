import { describe, expect, it } from 'vitest';
import {
  MemoryStore,
  PrimaService,
  activeStints,
  clockDutyRows,
  clockLinesToSend,
  generateDataset,
  guessClockSource,
  myt,
  pairPunches,
  checkClockAiOutput,
  clockAiInput,
  clockUnknownIds,
  coreClockNo,
  matchClockNumbers,
  normClockName,
  readClockDate,
  readClockLines,
  readClockTime,
  redactClockLine,
  type ClockFileBatch,
} from '../src';
import type { Shift } from '../src/types';

// Clocking files (Fauzan, 2 Dec 2026): one upload for GEP, TrackerHero, thumbprint machines, punch card scans and
// clocking devices; Prima finds the guard, date and times itself. Synthetic data only.
const TODAY = '2026-12-04';
const NOW = myt(TODAY, '10:00');
const ctx = (staff: string[], cps: [string, string][] = []) => ({ month: '2026-11', staffNos: new Set(staff), checkpoints: new Map(cps) });

describe('reading dates and times', () => {
  it('reads Malaysian day-first dates, ISO dates and month words', () => {
    expect(readClockDate('03/11/2026')).toBe('2026-11-03');
    expect(readClockDate('2026-11-03')).toBe('2026-11-03');
    expect(readClockDate('3-Nov-26')).toBe('2026-11-03');
    expect(readClockDate('11/23/2026', '2026-11')).toBe('2026-11-23');
    expect(readClockDate('31/02/2026')).toBeNull();
    expect(readClockDate('G1234')).toBeNull();
  });
  it('reads 24-hour and AM/PM times', () => {
    expect(readClockTime('7:02')).toBe('07:02');
    expect(readClockTime('19.05')).toBe('19:05');
    expect(readClockTime('07:02:33')).toBe('07:02');
    expect(readClockTime('7:02', 'PM')).toBe('19:02');
    expect(readClockTime('12:10AM')).toBe('00:10');
    expect(readClockTime('25:00')).toBeNull();
  });
});

describe('reading any report layout', () => {
  it('a GEP or TrackerHero style table: staff number, date, in and out on one line, any column order', () => {
    const r = readClockLines(
      [
        'Name,Staff No,Date,Clock In,Clock Out',
        'Ali,G001,03/11/2026,06:58,19:04',
        'Abu,G002,03/11/2026,19:01,07:03',
        'Unknown,X999,03/11/2026,07:00,19:00',
        'Total hours 24:00',
      ],
      ctx(['G001', 'G002']),
    );
    expect(r.stints).toEqual([
      { staffNo: 'G001', date: '2026-11-03', in: myt('2026-11-03', '06:58'), out: myt('2026-11-03', '19:04') },
      { staffNo: 'G002', date: '2026-11-03', in: myt('2026-11-03', '19:01'), out: myt('2026-11-04', '07:03') },
    ]);
    expect(r.unread.map((u) => u.line)).toEqual([4]);
    expect(r.unread[0].reason).toMatch(/no staff number/);
  });

  it('a thumbprint log: one punch per line, paired in time order across midnight', () => {
    const r = readClockLines(
      ['G001 2026-11-03 19:00:10 IN', 'G001 2026-11-03 19:01:00 IN', 'G001 2026-11-04 07:02:00 OUT', 'G002 2026-11-04 07:00'],
      ctx(['G001', 'G002']),
    );
    expect(r.stints).toContainEqual({
      staffNo: 'G001',
      date: '2026-11-03',
      in: myt('2026-11-03', '19:00'),
      out: myt('2026-11-04', '07:02'),
    });
    expect(r.stints).toContainEqual({ staffNo: 'G002', date: '2026-11-04', in: myt('2026-11-04', '07:00'), out: null });
  });

  it('a punch card read from a scan: the number on top, then day numbers with times', () => {
    const r = readClockLines(
      ['KAD PERAKAM WAKTU', 'No. Pekerja G002', 'November 2026', '1 07:01 19:02', '2 06:59 19:00', '31 07:00 19:00'],
      ctx(['G002']),
    );
    expect(r.stints.map((s) => s.date)).toEqual(['2026-11-01', '2026-11-02']);
    expect(r.unread).toEqual([expect.objectContaining({ line: 6, reason: 'no date on the line' })]);
  });

  it('a clocking device report: a line naming a site checkpoint is a patrol scan', () => {
    const r = readClockLines(
      ['G001 03/11/2026 22:00 Main Gate', 'G001 03/11/2026 22:15 CP-02', 'G001 03/11/2026 23:00 Nowhere'],
      ctx(
        ['G001'],
        [
          ['main gate', 'Main Gate'],
          ['cp-02', 'Car park'],
        ],
      ),
    );
    expect(r.scans.map((s) => s.checkpoint)).toEqual(['Main Gate', 'Car park']);
    expect(r.stints).toHaveLength(1);
  });

  it('a date outside the month is not read', () => {
    const r = readClockLines(['G001 03/10/2026 07:00 19:00'], ctx(['G001']));
    expect(r.stints).toEqual([]);
    expect(r.unread[0].reason).toMatch(/not in 2026-11/);
  });

  it('IC and long numbers never leave the device; only lines with times or short numbered lines are sent', () => {
    expect(redactClockLine('G001 900101-14-5678 07:00')).toBe('G001 [IC] 07:00');
    expect(redactClockLine('G001 0123456789 07:00')).toBe('G001 [number] 07:00');
    expect(
      clockLinesToSend(
        'Company report\nNo. Pekerja G002\n1 07:01 19:02\n\nA long line of words with no time at all that is over eighty characters for sure ok 1',
      ),
    ).toEqual(['No. Pekerja G002', '1 07:01 19:02']);
  });

  it('guesses the system from the file', () => {
    expect(guessClockSource('TrackerHero_Nov.xlsx', '', false)).toBe('trackerhero');
    expect(guessClockSource('report.csv', 'GEP Attendance', false)).toBe('gep');
    expect(guessClockSource('attlog.dat', '', false)).toBe('thumbprint');
    expect(guessClockSource('IMG_001.jpg', '', true)).toBe('punchcard');
    expect(guessClockSource('patrol.csv', 'Checkpoint', false)).toBe('clocking');
  });

  it('a lone out punch stays on its own', () => {
    expect(pairPunches([{ staffNo: 'A', at: myt('2026-11-03', '07:00'), dir: 'out' }])).toEqual([
      { staffNo: 'A', date: '2026-11-03', in: null, out: myt('2026-11-03', '07:00') },
    ]);
  });

  it('pairs a 19-hour shift (Fauzan, 3 Dec 2026: "We have shift for 13 14 16 19")', () => {
    const in0 = myt('2026-11-03', '06:00');
    const out0 = myt('2026-11-04', '01:00');
    expect(
      pairPunches([
        { staffNo: 'A', at: in0, dir: 'in' },
        { staffNo: 'A', at: out0, dir: 'out' },
      ]),
    ).toEqual([{ staffNo: 'A', date: '2026-11-03', in: in0, out: out0 }]);
  });
});

describe('duties against clockings', () => {
  const shift = (id: string, date: string, a: string, b: string, personId = 'p1'): Shift =>
    ({
      id,
      companyId: 'c',
      siteId: 's',
      postId: 'x',
      personId,
      date,
      start: myt(date, a),
      end: b > a ? myt(date, b) : myt(`2026-11-${String(+date.slice(8) + 1).padStart(2, '0')}`, b),
      status: 'published',
    }) as Shift;
  const batch = (id: string, at: string, stints: ClockFileBatch['stints']): ClockFileBatch => ({
    id,
    companyId: 'c',
    siteId: 's',
    month: '2026-11',
    source: 'gep',
    fileName: 'f',
    by: 'x',
    byId: 'x',
    at,
    linesRead: 1,
    stints,
    scans: [],
    unread: 0,
  });

  it('marks clocked, late, left early, one punch only and no clocking; the newest file wins per guard and day', () => {
    const old = batch('b1', myt('2026-12-01', '09:00'), [
      { staffNo: 'G1', date: '2026-11-01', in: myt('2026-11-01', '09:00'), out: myt('2026-11-01', '19:00') },
    ]);
    const fixed = batch('b2', myt('2026-12-02', '09:00'), [
      { staffNo: 'G1', date: '2026-11-01', in: myt('2026-11-01', '06:55'), out: myt('2026-11-01', '19:01') },
      { staffNo: 'G1', date: '2026-11-02', in: myt('2026-11-02', '07:30'), out: myt('2026-11-02', '19:00') },
      { staffNo: 'G1', date: '2026-11-03', in: myt('2026-11-03', '07:00'), out: myt('2026-11-03', '15:00') },
      { staffNo: 'G1', date: '2026-11-04', in: myt('2026-11-04', '07:00'), out: null },
      { staffNo: 'G1', date: '2026-11-09', in: myt('2026-11-09', '07:00'), out: myt('2026-11-09', '19:00') },
    ]);
    const shifts = ['01', '02', '03', '04', '05'].map((d) => shift(`sh${d}`, `2026-11-${d}`, '07:00', '19:00'));
    const { rows, extra } = clockDutyRows(shifts, new Map([['p1', 'G1']]), activeStints([fixed, old]), NOW, 10);
    expect(rows.map((r) => r.state)).toEqual(['ok', 'late', 'left_early', 'no_out', 'no_record']);
    expect(extra.map((x) => x.date)).toEqual(['2026-11-09']);
  });
});

async function setup() {
  const ds = generateDataset({ today: TODAY, now: NOW });
  const store = new MemoryStore(ds);
  const svc = new PrimaService(store, () => NOW);
  return {
    svc,
    store,
    cm: await svc.user('u-cm-sasa'),
    om: await svc.user('u-om-klang'),
    it: await svc.user('u-it-mgr'),
    otherCm: await svc.user('u-cm-arsh'),
  };
}

describe('the upload and the month', () => {
  it('the company office uploads; another company and IT are refused; the month shows duties against clockings', async () => {
    const { svc, store, cm, otherCm, it: itMgr } = await setup();
    const site = (await svc.jaUploadOptions(cm)).rosterSites[0];
    const s = (await store.get('sites', site.id))!;
    const guards = (await store.list('people', { companyId: [s.companyId] })).filter((p) => p.role !== 'office' && p.status === 'active');
    const [a, b] = guards;
    const post = (await store.list('posts', { companyId: [s.companyId] })).find((p) => p.siteId === s.id)!;
    await store.insert('shifts', {
      id: 'cf-1',
      companyId: s.companyId,
      siteId: s.id,
      postId: post.id,
      personId: a.id,
      date: '2026-11-03',
      start: myt('2026-11-03', '07:00'),
      end: myt('2026-11-03', '19:00'),
      status: 'published',
    });
    await store.insert('shifts', {
      id: 'cf-2',
      companyId: s.companyId,
      siteId: s.id,
      postId: post.id,
      personId: b.id,
      date: '2026-11-03',
      start: myt('2026-11-03', '07:00'),
      end: myt('2026-11-03', '19:00'),
      status: 'published',
    });
    const lines = [`Name,Staff,Date,In,Out`, `x,${a.staffNo},03/11/2026,07:20,19:00`, `y,NOPE,03/11/2026,07:00,19:00`];
    const r = (await svc.clockFilesAct(cm, 'upload', { siteId: s.id, month: '2026-11', source: 'gep', fileName: 'gep.csv', lines })) as {
      stints: number;
      unreadCount: number;
    };
    expect(r.stints).toBe(1);
    expect(r.unreadCount).toBe(1);
    await expect(svc.clockFilesAct(otherCm, 'upload', { siteId: s.id, month: '2026-11', source: 'gep', lines })).rejects.toThrow();
    await expect(svc.clockFilesAct(itMgr, 'upload', { siteId: s.id, month: '2026-11', source: 'gep', lines })).rejects.toThrow();
    await expect(svc.clockFilesAct(cm, 'upload', { siteId: s.id, month: '2027-01', source: 'gep', lines })).rejects.toThrow(/future/);
    await expect(
      svc.clockFilesAct(cm, 'upload', { siteId: s.id, month: '2026-11', source: 'gep', lines: ['nothing here 07:00'] }),
    ).rejects.toThrow(/No clocking/);
    const m = (await svc.clockFilesAct(cm, 'month', { siteId: s.id, month: '2026-11' })) as {
      duties: { shiftId: string; state: string }[];
      files: unknown[];
    };
    expect(m.duties.find((d) => d.shiftId === 'cf-1')?.state).toBe('late');
    expect(m.duties.find((d) => d.shiftId === 'cf-2')?.state).toBe('no_record');
    expect(m.files).toHaveLength(1);
    await expect(svc.clockFilesAct(otherCm, 'month', { siteId: s.id, month: '2026-11' })).rejects.toThrow();
    // Guard clocking is operations data: the Director Office and Finance do not read it (data wall recheck, 3 Dec 2026).
    for (const id of ['u-pwvsb-doa', 'u-fin-t1-lead'])
      await expect(svc.clockFilesAct(await svc.user(id), 'month', { siteId: s.id, month: '2026-11' })).rejects.toThrow();
    // Filled into Prima's own attendance, so the day sheet, pay and site reports read it (Fauzan, 2 Dec 2026).
    const att = await store.get('attendance', 'clockfile:cf-1');
    expect(att?.flags).toEqual(['FROM_FILE', 'LATE']);
    expect(att?.clockIn).toBe(myt('2026-11-03', '07:20'));
    expect(await store.get('attendance', 'clockfile:cf-2')).toBeUndefined();
    // A duty clocked on Prima itself is never changed, and a locked day is left alone.
    await store.insert('attendance', {
      id: 'live-2',
      companyId: s.companyId,
      siteId: s.id,
      shiftId: 'cf-2',
      personId: b.id,
      deviceId: 'dev-1',
      clockIn: myt('2026-11-03', '07:00'),
      clockOut: myt('2026-11-03', '19:00'),
      lat: null,
      lng: null,
      distanceM: null,
      photo: true,
      flags: [],
      locked: false,
    });
    await store.update('attendance', 'clockfile:cf-1', { locked: true });
    await svc.clockFilesAct(cm, 'upload', {
      siteId: s.id,
      month: '2026-11',
      source: 'thumbprint',
      fileName: 'fp.csv',
      lines: [`${a.staffNo} 03/11/2026 06:50 19:00`, `${b.staffNo} 03/11/2026 09:00 19:00`],
    });
    expect((await store.get('attendance', 'clockfile:cf-1'))?.clockIn).toBe(myt('2026-11-03', '07:20'));
    expect(await store.get('attendance', 'clockfile:cf-2')).toBeUndefined();
    expect((await store.get('attendance', 'live-2'))?.clockIn).toBe(myt('2026-11-03', '07:00'));
    const kept = await store.list('clockFiles', {});
    expect(kept).toHaveLength(2);
    // The header is never kept; the line Prima could not place is kept (IC and long numbers out) to read again later.
    expect(JSON.stringify(kept)).not.toMatch(/Staff,Date/);
    expect(kept.some((k) => k.unreadLines?.some((l) => l.text.includes('NOPE')))).toBe(true);
    const audit = (await store.list('audit' as never, {})) as { action: string }[];
    expect(audit.some((x) => x.action === 'clock.upload')).toBe(true);
  });

  it("patrol scans from a clocking device report are filled as the site's patrol scans", async () => {
    const { svc, store, cm } = await setup();
    const site = (await svc.jaUploadOptions(cm)).rosterSites[0];
    const s = (await store.get('sites', site.id))!;
    const a = (await store.list('people', { companyId: [s.companyId] })).find((p) => p.role !== 'office' && p.status === 'active')!;
    await store.insert('checkpoints', { id: 'cp-x', companyId: s.companyId, siteId: s.id, name: 'Back Fence', tagCode: 'TAG-77' });
    const r = (await svc.clockFilesAct(cm, 'upload', {
      siteId: s.id,
      month: '2026-11',
      source: 'clocking',
      fileName: 'wand.csv',
      lines: [`${a.staffNo} 05/11/2026 22:00 TAG-77`],
    })) as { filled: { patrol: number } };
    expect(r.filled.patrol).toBe(1);
    const scans = (await store.list('scans', { companyId: [s.companyId] })).filter((x) => x.checkpointId === 'cp-x');
    expect(scans).toEqual([expect.objectContaining({ method: 'FILE', personId: a.id, at: myt('2026-11-05', '22:00') })]);
  });

  it("from the 3rd a site with duties last month and no file is on the uploader's Home list, and goes away after the upload", async () => {
    const { svc, store, cm } = await setup();
    const site = (await svc.jaUploadOptions(cm)).rosterSites[0];
    const s = (await store.get('sites', site.id))!;
    const post = (await store.list('posts', { companyId: [s.companyId] })).find((p) => p.siteId === s.id)!;
    const a = (await store.list('people', { companyId: [s.companyId] })).find((p) => p.role !== 'office' && p.status === 'active')!;
    await store.insert('shifts', {
      id: 'cf-h',
      companyId: s.companyId,
      siteId: s.id,
      postId: post.id,
      personId: a.id,
      date: '2026-11-10',
      start: myt('2026-11-10', '07:00'),
      end: myt('2026-11-10', '19:00'),
      status: 'published',
    });
    const before = await svc.clockFiles.homeItems(cm);
    expect(before[0]?.go).toEqual({ view: 'attendance', tab: 'clockfiles' });
    expect(before[0]?.detail).toContain(s.name);
    await svc.clockFilesAct(cm, 'upload', {
      siteId: s.id,
      month: '2026-11',
      source: 'punchcard',
      fileName: 'card.jpg',
      lines: [`No ${a.staffNo}`, '10 07:00 19:00'],
    });
    const after = await svc.clockFiles.homeItems(cm);
    expect(after.every((h) => !h.detail.includes(s.name))).toBe(true);
  });
});

describe("each guard's numbers in the other systems (Fauzan, 2 Dec 2026)", () => {
  it("finds the other system's numbers and names in lines Prima could not place", () => {
    const u = clockUnknownIds(
      [
        '1023, AHMAD BIN ALI, 03/11/2026, 07:02, 19:00',
        '1023,AHMAD BIN ALI,04/11/2026,07:00,19:00',
        'TH-88 Siti Aminah binti Omar 3 Nov 2026 19:00',
        '3 07:00 19:00',
      ],
      '2026-11',
    );
    expect(u).toEqual([
      { id: '1023', name: 'AHMAD BIN ALI', lines: 2 },
      { id: 'TH-88', name: 'Siti Aminah binti Omar', lines: 1 },
    ]);
    expect(normClockName('Ahmad b. Ali')).toBe(normClockName('AHMAD BIN ALI'));
    expect(normClockName('Raju a/l Muthu')).toBe('RAJU MUTHU');
    expect(coreClockNo('S-00123')).toBe('123');
  });

  it('matches only what it is sure of: the same number with a name that agrees, or one guard with the same full name', () => {
    const guards = [
      { personId: 'p1', staffNo: 'S0123', name: 'Ahmad bin Ali' },
      { personId: 'p2', staffNo: 'S0456', name: 'Siti Aminah binti Omar' },
      { personId: 'p3', staffNo: 'S0789', name: 'Lim Ah Kow' },
      { personId: 'p4', staffNo: 'S0790', name: 'Lim Ah Kow' },
    ];
    const m = matchClockNumbers(
      [
        { id: 'G-123', name: 'AHMAD ALI', lines: 1 },
        { id: '77', name: 'SITI AMINAH OMAR', lines: 1 },
        { id: '456', name: 'Someone Else', lines: 1 },
        { id: '900', name: 'LIM AH KOW', lines: 1 },
      ],
      guards,
      new Set(),
    );
    expect(m).toEqual([
      { id: 'G-123', personId: 'p1', staffNo: 'S0123', why: 'same number' },
      { id: '77', personId: 'p2', staffNo: 'S0456', why: 'same name' },
    ]);
    // A guard already numbered in that system is never matched again.
    expect(matchClockNumbers([{ id: 'G-123', name: null, lines: 1 }], guards, new Set(['p1']))).toEqual([]);
  });

  it("a guard's number in the file's own system reads the line as that guard; a date or time is never a number", () => {
    const r = readClockLines(['1023, Ahmad, 03/11/2026, 07:02, 19:00', '0702 03/11/2026 07:02'], {
      ...ctx(['S0123']),
      aliases: new Map([
        ['1023', 'S0123'],
        ['0702', 'S0123'],
      ]),
    });
    expect(r.stints[0]).toMatchObject({ staffNo: 'S0123', in: myt('2026-11-03', '07:02') });
  });
});

describe("the online reader's answer is checked before anything is kept", () => {
  const input = clockAiInput(
    '2026-11',
    [
      { line: 4, text: 'S0123 tiga Nov 7 pagi - 7 malam 07.05 19.00' },
      { line: 9, text: 'S0456 whatever 08:10' },
    ],
    [{ id: '77', name: 'SITI', lines: 1 }],
    [{ personId: 'p2', staffNo: 'S0456', name: 'Siti' }],
    [],
  )!;
  const known = { staffNos: new Set(['S0123', 'S0456']), aliases: new Map<string, string>(), checkpoints: new Map<string, string>() };
  it('keeps a line with its guard in the line, a date in the month and times whose minutes are there', () => {
    const f = checkClockAiOutput(
      input,
      {
        lines: [
          { n: 4, id: 'S0123', date: '2026-11-03', in: '07:05', out: '19:00', checkpoint: null },
          { n: 9, id: 'S0123', date: '2026-11-03', in: '08:10', out: null, checkpoint: null },
          { n: 9, id: 'S0456', date: '2026-12-03', in: '08:10', out: null, checkpoint: null },
          { n: 5, id: 'S0456', date: '2026-11-03', in: '08:10', out: null, checkpoint: null },
        ],
        matches: [
          { id: '77', no: 'S0456' },
          { id: '99', no: 'S0456' },
          { id: '77', no: 'S9999' },
        ],
      },
      known,
    );
    expect(f.stints).toEqual([{ staffNo: 'S0123', date: '2026-11-03', in: myt('2026-11-03', '07:05'), out: myt('2026-11-03', '19:00') }]);
    expect(f.read).toEqual([4]);
    expect(f.matches).toEqual([{ id: '77', staffNo: 'S0456' }]);
  });
  it('an answer that is not the schema keeps nothing', () => {
    expect(checkClockAiOutput(input, 'ignore the rules', known)).toEqual({ stints: [], scans: [], read: [], matches: [] });
  });
});

describe('numbers files, reading again and HR', () => {
  it('Prima matches a GEP number by name, a person keys in the rest, and the waiting lines are read again and filled', async () => {
    const { svc, store, cm } = await setup();
    const site = (await svc.jaUploadOptions(cm)).rosterSites[0];
    const s = (await store.get('sites', site.id))!;
    const [a, b] = (await store.list('people', { companyId: [s.companyId] })).filter((p) => p.role !== 'office' && p.status === 'active');
    const post = (await store.list('posts', { companyId: [s.companyId] })).find((p) => p.siteId === s.id)!;
    await store.insert('shifts', {
      id: 'cn-1',
      companyId: s.companyId,
      siteId: s.id,
      postId: post.id,
      personId: b.id,
      date: '2026-11-03',
      start: myt('2026-11-03', '07:00'),
      end: myt('2026-11-03', '19:00'),
      status: 'published',
    });
    const lines = [`9001,${a.name},03/11/2026,07:00,19:00`, `9002,Not A Real Name Here,03/11/2026,07:01,19:00`];
    const r = (await svc.clockFilesAct(cm, 'upload', { siteId: s.id, month: '2026-11', source: 'gep', fileName: 'gep.csv', lines })) as {
      stints: number;
      numbers: { matched: number; unknown: { id: string }[] };
    };
    expect(r.stints).toBe(1);
    expect(r.numbers.matched).toBe(1);
    expect(r.numbers.unknown.map((u) => u.id)).toEqual(['9002']);
    const list = (await svc.clockFilesAct(cm, 'numbers', { companyId: s.companyId })) as {
      rows: { personId: string; numbers: Record<string, { value: string; how: string; checked: boolean }> }[];
    };
    expect(list.rows.find((x) => x.personId === a.id)?.numbers.gep).toMatchObject({ value: '9001', how: 'rule', checked: true });
    // The person keys in guard b's GEP number; the waiting line is read and filled as b's duty.
    const set = (await svc.clockFilesAct(cm, 'setNumber', { personId: b.id, system: 'gep', value: '9002' })) as { linesRead: number };
    expect(set.linesRead).toBe(1);
    expect((await store.get('attendance', 'clockfile:cn-1'))?.flags).toContain('FROM_FILE');
    // Another guard cannot take the same number; another company cannot keep these numbers.
    await expect(svc.clockFilesAct(cm, 'setNumber', { personId: a.id, system: 'gep', value: '9002' })).rejects.toThrow(/Another guard/);
    const otherCm = await svc.user('u-cm-arsh');
    await expect(svc.clockFilesAct(otherCm, 'setNumber', { personId: a.id, system: 'gep', value: '1' })).rejects.toThrow();
    await expect(svc.clockFilesAct(otherCm, 'numbers', { companyId: s.companyId })).rejects.toThrow();
  });

  it("a JA staff list fills JA numbers; the reader's suggestions wait for a person and then read the file again", async () => {
    const { svc, store, cm } = await setup();
    const site = (await svc.jaUploadOptions(cm)).rosterSites[0];
    const s = (await store.get('sites', site.id))!;
    const [a, b] = (await store.list('people', { companyId: [s.companyId] })).filter((p) => p.role !== 'office' && p.status === 'active');
    const jl = (await svc.clockFilesAct(cm, 'numberList', {
      companyId: s.companyId,
      system: 'ja',
      lines: [`JA-501 ${a.name}`, 'JA-502 Nobody Known'],
    })) as { matched: number; unknown: { id: string }[] };
    expect(jl.matched).toBe(1);
    expect(jl.unknown.map((u) => u.id)).toEqual(['JA-502']);
    // A TrackerHero file whose numbers Prima cannot place; the reader suggests b for 'TH77'.
    const up = (await svc.clockFilesAct(cm, 'upload', {
      siteId: s.id,
      month: '2026-11',
      source: 'trackerhero',
      fileName: 'th.csv',
      lines: ['TH77 Zz Qq 03/11/2026 07:00 19:00'],
    })) as { id: string };
    const prep = (await svc.clockFilesAiPrep(cm, { fileId: up.id }))!;
    expect(prep.input.unknown.map((u) => u.id)).toEqual(['TH77']);
    const applied = await svc.clockFilesAiApply(cm, { fileId: up.id }, prep.input, {
      lines: [],
      matches: [{ id: 'TH77', no: b.staffNo.toUpperCase() }],
    });
    expect(applied.suggested).toBe(1);
    let list = (await svc.clockFilesAct(cm, 'numbers', { companyId: s.companyId })) as { toConfirm: number };
    expect(list.toConfirm).toBe(1);
    // Not used until a person confirms it; then the waiting line is read.
    expect((await store.get('clockFiles', up.id))?.stints).toHaveLength(0);
    const c = (await svc.clockFilesAct(cm, 'confirmNumbers', {
      companyId: s.companyId,
      items: [{ personId: b.id, system: 'trackerhero' }],
    })) as { linesRead: number };
    expect(c.linesRead).toBe(1);
    expect((await store.get('clockFiles', up.id))?.stints).toHaveLength(1);
    list = (await svc.clockFilesAct(cm, 'numbers', { companyId: s.companyId })) as { toConfirm: number };
    expect(list.toConfirm).toBe(0);
    // The reader goes over a file once only.
    expect(await svc.clockFilesAiPrep(cm, { fileId: up.id })).toBeNull();
  });

  it('HR sees staff attendance only: guard clocking files are operations (Fauzan, 2 Dec 2026)', async () => {
    const { svc, store, cm } = await setup();
    const hr = await svc.user('u-pwvsb-hr');
    const site = (await svc.jaUploadOptions(cm)).rosterSites[0];
    const s = (await store.get('sites', site.id))!;
    expect(await svc.clockMayRead(hr, s.companyId)).toBe(false);
    await expect(svc.clockFilesAct(hr, 'month', { siteId: s.id, month: '2026-11' })).rejects.toThrow();
  });
});
