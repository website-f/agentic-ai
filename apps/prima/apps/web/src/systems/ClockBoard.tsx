import { useEffect, useMemo, useState } from 'react';
import { ArrowClockwiseIcon, ArrowRightIcon, MagnifyingGlassIcon, ShieldWarningIcon, UploadSimpleIcon, UsersThreeIcon } from '@phosphor-icons/react';
import { ATTENDANCE_ISSUE_LABEL } from '@prima/core';
import { useApp, type ViewName } from '../App';
import { api } from '../api';
import type { AttendanceAlerts, StaffAttendanceMonth, StaffClockBoard } from '../api/types';
import { hhmm } from '../ui';
import { Skeleton, useL } from './shared';

/**
 * P177n (Fitri, 7 Dec 2026: "they can monitor clock ins"): HR's live board of who is in today. It reads the same two
 * things the Staff clock screen reads (api.staffClockBoard for today, api.staffAttendanceMonth for leave, holidays and
 * rest days), so the people listed and who may see them are exactly the server's (HR, managers for their companies, the
 * IT Manager for the IT team). Guards at sites are counted from the attendance alerts the Attendance screen shows.
 * Read only: every decision is made on the Staff clock and Attendance screens, opened from here.
 *
 * A working day with no clock-in is "Not clocked in yet", never "absent": Prima never marks absence or cuts pay from a
 * missing clock-in (core staff-attendance.ts).
 */

type State = 'in' | 'late' | 'out' | 'notin' | 'leave' | 'home' | 'off';
type Row = StaffClockBoard['rows'][number] & { state: State; leaveKind: string | null; lateMin: number };

const STATE_WORDS: Record<State, [string, string]> = {
  in: ['In now', 'Sedang bekerja'],
  late: ['Late', 'Lewat'],
  out: ['Clocked out', 'Sudah keluar'],
  notin: ['Not clocked in yet', 'Belum daftar masuk'],
  leave: ['On leave', 'Bercuti'],
  home: ['Working from home', 'Bekerja dari rumah'],
  off: ['Off today', 'Cuti hari ini'],
};
const STATE_TONE: Record<State, string> = { in: 'ok', late: 'warn', out: 'neutral', notin: 'crit', leave: 'info', home: 'info', off: 'neutral' };
const ORDER: State[] = ['late', 'notin', 'in', 'out', 'leave', 'home', 'off'];
const LOCATION_WORDS: Record<string, [string, string]> = {
  tracked: ['At the place', 'Di lokasi'],
  away: ['Away from the place', 'Jauh dari lokasi'],
  unknown: ['No reading', 'Tiada bacaan'],
  home: ['Home', 'Rumah'],
  off: ['', ''],
};

