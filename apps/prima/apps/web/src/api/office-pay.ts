/**
 * P170 (Fitri, 2 Dec 2026: "add a file uploader button: upload a file, or ask AI to search the Library; the file must be
 * fully flexible (any format, any sheet/tab is read); its purpose is to add more tabs/sections in each user's profile
 * page for their salary (can be manually edited), their bonuses and all"): one member's pay lines, kept by the office
 * (api/routers/member_pay.py, pay/importer.py). The office decides who sees and changes them: the person reads their
 * own; people who manage members (owners, admins, management, HR) read and change others'. Typed calls only.
 */
import { savedLang } from '../i18n';
import { OfficeError, officeCsrf, officeFetch, type Held } from './office';

const id = encodeURIComponent;

export type PayKind = 'basic' | 'allowance' | 'bonus' | 'deduction' | 'other';
export type PayPeriod = 'monthly' | 'once' | 'yearly';
export type PaySource = 'manual' | 'file' | 'library';

export interface PayItem {
  id: string;
  kind: PayKind;
  label: string;
  amount: number;
  /** ISO 4217, "MYR" unless typed otherwise. */
  currency: string;
  /** The month (its first day) or the date it takes effect. */
  effective_on: string | null;
  period: PayPeriod;
  note: string;
  source: PaySource;
  source_name: string;
  source_file_id: string | null;
  created_by_name: string | null;
  updated_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface PayChange {
  ts: string;
  /** add | edit | delete | import */
  action: string;
  who: string | null;
  note: string | null;
}

export interface MemberPay {
  user_id: string;
  name: string;
  can_edit: boolean;
  locked_reason: string | null;
  items: PayItem[];
  history: PayChange[];
}

export interface PayItemIn {
  kind: PayKind;
  label: string;
  /** Two decimals, as text (the office keeps it exact). */
  amount: string;
  currency?: string;
  effective_on?: string | null;
  period?: PayPeriod;
  note?: string;
}

export interface PayPreviewItem {
  key: string;
  kind: PayKind;
  label: string;
  amount: number;
  currency: string;
  effective_on: string | null;
  period: PayPeriod;
  sheet: string;
  row: number | null;
  column: string;
  /** email | staff no | name | name (close) | named on the page */
  matched_by: string;
  /** rule | ai | guess */
  how: string;
  selected: boolean;
}

export interface PayPreview {
  file_name: string;
  source: 'file' | 'library';
  source_file_id: string | null;
  sheets: string[];
  matches: { sheet: string; row: number | null; matched_by: string }[];
  items: PayPreviewItem[];
  notes: string[];
  /** Other people's rows seen in the file (never shown). */
  others: number;
  ai_used: boolean;
}

export interface PayLibraryFile {
  id: string;
  name: string;
  title: string;
  mime: string;
  updated_at: string;
  mentions: boolean;
  excerpt: string;
  why: string;
}

const lang = () => (savedLang() === 'en' ? 'en' : 'ms');
const PREVIEW = '/api/members/pay/import/preview';

export const officePay = {
  get: (userId: string) => officeFetch<MemberPay>('GET', `/api/members/${id(userId)}/pay`),
  add: (userId: string, body: PayItemIn) => officeFetch<PayItem | Held>('POST', `/api/members/${id(userId)}/pay/items`, body),
  update: (userId: string, itemId: string, body: Partial<PayItemIn>) =>
    officeFetch<PayItem | Held>('PATCH', `/api/members/${id(userId)}/pay/items/${id(itemId)}`, body),
  remove: (userId: string, itemId: string) => officeFetch<void | Held>('DELETE', `/api/members/${id(userId)}/pay/items/${id(itemId)}`, {}),
  /** The lines ticked on a preview, saved together (the preview itself saved nothing). */
  addMany: (userId: string, body: { items: PayItemIn[]; source: 'file' | 'library'; source_name: string; source_file_id: string | null }) =>
    officeFetch<MemberPay | Held>('POST', `/api/members/${id(userId)}/pay/items/bulk`, body),
  /** Library files that may hold their pay (the Library search, the files that name them first). */
  findInLibrary: (userId: string, q: string) =>
    officeFetch<{ query: string; files: PayLibraryFile[] }>('GET', `/api/members/${id(userId)}/pay/library?q=${id(q.slice(0, 200))}`),
  /** Their lines in a Library file, proposed (nothing saved). */
  previewLibrary: (userId: string, fileId: string, staffNo = '') =>
    officeFetch<PayPreview>('POST', `${PREVIEW}?user_id=${id(userId)}&file_id=${id(fileId)}&staff_no=${id(staffNo)}`, {}),
  /** Their lines in a file from this computer (any sheet, any format the office reads), proposed (nothing saved). */
  previewFile: async (userId: string, file: File, staffNo = ''): Promise<PayPreview> => {
    const q = new URLSearchParams({ user_id: userId, name: file.name.slice(0, 200), staff_no: staffNo.slice(0, 40) });
    let res: Response;
    try {
      res = await fetch(`${PREVIEW}?${q}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          accept: 'application/json',
          'content-type': 'application/octet-stream',
          'x-csrf-token': officeCsrf(),
          'x-file-type': (file.type || '').slice(0, 120),
          'x-lang': lang(),
        },
        body: file,
      });
    } catch {
      throw new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network');
    }
    const data = (await res.json().catch(() => null)) as (Partial<PayPreview> & { message?: unknown; code?: unknown }) | null;
    if (!res.ok || !data || !Array.isArray(data.items)) {
      const said = typeof data?.message === 'string' ? data.message : '';
      const message =
        said || (res.status === 413 ? 'This file is too big to upload.' : res.status === 403 ? 'The office does not allow you to do this.' : `The file could not be read (${res.status}).`);
      throw new OfficeError(message, res.status, typeof data?.code === 'string' ? data.code : '');
    }
    return data as PayPreview;
  },
};
