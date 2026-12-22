/**
 * P212: sharing in the Library. The Share dialog (pick people, units or companies, and see who has it already), and the
 * two lists: "Shared with me" (from whom) and "Shared by me" (to whom, with a way to stop).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowLeftIcon, BuildingsIcon, CaretRightIcon, CheckIcon, MagnifyingGlassIcon, ShareNetworkIcon, UserIcon, UsersThreeIcon, XIcon } from '@phosphor-icons/react';
import { Empty } from '../../../kit';
import { ErrorNotice, dateLabel, useLoad, useToast } from '../../../ui';
import { fileSize, kindLabel, library } from '../../../api/office-library';
import { sharing, type LibShare, type ShareKind, type ShareTarget, type ShareWhat } from '../../../api/office-library-share';
import { DialogShell, FileGlyph, FolderGlyph, ago, filesWord } from './browse-common';
import { useDebounced, usePaged } from './explorer-paged';

const KIND_ICON: Record<ShareKind, typeof UserIcon> = { person: UserIcon, unit: UsersThreeIcon, company: BuildingsIcon };
const KIND_HEAD: Record<ShareKind, string> = { unit: 'Central departments', company: 'Companies', person: 'People' };

function KindIcon({ kind, size = 17 }: { kind: ShareKind; size?: number }) {
  const I = KIND_ICON[kind];
  return <I size={size} weight="duotone" aria-hidden="true" />;
}

const same = (a: ShareTarget, b: { kind: ShareKind; id: string }) => a.kind === b.kind && a.id === b.id;
const whatName = (w: ShareWhat) => ('folder' in w ? w.folder.split('/').pop()! : w.files.length === 1 ? w.files[0]!.name : filesWord(w.files.length));

export function ShareDialog({ what, onClose, onDone }: { what: ShareWhat; onClose: () => void; onDone?: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const needle = useDebounced(q.trim(), 250);
  const [picked, setPicked] = useState<ShareTarget[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const found = useLoad(() => sharing.targets(needle), [needle]);
  const single = 'folder' in what || what.files.length === 1;
  const now = useLoad(() => (single ? sharing.of(what) : Promise.resolve([] as LibShare[])), []);

  const toggle = (t: ShareTarget) => setPicked((p) => (p.some((x) => same(x, t)) ? p.filter((x) => !same(x, t)) : [...p, t]));
  const has = (t: ShareTarget) => (now.data ?? []).some((s) => s.to_kind === t.kind && s.to_id === t.id);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await sharing.share(what, picked, note);
      toast(picked.length === 1 ? `Shared with ${picked[0]!.name}.` : `Shared with ${picked.length}.`);
      setBusy(false);
      onDone?.();
      onClose();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const groups = (['unit', 'company', 'person'] as ShareKind[]).map((k) => ({ k, rows: (found.data ?? []).filter((t) => t.kind === k) })).filter((g) => g.rows.length);

  return (
    <DialogShell
      wide
      busy={busy}
      onClose={onClose}
      title="Share"
      sub={
        <>
          <span data-no-translate>{whatName(what)}</span> · they can open and download it, not change it.
        </>
      }
    >
      <div className="libs-share">
        {picked.length > 0 && (
          <div className="libs-chips" aria-label="Sharing with">
            {picked.map((t) => (
              <button key={`${t.kind}:${t.id}`} type="button" className="libs-chip" disabled={busy} onClick={() => toggle(t)} aria-label={`Take out ${t.name}`}>
                <KindIcon kind={t.kind} size={14} /> <span data-no-translate>{t.name}</span> <XIcon size={12} aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
        <label className="field">
          <span className="label">Share with</span>
          <span className="libs-search">
            <MagnifyingGlassIcon size={16} aria-hidden="true" />
            <input className="input" type="search" autoFocus autoComplete="off" value={q} placeholder="Name, unit or company" disabled={busy} onChange={(e) => setQ(e.target.value)} />
          </span>
        </label>
        <div className="libs-found" role="listbox" aria-label="Who to share with" aria-multiselectable="true" aria-busy={found.loading || undefined}>
          {found.error ? <ErrorNotice error={found.error} /> : null}
          {groups.map((g) => (
            <div key={g.k} role="group" aria-label={KIND_HEAD[g.k]}>
              <div className="libs-head">{KIND_HEAD[g.k]}</div>
              {g.rows.map((t) => {
                const on = picked.some((x) => same(x, t));
                const already = has(t);
                return (
                  <button key={t.id} type="button" role="option" aria-selected={on} className="libs-target" disabled={busy || already} onClick={() => toggle(t)}>
                    <KindIcon kind={t.kind} />
                    <span className="lib-grow">
                      <span data-no-translate>{t.name}</span>
                      {t.sub && t.kind !== 'unit' && (
                        <span className="muted small" data-no-translate>
                          {t.sub}
                        </span>
                      )}
                    </span>
                    {already ? <span className="muted small">Has it</span> : on ? <CheckIcon size={16} weight="bold" aria-hidden="true" /> : null}
                  </button>
                );
              })}
            </div>
          ))}
          {found.data && !found.data.length && <p className="muted small libs-none">Nobody matches.</p>}
          {!needle && <p className="muted small libs-none">Type a name to find a person or a company.</p>}
        </div>
        <label className="field">
          <span className="label">Note (optional)</span>
          <input className="input" value={note} maxLength={300} disabled={busy} placeholder="What it is for" onChange={(e) => setNote(e.target.value)} />
        </label>
        {(now.data?.length ?? 0) > 0 && (
          <section>
            <div className="libs-head">Has it now</div>
            <ShareRows shares={now.data!} onChanged={now.reload} />
          </section>
        )}
        {error && <ErrorNotice error={error} />}
        <div className="dt-dialog-actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !picked.length} aria-busy={busy || undefined} onClick={() => void go()}>
            {busy ? 'Sharing…' : 'Share'}
          </button>
        </div>
      </div>
    </DialogShell>
  );
}

/** Who has a file or folder, from whom, and a way to stop it. */
export function ShareRows({ shares, onChanged }: { shares: LibShare[]; onChanged: () => void }) {
  return (
    <ul className="libs-rows">
      {shares.map((s) => (
        <li key={s.id}>
          <KindIcon kind={s.to_kind} />
          <span className="lib-grow">
            <span data-no-translate>{s.to_name}</span>
            <span className="muted small">
              from <span data-no-translate>{s.by_name}</span> · {dateLabel(s.created_at)}
              {s.folder ? (
                <>
                  {' '}
                  · with the folder <span data-no-translate>{s.folder.split('/').pop()}</span>
                </>
              ) : null}
            </span>
          </span>
          {s.can_stop && <StopButton share={s} onChanged={onChanged} />}
        </li>
      ))}
    </ul>
  );
}

