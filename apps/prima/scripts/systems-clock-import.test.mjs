// P177n: clock records from another attendance system, any columns: the columns are guessed, a punch log becomes one
// day per person (first in, last out), people are matched by staff number, email or an exact unique name, and the result
// is Prima's own timesheet table (the headings core attendanceFromTable reads). Offline: compiles the source file only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const src = readFileSync(new URL('../apps/web/src/systems/clock-import.ts', import.meta.url), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
const { guessMapping, guessColumns, directionOf, readClockRows, matchPeople, toTimesheetGrid, mappingProblem } = await import(`data:text/javascript;base64,${Buffer.from(out).toString('base64')}`);

// Small stand-ins for core timesheetDate / timesheetTime / timesheetDateOrderOf (the app passes the real ones).
const P = {
  date(raw, order) {
    const v = String(raw).trim().replace(/\s+\d{1,2}:\d{2}(:\d{2})?$/, '');
    let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (m) return v;
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v);
    if (!m) return null;
    const [d, mo] = order === 'mdy' ? [m[2], m[1]] : [m[1], m[2]];
    const iso = `${m[3]}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const t = Date.parse(`${iso}T00:00:00Z`);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
  },
  time(raw) {
    const v = String(raw).trim();
    if (!v) return null;
    const m = /(\d{1,2}):(\d{2})(:\d{2})?$/.exec(v);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : undefined;
  },
  order(values) {
    let dayFirst = false;
    let monthFirst = false;
    for (const v of values) {
      const m = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{4}/.exec(v);
      if (!m) continue;
      if (+m[1] > 12) dayFirst = true;
      if (+m[2] > 12) monthFirst = true;
    }
    if (dayFirst && monthFirst) return { order: 'mixed', assumed: false };
    return monthFirst ? { order: 'mdy', assumed: false } : { order: 'dmy', assumed: !dayFirst };
  },
};

test('a timesheet export: one row per person per day', () => {
  const grid = [
    ['Monthly attendance', '', '', '', ''],
    ['Staff No', 'Employee Name', 'Work Date', 'Time In', 'Time Out'],
    ['P001', 'Aisyah Rahman', '01/12/2026', '08:02', '17:31'],
    ['P001', 'Aisyah Rahman', '02/12/2026', '08:40', ''],
    ['P002', 'Daniel Wong', '01/12/2026', '07:58', '17:05'],
    ['Total', '', '', '', ''],
  ];
  const m = guessMapping(grid);
  assert.equal(m.headerRow, 1);
  assert.equal(m.layout, 'day');
  assert.deepEqual(m.columns, { staffNo: 0, name: 1, date: 2, in: 3, out: 4 });
  const r = readClockRows(grid, m, P);
  assert.equal(r.people, 2);
  assert.equal(r.days.length, 3);
  assert.deepEqual(
    r.days.map((d) => [d.key, d.date, d.in, d.out]),
    [
      ['P001', '2026-12-01', '08:02', '17:31'],
      ['P001', '2026-12-02', '08:40', null],
      ['P002', '2026-12-01', '07:58', '17:05'],
    ],
  );
  assert.equal(r.from, '2026-12-01');
  assert.equal(r.dateOrderAssumed, true, 'no day above 12: day first assumed and said');
});

test('a fingerprint machine log: one punch per row, date and time in one column, 0/1 for in/out', () => {
  const grid = [
    ['AC-No.', 'Name', 'Time', 'State'],
    ['17', 'Siti Nur', '03/12/2026 08:11', '0'],
    ['17', 'Siti Nur', '03/12/2026 13:02', '1'],
    ['17', 'Siti Nur', '03/12/2026 14:00', '0'],
    ['17', 'Siti Nur', '03/12/2026 18:20', '1'],
    ['21', 'Raju a/l Muthu', '03/12/2026 07:50', ''],
    ['21', 'Raju a/l Muthu', '03/12/2026 16:45', ''],
    ['21', 'Raju a/l Muthu', '13/12/2026 07:55', 'C/In'],
  ];
  const m = guessMapping(grid);
  assert.equal(m.layout, 'punch');
  assert.equal(m.columns.staffNo, 0);
  assert.equal(m.columns.stamp, 2, 'the time column carries the date too');
  assert.equal(m.columns.direction, 3);
  const r = readClockRows(grid, m, P);
  const day = (k, d) => r.days.find((x) => x.key === k && x.date === d);
  assert.deepEqual([day('17', '2026-12-03').in, day('17', '2026-12-03').out, day('17', '2026-12-03').punches], ['08:11', '18:20', 4]);
  assert.deepEqual([day('21', '2026-12-03').in, day('21', '2026-12-03').out], ['07:50', '16:45'], 'no in/out word: first and last by time');
  assert.deepEqual([day('21', '2026-12-13').in, day('21', '2026-12-13').out], ['07:55', null]);
  assert.equal(r.guessedDirection, 2);
  assert.equal(r.dateOrder, 'dmy');
});

test('separate date and time columns, Malay headings, rows that cannot be read are listed', () => {
  const grid = [
    ['Nama', 'Emel', 'Tarikh', 'Masa', 'Jenis'],
    ['Farid', 'farid@pwvsb.my', '2026-12-04', '08:30', 'Masuk'],
    ['Farid', 'farid@pwvsb.my', '2026-12-04', '17:45', 'Keluar'],
    ['', '', '2026-12-04', '09:00', 'Masuk'],
    ['Farid', 'farid@pwvsb.my', '31/02/2026', '09:00', 'Masuk'],
  ];
  const m = guessMapping(grid);
  assert.equal(m.layout, 'punch');
  assert.deepEqual(m.columns, { name: 0, email: 1, date: 2, time: 3, direction: 4 });
  const r = readClockRows(grid, m, P);
  assert.equal(r.days.length, 1);
  assert.deepEqual([r.days[0].in, r.days[0].out], ['08:30', '17:45']);
  assert.equal(r.skippedCount, 2);
  assert.match(r.skipped[0].reason, /no staff number, name or email/);
});

test('the mapping says plainly what is missing', () => {
  assert.match(mappingProblem({ layout: 'day', headerRow: 0, columns: { date: 1, in: 2 }, dateOrder: 'auto' }), /staff number, the name or the email/);
  assert.match(mappingProblem({ layout: 'day', headerRow: 0, columns: { name: 0, in: 2 }, dateOrder: 'auto' }), /Date column/);
  assert.match(mappingProblem({ layout: 'punch', headerRow: 0, columns: { name: 0, date: 1 }, dateOrder: 'auto' }), /clock time/);
  assert.equal(mappingProblem({ layout: 'punch', headerRow: 0, columns: { name: 0, stamp: 1 }, dateOrder: 'auto' }), null);
  assert.throws(() => readClockRows([['x']], { layout: 'day', headerRow: 0, columns: {}, dateOrder: 'auto' }, P), /Pick the column/);
});

test('in/out words from different machines', () => {
  for (const w of ['In', 'C/In', 'check-in', 'Masuk', '0', 'On Duty']) assert.equal(directionOf(w), 'in', w);
  for (const w of ['Out', 'C/Out', 'Check Out', 'Keluar', '1', 'Off Duty']) assert.equal(directionOf(w), 'out', w);
  for (const w of ['', 'Face', 'Overtime']) assert.equal(directionOf(w), null, w);
  assert.deepEqual(guessColumns(['Employee Name (as per IC)', 'Clock In Time', 'Clock Out Time', 'Date']), { name: 0, in: 1, out: 2, date: 3 });
});

test('people are matched by staff number, email or a unique exact name, never a guess', () => {
  const days = [
    { key: 'G100', staffNo: 'G100', name: 'Ahmad bin Ali', email: '', company: '', department: '', date: '2026-12-01', in: '08:00', out: null, punches: 1 },
    { key: 'FARID@PWVSB.MY', staffNo: '', name: '', email: 'farid@pwvsb.my', company: '', department: '', date: '2026-12-01', in: '08:00', out: null, punches: 1 },
    { key: 'NUR AINA', staffNo: '', name: 'Nur Aina', email: '', company: '', department: '', date: '2026-12-01', in: '08:00', out: null, punches: 1 },
    { key: 'LIM', staffNo: '', name: 'Lim', email: '', company: '', department: '', date: '2026-12-01', in: '08:00', out: null, punches: 1 },
  ];
  const staff = [
    { id: 'p1', name: 'Ahmad Ali', staffNo: 'G100' },
    { id: 'u2', name: 'Mohd Farid', email: 'farid@pwvsb.my' },
    { id: 'p3', name: 'NUR AINA' },
    { id: 'p4', name: 'Lim' },
    { id: 'p5', name: 'Lim' },
  ];
  const m = matchPeople(days, staff);
  const by = new Map(m.map((x) => [x.key, x]));
  assert.equal(by.get('G100').how, 'staff number');
  assert.equal(by.get('FARID@PWVSB.MY').how, 'email');
  assert.equal(by.get('FARID@PWVSB.MY').name, 'Mohd Farid', 'an email-only row takes the matched name');
  assert.equal(by.get('NUR AINA').how, 'name');
  assert.equal(by.get('LIM').match, null, 'two records named Lim: not guessed');
  assert.equal(m[0].match, null, 'not found first, so they are seen');
  const grid = toTimesheetGrid(days, m);
  assert.deepEqual(grid[0], ['Company', 'Emp Code', 'Name', 'Department', 'Date', 'Time In', 'Time Out']);
  assert.deepEqual(grid[2], ['', '', 'Mohd Farid', '', '2026-12-01', '08:00', '']);
});
