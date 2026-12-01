/**
 * P156 (Fitri, 2 Dec 2026: "put some instructions like sort this by name ... sort by company and so on, make it smart
 * and AI smart organizing these things. and then make sure have preview first to confirm the sorting"): sorting files
 * into folders by the person's own words, with the AI, and a preview before anything moves.
 *
 * The office's AI plans (POST /api/library/organize/plan: it reads only each file's name, title, kind, date, a few
 * key facts and the start of its summary); this dialog shows the plan as a folder tree with counts (new folders
 * marked) and one row per file (from, to, the AI's short why). The person can change any row's folder, untick rows
 * to leave those files where they are, or sort again with other words. "Confirm and sort" moves them
 * (POST /api/library/organize/apply, every file checked again) and the explorer refreshes.
 */
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowRightIcon, FolderIcon, FolderPlusIcon, SparkleIcon } from '@phosphor-icons/react';
import { RefreshContext } from '../../../ui';
import { cleanFolder, library, type AiSortApplied, type AiSortPlan, type AiSortWhat } from '../../../api/office-library';
import { DialogShell } from './browse-common';

export const SORT_PLACEHOLDER = 'e.g. a folder for each person named in the files; or by company, then by month';
const MAX_WORDS = 1000;

interface Row {
  file_id: string;
  name: string;
  from: string;
  to: string;
  why: string;
  on: boolean;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "Inbox/Ali/2026" shown under the base "Inbox" as "Ali/2026". */
function under(path: string, base: string): string {
  if (!base) return path;
  if (path === base) return '';
  return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : path;
}

/** The folders the ticked rows go to, with their parents, and how many files land at or under each. */
function treeOf(rows: Row[], base: string, known: Set<string>): { path: string; depth: number; count: number; isNew: boolean }[] {
  const counts = new Map<string, { count: number; depth: number }>();
  for (const r of rows) {
    if (!r.on) continue;
    const to = cleanFolder(r.to);
    // A row the person sent outside the base folder shows with its whole path.
    const inBase = !base || to === base || to.startsWith(`${base}/`);
    const rel = inBase ? under(to, base) : to;
    const prefix = inBase && base ? `${base}/` : '';
    const parts = rel ? rel.split('/') : [];
    for (let i = 1; i <= parts.length; i++) {
      const full = prefix + parts.slice(0, i).join('/');
      const had = counts.get(full);
      counts.set(full, { count: (had?.count ?? 0) + 1, depth: i - 1 });
    }
  }
  return [...counts.entries()]
    .sort((a, z) => a[0].localeCompare(z[0], undefined, { sensitivity: 'base', numeric: true }))
    .map(([full, v]) => ({ path: full, depth: v.depth, count: v.count, isNew: !known.has(full) }));
}

export function AiSortDialog({
  what,
  spaceName,
  initial = '',
  onClose,
}: {
  what: AiSortWhat;
  /** The company's or unit's name (the top level). */
  spaceName: string;
  /** The instructions typed already (the upload box); empty asks for them first. */
  initial?: string;
  onClose: () => void;
}) {
  const { bump } = useContext(RefreshContext);
  const listId = useId();
  const [words, setWords] = useState(initial);
  const [plan, setPlan] = useState<AiSortPlan | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState<'plan' | 'apply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<AiSortApplied | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const run = async (text = words) => {
    if (!text.trim() || busy) return;
    setBusy('plan');
    setError(null);
    try {
      const p = await library.aiSortPlan(text, what);
      setPlan(p);
      setRows(p.items.map((i) => ({ ...i, on: true })));
      setEditing(null);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };

  // Run straight away when the instructions came with the dialog (the upload box); once.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !initial.trim()) return;
    started.current = true;
    void run(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const base = plan?.base ?? cleanFolder(what.folder ?? '');
  const known = useMemo(() => {
    const s = new Set<string>(plan ? plan.existing.map((e) => (plan.base ? `${plan.base}/${e}` : e)) : []);
    if (base) s.add(base);
    return s;
  }, [plan, base]);
  const options = useMemo(() => {
    const s = new Set<string>(known);
    rows.forEach((r) => r.to && s.add(r.to));
    return [...s].sort((a, z) => a.localeCompare(z, undefined, { sensitivity: 'base', numeric: true })).slice(0, 400);
  }, [known, rows]);
  const tree = useMemo(() => treeOf(rows, base, known), [rows, base, known]);
  const ticked = rows.filter((r) => r.on && cleanFolder(r.to) !== cleanFolder(r.from));
  const setRow = (id: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.file_id === id ? { ...r, ...patch } : r)));

