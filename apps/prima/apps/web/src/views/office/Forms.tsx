/**
 * P153 (owner, 30 Nov 2026: "move library from agentic to prima, same with form and reports, all in prima ... like
 * inside prima directly"): the office's Forms, drawn by Prima. Claims, advances, monthly records and requests: download
 * the blank, hand back the filled one (with receipts) before the deadline, or ask an AI worker to fill it in. Managers
 * (forms.manage) add ready-made forms or their own, set when each round opens and closes, archive them and see who
 * handed in, accepting or returning each one.
 *
 * Calls the office directly (api/office-forms.ts); files stay in the office's file store. The office checks every
 * permission again (routers/forms.py): this screen only hides what it would refuse.
 *
 * P154 (the office's own Forms page is gone; everything it did is here): the tab is in the address (#forms/all,
 * #forms/archived), a link to an archived form opens Archived, "Ask AI to fill it" ends on what happened with a way to
 * follow the AI's work, several ready-made forms can be added in one go, the phone's Back closes "Who handed in", and
 * the office's limits (20 files to hand in, 10 to attach for the AI) are said before the office refuses.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  ArchiveIcon,
  ArrowCounterClockwiseIcon,
  ArrowLeftIcon,
  ArrowSquareOutIcon,
  CalendarBlankIcon,
  CheckCircleIcon,
  ClipboardTextIcon,
  CloudArrowUpIcon,
  DotsThreeIcon,
  DownloadSimpleIcon,
  FileIcon,
  FileXlsIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  SparkleIcon,
  UsersThreeIcon,
  XIcon,
} from '@phosphor-icons/react';
import { office, type OfficeCompany, type OfficeMe } from '../../api/office';
import {
  FORM_KINDS,
  formUrgency,
  needsMe,
  officeForms,
  uploadFile,
  type AskResult,
  type CompanyForm,
  type FormFile,
  type FormKind,
  type FormRound,
  type FormSchedule,
  type FormState,
  type HandState,
} from '../../api/office-forms';
import { DataTable, type DtColumn, type DtFilter } from '../../DataTable';
import { Empty, PageHead, Search, Stat, Stats } from '../../kit';
import { Select } from '../../SearchSelect';
import { Chip, Drawer, ErrorNotice, Loading, useAction, useLoad, useToast, type Tone } from '../../ui';
import { splitHash } from '../../App';
import { useBackClose } from '../../back-close';
import { ConfirmDialog, Field, openOffice, when } from './shared';
import { FromLibraryPanel } from './library/FromLibraryPanel';
import { libraryTopics } from '../../api/office-library-topics';
import '../../styles/office-forms.css';

// ---------- Words ----------

const STATE: Record<FormState, { label: string; tone: Tone }> = {
  accepted: { label: 'Accepted', tone: 'ok' },
  submitted: { label: 'Handed in', tone: 'ok' },
  returned: { label: 'Returned to fix', tone: 'crit' },
  draft: { label: 'AI draft to check', tone: 'info' },
  upcoming: { label: 'Not open yet', tone: 'neutral' },
  open: { label: 'Open', tone: 'info' },
  due_soon: { label: 'Due soon', tone: 'warn' },
  late: { label: 'Overdue', tone: 'crit' },
  anytime: { label: 'When needed', tone: 'neutral' },
};

const PERSON: Record<HandState, { label: string; tone: Tone }> = {
  missing: { label: 'Not yet', tone: 'neutral' },
  draft: { label: 'Not yet', tone: 'neutral' },
  late: { label: 'Overdue', tone: 'crit' },
  submitted: { label: 'Handed in', tone: 'info' },
  returned: { label: 'Returned to fix', tone: 'crit' },
  accepted: { label: 'Accepted', tone: 'ok' },
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-11-15" -> "15 Nov". */
function day(iso: string | null | undefined): string {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  return m ? `${Number(m[3])} ${SHORT[Number(m[2]) - 1]}` : '';
}

/** "2026-10" -> "October 2026"; "2026" stays; a once-off round's own date ("2026-11-03-1") -> "3 Nov 2026". */
function periodText(p: string | null | undefined): string {
  if (!p) return '';
  const m = /^(\d{4})-(\d{2})$/.exec(p);
  if (m) return `${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
  const d = /^(\d{4})-(\d{2})-(\d{2})-\d+$/.exec(p);
  if (d) return `${Number(d[3])} ${SHORT[Number(d[2]) - 1]} ${d[1]}`;
  if (p === 'once' || p === 'anytime') return '';
  return p;
}

function ordinal(n: number | undefined): string {
  const v = n ?? 1;
  const s = v % 100 >= 11 && v % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][v % 10] ?? 'th');
  return `${v}${s}`;
}

function scheduleText(s: FormSchedule): string {
  if (s.every === 'month') {
    return (s.to_day ?? 15) < (s.from_day ?? 1)
      ? `Every month, from the ${ordinal(s.from_day)} to the ${ordinal(s.to_day)} of the next month`
      : `Every month, ${ordinal(s.from_day)} to ${ordinal(s.to_day)}`;
  }
  if (s.every === 'year') return `Every year in ${MONTHS[(s.month ?? 12) - 1]}, ${ordinal(s.from_day)} to ${ordinal(s.to_day)}`;
  if (s.every === 'once') return s.due_on ? `Once, by ${day(s.due_on)}` : 'Once';
  return 'Whenever needed';
}

/** Whole days from today (this device's date) to an ISO date; negative: already past. */
function daysTo(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return 0;
  const now = new Date();
  return Math.round((Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
}

function fileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const isSheet = (name: string | undefined) => !!name && /\.xls[xm]?$/i.test(name);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The office's own limits (routers/forms.py SubmitIn and AskIn). */
const MAX_HAND_IN_FILES = 20;
const MAX_ASK_FILES = 10;

// ---------- The screen ----------

type Tab = 'todo' | 'all' | 'archived';
const TABS: readonly Tab[] = ['todo', 'all', 'archived'];
const isTab = (v: string | undefined): v is Tab => !!v && (TABS as readonly string[]).includes(v);

/** Writes the tab into the address (#forms/all) without a new history step, keeping any open sheet's Back entry. */
function keepTabInAddress(tab: Tab) {
  try {
    const view = splitHash(location.hash).view || 'forms';
    history.replaceState(history.state, '', `#${view}/${tab}`);
  } catch {
    /* a sandboxed frame without history: the tab still changes */
  }
}

export function OfficeFormsView(props: { formId?: string }) {
  const me = useLoad(() => office.me(), []);
  if (!me.data) {
    if (me.error) return <ErrorNotice error={me.error} />;
    return <Loading what="forms" />;
  }
  const perms = me.data.permissions;
  const manager = perms.includes('forms.manage');
  if (!manager && !perms.includes('forms.view')) {
    return (
      <section className="of-page">
        <PageHead title="Forms" />
        <Empty title="Forms are not part of your access">Ask an owner or admin to add them.</Empty>
      </section>
    );
  }
  return <FormsScreen me={me.data} manager={manager} formId={props.formId} />;
}

