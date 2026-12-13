import { Help } from './help';
import { Suspense, lazy, useEffect, useState, type RefObject } from 'react';
import {
  EXPORT_RULE,
  EXPORT_SENSITIVITY_LABELS,
  RECORD_KINDS,
  SCREEN_TOOLS,
  exportAllowed,
  exportCsv,
  exportPdf,
  exportSensitivity,
  exportXlsx,
  type ExportSheet,
} from '@prima/core';
import { api } from './api';
import { useApp } from './App';
import { useLang } from './i18n';
import { Drawer, ErrorNotice, Loading, useAction, useLoad, useToast } from './ui';
import { GuideCardView } from './views/GuideCard';
import { RecordButton, useRecordKinds } from './views/RecordForm';
import { arrivalTool, selfServiceNow } from './empty-start';

// Upload reads files and runs the import (views/ScreenUpload.tsx); it loads only when someone presses Upload.
const ScreenUpload = lazy(() => import('./views/ScreenUpload'));
// P176: the workflows that pass through a screen (the 199 of the workflow catalogue), loaded when "How to use" opens.
const ScreenWorkflows = lazy(() => import('./sop/WorkflowGuide').then((m) => ({ default: m.ScreenWorkflows })));
// P195: who adds the records on a screen, when "+ Add a record" has nothing for this person.
const WhoAdds = lazy(() => import('./sop/WhoAdds'));

/**
 * Upload, Key in and Download on every screen and tab (Fauzan, 23 Nov 2026: "After we check upload button for all tab
 * or all deparment. Dont have upload, key in , download"). One toolbar above every screen; it adds no authority:
 * - Upload works like Import (Fitri, 24 Nov 2026): a list is read on the device, matched to this screen's records, its
 *   columns and rows checked, sorted and saved through the screen's own import (views/ScreenUpload.tsx). Any other file
 *   is kept in "Old files and data" where the file manager is installed; where it is not, the person is told plainly.
 * - Key in opens the plain record forms this screen holds (keepers only; the server checks again) and points to the
 *   open tab's own forms.
 * - Download gives the open tab as the person sees it, as Excel, CSV or PDF, logged first; sensitive data needs a reason.
 */

type Tool = 'guide' | 'upload' | 'keyin' | 'remove' | 'download';

const L = {
  guide: { ms: 'Cara guna', en: 'How to use' },
  remove: { ms: 'Padam', en: 'Remove' },
  // P176 (Fitri: "i cant see the button to add existing data"): the words say what they are for.
  upload: { ms: 'Muat naik data sedia ada', en: 'Upload existing data' },
  keyin: { ms: '+ Tambah rekod', en: '+ Add a record' },
  download: { ms: 'Muat turun', en: 'Download' },
};

/** Buttons on a tab that key in a record: Add, New, Record, Request and the like. */
/** Buttons on a tab that take something back out: withdraw, cancel, set aside, end, remove and the like. */
export const REMOVE_WORDS =
  /^(withdraw|tarik balik|cancel|batal|set aside|ketepikan|remove|buang|padam|delete|end\b|tamatkan|call off|undo|void|reverse|stop\b|henti)/i;

export const KEY_IN_WORDS =
  /^(\+ ?)?(add|tambah|new|baru|record|rekod|key in|isi|create|cipta|daftar|register|log |raise|request|mohon|submit|hantar|report|lapor)/i;

