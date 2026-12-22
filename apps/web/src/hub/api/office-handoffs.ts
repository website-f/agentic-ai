/**
 * P154 (owner, 1 Dec 2026: "make sure we got all from agentic library side must have in the prima side"): the Library's
 * "For other companies" tab, ported from the office (apps/web/src/pages/handoffs.tsx, lib/handoffs.ts). Files uploaded
 * for other companies wait for the uploader's check, then go to that company's Library; the people who head that
 * company see what came in. The office keeps the files and decides every rule (api/routers/handoffs.py,
 * org/handoffs.py); these are typed calls only.
 * P159: each company's reviewers (org/handoff_reviewers.py): people its heads, managers, owners or global admins pick,
 * who are told with its heads when files are uploaded for it and may open them. IT support's changes come back held (202).
 */
import { savedLang } from '../i18n';
import { OfficeError, officeCsrf, officeFetch, type Held } from './office';

const id = encodeURIComponent;

export interface Handoff {
  id: string;
  status: 'pending' | 'approved';
  file_id: string | null;
  file_name: string;
  title: string;
  /** false: the AI wrote the title when it read the file. */
  typed_title: boolean;
  summary: string;
  reading: boolean;
  mime: string;
  size: number;
  company_id: string | null;
  company_name: string | null;
  task_id: string | null;
  task_title: string | null;
  uploader_id: string | null;
  uploader_name: string | null;
  created_at: string;
  approved_at: string | null;
  /** Received and not opened yet. */
  new: boolean;
}

/** P159: a person in a reviewers list. */
export interface PersonRef {
  user_id: string;
  name: string;
  email: string;
}

/** P159: who reviews files uploaded for one company (GET /api/handoffs/reviewers/{company}). */
export interface CompanyReviewers {
  company_id: string;
  company_name: string;
  reviewers: PersonRef[];
  /** Told anyway: its heads of department (else its managers, else owners and admins). */
  told: PersonRef[];
  may_edit: boolean;
  /** Who may be picked: the company's active members. */
  members: PersonRef[];
}

/** P159: the companies a member reviews files for (the member page). */
export interface MemberReview {
  user_id: string;
  branch_ids: string[];
  /** The companies they work in (of the ones the asker manages): what may be picked. */
  companies: { id: string; name: string }[];
}

export interface HandoffTargets {
  allowed: boolean;
  companies: { id: string; name: string }[];
  /** P212: files sent to a company can reach them (their staff post runs one, or they review one's files). */
  receives?: boolean;
}

/** The office takes one file for up to this many companies (org/handoffs.py MAX_TARGETS). */
export const MAX_HANDOFF_COMPANIES = 20;
export const MAX_HANDOFF_MB = 20;

/** Where a handed-over file is opened (same site: the office's cookie goes with it). */
export const handoffFileUrl = (handoffId: string) => `/api/handoffs/${id(handoffId)}/file`;

export const handoffsApi = {
  targets: () => officeFetch<HandoffTargets>('GET', '/api/handoffs/targets'),
  mine: () => officeFetch<{ pending: Handoff[]; approved: Handoff[] }>('GET', '/api/handoffs/mine'),
  incoming: () => officeFetch<Handoff[]>('GET', '/api/handoffs/incoming'),
  /** The open tasks given to me, for "the task that asked for it". */
  myTasks: () => officeFetch<{ items: { id: string; title: string }[] }>('GET', '/api/me/assigned-tasks'),
  edit: (handoffId: string, body: { title?: string; company_id?: string }) => officeFetch<Handoff>('PATCH', `/api/handoffs/${id(handoffId)}`, body),
  approve: (handoffId: string) => officeFetch<Handoff>('POST', `/api/handoffs/${id(handoffId)}/approve`, {}),
  takeBack: (handoffId: string) => officeFetch<void>('DELETE', `/api/handoffs/${id(handoffId)}`, {}),
  /** P159: a company's reviewers (403 for people who do not choose them). */
  reviewers: (companyId: string) => officeFetch<CompanyReviewers>('GET', `/api/handoffs/reviewers/${id(companyId)}`),
  setReviewers: (companyId: string, userIds: string[]) =>
    officeFetch<CompanyReviewers | Held>('PUT', `/api/handoffs/reviewers/${id(companyId)}`, { user_ids: userIds }),
  memberReview: (userId: string) => officeFetch<MemberReview>('GET', `/api/members/${id(userId)}/handoff-review`),
  setMemberReview: (userId: string, branchIds: string[]) =>
    officeFetch<MemberReview | Held>('PUT', `/api/members/${id(userId)}/handoff-review`, { branch_ids: branchIds }),

  /** One file for these companies, as raw bytes. An empty title lets the AI describe it when it reads the file. */
  upload: async (file: File, companies: string[], title: string, taskId: string | null): Promise<Handoff[]> => {
    if (file.size > MAX_HANDOFF_MB * 1024 * 1024) throw new OfficeError(`${file.name} is over ${MAX_HANDOFF_MB} MB.`, 413, 'file_too_large');
    const q = new URLSearchParams({ name: file.name, companies: companies.join(',') });
    if (title.trim()) q.set('title', title.trim());
    if (taskId) q.set('task_id', taskId);
    let res: Response;
    try {
      res = await fetch(`/api/handoffs?${q}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          accept: 'application/json',
          'content-type': 'application/octet-stream',
          'x-csrf-token': officeCsrf(),
          'x-file-type': file.type || '',
          'x-lang': savedLang() === 'en' ? 'en' : 'ms',
        },
        body: file,
      });
    } catch {
      throw new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network');
    }
    const data = (await res.json().catch(() => null)) as unknown;
    if (!res.ok) {
      const d = data as { message?: unknown; code?: unknown } | null;
      const message =
        typeof d?.message === 'string' && d.message
          ? d.message
          : res.status === 403
            ? 'The office does not allow you to do this.'
            : `Upload failed (${res.status}).`;
      throw new OfficeError(message, res.status, typeof d?.code === 'string' ? d.code : '');
    }
    return Array.isArray(data) ? (data as Handoff[]) : [];
  },
};
