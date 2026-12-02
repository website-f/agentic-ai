/**
 * P154 (owner, 1 Dec 2026: "make sure we got all from agentic library side must have in the prima side"): SharePoint and
 * OneDrive folders in the guidelines, ported from the office (apps/web/src/pages/library-hub/linked-sources.tsx, P80 and
 * P120). A manager pastes a folder's link, sees what it opens, picks who it is for and connects it; the files stay in
 * SharePoint and only their searchable text is kept, so agents find and cite them. Each folder can be synced now, its
 * files listed, turned into AI SOP drafts, or disconnected. Anyone else pastes a link and asks; the person above them
 * approves it on their Approvals page. The office decides every rule (api/routers/linked_sources.py).
 *
 * P171 (Fitri, 2 Dec 2026: "SharePoint links are detected, but OneDrive links are not ... why is it not in the Documents
 * tab?"): what kind of link was pasted shows under the box, "Which links work?" lists the accepted shapes, a personal
 * OneDrive link (onedrive.live.com, 1drv.ms) offers to connect the person's personal Microsoft account, and the same card
 * opens from the Documents and Files tabs (LinkedButton, LinkedDialog) as well as the Guidelines tab.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowSquareOutIcon,
  ArrowsClockwiseIcon,
  CaretDownIcon,
  CloudIcon,
  FileTextIcon,
  FolderSimpleIcon,
  LinkBreakIcon,
  LinkIcon,
  QuestionIcon,
  SparkleIcon,
} from '@phosphor-icons/react';
import { Card } from '../../../kit';
import { SearchSelect } from '../../../SearchSelect';
import { ErrorNotice, useLoad, useToast } from '../../../ui';
import type { OfficeCompany, OfficeMe } from '../../../api/office';
import { OfficeError } from '../../../api/office';
import { linkKind, linkedApi, looksLikeLink, type LinkKind, type LinkPreview, type LinkedList, type LinkedSource } from '../../../api/office-docs';
import { Confirm, ago, errText, useCompanies, useMe } from './docs-shared';
import { DialogShell } from './browse-common';

const EVERY = 'all';
const BAD_LINK = 'Paste a link that starts with https:// on sharepoint.com, onedrive.live.com or 1drv.ms.';
/** P171: the office's answer when a personal OneDrive link has no personal Microsoft account to open it. */
const PERSONAL_NEEDED = 'personal_onedrive_needed';

const KIND_TEXT: Record<LinkKind, string> = {
  sharepoint: 'SharePoint link',
  sharepoint_list: 'SharePoint list',
  onedrive: 'OneDrive for work link',
  onedrive_personal: 'Personal OneDrive link: it opens with your personal Microsoft account (Outlook.com, Hotmail)',
};

/** P171: says what was pasted, before it is checked ("SharePoint links are detected, but OneDrive links are not"). */
function LinkKindNote({ url }: { url: string }) {
  const kind = linkKind(url);
  if (!kind) return null;
  return (
    <small className="od-linked-kind" data-kind={kind}>
      <CloudIcon size={13} aria-hidden="true" /> {KIND_TEXT[kind]}
    </small>
  );
}

/** P171: which links work, with an example of each (the office reads every one of these). */
export function LinkHelp() {
  return (
    <details className="od-linked-help">
      <summary>
        <QuestionIcon size={14} aria-hidden="true" /> Which links work?
      </summary>
      <div className="od-stack-tight small">
        <p>
          Link a whole folder (or one file) from SharePoint or OneDrive instead of uploading its files one by one. It is opened with your own Microsoft 365
          sign-in, read only, so only what you can already open is read. No separate OneDrive connection is needed for OneDrive for work.
        </p>
        <ul className="od-linked-examples">
          <li>
            <b>Share or Copy link</b> in SharePoint or OneDrive{' '}
            <span className="muted" data-no-translate>
              https://contoso.sharepoint.com/:f:/s/HR/Ab12… · https://contoso-my.sharepoint.com/:f:/g/personal/…
            </span>
          </li>
          <li>
            <b>The address bar</b> of a SharePoint folder or library{' '}
            <span className="muted" data-no-translate>
              https://contoso.sharepoint.com/sites/HR/Shared Documents/Forms/AllItems.aspx?id=…
            </span>
          </li>
          <li>
            <b>The address bar</b> of a OneDrive for work folder, yours or one shared with you{' '}
            <span className="muted" data-no-translate>
              https://contoso-my.sharepoint.com/my?id=… · …/_layouts/15/onedrive.aspx?id=…
            </span>
          </li>
          <li>
            <b>A SharePoint list</b>{' '}
            <span className="muted" data-no-translate>
              https://contoso.sharepoint.com/sites/HR/Lists/Checklist/AllItems.aspx
            </span>
          </li>
          <li>
            <b>Personal OneDrive</b>, with your personal Microsoft account (Outlook.com, Hotmail) connected{' '}
            <span className="muted" data-no-translate>
              https://1drv.ms/f/s!… · https://onedrive.live.com/?id=…
            </span>
          </li>
        </ul>
      </div>
    </details>
  );
}

