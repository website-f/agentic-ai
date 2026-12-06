import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftIcon, ArrowRightIcon, CheckCircleIcon, FileCsvIcon, FileXlsIcon, SparkleIcon, UploadSimpleIcon, WarningIcon } from '@phosphor-icons/react';
import {
  ATTENDANCE_CHECK_LABEL,
  attendanceFromTable,
  cleanGrid,
  parseCsv,
  readXlsx,
  timesheetDate,
  timesheetDateOrderOf,
  timesheetTime,
  type AttendanceCheckKind,
  type AttendancePreview,
} from '@prima/core';
import { useApp, type ViewName } from '../App';
import { api } from '../api';
import type { AttendanceSaveResult, AttendanceUploadView } from '../api/attendance-reports';
import { RefreshContext } from '../ui';
import {
  ClockImportError,
  guessMapping,
  mappingProblem,
  matchPeople,
  readClockRows,
  toTimesheetGrid,
  type ClockField,
  type ClockLayout,
  type ClockMapping,
  type ClockParsers,
  type ClockRead,
  type PersonMatch,
  type StaffRef,
} from './clock-import';
import { Skeleton, useL } from './shared';

/**
 * P177n (Fitri, 7 Dec 2026: "import the data clock in from another platform freely and flexible"): clock records from
 * any other attendance system, in four steps: choose the file, say which column is which, check who was found, save.
 *
 * Built on the attendance import Prima already has (Attendance > Staff attendance, apps/api attendance-reports): the
 * file is read on this device, turned into Prima's timesheet (systems/clock-import.ts, core attendanceFromTable) and
 * sent as its rows only. The server then checks it again, matches every person to their staff record, shows its own
 * preview and saves only when the person presses Save; who may import is the server's rule (HR, the company manager and
 * the owner). No new server endpoint was needed.
 */

type Step = 'file' | 'columns' | 'check' | 'save';
type Sheet = { name: string; grid: string[][] };

const client = api.attendanceReports;

const PARSERS: ClockParsers = {
  date: (raw, order) => timesheetDate(raw, order),
  // An Excel date-and-time number (46357.3541) carries the time in its fraction.
  time: (raw) => (/^\d{5}\.\d+$/.test(raw.trim()) ? timesheetTime(`0.${raw.trim().split('.')[1]}`) : timesheetTime(raw)),
  order: (values) => timesheetDateOrderOf(values),
};

const FIELDS: { id: ClockField; en: string; ms: string; hintEn: string; hintMs: string; layouts: ClockLayout[] }[] = [
  { id: 'staffNo', en: 'Staff number', ms: 'Nombor pekerja', hintEn: 'Employee or badge number', hintMs: 'Nombor pekerja atau lencana', layouts: ['day', 'punch'] },
  { id: 'name', en: 'Name', ms: 'Nama', hintEn: 'Full name as in the other system', hintMs: 'Nama penuh seperti dalam sistem lain', layouts: ['day', 'punch'] },
  { id: 'email', en: 'Email', ms: 'Emel', hintEn: 'Work email, when there is no number', hintMs: 'Emel kerja, jika tiada nombor', layouts: ['day', 'punch'] },
  { id: 'date', en: 'Date', ms: 'Tarikh', hintEn: 'The working day', hintMs: 'Hari bekerja', layouts: ['day', 'punch'] },
  { id: 'in', en: 'Time in', ms: 'Masa masuk', hintEn: 'First clock-in of the day', hintMs: 'Daftar masuk pertama hari itu', layouts: ['day'] },
  { id: 'out', en: 'Time out', ms: 'Masa keluar', hintEn: 'Last clock-out of the day', hintMs: 'Daftar keluar terakhir hari itu', layouts: ['day'] },
  { id: 'stamp', en: 'Date and time together', ms: 'Tarikh dan masa bersama', hintEn: 'One column like 01/12/2026 08:01', hintMs: 'Satu lajur seperti 01/12/2026 08:01', layouts: ['punch'] },
  { id: 'time', en: 'Clock time', ms: 'Masa jam', hintEn: 'When the date is in its own column', hintMs: 'Jika tarikh dalam lajurnya sendiri', layouts: ['punch'] },
  { id: 'direction', en: 'In or out', ms: 'Masuk atau keluar', hintEn: 'In/Out, C/In, 0/1 (optional)', hintMs: 'Masuk/Keluar, C/In, 0/1 (pilihan)', layouts: ['punch'] },
  { id: 'company', en: 'Company', ms: 'Syarikat', hintEn: 'Only when one file has several', hintMs: 'Hanya jika satu fail ada beberapa', layouts: ['day', 'punch'] },
  { id: 'department', en: 'Department or site', ms: 'Jabatan atau tapak', hintEn: 'Optional', hintMs: 'Pilihan', layouts: ['day', 'punch'] },
];

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** CSV with commas, semicolons or tabs (exports differ by country settings), or every sheet of an Excel workbook. */
async function readFile(file: File): Promise<Sheet[]> {
  if (file.size > 20 * 1024 * 1024) throw new Error('This file is larger than 20 MB. Export one month at a time.');
  if (/\.xlsx$/i.test(file.name)) {
    const sheets = await readXlsx(new Uint8Array(await file.arrayBuffer()), inflateRaw);
    const out = sheets.map((s) => ({ name: s.name, grid: cleanGrid(s.rows) })).filter((s) => s.grid.length > 1);
    if (!out.length) throw new Error('This workbook has no sheet with rows in it.');
    return out;
  }
  if (/\.xls$/i.test(file.name)) throw new Error('This is the old Excel format (.xls). Open it in Excel and save it as .xlsx or .csv, then choose it again.');
  const text = await file.text();
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const count = (c: string) => first.split(c).length - 1;
  const sep = count('\t') > count(',') ? '\t' : count(';') > count(',') ? ';' : ',';
  const grid = sep === ',' ? parseCsv(text) : text.split(/\r?\n/).map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, '')));
  return [{ name: file.name, grid: cleanGrid(grid) }];
}

