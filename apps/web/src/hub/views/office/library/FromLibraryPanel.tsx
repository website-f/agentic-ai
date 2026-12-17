/**
 * P170 (Fitri, 2 Dec 2026: "In the Library, users have already uploaded many things, so why are Prima's pages still empty
 * (Forms too)? Shouldn't the agent that controls the Library detect it?"): a Prima page shows the Library files that belong
 * to it. Given a topic (and/or words, the office's kinds, a Library folder), it lists the files the person already sees in
 * the Library (the office checks: GET /api/library/topics/files), each with its title, date and folder, opened in the
 * Library's viewer. Compact and folded; nothing shows when the person has no Library or no file matches.
 *
 *   <FromLibraryPanel topic="vehicles" />
 *   <FromLibraryPanel topic="forms" actions={(f) => <button …>Use as a form</button>} />
 *
 * No AI model is called: the office matches fixed words against what each file already has.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { BooksIcon } from '@phosphor-icons/react';
import { useApp } from '../../../App';
import { FoldSection } from '../../../fold';
import { Chip, ErrorNotice, dateLabel, useLoad } from '../../../ui';
import { libraryTopics, TOPIC_LABEL, type LibraryTopic, type TopicFile, type TopicQuery } from '../../../api/office-library-topics';
import '../../../styles/from-library.css';

/** Open one Library file inside Prima (as useLibraryGo in docs-shared.tsx: a history step first, so Back returns here). */
export function useOpenLibraryFile(): (fileId: string) => void {
  const { go } = useApp();
  return useCallback(
    (fileId: string) => {
      try {
        history.pushState(null, '', `#library/f:${encodeURIComponent(fileId)}`);
      } catch {
        /* ignore */
      }
      go({ view: 'library', tab: `f:${fileId}` });
    },
    [go],
  );
}

/** Whether the office gives this person the Library (me.office.docs). Without it the office refuses the calls. */
export function useHasLibrary(): boolean {
  const { me } = useApp();
  return !!me.office?.docs?.library;
}

const SHOWN = 6;

export function FromLibraryPanel({
  topic,
  words,
  kinds,
  folder,
  branchId,
  title,
  actions,
  defaultOpen = false,
}: Omit<TopicQuery, 'limit'> & {
  /** The heading; "Files in the Library: <topic>" when left out. */
  title?: ReactNode;
  /** Buttons beside Open for each file (e.g. Forms: "Use as a form"). */
  actions?: (f: TopicFile) => ReactNode;
  defaultOpen?: boolean;
}) {
  if (!useHasLibrary()) return null;
  return <Panel topic={topic} words={words} kinds={kinds} folder={folder} branchId={branchId} title={title} actions={actions} defaultOpen={defaultOpen} />;
}

function Panel({ topic, words, kinds, folder, branchId, title, actions, defaultOpen }: Omit<TopicQuery, 'limit'> & { title?: ReactNode; actions?: (f: TopicFile) => ReactNode; defaultOpen: boolean }) {
  const [limit, setLimit] = useState(SHOWN);
  const key = [topic ?? '', (words ?? []).join(','), (kinds ?? []).join(','), folder ?? '', branchId ?? ''].join('|');
  const { data, error } = useLoad(() => libraryTopics.files({ topic, words, kinds, folder, branchId, limit }), [key, limit]);
  const open = useOpenLibraryFile();
  // Quiet: nothing to show (or the office is not reachable) leaves no empty box on the page.
  if (error && !data) return null;
  if (!data || data.items.length === 0) return null;
  // Separate words, so the page translator reads each one (i18n.ts).
  const heading = title ?? (
    <>
      <span>Files in the Library</span>
      {topic ? (
        <>
          {' · '}
          <span>{TOPIC_LABEL[topic as LibraryTopic]}</span>
        </>
      ) : null}
    </>
  );
  const count = `${data.items.length}${data.more ? '+' : ''}`;
  return (
    <FoldSection
      id={`fromlib.${topic ?? key}`}
      className="fl-panel"
      title={
        <>
          <BooksIcon size={16} aria-hidden="true" /> {heading}
        </>
      }
      badge={<Chip tone="info">{count}</Chip>}
      summary="Uploaded to the Library, matched to this page. Open one to read it."
      defaultOpen={defaultOpen}
    >
      <ErrorNotice error={error} />
      <ul className="fl-list">
        {data.items.map((f) => (
          <li key={f.id} className="fl-row">
            <div className="fl-main">
              <button type="button" className="fl-title" onClick={() => open(f.id)} title={f.name} data-no-translate>
                {f.title || f.name}
              </button>
              <span className="fl-meta muted small">
                {dateLabel(f.created_at.slice(0, 10))}
                {f.folder ? (
                  <>
                    {' · '}
                    <span data-no-translate>{f.folder}</span>
                  </>
                ) : null}
                {f.branch_name ? (
                  <>
                    {' · '}
                    <span data-no-translate>{f.branch_name}</span>
                  </>
                ) : null}
                {f.expires_on ? <> · Expires {dateLabel(f.expires_on)}</> : null}
              </span>
            </div>
            <div className="fl-actions">
              <button type="button" className="btn btn-sm" onClick={() => open(f.id)}>
                Open
              </button>
              {actions?.(f)}
            </div>
          </li>
        ))}
      </ul>
      {data.more && limit < 50 ? (
        <button type="button" className="btn btn-sm fl-more" onClick={() => setLimit(50)}>
          Show more
        </button>
      ) : null}
    </FoldSection>
  );
}
