/**
 * P183l (Fitri, 9 Dec 2026: "for library, we don't have analytics to see the uploaded files today, week and this month,
 * and by who, who uploaded the most"): typed call for the Library's analytics. The office answers it
 * (apps/api/agentic/api/routers/library_analytics.py) from the files this person may already open, so nothing here can
 * show a file, name or place they could not open in the Library itself.
 */
import { officeFetch } from './office';

export type AnalyticsPeriod = 'today' | 'week' | 'month' | 'last_month' | '30d' | 'custom';
export type AnalyticsSort = 'uploaded_at' | 'name' | 'size' | 'pages' | 'uploader' | 'type' | 'folder';
export type FileTypeKey = 'pdf' | 'word' | 'sheet' | 'slides' | 'image' | 'text' | 'archive' | 'media' | 'email' | 'other';

export const FILE_TYPES: readonly FileTypeKey[] = ['pdf', 'word', 'sheet', 'slides', 'image', 'text', 'archive', 'media', 'email', 'other'];

/** P196: pages too (a PDF's pages, a Word file's saved count, slides, sheets, 1 a picture; 0 not known). */
export interface Totals {
  files: number;
  size: number;
  pages: number;
}

export interface UploaderStat {
  user_id: string;
  /** null: the person was removed from the office. */
  name: string | null;
  files: number;
  size: number;
  pages: number;
  last_at: string;
}

export interface PlaceStat {
  branch_id: string | null;
  /** null with no company: the whole group. */
  branch_name: string | null;
  department_id: string | null;
  department_name: string | null;
  files: number;
  size: number;
  pages: number;
}

export interface UploadRow {
  id: string;
  name: string;
  folder: string;
  branch_id: string | null;
  branch_name: string | null;
  department_id: string | null;
  department_name: string | null;
  uploader_id: string;
  uploader_name: string | null;
  size: number;
  pages: number;
  type: FileTypeKey;
  mime: string;
  library: boolean;
  uploaded_at: string;
}

export interface PersonSummary {
  user_id: string;
  name: string | null;
  /** The period, with the search and filters. */
  period: Totals;
  /** Every upload of theirs this person may open. */
  all_time: Totals;
  first_at: string | null;
  last_at: string | null;
  days_active: number;
}

export interface LibraryAnalytics {
  /** true: the whole Library (owners and admins); false: only the files this person may open. */
  whole: boolean;
  period: {
    key: AnalyticsPeriod;
    start: string;
    end: string;
    days: number;
    timezone: string;
    week_start: string;
    month_start: string;
    today: string;
  };
  cards: { today: Totals; week: Totals; month: Totals; period: Totals & { people: number } };
  daily: { day: string; files: number; size: number; pages: number }[];
  top: UploaderStat[];
  /** P196: everyone who uploaded in the period, most files first. */
  persons: UploaderStat[];
  /** P196: the chosen uploader's own totals (null with nobody chosen). */
  person: PersonSummary | null;
  places: PlaceStat[];
  types: { type: FileTypeKey; files: number; size: number; pages: number }[];
  folders: { folder: string; files: number; size: number; pages: number }[];
  people: { user_id: string; name: string | null; files: number; pages: number }[];
  uploads: { rows: UploadRow[]; total: number; page: number; size: number; sort: AnalyticsSort; dir: 'asc' | 'desc' };
}

export interface AnalyticsQuery {
  period: AnalyticsPeriod;
  from?: string;
  to?: string;
  uploader?: string;
  q?: string;
  branch_id?: string;
  department_id?: string;
  folder?: string;
  type?: FileTypeKey | '';
  sort?: AnalyticsSort;
  dir?: 'asc' | 'desc';
  page?: number;
  size?: number;
}

export function libraryAnalytics(query: AnalyticsQuery): Promise<LibraryAnalytics> {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  return officeFetch<LibraryAnalytics>('GET', `/api/library/analytics?${p.toString()}`);
}

/** A place the Library search offers (routers/library.py PlaceOut): a Library unit or a company this person opens. */
export interface LibraryPlace {
  kind: 'unit' | 'company';
  id: string;
  label: string;
  branch_id: string | null;
  department_id: string | null;
  keywords: string[];
}

export function libraryPlaces(): Promise<LibraryPlace[]> {
  return officeFetch<LibraryPlace[]>('GET', '/api/library/places');
}
