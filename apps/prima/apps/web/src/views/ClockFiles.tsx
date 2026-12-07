import { useState } from 'react';
import {
  CLOCK_DUTY_LABEL,
  CLOCK_NUMBER_LABEL,
  CLOCK_NUMBER_SYSTEMS,
  CLOCK_SOURCE_LABEL,
  KEY_IN_FILE_ACCEPT,
  RULES,
  clockLinesToSend,
  guessClockSource,
  readClockForm,
  type ClockPdfItem,
  type ClockDutyState,
  type ClockNumberEntry,
  type ClockNumberSystem,
  type ClockSource,
} from '@prima/core';
import { api } from '../api';
import type { ClockAiResult } from '../api/types';
import { Help } from '../help';
import { readPaperWords, readPdfItems } from '../paper-words';
import { keepInLibrary } from './Archive';
import { Chip, ErrorNotice, Loading, dateLabel, hhmm, useAction, useLoad } from '../ui';

/**
 * Clocking files (Fauzan, 2 Dec 2026): one upload for GEP, TrackerHero, the thumbprint machine, punch card scans and
 * clocking devices. "Make sure easy to use. Dont add much workflow"; "Use prima or ai more". The person picks the
 * site, the month and the file(s) and presses Upload. The file is read on this phone or computer; Prima finds the
 * guards, dates and times itself and lists only the lines it could not read.
 */

type Site = { id: string; name: string; companyName: string; companyId: string };
type Options = {
  installed: boolean;
  sites: Site[];
  companies: { id: string; name: string }[];
  lastMonth: string;
  sources: { id: ClockSource; label: string }[];
  systems: { id: ClockNumberSystem; label: string }[];
};
type Unknown = { id: string; name: string | null; lines: number };
type UploadResult = {
  id: string;
  stints: number;
  ticks?: number;
  scans: number;
  unread: { line: number; text: string; reason: string }[];
  unreadCount: number;
  numbers: { matched: number; unknown: Unknown[] };
};
type Done = { name: string; r: UploadResult; ai: ClockAiResult | null; library: string };
type Picked = {
  file: File;
  source: ClockSource;
  lines: string[] | null;
  words: string;
  problem: string | null;
  scan: { kind: 'document'; data: string; name: string } | null;
  /** A known GEP or TrackerHero report form, read by the place of each word on the page. */
  items: ClockPdfItem[] | null;
  form: { label: string; note: string | null } | null;
};

/** Reads a known report form for the month picked; the same file is read again when the month changes. */
function withForm(f: Picked, month: string): Picked {
  const form = f.items ? readClockForm(f.items, month, f.file.name) : null;
  if (!form) return f;
  return { ...f, source: form.source, lines: form.lines, form: { label: form.label, note: form.note }, problem: null };
}

const AI_NOTE: Record<ClockAiResult['online'], string> = {
  used: '',
  'not-needed': '',
  off: 'The online reader is not switched on yet.',
  limit: "The online reader has reached this month's limit for your team.",
  failed: 'The online reader could not read it this time.',
};

const STATE_TONE: Record<ClockDutyState, 'ok' | 'warn' | 'crit' | 'info'> = {
  ok: 'ok',
  late: 'warn',
  left_early: 'warn',
  no_out: 'warn',
  no_record: 'crit',
  not_yet: 'info',
};

const dataUrl = (f: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });

async function pick(file: File, month: string): Promise<Picked> {
  const [read, items] = await Promise.all([
    readPaperWords(file),
    /\.pdf$/i.test(file.name) || file.type === 'application/pdf' ? readPdfItems(file).catch(() => null) : null,
  ]);
  const picture = read.kind === 'image' || read.kind === 'pdf';
  const source = guessClockSource(file.name, read.words ?? '', read.kind === 'image');
  const lines = read.words ? clockLinesToSend(read.words) : null;
  // A paper punch card's scan is kept as evidence when it is small enough to keep.
  let scan: Picked['scan'] = null;
  if (picture && /^(image\/(jpeg|png)|application\/pdf)$/.test(file.type) && file.size <= RULES.caseProof.value.maxDocBytes)
    scan = { kind: 'document', data: await dataUrl(file), name: file.name };
  const problem = !read.words
    ? read.problem === 'too-big'
      ? 'The file is too big (over 15 MB).'
      : read.problem === 'old-office'
        ? 'Old Excel (.xls) files cannot be read. Open it in Excel and save as .xlsx or CSV.'
        : 'Prima could not read words in this file. Take a clearer photo or scan.'
    : null;
  return withForm({ file, source, lines, words: read.words ?? '', problem, scan, items, form: null }, month);
}