function StopButton({ share, onChanged, label = 'Stop' }: { share: LibShare; onChanged: () => void; label?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      disabled={busy}
      aria-label={`Stop sharing with ${share.to_name}`}
      onClick={() => {
        setBusy(true);
        sharing.stop(share.id).then(
          () => {
            toast('No longer shared.');
            onChanged();
          },
          (e: unknown) => {
            setBusy(false);
            toast(e instanceof Error ? e.message : String(e));
          },
        );
      }}
    >
      {label}
    </button>
  );
}

/** One thing shared, with everyone it went to (Shared by me shows a file once, not once per person). */
interface Group {
  key: string;
  first: LibShare;
  all: LibShare[];
}
function grouped(list: LibShare[], byMe: boolean): Group[] {
  const m = new Map<string, Group>();
  for (const s of list) {
    const what = s.file ? s.file.id : `${s.branch_id}|${s.department_id ?? ''}|${s.folder}`;
    const key = byMe ? what : `${what}|${s.by_user_id}`;
    const g = m.get(key);
    if (g) g.all.push(s);
    else m.set(key, { key, first: s, all: [s] });
  }
  return [...m.values()];
}

export function SharesView({ box, onOpen, onShare }: { box: 'with_me' | 'by_me'; onOpen: (id: string, ids: string[]) => void; onShare: (w: ShareWhat) => void }) {
  const list = useLoad(() => sharing.list(box), [box]);
  const [q, setQ] = useState('');
  const [inside, setInside] = useState<LibShare | null>(null);
  useEffect(() => setInside(null), [box]);
  const byMe = box === 'by_me';
  if (inside) return <SharedFolder share={inside} onBack={() => setInside(null)} onOpen={onOpen} />;
  if (list.error) return <ErrorNotice error={list.error} />;
  if (!list.data) return <div className="lib-skeleton-line" aria-busy="true" />;
  if (!list.data.length)
    return byMe ? (
      <Empty title="You have not shared anything yet">Open a file and press Share, or right-click a file or folder and choose Share.</Empty>
    ) : (
      <Empty title="Nothing is shared with you yet">When someone shares a file with you, your unit or your company, it shows here with who sent it.</Empty>
    );
  const needle = q.trim().toLowerCase();
  const rows = grouped(list.data, byMe).filter((g) => {
    if (!needle) return true;
    const s = g.first;
    return [s.file?.title, s.file?.name, s.folder, s.by_name, s.place, s.note, ...g.all.map((x) => x.to_name)].some((t) => (t ?? '').toLowerCase().includes(needle));
  });
  const ids = rows.flatMap((g) => (g.first.file ? [g.first.file.id] : []));
  return (
    <div className="lib-stack">
      {list.data.length > 8 && (
        <div className="libx-find libx-find-wide">
          <input type="search" value={q} placeholder={byMe ? 'Search by file or person' : 'Search by file or who sent it'} aria-label="Search shared files" onChange={(e) => setQ(e.target.value)} />
        </div>
      )}
      <div className="libx-simple-list" role="list" aria-label={byMe ? 'Shared by me' : 'Shared with me'}>
        {rows.map(({ key, first: s, all }) => {
          const name = s.file ? s.file.title || s.file.name : s.folder!.split('/').pop()!;
          const to = all.map((x) => x.to_name);
          const who: ReactNode = byMe ? (
            <>
              To <b data-no-translate>{to.slice(0, 3).join(', ')}</b>
              {to.length > 3 ? ` and ${to.length - 3} more` : ''}
            </>
          ) : (
            <>
              From <b data-no-translate>{s.by_name}</b>
              {s.to_kind !== 'person' ? (
                <>
                  {' '}
                  to <span data-no-translate>{s.to_name}</span>
                </>
              ) : null}
            </>
          );
          return (
            <div key={key} role="listitem" className="libx-simple-row">
              <button type="button" className="libx-simple-main" onClick={() => (s.file ? onOpen(s.file.id, ids) : setInside(s))}>
                {s.file ? <FileGlyph f={s.file} size={22} /> : <FolderGlyph size={22} />}
                <span className="libx-row-text">
                  <span className="libx-name" data-no-translate>
                    {name}
                  </span>
                  <span className="libx-sub libs-who">{who}</span>
                  <span className="libx-sub libx-meta">
                    <span>{s.file ? kindLabel(s.file.kind) : filesWord(s.folder_files)}</span>
                    {s.file ? <span>{fileSize(s.file.size)}</span> : null}
                    <span>{ago(s.created_at)}</span>
                    {s.note ? <span data-no-translate>{s.note}</span> : null}
                  </span>
                </span>
                {s.folder ? <CaretRightIcon size={15} aria-hidden="true" /> : null}
              </button>
              {byMe ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onShare(s.file ? { files: [{ id: s.file.id, name }] } : { folder: s.folder!, space: { branchId: s.branch_id!, departmentId: s.department_id } })}
                >
                  <ShareNetworkIcon size={15} aria-hidden="true" /> Change
                </button>
              ) : s.to_kind === 'person' && s.can_stop ? (
                <StopButton share={s} onChanged={list.reload} label="Remove" />
              ) : null}
            </div>
          );
        })}
      </div>
      {!rows.length && <p className="muted small">Nothing matches.</p>}
    </div>
  );
}

