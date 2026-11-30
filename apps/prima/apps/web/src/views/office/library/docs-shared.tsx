/**
 * P153: what the Library's document tabs share (Documents, Templates, Packs, Company kit, Guidelines, AI SOPs): who is
 * signed in to the office and what it lets them do, the look of a document kind, small dialogs and menus, the office
 * file picker, and the addresses that open another Library tab. Plain English: the page translator shows it in BM.
 */
import { useCallback, useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  BookOpenTextIcon,
  CertificateIcon,
  ChartBarIcon,
  ClipboardTextIcon,
  CoinsIcon,
  DotsThreeVerticalIcon,
  EnvelopeSimpleIcon,
  FileDocIcon,
  FileIcon,
  FilePdfIcon,
  FileTextIcon,
  FileXlsIcon,
  FlowArrowIcon,
  HandshakeIcon,
  IdentificationBadgeIcon,
  ImageIcon,
  InvoiceIcon,
  ListChecksIcon,
  NotePencilIcon,
  NotebookIcon,
  PresentationChartIcon,
  ReceiptIcon,
  ScalesIcon,
  StackIcon,
  TruckIcon,
  XIcon,
  type Icon,
} from '@phosphor-icons/react';
import { useApp } from '../../../App';
import { activateDrawer } from '../../../drawer-focus';
import { useBackClose } from '../../../back-close';
import { Drawer, ErrorNotice, useLoad } from '../../../ui';
import { SearchSelect, type SelectOption } from '../../../SearchSelect';
import { office, type OfficeCompany, type OfficeMe } from '../../../api/office';
import { docsApi, type DocStatus, type DocSummary, type OfficeFileLite } from '../../../api/office-docs';
import '../../../styles/office-docs.css';

// ---------- Who is signed in to the office ----------

let mePromise: Promise<OfficeMe> | null = null;
let companiesPromise: Promise<OfficeCompany[]> | null = null;

/** The office's signed-in person, asked once per page load (a failed ask is asked again next time). */
export function loadMe(): Promise<OfficeMe> {
  if (!mePromise) mePromise = office.me().catch((e) => ((mePromise = null), Promise.reject(e)));
  return mePromise;
}

/** The companies (office branches) this person may see, asked once per page load. */
export function loadCompanies(): Promise<OfficeCompany[]> {
  if (!companiesPromise) companiesPromise = docsApi.companies().catch((e) => ((companiesPromise = null), Promise.reject(e)));
  return companiesPromise;
}

export function useMe() {
  return useLoad(loadMe, []);
}

export function useCompanies() {
  return useLoad(loadCompanies, []);
}

export const can = (me: OfficeMe | null | undefined, perm: string): boolean => !!me?.permissions.includes(perm);

// ---------- Opening another Library tab ----------

/**
 * The Library's addresses for one record, read by the Library's shell: `#library/f:<fileId>` (a file in Browse),
 * `#library/d:<docId>` (a document), `#library/p:<packId>` (a pack).
 */
export function libraryHref(kind: 'f' | 'd' | 'p', recordId: string): string {
  return `#library/${kind}:${encodeURIComponent(recordId)}`;
}

/** Outside React (no screen change if Prima does not follow the address); inside a screen use useLibraryGo or LibLink. */
export function openLibrary(kind: 'f' | 'd' | 'p', recordId: string): void {
  location.hash = libraryHref(kind, recordId);
}

/**
 * P154: open one record in the Library inside Prima. Prima does not follow a changed address by itself (its `go` keeps
 * the screen and the address together), so a plain `#library/f:<id>` link changed the address but not the screen. This
 * adds a history step first, so Back returns to where the person was.
 */
export function useLibraryGo(): (kind: 'f' | 'd' | 'p', recordId: string) => void {
  const { go } = useApp();
  return useCallback(
    (kind: 'f' | 'd' | 'p', recordId: string) => {
      try {
        history.pushState(null, '', libraryHref(kind, recordId));
      } catch {
        /* ignore */
      }
      go({ view: 'library', tab: `${kind}:${recordId}` });
    },
    [go],
  );
}

/** A link to one Library record that opens it inside Prima (a new tab or window still gets the plain address). */
export function LibLink({ kind, id: recordId, className, title, children }: { kind: 'f' | 'd' | 'p'; id: string; className?: string; title?: string; children: ReactNode }) {
  const open = useLibraryGo();
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open(kind, recordId);
  };
  return (
    <a className={className} title={title} href={libraryHref(kind, recordId)} onClick={onClick}>
      {children}
    </a>
  );
}