export function ClockFilesUpload({ onUploaded }: { onUploaded?: (site: { id: string; label: string }, month: string) => void } = {}) {
  const opts = useLoad(() => api.clockFilesAct('options', {}) as Promise<Options>, []);
  const up = useAction();
  const [site, setSite] = useState('');
  const [month, setMonth] = useState('');
  const [files, setFiles] = useState<Picked[]>([]);
  const [reading, setReading] = useState(false);
  const [results, setResults] = useState<Done[]>([]);
  const o = opts.data;
  if (opts.error) return <ErrorNotice error={opts.error} />;
  if (!o) return <Loading what="clocking file upload" />;
  if (!o.sites.length)
    return <div className="muted small">Only the OM covering a site or the company office uploads its clocking files.</div>;
  if (!o.installed)
    return (
      <div className="notice small" data-tone="warn">
        Clocking files are not switched on yet. Ask IT.
      </div>
    );
  const siteId = site || o.sites[0].id;
  const m = month || o.lastMonth;

  return (
    <section className="panel" style={{ padding: 12 }} data-anchor="clock-upload">
      <h2 style={{ marginTop: 0 }}>Upload clocking files</h2>
      <Help className="muted small">
        Any system: GEP, TrackerHero, the thumbprint machine, a photo or scan of the punch cards, or the clocking device report. Excel, CSV,
        PDF or a photo all work, as they come out of the machine. Prima finds each guard by staff number and reads the dates and times
        itself. Upload once a month, by the {RULES.clockFiles.value.dueDay}rd.
      </Help>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
        <select className="select" aria-label="Site" value={siteId} onChange={(e) => setSite(e.target.value)} style={{ maxWidth: 320 }}>
          {o.sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.companyName} · {s.name}
            </option>
          ))}
        </select>
        <input
          className="input"
          type="month"
          aria-label="Month"
          value={m}
          onChange={(e) => {
            setMonth(e.target.value);
            setFiles(files.map((f) => withForm(f, e.target.value)));
          }}
          style={{ maxWidth: 160 }}
        />
        <input
          className="input"
          type="file"
          multiple
          accept={KEY_IN_FILE_ACCEPT}
          aria-label="Clocking files"
          data-clock-file
          onChange={async (e) => {
            const list = [...(e.target.files ?? [])].slice(0, 10);
            setResults([]);
            setReading(true);
            try {
              setFiles(await Promise.all(list.map((f) => pick(f, m))));
            } finally {
              setReading(false);
            }
          }}
        />
      </div>
      {reading && <div className="muted small">Reading the file on this device…</div>}
      {files.map((f, k) => (
        <div key={f.file.name + k} className="row small" style={{ gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
          <span>{f.file.name}</span>
          <select
            className="select"
            aria-label={`Where ${f.file.name} came from`}
            value={f.source}
            onChange={(e) => setFiles(files.map((x, j) => (j === k ? { ...x, source: e.target.value as ClockSource } : x)))}
            style={{ maxWidth: 220 }}
          >
            {o.sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          {f.form && <Chip tone="info">{f.form.label}</Chip>}
          {f.form?.note ? (
            <span className="muted">{f.form.note}</span>
          ) : f.problem ? (
            <Chip tone="crit">{f.problem}</Chip>
          ) : (
            <span className="muted">{f.lines?.length ?? 0} line(s) with times</span>
          )}
        </div>
      ))}
      <button
        className="btn btn-primary btn-sm"
        style={{ marginTop: 8 }}
        disabled={up.busy || reading || !files.some((f) => f.lines?.length)}
        onClick={async () => {
          const done: Done[] = [];
          const st = o.sites.find((x) => x.id === siteId);
          for (const f of files.filter((x) => x.lines?.length)) {
            const r = (await up.run(
              () =>
                api.clockFilesAct('upload', {
                  siteId,
                  month: m,
                  source: f.source,
                  fileName: f.file.name,
                  lines: f.lines,
                  scan: f.scan && f.source === 'punchcard' ? [f.scan] : [],
                }) as Promise<UploadResult>,
              `${f.file.name} uploaded`,
            )) as UploadResult | undefined;
            if (!r) continue;
            // What the rules left goes to the online reader at once (when it is switched on); nothing is asked.
            const ai = r.unreadCount ? await api.clockFilesAi({ fileId: r.id }).catch(() => null) : null;
            // The file itself is kept in the one file library, under the company.
            let library = 'Kept in the file library.';
            try {
              await keepInLibrary(f.file, {
                owner: `company:${st?.companyId ?? ''}`,
                folder: 'operations',
                title: `${CLOCK_SOURCE_LABEL[f.source]} clocking ${st?.name ?? ''} ${m}`,
                words: f.words,
                origin: f.source === 'punchcard' ? 'scan' : 'file',
              });
            } catch (e) {
              library = `Not kept in the file library: ${e instanceof Error ? e.message : 'it could not be saved'}.`;
            }
            done.push({ name: f.file.name, r, ai, library });
          }
          setResults(done);
          if (done.length) {
            setFiles([]);
            if (st) onUploaded?.({ id: st.id, label: st.name }, m);
          }
        }}
      >
        Upload
      </button>
      <ErrorNotice error={up.error} />
      {results.map(({ name, r, ai, library }) => {
        const left = r.unreadCount - (ai?.linesRead ?? 0);
        return (
          <div
            key={name}
            className="notice small"
            data-tone={left > 0 || r.numbers.unknown.length ? 'warn' : 'ok'}
            style={{ marginTop: 8 }}
            data-clock-result
          >
            <strong>{name}:</strong> {r.stints} clocking(s){r.scans ? `, ${r.scans} patrol scan(s)` : ''} kept.
            {r.ticks ? ` ${r.ticks} roster tick(s) kept as the roster only: a tick is not a clocking and counts zero hours.` : ''}
            {r.numbers.matched > 0 && ` Prima matched ${r.numbers.matched} guard number(s) from this system.`}
            {ai?.online === 'used' &&
              ` The online reader read ${ai.linesRead} more line(s)${ai.suggested ? ` and suggests ${ai.suggested} guard number(s): confirm them under Guard numbers` : ''}.`}
            {ai && AI_NOTE[ai.online] && ` ${AI_NOTE[ai.online]}`} {library}
            {r.numbers.unknown.length > 0 && !ai?.suggested && (
              <div>
                {r.numbers.unknown.length} number(s) from this system are not in any guard's numbers file yet (
                {r.numbers.unknown
                  .slice(0, 5)
                  .map((u) => u.id + (u.name ? ` ${u.name}` : ''))
                  .join(', ')}
                ). Add them under Guard numbers and Prima reads those lines again by itself.
              </div>
            )}
            {left > 0 ? <div>{left} line(s) not read yet:</div> : !r.numbers.unknown.length && <div>Every line was read.</div>}
            {left > 0 &&
              r.unread.slice(0, 20).map((x) => (
                <div key={x.line}>
                  Line {x.line}: {x.reason} <span className="muted">({x.text})</span>
                </div>
              ))}
            {left > 20 && <div>… and more.</div>}
          </div>
        );
      })}
    </section>
  );
}