async function sha256Hex(blob: Blob): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error('The file could not be read from this device.'));
    r.readAsDataURL(blob);
  });
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A clock log from a fingerprint machine, made from the person's own staff list, to try the import with. */
function sampleGrid(staff: StaffRef[], today: string): string[][] {
  // Made-up machine numbers (the other system's own), so the people are found by their exact name.
  const names = staff.slice(0, 6).map((s, i) => [s.staffNo || `M${1001 + i}`, s.name]);
  names.push(['T0991', 'Hafiz Kamarul']);
  const rows: string[][] = [['AC-No.', 'Name', 'Time', 'State']];
  const base = new Date(`${today}T00:00:00Z`);
  for (let back = 3; back >= 1; back--) {
    const d = new Date(base.getTime() - back * 86_400_000);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const day = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
    names.forEach(([no, name], i) => {
      const inMin = 7 * 60 + 45 + ((i * 7 + back * 5) % 50);
      const outMin = 17 * 60 + 5 + ((i * 11 + back * 3) % 70);
      const t = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      rows.push([no, name, `${day} ${t(inMin)}`, 'C/In']);
      if ((i + back) % 5 !== 0) rows.push([no, name, `${day} ${t(outMin)}`, 'C/Out']);
    });
  }
  return rows;
}

export function ClockImport({ onScreen, onBoard }: { onScreen: (v: ViewName, tab?: string) => void; onBoard: () => void }) {
  const { me, companyId, canOpen } = useApp();
  const L = useL();
  const [step, setStep] = useState<Step>('file');
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheetAt, setSheetAt] = useState(0);
  const [mapping, setMapping] = useState<ClockMapping | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [staff, setStaff] = useState<StaffRef[] | null>(null);
  const [canImport, setCanImport] = useState<boolean | null>(client ? null : false);
  const grid = sheets[sheetAt]?.grid ?? [];

  // Who this device can match against: the same lists the person already sees (each call keeps its own server check).
  useEffect(() => {
    let live = true;
    const refs: StaffRef[] = [];
    Promise.all([
      api.staffClockBoard().then((b) => b.rows.forEach((r) => refs.push({ id: r.userId, name: r.name, sub: [r.title, r.company].filter(Boolean).join(' · ') })), () => undefined),
      companyId ? api.guardNames(companyId).then((g) => g.forEach((p) => refs.push({ id: p.id, name: p.name, staffNo: p.staffNo, sub: 'Guard' })), () => undefined) : Promise.resolve(),
      api.staffDirectory().then((d) => d.entries.forEach((e) => refs.push({ id: e.id, name: e.name, email: e.email || null, sub: [e.title, e.orgUnit].filter(Boolean).join(' · ') })), () => undefined),
    ]).then(() => live && setStaff(refs));
    if (client)
      client.overview({}).then(
        (o) => live && setCanImport(!!o.canImport),
        () => live && setCanImport(false),
      );
    return () => {
      live = false;
    };
  }, [companyId]);

  const take = (name: string, list: Sheet[]) => {
    // The sheet with the most rows first.
    const order = [...list].sort((a, b) => b.grid.length - a.grid.length);
    setSheets(order);
    setSheetAt(0);
    setFileName(name);
    setMapping(guessMapping(order[0].grid));
    setStep('columns');
  };
  const onFile = async (file: File) => {
    setFileError(null);
    setReading(true);
    try {
      take(file.name, await readFile(file));
    } catch (e) {
      setFileError(message(e));
    } finally {
      setReading(false);
    }
  };

  const read: { r: ClockRead | null; error: string | null } = useMemo(() => {
    if (!mapping || !grid.length || step === 'file' || step === 'columns') return { r: null, error: null };
    try {
      return { r: readClockRows(grid, mapping, PARSERS), error: null };
    } catch (e) {
      return { r: null, error: e instanceof ClockImportError || e instanceof Error ? e.message : String(e) };
    }
  }, [grid, mapping, step]);
  const people: PersonMatch[] = useMemo(() => (read.r && staff ? matchPeople(read.r.days, staff) : []), [read.r, staff]);

  return (
    <div className="sx-page sx-import">
      <header className="sx-page-head">
        <div>
          <p className="sx-eyebrow">HR · {L('Time and attendance', 'Masa dan kehadiran')}</p>
          <h1 className="sx-display sx-display-sm">{L('Import clock data', 'Import data jam')}</h1>
          <p className="sx-lede">
            {L(
              'Clock records from any other attendance system: a timesheet with one row per person per day, or a clock log from a fingerprint or face machine with one punch per row. Nothing is saved until you press Save.',
              'Rekod jam dari mana-mana sistem kehadiran lain: helaian masa dengan satu baris setiap orang setiap hari, atau log jam dari mesin cap jari atau muka dengan satu rekod setiap baris. Tiada apa disimpan sehingga anda tekan Simpan.',
            )}
          </p>
        </div>
        <div className="sx-head-actions">
          {canOpen?.('staffclock') && (
            <button type="button" className="sx-btn" onClick={onBoard}>
              {L('Who is in today', 'Siapa hadir hari ini')}
            </button>
          )}
        </div>
      </header>

      <ol className="sx-steps" aria-label={L('Steps', 'Langkah')}>
        {(
          [
            ['file', L('Choose the file', 'Pilih fail')],
            ['columns', L('Match the columns', 'Padankan lajur')],
            ['check', L('Check the people', 'Semak orang')],
            ['save', L('Save', 'Simpan')],
          ] as [Step, string][]
        ).map(([id, label], i, all) => {
          const at = all.findIndex(([s]) => s === step);
          const state = i < at ? 'done' : i === at ? 'now' : 'todo';
          return (
            <li key={id} data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
              <span className="sx-step-n">{state === 'done' ? <CheckCircleIcon size={16} weight="fill" aria-hidden="true" /> : i + 1}</span>
              <span>{label}</span>
            </li>
          );
        })}
      </ol>

      {step === 'file' && (
        <FileStep
          reading={reading}
          error={fileError}
          onFile={onFile}
          onSample={staff ? () => take(L('Sample clock log.csv', 'Contoh log jam.csv'), [{ name: 'Sample', grid: sampleGrid(staff, me.now.slice(0, 10)) }]) : undefined}
        />
      )}

      {step === 'columns' && mapping && (
        <ColumnsStep
          fileName={fileName}
          sheets={sheets}
          sheetAt={sheetAt}
          onSheet={(i) => {
            setSheetAt(i);
            setMapping(guessMapping(sheets[i].grid));
          }}
          grid={grid}
          mapping={mapping}
          onMapping={setMapping}
          onBack={() => setStep('file')}
          onNext={() => setStep('check')}
        />
      )}

      {step === 'check' && (
        <CheckStep
          read={read}
          people={people}
          staffLoading={staff === null}
          onBack={() => setStep('columns')}
          onNext={() => setStep('save')}
        />
      )}

      {step === 'save' && read.r && (
        <SaveStep read={read.r} people={people} fileName={fileName} canImport={canImport} onBack={() => setStep('check')} onDone={() => onScreen('attendance', 'reports')} />
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- 1. the file */

function FileStep({ reading, error, onFile, onSample }: { reading: boolean; error: string | null; onFile: (f: File) => void; onSample?: () => void }) {
  const L = useL();
  const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  return (
    <section className="sx-panel">
      <div
        className="sx-drop"
        data-drag={drag || undefined}
        onDragOver={(e) => (e.preventDefault(), setDrag(true))}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files[0];
          if (f) onFile(f);
        }}
      >
        <span className="sx-drop-icons" aria-hidden="true">
          <FileCsvIcon size={28} weight="duotone" />
          <FileXlsIcon size={28} weight="duotone" />
        </span>
        <strong>{L('Drop the export here', 'Letak fail eksport di sini')}</strong>
        <span className="sx-muted">{L('CSV or Excel (.xlsx), up to 20 MB. The file is read on this device; only the clock rows are sent.', 'CSV atau Excel (.xlsx), sehingga 20 MB. Fail dibaca pada peranti ini; hanya baris jam dihantar.')}</span>
        <div className="sx-drop-actions">
          <button type="button" className="sx-btn sx-btn-primary" onClick={() => input.current?.click()} disabled={reading}>
            <UploadSimpleIcon size={16} aria-hidden="true" /> {reading ? L('Reading…', 'Membaca…') : L('Choose a file', 'Pilih fail')}
          </button>
          {onSample && (
            <button type="button" className="sx-btn" onClick={onSample} disabled={reading}>
              <SparkleIcon size={16} aria-hidden="true" /> {L('Try with a sample clock log', 'Cuba dengan contoh log jam')}
            </button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          hidden
          accept=".csv,.txt,.tsv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onFile(f);
            e.target.value = '';
          }}
        />
      </div>
      {error && (
        <div className="sx-state sx-state-inline" role="alert" data-tone="crit">
          <WarningIcon size={18} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      <div className="sx-works-with">
        <span className="sx-label">{L('Works with exports from', 'Boleh guna eksport dari')}</span>
        <span className="sx-muted">
          {L(
            'InfoTech and other timesheet systems, ZKTeco and other fingerprint or face machines, GEP, TrackerHero, Google Sheets and Excel files kept by hand. The column names do not matter: you match them in the next step.',
            'InfoTech dan sistem helaian masa lain, ZKTeco dan mesin cap jari atau muka lain, GEP, TrackerHero, Google Sheets dan fail Excel yang disimpan sendiri. Nama lajur tidak penting: anda padankan dalam langkah seterusnya.',
          )}
        </span>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- 2. the columns */

function ColumnsStep({
  fileName,
  sheets,
  sheetAt,
  onSheet,
  grid,
  mapping,
  onMapping,
  onBack,
  onNext,
}: {
  fileName: string;
  sheets: Sheet[];
  sheetAt: number;
  onSheet: (i: number) => void;
  grid: string[][];
  mapping: ClockMapping;
  onMapping: (m: ClockMapping) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const L = useL();
  const header = grid[mapping.headerRow] ?? [];
  const width = Math.max(header.length, ...grid.slice(mapping.headerRow + 1, mapping.headerRow + 7).map((r) => r.length));
  const sample = grid.slice(mapping.headerRow + 1, mapping.headerRow + 7);
  const problem = mappingProblem(mapping);
  const fieldOfColumn = new Map<number, ClockField>(Object.entries(mapping.columns).map(([f, i]) => [i as number, f as ClockField]));
  const fields = FIELDS.filter((f) => f.layouts.includes(mapping.layout));
  const setCol = (f: ClockField, v: string) => {
    const columns = { ...mapping.columns };
    // A column holds one thing: picking it here frees it elsewhere.
    for (const k of Object.keys(columns) as ClockField[]) if (columns[k] === Number(v)) delete columns[k];
    if (v === '') delete columns[f];
    else columns[f] = Number(v);
    onMapping({ ...mapping, columns });
  };
  const colName = (i: number) => (header[i]?.trim() ? header[i] : `${L('Column', 'Lajur')} ${colLetter(i)}`);
  const sampleOf = (i: number | undefined) => (i === undefined ? '' : (sample.find((r) => String(r[i] ?? '').trim())?.[i] ?? ''));

  return (
    <>
      <section className="sx-panel">
        <header className="sx-panel-head">
          <h2>{L('How is the file laid out?', 'Bagaimana susunan fail?')}</h2>
          <span className="sx-muted sx-small" data-no-translate>
            {fileName}
          </span>
        </header>
        {sheets.length > 1 && (
          <label className="sx-inline-field">
            <span>{L('Sheet', 'Helaian')}</span>
            <select className="sx-select" value={sheetAt} onChange={(e) => onSheet(Number(e.target.value))}>
              {sheets.map((s, i) => (
                <option key={i} value={i}>
                  {s.name} ({s.grid.length} {L('rows', 'baris')})
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="sx-choice-row" role="radiogroup" aria-label={L('Layout', 'Susunan')}>
          {(
            [
              ['day', L('One row per person per day', 'Satu baris setiap orang setiap hari'), L('A timesheet with Time in and Time out columns.', 'Helaian masa dengan lajur Masa masuk dan Masa keluar.')],
              ['punch', L('One clock punch per row', 'Satu rekod jam setiap baris'), L('A log from a clock machine: each in or out is its own row.', 'Log dari mesin jam: setiap masuk atau keluar adalah baris sendiri.')],
            ] as [ClockLayout, string, string][]
          ).map(([id, title, sub]) => (
            <button key={id} type="button" role="radio" aria-checked={mapping.layout === id} className="sx-choice" onClick={() => onMapping({ ...mapping, layout: id })}>
              <span className="sx-radio" aria-hidden="true" />
              <span>
                <strong>{title}</strong>
                <span className="sx-muted sx-small">{sub}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="sx-panel">
        <header className="sx-panel-head">
          <h2>{L('Which column is which?', 'Lajur mana untuk apa?')}</h2>
          <span className="sx-muted sx-small">{L('Prima guessed from the headings. Change any that are wrong.', 'Prima meneka dari tajuk. Tukar mana yang salah.')}</span>
        </header>
        <div className="sx-map">
          {fields.map((f) => {
            const at = mapping.columns[f.id];
            return (
              <label key={f.id} className="sx-map-row" data-set={at !== undefined || undefined}>
                <span className="sx-map-label">
                  <strong>{L(f.en, f.ms)}</strong>
                  <span className="sx-muted sx-small">{L(f.hintEn, f.hintMs)}</span>
                </span>
                <select className="sx-select" value={at === undefined ? '' : String(at)} onChange={(e) => setCol(f.id, e.target.value)}>
                  <option value="">{L('Not in this file', 'Tiada dalam fail ini')}</option>
                  {Array.from({ length: width }, (_, i) => (
                    <option key={i} value={i}>
                      {colName(i)}
                    </option>
                  ))}
                </select>
                <span className="sx-map-sample sx-mono" data-no-translate>
                  {sampleOf(at) || ' '}
                </span>
              </label>
            );
          })}
        </div>
        <div className="sx-map-more">
          <label className="sx-inline-field">
            <span>{L('Headings are on row', 'Tajuk di baris')}</span>
            <select className="sx-select" value={mapping.headerRow} onChange={(e) => onMapping({ ...guessMapping(grid.slice(Number(e.target.value))), headerRow: Number(e.target.value), dateOrder: mapping.dateOrder })}>
              {Array.from({ length: Math.min(20, grid.length) }, (_, i) => (
                <option key={i} value={i}>
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
          <label className="sx-inline-field">
            <span>{L('Dates are written', 'Tarikh ditulis')}</span>
            <select className="sx-select" value={mapping.dateOrder} onChange={(e) => onMapping({ ...mapping, dateOrder: e.target.value as ClockMapping['dateOrder'] })}>
              <option value="auto">{L('Find out from the file', 'Kenal pasti dari fail')}</option>
              <option value="dmy">{L('Day first (31/12/2026)', 'Hari dahulu (31/12/2026)')}</option>
              <option value="mdy">{L('Month first (12/31/2026)', 'Bulan dahulu (12/31/2026)')}</option>
            </select>
          </label>
        </div>
      </section>

      <section className="sx-panel">
        <header className="sx-panel-head">
          <h2>{L('The first rows of the file', 'Baris pertama fail')}</h2>
        </header>
        <div className="sx-table-wrap">
          <table className="sx-table" data-no-translate>
            <thead>
              <tr>
                {Array.from({ length: width }, (_, i) => {
                  const f = fieldOfColumn.get(i);
                  const def = FIELDS.find((x) => x.id === f);
                  return (
                    <th key={i} data-mapped={f ? '' : undefined}>
                      <span>{colName(i)}</span>
                      {def && <span className="sx-tag">{L(def.en, def.ms)}</span>}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sample.map((r, ri) => (
                <tr key={ri}>
                  {Array.from({ length: width }, (_, i) => (
                    <td key={i} data-mapped={fieldOfColumn.has(i) ? '' : undefined}>
                      {r[i] ?? ''}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <StepNav
        back={onBack}
        next={onNext}
        nextLabel={L('Check the people', 'Semak orang')}
        blocked={problem ? L(problem, malayProblem(problem)) : null}
      />
    </>
  );
}

function malayProblem(p: string): string {
  if (p.startsWith('Pick the column with the staff number')) return 'Pilih lajur nombor pekerja, nama atau emel.';
  if (p === 'Pick the Date column.') return 'Pilih lajur Tarikh.';
  if (p.startsWith('Pick the Time in')) return 'Pilih lajur Masa masuk atau Masa keluar.';
  if (p.startsWith('Pick the column with the date')) return 'Pilih lajur tarikh (atau tarikh dan masa).';
  if (p.startsWith('Pick the column with the clock time')) return 'Pilih lajur masa jam.';
  return p;
}

const colLetter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colLetter(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

/* ---------------------------------------------------------------- 3. the people */

function CheckStep({
  read,
  people,
  staffLoading,
  onBack,
  onNext,
}: {
  read: { r: ClockRead | null; error: string | null };
  people: PersonMatch[];
  staffLoading: boolean;
  onBack: () => void;
  onNext: () => void;
}) {
  const L = useL();
  const [only, setOnly] = useState<'all' | 'missing'>('all');
  if (read.error || !read.r)
    return (
      <>
        <div className="sx-state" role="alert" data-tone="warn">
          <strong>{L('The rows could not be read with these columns.', 'Baris tidak dapat dibaca dengan lajur ini.')}</strong>
          <span>{read.error}</span>
        </div>
        <StepNav back={onBack} />
      </>
    );
  const r = read.r;
  const found = people.filter((p) => p.match).length;
  const missing = people.length - found;
  const list = only === 'missing' ? people.filter((p) => !p.match) : people;
  return (
    <>
      <section className="sx-stats" aria-label={L('What was read', 'Apa yang dibaca')}>
        <Stat n={r.people} label={L('people', 'orang')} />
        <Stat n={r.days.length} label={L('person-days', 'hari-orang')} />
        <Stat n={found} label={L('found in Prima', 'dijumpai dalam Prima')} tone="ok" />
        <Stat n={missing} label={L('not found', 'tidak dijumpai')} tone={missing ? 'warn' : undefined} />
        <Stat n={r.skippedCount} label={L('rows left out', 'baris ditinggalkan')} tone={r.skippedCount ? 'warn' : undefined} />
      </section>
      <section className="sx-panel">
        <ul className="sx-notes">
          <li>
            {L('Dates from', 'Tarikh dari')} <strong className="sx-mono">{r.from}</strong> {L('to', 'hingga')} <strong className="sx-mono">{r.to}</strong>,{' '}
            {r.dateOrder === 'dmy' ? L('read day first', 'dibaca hari dahulu') : L('read month first', 'dibaca bulan dahulu')}
            {r.dateOrderAssumed ? L(' (no day above 12 in the file, so day first was assumed: check one date).', ' (tiada hari melebihi 12 dalam fail, jadi hari dahulu diandaikan: semak satu tarikh).') : '.'}
          </li>
          {r.guessedDirection > 0 && (
            <li>
              {L(
                `${r.guessedDirection} punches had no In or Out word: the first of each day is taken as the time in and the last as the time out.`,
                `${r.guessedDirection} rekod tiada perkataan Masuk atau Keluar: yang pertama setiap hari diambil sebagai masa masuk dan yang terakhir sebagai masa keluar.`,
              )}
            </li>
          )}
          <li>
            {L(
              'People are found by staff number, then email, then an exact name that only one record has. Two people with the same name are never guessed. The server matches again before saving.',
              'Orang dicari mengikut nombor pekerja, kemudian emel, kemudian nama tepat yang hanya satu rekod ada. Dua orang dengan nama sama tidak diteka. Pelayan memadankan semula sebelum menyimpan.',
            )}
          </li>
        </ul>
        {r.skippedCount > 0 && (
          <details className="sx-details">
            <summary>{L(`Rows left out (${r.skippedCount})`, `Baris ditinggalkan (${r.skippedCount})`)}</summary>
            <ul>
              {r.skipped.map((s) => (
                <li key={s.row}>
                  <span className="sx-mono">{L('Row', 'Baris')} {s.row}</span>: {s.reason}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      <section className="sx-panel">
        <header className="sx-panel-head sx-panel-head-tools">
          <h2>{L('People in the file', 'Orang dalam fail')}</h2>
          <div className="sx-seg" role="radiogroup" aria-label={L('Show', 'Tunjuk')}>
            <button type="button" role="radio" aria-checked={only === 'all'} onClick={() => setOnly('all')}>
              {L('All', 'Semua')} {people.length}
            </button>
            <button type="button" role="radio" aria-checked={only === 'missing'} onClick={() => setOnly('missing')}>
              {L('Not found', 'Tidak dijumpai')} {missing}
            </button>
          </div>
        </header>
        {staffLoading ? (
          <Skeleton rows={4} />
        ) : (
          <div className="sx-table-wrap">
            <table className="sx-table sx-table-people">
              <thead>
                <tr>
                  <th>{L('In the file', 'Dalam fail')}</th>
                  <th>{L('Days', 'Hari')}</th>
                  <th>{L('Dates', 'Tarikh')}</th>
                  <th>{L('Prima record', 'Rekod Prima')}</th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, 400).map((p) => (
                  <tr key={p.key}>
                    <td data-no-translate>
                      <strong>{p.name || p.email || p.staffNo}</strong>
                      <span className="sx-muted sx-small"> {[p.staffNo, p.email].filter(Boolean).join(' · ')}</span>
                    </td>
                    <td className="sx-mono">{p.days}</td>
                    <td className="sx-mono sx-small">
                      {p.from === p.to ? p.from : `${p.from} to ${p.to}`}
                    </td>
                    <td>
                      {p.match ? (
                        <span className="sx-match">
                          <span className="sx-pill" data-tone="ok">
                            {L('Found', 'Dijumpai')}
                          </span>
                          <span data-no-translate>{p.match.name}</span>
                          <span className="sx-muted sx-small">{L(`by ${p.how}`, `melalui ${p.how === 'staff number' ? 'nombor pekerja' : p.how === 'email' ? 'emel' : 'nama'}`)}</span>
                        </span>
                      ) : (
                        <span className="sx-pill" data-tone="warn">
                          {L('Not found on this device', 'Tidak dijumpai pada peranti ini')}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {missing > 0 && (
          <p className="sx-muted sx-small sx-panel-note">
            {L(
              'Not found here does not stop the import: the server looks in every company you may import for, and anyone it cannot match is listed under Attendance > Staff attendance to match by hand.',
              'Tidak dijumpai di sini tidak menghalang import: pelayan mencari dalam setiap syarikat yang anda boleh import, dan sesiapa yang tidak dapat dipadankan disenaraikan di Kehadiran > Kehadiran staf untuk dipadankan sendiri.',
            )}
          </p>
        )}
      </section>
      <StepNav back={onBack} next={onNext} nextLabel={L('Continue to save', 'Teruskan untuk simpan')} blocked={r.days.length ? null : L('No clock rows were read.', 'Tiada baris jam dibaca.')} />
    </>
  );
}

function Stat({ n, label, tone }: { n: number; label: string; tone?: string }) {
  return (
    <div className="sx-stat" data-tone={tone}>
      <span className="sx-stat-n">{n.toLocaleString('en-MY')}</span>
      <span className="sx-stat-label">{label}</span>
    </div>
  );
}

/* ---------------------------------------------------------------- 4. send, the server's check, save */

type Sent =
  | { at: 'idle' }
  | { at: 'sending'; pct: number; label: string }
  | { at: 'preview'; up: AttendanceUploadView; preview: AttendancePreview; choice: Record<string, string | null>; replace?: string; saving?: boolean; error?: string }
  | { at: 'saved'; result: Extract<AttendanceSaveResult, { saved: true }> }
  | { at: 'failed'; error: string };

function SaveStep({
  read,
  people,
  fileName,
  canImport,
  onBack,
  onDone,
}: {
  read: ClockRead;
  people: PersonMatch[];
  fileName: string;
  canImport: boolean | null;
  onBack: () => void;
  onDone: () => void;
}) {
  const L = useL();
  const { bump } = useContext(RefreshContext);
  const [sent, setSent] = useState<Sent>({ at: 'idle' });
  const timesheet = useMemo(() => {
    try {
      const t = attendanceFromTable(toTimesheetGrid(read.days, people), { title: `Clock import: ${fileName.slice(0, 80)}` });
      return { t, error: null as string | null };
    } catch (e) {
      return { t: null, error: message(e) };
    }
  }, [read, people, fileName]);

  const send = async () => {
    if (!client || !timesheet.t) return;
    try {
      setSent({ at: 'sending', pct: 0, label: L('Sending', 'Menghantar') });
      const file = new File([JSON.stringify(timesheet.t.report)], `${fileName.replace(/\.[a-z0-9]+$/i, '')}.clock.json`, { type: 'application/json' });
      let up = await client.start({ name: fileName, size: file.size, sha256: await sha256Hex(file), kind: 'table' });
      for (let i = 0; i < up.chunks; i++) {
        up = await client.chunk(up.id, i, await base64(file.slice(i * up.chunkBytes, (i + 1) * up.chunkBytes)));
        setSent({ at: 'sending', pct: up.received / Math.max(1, up.size), label: L('Sending', 'Menghantar') });
      }
      up = await client.finish(up.id);
      while (up.status === 'reading') {
        setSent({ at: 'sending', pct: 1, label: L('Prima is checking the rows', 'Prima sedang menyemak baris') });
        await sleep(700);
        up = await client.status(up.id);
      }
      if (up.status !== 'read') throw new Error(up.error ?? 'The rows could not be read.');
      const preview = await client.preview(up.id, {});
      setSent({ at: 'preview', up, preview, choice: {} });
    } catch (e) {
      setSent({ at: 'failed', error: message(e) });
    }
  };
  const choose = async (source: string, id: string | null) => {
    if (sent.at !== 'preview' || !client) return;
    const choice = { ...sent.choice, [source]: id };
    try {
      setSent({ ...sent, choice, preview: await client.preview(sent.up.id, choice) });
    } catch (e) {
      setSent({ ...sent, error: message(e) });
    }
  };
  const save = async (replace: boolean) => {
    if (sent.at !== 'preview' || !client) return;
    setSent({ ...sent, saving: true, error: undefined });
    try {
      const r = await client.save(sent.up.id, sent.choice, replace);
      if (!r.saved) setSent({ ...sent, saving: false, replace: r.needsReplace });
      else {
        setSent({ at: 'saved', result: r });
        bump();
      }
    } catch (e) {
      setSent({ ...sent, saving: false, error: message(e) });
    }
  };
  useEffect(
    () => () => {
      if (sent.at === 'preview' && client) void client.cancel(sent.up.id).catch(() => undefined);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  let body: ReactNode;
  if (timesheet.error) body = <div className="sx-state" role="alert" data-tone="warn"><strong>{L('These rows are not a timesheet Prima can read.', 'Baris ini bukan helaian masa yang Prima boleh baca.')}</strong><span>{timesheet.error}</span></div>;
  else if (!client)
    body = (
      <div className="sx-state" data-tone="info">
        <strong>{L('This test version has no server, so nothing is saved.', 'Versi ujian ini tiada pelayan, jadi tiada apa disimpan.')}</strong>
        <span>
          {L(
            `On the live Prima, Send to Prima sends these ${read.days.length} person-days as a timesheet: the server matches each person, shows its own check, and saves only when you press Save. The import then shows under Attendance > Staff attendance.`,
            `Pada Prima sebenar, Hantar ke Prima menghantar ${read.days.length} hari-orang ini sebagai helaian masa: pelayan memadankan setiap orang, menunjukkan semakannya sendiri, dan menyimpan hanya apabila anda tekan Simpan. Import kemudian dipaparkan di Kehadiran > Kehadiran staf.`,
          )}
        </span>
      </div>
    );
  else if (canImport === null) body = <Skeleton rows={2} />;
  else if (!canImport)
    body = (
      <div className="sx-state" data-tone="info">
        <strong>{L('Your post cannot save attendance imports.', 'Jawatan anda tidak boleh menyimpan import kehadiran.')}</strong>
        <span>{L('HR, the company manager and the owner save them. Send them the file; the check above is what they will see.', 'HR, pengurus syarikat dan pemilik menyimpannya. Hantar fail kepada mereka; semakan di atas adalah apa yang mereka akan lihat.')}</span>
      </div>
    );
  else if (sent.at === 'idle')
    body = (
      <div className="sx-send">
        <p>
          {L(
            `${read.days.length} person-days for ${read.people} people, ${read.from} to ${read.to}. Prima checks the rows and matches each person; you see its check before anything is saved.`,
            `${read.days.length} hari-orang untuk ${read.people} orang, ${read.from} hingga ${read.to}. Prima menyemak baris dan memadankan setiap orang; anda melihat semakannya sebelum apa-apa disimpan.`,
          )}
        </p>
        <button type="button" className="sx-btn sx-btn-primary" onClick={() => void send()}>
          <UploadSimpleIcon size={16} aria-hidden="true" /> {L('Send to Prima for checking', 'Hantar ke Prima untuk semakan')}
        </button>
      </div>
    );
  else if (sent.at === 'sending')
    body = (
      <div className="sx-progress" role="progressbar" aria-valuenow={Math.round(sent.pct * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={sent.label}>
        <span className="sx-bar">
          <span style={{ width: `${Math.round(sent.pct * 100)}%` }} />
        </span>
        <span className="sx-muted sx-small">{sent.label}</span>
      </div>
    );
  else if (sent.at === 'failed')
    body = (
      <div className="sx-state" role="alert" data-tone="crit">
        <strong>{L('Prima could not take this file.', 'Prima tidak dapat menerima fail ini.')}</strong>
        <span>{sent.error}</span>
        <button type="button" className="sx-btn" onClick={() => setSent({ at: 'idle' })}>
          {L('Try again', 'Cuba lagi')}
        </button>
      </div>
    );
  else if (sent.at === 'saved')
    body = (
      <div className="sx-state" data-tone="ok">
        <strong>
          <CheckCircleIcon size={18} weight="fill" aria-hidden="true" /> {L('Saved.', 'Disimpan.')}
        </strong>
        <ul>
          {sent.result.imports.map((i) => (
            <li key={i.id}>
              <span data-no-translate>{i.companyName}</span>: {i.employees} {L('people', 'orang')}, {i.days} {L('days', 'hari')}, {i.matched} {L('matched', 'dipadankan')}
              {i.unmatched ? `, ${i.unmatched} ${L('to match by hand', 'untuk dipadankan sendiri')}` : ''}
              {i.replacedId ? ` (${L('replaced the earlier import', 'menggantikan import terdahulu')})` : ''}
            </li>
          ))}
          {sent.result.skipped.map((s, k) => (
            <li key={`s${k}`} className="sx-muted">
              {s.source}: {s.reason}
            </li>
          ))}
        </ul>
        <button type="button" className="sx-btn sx-btn-primary" onClick={onDone}>
          {L('Open Staff attendance', 'Buka Kehadiran staf')} <ArrowRightIcon size={14} aria-hidden="true" />
        </button>
      </div>
    );
  else {
    const p = sent.preview;
    const warn = (Object.keys(p.checks.counts) as AttendanceCheckKind[]).filter((k) => p.checks.counts[k] > 0);
    body = (
      <div className="sx-server">
        <h3>{L("Prima's check", 'Semakan Prima')}</h3>
        {p.alreadyImported && (
          <div className="sx-state sx-state-inline" data-tone="crit" role="alert">
            <WarningIcon size={18} aria-hidden="true" />
            <span>
              {L(
                `This file is already imported (${p.alreadyImported.companyName}, ${p.alreadyImported.month}, by ${p.alreadyImported.by}). The same file is never imported twice.`,
                `Fail ini sudah diimport (${p.alreadyImported.companyName}, ${p.alreadyImported.month}, oleh ${p.alreadyImported.by}). Fail yang sama tidak diimport dua kali.`,
              )}
            </span>
          </div>
        )}
        <ul className="sx-companies">
          {p.companies.map((c) => (
            <li key={c.source} className="sx-company-row">
              <div>
                <strong data-no-translate>{c.companyName ?? (c.source || L('No company in the file', 'Tiada syarikat dalam fail'))}</strong>
                <span className="sx-muted sx-small">
                  {c.employees} {L('people', 'orang')} · {c.days} {L('days', 'hari')} · {c.matched} {L('matched', 'dipadankan')} · {c.unmatched} {L('not matched', 'tidak dipadankan')}
                </span>
                {c.existing && <span className="sx-pill" data-tone="warn">{L('Already imported for this month', 'Sudah diimport untuk bulan ini')}</span>}
              </div>
              {p.choices.length > 0 && (
                <select className="sx-select" value={c.companyId ?? ''} onChange={(e) => void choose(c.source, e.target.value || null)} aria-label={L('Company for these rows', 'Syarikat untuk baris ini')}>
                  <option value="">{L('Pick the company', 'Pilih syarikat')}</option>
                  {p.choices.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                  {c.companyId && !p.choices.some((x) => x.id === c.companyId) && <option value={c.companyId}>{c.companyName}</option>}
                </select>
              )}
            </li>
          ))}
        </ul>
        {warn.length > 0 && (
          <ul className="sx-notes">
            {warn.map((k) => (
              <li key={k} data-tone={ATTENDANCE_CHECK_LABEL[k].tone}>
                {ATTENDANCE_CHECK_LABEL[k].label}: <strong>{p.checks.counts[k]}</strong>
              </li>
            ))}
          </ul>
        )}
        {sent.error && (
          <p className="sx-error" role="alert">
            {sent.error}
          </p>
        )}
        {sent.replace ? (
          <div className="sx-state" data-tone="warn">
            <strong>{sent.replace}</strong>
            <button type="button" className="sx-btn sx-btn-primary" disabled={sent.saving} onClick={() => void save(true)}>
              {L('Replace the earlier import', 'Gantikan import terdahulu')}
            </button>
          </div>
        ) : (
          <button type="button" className="sx-btn sx-btn-primary" disabled={!p.canSave || sent.saving} onClick={() => void save(false)}>
            {sent.saving ? L('Saving…', 'Menyimpan…') : L('Save import', 'Simpan import')}
          </button>
        )}
        {!p.canSave && <p className="sx-muted sx-small">{L('Pick a company for every group of rows before saving.', 'Pilih syarikat untuk setiap kumpulan baris sebelum menyimpan.')}</p>}
      </div>
    );
  }

  return (
    <>
      <section className="sx-panel">
        <header className="sx-panel-head">
          <h2>{L('Save to Prima', 'Simpan ke Prima')}</h2>
        </header>
        {body}
      </section>
      {sent.at !== 'saved' && <StepNav back={onBack} />}
    </>
  );
}

function StepNav({ back, next, nextLabel, blocked }: { back: () => void; next?: () => void; nextLabel?: string; blocked?: string | null }) {
  const L = useL();
  return (
    <div className="sx-stepnav">
      <button type="button" className="sx-btn" onClick={back}>
        <ArrowLeftIcon size={15} aria-hidden="true" /> {L('Back', 'Kembali')}
      </button>
      <span className="sx-grow" />
      {blocked && <span className="sx-muted sx-small" role="status">{blocked}</span>}
      {next && (
        <button type="button" className="sx-btn sx-btn-primary" onClick={next} disabled={!!blocked}>
          {nextLabel} <ArrowRightIcon size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