function FormsScreen({ me, manager, formId }: { me: OfficeMe; manager: boolean; formId?: string }) {
  const toast = useToast();
  // The address holds a tab (#forms/archived) or one form's id (#forms/<id>, the office's old ?form= links).
  const askedTab = isTab(formId) ? (formId === 'archived' && !manager ? 'all' : formId) : null;
  const linkId = isTab(formId) ? null : (formId ?? null);
  const forms = useLoad(() => officeForms.list(false), []);
  const [tab, setTabState] = useState<Tab | null>(askedTab);
  useEffect(() => {
    if (askedTab) setTabState(askedTab);
  }, [askedTab]);
  const setTab = (t: Tab) => {
    setTabState(t);
    keepTabInAddress(t);
  };
  const archived = useLoad<CompanyForm[] | null>(() => (tab === 'archived' ? officeForms.list(true) : Promise.resolve(null)), [tab]);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<CompanyForm | null>(null);
  const [handing, setHanding] = useState<CompanyForm | null>(null);
  const [asking, setAsking] = useState<CompanyForm | null>(null);
  const [roundOf, setRoundOf] = useState<CompanyForm | null>(null);
  const [archiving, setArchiving] = useState<CompanyForm | null>(null);
  const restore = useAction();
  // P170: a form made from a Library file (FromLibraryPanel below).
  const fromLib = useAction();

  // Rounds open and close by the clock: look again every minute while the screen is in view.
  const reload = forms.reload;
  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, 60_000);
    return () => window.clearInterval(t);
  }, [reload]);

  const list = forms.data ?? [];
  const todo = list.filter(needsMe);
  const shownTab: Tab = tab ?? (todo.length ? 'todo' : 'all');

  // A link to one form (#…/<form id>): show it in "All forms" when it is not to hand in, in Archived when it is archived
  // (managers), and bring it into view. A form that is not there says so instead of showing nothing.
  const [missing, setMissing] = useState(false);
  const placed = useRef<string | null>(null);
  useEffect(() => {
    if (!linkId || placed.current === linkId || !forms.data) return;
    if (forms.data.some((f) => f.id === linkId)) {
      placed.current = linkId;
      setMissing(false);
      if (!forms.data.filter(needsMe).some((f) => f.id === linkId)) setTabState('all');
      return;
    }
    if (manager && !archived.data && !archived.error) {
      setTabState('archived'); // the archived list loads; this runs again when it comes
      return;
    }
    placed.current = linkId;
    if (archived.data?.some((f) => f.id === linkId)) return;
    setMissing(true);
    setTabState(null);
  }, [linkId, forms.data, archived.data, archived.error, manager]);
  const target = linkId && (list.some((f) => f.id === linkId) || (tab === 'archived' && (archived.data ?? []).some((f) => f.id === linkId))) ? linkId : null;
  useEffect(() => {
    if (!target) return;
    const t = window.setTimeout(() => document.getElementById(`of-form-${target}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80);
    return () => window.clearTimeout(t);
  }, [target]);

  // "Who handed in" replaces the list; Back returns to the same place in it.
  const listY = useRef(0);
  const openRound = (f: CompanyForm) => {
    listY.current = window.scrollY;
    setRoundOf(f);
  };
  const closeRound = () => {
    setRoundOf(null);
    const y = listY.current;
    window.requestAnimationFrame(() => window.scrollTo(0, y));
  };

  const base = shownTab === 'todo' ? todo : shownTab === 'archived' ? (archived.data ?? []) : list;
  const needle = q.trim().toLowerCase();
  const shown = [...base]
    .filter((f) => !needle || `${f.name} ${f.description} ${f.branch_name ?? ''} ${f.department_name ?? ''}`.toLowerCase().includes(needle))
    .sort((a, b) => formUrgency(a) - formUrgency(b) || a.name.localeCompare(b.name));

  const late = list.filter((f) => f.state === 'late' && (f.expected || !!f.mine)).length;
  const handed = list.filter((f) => (f.state === 'submitted' || f.state === 'accepted') && (f.expected || !!f.mine)).length;
  const waiting = list.reduce((s, f) => s + (f.can_manage ? (f.progress?.waiting ?? 0) : 0), 0);

  if (roundOf) return <RoundView f={roundOf} onBack={closeRound} />;

  const loading = shownTab === 'archived' ? archived.loading && !archived.data : forms.loading && !forms.data;
  const error = shownTab === 'archived' ? archived.error : forms.error;

  return (
    <section className="of-page">
      <PageHead
        title="Forms"
        sub="Claims, advances, monthly records and requests: download the blank, hand it back before the deadline, or let your AI worker fill it in."
        actions={
          manager ? (
            <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
              <PlusIcon size={16} weight="bold" aria-hidden="true" /> Add a form
            </button>
          ) : undefined
        }
      />
      <Stats>
        <Stat label="To hand in" value={forms.data ? todo.length : '…'} tone={todo.length ? 'warn' : undefined} onClick={() => setTab('todo')} />
        <Stat label="Overdue" value={forms.data ? late : '…'} tone={late ? 'crit' : undefined} onClick={() => setTab('todo')} />
        <Stat label="Handed in" value={forms.data ? handed : '…'} tone={handed ? 'ok' : undefined} />
        {manager ? <Stat label="Waiting for your review" value={forms.data ? waiting : '…'} tone={waiting ? 'info' : undefined} onClick={() => setTab('all')} /> : null}
      </Stats>
      {/* P170 (Fitri, 2 Dec 2026: "why are Prima's pages still empty (Forms too)?"): the forms (borang) already in the Library. */}
      <FromLibraryPanel
        topic="forms"
        title="Forms found in the Library"
        actions={(file) =>
          manager && !list.some((f) => f.template?.id === file.id) ? (
            <button
              type="button"
              className="btn btn-sm"
              disabled={fromLib.busy}
              onClick={() =>
                void fromLib
                  .run(() => officeForms.add({ name: (file.title || file.name).slice(0, 160), kind: 'other', branch_id: file.branch_id, file_id: file.id, schedule: { every: 'none' } }), 'It is a form now. Set its deadline with Edit.')
                  .then((f) => {
                    if (f) {
                      forms.reload();
                      void libraryTopics.mark(file.id, 'saved', { kind: 'form', id: f.id }).catch(() => undefined);
                    }
                  })
              }
            >
              Use as a form
            </button>
          ) : null
        }
      />
      <ErrorNotice error={fromLib.error} />

      <div className="of-bar">
        <div className="tabbar" role="tablist" aria-label="Forms">
          <button type="button" role="tab" aria-selected={shownTab === 'todo'} onClick={() => setTab('todo')}>
            To hand in {todo.length ? <span className="tab-count">{todo.length}</span> : null}
          </button>
          <button type="button" role="tab" aria-selected={shownTab === 'all'} onClick={() => setTab('all')}>
            All forms
          </button>
          {manager ? (
            <button type="button" role="tab" aria-selected={shownTab === 'archived'} onClick={() => setTab('archived')}>
              Archived
            </button>
          ) : null}
        </div>
        {base.length > 4 ? <Search value={q} onChange={setQ} placeholder="Search forms" /> : null}
      </div>

      <ErrorNotice error={restore.error} />
      {missing ? (
        <p className="of-note" data-tone="warn" role="status">
          The form in this link is not here. It may have been archived, or it is not for you.
        </p>
      ) : null}
      {loading ? (
        <Loading what="forms" />
      ) : error ? (
        <ErrorNotice error={error} />
      ) : shown.length ? (
        <ul className="of-list">
          {shown.map((f) => (
            <FormCard
              key={f.id}
              f={f}
              highlight={target === f.id}
              onHandIn={() => setHanding(f)}
              onAsk={() => setAsking(f)}
              onRound={() => openRound(f)}
              onEdit={() => setEditing(f)}
              onArchive={() => setArchiving(f)}
              onRestore={() => void restore.run(() => officeForms.restore(f.id), `${f.name} is back.`)}
            />
          ))}
        </ul>
      ) : needle ? (
        <Empty title="No form matches">Try other words.</Empty>
      ) : shownTab === 'todo' ? (
        <Empty
          title="Nothing to hand in right now"
          action={
            list.length ? (
              <button type="button" className="btn" onClick={() => setTab('all')}>
                See all forms
              </button>
            ) : undefined
          }
        >
          {list.length ? 'Every open form is handed in. The next rounds show here when they open.' : 'Your company has no forms here yet.'}
        </Empty>
      ) : (
        <Empty
          title={shownTab === 'archived' ? 'No archived forms' : 'No forms yet'}
          action={
            manager && shownTab !== 'archived' ? (
              <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>
                <PlusIcon size={16} weight="bold" aria-hidden="true" /> Add a form
              </button>
            ) : undefined
          }
        >
          {shownTab === 'archived'
            ? 'Archived forms show here.'
            : manager
              ? "Add a ready-made claim, travel claim, petty cash or leave form, or upload your company's own form, and set when it is due."
              : "Your managers add the company's forms here: claims, records and requests to hand in."}
        </Empty>
      )}

      {adding ? <AddForm me={me} onClose={() => setAdding(false)} /> : null}
      {editing ? <EditForm f={editing} onClose={() => setEditing(null)} /> : null}
      {handing ? <HandIn f={handing} onClose={() => setHanding(null)} /> : null}
      {asking ? <AskAi f={asking} onClose={() => setAsking(null)} /> : null}
      {archiving ? (
        <ConfirmDialog
          title={`Archive ${archiving.name}?`}
          body="People stop seeing it. What was handed in is kept, and you can bring it back from Archived."
          confirmLabel="Archive"
          danger
          run={async () => {
            await officeForms.archive(archiving.id);
            forms.reload();
            toast(`${archiving.name} is archived.`);
          }}
          onClose={() => setArchiving(null)}
        />
      ) : null}
    </section>
  );
}

// ---------- One form ----------

function FormCard({ f, highlight, onHandIn, onAsk, onRound, onEdit, onArchive, onRestore }: {
  f: CompanyForm;
  highlight: boolean;
  onHandIn: () => void;
  onAsk: () => void;
  onRound: () => void;
  onEdit: () => void;
  onArchive: () => void;
  onRestore: () => void;
}) {
  const s = STATE[f.state] ?? STATE.open;
  const kind = FORM_KINDS.find((k) => k.value === f.kind);
  const closed = f.status === 'archived';
  const done = f.state === 'accepted' || f.state === 'submitted';
  // Managers who do not hand this form in themselves see its progress, not a personal status.
  const mineToo = f.expected || !!f.mine;
  const once = !f.schedule.every || f.schedule.every === 'none';
  return (
    <li id={`of-form-${f.id}`} className="of-card" data-highlight={highlight || undefined} data-tone={!closed && mineToo ? s.tone : undefined}>
      <div className="of-card-head">
        <span className="of-card-icon" data-tone={!mineToo ? 'info' : done ? 'ok' : f.state === 'late' || f.state === 'returned' ? 'crit' : 'info'} aria-hidden="true">
          {isSheet(f.template?.name) ? <FileXlsIcon size={20} weight="duotone" /> : <ClipboardTextIcon size={20} weight="duotone" />}
        </span>
        <div className="of-card-title">
          <h3 data-no-translate>{f.name}</h3>
          <p className="of-meta">
            {kind ? <span>{kind.label}</span> : null}
            <span data-no-translate={f.branch_name ? true : undefined}>{f.branch_name ?? 'Every company'}</span>
            {f.department_name ? <span data-no-translate>{f.department_name}</span> : null}
            <span>{scheduleText(f.schedule)}</span>
          </p>
        </div>
        <div className="of-card-chip">
          {closed ? <Chip tone="neutral">Archived</Chip> : mineToo ? <Chip tone={s.tone}>{s.label}</Chip> : null}
        </div>
        {f.can_manage ? (
          <MoreMenu
            label={`More for ${f.name}`}
            items={
              closed
                ? [{ label: 'Bring back', icon: <ArrowCounterClockwiseIcon size={16} />, onClick: onRestore }]
                : [
                    { label: 'Change', icon: <PencilSimpleIcon size={16} />, onClick: onEdit },
                    { label: 'Archive', icon: <ArchiveIcon size={16} />, onClick: onArchive, danger: true },
                  ]
            }
          />
        ) : null}
      </div>

      {f.description ? (
        <p className="of-desc" data-no-translate>
          {f.description}
        </p>
      ) : null}

      {!closed ? (
        <>
          <div className="of-when">
            <Deadline f={f} />
            {f.mine?.submitted_at && f.state !== 'draft' ? (
              <span className="muted">
                You handed in <span data-no-translate>{when(f.mine.submitted_at)}</span>
              </span>
            ) : null}
            {f.progress && f.can_manage ? (
              <button type="button" className="of-link" onClick={onRound}>
                <UsersThreeIcon size={15} aria-hidden="true" />
                {once ? (
                  f.progress.waiting ? (
                    <span>
                      <b>{f.progress.waiting}</b> waiting for your review
                    </span>
                  ) : (
                    <span>Nothing waiting for review</span>
                  )
                ) : (
                  <span>
                    <b>{f.progress.submitted}</b> of <b>{f.progress.expected}</b> handed in
                  </span>
                )}
              </button>
            ) : null}
          </div>
          {f.state === 'returned' && f.mine?.review_note ? (
            <p className="of-note" data-tone="crit">
              <b>Returned:</b> <span data-no-translate>{f.mine.review_note}</span>
            </p>
          ) : null}
          {f.state === 'draft' && f.mine ? (
            <p className="of-note" data-tone="info">
              {f.mine.made_by === 'agent' ? 'Your AI worker filled it in. Open it, check every line, then hand it in.' : 'Saved, not handed in yet.'}
            </p>
          ) : null}
          {f.mine?.files.length && !done ? <FileLinks files={f.mine.files} /> : null}
          <div className="of-actions">
            {f.state !== 'accepted' && mineToo ? (
              <button type="button" className={done ? 'btn' : 'btn btn-primary'} onClick={onHandIn}>
                <CloudArrowUpIcon size={17} aria-hidden="true" />
                {f.state === 'submitted' ? 'Hand in again' : f.state === 'draft' ? 'Check and hand in' : 'Hand in'}
              </button>
            ) : null}
            {f.template ? (
              <a className="btn" href={officeForms.blankUrl(f.id)} download>
                <DownloadSimpleIcon size={17} aria-hidden="true" /> Download blank
              </a>
            ) : null}
            {f.template && mineToo && !done && f.state !== 'accepted' ? (
              <button type="button" className="btn" onClick={onAsk}>
                <SparkleIcon size={17} aria-hidden="true" /> Ask AI to fill it
              </button>
            ) : null}
            {f.progress && f.can_manage ? (
              <button type="button" className="btn btn-ghost" onClick={onRound}>
                <UsersThreeIcon size={17} aria-hidden="true" /> Who handed in
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </li>
  );
}

/** When the form is due, and how far off that is. */
function Deadline({ f }: { f: CompanyForm }) {
  if (f.state === 'anytime') {
    return (
      <span className="of-due">
        <CalendarBlankIcon size={15} aria-hidden="true" /> Hand in whenever needed
      </span>
    );
  }
  if (f.state === 'upcoming' && f.opens) {
    return (
      <span className="of-due">
        <CalendarBlankIcon size={15} aria-hidden="true" /> Opens <b>{day(f.opens)}</b>
      </span>
    );
  }
  const period = periodText(f.period);
  if (!f.due) {
    return period ? (
      <span className="of-due">
        <CalendarBlankIcon size={15} aria-hidden="true" /> <span data-no-translate>{period}</span>
      </span>
    ) : null;
  }
  const left = daysTo(f.due);
  const open = !['submitted', 'accepted'].includes(f.state);
  return (
    <span className="of-due" data-tone={open && left < 0 ? 'crit' : open && left <= 3 ? 'warn' : undefined}>
      <CalendarBlankIcon size={15} aria-hidden="true" />
      {period ? <span data-no-translate>{period}</span> : null}
      {period ? <span aria-hidden="true">·</span> : null}
      <span>
        Due <b>{day(f.due)}</b>
      </span>
      {open ? (
        left < 0 ? (
          <span className="of-due-left">
            {-left} {left === -1 ? 'day' : 'days'} late
          </span>
        ) : left === 0 ? (
          <span className="of-due-left">Today</span>
        ) : left <= 7 ? (
          <span className="of-due-left">
            {left} {left === 1 ? 'day' : 'days'} left
          </span>
        ) : null
      ) : null}
    </span>
  );
}

function FileLinks({ files }: { files: FormFile[] }) {
  return (
    <ul className="of-files">
      {files.map((x) => (
        <li key={x.id}>
          <a href={officeForms.fileUrl(x.id)} download title={x.name}>
            <FileIcon size={14} aria-hidden="true" />
            <span className="of-file-name" data-no-translate>
              {x.name}
            </span>
            <span className="muted">{fileSize(x.size)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** A small "…" menu for a card's less common actions. */
function MoreMenu({ label, items }: { label: string; items: { label: string; icon: ReactNode; onClick: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div className="of-more" ref={box}>
      <button type="button" className="btn btn-ghost of-icon-btn" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <DotsThreeIcon size={20} weight="bold" aria-hidden="true" />
      </button>
      {open ? (
        <div className="of-menu" role="menu">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              data-danger={it.danger || undefined}
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
            >
              {it.icon}
              {it.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// ---------- Files on their way up ----------

interface UpItem {
  key: string;
  name: string;
  size: number;
  /** 0..1 */
  part: number;
  file?: FormFile;
  error?: string;
  ctl?: AbortController;
}

/** Files chosen are uploaded at once to the person's own workspace (the office's file store), each with its progress. */
function useUploads(branchId: string | null, initial: FormFile[] = []) {
  const [items, setItems] = useState<UpItem[]>(() => initial.map((f) => ({ key: f.id, name: f.name, size: f.size, part: 1, file: f })));
  const now = useRef(items);
  now.current = items;
  useEffect(() => () => now.current.forEach((x) => x.ctl?.abort()), []);
  const patch = (key: string, change: Partial<UpItem>) => setItems((list) => list.map((x) => (x.key === key ? { ...x, ...change } : x)));
  const add = (files: File[]) => {
    for (const file of files) {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const ctl = new AbortController();
      setItems((list) => [...list, { key, name: file.name, size: file.size, part: 0, ctl }]);
      uploadFile(file, { branchId, signal: ctl.signal, onProgress: (p) => patch(key, { part: p }) }).then(
        (up) =>
          patch(key, {
            part: 1,
            ctl: undefined,
            file: { id: up.id, name: typeof up.name === 'string' ? up.name : file.name, mime: typeof up.mime === 'string' ? up.mime : file.type, size: typeof up.size === 'number' ? up.size : file.size },
          }),
        (e: unknown) => {
          if ((e as { code?: string })?.code === 'aborted') return;
          patch(key, { ctl: undefined, error: errText(e) });
        },
      );
    }
  };
  const remove = (key: string) => {
    now.current.find((x) => x.key === key)?.ctl?.abort();
    setItems((list) => list.filter((x) => x.key !== key));
  };
  const clear = () => {
    now.current.forEach((x) => x.ctl?.abort());
    setItems([]);
  };
  return {
    items,
    add,
    remove,
    clear,
    busy: items.some((x) => !x.file && !x.error),
    ready: items.filter((x) => x.file).map((x) => x.file as FormFile),
  };
}

function DropZone({ label, hint, multiple = true, disabled, onFiles }: { label: string; hint?: string; multiple?: boolean; disabled?: boolean; onFiles: (f: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (disabled) return;
    const l = Array.from(e.dataTransfer.files);
    if (l.length) onFiles(multiple ? l : l.slice(0, 1));
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple={multiple}
        hidden
        onChange={(e) => {
          const l = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (l.length) onFiles(l);
        }}
      />
      <button
        type="button"
        className="of-drop"
        data-over={over || undefined}
        disabled={disabled}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <CloudArrowUpIcon size={26} aria-hidden="true" />
        <b>{label}</b>
        {hint ? <span className="muted small">{hint}</span> : null}
      </button>
    </>
  );
}

function UpList({ items, onRemove }: { items: UpItem[]; onRemove: (key: string) => void }) {
  if (!items.length) return null;
  return (
    <ul className="of-uplist">
      {items.map((x) => (
        <li key={x.key} data-state={x.error ? 'error' : x.file ? 'done' : 'up'}>
          <FileIcon size={18} aria-hidden="true" className="of-up-icon" />
          <span className="of-up-text">
            {x.file ? (
              <a href={officeForms.fileUrl(x.file.id)} download className="of-file-name" data-no-translate title={x.name}>
                {x.name}
              </a>
            ) : (
              <span className="of-file-name" data-no-translate title={x.name}>
                {x.name}
              </span>
            )}
            {x.error ? (
              <span className="of-up-error">{x.error}</span>
            ) : x.file ? (
              <span className="muted small">{fileSize(x.size)}</span>
            ) : (
              <span className="of-progress" role="progressbar" aria-label={`Uploading ${x.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(x.part * 100)}>
                <span style={{ width: `${Math.max(4, Math.round(x.part * 100))}%` }} />
              </span>
            )}
          </span>
          <button type="button" className="btn btn-ghost of-icon-btn" aria-label={`Remove ${x.name}`} onClick={() => onRemove(x.key)}>
            <XIcon size={16} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

// ---------- Hand in ----------

function HandIn({ f, onClose }: { f: CompanyForm; onClose: () => void }) {
  const keep = f.state === 'returned' || f.state === 'draft' || f.state === 'submitted' ? (f.mine?.files ?? []) : [];
  const up = useUploads(f.branch_id, keep);
  const [note, setNote] = useState(f.mine?.note ?? '');
  const act = useAction();
  const tooMany = up.ready.length > MAX_HAND_IN_FILES;
  const send = async () => {
    const r = await act.run(() => officeForms.submit(f.id, { file_ids: up.ready.map((x) => x.id), note: note.trim(), period: f.mine?.period ?? undefined }), `${f.name} handed in.`);
    if (r) onClose();
  };
  return (
    <Drawer title={`Hand in: ${f.name}`} sub={<Deadline f={f} />} onClose={onClose}>
      {f.guide ? (
        <p className="of-guide" data-no-translate>
          {f.guide}
        </p>
      ) : null}
      <ol className="of-steps">
        {f.template ? <li>Download the blank and fill it in on your computer or phone.</li> : null}
        <li>Upload the filled form with its receipts, photos or any other papers.</li>
        <li>Press Hand in. Your manager sees it at once.</li>
      </ol>
      {f.template ? (
        <a className="btn" href={officeForms.blankUrl(f.id)} download>
          <DownloadSimpleIcon size={17} aria-hidden="true" /> Download blank
        </a>
      ) : null}
      <DropZone label="Choose files or drop them here" hint="Excel, PDF, photos, anything. Up to 20 MB each, 20 files in all." onFiles={up.add} />
      <UpList items={up.items} onRemove={up.remove} />
      {tooMany ? (
        <p className="of-note" data-tone="warn" role="status">
          Hand in up to 20 files at a time. Remove some, or put them together in one PDF.
        </p>
      ) : null}
      <Field label="Note for your manager (optional)">
        <textarea className="textarea" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <ErrorNotice error={act.error} />
      <div className="of-drawer-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={!up.ready.length || up.busy || act.busy || tooMany} aria-busy={act.busy || undefined} onClick={() => void send()}>
          <PaperPlaneTiltIcon size={17} aria-hidden="true" />
          {act.busy ? 'Handing in…' : up.busy ? 'Uploading…' : 'Hand in'}
        </button>
      </div>
    </Drawer>
  );
}

// ---------- Ask AI ----------

function AskAi({ f, onClose }: { f: CompanyForm; onClose: () => void }) {
  const targets = useLoad(() => officeForms.askTargets(), []);
  const [agentId, setAgentId] = useState('');
  const [text, setText] = useState('');
  const up = useUploads(f.branch_id);
  const act = useAction();
  const list = targets.data ?? [];
  const target = list.find((a) => a.id === agentId) ?? list[0];
  const [done, setDone] = useState<AskResult | null>(null);
  const ask = async () => {
    if (!target) return;
    const r = await act.run(() => officeForms.ask(f.id, { text: text.trim(), file_ids: up.ready.map((x) => x.id), agent_id: target.id }));
    if (r) setDone(r);
  };
  const tooMany = up.ready.length > MAX_ASK_FILES;
  if (done) {
    // What happened, as the office's own screen said it, with the way to follow the AI's work (the office's task page).
    return (
      <Drawer title={`Ask AI to fill: ${f.name}`} onClose={onClose}>
        <div className="of-done" role="status">
          <span className="of-done-mark" aria-hidden="true">
            <CheckCircleIcon size={28} weight="duotone" />
          </span>
          <b>{done.note ? 'Asked. The AI starts later' : 'Asked. The AI is filling it in'}</b>
          <span className="muted small">
            Who: <span data-no-translate>{done.agent.name}</span>
          </span>
          {done.note ? (
            <p className="of-note" data-tone="warn" data-no-translate>
              {done.note}
            </p>
          ) : null}
          <p className="muted small of-lead">It comes back here as your draft. Check every line, then hand it in. Nothing is handed in until you do.</p>
        </div>
        <div className="of-drawer-actions">
          <button type="button" className="btn" onClick={() => openOffice(`/tasks?task=${encodeURIComponent(done.task_id)}`)}>
            <ArrowSquareOutIcon size={17} aria-hidden="true" /> Follow it
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </Drawer>
    );
  }
  return (
    <Drawer title={`Ask AI to fill: ${f.name}`} sub="Nothing is handed in until you check it." onClose={onClose}>
      <p className="muted small of-lead">
        Tell it what goes in and attach receipts or photos. It fills the company's own form and leaves it as your draft here.
      </p>
      {targets.loading && !targets.data ? (
        <Loading what="your AI workers" />
      ) : targets.error ? (
        <ErrorNotice error={targets.error} />
      ) : !list.length ? (
        <div className="of-note" data-tone="warn">
          You have no AI worker yet.{' '}
          <button type="button" className="of-link" onClick={() => openOffice('/my-worker')}>
            Hire one in the office
          </button>
        </div>
      ) : list.length > 1 ? (
        <Field label="Who should do it">
          <Select value={target?.id ?? ''} onChange={(e) => setAgentId(e.target.value)} aria-label="Who should do it">
            {list.map((a) => (
              <option key={a.id} value={a.id}>
                {a.is_twin ? `${a.name} (your AI worker)` : a.name}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Field label="What goes in it">
        <textarea
          className="textarea"
          rows={5}
          maxLength={4000}
          value={text}
          placeholder="e.g. Grab to the district office RM23.50 on 3 Oct, A4 paper RM45 on 8 Oct, toll RM6.80."
          onChange={(e) => setText(e.target.value)}
        />
      </Field>
      <DropZone label="Attach receipts, photos or old forms" hint="Up to 10 files." onFiles={up.add} />
      <UpList items={up.items} onRemove={up.remove} />
      {tooMany ? (
        <p className="of-note" data-tone="warn" role="status">
          Attach up to 10 files. Remove some first.
        </p>
      ) : null}
      <ErrorNotice error={act.error} />
      <div className="of-drawer-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!target || up.busy || act.busy || tooMany || (!text.trim() && !up.ready.length)}
          aria-busy={act.busy || undefined}
          onClick={() => void ask()}
        >
          <SparkleIcon size={17} aria-hidden="true" />
          {act.busy ? 'Asking…' : target ? <span>Ask <span data-no-translate>{target.name}</span></span> : 'Ask my AI'}
        </button>
      </div>
    </Drawer>
  );
}

// ---------- Who handed in (managers) ----------

type Hand = FormRound['people'][number];
const STATE_ORDER: Record<string, number> = { late: 0, returned: 1, submitted: 2, missing: 3, draft: 3, accepted: 4 };

function RoundView({ f, onBack }: { f: CompanyForm; onBack: () => void }) {
  const [period, setPeriod] = useState<string | undefined>(undefined);
  const round = useLoad(() => officeForms.submissions(f.id, period), [f.id, period]);
  const [returning, setReturning] = useState<string | null>(null);
  const [why, setWhy] = useState('');
  const act = useAction();
  const people = round.data?.people ?? [];
  const handed = people.filter((p) => p.submission).length;
  const accepted = people.filter((p) => p.state === 'accepted').length;
  const notYet = people.filter((p) => p.state === 'missing' || p.state === 'late' || p.state === 'draft').length;
  const waiting = people.filter((p) => p.state === 'submitted').length;
  const perRound = !!round.data?.period;

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  // The phone's Back returns to the forms instead of leaving Forms.
  useBackClose(true, onBack);

  const review = async (subId: string, decision: 'accept' | 'return', note = '') => {
    const r = await act.run(() => officeForms.review(subId, decision, note), decision === 'accept' ? 'Accepted.' : 'Returned to fix.');
    if (r) {
      setReturning(null);
      setWhy('');
      round.reload();
    }
  };

  const columns: DtColumn<Hand>[] = [
    {
      id: 'name',
      label: 'Person',
      value: (p) => p.name || 'Someone',
      phone: 'title',
      render: (p) => <b data-no-translate>{p.name || 'Someone'}</b>,
    },
    {
      id: 'state',
      label: 'Status',
      value: (p) => STATE_ORDER[p.state] ?? 5,
      sort: 'number',
      search: false,
      exportValue: (p) => (PERSON[p.state] ?? PERSON.missing).label,
      render: (p) => {
        const s = PERSON[p.state] ?? PERSON.missing;
        return <Chip tone={s.tone}>{s.label}</Chip>;
      },
    },
    ...(perRound
      ? []
      : [
          {
            id: 'period',
            label: 'Round',
            value: (p: Hand) => periodText(p.submission?.period) || null,
          } as DtColumn<Hand>,
        ]),
    {
      id: 'when',
      label: 'Handed in',
      value: (p) => p.submission?.submitted_at ?? null,
      sort: 'date',
      render: (p) =>
        p.submission?.submitted_at ? (
          <span className="of-cell-stack">
            <span data-no-translate>{when(p.submission.submitted_at)}</span>
            {p.submission.made_by === 'agent' ? <span className="muted small">Filled by AI</span> : null}
          </span>
        ) : (
          <span className="muted">–</span>
        ),
    },
    {
      id: 'files',
      label: 'Files',
      value: (p) => p.submission?.files.map((x) => x.name).join(', ') || null,
      sort: false,
      render: (p) => (p.submission?.files.length ? <FileLinks files={p.submission.files} /> : <span className="muted">–</span>),
    },
    {
      id: 'note',
      label: 'Note',
      value: (p) => p.submission?.note || null,
      hideBelow: 1100,
      render: (p) =>
        p.submission ? (
          <span className="of-cell-stack">
            {p.submission.note ? <span data-no-translate>{p.submission.note}</span> : null}
            {p.submission.status === 'returned' && p.submission.review_note ? (
              <span className="of-up-error">
                Returned: <span data-no-translate>{p.submission.review_note}</span>
              </span>
            ) : null}
            {!p.submission.note && !(p.submission.status === 'returned' && p.submission.review_note) ? <span className="muted">–</span> : null}
          </span>
        ) : (
          <span className="muted">–</span>
        ),
    },
  ];

  const filters: DtFilter<Hand>[] = [
    {
      id: 'state',
      label: 'Status',
      value: (p) => (p.state === 'draft' ? 'missing' : p.state),
      allLabel: 'Everyone',
      options: (['late', 'submitted', 'returned', 'accepted', 'missing'] as HandState[]).map((k) => ({ value: k, label: PERSON[k].label })),
    },
  ];

  return (
    <section className="of-page">
      <button type="button" className="btn btn-ghost of-back" onClick={onBack}>
        <ArrowLeftIcon size={16} aria-hidden="true" /> Back to forms
      </button>
      <PageHead
        title={<span data-no-translate>{f.name}</span>}
        sub={perRound ? `Who handed in for ${periodText(round.data?.period)}` : 'Everything handed in, newest first'}
        actions={
          round.data && round.data.periods.length > 1 ? (
            <div className="of-period">
              <Select value={round.data.period ?? ''} onChange={(e) => setPeriod(e.target.value)} aria-label="Round">
                {round.data.periods.map((p) => (
                  <option key={p} value={p}>
                    {periodText(p) || p}
                  </option>
                ))}
              </Select>
            </div>
          ) : undefined
        }
      />
      {perRound ? (
        <Stats>
          <Stat label="Handed in" value={round.data ? `${handed} of ${people.length}` : '…'} tone={round.data && handed === people.length && people.length ? 'ok' : undefined} />
          <Stat label="Waiting for your review" value={round.data ? waiting : '…'} tone={waiting ? 'info' : undefined} />
          <Stat label="Accepted" value={round.data ? accepted : '…'} tone={accepted ? 'ok' : undefined} />
          <Stat label="Not yet" value={round.data ? notYet : '…'} tone={notYet ? 'warn' : undefined} />
        </Stats>
      ) : null}
      <ErrorNotice error={act.error} />
      <DataTable
        label="Who handed in"
        stateKey={`office.forms.round.${f.id}`}
        rows={round.data ? people : null}
        rowKey={(p) => `${p.user_id}:${p.submission?.id ?? ''}`}
        columns={columns}
        filters={filters}
        defaults={{ sort: 'state', dir: 'asc' }}
        searchText={(p) => `${p.name} ${p.submission?.note ?? ''}`}
        searchPlaceholder="Search by name"
        loading={round.loading && !round.data}
        loadingWhat="who handed in"
        error={round.error}
        exportName={`${f.name} hand-ins`}
        phoneFacts={5}
        empty={<Empty title="Nobody is expected to hand this in yet">Add people to the company or department first.</Empty>}
        rowEnd={(p) => {
          const sub = p.submission;
          if (!sub || sub.status !== 'submitted' || returning === sub.id) return null;
          return (
            <span className="of-row-actions">
              <button type="button" className="btn btn-sm" disabled={act.busy} onClick={() => { setReturning(sub.id); setWhy(''); }}>
                Return
              </button>
              <button type="button" className="btn btn-sm btn-primary" disabled={act.busy} onClick={() => void review(sub.id, 'accept')}>
                <CheckCircleIcon size={15} aria-hidden="true" /> Accept
              </button>
            </span>
          );
        }}
        rowDetail={(p) => {
          const sub = p.submission;
          if (!sub || returning !== sub.id) return null;
          return (
            <div className="of-return">
              <Field label="What should they fix?">
                <input className="input" autoFocus value={why} maxLength={2000} onChange={(e) => setWhy(e.target.value)} />
              </Field>
              <div className="of-row-actions">
                <button type="button" className="btn btn-sm" onClick={() => setReturning(null)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-sm btn-danger" disabled={why.trim().length < 3 || act.busy} onClick={() => void review(sub.id, 'return', why.trim())}>
                  Return it
                </button>
              </div>
            </div>
          );
        }}
      />
    </section>
  );
}

// ---------- Add and change (managers) ----------

const ANY = '';

/** The companies a manager may add forms to (the office lists only theirs). */
function useCompanies() {
  return useLoad(() => office.companies(), []);
}

function CompanyPicks({ companies, picked, setPicked }: { companies: OfficeCompany[]; picked: string[]; setPicked: (v: string[]) => void }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = companies.filter((c) => !needle || c.name.toLowerCase().includes(needle));
  const all = companies.length > 0 && companies.every((c) => picked.includes(c.id));
  const toggle = (cid: string) => setPicked(picked.includes(cid) ? picked.filter((x) => x !== cid) : [...picked, cid]);
  if (companies.length === 1) {
    return (
      <p className="of-one-company">
        For <b data-no-translate>{companies[0].name}</b>
      </p>
    );
  }
  return (
    <fieldset className="of-companies">
      <legend className="label">Companies</legend>
      <div className="of-companies-bar">
        {companies.length > 8 ? <Search value={q} onChange={setQ} placeholder="Find a company" /> : null}
        <button type="button" className="btn btn-sm" onClick={() => setPicked(all ? [] : companies.map((c) => c.id))}>
          {all ? 'Clear' : 'Select all'}
        </button>
      </div>
      <div className="of-company-list">
        {shown.map((c) => (
          <label key={c.id} className="of-check">
            <input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
            <span data-no-translate>{c.name}</span>
          </label>
        ))}
        {!shown.length ? <p className="muted small">No company matches.</p> : null}
      </div>
      <span className="muted small">{picked.length > 1 ? 'The form is added to each company picked.' : picked.length ? '1 company picked.' : 'Pick one or more companies.'}</span>
    </fieldset>
  );
}

function DeptPick({ company, deptId, setDeptId, many }: { company: OfficeCompany | undefined; deptId: string; setDeptId: (v: string) => void; many?: boolean }) {
  const depts = company?.departments ?? [];
  return (
    <Field label="Who fills it in" hint={!company && many ? 'Pick one company to choose a department.' : undefined}>
      <Select value={company ? deptId : ANY} onChange={(e) => setDeptId(e.target.value)} disabled={!company || !depts.length} aria-label="Who fills it in">
        <option value={ANY}>{many ? 'Everyone in each company' : 'Everyone in the company'}</option>
        {depts.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** Where a new form goes: [null] (one form for every company) or each picked company. */
function targetsOf(me: OfficeMe, companies: OfficeCompany[], picked: string[]): (string | null)[] {
  const whole = me.scope?.kind === 'all';
  const all = companies.length > 1 && companies.every((c) => picked.includes(c.id));
  return whole && all ? [null] : picked;
}

function AddForm({ me, onClose }: { me: OfficeMe; onClose: () => void }) {
  const toast = useToast();
  const companies = useCompanies();
  const starters = useLoad(() => officeForms.starters(), []);
  const [mode, setMode] = useState<'ready' | 'own'>('ready');
  // The office lists the companies a person sees (and the ones given to them in the Library); forms are added only
  // where they run things (routers/forms.py manages()), so a manager over some companies is offered just those.
  const scoped = useMemo(() => {
    const sc = me.scope;
    if (!sc || sc.kind === 'all') return null;
    const ids = sc.branches?.length ? sc.branches.map((b) => b.id) : sc.branch_id ? [sc.branch_id] : [];
    return new Set(ids);
  }, [me.scope]);
  const list = useMemo(
    () => (companies.data ?? []).filter((c) => !scoped || scoped.has(c.id)).sort((a, b) => a.name.localeCompare(b.name)),
    [companies.data, scoped],
  );
  const [chosen, setChosen] = useState<string[] | null>(null);
  const picked = chosen ?? (list.length === 1 ? [list[0].id] : []);
  const [deptId, setDeptId] = useState(ANY);
  const one = picked.length === 1 ? list.find((c) => c.id === picked[0]) : undefined;
  const dept = one && deptId ? deptId : null;
  const targets = targetsOf(me, list, picked);
  const act = useAction();
  const [adding, setAdding] = useState<string | null>(null);
  // Ready-made forms already added in this visit, per form and where (so one can add several, as on the office's page).
  const [added, setAdded] = useState<Record<string, number>>({});
  const placeKey = `${targets.map((b) => b ?? 'all').join(',')}|${dept ?? ''}`;

  const addStarter = async (key: string, name: string) => {
    setAdding(key);
    // One company after another, so a refusal names where it stopped (the ones before stay).
    const made = await act.run(
      async () => {
        let n = 0;
        for (const b of targets) {
          await officeForms.addStarter(key, b, dept);
          n += 1;
        }
        return n;
      },
      (n) => (n > 1 ? `${name} added to ${n} companies.` : `${name} added. Everyone it is for sees it under Forms.`),
    );
    setAdding(null);
    if (made) setAdded((now) => ({ ...now, [`${key}|${placeKey}`]: made }));
  };
  const addedCount = Object.keys(added).length;

  return (
    <Drawer title="Add a form" sub="Pick a ready-made form, or upload the form your company already uses." onClose={onClose}>
      <div className="seg of-seg" role="group" aria-label="Add">
        <button type="button" aria-pressed={mode === 'ready'} onClick={() => setMode('ready')}>
          Ready-made
        </button>
        <button type="button" aria-pressed={mode === 'own'} onClick={() => setMode('own')}>
          Our own form
        </button>
      </div>
      {companies.loading && !companies.data ? (
        <Loading what="companies" />
      ) : companies.error ? (
        <ErrorNotice error={companies.error} />
      ) : !list.length ? (
        <Empty title="No company to add a form to">The office shows only the companies you run.</Empty>
      ) : (
        <>
          <CompanyPicks
            companies={list}
            picked={picked}
            setPicked={(v) => {
              setChosen(v);
              setDeptId(ANY);
            }}
          />
          {targets.length === 1 && targets[0] === null ? <p className="muted small">One form for every company.</p> : null}
          <DeptPick company={one} deptId={deptId} setDeptId={setDeptId} many={picked.length !== 1} />
          {mode === 'ready' ? (
            <>
              <ErrorNotice error={act.error} />
              {starters.loading && !starters.data ? (
                <Loading what="ready-made forms" />
              ) : starters.error ? (
                <ErrorNotice error={starters.error} />
              ) : (
                <ul className="of-starters">
                  {(starters.data ?? []).map((s) => {
                    const done = !!added[`${s.key}|${placeKey}`];
                    return (
                      <li key={s.key} data-added={done || undefined}>
                        <span className="of-card-icon" data-tone="ok" aria-hidden="true">
                          <FileXlsIcon size={20} weight="duotone" />
                        </span>
                        <span className="of-starter-text">
                          <b>{s.name}</b>
                          <span className="muted small">{s.description}</span>
                          <span className="muted small">{scheduleText(s.schedule)}</span>
                        </span>
                        {done ? (
                          <span className="of-added">
                            <CheckCircleIcon size={17} weight="fill" aria-hidden="true" /> Added
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={!targets.length || act.busy}
                            aria-busy={adding === s.key || undefined}
                            onClick={() => void addStarter(s.key, s.name)}
                          >
                            <PlusIcon size={15} aria-hidden="true" /> {adding === s.key ? 'Adding…' : 'Add'}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="muted small">Each is built in the company's language, with its name on top. Change the schedule after adding it.</p>
              <div className="of-drawer-actions">
                <button type="button" className={addedCount ? 'btn btn-primary' : 'btn'} onClick={onClose}>
                  {addedCount ? 'Done' : 'Close'}
                </button>
              </div>
            </>
          ) : (
            <FormEditor
              targets={targets}
              uploadBranch={targets[0] ?? null}
              deptId={targets.length === 1 ? deptId : ANY}
              onSaved={(n, name) => {
                toast(n > 1 ? `${name} added to ${n} companies.` : `${name} added. Everyone it is for sees it under Forms.`);
                onClose();
              }}
            />
          )}
        </>
      )}
    </Drawer>
  );
}

function EditForm({ f, onClose }: { f: CompanyForm; onClose: () => void }) {
  const toast = useToast();
  const companies = useCompanies();
  const company = (companies.data ?? []).find((c) => c.id === f.branch_id);
  const [deptId, setDeptId] = useState(f.department_id ?? ANY);
  return (
    <Drawer title={`Change ${f.name}`} onClose={onClose}>
      <p className="of-one-company">
        For <b data-no-translate={f.branch_name ? true : undefined}>{f.branch_name ?? 'every company'}</b>
      </p>
      {f.branch_id ? <DeptPick company={company} deptId={deptId} setDeptId={setDeptId} /> : null}
      <FormEditor
        form={f}
        targets={[f.branch_id]}
        uploadBranch={f.branch_id}
        deptId={deptId}
        onSaved={() => {
          toast('Saved.');
          onClose();
        }}
      />
    </Drawer>
  );
}

function FormEditor({ form, targets, uploadBranch, deptId, onSaved }: {
  form?: CompanyForm;
  targets: (string | null)[];
  uploadBranch: string | null;
  deptId: string;
  onSaved: (count: number, name: string) => void;
}) {
  const [name, setName] = useState(form?.name ?? '');
  const [kind, setKind] = useState<FormKind>(form?.kind ?? 'claim');
  const [description, setDescription] = useState(form?.description ?? '');
  const [guide, setGuide] = useState(form?.guide ?? '');
  const [s, setS] = useState<FormSchedule>(form?.schedule.every ? form.schedule : { every: 'month', from_day: 1, to_day: 15 });
  const up = useUploads(uploadBranch, form?.template ? [form.template] : []);
  const blank = up.items[0];
  const act = useAction();
  const num = (v: string, max: number) => Math.min(Math.max(Number.parseInt(v, 10) || 1, 1), max);

  const save = async () => {
    const file = up.ready[0] ?? null;
    const body = {
      name: name.trim(),
      kind,
      description: description.trim(),
      guide: guide.trim(),
      schedule: s,
      department_id: targets.length === 1 && deptId ? deptId : null,
    };
    const r = await act.run(async () => {
      if (form) {
        await officeForms.change(form.id, { ...body, ...(file && file.id !== form.template?.id ? { file_id: file.id } : {}) });
        return 1;
      }
      // One company after another; the server copies the blank for each.
      let n = 0;
      for (const b of targets) {
        await officeForms.add({ ...body, branch_id: b, file_id: file?.id ?? null });
        n += 1;
      }
      return n;
    });
    if (r) onSaved(r, body.name);
  };

  const every = s.every ?? 'none';
  return (
    <div className="of-editor">
      <div className="field">
        <span className="label">The blank form</span>
        {blank ? (
          <UpList items={[blank]} onRemove={() => up.clear()} />
        ) : (
          <DropZone
            label="Upload your Excel, Word or PDF form"
            multiple={false}
            onFiles={(l) => {
              up.add(l.slice(0, 1));
              if (!name && l[0]) setName(l[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
            }}
          />
        )}
        <span className="small muted">Everyone it is for can download it. With an Excel form, the AI fills the cells the way a person would, keeping your layout and formulas.</span>
      </div>
      <Field label="Name">
        <input className="input" value={name} maxLength={160} placeholder="e.g. Monthly travel claim" onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="of-two">
        <Field label="Type">
          <Select value={kind} onChange={(e) => setKind(e.target.value as FormKind)} aria-label="Type">
            {FORM_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="When it is handed in">
          <Select
            value={every}
            aria-label="When it is handed in"
            onChange={(e) => {
              const v = e.target.value;
              setS(
                v === 'month'
                  ? { every: 'month', from_day: s.from_day ?? 1, to_day: s.to_day ?? 15 }
                  : v === 'year'
                    ? { every: 'year', month: s.month ?? 12, from_day: s.from_day ?? 1, to_day: s.to_day ?? 31 }
                    : v === 'once'
                      ? { every: 'once', due_on: s.due_on ?? new Date().toISOString().slice(0, 10) }
                      : { every: 'none' },
              );
            }}
          >
            <option value="month">Every month</option>
            <option value="year">Every year</option>
            <option value="once">Once, by a date</option>
            <option value="none">Whenever needed</option>
          </Select>
        </Field>
      </div>
      {every === 'month' || every === 'year' ? (
        <div className="of-three">
          {every === 'year' ? (
            <Field label="Month">
              <Select value={String(s.month ?? 12)} onChange={(e) => setS({ ...s, month: Number(e.target.value) })} aria-label="Month">
                {MONTHS.map((m, i) => (
                  <option key={m} value={String(i + 1)}>
                    {m}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <Field label="Opens on day">
            <input className="input" type="number" inputMode="numeric" min={1} max={31} value={s.from_day ?? 1} onChange={(e) => setS({ ...s, from_day: num(e.target.value, 31) })} />
          </Field>
          <Field label="Due on day" hint={every === 'month' && (s.to_day ?? 15) < (s.from_day ?? 1) ? 'Runs into the next month.' : undefined}>
            <input className="input" type="number" inputMode="numeric" min={1} max={31} value={s.to_day ?? 15} onChange={(e) => setS({ ...s, to_day: num(e.target.value, 31) })} />
          </Field>
        </div>
      ) : every === 'once' ? (
        <Field label="Due on">
          <input className="input" type="date" value={s.due_on ?? ''} onChange={(e) => setS({ ...s, due_on: e.target.value })} />
        </Field>
      ) : null}
      {every !== 'none' ? <p className="muted small of-schedule">{scheduleText(s)}</p> : null}
      <Field label="Short description (optional)">
        <input className="input" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Field label="How to fill it in (optional)" hint="Shown to people and read by the AI, e.g. which receipts to attach, the amount limits, who signs.">
        <textarea className="textarea" rows={3} maxLength={8000} value={guide} onChange={(e) => setGuide(e.target.value)} />
      </Field>
      <ErrorNotice error={act.error} />
      <div className="of-drawer-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!name.trim() || up.busy || act.busy || !targets.length || (every === 'once' && !s.due_on)}
          aria-busy={act.busy || undefined}
          onClick={() => void save()}
        >
          {act.busy ? 'Saving…' : form ? 'Save' : (
            <>
              <PlusIcon size={16} aria-hidden="true" /> Add the form
            </>
          )}
        </button>
      </div>
    </div>
  );
}
