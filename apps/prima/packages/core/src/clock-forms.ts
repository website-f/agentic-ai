// The clocking reports as the systems really print them (Fauzan, 2 Dec 2026: samples of GEP and TrackerHero reports
// for KPM school contracts). These are PDF forms laid out in columns: two guards side by side, ticks under a day and a
// shift, names wrapped over several lines. Read as plain lines, the columns run into each other, so the phone or
// computer reads the PDF's words WITH their place on the page and these rules turn each known form into plain
// clocking lines that the upload reads like any other file:
//
//   @<name as printed> | <date> <time in> | <date> <time out>      one guard's stretch of work
//   @<name as printed> | <date> <time in> | <date> <time out> | planned   a tick under a shift (PKK 2): shift times
//   #<checkpoint> | <date> <time>                                  a patrol scan with no guard named (PKK 4)
//
// None of these reports prints a staff number, only the guard's name: the name is the guard's "number" in that system
// and is matched through the guard's numbers file. Forms that are not clocking records (PKK 1, PKK 5 with IC numbers,
// PKK A, the monthly summaries) are recognised and nothing from them is sent.
import type { ClockSource } from './clock-files';

/** One piece of text on a PDF page, where pdf.js puts it (x from the left, y from the bottom). */
export interface ClockPdfItem {
  s: string;
  x: number;
  y: number;
  p: number;
}