export function ClockBoard({ onScreen, onImport }: { onScreen: (v: ViewName, tab?: string) => void; onImport: () => void }) {
  const { canOpen, companyId, me } = useApp();
  const L = useL();
  const [tick, setTick] = useState(0);
  const [board, setBoard] = useState<StaffClockBoard | null>(null);
  const [month, setMonth] = useState<StaffAttendanceMonth | null>(null);
  const [guards, setGuards] = useState<AttendanceAlerts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [at, setAt] = useState<string | null>(null);
  const [show, setShow] = useState<State | 'all'>('all');
  // A long list opens with the first 30 (late and not in first); the rest one press away.
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const [company, setCompany] = useState('');
  const seesGuards = !!canOpen?.('attendance');

  useEffect(() => {
    let live = true;
    setLoading(true);
    Promise.all([
      api.staffClockBoard(),
      api.staffAttendanceMonth().catch(() => null),
      seesGuards && companyId ? api.attendanceAlerts(companyId).catch(() => null) : Promise.resolve(null),
    ]).then(
      ([b, m, g]) => {
        if (!live) return;
        setBoard(b);
        setMonth(m);
        setGuards(g);
        setError(null);
        setLoading(false);
        setAt(new Date().toISOString());
      },
      (e) => {
        if (!live) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      },
    );
    return () => {
      live = false;
    };
  }, [tick, companyId, seesGuards]);
  // Live: read again every minute while the page is shown.
  useEffect(() => {
    const t = window.setInterval(() => document.visibilityState === 'visible' && setTick((x) => x + 1), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const rows: Row[] = useMemo(() => {
    if (!board) return [];
    const today = board.date;
    const dayOf = new Map((month?.rows ?? []).map((r) => [r.userId, r.days.find((d) => d.date === today) ?? null]));
    return board.rows.map((r) => {
      const d = dayOf.get(r.userId) ?? null;
      const late = !!r.hours?.late;
      let state: State;
      if (r.status === 'in') state = late ? 'late' : 'in';
      else if (r.status === 'out') state = late ? 'late' : 'out';
      else if (d?.mark === 'leave') state = 'leave';
      else if (d?.mark === 'holiday' || d?.mark === 'rest') state = 'off';
      else if (r.home) state = 'home';
      else state = 'notin';
      return { ...r, state, leaveKind: d?.leaveKind ?? null, lateMin: r.hours?.lateMin ?? 0 };
    });
  }, [board, month]);

  const companies = useMemo(() => [...new Set(rows.map((r) => r.company))].sort(), [rows]);
  const inCompany = rows.filter((r) => !company || r.company === company);
  const counts = useMemo(() => {
    const c: Record<State, number> = { in: 0, late: 0, out: 0, notin: 0, leave: 0, home: 0, off: 0 };
    for (const r of inCompany) c[r.state] += 1;
    return c;
  }, [inCompany]);
  const words = q.trim().toLowerCase();
  const list = inCompany
    .filter((r) => (show === 'all' || r.state === show) && (!words || `${r.name} ${r.title ?? ''} ${r.company}`.toLowerCase().includes(words)))
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || b.lateMin - a.lateMin || a.name.localeCompare(b.name));
  const present = counts.in + counts.late + counts.out;
  const expected = inCompany.length - counts.leave - counts.off;
  const guardIssues = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of guards?.open ?? []) m.set(i.issue, (m.get(i.issue) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [guards]);
  const day = board ? new Date(`${board.date}T00:00:00+08:00`).toLocaleDateString(L('en-GB', 'ms-MY'), { weekday: 'long', day: 'numeric', month: 'long' }) : '';

  return (
    <div className="sx-page sx-board">
      <header className="sx-page-head">
        <div>
          <p className="sx-eyebrow">{day || L('Today', 'Hari ini')}</p>
          <h1 className="sx-display sx-display-sm">{L('Who is in today', 'Siapa hadir hari ini')}</h1>
          <p className="sx-lede">
            {L(
              'Office staff from the staff clock, with leave and rest days. Late and not clocked in come first. This page reads again every minute.',
              'Staf pejabat dari jam kerja staf, dengan cuti dan hari rehat. Lewat dan belum daftar masuk ditunjukkan dahulu. Halaman ini dibaca semula setiap minit.',
            )}
          </p>
        </div>
        <div className="sx-head-actions">
          {at && (
            <span className="sx-muted sx-small" aria-live="polite">
              {L('Updated', 'Dikemas kini')} {hhmm(at)}
            </span>
          )}
          <button type="button" className="sx-btn" onClick={() => setTick((x) => x + 1)} disabled={loading}>
            <ArrowClockwiseIcon size={15} aria-hidden="true" /> {L('Refresh', 'Muat semula')}
          </button>
          {canOpen?.('attendance') && (
            <button type="button" className="sx-btn" onClick={onImport}>
              <UploadSimpleIcon size={15} aria-hidden="true" /> {L('Import clock data', 'Import data jam')}
            </button>
          )}
        </div>
      </header>

      {error ? (
        <div className="sx-state" role="alert" data-tone="warn">
          <strong>{L('The staff clock could not be read.', 'Jam kerja staf tidak dapat dibaca.')}</strong>
          <span>{error}</span>
          <button type="button" className="sx-btn" onClick={() => setTick((x) => x + 1)}>
            {L('Try again', 'Cuba lagi')}
          </button>
        </div>
      ) : !board ? (
        <>
          <Skeleton rows={1} tall />
          <Skeleton rows={6} />
        </>
      ) : (
        <>
          <section className="sx-meter" aria-label={L('Today in numbers', 'Hari ini dalam angka')}>
            <div className="sx-meter-main">
              <span className="sx-meter-num">
                {present}
                <small>/{Math.max(expected, 0)}</small>
              </span>
              <span className="sx-muted">{L('clocked in today, of those working', 'sudah daftar masuk hari ini, daripada yang bekerja')}</span>
              <span className="sx-bar" aria-hidden="true">
                <span style={{ width: `${expected > 0 ? Math.min(100, Math.round((present / expected) * 100)) : 0}%` }} />
              </span>
            </div>
            <div className="sx-filters" role="radiogroup" aria-label={L('Who to show', 'Siapa ditunjukkan')}>
              <button type="button" role="radio" aria-checked={show === 'all'} className="sx-filter" onClick={() => setShow('all')}>
                <span className="sx-filter-n">{inCompany.length}</span>
                <span>{L('Everyone', 'Semua')}</span>
              </button>
              {ORDER.map((s) => (
                <button key={s} type="button" role="radio" aria-checked={show === s} className="sx-filter" data-tone={STATE_TONE[s]} onClick={() => setShow(show === s ? 'all' : s)} disabled={!counts[s] && show !== s}>
                  <span className="sx-filter-n">{counts[s]}</span>
                  <span>{L(...STATE_WORDS[s])}</span>
                </button>
              ))}
            </div>
          </section>

          <div className="sx-board-grid">
            <section className="sx-panel" aria-labelledby="sx-people-h">
              <header className="sx-panel-head sx-panel-head-tools">
                <h2 id="sx-people-h">
                  <UsersThreeIcon size={18} aria-hidden="true" /> {L('Office staff', 'Staf pejabat')}
                </h2>
                <div className="sx-tools">
                  <label className="sx-field">
                    <MagnifyingGlassIcon size={15} aria-hidden="true" />
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={L('Find a person', 'Cari orang')} aria-label={L('Find a person', 'Cari orang')} />
                  </label>
                  {companies.length > 1 && (
                    <select className="sx-select" value={company} onChange={(e) => setCompany(e.target.value)} aria-label={L('Company', 'Syarikat')}>
                      <option value="">{L('All companies', 'Semua syarikat')}</option>
                      {companies.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </header>
              {board.viewOnly && <p className="sx-muted sx-small sx-panel-note">{L("You see your IT team's clock, view only.", 'Anda melihat jam pasukan IT anda, lihat sahaja.')}</p>}
              {list.length === 0 ? (
                <div className="sx-empty">
                  <span>{rows.length ? L('Nobody matches this filter.', 'Tiada sesiapa sepadan dengan tapisan ini.') : L('No office staff are on the staff clock in your companies.', 'Tiada staf pejabat dalam jam kerja staf syarikat anda.')}</span>
                </div>
              ) : (
                <ul className="sx-people" aria-label={L('People', 'Orang')}>
                  {list.slice(0, all || words ? 400 : 30).map((r) => (
                    <li key={r.userId} className="sx-person">
                      <span className="sx-avatar sx-avatar-sm" aria-hidden="true" data-no-translate>
                        {initials(r.name)}
                      </span>
                      <span className="sx-person-main">
                        <strong data-no-translate>{r.name}</strong>
                        <span className="sx-muted sx-small" data-no-translate>
                          {[r.title, r.company].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="sx-person-times">
                        <span>
                          <span className="sx-time-label">{L('In', 'Masuk')}</span> <span className="sx-mono">{r.clock ? hhmm(r.clock.in.receivedAt) : '-'}</span>
                        </span>
                        <span>
                          <span className="sx-time-label">{L('Out', 'Keluar')}</span> <span className="sx-mono">{r.clock?.out ? hhmm(r.clock.out.receivedAt) : '-'}</span>
                        </span>
                      </span>
                      <span className="sx-person-state">
                        <span className="sx-pill" data-tone={STATE_TONE[r.state]}>
                          {L(...STATE_WORDS[r.state])}
                          {r.state === 'late' && r.lateMin > 0 ? ` +${r.lateMin} min` : ''}
                        </span>
                        {r.state !== 'notin' && r.state !== 'leave' && r.state !== 'off' && LOCATION_WORDS[r.location]?.[0] && (
                          <span className="sx-muted sx-small">{L(...LOCATION_WORDS[r.location]!)}</span>
                        )}
                        {r.state === 'leave' && r.leaveKind && <span className="sx-muted sx-small">{r.leaveKind.toLowerCase().replace(/_/g, ' ')}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {!all && !words && list.length > 30 && (
                <button type="button" className="sx-btn sx-btn-sm sx-panel-foot" onClick={() => setAll(true)}>
                  {L(`Show all ${list.length}`, `Tunjuk semua ${list.length}`)}
                </button>
              )}
              {canOpen?.('staffclock') && (
                <button type="button" className="sx-link sx-panel-foot" onClick={() => onScreen('staffclock')}>
                  {L('Open the Staff clock for photos, places and time slips', 'Buka Jam kerja staf untuk gambar, lokasi dan slip masa')} <ArrowRightIcon size={13} aria-hidden="true" />
                </button>
              )}
            </section>

            <aside className="sx-col sx-col-side">
              {seesGuards && (
                <section className="sx-panel" aria-labelledby="sx-guards-h">
                  <header className="sx-panel-head">
                    <h2 id="sx-guards-h">
                      <ShieldWarningIcon size={18} aria-hidden="true" /> {L('Guards at sites', 'Pengawal di tapak')}
                    </h2>
                  </header>
                  <p className="sx-muted sx-small sx-panel-note" data-no-translate>
                    {me.companies.find((c) => c.id === companyId)?.name ?? ''}
                  </p>
                  {!guards ? (
                    <p className="sx-muted sx-small">{L('Guard attendance alerts are not available for this company.', 'Amaran kehadiran pengawal tidak tersedia untuk syarikat ini.')}</p>
                  ) : guardIssues.length === 0 ? (
                    <div className="sx-empty">
                      <span>{L('No guard is alerting right now.', 'Tiada amaran pengawal sekarang.')}</span>
                    </div>
                  ) : (
                    <ul className="sx-kv">
                      {guardIssues.map(([k, n]) => (
                        <li key={k}>
                          <span>{ATTENDANCE_ISSUE_LABEL[k as keyof typeof ATTENDANCE_ISSUE_LABEL] ?? k}</span>
                          <strong className="sx-mono">{n}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button type="button" className="sx-link sx-panel-foot" onClick={() => onScreen('attendance', 'day')}>
                    {L('Open the day sheet', 'Buka helaian hari')} <ArrowRightIcon size={13} aria-hidden="true" />
                  </button>
                </section>
              )}
              <section className="sx-panel sx-todo">
                <header className="sx-panel-head">
                  <h2>{L('How to read this', 'Cara membaca ini')}</h2>
                </header>
                <ul>
                  <li>{L(`Late means the first clock-in was after ${hm(board.hours.start)}.`, `Lewat bermaksud daftar masuk pertama selepas ${hm(board.hours.start)}.`)}</li>
                  <li>{L('Not clocked in yet is not absence. Ask the person first; Prima never cuts pay from it.', 'Belum daftar masuk bukan ketidakhadiran. Tanya orang itu dahulu; Prima tidak memotong gaji kerananya.')}</li>
                  <li>{L('Leave, public holidays and rest days come from approved leave and the holiday list.', 'Cuti, cuti umum dan hari rehat diambil dari cuti yang diluluskan dan senarai cuti umum.')}</li>
                </ul>
              </section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}

function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?'
  );
}

/** Minutes after midnight (or "HH:MM") as HH:MM. */
function hm(v: number | string): string {
  if (typeof v === 'string') return v;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}