/**
 * P171: a personal OneDrive link and no personal Microsoft account that may read it: connect (or reconnect) it here. The
 * person's work sign-in can never open a personal OneDrive.
 */
function PersonalOneDriveGate() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await linkedApi.msConnectPersonalOneDrive();
      window.location.href = r.url;
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };
  return (
    <div className="od-banner" data-tone="info">
      <p className="small">
        Personal OneDrive opens only with your personal Microsoft account (Outlook.com, Hotmail, Live), not your work sign-in. Connect it once and allow
        OneDrive (read only), then paste the link again. Or share the folder with your work account and link it from there.
      </p>
      <div>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} aria-busy={busy || undefined} onClick={() => void run()}>
          <CloudIcon size={14} aria-hidden="true" /> Connect my personal Microsoft account
        </button>
      </div>
      <ErrorNotice error={error} />
    </div>
  );
}

/** Who a folder may be for: every company (whole-group people), or each of their own companies. */
function scopeOptions(me: OfficeMe | null, companies: OfficeCompany[]): { value: string; label: string }[] {
  const sc = me?.scope;
  const sorted = [...companies].sort((a, b) => a.name.localeCompare(b.name));
  if (!sc || sc.kind === 'all') return [{ value: EVERY, label: 'Every company' }, ...sorted.map((b) => ({ value: b.id, label: b.name }))];
  const ids = sc.branches?.length ? sc.branches.map((b) => b.id) : sc.branch_id ? [sc.branch_id] : [];
  return ids.flatMap((bid) => {
    const b = companies.find((x) => x.id === bid);
    return b ? [{ value: b.id, label: b.name }] : [];
  });
}

/** The person's Microsoft 365 sign-in, as far as reading SharePoint goes. */
function useMs() {
  const [v, setV] = useState(0);
  const ms = useLoad(async () => {
    const config = await linkedApi.msConfig().catch(() => ({ configured: false }));
    const account = config.configured ? await linkedApi.msAccount().catch(() => ({ connected: false, files_ok: false })) : null;
    return { configured: config.configured, connected: !!account?.connected, filesOk: account?.files_ok !== false };
  }, [v]);
  return { ...ms, recheck: () => setV((x) => x + 1) };
}

function useReconnect() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await linkedApi.msConnectWithFiles();
      window.location.href = r.url;
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function MsGate({ configured, connected }: { configured: boolean; connected: boolean }) {
  const reconnect = useReconnect();
  if (!configured) return <p className="muted small">Microsoft 365 is not set up yet. An admin sets it up in the office's Channels, Microsoft 365.</p>;
  return (
    <div className="od-banner" data-tone="warn">
      <p className="small">
        {connected
          ? 'Reconnect Microsoft 365 once to allow SharePoint. Microsoft asks you to allow reading your files (read only).'
          : 'Connect your Microsoft 365 first. Folders are opened with your own sign-in, so only what you can already open is read.'}
      </p>
      <div>
        <button type="button" className="btn btn-sm btn-primary" disabled={reconnect.busy} aria-busy={reconnect.busy || undefined} onClick={() => void reconnect.run()}>
          {connected ? 'Reconnect Microsoft 365 to allow SharePoint' : 'Connect Microsoft 365'}
        </button>
      </div>
      <ErrorNotice error={reconnect.error} />
    </div>
  );
}