type MonthView = {
  installed: boolean;
  month: string;
  site: { name: string };
  files: {
    id: string;
    source: ClockSource;
    fileName: string;
    by: string;
    at: string;
    stints: number;
    scans: number;
    unread: number;
    scanKept: boolean;
    cleared?: boolean;
  }[];
  totals: {
    duties: number;
    tickedOnly?: number;
    ok: number;
    late: number;
    leftEarly: number;
    noOut: number;
    noRecord: number;
    notYet: number;
    extra: number;
  };
  duties: {
    shiftId: string;
    date: string;
    staffNo: string;
    start: string;
    end: string;
    in: string | null;
    out: string | null;
    source: ClockSource | null;
    state: ClockDutyState;
  }[];
  extra: { staffNo: string; date: string; in: string | null; out: string | null; source: ClockSource }[];
  hours: { staffNo: string; rosteredH: number; clockedH: number; gapH: number; flagged: boolean; jaOtHours: number | null }[];
  patrol: { date: string; scans: number; checkpoints: number }[];
};

/** The month at one site: each duty against the clockings, hours per guard, and patrol rounds by day. */
export function ClockFilesMonth({
  siteId,
  sites,
  initialMonth = '',
}: {
  siteId: string;
  sites: { id: string; label: string }[];
  initialMonth?: string;
}) {
  const [site, setSite] = useState(siteId);
  const [month, setMonth] = useState(initialMonth);
  const v = useLoad(() => api.clockFilesAct('month', { siteId: site, month }) as Promise<MonthView>, [site, month]);
  const d = v.data;
  return (
    <section className="panel" style={{ padding: 12, marginTop: 12 }} data-anchor="clock-month">
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <h2 style={{ margin: 0 }}>Clocking against the roster</h2>
        <select
          className="select"
          aria-label="Site to check"
          value={site}
          onChange={(e) => setSite(e.target.value)}
          style={{ maxWidth: 320 }}
        >
          {sites.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <input
          className="input"
          type="month"
          aria-label="Month to check"
          value={month || d?.month || ''}
          onChange={(e) => setMonth(e.target.value)}
          style={{ maxWidth: 160 }}
        />
      </div>
      {v.error && <ErrorNotice error={v.error} />}
      {!d ? (
        <Loading what="the month" />
      ) : !d.installed ? (
        <div className="muted small">Clocking files are not switched on yet. Ask IT.</div>
      ) : !d.files.length ? (
        <div className="muted small" style={{ marginTop: 8 }}>
          No clocking file for {d.site.name} in {d.month} yet.
        </div>
      ) : (
        <>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            <Chip tone="ok">{d.totals.ok} clocked</Chip>
            <Chip tone={d.totals.noRecord ? 'crit' : 'ok'}>{d.totals.noRecord} no clocking</Chip>
            <Chip tone={d.totals.late ? 'warn' : 'ok'}>{d.totals.late} late</Chip>
            <Chip tone={d.totals.leftEarly ? 'warn' : 'ok'}>{d.totals.leftEarly} left early</Chip>
            <Chip tone={d.totals.noOut ? 'warn' : 'ok'}>{d.totals.noOut} one punch only</Chip>
            {d.totals.extra > 0 && <Chip tone="info">{d.totals.extra} clocked with no duty</Chip>}
            {(d.totals.tickedOnly ?? 0) > 0 && <Chip tone="warn">{d.totals.tickedOnly} ticked on the roster sheet only, zero hours</Chip>}
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>
            Files:{' '}
            {d.files
              .map(
                (f) =>
                  `${CLOCK_SOURCE_LABEL[f.source]} "${f.fileName}" by ${f.by}${f.scanKept ? ' (scan kept)' : ''}${f.cleared ? ' (read lines cleared after 12 months)' : ''}`,
              )
              .join('; ')}
            . Nothing here pays, deducts or disciplines anyone.
          </div>
          {d.duties.length > 0 && (
            <table className="table small" style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  <th>Day</th>
                  <th>Staff no.</th>
                  <th>Duty</th>
                  <th>Clocked</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                {d.duties.map((r) => (
                  <tr key={r.shiftId}>
                    <td>{dateLabel(r.date)}</td>
                    <td>{r.staffNo}</td>
                    <td>
                      {hhmm(r.start)}–{hhmm(r.end)}
                    </td>
                    <td>{r.in || r.out ? `${r.in ? hhmm(r.in) : '?'}–${r.out ? hhmm(r.out) : '?'}` : '—'}</td>
                    <td>
                      <Chip tone={STATE_TONE[r.state]}>{CLOCK_DUTY_LABEL[r.state]}</Chip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {d.hours.some((h) => h.flagged) && (
            <>
              <h3 className="small" style={{ marginBottom: 4 }}>
                Hours apart by more than {RULES.clockFiles.value.hoursGap}
              </h3>
              <table className="table small">
                <thead>
                  <tr>
                    <th>Staff no.</th>
                    <th>Rostered h</th>
                    <th>Clocked h</th>
                    <th>Gap h</th>
                    <th>JA overtime h</th>
                  </tr>
                </thead>
                <tbody>
                  {d.hours
                    .filter((h) => h.flagged)
                    .map((h) => (
                      <tr key={h.staffNo}>
                        <td>{h.staffNo}</td>
                        <td>{h.rosteredH}</td>
                        <td>{h.clockedH}</td>
                        <td>{h.gapH > 0 ? `+${h.gapH}` : h.gapH}</td>
                        <td>{h.jaOtHours ?? '—'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </>
          )}
          {d.patrol.length > 0 && (
            <div className="small" style={{ marginTop: 8 }}>
              <strong>Patrol:</strong> {d.patrol.filter((p) => !p.scans).length} day(s) with duties and no scan.{' '}
              {d.patrol
                .filter((p) => !p.scans)
                .slice(0, 10)
                .map((p) => dateLabel(p.date))
                .join(', ')}
            </div>
          )}
        </>
      )}
    </section>
  );
}

type NumbersView = {
  installed: boolean;
  companyId: string;
  mayEdit: boolean;
  rows: { personId: string; staffNo: string; name: string; numbers: Partial<Record<ClockNumberSystem, ClockNumberEntry>> }[];
  toConfirm: number;
};

const HOW_LABEL = { rule: 'matched by Prima', ai: 'suggested by the online reader', person: 'keyed in' } as const;

/**
 * Each guard's numbers file (Fauzan, 2 Dec 2026: "So each guard need a files of its numbering"): the guard's number in
 * the JA Group app, GEP, TrackerHero, the thumbprint machine, the punch card and the clocking device. Prima fills what
 * it is sure of from every upload; the online reader suggests the rest and a person confirms with one press.
 */
export function ClockNumbersPanel({ companies }: { companies: { id: string; name: string }[] }) {
  const [company, setCompany] = useState(companies[0]?.id ?? '');
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<{ personId: string; system: ClockNumberSystem; value: string } | null>(null);
  const [listSystem, setListSystem] = useState<ClockNumberSystem>('ja');
  const [listNote, setListNote] = useState('');
  const v = useLoad(() => api.clockFilesAct('numbers', { companyId: company }) as Promise<NumbersView>, [company]);
  const act = useAction();
  const d = v.data;
  const waiting = d
    ? d.rows.flatMap((r) =>
        CLOCK_NUMBER_SYSTEMS.filter((sy) => r.numbers[sy] && !r.numbers[sy]!.checked).map((sy) => ({ personId: r.personId, system: sy })),
      )
    : [];
  const shown = d
    ? d.rows.filter(
        (r) =>
          !q ||
          `${r.staffNo} ${r.name} ${Object.values(r.numbers)
            .map((e) => e?.value)
            .join(' ')}`
            .toLowerCase()
            .includes(q.toLowerCase()),
      )
    : [];
  const csv = () => {
    if (!d) return;
    const cell = (x: string) => `"${x.replace(/"/g, '""')}"`;
    const head = ['Prima staff no.', 'Name', ...CLOCK_NUMBER_SYSTEMS.map((sy) => CLOCK_NUMBER_LABEL[sy])].map(cell).join(',');
    const body = d.rows.map((r) =>
      [r.staffNo, r.name, ...CLOCK_NUMBER_SYSTEMS.map((sy) => (r.numbers[sy]?.checked ? r.numbers[sy]!.value : ''))].map(cell).join(','),
    );
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([[head, ...body].join('\r\n')], { type: 'text/csv' }));
    a.download = `guard-numbers-${company}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <section className="panel" style={{ padding: 12, marginTop: 12 }} data-anchor="clock-numbers">
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <h2 style={{ margin: 0 }}>Guard numbers</h2>
        {companies.length > 1 && (
          <select
            className="select"
            aria-label="Company for guard numbers"
            value={company}
            onChange={(e) => setCompany(e.target.value)}
            style={{ maxWidth: 280 }}
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <input
          className="input"
          aria-label="Find a guard"
          placeholder="Find a guard or number"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{ maxWidth: 220 }}
        />
        <button className="btn btn-sm" onClick={csv} disabled={!d?.rows.length}>
          Download
        </button>
      </div>
      <Help className="muted small">
        Each guard's number in the JA Group app, GEP, TrackerHero, the thumbprint machine, the punch card and the clocking device. Prima
        fills the numbers it is sure of (the same number, or the same full name) from every upload; the online reader suggests the rest, and
        Prima uses a suggestion only after you confirm it.
      </Help>
      {v.error && <ErrorNotice error={v.error} />}
      <ErrorNotice error={act.error} />
      {!d ? (
        <Loading what="guard numbers" />
      ) : !d.installed ? (
        <div className="muted small">Clocking files are not switched on yet. Ask IT.</div>
      ) : (
        <>
          {d.mayEdit && (
            <div className="row small" style={{ flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
              {waiting.length > 0 && (
                <>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={act.busy}
                    onClick={() =>
                      act.run(
                        () => api.clockFilesAct('confirmNumbers', { companyId: company, items: waiting }),
                        `${waiting.length} number(s) confirmed`,
                      )
                    }
                  >
                    Confirm all {waiting.length} suggestion(s)
                  </button>
                  <button
                    className="btn btn-sm"
                    disabled={act.busy}
                    onClick={() =>
                      act.run(
                        () => api.clockFilesAct('confirmNumbers', { companyId: company, items: waiting, turnDown: true }),
                        'Suggestions turned down',
                      )
                    }
                  >
                    Turn all down
                  </button>
                </>
              )}
              <span>Add numbers from another system's staff list:</span>
              <select
                className="select"
                aria-label="Staff list from"
                value={listSystem}
                onChange={(e) => setListSystem(e.target.value as ClockNumberSystem)}
                style={{ maxWidth: 200 }}
              >
                {CLOCK_NUMBER_SYSTEMS.map((sy) => (
                  <option key={sy} value={sy}>
                    {CLOCK_NUMBER_LABEL[sy]}
                  </option>
                ))}
              </select>
              <input
                className="input"
                type="file"
                accept={KEY_IN_FILE_ACCEPT}
                aria-label="Staff list file"
                data-number-list
                disabled={act.busy}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setListNote('Reading the list on this device…');
                  const read = await readPaperWords(file).catch(() => null);
                  if (!read?.words) return setListNote('Prima could not read words in this file.');
                  const lines = read.words
                    .split(/\r?\n/)
                    .map((l) => l.trim())
                    .filter((l) => l && /\d/.test(l));
                  const r =
                    (await act.run(
                      () =>
                        api.clockFilesAct('numberList', { companyId: company, system: listSystem, lines }) as Promise<{
                          total: number;
                          known: number;
                          matched: number;
                          unknown: Unknown[];
                          linesRead: number;
                        }>,
                    )) ?? null;
                  if (!r) return setListNote('');
                  const ai = r.unknown.length
                    ? await api.clockFilesAi({ companyId: company, system: listSystem, unknown: r.unknown }).catch(() => null)
                    : null;
                  v.reload();
                  setListNote(
                    `${r.total} number(s) in the list: ${r.known} already known, ${r.matched} matched by Prima` +
                      (ai?.online === 'used' ? `, ${ai.suggested} suggested by the online reader (confirm below)` : '') +
                      (r.unknown.length - (ai?.suggested ?? 0) > 0 ? `, ${r.unknown.length - (ai?.suggested ?? 0)} left to key in.` : '.') +
                      (r.linesRead ? ` ${r.linesRead} clocking line(s) waiting for these numbers were read.` : '') +
                      (ai && AI_NOTE[ai.online] ? ` ${AI_NOTE[ai.online]}` : ''),
                  );
                }}
              />
            </div>
          )}
          {listNote && (
            <div className="notice small" style={{ marginTop: 6 }} data-number-note>
              {listNote}
            </div>
          )}
          {edit && (
            <div className="row small" style={{ flexWrap: 'wrap', gap: 8, marginTop: 6 }} data-number-edit>
              <span>{d.rows.find((r) => r.personId === edit.personId)?.staffNo}</span>
              <select
                className="select"
                aria-label="System"
                value={edit.system}
                onChange={(e) =>
                  setEdit({
                    ...edit,
                    system: e.target.value as ClockNumberSystem,
                    value: d.rows.find((r) => r.personId === edit.personId)?.numbers[e.target.value as ClockNumberSystem]?.value ?? '',
                  })
                }
                style={{ maxWidth: 200 }}
              >
                {CLOCK_NUMBER_SYSTEMS.map((sy) => (
                  <option key={sy} value={sy}>
                    {CLOCK_NUMBER_LABEL[sy]}
                  </option>
                ))}
              </select>
              <input
                className="input"
                aria-label="Number in that system"
                value={edit.value}
                onChange={(e) => setEdit({ ...edit, value: e.target.value })}
                style={{ maxWidth: 160 }}
              />
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy}
                onClick={async () => {
                  if (await act.run(() => api.clockFilesAct('setNumber', edit), 'Number saved')) setEdit(null);
                }}
              >
                Save
              </button>
              <button className="btn btn-sm" onClick={() => setEdit(null)}>
                Close
              </button>
            </div>
          )}
          <table className="table small" style={{ marginTop: 8 }} data-numbers-table>
            <thead>
              <tr>
                <th>Prima no.</th>
                <th>Name</th>
                {CLOCK_NUMBER_SYSTEMS.map((sy) => (
                  <th key={sy}>{CLOCK_NUMBER_LABEL[sy]}</th>
                ))}
                {d.mayEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, q ? 200 : 50).map((r) => (
                <tr key={r.personId}>
                  <td>{r.staffNo}</td>
                  <td>{r.name}</td>
                  {CLOCK_NUMBER_SYSTEMS.map((sy) => {
                    const e = r.numbers[sy];
                    return (
                      <td key={sy} title={e ? `${HOW_LABEL[e.how]} (${e.why}), ${e.by}` : ''}>
                        {!e ? (
                          <span className="muted">—</span>
                        ) : e.checked ? (
                          e.value
                        ) : (
                          <span>
                            {e.value} <Chip tone="warn">AI: check</Chip>
                            {d.mayEdit && (
                              <button
                                className="btn btn-sm"
                                disabled={act.busy}
                                onClick={() =>
                                  act.run(
                                    () =>
                                      api.clockFilesAct('confirmNumbers', {
                                        companyId: company,
                                        items: [{ personId: r.personId, system: sy }],
                                      }),
                                    'Number confirmed',
                                  )
                                }
                              >
                                Confirm
                              </button>
                            )}
                          </span>
                        )}
                      </td>
                    );
                  })}
                  {d.mayEdit && (
                    <td>
                      <button
                        className="btn btn-sm"
                        onClick={() => setEdit({ personId: r.personId, system: 'gep', value: r.numbers.gep?.value ?? '' })}
                      >
                        Change
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length > (q ? 200 : 50) && (
            <div className="muted small">
              Showing {q ? 200 : 50} of {shown.length}. Find a guard to see the rest, or Download the whole list.
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** The Attendance screen's "Clocking files" tab: upload, then the month check for the sites this person may see. */
export function ClockFilesTab({ sites }: { sites: { id: string; label: string }[] }) {
  // After an upload the check below shows that site and month, so the person sees the result at once.
  const [shown, setShown] = useState<{ site: { id: string; label: string }; month: string } | null>(null);
  const list = shown && !sites.some((s) => s.id === shown.site.id) ? [shown.site, ...sites] : sites;
  const opts = useLoad(() => api.clockFilesAct('options', {}) as Promise<Options>, []);
  const companies = opts.data?.companies ?? [];
  return (
    <div>
      <ClockFilesUpload onUploaded={(site, month) => setShown({ site, month })} />
      {list.length > 0 && (
        <ClockFilesMonth
          key={shown ? `${shown.site.id}-${shown.month}` : 'first'}
          siteId={shown?.site.id ?? list[0].id}
          sites={list}
          initialMonth={shown?.month}
        />
      )}
      {companies.length > 0 && <ClockNumbersPanel companies={companies} />}
    </div>
  );
}
