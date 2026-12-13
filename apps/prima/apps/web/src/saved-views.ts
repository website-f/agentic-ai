// Saved list views (Slack and Salesforce plan, idea 10; Fauzan 12 Dec 2026: "proceed to do").
// A saved view keeps only a screen's filter choices, per person, in this browser. It never holds records:
// every list is still loaded from the server with the person's own access, so a view cannot show more.
export type ViewValue = Record<string, string | boolean>;
export interface SavedView {
  name: string;
  value: ViewValue;
}

export const SAVED_VIEW_MAX = 10;
export const SAVED_VIEW_NAME_MAX = 40;

export function viewKey(userId: string, screen: string): string {
  return `prima.views.${userId}.${screen}`;
}

/** Keeps only the filter keys the screen knows, with the same kind of value; anything else is dropped. */
export function cleanValue(raw: unknown, defaults: ViewValue): ViewValue | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: ViewValue = {};
  for (const [k, d] of Object.entries(defaults)) {
    const v = (raw as Record<string, unknown>)[k];
    out[k] = typeof v === typeof d && typeof v !== 'object' ? (v as string | boolean) : d;
    if (typeof out[k] === 'string') out[k] = (out[k] as string).slice(0, 200);
  }
  return out;
}

export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, SAVED_VIEW_NAME_MAX);
}

/** Reads a stored list safely: bad entries are skipped, names are unique, at most SAVED_VIEW_MAX kept. */
export function cleanViews(raw: unknown, defaults: ViewValue): SavedView[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedView[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const name = typeof (r as SavedView).name === 'string' ? cleanName((r as SavedView).name) : '';
    const value = cleanValue((r as SavedView).value, defaults);
    if (!name || !value || out.some((v) => v.name.toLowerCase() === name.toLowerCase())) continue;
    out.push({ name, value });
  }
  return out.slice(-SAVED_VIEW_MAX);
}

/** Adds or replaces a view by name (case ignored); the newest goes last and the oldest drops past the cap. */
export function addView(list: SavedView[], name: string, value: ViewValue, defaults: ViewValue): SavedView[] {
  const n = cleanName(name);
  const v = cleanValue(value, defaults);
  if (!n || !v) return list;
  return [...list.filter((x) => x.name.toLowerCase() !== n.toLowerCase()), { name: n, value: v }].slice(-SAVED_VIEW_MAX);
}

export function removeView(list: SavedView[], name: string): SavedView[] {
  return list.filter((x) => x.name.toLowerCase() !== name.toLowerCase());
}

export function sameView(a: ViewValue, b: ViewValue, defaults: ViewValue): boolean {
  return Object.keys(defaults).every((k) => (a[k] ?? defaults[k]) === (b[k] ?? defaults[k]));
}
