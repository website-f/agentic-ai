// Ask a colleague on a record (Slack and Salesforce plan, idea 8; Fauzan 12 Dec 2026: "proceed to do", D6).
// A short note on a client, case, site or sales lead that names up to 3 colleagues who can already open that record.
// Notes are never edited or deleted (a correction is a new note), and a note is never an approval, a reason or proof:
// every existing reason box and approval step stays required. Tenders, HR cases, pay and whistleblowing get no notes.
// Data: module record-notes-v1 (off the release list until Fauzan's go-ahead).
import { RULES } from './rules';
import type { Id, IsoDateTime } from './types';

export type NoteKind = 'client' | 'case' | 'site' | 'lead';
export const NOTE_KINDS: NoteKind[] = ['client', 'case', 'site', 'lead'];

export interface RecordNote {
  id: Id;
  companyId: Id;
  kind: NoteKind;
  recordId: Id;
  /** A short name of the record for the bell (a case shows its reference only, never its description). */
  label: string;
  text: string;
  byId: Id;
  byName: string;
  at: IsoDateTime;
  /** The colleagues asked, each checked against the record's own read check when the note was saved. */
  mentions: { id: Id; name: string }[];
  /** Mentioned people who have opened the notes since; the note's own words never change. */
  seenBy: Id[];
  /** The earlier note this one corrects, if any. */
  fixes: Id | null;
}

export function noteKindOf(v: unknown): NoteKind | null {
  return NOTE_KINDS.find((k) => k === v) ?? null;
}

/** The note's words, or why they cannot be saved. */
export function cleanNoteText(v: unknown): { text: string } | { error: string } {
  const text = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
  if (!text) return { error: 'Write the question or note.' };
  const max = RULES.recordNotes.value.maxChars;
  if (text.length > max) return { error: `Keep the note to ${max} characters.` };
  return { text };
}

/** The colleagues named: unique ids, not the writer, at most the rule's limit. */
export function cleanMentions(v: unknown, selfId: Id): { ids: Id[] } | { error: string } {
  if (v !== undefined && !Array.isArray(v)) return { error: 'Choose the colleagues to ask.' };
  const ids = [...new Set((v ?? []).filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()))];
  if (ids.includes(selfId)) return { error: 'You cannot ask yourself.' };
  const max = RULES.recordNotes.value.maxMentions;
  if (ids.length > max) return { error: `Ask at most ${max} colleagues on one note.` };
  return { ids };
}

/** Bell line wording, kept short; the note's words are cut, never shown whole in a list. */
export function noteExcerpt(text: string, max = 120): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}