// ---------- Words and numbers ----------

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** "5 minutes ago", "3 days ago", or the date. */
export function ago(iso: string | null | undefined): string {
  if (!iso) return '–';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '–';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? '1 minute ago' : `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return h === 1 ? '1 hour ago' : `${h} hours ago`;
  const d = Math.round(h / 24);
  if (d < 7) return d === 1 ? 'yesterday' : `${d} days ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' });
}

export function money(n: number): string {
  return n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------- Kinds and statuses ----------

type Tint = 'accent' | 'info' | 'violet' | 'orange' | 'pink' | 'ok' | 'warn' | 'crit' | 'neutral';

const KIND: Record<string, { icon: Icon; tint: Tint }> = {
  quotation: { icon: ReceiptIcon, tint: 'accent' },
  invoice: { icon: InvoiceIcon, tint: 'info' },
  letter: { icon: EnvelopeSimpleIcon, tint: 'violet' },
  proposal: { icon: PresentationChartIcon, tint: 'orange' },
  minutes: { icon: NotebookIcon, tint: 'pink' },
  profile: { icon: IdentificationBadgeIcon, tint: 'ok' },
  delivery: { icon: TruckIcon, tint: 'warn' },
  sop: { icon: ClipboardTextIcon, tint: 'accent' },
  guide: { icon: BookOpenTextIcon, tint: 'info' },
  checklist: { icon: ListChecksIcon, tint: 'ok' },
  flowchart: { icon: FlowArrowIcon, tint: 'violet' },
  form: { icon: NotePencilIcon, tint: 'orange' },
  template: { icon: StackIcon, tint: 'neutral' },
  policy: { icon: ScalesIcon, tint: 'info' },
  contract: { icon: HandshakeIcon, tint: 'pink' },
  certificate: { icon: CertificateIcon, tint: 'warn' },
  report: { icon: ChartBarIcon, tint: 'ok' },
  financial: { icon: CoinsIcon, tint: 'orange' },
};

export const KIND_LABEL: Record<string, string> = {
  quotation: 'Quotation',
  invoice: 'Invoice',
  letter: 'Letter',
  proposal: 'Proposal',
  minutes: 'Minutes',
  profile: 'Profile',
  delivery: 'Delivery',
  custom: 'Custom',
};
export const kindLabel = (k: string) => KIND_LABEL[k] ?? (k ? k.charAt(0).toUpperCase() + k.slice(1) : 'Document');

/** A document kind's tile (a coloured square with its icon). */
export function KindTile({ kind, size = 'md' }: { kind: string | null | undefined; size?: 'sm' | 'md' | 'lg' }) {
  const v = KIND[(kind ?? '').toLowerCase()] ?? { icon: FileTextIcon, tint: 'neutral' as Tint };
  const I = v.icon;
  return (
    <span className="od-tile" data-tint={v.tint} data-size={size} aria-hidden="true">
      <I size={size === 'sm' ? 16 : size === 'lg' ? 24 : 19} weight="duotone" />
    </span>
  );
}

/** A file's tile by its type. */
export function FileTile({ mime, name = '', size = 'md' }: { mime: string; name?: string; size?: 'sm' | 'md' }) {
  const v: { icon: Icon; tint: Tint } =
    mime === 'application/pdf' ? { icon: FilePdfIcon, tint: 'crit' }
    : mime.includes('wordprocessingml') ? { icon: FileDocIcon, tint: 'info' }
    : mime.includes('spreadsheetml') || mime === 'text/csv' || name.toLowerCase().endsWith('.csv') ? { icon: FileXlsIcon, tint: 'ok' }
    : mime.startsWith('image/') ? { icon: ImageIcon, tint: 'warn' }
    : { icon: FileIcon, tint: 'neutral' };
  const I = v.icon;
  return (
    <span className="od-tile" data-tint={v.tint} data-size={size} aria-hidden="true">
      <I size={size === 'sm' ? 16 : 19} weight="duotone" />
    </span>
  );
}

export const STATUS_TEXT: Record<DocStatus, string> = { draft: 'Draft', review: 'In review', approved: 'Approved' };
export const STATUS_TONE: Record<DocStatus, 'neutral' | 'info' | 'ok'> = { draft: 'neutral', review: 'info', approved: 'ok' };

/** A document's status as a chip ("Sent back" when an agent's work went back with a note). */
export function DocStatusChip({ d }: { d: Pick<DocSummary, 'status' | 'review_status'> }) {
  if (d.review_status === 'sent_back')
    return (
      <span className="chip" data-tone="warn">
        Sent back
      </span>
    );
  return (
    <span className="chip" data-tone={STATUS_TONE[d.status]}>
      {STATUS_TEXT[d.status]}
    </span>
  );
}

/** "2 to fix" / "1 to check" from a document's checks. */
export function ChecksChip({ d }: { d: Pick<DocSummary, 'errors' | 'warnings'> }) {
  if (d.errors)
    return (
      <span className="chip" data-tone="crit">
        {d.errors} to fix
      </span>
    );
  if (d.warnings)
    return (
      <span className="chip" data-tone="warn">
        {d.warnings} to check
      </span>
    );
  return <span className="muted">–</span>;
}

// ---------- A segmented switch ----------

export function Seg<T extends string>({
  value,
  onChange,
  options,
  label,
  wide,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; count?: number }[];
  label: string;
  wide?: boolean;
}) {
  return (
    <div className={wide ? 'od-seg od-seg-wide' : 'od-seg'} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          <span>{o.label}</span>
          {o.count !== undefined && <span className="od-seg-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

// ---------- A centred dialog ----------

/** A small centred dialog (a question, a reason, a short form). Back and Escape close it. */
export function Modal({
  title,
  children,
  actions,
  onClose,
  tone,
  wide,
}: {
  title: ReactNode;
  children?: ReactNode;
  actions: ReactNode;
  onClose: () => void;
  tone?: 'danger';
  wide?: boolean;
}) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => (box.current ? activateDrawer(box.current, () => close.current()) : undefined), []);
  useBackClose(true, () => close.current());
  return (
    <>
      <div className="scrim od-modal-scrim" onClick={() => close.current()} />
      <div
        ref={box}
        className="od-modal"
        data-tone={tone}
        data-wide={wide || undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <h2 id={titleId} className="od-modal-title">
          {title}
        </h2>
        {children && <div className="od-modal-body">{children}</div>}
        <div className="od-modal-actions">{actions}</div>
      </div>
    </>
  );
}

/** "Are you sure?" for one change; `run` throws to show the office's refusal in place. */
export function Confirm({
  title,
  body,
  confirmLabel,
  danger,
  run,
  onClose,
}: {
  title: ReactNode;
  body?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  run: () => Promise<unknown>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await run();
      setBusy(false);
      onClose();
    } catch (e) {
      setBusy(false);
      setError(errText(e));
    }
  };
  return (
    <Modal
      title={title}
      tone={danger ? 'danger' : undefined}
      onClose={() => !busy && onClose()}
      actions={
        <>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={danger ? 'btn btn-danger' : 'btn btn-primary'} disabled={busy} aria-busy={busy || undefined} onClick={() => void go()}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      {body && <div className="muted">{body}</div>}
      <ErrorNotice error={error} />
    </Modal>
  );
}

// ---------- A small menu ----------

export interface MenuItem {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  hidden?: boolean;
}

/** A "more" button with a short list under it; closes on a pick, a click outside or Escape. */
export function MenuButton({ items, label, children, className }: { items: MenuItem[]; label: string; children?: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', off);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', off);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const shown = items.filter((i) => !i.hidden);
  if (!shown.length) return null;
  return (
    <div className="od-menu" ref={box} data-no-row-click>
      <button
        type="button"
        className={className ?? (children ? 'btn' : 'btn btn-ghost od-icon-btn')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={children ? undefined : label}
        title={children ? undefined : label}
        onClick={() => setOpen((o) => !o)}
      >
        {children ?? <DotsThreeVerticalIcon size={18} weight="bold" aria-hidden="true" />}
      </button>
      {open && (
        <div className="od-menu-list" role="menu">
          {shown.map((i) => (
            <button
              key={i.label}
              type="button"
              role="menuitem"
              data-danger={i.danger || undefined}
              disabled={i.disabled}
              onClick={() => {
                setOpen(false);
                i.onClick();
              }}
            >
              {i.icon}
              <span>{i.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- Pick a file from the office's file store ----------

/** Search the company's files and pick one (a pack item, a file for AI to work from, a Word template). */
export function FilePickerDrawer({
  title,
  branchId,
  filter,
  onPick,
  onClose,
  note,
}: {
  title: string;
  branchId?: string | null;
  filter?: (f: OfficeFileLite) => boolean;
  onPick: (f: OfficeFileLite) => void;
  onClose: () => void;
  note?: ReactNode;
}) {
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setAsked(q), 300);
    return () => clearTimeout(t);
  }, [q]);
  const found = useLoad(() => docsApi.findFiles({ q: asked, branchId, limit: 40 }), [asked, branchId]);
  const rows = (found.data?.rows ?? []).filter((f) => f.status !== 'failed' && (!filter || filter(f)));
  return (
    <Drawer title={title} sub={note} onClose={onClose}>
      <div className="od-stack">
        <label className="field">
          <span className="label">Search files</span>
          <input className="input" type="search" value={q} autoFocus placeholder="Name or words in the file" onChange={(e) => setQ(e.target.value)} />
        </label>
        <ErrorNotice error={found.error} />
        {found.loading && !found.data ? (
          <p className="muted">Looking…</p>
        ) : !rows.length ? (
          <p className="muted">{asked ? `No file matches “${asked}”.` : 'No files here yet. Upload them in Files first.'}</p>
        ) : (
          <ul className="od-pick-list">
            {rows.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => {
                    onPick(f);
                    onClose();
                  }}
                >
                  <FileTile mime={f.mime} name={f.name} size="sm" />
                  <span className="od-pick-text">
                    <b data-no-translate>{f.name}</b>
                    <small>
                      <span data-no-translate>{[f.folder, f.branch_name].filter(Boolean).join(' · ')}</span>
                      {f.folder || f.branch_name ? ' · ' : ''}
                      {fileSize(f.size)} · {ago(f.created_at)}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Drawer>
  );
}

/** A company picker from the office's companies (searchable once the list is long). */
export function CompanyField({
  value,
  onChange,
  companies,
  label = 'Company',
  allowNone,
}: {
  value: string;
  onChange: (v: string) => void;
  companies: OfficeCompany[];
  label?: string;
  /** The words for "no company" (an empty value), when that may be chosen. */
  allowNone?: string;
}) {
  const options: SelectOption[] = [
    ...(allowNone !== undefined ? [{ value: '', label: allowNone }] : []),
    ...[...companies].sort((a, b) => a.name.localeCompare(b.name)).map((c) => ({ value: c.id, label: c.name })),
  ];
  return (
    <div className="field">
      <span className="label">{label}</span>
      <SearchSelect value={value} onChange={onChange} options={options} aria-label={label} placeholder="Pick a company" />
    </div>
  );
}

// ---------- Pick several (companies, places) ----------

/**
 * P154: several values from a long list (the office's MultiSelect): a searchable picker adds one, each picked value is
 * a chip with a remove button. `max` stops adding past the office's limit.
 */
export function MultiPick({
  label,
  value,
  onChange,
  options,
  placeholder = 'Add one',
  max,
  hideLabel,
}: {
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
  options: SelectOption[];
  placeholder?: string;
  max?: number;
  hideLabel?: boolean;
}) {
  const left = options.filter((o) => !value.includes(o.value));
  const full = max !== undefined && value.length >= max;
  const nameOf = (v: string) => options.find((o) => o.value === v)?.label ?? v;
  return (
    <div className="field od-multi">
      {!hideLabel && <span className="label">{label}</span>}
      {value.length > 0 && (
        <ul className="od-multi-chips" aria-label={label}>
          {value.map((v) => (
            <li key={v}>
              <span data-no-translate>{nameOf(v)}</span>
              <button type="button" aria-label={`Remove ${nameOf(v)}`} title="Remove" onClick={() => onChange(value.filter((x) => x !== v))}>
                <XIcon size={13} weight="bold" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!full && left.length > 0 && (
        <SearchSelect
          key={value.join(',')}
          value=""
          onChange={(v) => v && onChange([...value, v])}
          options={left}
          aria-label={label}
          placeholder={placeholder}
          clearable={false}
        />
      )}
      {full && <small className="muted">That is the most you can pick.</small>}
    </div>
  );
}