  const apply = async () => {
    if (!ticked.length || busy) return;
    setBusy('apply');
    setError(null);
    try {
      const r = await library.aiSortApply(ticked.map((x) => ({ file_id: x.file_id, folder: x.to })));
      setDone(r);
      bump();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };

  const title = (
    <>
      <SparkleIcon size={18} weight="fill" className="lib-accent" aria-hidden="true" /> Sort with AI
    </>
  );

  if (done) {
    return (
      <DialogShell title={title} onClose={onClose} wide>
        <p className="notice" data-tone={done.skipped.length ? 'warn' : 'ok'}>
          {done.moved === 1 ? 'Moved 1 file' : `Moved ${done.moved} files`} into {done.folders === 1 ? '1 folder' : `${done.folders} folders`}.
          {done.skipped.length > 0 && ` ${done.skipped.length} could not be moved.`}
        </p>
        {done.skipped.length > 0 && (
          <ul className="small lib-aisort-left">
            {done.skipped.slice(0, 20).map((s) => (
              <li key={s.file_id}>
                <span data-no-translate>{rows.find((r) => r.file_id === s.file_id)?.name ?? s.file_id}</span> <span className="muted">· {s.why}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="dt-dialog-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </DialogShell>
    );
  }

  return (
    <DialogShell
      title={title}
      sub={plan ? 'Check where each file will go. Nothing moves until you confirm.' : 'Say how these files should be sorted. You see a preview first; nothing moves until you confirm.'}
      onClose={onClose}
      busy={busy === 'apply'}
      wide
    >
      <div className="lib-aisort">
        <label className="field">
          <span className="label">How should these be sorted?</span>
          <textarea
            className="input"
            rows={2}
            maxLength={MAX_WORDS}
            value={words}
            placeholder={SORT_PLACEHOLDER}
            disabled={!!busy}
            onChange={(e) => setWords(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void run();
            }}
          />
        </label>
        <div className="lib-row-actions">
          <button type="button" className={plan ? 'btn btn-sm' : 'btn btn-primary'} disabled={!words.trim() || !!busy} onClick={() => void run()}>
            <SparkleIcon size={15} aria-hidden="true" /> {busy === 'plan' ? 'The AI is reading the files…' : plan ? 'Sort again with these words' : 'Show the preview'}
          </button>
        </div>
        {error && (
          <p className="notice" data-tone="crit">
            {error}
          </p>
        )}

        {plan && busy !== 'plan' && (
          <>
            {plan.note && <p className="small muted">{plan.note}</p>}
            {rows.length === 0 ? (
              <p className="notice" data-tone="info">
                The AI found nothing to move with these instructions. Try other words.
              </p>
            ) : (
              <>
                <section aria-label="Folders">
                  <p className="small">
                    <b>{tree.length === 1 ? '1 folder' : `${tree.length} folders`}</b>{' '}
                    <span className="muted">
                      in <span data-no-translate>{base || spaceName}</span>
                    </span>
                  </p>
                  <ul className="lib-aisort-tree">
                    {tree.map((n) => (
                      <li key={n.path} style={{ paddingLeft: `${4 + Math.min(n.depth, 4) * 14}px` }}>
                        {n.isNew ? <FolderPlusIcon size={15} aria-hidden="true" /> : <FolderIcon size={15} aria-hidden="true" />}
                        <span className="lib-aisort-name" data-no-translate>
                          {n.path.split('/').pop()}
                        </span>
                        <span className="muted small lib-num">{n.count}</span>
                        {n.isNew && <span className="lib-tag lib-aisort-new">new</span>}
                      </li>
                    ))}
                  </ul>
                </section>
                <section aria-label="Files">
                  <div className="lib-progress-head">
                    <b className="small">{rows.length === 1 ? '1 file to move' : `${rows.length} files to move`}</b>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows((rs) => rs.map((r) => ({ ...r, on: !rs.every((x) => x.on) })))}>
                      {rows.every((r) => r.on) ? 'Untick all' : 'Tick all'}
                    </button>
                  </div>
                  <datalist id={listId}>
                    {options.map((o) => (
                      <option key={o} value={o} />
                    ))}
                  </datalist>
                  <ul className="lib-aisort-rows">
                    {rows.map((r) => (
                      <li key={r.file_id} data-off={!r.on || undefined}>
                        <input type="checkbox" checked={r.on} aria-label={`Move ${r.name}`} onChange={(e) => setRow(r.file_id, { on: e.target.checked })} />
                        <div className="lib-aisort-row">
                          <b className="lib-aisort-name" data-no-translate title={r.name}>
                            {r.name}
                          </b>
                          {editing === r.file_id ? (
                            <input
                              className="input"
                              list={listId}
                              value={r.to}
                              autoFocus
                              aria-label={`Folder for ${r.name}`}
                              placeholder="Pick a folder or type a new one"
                              onChange={(e) => setRow(r.file_id, { to: e.target.value })}
                              onBlur={() => {
                                setRow(r.file_id, { to: cleanFolder(r.to) });
                                setEditing(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === 'Escape') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  (e.target as HTMLInputElement).blur();
                                }
                              }}
                            />
                          ) : (
                            <span className="small lib-aisort-path">
                              <span className="muted" data-no-translate>
                                {r.from || spaceName}
                              </span>
                              <ArrowRightIcon size={12} aria-hidden="true" />
                              <span data-no-translate>{r.to || spaceName}</span>
                              <button type="button" className="btn btn-ghost btn-sm" disabled={!r.on} onClick={() => setEditing(r.file_id)}>
                                Change
                              </button>
                            </span>
                          )}
                          {r.why && <span className="muted small">{r.why}</span>}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              </>
            )}
            {plan.left.length > 0 && (
              <details className="small">
                <summary>{plan.left.length === 1 ? '1 file stays where it is' : `${plan.left.length} files stay where they are`}</summary>
                <ul className="lib-aisort-left">
                  {plan.left.slice(0, 100).map((l) => (
                    <li key={l.file_id}>
                      <span data-no-translate>{l.name}</span> <span className="muted">· {l.why}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}

        <div className="dt-dialog-actions">
          <button type="button" className="btn" disabled={busy === 'apply'} onClick={onClose}>
            Cancel
          </button>
          {plan && rows.length > 0 && (
            <button type="button" className="btn btn-primary" disabled={!ticked.length || !!busy} onClick={() => void apply()}>
              {busy === 'apply' ? 'Sorting…' : ticked.length === 1 ? 'Confirm and sort 1 file' : `Confirm and sort ${ticked.length} files`}
            </button>
          )}
        </div>
      </div>
    </DialogShell>
  );
}
