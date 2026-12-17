/**
 * P170 (Fitri, 2 Dec 2026: "In the Library, users have already uploaded many things, so why are Prima's pages still empty
 * (Forms too)? Shouldn't the agent that controls the Library detect it?"): the office's Library files for Prima's pages,
 * and the Library files that look like Prima records. Shapes follow apps/api/agentic/api/routers/library_topics.py.
 *
 * The office lists only files the person already sees (as /api/files), never a held-back one, and calls no AI model:
 * a topic is fixed words matched against what each file already has (name, title, kind, folder, keywords and the summary
 * and key facts read once at upload). Nothing here changes a Prima record.
 */
import { officeFetch } from './office';

const enc = encodeURIComponent;

/** The topics the office knows (TOPICS in library_topics.py). */
export type LibraryTopic = 'vehicles' | 'licences' | 'insurance' | 'contracts' | 'staff' | 'assets' | 'forms';
/** The topics proposed as Prima records on "From the Library" (assets are listed on pages only). */
export const RECORD_TOPICS: readonly LibraryTopic[] = ['vehicles', 'licences', 'insurance', 'staff', 'contracts', 'forms'];

export const TOPIC_LABEL: Record<LibraryTopic, string> = {
  vehicles: 'Vehicle papers',
  licences: 'Licences and permits',
  insurance: 'Insurance',
  contracts: 'Contracts and clients',
  staff: 'Staff papers',
  assets: 'Assets and inventory',
  forms: 'Forms',
};

/** A Library file as a Prima page lists it. */
export interface TopicFile {
  id: string;
  name: string;
  title: string;
  kind: string;
  mime: string;
  size: number;
  folder: string;
  summary: string;
  expires_on: string | null;
  branch_id: string | null;
  branch_name: string | null;
  department_id: string | null;
  created_at: string;
}

/** A Library file that looks like a record, with its words for Prima's own rules. */
export interface RecordCandidate extends TopicFile {
  fields: Record<string, unknown>;
  topics: LibraryTopic[];
  score: number;
  text: string;
}

export interface RecordMark {
  file_id: string;
  name: string;
  title: string;
  state: 'saved' | 'dismissed';
  record_kind: string;
  record_id: string;
  by_name: string;
  at: string;
}

/** Which files a page wants: its topic, more words, the office's kinds, and/or a Library folder. */
export interface TopicQuery {
  topic?: LibraryTopic;
  words?: string[];
  kinds?: string[];
  folder?: string;
  branchId?: string | null;
  limit?: number;
}

function qs(params: Record<string, string | number | string[] | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) v.forEach((x) => x && p.append(k, x));
    else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const libraryTopics = {
  files: (q: TopicQuery) =>
    officeFetch<{ items: TopicFile[]; more: boolean }>(
      'GET',
      `/api/library/topics/files${qs({ topic: q.topic, words: q.words, kinds: q.kinds, folder: q.folder, branch_id: q.branchId, limit: q.limit ?? 20 })}`,
    ),
  candidates: (p: { topic?: LibraryTopic | null; offset?: number; limit?: number } = {}) =>
    officeFetch<{ items: RecordCandidate[]; total: number; counts: Partial<Record<LibraryTopic, number>> }>(
      'GET',
      `/api/library/topics/candidates${qs({ topic: p.topic ?? undefined, offset: p.offset, limit: p.limit ?? 25 })}`,
    ),
  marks: (state?: 'saved' | 'dismissed') => officeFetch<RecordMark[]>('GET', `/api/library/topics/marks${qs({ state })}`),
  mark: (fileId: string, state: 'saved' | 'dismissed', record?: { kind: string; id?: string | null }) =>
    officeFetch<RecordMark>('POST', '/api/library/topics/marks', { file_id: fileId, state, record_kind: record?.kind ?? '', record_id: record?.id ?? '' }),
  unmark: (fileId: string) => officeFetch<void>('DELETE', `/api/library/topics/marks/${enc(fileId)}`, {}),
};
