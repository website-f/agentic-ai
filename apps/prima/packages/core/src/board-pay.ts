/**
 * Group board pay settings (Fauzan, 29 Nov 2026: "make sure FD have button to on or off about board pay. Can change
 * the amount or formula").
 *
 * The Finance Director (or the CEO) switches board pay on or off, picks which board posts it covers, and sets how much
 * of the EPF employee share the company pays: all of it, a percentage of it, or up to a fixed amount a month. SOCSO
 * stays off for the board ("directors no need socso"), and the Finance Director can turn it back on. Each change starts
 * from a wage month, with a reason, and earlier versions are kept.
 */
import type { Id, IsoDateTime } from './types';

export const BOARD_POST_KEYS = [
  'chairman',
  'vice_chairman',
  'ceo',
  'coo',
  'act_director',
  'finance_director',
  'asset_director',
  'ops_director',
] as const;
export type BoardPostKey = (typeof BOARD_POST_KEYS)[number];

export const BOARD_POST_LABELS: Record<BoardPostKey, string> = {
  chairman: 'Chairman',
  vice_chairman: 'Vice Chairman',
  ceo: 'CEO',
  coo: 'COO',
  act_director: 'ACT Director',
  finance_director: 'Finance Director',
  asset_director: 'Asset Director',
  ops_director: 'Operations Director',
};

/** How much of the EPF employee share the company pays: all of it, a percentage, or up to a fixed amount a month. */
export type BoardEpfMode = 'full' | 'percent' | 'fixed';

export interface BoardPaySettings {
  /** Off: board posts are paid like other staff (EPF deducted, SOCSO taken). */
  on: boolean;
  posts: BoardPostKey[];
  epfMode: BoardEpfMode;
  /** Percent (0 to 100) for 'percent'; ringgit a month for 'fixed'; ignored for 'full'. */
  epfValue: number;
  /** true: SOCSO, EIS and LINDUNG are worked out for the board as for other staff. */
  socso: boolean;
}

export const BOARD_PAY_FIELDS = ['on', 'posts', 'epfMode', 'epfValue', 'socso'] as const;
export type BoardPayField = (typeof BOARD_PAY_FIELDS)[number];

export interface BoardPayVersion extends BoardPaySettings {
  id: Id;
  /**
   * The settings this change sets (review, 30 Nov 2026: changing only EPF for December must not undo a SOCSO change
   * already scheduled for December). The other fields keep whatever earlier or scheduled changes set. A version saved
   * without this list (before 30 Nov 2026) set every field.
   */
  changed?: BoardPayField[];
  /** The wage month (YYYY-MM) this version starts from. */
  effectiveFrom: string;
  reason: string;
  by: string;
  byId: Id;
  at: IsoDateTime;
}

/** As decided on 29 Nov 2026: on, all eight posts, the whole EPF employee share, no SOCSO. */
export const BOARD_PAY_DEFAULT: BoardPaySettings = { on: true, posts: [...BOARD_POST_KEYS], epfMode: 'full', epfValue: 100, socso: false };

/**
 * The settings in force for a wage month: the default, then every change that starts on or before that month applied in
 * order (earlier start month first; for the same month, in the order they were made). Each change applies only the
 * fields it set, so an EPF-only change keeps the SOCSO setting of an earlier or same-month change, and the other way
 * round.
 */
export function boardPayFor(versions: BoardPayVersion[] | undefined, month: string): BoardPaySettings {
  const due = (versions ?? [])
    .filter((x) => x.effectiveFrom <= month)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.at.localeCompare(b.at));
  const s: BoardPaySettings = { ...BOARD_PAY_DEFAULT, posts: [...BOARD_PAY_DEFAULT.posts] };
  for (const v of due) {
    for (const k of v.changed ?? BOARD_PAY_FIELDS) {
      if (k === 'posts') s.posts = [...v.posts];
      else (s as unknown as Record<string, unknown>)[k] = v[k];
    }
  }
  return s;
}

/** The fields of a partial change that differ from the settings it starts from, in a fixed order. */
export function boardPayChangedFields(before: BoardPaySettings, patch: Partial<BoardPaySettings>): BoardPayField[] {
  const out = BOARD_PAY_FIELDS.filter((k) => {
    if (patch[k] === undefined) return false;
    if (k === 'posts') return JSON.stringify([...(patch.posts ?? [])].sort()) !== JSON.stringify([...before.posts].sort());
    return patch[k] !== before[k];
  });
  // The EPF share is one setting: its kind and its amount always go together, so a percentage never meets a ringgit cap
  // from another change.
  if (out.includes('epfMode') !== out.includes('epfValue'))
    return BOARD_PAY_FIELDS.filter((k) => out.includes(k) || k === 'epfMode' || k === 'epfValue');
  return out;
}

const FIELD_WORDS: Record<BoardPayField, string> = {
  on: 'on or off',
  posts: 'posts',
  epfMode: 'EPF share',
  epfValue: 'EPF amount',
  socso: 'SOCSO, EIS and LINDUNG',
};

/** What a change set, in plain words ("EPF share and EPF amount"). */
export function boardPayChangedWords(changed: BoardPayField[] | undefined): string {
  const words = [...new Set((changed ?? BOARD_PAY_FIELDS).map((k) => (k === 'epfValue' ? FIELD_WORDS.epfMode : FIELD_WORDS[k])))];
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : (words[0] ?? '');
}

/** The part of the EPF employee share the company pays under the settings. */
export function boardEpfBorne(ee: number, s: Pick<BoardPaySettings, 'epfMode' | 'epfValue'>): number {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  if (ee <= 0) return 0;
  if (s.epfMode === 'percent') return r2((ee * Math.min(100, Math.max(0, s.epfValue))) / 100);
  if (s.epfMode === 'fixed') return r2(Math.min(ee, Math.max(0, s.epfValue)));
  return r2(ee);
}

export function boardPayProblem(s: BoardPaySettings): string | null {
  if (typeof s.on !== 'boolean' || typeof s.socso !== 'boolean') return 'Choose on or off.';
  if (!Array.isArray(s.posts) || s.posts.some((p) => !(BOARD_POST_KEYS as readonly string[]).includes(p)))
    return 'Choose the board posts from the list.';
  if (s.on && !s.posts.length) return 'Choose at least one board post, or switch board pay off.';
  if (!['full', 'percent', 'fixed'].includes(s.epfMode)) return 'Choose how much of the EPF employee share the company pays.';
  if (!Number.isFinite(s.epfValue) || s.epfValue < 0) return 'The amount cannot be negative.';
  if (s.epfMode === 'percent' && s.epfValue > 100) return 'A percentage is 0 to 100.';
  if (s.epfMode === 'fixed' && s.epfValue > 100000) return 'The fixed amount is too large.';
  return null;
}

/** One line in plain words, for the screen and the audit. */
export function boardPaySummary(s: BoardPaySettings): string {
  if (!s.on) return 'Board pay off: board posts are paid like other staff';
  const epf =
    s.epfMode === 'full'
      ? 'the whole EPF employee share'
      : s.epfMode === 'percent'
        ? `${s.epfValue}% of the EPF employee share`
        : `the EPF employee share up to RM${s.epfValue.toFixed(2)} a month`;
  return `Board pay on for ${s.posts.length} post${s.posts.length === 1 ? '' : 's'}: the company pays ${epf}; SOCSO, EIS and LINDUNG ${s.socso ? 'taken' : 'not taken'}`;
}