function SharedFolder({ share, onBack, onOpen }: { share: LibShare; onBack: () => void; onOpen: (id: string, ids: string[]) => void }) {
  const files = usePaged(`share|${share.id}`, (cursor) => library.files({ share: share.id, limit: 50, cursor }));
  const base = share.folder!;
  return (
    <div className="lib-stack">
      <div className="lib-row-actions">
        <button type="button" className="btn btn-sm" onClick={onBack}>
          <ArrowLeftIcon size={15} aria-hidden="true" /> Back
        </button>
        <span className="lib-inline">
          <FolderGlyph size={18} open /> <b data-no-translate>{base.split('/').pop()}</b>
        </span>
        <span className="muted small">
          <span data-no-translate>{share.place}</span> · from <span data-no-translate>{share.by_name}</span>
        </span>
      </div>
      {files.error ? <ErrorNotice error={files.error} /> : null}
      {files.loading && !files.items.length ? <div className="lib-skeleton-line" aria-busy="true" /> : null}
      {!files.loading && !files.items.length && !files.error ? <Empty title="This folder is empty">New files put in it show here.</Empty> : null}
      <div className="libx-simple-list" role="list">
        {files.items.map((f) => (
          <div key={f.id} role="listitem" className="libx-simple-row">
            <button type="button" className="libx-simple-main" onClick={() => onOpen(f.id, files.items.map((x) => x.id))}>
              <FileGlyph f={f} size={22} />
              <span className="libx-row-text">
                <span className="libx-name" data-no-translate>
                  {f.title || f.name}
                </span>
                <span className="libx-sub libx-meta">
                  <span>{kindLabel(f.kind)}</span>
                  <span>{fileSize(f.size)}</span>
                  <span>{ago(f.created_at)}</span>
                  {f.folder && f.folder !== base ? <span data-no-translate>{f.folder.slice(base.length + 1)}</span> : null}
                </span>
              </span>
            </button>
          </div>
        ))}
      </div>
      {files.next && (
        <div className="lib-more">
          <button type="button" className="btn" disabled={files.more} onClick={files.loadMore}>
            {files.more ? 'Loading…' : 'Show more'}
          </button>
        </div>
      )}
    </div>
  );
}