/** The open tab's name: the selected tab of the first tab bar on the screen. */
export function openTabName(root: HTMLElement | null): string {
  const bar = root?.querySelector('[role=tablist]');
  const sel = bar?.querySelector('[role=tab][aria-selected=true]') as HTMLElement | null;
  return (sel?.innerText ?? sel?.textContent ?? '')
    .replace(/\s+\d+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const skip = (e: Element) => !!e.closest('[data-screen-tools], [data-no-export], .drawer, .scrim, [role=dialog]');
const shown = (e: Element) => (e as HTMLElement).getClientRects().length > 0;

/** An element's own words, without its buttons, inputs and pictures. */
function words(e: Element): string {
  const c = e.cloneNode(true) as Element;
  c.querySelectorAll('button, input, select, textarea, svg, script, style, [data-no-export]').forEach((x) => x.remove());
  return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** Lines an element shows, as laid out on screen, without the words of its buttons and pick lists. */
function lines(e: HTMLElement): string[] {
  const drop = new Set([...e.querySelectorAll('button, select, option')].map((x) => (x.textContent ?? '').trim()).filter(Boolean));
  return (e.innerText ?? e.textContent ?? '')
    .split('\n')
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter((x) => x && !drop.has(x));
}

const heading = (e: Element, fallback: string) => {
  const panel = e.closest('section.panel, .panel, section');
  const h = panel?.querySelector('h2, h3, h4');
  return (h?.textContent ?? '').replace(/\s+/g, ' ').trim() || fallback;
};

/** What the person sees on the open tab: each table, each list, the figure cards; plain text when there is none. */
export function collectScreen(root: HTMLElement): ExportSheet[] {
  const sheets: ExportSheet[] = [];
  let rowsLeft = EXPORT_RULE.maxRows;
  const tables = [...root.querySelectorAll('table')].filter((t) => !skip(t) && shown(t));
  tables.forEach((t, i) => {
    const headRow = t.querySelector('thead tr') ?? t.querySelector('tr');
    const header = headRow ? [...headRow.children].map(words) : [];
    const body = [...t.querySelectorAll('tr')].filter((r) => r !== headRow && !skip(r) && shown(r));
    const rows = body
      .slice(0, rowsLeft)
      .map((r) => [...r.children].map(words))
      .filter((r) => r.some(Boolean));
    rowsLeft -= rows.length;
    sheets.push({ name: heading(t, `Table ${i + 1}`), header, rows });
  });
  const lists = [...root.querySelectorAll('.list')].filter(
    (l) => !skip(l) && shown(l) && !l.closest('table') && !l.parentElement?.closest('.list'),
  );
  lists.forEach((l, i) => {
    const items = [...l.querySelectorAll(':scope > .list-item, :scope > * > .list-item')].filter((x) => shown(x)) as HTMLElement[];
    if (!items.length) return;
    const rows = items
      .slice(0, Math.max(0, rowsLeft))
      .map(lines)
      .filter((r) => r.length);
    rowsLeft -= rows.length;
    const width = Math.max(1, ...rows.map((r) => r.length));
    sheets.push({
      name: heading(l, `List ${i + 1}`),
      header: Array.from({ length: width }, (_, c) => (c === 0 ? 'Item' : `Detail ${c}`)),
      rows,
    });
  });
  const kpis = [...root.querySelectorAll('.kpi')].filter((k) => !skip(k) && shown(k)) as HTMLElement[];
  if (kpis.length) sheets.unshift({ name: 'Summary', header: ['Figure', 'Value', 'Note'], rows: kpis.map((k) => lines(k).slice(0, 3)) });
  if (!sheets.length) {
    const text = [...root.querySelectorAll('section.panel, .panel')].filter(
      (p) => !skip(p) && shown(p) && !p.parentElement?.closest('.panel'),
    ) as HTMLElement[];
    const all = (text.length ? text : [root]).flatMap((p) => lines(p));
    sheets.push({ name: 'Screen', header: ['Text'], rows: all.slice(0, EXPORT_RULE.maxRows).map((x) => [x]) });
  }
  return sheets;
}

const fileStem = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'screen';

export function ScreenTools({ screen, label, contentRef }: { screen: string; label: string; contentRef: RefObject<HTMLDivElement> }) {
  const { me } = useApp();
  const { lang } = useLang();
  const tr = (x: { ms: string; en: string }) => (lang === 'en' ? x.en : lang === 'ms' ? x.ms : `${x.ms} / ${x.en}`);
  const [open, setOpen] = useState<{ tool: Tool; tab: string } | null>(null);
  // P177b: an empty record list's "Upload existing data" and "+ Add a record" (empty-start.tsx) open these same tools.
  useEffect(() => {
    const on = (e: Event) => {
      const tool = (e as CustomEvent<Tool>).detail;
      if (tool === 'guide' || tool === 'upload' || tool === 'keyin') setOpen({ tool, tab: openTabName(contentRef.current) });
    };
    window.addEventListener('prima:screen-tool', on);
    // Asked for on the way here (Home's "Bring in your existing lists"): open it once the screen has drawn.
    const asked = arrivalTool();
    const t = asked
      ? window.setTimeout(() => {
          arrivalTool(true);
          setOpen({ tool: asked, tab: openTabName(contentRef.current) });
        }, 400)
      : 0;
    return () => {
      window.removeEventListener('prima:screen-tool', on);
      window.clearTimeout(t);
    };
  }, [contentRef]);
  // P177b (coordinator, 7 Dec 2026: a staff member signing their own ethics declaration saw "Upload existing data / + Add
  // a record / Remove"): on a person's own screen, someone who keeps none of its records sees only "How to use" and
  // "Download". The screen says so itself when it shows only the person's own part (SelfServiceScreen, empty-start.tsx).
  const [selfSignal, setSelfSignal] = useState(selfServiceNow);
  useEffect(() => {
    const on = (e: Event) => setSelfSignal(!!(e as CustomEvent<boolean>).detail);
    window.addEventListener('prima:self-service', on);
    setSelfSignal(selfServiceNow());
    return () => window.removeEventListener('prima:self-service', on);
  }, [screen]);
  const keptKinds = useRecordKinds();
  const tools = SCREEN_TOOLS[screen];
  const selfOnly = !!tools && (!!tools.self || selfSignal) && !(tools.records ?? []).some((k) => keptKinds.has(k));
  // Guards and site devices keep their short phone screens; integrations have no screens.
  if (!tools || tools.none || me.user.integration || me.user.role === 'guard' || me.user.role === 'site_device') return null;
  const show = (tool: Tool) => setOpen({ tool, tab: openTabName(contentRef.current) });
  // Upstream's button research change 1 (5 Dec 2026) put these tools behind one ? and a ••• menu. The office keeps them
  // as visible buttons (P176, Fitri: "i cant see the button to add existing data"; the screen guides point at them).
  return (
    <div className="screen-tools" data-screen-tools="" role="toolbar" aria-label={tr({ ms: 'Alat skrin', en: 'Screen tools' })}>
      {(selfOnly ? (['guide', 'download'] as const) : (['guide', 'upload', 'keyin', 'remove', 'download'] as const)).map((t) => (
        <button key={t} className="btn btn-sm" data-tool={t} onClick={() => show(t)}>
          {/* P177b: the same round ? as every explanation, so "How to use" lines up with the head's own buttons. */}
          {t === 'guide' && (
            <span className="help-q-mark tool-q" aria-hidden="true">
              ?
            </span>
          )}
          {tr(L[t])}
        </button>
      ))}
      {open?.tool === 'upload' && (
        <Suspense fallback={null}>
          <ScreenUpload
            screen={screen}
            title={`${tr(L.upload)}: ${label}${open.tab ? ` · ${open.tab}` : ''}`}
            contentRef={contentRef}
            onKeyIn={() => setOpen({ tool: 'keyin', tab: open.tab })}
            onClose={() => setOpen(null)}
          />
        </Suspense>
      )}
      {open && open.tool !== 'upload' && (
        <Drawer title={`${tr(L[open.tool])}: ${label}${open.tab ? ` · ${open.tab}` : ''}`} onClose={() => setOpen(null)}>
          {open.tool === 'guide' && <GuidePanel screen={screen} tr={tr} />}
          {open.tool === 'remove' && <RemovePanel screen={screen} tr={tr} contentRef={contentRef} onClose={() => setOpen(null)} />}
          {open.tool === 'keyin' && <KeyInPanel screen={screen} tr={tr} contentRef={contentRef} onClose={() => setOpen(null)} />}
          {open.tool === 'download' && <DownloadPanel screen={screen} label={label} tab={open.tab} tr={tr} contentRef={contentRef} />}
        </Drawer>
      )}
    </div>
  );
}

type Tr = (x: { ms: string; en: string }) => string;

/** The open tab's own buttons whose words match, once each, as they stand on the screen. */
function tabButtons(contentRef: RefObject<HTMLDivElement>, words: RegExp): HTMLButtonElement[] {
  const seen = new Set<string>();
  return [...(contentRef.current?.querySelectorAll('button') ?? [])].filter((b) => {
    const k = (b.innerText ?? b.textContent ?? '').trim();
    if (skip(b) || !shown(b) || b.disabled || !words.test(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * ? Cara guna / How to use (Fauzan, 29 Nov 2026: "make sure staff can understand and use the system"): what this screen
 * is for and who it is for, then the person's own task cards for it (what to key in, where the paper is, what happens
 * after Save). The same role-scoped cards as the guide; nothing here grants anything.
 */
function GuidePanel({ screen, tr }: { screen: string; tr: Tr }) {
  const { lang } = useLang();
  const { data, error } = useLoad(() => api.org.guide(), []);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="the guide" />;
  const say = (t: { bm: string; en: string }) => (lang === 'en' ? t.en : lang === 'ms' ? t.bm : `${t.bm} / ${t.en}`);
  const card = data.cards.find((c) => c.id === `screen.${screen}`);
  const tasks = data.cards.filter((c) => !c.id.startsWith('screen.') && c.screen.view === screen);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-guide-panel="">
      {card ? (
        <div className="card small" style={{ padding: 10 }}>
          <div>
            <strong>{tr({ ms: 'Untuk apa: ', en: 'What it is for: ' })}</strong>
            {say(card.purpose)}
          </div>
          <div>
            <strong>{tr({ ms: 'Untuk siapa: ', en: 'Who it is for: ' })}</strong>
            {say(card.who)}
          </div>
        </div>
      ) : null}
      <Suspense fallback={<Loading what="the workflows" />}>
        <ScreenWorkflows screen={screen} />
      </Suspense>
      <div className="small">
        <strong>{tr({ ms: 'Butang di atas setiap skrin', en: 'The buttons above every screen' })}</strong>
        <ul style={{ margin: '4px 0 0 18px' }}>
          <li>
            {tr({
              ms: 'Muat naik data sedia ada: simpan fail (PDF, gambar, Excel, CSV dan lain-lain) untuk unit anda.',
              en: 'Upload existing data: bring in an Excel or CSV list you already have (it is checked and matched to this screen first), or keep a file (PDF, photo) for your unit.',
            })}
          </li>
          <li>
            {tr({
              ms: 'Tambah rekod: buka borang untuk menambah atau membetulkan rekod di skrin ini.',
              en: 'Add a record: open the forms to add or correct a record on this screen, one at a time.',
            })}
          </li>
          <li>
            {tr({
              ms: 'Padam: keluarkan rekod atau fail yang tersalah masuk, dengan sebab. Ia kekal dalam rekod dan boleh dikembalikan.',
              en: 'Remove: take out a record or file put in by mistake, with a reason. It stays on record and can be put back.',
            })}
          </li>
          <li>
            {tr({
              ms: 'Muat turun: ambil apa yang anda lihat sebagai Excel, CSV atau PDF.',
              en: 'Download: take what you see as Excel, CSV or PDF.',
            })}
          </li>
        </ul>
      </div>
      {tasks.length > 0 && (
        <div>
          <h3 className="small">
            {tr({ ms: `Tugas anda di skrin ini (${tasks.length})`, en: `Your tasks on this screen (${tasks.length})` })}
          </h3>
          <div className="list">
            {tasks.map((c) => (
              <GuideCardView key={c.id} card={c} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Padam / Remove (Fauzan, 29 Nov 2026: "Must be a way to key in or delete upload or download"; decision card "Take out of
 * lists, keep on record"). The open tab's own Withdraw, Cancel and End buttons; the records this person keeps on this
 * screen, to take one out that was keyed in by mistake (with a reason, kept on record, can be put back); and files they
 * uploaded, to set aside. Approved, paid or signed work is reversed with its own step, never removed.
 */
function RemovePanel({
  screen,
  tr,
  contentRef,
  onClose,
}: {
  screen: string;
  tr: Tr;
  contentRef: RefObject<HTMLDivElement>;
  onClose: () => void;
}) {
  const own = tabButtons(contentRef, REMOVE_WORDS);
  const { data, error, reload } = useLoad(() => api.removePanel(screen), [screen]);
  const files = useLoad(() => api.archive({ status: 'mine', page: 0 }).catch(() => null), []);
  const act = useAction();
  const [pick, setPick] = useState<{ kind: string; id: string; label: string; back: boolean } | null>(null);
  const [reason, setReason] = useState('');
  // Button research change 6 (5 Dec 2026): a record just taken out can be put back with one tap for 8 seconds.
  const [undo, setUndo] = useState<{ kind: string; id: string; label: string; reason: string } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 8000);
    return () => window.clearTimeout(t);
  }, [undo]);
  const min = data?.reasonMinChars ?? 10;
  const folder = SCREEN_TOOLS[screen]?.folder;
  const myFiles = (
    (files.data && 'files' in files.data ? files.data.files : []) as {
      id: string;
      title?: string | null;
      fileName: string;
      folder: string;
      status: string;
      mayEdit: boolean;
    }[]
  ).filter((f) => f.status === 'filed' && f.mayEdit && f.folder === folder);
  const go = async () => {
    if (!pick) return;
    const done = await act.run(
      () =>
        pick.kind === 'file'
          ? api.archiveSetAside(pick.id, reason)
          : pick.back
            ? api.restoreRecord(pick.kind, pick.id, reason)
            : api.removeRecord(pick.kind, pick.id, reason),
      pick.back
        ? tr({ ms: 'Dikembalikan.', en: 'Put back.' })
        : tr({ ms: 'Dikeluarkan. Ia kekal dalam rekod.', en: 'Taken out. It stays on record.' }),
    );
    if (done !== undefined) {
      if (pick.kind !== 'file' && !pick.back) setUndo({ kind: pick.kind, id: pick.id, label: pick.label, reason });
      setPick(null);
      setReason('');
      reload();
      files.reload();
    }
  };
  const putBack = async () => {
    if (!undo) return;
    const u = undo;
    setUndo(null);
    const done = await act.run(
      () => api.restoreRecord(u.kind, u.id, `Undone straight after taking out: ${u.reason}`),
      tr({ ms: 'Dikembalikan.', en: 'Put back.' }),
    );
    if (done !== undefined) reload();
  };
  const groups = data?.groups ?? [];
  const anything = own.length || groups.some((g) => g.rows.length || g.removed.length || g.why) || myFiles.length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-remove-panel="">
      {undo && (
        <div className="undo-bar" role="status" data-undo-bar="">
          <span>{tr({ ms: `Dikeluarkan: ${undo.label}`, en: `Taken out: ${undo.label}` })}</span>
          <button type="button" data-undo="" onClick={() => void putBack()}>
            {tr({ ms: 'Buat asal', en: 'Undo' })}
          </button>
        </div>
      )}
      <Help className="muted small">
        {tr({
          ms: 'Rekod yang tersalah masuk dikeluarkan dari senarai dengan sebab. Ia tidak dihapuskan: siapa, bila dan kenapa kekal dalam jejak audit, dan ia boleh dikembalikan. Rekod yang digunakan di tempat lain, atau kerja yang sudah diluluskan, dibayar atau ditandatangani, diubah atau dibatalkan melalui langkahnya sendiri.',
          en: 'A record keyed in by mistake is taken out of the lists with a reason. It is not erased: who, when and why stay in the audit trail, and it can be put back. A record used elsewhere, or work already approved, paid or signed, is changed or cancelled through its own step.',
        })}
      </Help>
      {own.length > 0 && (
        <div>
          <h3 className="small">{tr({ ms: 'Butang pada tab ini', en: 'Buttons on this tab' })}</h3>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {own.map((b, i) => (
              <button
                key={i}
                className="btn btn-sm"
                onClick={() => {
                  onClose();
                  b.scrollIntoView({ block: 'center' });
                  b.click();
                }}
              >
                {(b.innerText ?? '').trim()}
              </button>
            ))}
          </div>
        </div>
      )}
      {error && <ErrorNotice error={error} />}
      {!data && !error && <Loading what="your records" />}
      {data && groups.some((g) => !g.why) && (
        <p className="small muted" data-remove-fresh="">
          {tr({
            ms: `Hanya rekod yang anda isi dalam ${data.freshDays} hari lepas, masih di langkah pertama dan tidak digunakan di tempat lain, boleh dikeluarkan. Rekod aktif dibetulkan atau ditutup di skrinnya sendiri.`,
            en: `Only records keyed in during the last ${data.freshDays} days, still at their first step and used nowhere else, can be taken out. Active records are corrected or closed on their own screen.`,
          })}
        </p>
      )}
      {groups.map((g) => (
        <div key={g.kind}>
          <h3 className="small">{g.label}</h3>
          {g.why && <p className="small muted">{g.why}</p>}
          {!g.why && !g.rows.length && !g.removed.length && (
            <p className="small muted">{tr({ ms: 'Tiada rekod baru untuk dikeluarkan.', en: 'No new records to take out.' })}</p>
          )}
          {g.rows.length > 0 && (
            <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {g.rows.map((r) => (
                <li
                  key={r.id}
                  className="row"
                  style={{
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 6,
                    flexWrap: 'nowrap',
                    borderBottom: '1px solid var(--line, #e5e5e5)',
                    padding: '2px 0',
                  }}
                >
                  <span className="small" style={{ flex: 1, minWidth: 0 }}>
                    {r.label}
                  </span>
                  <button
                    data-no-confirm
                    className="btn btn-sm btn-ghost"
                    onClick={() => setPick({ kind: g.kind, id: r.id, label: r.label, back: false })}
                  >
                    {tr({ ms: 'Keluarkan', en: 'Take out' })}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {g.removed.length > 0 && (
            <details>
              <summary className="small">
                {tr({ ms: `Sudah dikeluarkan (${g.removed.length})`, en: `Taken out (${g.removed.length})` })}
              </summary>
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {g.removed.map((r) => (
                  <li
                    key={r.id}
                    className="row"
                    style={{
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 6,
                      flexWrap: 'nowrap',
                      borderBottom: '1px solid var(--line, #e5e5e5)',
                      padding: '2px 0',
                    }}
                  >
                    <span className="small" style={{ flex: 1, minWidth: 0 }}>
                      {r.label}{' '}
                      <span className="muted">
                        ({r.by}, {r.at.slice(0, 10)}: {r.reason})
                      </span>
                    </span>
                    <button
                      className="btn btn-sm btn-ghost"
                      onClick={() => setPick({ kind: g.kind, id: r.id, label: r.label, back: true })}
                    >
                      {tr({ ms: 'Kembalikan', en: 'Put back' })}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      ))}
      {myFiles.length > 0 && (
        <div>
          <h3 className="small">{tr({ ms: 'Fail yang anda muat naik ke folder ini', en: 'Files you uploaded to this folder' })}</h3>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
            {myFiles.slice(0, 20).map((f) => (
              <li
                key={f.id}
                className="row"
                style={{
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 6,
                  flexWrap: 'nowrap',
                  borderBottom: '1px solid var(--line, #e5e5e5)',
                  padding: '2px 0',
                }}
              >
                <span className="small" style={{ flex: 1, minWidth: 0 }}>
                  {f.title || f.fileName}
                </span>
                <button
                  className="btn btn-sm btn-ghost"
                  onClick={() => setPick({ kind: 'file', id: f.id, label: f.title || f.fileName, back: false })}
                >
                  {tr({ ms: 'Ketepikan', en: 'Set aside' })}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {data && !anything && (
        <p className="small" role="status">
          {tr({
            ms: 'Tiada apa untuk anda keluarkan di tab ini. Kerja di sini dibetulkan atau dibatalkan melalui langkahnya sendiri, atau oleh pemiliknya.',
            en: 'Nothing for you to take out on this tab. Work here is corrected or cancelled through its own steps, or by its owner.',
          })}
        </p>
      )}
      {pick && (
        <div className="card small" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong>
            {pick.back
              ? tr({ ms: 'Kembalikan: ', en: 'Put back: ' })
              : pick.kind === 'file'
                ? tr({ ms: 'Ketepikan: ', en: 'Set aside: ' })
                : tr({ ms: 'Keluarkan: ', en: 'Take out: ' })}
            {pick.label}
          </strong>
          <label className="field">
            <span className="label">{tr({ ms: `Sebab (sekurang-kurangnya ${min} huruf)`, en: `Reason (at least ${min} letters)` })}</span>
            <textarea
              className="input"
              rows={2}
              maxLength={300}
              aria-label="Reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy || reason.trim().length < (pick.kind === 'file' ? 5 : min)}
              onClick={() => void go()}
            >
              {tr({ ms: 'Sahkan', en: 'Confirm' })}
            </button>
            <button className="btn btn-sm btn-ghost" onClick={() => setPick(null)}>
              {tr({ ms: 'Batal', en: 'Back' })}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function KeyInPanel({
  screen,
  tr,
  contentRef,
  onClose,
}: {
  screen: string;
  tr: Tr;
  contentRef: RefObject<HTMLDivElement>;
  onClose: () => void;
}) {
  const kinds = useRecordKinds();
  const { companyId } = useApp();
  const tools = SCREEN_TOOLS[screen];
  const mine = (tools.records ?? []).filter((k) => kinds.has(k));
  // The open tab's own forms: its Add, New, Record and Request buttons, as they stand.
  const own = [...(contentRef.current?.querySelectorAll('button') ?? [])].filter(
    (b) =>
      !skip(b) &&
      shown(b) &&
      !b.disabled &&
      KEY_IN_WORDS.test((b.innerText ?? b.textContent ?? '').trim()) &&
      !/report a problem/i.test(b.innerText),
  );
  const seen = new Set<string>();
  const ownUnique = own.filter((b) => {
    const k = (b.innerText ?? '').trim();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {mine.length > 0 && (
        <div>
          <h3 className="small">{tr({ ms: 'Rekod yang anda simpan di skrin ini', en: 'Records you keep on this screen' })}</h3>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {mine.map((k) => (
              <RecordButton key={k} kind={k} companyId={companyId || null} label={`+ ${RECORD_KINDS[k].label}`} />
            ))}
          </div>
        </div>
      )}
      {ownUnique.length > 0 && (
        <div>
          <h3 className="small">{tr({ ms: 'Borang pada tab ini', en: 'Forms on this tab' })}</h3>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {ownUnique.map((b, i) => (
              <button
                key={i}
                className="btn btn-sm"
                onClick={() => {
                  onClose();
                  b.scrollIntoView({ block: 'center' });
                  b.click();
                }}
              >
                {(b.innerText ?? '').trim()}
              </button>
            ))}
          </div>
        </div>
      )}
      {!mine.length && !ownUnique.length && (
        <>
          <p className="small" role="status">
            {tools.readOnly ??
              tr({
                ms: 'Tiada apa untuk anda isi pada tab ini. Kerja tab ini dibuat oleh orang lain, atau dari skrin lain.',
                en: 'Nothing for you to key in on this tab. Its work is done by others, or from another screen.',
              })}
          </p>
          <Suspense fallback={null}>
            <WhoAdds
              screen={screen}
              onGuide={() => {
                onClose();
                window.setTimeout(() => window.dispatchEvent(new CustomEvent('prima:screen-tool', { detail: 'guide' })), 50);
              }}
            />
          </Suspense>
        </>
      )}
    </div>
  );
}

function DownloadPanel({
  screen,
  label,
  tab,
  tr,
  contentRef,
}: {
  screen: string;
  label: string;
  tab: string;
  tr: Tr;
  contentRef: RefObject<HTMLDivElement>;
}) {
  const { me, companyId } = useApp();
  // Not useAction: a download changes nothing, so the screen is not reloaded (that would reset the open tab).
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const [reason, setReason] = useState('');
  const sensitivity = exportSensitivity(screen, tab);
  if (!exportAllowed(me.user, screen, tab))
    return (
      <p className="small" role="status">
        {tr({
          ms: 'Senarai aduan (speak up) hanya dimuat turun oleh pengendali aduan.',
          en: 'Speak-up lists are downloaded only by the people who handle speak-up reports.',
        })}
      </p>
    );
  const root = contentRef.current;
  const preview = root ? collectScreen(root) : [];
  const rows = preview.reduce((a, s) => a + s.rows.length, 0);
  const needReason = !!sensitivity && reason.trim().length < EXPORT_RULE.reasonMinChars;

  const take = async (format: 'xlsx' | 'csv' | 'pdf') => {
    const now = contentRef.current;
    if (!now) return;
    const sheets = collectScreen(now);
    const count = sheets.reduce((a, s) => a + s.rows.length, 0);
    if (busy) return;
    setBusy(true);
    setError(null);
    let done: Awaited<ReturnType<typeof api.exportLog>>;
    try {
      done = await api.exportLog({ screen, tab, format, rows: count, reason, companyId });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    } finally {
      setBusy(false);
    }
    const stamp = { title: `${label}${tab ? ` · ${tab}` : ''}`, ref: done.ref, at: done.at, by: done.by, sensitivity: done.sensitivity };
    const bytes = format === 'xlsx' ? exportXlsx(sheets, stamp) : format === 'csv' ? exportCsv(sheets) : exportPdf(sheets, stamp);
    const type =
      format === 'xlsx'
        ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        : format === 'csv'
          ? 'text/csv;charset=utf-8'
          : 'application/pdf';
    const blob = new Blob([bytes as BlobPart], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    // The CSV carries no stamp lines (another system reads it), so its log reference is in the file name.
    a.download = `${fileStem(label)}${tab ? `-${fileStem(tab)}` : ''}-${done.at.slice(0, 10)}${format === 'csv' ? `-${done.ref}` : ''}.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast(tr({ ms: `Dimuat turun dan direkodkan (${done.ref}).`, en: `Downloaded and logged (${done.ref}).` }));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <p className="muted small">
        {tr({
          ms: `Muat turun apa yang anda lihat pada tab ini: ${preview.length} jadual atau senarai, ${rows} baris. Setiap muat turun direkodkan dengan nama anda dan masa.`,
          en: `Download what you see on this tab: ${preview.length} table${preview.length === 1 ? '' : 's'} or list${preview.length === 1 ? '' : 's'}, ${rows} row${rows === 1 ? '' : 's'}. Every download is logged with your name and the time.`,
        })}
      </p>
      {sensitivity && (
        <label className="field">
          <span className="label">
            {tr({
              ms: `Data sulit (${EXPORT_SENSITIVITY_LABELS[sensitivity].bm}). Kenapa anda perlukannya?`,
              en: `Confidential data (${EXPORT_SENSITIVITY_LABELS[sensitivity].en}). Why do you need it?`,
            })}
          </span>
          <textarea
            className="input"
            rows={2}
            maxLength={300}
            aria-label="Reason for the download"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      )}
      {error && <ErrorNotice error={error} />}
      <div className="row" style={{ gap: 6 }}>
        <button className="btn btn-sm btn-primary" disabled={busy || needReason} onClick={() => void take('xlsx')}>
          Excel
        </button>
        <button className="btn btn-sm" disabled={busy || needReason} onClick={() => void take('csv')}>
          CSV
        </button>
        <button className="btn btn-sm" disabled={busy || needReason} onClick={() => void take('pdf')}>
          PDF
        </button>
      </div>
    </div>
  );
}