export type ClockFormKind = 'pkk3' | 'pkk2-ticks' | 'pkk4' | 'th-attendance' | 'not-clocking';
export interface ClockFormRead {
  kind: ClockFormKind;
  label: string;
  source: ClockSource;
  lines: string[];
  /** Why nothing was taken from a recognised form that is not a clocking record. */
  note: string | null;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const TIME = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const time = (s: string): string | null => {
  const m = TIME.exec(s.trim());
  return m && +m[1] < 24 && +m[2] < 60 ? `${pad2(+m[1])}:${m[2]}` : null;
};
const nextDay = (d: string): string => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
};
const validIso = (y: number, m: number, d: number): string | null => {
  const iso = `${y}-${pad2(m)}-${pad2(d)}`;
  return m >= 1 && m <= 12 && d >= 1 && d <= 31 && new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso ? iso : null;
};
/** A date as these forms print it: 01 (a day of the month asked for), 1/11/26, 01-11-2026 or 2026-11-01. */
function formDate(s: string, month: string): string | null {
  const t = s.trim();
  let m = /^(\d{1,2})$/.exec(t);
  if (m) return validIso(+month.slice(0, 4), +month.slice(5, 7), +m[1]);
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(t);
  if (m) return validIso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  return m ? validIso(+m[1], +m[2], +m[3]) : null;
}
const near = (a: number, b: number, tol = 3) => Math.abs(a - b) <= tol;
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();
const LABEL = /^(nama pk|status pk|tetap|gantian|syif|tarikh|masuk|keluar|catatan|catatan syif|bil\.?)$/i;
const looksName = (s: string) => /^[A-Za-z][A-Za-z.'@/ -]+$/.test(s.trim()) && s.trim().split(/\s+/).length >= 2 && !LABEL.test(s.trim());

function text(items: ClockPdfItem[]): string {
  return items.map((i) => i.s).join(' ');
}

/** Which form a PDF is, from its words. */
export function clockFormKind(items: ClockPdfItem[]): ClockFormKind | null {
  const all = text(items).toUpperCase();
  // The form's own name is the topmost "PKK" on the first page (other forms are named in its notes).
  const first = Math.min(...items.map((i) => i.p));
  const title = items
    .filter((i) => i.p === first && /PKK\s*[0-9A]/i.test(i.s))
    .sort((a, b) => b.y - a.y)[0]
    ?.s.toUpperCase()
    .match(/PKK\s*([0-9A])/)?.[1];
  if (title === '1' || title === '5' || title === 'A') return 'not-clocking';
  if (/SUMMARY ATTENDANCE/.test(all) && /CHECKIN AT/.test(all)) return 'th-attendance';
  if (title === '3' && /MASUK/.test(all)) return 'pkk3';
  if (title === '4' && /(CHECKPOINT|GUARD\s*TOUR|GUARDTOUR)/.test(all)) return 'pkk4';
  if (title === '2' && /NAMA PK/.test(all)) return 'pkk2-ticks';
  if (/PKK\s*(1|2|5|A)\b|MONTHLY SUMMARY CLOCKING|BORANG RUMUSAN/.test(all)) return 'not-clocking';
  return null;
}

/**
 * Reads a known form into clocking lines. The month is the one the person picked. Returns null for a PDF that is not
 * one of these forms (it is then read line by line like any other file).
 */
export function readClockForm(items: ClockPdfItem[], month: string, fileName = ''): ClockFormRead | null {
  const kind = clockFormKind(items);
  if (!kind) return null;
  const all = text(items);
  const source: ClockSource =
    /tracker\s*hero/i.test(fileName) || /SUMMARY ATTENDANCE|PENGAWAL TETAP|GUARDTOUR/i.test(all) ? 'trackerhero' : 'gep';
  switch (kind) {
    case 'pkk3':
      return { kind, label: 'PKK 3: attendance of each guard', source, lines: readPkk3(items, month), note: null };
    case 'pkk2-ticks':
      return { kind, label: 'PKK 2: guards ticked under each shift', source, lines: readPkk2(items, month), note: null };
    case 'pkk4':
      return { kind, label: 'PKK 4: patrol and clocking', source, lines: readPkk4(items, month), note: null };
    case 'th-attendance':
      return { kind, label: 'Summary attendance', source: 'trackerhero', lines: readThAttendance(items), note: null };
    default:
      return {
        kind,
        label: 'Not a clocking record',
        source,
        lines: [],
        note: /PKK\s*5\b/i.test(
          items
            .filter((i) => i.p === Math.min(...items.map((x) => x.p)))
            .sort((a, b) => b.y - a.y)
            .find((i) => /PKK/i.test(i.s))?.s ?? '',
        )
          ? 'This is PKK 5 (the guard list with IC numbers). It is not a clocking record, and nothing from it is sent.'
          : 'This form has no clocking times per guard (PKK 1, PKK 2 counts, PKK A or a monthly summary). Nothing from it is sent; upload PKK 3 and PKK 4 instead.',
      };
  }
}

function byPage(items: ClockPdfItem[]): ClockPdfItem[][] {
  const pages = new Map<number, ClockPdfItem[]>();
  for (const i of items) pages.set(i.p, [...(pages.get(i.p) ?? []), i]);
  return [...pages.keys()].sort((a, b) => a - b).map((k) => pages.get(k)!);
}

/**
 * PKK 3: guards side by side (GEP: "Nama PK" and the name; TrackerHero: the names above "TETAP"), each with Masuk and
 * Keluar columns for shift 1 and shift 2, one row per day. The Masuk headers are paired with the Keluar header to their
 * right and shared out between the names in order; each row's times go to the nearest column.
 */
function readPkk3(items: ClockPdfItem[], month: string): string[] {
  const out: string[] = [];
  for (const page of byPage(items)) {
    const headers = [...new Set(page.filter((i) => /^masuk$/i.test(i.s.trim())).map((i) => i.y))].sort((a, b) => b - a);
    headers.forEach((hy, hk) => {
      const below = hk + 1 < headers.length ? headers[hk + 1] : -Infinity;
      const ins = page.filter((i) => i.y === hy && /^masuk$/i.test(i.s.trim())).sort((a, b) => a.x - b.x);
      const outs = page.filter((i) => i.y === hy && /^keluar$/i.test(i.s.trim())).sort((a, b) => a.x - b.x);
      const pairs = ins.map((m) => ({ inX: m.x, outX: outs.find((o) => o.x > m.x)?.x ?? m.x + 40 }));
      // The names: the nearest rows above the header (within about four lines) holding names.
      const names = page
        .filter(
          (i) =>
            i.y > hy &&
            i.y <= hy + 50 &&
            looksName(i.s) &&
            !/^(PKK|BORANG|PERKHIDMATAN|NAMA SYARIKAT|SEKOLAH|PENGAWAL TETAP|PENGAWAL GANTIAN)/i.test(i.s.trim()),
        )
        // Not a heading row ("SEKOLAH/INSTITUSI PENDIDIKAN: SK ..."), and only the top row of names: the row under it
        // holds each guard's status (TETAP, GANTIAN or other words).
        .filter((i) => !page.some((j) => near(j.y, i.y, 2) && /:/.test(j.s)))
        .filter((i, _k, all) => near(i.y, Math.max(...all.map((a) => a.y)), 2))
        .sort((a, b) => a.x - b.x);
      if (!names.length || !pairs.length || pairs.length % names.length) return;
      const per = pairs.length / names.length;
      const dateX = Math.min(...page.filter((i) => i.y === hy || near(i.y, hy, 12)).map((i) => i.x));
      const rows = page.filter((i) => i.y < hy && i.y > below && i.x <= dateX + 20 && formDate(i.s, month)).sort((a, b) => b.y - a.y);
      for (const r of rows) {
        const date = formDate(r.s, month)!;
        const cells = page.filter((i) => near(i.y, r.y, 2) && time(i.s));
        pairs.forEach((pair, k) => {
          const name = clean(names[Math.floor(k / per)].s);
          const at = (x: number) => cells.find((c) => Math.abs(c.x - x) <= 14);
          const tin = at(pair.inX) ? time(at(pair.inX)!.s) : null;
          const tout = at(pair.outX) ? time(at(pair.outX)!.s) : null;
          if (!tin && !tout) return;
          const outDate = tin && tout && tout <= tin ? nextDay(date) : date;
          out.push(`@${name} | ${tin ? `${date} ${tin}` : '-'} | ${tout ? `${outDate} ${tout}` : '-'}`);
        });
      }
    });
  }
  return out;
}

/**
 * PKK 2 (GEP): one row per guard with ticks under each day's Syif 1 and Syif 2, and the form's shift times ("Waktu
 * Bertugas Setiap Syif"). A tick is the roster, not a clocking: the times are the shift's, marked planned, and a planned
 * line never counts as attendance or clocked hours (only PKK 3 or another file's real times do).
 */
function readPkk2(items: ClockPdfItem[], month: string): string[] {
  const out: string[] = [];
  const shiftTimes = items
    .filter((i) => /^\d{2}:\d{2}\s*-\s*\d{2}:\d{2}$/.test(i.s.trim()))
    .sort((a, b) => a.p - b.p || a.x - b.x)
    .slice(0, 2)
    .map((i) => i.s.split('-').map((t) => time(t)!));
  if (shiftTimes.length < 2 || shiftTimes.some((t) => !t[0] || !t[1])) return out;
  for (const page of byPage(items)) {
    // Each table: a row of "Syif" headers; the day numbers sit just above, centred over each pair.
    const syifRows = [...new Set(page.filter((i) => /^syif$/i.test(i.s.trim())).map((i) => i.y))]
      .filter((y) => page.filter((i) => i.y === y && /^syif$/i.test(i.s.trim())).length >= 4)
      .sort((a, b) => b - a);
    syifRows.forEach((hy, hk) => {
      const below = hk + 1 < syifRows.length ? syifRows[hk + 1] : -Infinity;
      const cols = page
        .filter((i) => i.y === hy && /^syif$/i.test(i.s.trim()))
        .sort((a, b) => a.x - b.x)
        .map((c) => ({
          x: c.x,
          n: Number(page.find((d) => d.y === hy && d.x > c.x && d.x < c.x + 16 && /^[12]$/.test(d.s.trim()))?.s ?? 0),
        }));
      const days = page.filter((i) => i.y > hy && i.y <= hy + 14 && /^\d{2}$/.test(i.s.trim())).sort((a, b) => a.x - b.x);
      if (!days.length) return;
      const dayOf = (x: number) => days.reduce((best, d) => (Math.abs(d.x + 5 - x) < Math.abs(best.x + 5 - x) ? d : best), days[0]);
      const nameRows = page.filter((i) => i.y < hy && i.y > below && looksName(i.s));
      for (const n of nameRows) {
        const ticks = page.filter((i) => near(i.y, n.y, 2) && /^[/✓√xX]$/.test(i.s.trim()) && i.x >= cols[0].x - 6);
        for (const t of ticks) {
          const col = cols.reduce((best, c) => (Math.abs(c.x + 6 - t.x) < Math.abs(best.x + 6 - t.x) ? c : best), cols[0]);
          if (col.n !== 1 && col.n !== 2) continue;
          const date = formDate(dayOf(col.x + 15).s, month);
          if (!date) continue;
          const [a, b] = shiftTimes[col.n - 1];
          out.push(`@${clean(n.s)} | ${date} ${a} | ${b <= a ? nextDay(date) : date} ${b} | planned`);
        }
      }
    });
  }
  return out;
}

/**
 * PKK 4: one row per checkpoint per day with the clocking time in each two-hour window, sometimes a second time under
 * it. GEP prints the date on the first checkpoint's row; TrackerHero prints it in the middle of the day's rows.
 */
function readPkk4(items: ClockPdfItem[], month: string): string[] {
  const out: string[] = [];
  for (const page of byPage(items)) {
    const cps = page.filter((i) => /^CP\s*\d{1,4}$/i.test(i.s.trim()));
    if (!cps.length) continue;
    const dates = page.filter((i) => i.x < Math.min(...cps.map((c) => c.x)) && formDate(i.s, month) && !/^\d{1,2}$/.test(i.s.trim()));
    if (!dates.length) continue;
    const topDown = dates.every((d) => cps.some((c) => near(c.y, d.y, 2)));
    const dateFor = (y: number) =>
      topDown
        ? dates.filter((d) => d.y >= y - 2).sort((a, b) => a.y - b.y)[0]
        : dates.reduce((best, d) => (Math.abs(d.y - y) < Math.abs(best.y - y) ? d : best), dates[0]);
    const cpX = Math.min(...cps.map((c) => c.x));
    const times = page.filter((i) => /^\d{1,2}:\d{2}:\d{2}$/.test(i.s.trim()) && i.x > cpX + 20);
    for (const t of times) {
      // The checkpoint: the label on this row, or the nearest one above (a second time stacked under the first).
      const cp = cps.filter((c) => c.y >= t.y - 2).sort((a, b) => a.y - b.y)[0];
      if (!cp) continue;
      const d = dateFor(cp.y);
      const date = d ? formDate(d.s, month) : null;
      if (date) out.push(`#${clean(cp.s).toUpperCase()} | ${date} ${time(t.s)}`);
    }
  }
  return out;
}

/** TrackerHero "Summary attendance": one numbered row per attendance, the name wrapped over several lines. */
function readThAttendance(items: ClockPdfItem[]): string[] {
  const out: string[] = [];
  for (const page of byPage(items)) {
    const head = (re: RegExp) => page.find((i) => re.test(i.s.trim()));
    const hNo = head(/^#$/);
    const hName = head(/^STAFF NAME$/i);
    const hIn = head(/^CHECKIN AT$/i);
    const hOut = head(/^CHECKOUT AT$/i);
    if (!hNo || !hName || !hIn || !hOut) continue;
    const rows = page.filter((i) => i.y < hNo.y && near(i.x, hNo.x, 4) && /^\d{1,5}$/.test(i.s.trim())).sort((a, b) => b.y - a.y);
    rows.forEach((r, k) => {
      const top = k > 0 ? (rows[k - 1].y + r.y) / 2 : hNo.y - 4;
      const bottom = k + 1 < rows.length ? (rows[k + 1].y + r.y) / 2 : -Infinity;
      const band = page.filter((i) => i.y < top && i.y > bottom);
      const name = clean(
        band
          .filter((i) => i.x >= hName.x - 3 && i.x < hIn.x - 3)
          .sort((a, b) => b.y - a.y || a.x - b.x)
          .map((i) => i.s)
          .join(' '),
      );
      const at = (x: number) =>
        band.find((i) => i.x >= x - 3 && i.x < x + 40 && /^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}(:\d{2})?$/.test(i.s.trim()));
      const a = at(hIn.x);
      const b = at(hOut.x);
      if (!name || (!a && !b)) return;
      const part = (i: ClockPdfItem | undefined) => (i ? `${i.s.trim().slice(0, 10)} ${time(i.s.trim().slice(11))}` : '-');
      out.push(`@${name} | ${part(a)} | ${part(b)}`);
    });
  }
  return out;
}

/** Reads one clocking line made by readClockForm. */
export function parseFormLine(
  line: string,
): { name: string; in: string | null; out: string | null; planned: boolean } | { checkpoint: string; at: string } | null {
  const t = line.trim();
  let m = /^@(.{2,80}?)\s*\|\s*(-|\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*\|\s*(-|\d{4}-\d{2}-\d{2} \d{2}:\d{2})(\s*\|\s*planned)?$/.exec(t);
  if (m) return { name: m[1].trim(), in: m[2] === '-' ? null : m[2], out: m[3] === '-' ? null : m[3], planned: !!m[4] };
  m = /^#(CP\s*\d{1,4})\s*\|\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2})$/i.exec(t);
  return m ? { checkpoint: m[1].toUpperCase(), at: m[2] } : null;
}
