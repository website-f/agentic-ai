/**
 * P212 (Fitri, 22 Dec 2026: "they can only see what was uploaded by them or shared to them, add this feature: share
 * files, to whom and from whom"): sharing in the Library (routers/library_shares.py). Only who may change a file shares
 * it; who it was shared with reads it. The office checks every call again.
 */
import { officeFetch } from './office';
import type { LibFile, Space } from './office-library';

export type ShareKind = 'person' | 'unit' | 'company';

/** The part of the Library the signed-in person opens (their Prima staff post decides). */
export interface LibArea {
  everything: boolean;
  post: string;
  /** Reads whole units or companies; false: only their own files and what was shared with them. */
  runs: boolean;
  companies: string[];
  shared_with_me: number;
}

export interface ShareTarget {
  kind: ShareKind;
  id: string;
  name: string;
  sub: string;
}

export interface LibShare {
  id: string;
  file: LibFile | null;
  folder: string | null;
  folder_files: number;
  branch_id: string | null;
  department_id: string | null;
  place: string;
  own_only: boolean;
  to_kind: ShareKind;
  to_id: string;
  to_name: string;
  by_user_id: string;
  by_name: string;
  note: string;
  created_at: string;
  can_stop: boolean;
}

/** What is being shared: some files, or one folder of a company or unit. */
export type ShareWhat = { files: { id: string; name: string }[] } | { folder: string; space: Space };

const folderRef = (w: { folder: string; space: Space }) => ({ path: w.folder, branch_id: w.space.branchId, department_id: w.space.departmentId ?? null });

export const sharing = {
  area: () => officeFetch<LibArea>('GET', '/api/library/area'),
  targets: (q: string) => officeFetch<ShareTarget[]>('GET', `/api/library/share-targets?q=${encodeURIComponent(q.trim())}`),
  list: (box: 'with_me' | 'by_me') => officeFetch<LibShare[]>('GET', `/api/library/shares?box=${box}`),
  of: (w: ShareWhat) => {
    const p = new URLSearchParams();
    if ('files' in w) p.set('file_id', w.files[0]!.id);
    else {
      p.set('folder', w.folder);
      p.set('branch_id', w.space.branchId);
      if (w.space.departmentId) p.set('department_id', w.space.departmentId);
    }
    return officeFetch<LibShare[]>('GET', `/api/library/shares/of?${p}`);
  },
  share: (w: ShareWhat, to: ShareTarget[], note: string) =>
    officeFetch<LibShare[]>('POST', '/api/library/shares', {
      ...('files' in w ? { file_ids: w.files.map((f) => f.id) } : { folder: folderRef(w) }),
      to: to.map((t) => ({ kind: t.kind, id: t.id })),
      note: note.trim(),
    }),
  stop: (id: string) => officeFetch<void>('DELETE', `/api/library/shares/${encodeURIComponent(id)}`),
};