/** Back from the Microsoft sign-in (?ms=connected|error&msg=...): one message, then the address is cleaned. P154: the
 * office sends that way back on into Prima as #library/guidelines%3Fms%3D...; either place is read. */
function useSharePointReturn(onBack: () => void) {
  const toast = useToast();
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hashTab = (() => {
      try {
        return decodeURIComponent(window.location.hash.replace(/^#library\//, ''));
      } catch {
        return '';
      }
    })();
    const inHash = hashTab.startsWith('guidelines?') ? new URLSearchParams(hashTab.slice('guidelines?'.length)) : null;
    const v = params.get('ms') ?? inHash?.get('ms');
    if (!v) return;
    const msg = params.get('msg') ?? inHash?.get('msg');
    toast(v === 'connected' || v === 'ok' ? 'Microsoft 365 reconnected. You can link SharePoint folders now.' : (msg?.slice(0, 300) || 'Microsoft sign-in failed.'));
    params.delete('ms');
    params.delete('msg');
    const rest = params.toString();
    try {
      window.history.replaceState(window.history.state, '', window.location.pathname + (rest ? `?${rest}` : '') + (inHash ? '#library/guidelines' : window.location.hash));
    } catch {
      /* ignore */
    }
    onBack();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * The SharePoint and OneDrive card on the Guidelines tab. Nothing is drawn for people who may not see any. P171: `bare`
 * draws it without its card (inside LinkedDialog, from the Documents and Files tabs).
 */
export function LinkedSources({ me, companies, onChanged, bare = false }: { me: OfficeMe | null; companies: OfficeCompany[]; onChanged?: () => void; bare?: boolean }) {
  const [version, setVersion] = useState(0);
  const list = useLoad(() => linkedApi.list(), [version]);
  const ms = useMs();
  const reload = () => {
    setVersion((v) => v + 1);
    onChanged?.();
  };
  useSharePointReturn(() => {
    ms.recheck();
    setVersion((v) => v + 1);
  });
  // A folder is read in the background: look again every few seconds while one is syncing.
  const syncing = !!list.data?.sources.some((s) => s.status === 'syncing');
  const reloadList = list.reload;
  useEffect(() => {
    if (!syncing) return;
    const t = setTimeout(reloadList, 4000);
    return () => clearTimeout(t);
  }, [syncing, list.data, reloadList]);

  const data: LinkedList | null = list.data;
  if (!data) return list.error ? <ErrorNotice error={list.error} /> : bare ? <p className="muted small">Loading…</p> : null;
  if (!data.can_connect && !data.can_request && !data.sources.length)
    return bare ? <p className="muted small">Only owners, admins and managers link folders here. Ask the person you report to.</p> : null;
  const options = scopeOptions(me, companies);
  const msReady = !!ms.data && ms.data.configured && ms.data.connected && ms.data.filesOk;
  const body = (
      <div className="od-stack">
        {(data.can_connect || data.can_request) && <LinkHelp />}
        {ms.loading && !ms.data ? (
          <p className="muted small">Checking your Microsoft 365…</p>
        ) : data.can_connect || data.can_request ? (
          msReady ? (
            data.can_connect ? (
              <ConnectForm maxFiles={data.max_files} options={options} onConnected={reload} onNeedsMs={ms.recheck} />
            ) : (
              <RequestForm options={options} onNeedsMs={ms.recheck} />
            )
          ) : (
            <>
              <MsGate configured={!!ms.data?.configured} connected={!!ms.data?.connected} />
              {/* P160: Microsoft 365 blocked for this person: they still send the link, and the approver opens it. */}
              {ms.data?.configured && <RequestForm options={options} onNeedsMs={ms.recheck} unopened />}
            </>
          )
        ) : null}
        {data.sources.length > 0 && (
          <ul className="od-linked-list" aria-label="Linked folders">
            {data.sources.map((s) => (
              <SourceCard key={s.id} s={s} canDraft={data.can_draft_sops} onChanged={reload} />
            ))}
          </ul>
        )}
      </div>
  );
  if (bare) return body;
  return (
    <Card id="sharepoint" title="SharePoint and OneDrive" sub="Files stay in SharePoint. Only their searchable text is kept here, so agents find and cite them.">
      {body}
    </Card>
  );
}

/**
 * P171 (Fitri, 2 Dec 2026: "why is it not in the Documents tab?"): the SharePoint and OneDrive card in a dialog, opened
 * from the Documents and Files tabs.
 */
export function LinkedDialog({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const me = useMe();
  const companies = useCompanies();
  return (
    <DialogShell
      wide
      title="Link a SharePoint or OneDrive folder"
      sub="Files stay in SharePoint or OneDrive. Only their searchable text is kept here, so agents find and cite them, and it follows changes every few hours."
      onClose={onClose}
    >
      <div className="od-linked-dialog">
        <LinkedSources bare me={me.data} companies={companies.data ?? []} onChanged={onChanged} />
      </div>
      <div className="dt-dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </DialogShell>
  );
}

/**
 * P171: "Link SharePoint or OneDrive", with how many folders are linked. Drawn only for people who may link or ask for a
 * folder, or who can see linked folders.
 */
export function LinkedButton({ className = 'btn', label, onChanged }: { className?: string; label?: ReactNode; onChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const list = useLoad(() => linkedApi.list().catch(() => null), [version]);
  const d = list.data;
  if (!d || (!d.can_connect && !d.can_request && !d.sources.length)) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} title="Link a SharePoint or OneDrive folder instead of uploading its files">
        <CloudIcon size={15} aria-hidden="true" /> {label ?? 'Link SharePoint or OneDrive'}
        {d.sources.length > 0 && <span className="libx-count libx-count-soft">{d.sources.length}</span>}
      </button>
      {open && (
        <LinkedDialog
          onClose={() => {
            setOpen(false);
            setVersion((v) => v + 1);
          }}
          onChanged={onChanged}
        />
      )}
    </>
  );
}

function ConnectForm({
  maxFiles,
  options,
  onConnected,
  onNeedsMs,
}: {
  maxFiles: number;
  options: { value: string; label: string }[];
  onConnected: () => void;
  onNeedsMs: () => void;
}) {
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState<'check' | 'connect' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsPersonal, setNeedsPersonal] = useState(false);
  const scope = picked && options.some((o) => o.value === picked) ? picked : (options[0]?.value ?? EVERY);

  const check = async (e: FormEvent) => {
    e.preventDefault();
    if (!looksLikeLink(url)) return setError(BAD_LINK);
    setBusy('check');
    setError(null);
    setNeedsPersonal(false);
    try {
      setPreview(await linkedApi.preview(url));
    } catch (err) {
      setPreview(null);
      if (err instanceof OfficeError && err.code === 'files_not_allowed') onNeedsMs();
      if (err instanceof OfficeError && err.code === PERSONAL_NEEDED) setNeedsPersonal(true);
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  };
  const connect = async () => {
    setBusy('connect');
    setError(null);
    try {
      const s = await linkedApi.connect(url, scope === EVERY ? null : scope);
      setUrl('');
      setPreview(null);
      toast(`${s.name} is connected. Its files are being read now.`);
      onConnected();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="od-stack">
      <form className="od-linked-form" onSubmit={(e) => void check(e)}>
        <input
          className="input"
          type="url"
          inputMode="url"
          autoComplete="off"
          value={url}
          aria-label="SharePoint or OneDrive link"
          placeholder="Paste a SharePoint or OneDrive folder link"
          onChange={(e) => {
            setUrl(e.target.value);
            setPreview(null);
            setNeedsPersonal(false);
          }}
        />
        <button className="btn" disabled={!url.trim() || busy !== null} aria-busy={busy === 'check' || undefined}>
          <LinkIcon size={16} aria-hidden="true" /> {busy === 'check' ? 'Checking…' : 'Check link'}
        </button>
      </form>
      <LinkKindNote url={url} />
      <ErrorNotice error={error} />
      {needsPersonal && <PersonalOneDriveGate />}
      {preview && (
        <div className="od-linked-preview">
          <div className="od-linked-name">
            {preview.is_folder ? <FolderSimpleIcon size={20} weight="duotone" aria-hidden="true" /> : <FileTextIcon size={20} weight="duotone" aria-hidden="true" />}
            <div className="od-stack-tight">
              <b data-no-translate>{preview.name}</b>
              <small className="muted">
                {preview.files === 1 ? '1 file will be read' : `${preview.files} files will be read`}
                {preview.skipped ? ` · ${preview.skipped} other files (pictures, zips) are left out` : ''}
              </small>
              {preview.partial && <small className="muted">A big folder: these are the files found so far. Connecting reads all of it.</small>}
              {preview.capped && <small className="od-crit">This folder is large: only the first {maxFiles} files are read.</small>}
              {preview.already && <small className="od-crit">This folder is in the Library already.</small>}
            </div>
          </div>
          {options.length > 1 && (
            <label className="field">
              <span className="label">Who it is for</span>
              <SearchSelect value={scope} onChange={setPicked} options={options} aria-label="Who it is for" />
            </label>
          )}
          <div className="od-linked-actions">
            <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => setPreview(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy !== null || preview.already || !preview.files || !options.length}
              aria-busy={busy === 'connect' || undefined}
              onClick={() => void connect()}
            >
              <CloudIcon size={16} aria-hidden="true" /> {busy === 'connect' ? 'Connecting…' : 'Connect'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const REQUEST_STATUS: Record<string, { label: string; tone: string }> = {
  pending: { label: 'Waiting', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  declined: { label: 'Declined', tone: 'crit' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

function RequestForm({
  options,
  onNeedsMs,
  unopened = false,
}: {
  options: { value: string; label: string }[];
  onNeedsMs: () => void;
  unopened?: boolean;
}) {
  const toast = useToast();
  const [version, setVersion] = useState(0);
  const asks = useLoad(() => linkedApi.myRequests().catch(() => ({ mine: [] })), [version]);
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsPersonal, setNeedsPersonal] = useState(false);
  const company = picked && options.some((o) => o.value === picked) ? picked : (options[0]?.value ?? null);
  const mine = (asks.data?.mine ?? []).filter((r) => r.kind === 'library_link').slice(0, 5);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!looksLikeLink(url)) return setError(BAD_LINK);
    setBusy(true);
    setError(null);
    try {
      const r = await linkedApi.ask(url, company === EVERY ? null : company, note);
      setUrl('');
      setNote('');
      toast(r.approver_name ? `Sent to ${r.approver_name} for approval.` : 'Sent for approval.');
      setVersion((v) => v + 1);
    } catch (err) {
      if (err instanceof OfficeError && err.code === 'files_not_allowed') onNeedsMs();
      setNeedsPersonal(err instanceof OfficeError && err.code === PERSONAL_NEEDED);
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="od-stack">
      {unopened ? (
        <p className="muted small">
          Cannot connect Microsoft 365? Paste the folder link anyway. The person you report to opens it with their own Microsoft 365 when they approve it, then its files join the Library.
        </p>
      ) : (
        <p className="muted small">Paste a SharePoint or OneDrive folder link. The person you report to approves it on their Approvals page, then its files join the Library.</p>
      )}
      <form className="od-stack" onSubmit={(e) => void submit(e)}>
        <div className="od-linked-form">
          <input
            className="input"
            type="url"
            inputMode="url"
            autoComplete="off"
            value={url}
            aria-label="SharePoint or OneDrive link"
            placeholder="Paste a SharePoint or OneDrive folder link"
            onChange={(e) => setUrl(e.target.value)}
          />
        </div>
        <LinkKindNote url={url} />
        {options.length > 1 && (
          <label className="field">
            <span className="label">For which company</span>
            <SearchSelect value={company ?? ''} onChange={setPicked} options={options} aria-label="For which company" />
          </label>
        )}
        <input
          className="input"
          value={note}
          maxLength={1000}
          aria-label="Why you ask"
          placeholder="What is in it, and why the team needs it (optional)"
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="od-linked-actions">
          <button className="btn btn-primary" disabled={busy || !url.trim() || !company} aria-busy={busy || undefined}>
            <CloudIcon size={16} aria-hidden="true" /> {busy ? 'Sending…' : 'Ask for approval'}
          </button>
        </div>
      </form>
      <ErrorNotice error={error} />
      {needsPersonal && <PersonalOneDriveGate />}
      {mine.length > 0 && (
        <ul className="od-linked-files" aria-label="My folder requests">
          {mine.map((r) => (
            <li key={r.id}>
              <div className="od-row-tight">
                <FolderSimpleIcon size={15} aria-hidden="true" />
                <b data-no-translate>{r.title}</b>
              </div>
              <span className="chip" data-tone={REQUEST_STATUS[r.status]?.tone ?? 'neutral'}>
                {REQUEST_STATUS[r.status]?.label ?? r.status}
              </span>
              {r.status === 'declined' && r.decision_note && (
                <small className="muted" style={{ flexBasis: '100%' }} data-no-translate>
                  {r.decision_note}
                </small>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function StatusChip({ s }: { s: LinkedSource }) {
  if (s.status === 'syncing')
    return (
      <span className="chip" data-tone="info">
        Reading…
      </span>
    );
  if (s.status === 'needs_reconnect')
    return (
      <span className="chip" data-tone="warn">
        Needs reconnect
      </span>
    );
  if (s.status === 'error')
    return (
      <span className="chip" data-tone="crit">
        Could not sync
      </span>
    );
  return (
    <span className="chip" data-tone="ok">
      Up to date
    </span>
  );
}

function SourceCard({ s, canDraft, onChanged }: { s: LinkedSource; canDraft: boolean; onChanged: () => void }) {
  const toast = useToast();
  const reconnect = useReconnect();
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState<'sync' | 'draft' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filesVersion, setFilesVersion] = useState(0);
  const run = async (what: 'sync' | 'draft') => {
    setBusy(what);
    setError(null);
    try {
      if (what === 'sync') {
        await linkedApi.sync(s.id);
        toast(`Syncing ${s.name} now.`);
        setFilesVersion((v) => v + 1);
        onChanged();
      } else {
        const r = await linkedApi.draftSops(s.id);
        toast(
          r.count === 1
            ? '1 SOP draft is being written. It waits on the AI SOPs tab for your approval.'
            : `${r.count} SOP drafts are being written. They wait on the AI SOPs tab for your approval.`,
        );
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const meta = [
    s.branch_id ? s.scope_label : 'Every company',
    s.files_indexed === 1 ? '1 file indexed' : `${s.files_indexed} files indexed`,
    s.last_sync_at ? `synced ${ago(s.last_sync_at)}` : '',
    `by ${s.connected_by_name}`,
  ].filter(Boolean);
  return (
    <li className="od-linked">
      <div className="od-linked-head">
        <div className="od-linked-name">
          <FolderSimpleIcon size={22} weight="duotone" aria-hidden="true" />
          <div className="od-stack-tight">
            <a href={s.web_url} target="_blank" rel="noreferrer noopener" data-no-translate>
              {s.name} <ArrowSquareOutIcon size={13} aria-hidden="true" />
            </a>
            <small className="muted">{meta.join(' · ')}</small>
          </div>
        </div>
        <StatusChip s={s} />
      </div>
      {s.files_held > 0 && <p className="small muted">{s.files_held} held back: they hold passwords or personal data, so agents never see them.</p>}
      {s.files_failed > 0 && <p className="small muted">{s.files_failed} could not be read (too large or damaged).</p>}
      {s.capped && <p className="small od-crit">This folder is large: only the first {s.files_seen} files are read.</p>}
      {s.last_error && s.status !== 'ready' && (
        <p className="small od-crit" role="alert" data-no-translate>
          {s.last_error}
        </p>
      )}
      {s.status === 'needs_reconnect' &&
        (s.connected_by_me ? (
          <div>
            <button type="button" className="btn btn-sm btn-primary" disabled={reconnect.busy} onClick={() => void reconnect.run()}>
              Reconnect Microsoft 365 to allow SharePoint
            </button>
            <ErrorNotice error={reconnect.error} />
          </div>
        ) : (
          <p className="small muted">Ask {s.connected_by_name} to reconnect Microsoft 365, or connect the link again yourself.</p>
        ))}
      <div className="od-linked-actions">
        <button type="button" className="btn btn-sm btn-ghost" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <CaretDownIcon size={14} aria-hidden="true" style={open ? { transform: 'rotate(180deg)' } : undefined} /> Files
        </button>
        {s.can_manage && (
          <button type="button" className="btn btn-sm" disabled={busy !== null || s.status === 'syncing'} aria-busy={busy === 'sync' || undefined} onClick={() => void run('sync')}>
            <ArrowsClockwiseIcon size={14} aria-hidden="true" /> Sync now
          </button>
        )}
        {canDraft && s.files_indexed > 0 && (
          <button type="button" className="btn btn-sm" disabled={busy !== null} aria-busy={busy === 'draft' || undefined} onClick={() => void run('draft')}>
            <SparkleIcon size={14} aria-hidden="true" /> {busy === 'draft' ? 'Starting…' : 'Turn into SOP drafts'}
          </button>
        )}
        {s.can_manage && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRemoving(true)}>
            <LinkBreakIcon size={14} aria-hidden="true" /> Disconnect
          </button>
        )}
      </div>
      <ErrorNotice error={error} />
      {open && <FilesList key={filesVersion} source={s} canDraft={canDraft} />}
      {removing && (
        <Confirm
          title={`Disconnect ${s.name}?`}
          body="Agents stop finding its files. The files stay in SharePoint, untouched; you can connect the folder again any time."
          confirmLabel="Disconnect"
          danger
          run={async () => {
            await linkedApi.disconnect(s.id);
            toast('Disconnected. Its searchable text was removed.');
            onChanged();
          }}
          onClose={() => setRemoving(false)}
        />
      )}
    </li>
  );
}

const FILE_STATUS: Record<string, { label: string; tone: string }> = {
  held: { label: 'Held back', tone: 'warn' },
  empty: { label: 'No text found', tone: 'neutral' },
  too_large: { label: 'Too large', tone: 'neutral' },
  failed: { label: 'Could not read', tone: 'crit' },
};

function FilesList({ source, canDraft }: { source: LinkedSource; canDraft: boolean }) {
  const toast = useToast();
  const files = useLoad(() => linkedApi.files(source.id), [source.id]);
  const [drafting, setDrafting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const draft = async (fileId: string) => {
    setDrafting(fileId);
    setError(null);
    try {
      await linkedApi.draftSops(source.id, [fileId]);
      toast('The SOP draft is being written. It waits on the AI SOPs tab for your approval.');
    } catch (e) {
      setError(errText(e));
    } finally {
      setDrafting(null);
    }
  };
  if (files.loading && !files.data) return <p className="muted small">Loading the files…</p>;
  if (files.error) return <ErrorNotice error={files.error} />;
  if (!files.data?.length) return <p className="muted small">No files read yet.</p>;
  return (
    <>
      <ErrorNotice error={error} />
      <ul className="od-linked-files">
        {files.data.map((f) => (
          <li key={f.id}>
            <div>
              <a href={f.web_url} target="_blank" rel="noreferrer noopener" data-no-translate>
                {f.name}
              </a>
              {f.path !== f.name && (
                <small className="muted" style={{ display: 'block' }} data-no-translate>
                  {f.path}
                </small>
              )}
              {f.status === 'held' && <small className="muted" style={{ display: 'block' }}>It holds passwords or personal data, so agents never see it.</small>}
              {f.error && f.status !== 'held' && (
                <small className="muted" style={{ display: 'block' }} data-no-translate>
                  {f.error}
                </small>
              )}
            </div>
            <div className="od-row-tight">
              {f.status === 'indexed' ? (
                <span className="chip" data-tone="ok">
                  {f.passages === 1 ? 'Indexed · 1 passage' : `Indexed · ${f.passages} passages`}
                </span>
              ) : (
                <span className="chip" data-tone={FILE_STATUS[f.status]?.tone ?? 'neutral'}>
                  {FILE_STATUS[f.status]?.label ?? f.status}
                </span>
              )}
              {canDraft && f.status === 'indexed' && (
                <button type="button" className="btn btn-sm btn-ghost" disabled={drafting !== null} aria-busy={drafting === f.id || undefined} onClick={() => void draft(f.id)}>
                  <SparkleIcon size={14} aria-hidden="true" /> SOP draft
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
