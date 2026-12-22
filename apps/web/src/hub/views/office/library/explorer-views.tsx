/**
 * P154: the explorer's other screens (from P153's Browse.tsx): the landing (pick a unit or a company), the task files
 * view (each piece of work with every file it made, downloaded or was given) and the documents waiting for review
 * (each opens in the Library's Documents tab, where it is approved or sent back).
 */
import { useState } from 'react';
import { BuildingsIcon, CaretRightIcon, DownloadSimpleIcon, SealCheckIcon, UsersThreeIcon } from '@phosphor-icons/react';
import { Empty } from '../../../kit';
import { SearchSelect } from '../../../SearchSelect';
import { Chip, ErrorNotice, dateLabel, useLoad } from '../../../ui';
import type { OfficeCompany } from '../../../api/office';
import { fileDownloadUrl, fileSize, kindLabel, library, type LibFile, type OfficeUnit, type OfficeUnitKey, type TaskFiles } from '../../../api/office-library';
import { FileGlyph, ago } from './browse-common';
import { usePaged } from './explorer-paged';
import type { QuickView } from './explorer-side';

/** Past this many companies the landing offers one searchable picker, not a card each. */
const MANY_COMPANIES = 8;

export function Landing({
  companies,
  units,
  mine,
  ownOnly,
  onCompany,
  onUnit,
  onView,
}: {
  companies: OfficeCompany[];
  units: OfficeUnit[];
  /** P212: My files, Shared with me, Shared by me. */
  mine: (QuickView & { hint: string })[];
  /** They read only their own files and what was shared with them. */
  ownOnly: boolean;
  onCompany: (id: string) => void;
  onUnit: (k: OfficeUnitKey) => void;
  onView: (v: string) => void;
}) {
  const many = companies.length > MANY_COMPANIES;
  return (
    <div className="lib-landing libx-landing">
      <section>
        <h3 className="lib-sec-title">My Library</h3>
        {ownOnly && <p className="muted small">You see the files you added and the files shared with you. Ask a colleague to share what you need.</p>}
        <div className="lib-cards">
          {mine.map((v) => (
            <button key={v.key} type="button" className="lib-place" onClick={() => onView(v.key)}>
              <span className="lib-place-icon">
                <v.icon size={20} weight="duotone" aria-hidden="true" />
              </span>
              <span className="lib-grow">
                <b>{v.label}</b>
                <span className="muted small">{v.count ? `${v.count} for you` : v.hint}</span>
              </span>
              <CaretRightIcon size={15} aria-hidden="true" />
            </button>
          ))}
        </div>
      </section>
      {units.length > 0 && (
        <section>
          <h3 className="lib-sec-title">Central departments</h3>
          <p className="muted small" data-no-translate>
            {units[0]!.branch_name}
          </p>
          <div className="lib-cards">
            {units.map((u) => (
              <button key={u.key} type="button" className="lib-place" onClick={() => onUnit(u.key)}>
                <span className="lib-place-icon">
                  <UsersThreeIcon size={20} weight="duotone" aria-hidden="true" />
                </span>
                <span className="lib-grow">
                  <b>{u.label}</b>
                  <span className="muted small">
                    {u.files ? (u.files === 1 ? '1 file' : `${u.files.toLocaleString('en-MY')} files`) : 'Open its documents'}
                    {u.reads === 'own' ? ' · yours and shared' : ''}
                  </span>
                </span>
                <CaretRightIcon size={15} aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      )}
      {companies.length > 0 && (
        <section>
          <h3 className="lib-sec-title">{many ? 'Companies' : 'Pick a company'}</h3>
          <p className="muted small">Each company keeps its own documents. Choose the one you are uploading for or want to browse.</p>
          {many ? (
            <SearchSelect
              className="select lib-company-big"
              aria-label="Company"
              value=""
              searchable
              placeholder={`Search ${companies.length} companies`}
              options={companies.map((c) => ({ value: c.id, label: c.name }))}
              onChange={(v) => v && onCompany(v)}
            />
          ) : (
            <div className="lib-cards">
              {companies.map((c) => (
                <button key={c.id} type="button" className="lib-place" onClick={() => onCompany(c.id)}>
                  <span className="lib-place-icon" style={c.color ? { background: c.color, color: '#fff' } : undefined}>
                    <BuildingsIcon size={20} weight="duotone" aria-hidden="true" />
                  </span>
                  <span className="lib-grow">
                    <b data-no-translate>{c.name}</b>
                    <span className="muted small">Open its documents</span>
                  </span>
                  <CaretRightIcon size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

const TASK_STATUS: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'crit' | 'neutral' }> = {
  done: { label: 'Done', tone: 'ok' },
  review: { label: 'In review', tone: 'info' },
  running: { label: 'Working', tone: 'info' },
  ready: { label: 'Queued', tone: 'neutral' },
  blocked: { label: 'Waiting for you', tone: 'warn' },
  failed: { label: 'Failed', tone: 'crit' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  triage: { label: 'Triage', tone: 'neutral' },
};

function FileRows({ files, onOpen }: { files: LibFile[]; onOpen: (id: string) => void }) {
  return (
    <div className="libx-simple-list" role="list">
      {files.map((f) => (
        <div key={f.id} role="listitem" className="libx-simple-row">
          <button type="button" className="libx-simple-main" onClick={() => onOpen(f.id)}>
            <FileGlyph f={f} size={22} />
            <span className="libx-row-text">
              <span className="libx-name" data-no-translate>
                {f.title || f.name}
              </span>
              <span className="libx-sub libx-meta">
                <span>{kindLabel(f.kind)}</span>
                <span>{fileSize(f.size)}</span>
                <span>{ago(f.created_at)}</span>
                {f.folder ? <span data-no-translate>{f.folder}</span> : null}
              </span>
            </span>
          </button>
          <a className="btn btn-ghost btn-sm" href={fileDownloadUrl(f.id)} download aria-label={`Download ${f.title || f.name}`} title="Download">
            <DownloadSimpleIcon size={16} />
          </a>
        </div>
      ))}
    </div>
  );
}

export function TasksView({ companyId, needle, onOpen }: { companyId: string | null; needle: string; onOpen: (id: string) => void }) {
  const [task, setTask] = useState<string | null>(null);
  const groups = useLoad<TaskFiles[]>(() => library.byTask({ branchId: companyId, taskId: task ?? undefined, q: needle || undefined }), [companyId, task, needle]);
  if (groups.error) return <ErrorNotice error={groups.error} />;
  if (!groups.data) return <div className="lib-skeleton-line" aria-busy="true" />;
  return (
    <div className="lib-stack">
      {task && (
        <button type="button" className="btn btn-sm lib-self-start" onClick={() => setTask(null)}>
          All tasks
        </button>
      )}
      {!groups.data.length ? (
        <Empty title={needle ? 'No files match' : 'No work with files yet'}>When an agent makes, downloads or is given a file for a task, the task shows here with all of them together.</Empty>
      ) : (
        groups.data.map((g) => (
          <section key={g.task_id} className="k-card lib-task">
            <div className="lib-progress-head">
              <span className="lib-batch-title">
                <b data-no-translate>{g.title || 'A task'}</b>
                <span className="muted small">
                  {[g.agent_name, companyId ? null : g.branch_name, g.count === 1 ? '1 file' : `${g.count} files`, `latest ${ago(g.latest)}`].filter(Boolean).join(' · ')}
                </span>
              </span>
              {g.status && <Chip tone={TASK_STATUS[g.status]?.tone ?? 'neutral'}>{TASK_STATUS[g.status]?.label ?? g.status}</Chip>}
            </div>
            <FileRows files={g.files} onOpen={onOpen} />
            {!task && g.count > g.files.length && (
              <button type="button" className="btn btn-ghost btn-sm lib-self-start" onClick={() => setTask(g.task_id)}>
                Show all {g.count} files
              </button>
            )}
          </section>
        ))
      )}
    </div>
  );
}

/** Documents AI made that wait for a person; each opens in the Library's Documents tab. */
export function ReviewView({ companyId, onDocument }: { companyId: string | null; onDocument: (id: string) => void }) {
  const docs = usePaged(`r|${companyId ?? ''}`, (cursor) => library.reviewQueue({ branchId: companyId, cursor }));
  if (docs.error) return <ErrorNotice error={docs.error} />;
  if (docs.loading && !docs.items.length) return <div className="lib-skeleton-line" aria-busy="true" />;
  if (!docs.items.length) return <Empty title="Nothing waits for your review">Documents agents write (proposals, letters, reports) come here first. Approve them, or send them back with a note.</Empty>;
  return (
    <>
      <div className="libx-simple-list" role="list" aria-label="Waiting for review">
        {docs.items.map((d) => (
          <div key={d.id} role="listitem" className="libx-simple-row">
            <button type="button" className="libx-simple-main" onClick={() => onDocument(d.id)}>
              <span className="lib-glyph" data-type="doc" aria-hidden="true">
                <SealCheckIcon size={22} weight="duotone" />
              </span>
              <span className="libx-row-text">
                <span className="libx-name" data-no-translate>
                  {d.title || d.number || 'Document'}
                </span>
                <span className="libx-sub libx-meta">
                  {d.agent_name && <span data-no-translate>{d.agent_name}</span>}
                  {!companyId && d.branch_name && <span data-no-translate>{d.branch_name}</span>}
                  <span>{d.updated_at ? dateLabel(d.updated_at) : ''}</span>
                </span>
              </span>
              <Chip tone="info">Open to review</Chip>
            </button>
          </div>
        ))}
      </div>
      {docs.next && (
        <div className="lib-more">
          <button type="button" className="btn" disabled={docs.more} onClick={docs.loadMore}>
            {docs.more ? 'Loading…' : 'Show more'}
          </button>
        </div>
      )}
    </>
  );
}
