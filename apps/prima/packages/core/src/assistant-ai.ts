/**
 * The Prima helper's online reader (Fauzan, 23 Nov 2026: "Use system more than ai"; "ai must also be there to help key
 * in more needed. Staff do minimal work"; 2 Dec 2026: "I want all is built"). System first, AI last: the fixed rules
 * (assistant.ts) read the person's words first; only when they could not tell the job, or left a field the words do
 * hold empty, the words go online once, with the job list or the missing fields. Kind 'assistant' in AI_AGENT_KINDS,
 * capped at USD 25 per team a month (rule AI-AGENT-BUDGET).
 *
 * What goes online: the person's words with IC numbers, e-mail addresses, bank-length numbers and phone numbers taken
 * out, today's date, and the names of the jobs or fields (never a list of staff, sites, items or companies, never a
 * record). What comes back is only a suggestion: each value is checked here against the field's type and choices,
 * filled only where the rules left a gap, marked "AI" to check, and nothing is sent until the person presses Send.
 */
import { ASSISTANT_RULE, type AssistantAction, type AssistantDraft, type AssistantField } from './assistant';
import type { IsoDate } from './types';

/** Field kinds the reader may fill: plain values only. Lists (sites, people, items, companies) stay with the rules. */
const AI_FIELD_TYPES = new Set<AssistantField['type']>(['date', 'time', 'month', 'number', 'choice', 'text', 'longtext', 'bool']);

export interface AssistantAiInput {
  today: IsoDate;
  text: string;
  /** When the rules could not tell the job: the jobs this person may do, by id and name. */
  jobs: { id: string; name: string }[];
  /** When the job is known: the fields still empty that a value in the words could fill. */
  fields: { name: string; type: string; label: string; options?: string[]; unit?: string }[];
}

export const ASSISTANT_AI_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['job', 'values'],
  properties: {
    job: { type: ['string', 'null'] },
    values: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'value'],
        properties: { name: { type: 'string' }, value: { type: 'string' } },
      },
    },
  },
} as const;

/** The words with private numbers and addresses taken out. Dates, times and amounts stay: they are what is read. */
export function assistantAiScrub(text: string): string {
  return text
    .slice(0, ASSISTANT_RULE.maxTextChars)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/\b\d{6}[- ]?\d{2}[- ]?\d{4}\b/g, '[ic]')
    .replace(/\b[A-Z]{1,2}\d{6,9}\b/g, '[passport]')
    .replace(/(\+?6?0\d[\d -]{7,12}\d)/g, '[phone]')
    .replace(/\b\d{10,}\b/g, '[number]');
}

/** What to ask the reader, or null when the rules already did all a reader could (or there is nothing to read). */
export function assistantAiInput(input: {
  text: string;
  today: IsoDate;
  actions: AssistantAction[];
  draft: AssistantDraft;
  actionChosen: boolean;
}): AssistantAiInput | null {
  const text = assistantAiScrub(input.text).trim();
  if (text.length < 3) return null;
  const action = input.draft.actionId ? (input.actions.find((a) => a.id === input.draft.actionId) ?? null) : null;
  if (!action) {
    if (input.actionChosen || !input.actions.length) return null;
    return { today: input.today, text, jobs: input.actions.map((a) => ({ id: a.id, name: a.label.en })), fields: [] };
  }
  const fields = action.fields
    .filter((f) => AI_FIELD_TYPES.has(f.type) && !(f.name in input.draft.values) && !f.fromText)
    .map((f) => ({
      name: f.name,
      type: f.type,
      label: f.label.en,
      ...(f.options ? { options: f.options.map((o) => o.value) } : {}),
      ...(f.unit ? { unit: f.unit } : {}),
    }));
  return fields.length ? { today: input.today, text, jobs: [], fields } : null;
}

const isRealDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

/** One suggested value, checked against the field; null when it does not fit. */
export function assistantAiValue(f: AssistantField, raw: string): unknown {
  const v = raw.trim();
  if (!v || v.length > 600) return null;
  switch (f.type) {
    case 'date':
      return isRealDate(v) ? v : null;
    case 'time':
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : null;
    case 'month':
      return /^\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : null;
    case 'number': {
      const n = Number(v.replace(/,/g, ''));
      return Number.isFinite(n) && n >= 0 && n <= 10_000_000 ? n : null;
    }
    case 'choice':
      return f.options?.some((o) => o.value === v) ? v : null;
    case 'bool':
      return v === 'true' ? true : v === 'false' ? false : null;
    case 'text':
      return v.slice(0, 200);
    case 'longtext':
      return v.slice(0, 2000);
    default:
      return null;
  }
}

/**
 * The job the reader named, when the rules had none and it is one of the person's jobs; otherwise null. The service
 * then runs the rules again for that job before any value is taken.
 */
export function assistantAiJob(input: AssistantAiInput, raw: unknown): string | null {
  const job = (raw as { job?: unknown } | null)?.job;
  return typeof job === 'string' && input.jobs.some((j) => j.id === job) ? job : null;
}

/** The draft with the reader's values filled where the rules left a gap, each marked 'ai' for the person to check. */
export function assistantAiFill(draft: AssistantDraft, action: AssistantAction, input: AssistantAiInput, raw: unknown): AssistantDraft {
  const values = Array.isArray((raw as { values?: unknown } | null)?.values)
    ? ((raw as { values: unknown[] }).values as { name?: unknown; value?: unknown }[])
    : [];
  const asked = new Set(input.fields.map((f) => f.name));
  const next: AssistantDraft = { ...draft, values: { ...draft.values }, origins: { ...draft.origins }, notes: [...draft.notes] };
  let filled = 0;
  for (const x of values.slice(0, 40)) {
    if (typeof x?.name !== 'string' || typeof x.value !== 'string' || !asked.has(x.name) || x.name in next.values) continue;
    const f = action.fields.find((g) => g.name === x.name);
    if (!f) continue;
    // A value the reader gives must appear in the words in some form (a number, a choice word), or be a date or time.
    const val = assistantAiValue(f, x.value);
    if (val === null) continue;
    if (f.type === 'number' && !input.text.replace(/[,\s]/g, '').includes(String(val))) continue;
    next.values[x.name] = val;
    next.origins[x.name] = 'ai';
    filled++;
  }
  if (filled)
    next.notes.push(
      `The online reader filled ${filled} field${filled === 1 ? '' : 's'}: check ${filled === 1 ? 'it' : 'them'} before Send.`,
    );
  next.missing = action.fields.filter((f) => f.required && !(f.name in next.values)).map((f) => f.name);
  return next;
}

export const assistantAiOutTokens = (input: AssistantAiInput): number =>
  Math.min(800, 60 + 40 * input.fields.length + (input.jobs.length ? 20 : 0));
