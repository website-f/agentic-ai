/**
 * P154 (owner, 1 Dec 2026: "full screen library with full capabilities like file explorer but with AI enhanced"): the
 * Library's AI calls, to the Agentic Office's API on the same site (cookie + CSRF, like officeFetch).
 *
 * - GET  /api/desk/ask-targets             the person's own AI workers first, then agents they may give work to
 * - POST /api/agents/{id}/chat/stream      one chat turn, streamed as NDJSON lines (routers/agents.py chat_stream):
 *                                          start {session_id}, delta {text}, reset, tool {name}, done {reply, ...},
 *                                          error {code, message}
 * - POST /api/desk/ask                     a job for the AI worker; make=document drafts a document for review
 * - POST /api/desk/files?name=             P159: a file from the computer into the person's own workspace (raw
 *                                          bytes), its id then attached to the next chat message (file_ids)
 * - POST /api/library/organize/preview     where the sorting rules would put a file (P149c)
 *
 * The agent opens Library files with read_file {file_id} (agents/doc_tools.py) and finds them with search_documents
 * and search_library (agents/search_tools.py), so a question names each file by its name and id.
 */
import { savedLang } from '../i18n';
import { OfficeError, officeCsrf, officeFetch } from './office';

const enc = encodeURIComponent;
const lang = () => (savedLang() === 'en' ? 'en' : 'ms');

/** An AI worker the person may ask (routers/desk.py _agent_card). */
export interface AiWorker {
  id: string;
  name: string;
  role?: string | null;
  color?: string | null;
  status?: string | null;
  is_twin?: boolean;
  private?: boolean;
}

export type ChatEvent =
  | { t: 'start'; session_id: string }
  | { t: 'delta'; text: string }
  | { t: 'reset' }
  | { t: 'tool'; name: string }
  | { t: 'done'; session_id: string; reply: string; tools_used?: string[]; message_id?: number | null }
  | { t: 'error'; code: string; message: string };

/** P159: a file attached to a chat message. */
export interface AttachedFile {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export interface AskResult {
  task_id: string;
  title: string;
  status: string;
  agent: { id: string; name: string };
  starts_at: string | null;
  note: string | null;
}

export interface OrganizePreview {
  auto: boolean;
  keywords: string[];
  items: { name: string; folder: string; sorted: boolean; category?: string | null; date?: string | null }[];
}

/** Plain words for the office's AI refusals (its own message wins when it sent one). */
export function aiProblem(e: unknown): string {
  if (e instanceof OfficeError) {
    if (e.code === 'no_ai_worker') return e.message || 'You have no AI worker yet. Hire one in My AI, or pick an agent.';
    if (e.code === 'no_model_available') return 'No AI model is free right now. Try again in a minute.';
    if (e.code === 'network') return 'Could not reach the office. Check your connection and try again.';
    if (e.status === 403) return e.message || 'The office does not let you ask the AI from here.';
    return e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

/** Read an NDJSON body line by line. */
async function readLines(res: Response, onLine: (v: unknown) => void, signal?: AbortSignal): Promise<void> {
  const reader = res.body?.getReader();
  if (!reader) {
    // No streaming body (an old browser): read it all, then the lines.
    const text = await res.text();
    for (const line of text.split('\n')) if (line.trim()) onLine(JSON.parse(line));
    return;
  }
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    if (signal?.aborted) {
      void reader.cancel().catch(() => undefined);
      return;
    }
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let cut = buf.indexOf('\n');
    while (cut >= 0) {
      const line = buf.slice(0, cut).trim();
      buf = buf.slice(cut + 1);
      if (line) {
        try {
          onLine(JSON.parse(line));
        } catch {
          /* a broken line: skip it */
        }
      }
      cut = buf.indexOf('\n');
    }
  }
  const last = (buf + dec.decode()).trim();
  if (last) {
    try {
      onLine(JSON.parse(last));
    } catch {
      /* ignore */
    }
  }
}

export const officeAi = {
  /** Who can take a question: the person's own AI workers first. */
  targets: () => officeFetch<AiWorker[]>('GET', '/api/desk/ask-targets'),

  /**
   * One chat turn, streamed. Calls `onEvent` for every line; resolves when the stream ends. A refusal before the
   * stream starts throws an OfficeError with the office's words.
   */
  chat: async (agentId: string, body: { message: string; session_id?: string | null; file_ids?: string[] }, onEvent: (e: ChatEvent) => void, signal?: AbortSignal): Promise<void> => {
    let res: Response;
    try {
      res = await fetch(`/api/agents/${enc(agentId)}/chat/stream`, {
        method: 'POST',
        credentials: 'same-origin',
        signal,
        headers: { accept: 'application/x-ndjson', 'content-type': 'application/json', 'x-csrf-token': officeCsrf(), 'x-lang': lang() },
        body: JSON.stringify({
          message: body.message.slice(0, 8000),
          session_id: body.session_id || null,
          ...(body.file_ids?.length ? { file_ids: body.file_ids.slice(0, 10) } : {}),
        }),
      });
    } catch (e) {
      if (signal?.aborted) return;
      throw new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network');
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { message?: unknown; code?: unknown; detail?: unknown } | null;
      let message = typeof data?.message === 'string' ? data.message : '';
      if (!message && Array.isArray(data?.detail)) {
        const first = data.detail[0] as { msg?: unknown } | undefined;
        if (typeof first?.msg === 'string') message = first.msg;
      }
      if (!message && res.status === 403) message = 'The office does not let you ask the AI from here.';
      if (!message && res.status === 401) message = 'Your sign-in has ended. Refresh the page to sign in again.';
      throw new OfficeError(message || `The AI could not answer (${res.status}).`, res.status, typeof data?.code === 'string' ? data.code : '');
    }
    await readLines(
      res,
      (v) => {
        const ev = v as { t?: unknown };
        if (ev && typeof ev.t === 'string') onEvent(v as ChatEvent);
      },
      signal,
    );
  },

  /** P159: a file from the computer into the person's own workspace, to attach to a chat message. */
  attach: async (file: File): Promise<AttachedFile> => {
    let res: Response;
    try {
      res = await fetch(`/api/desk/files?name=${enc(file.name.slice(0, 200))}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          accept: 'application/json',
          'content-type': 'application/octet-stream',
          'x-csrf-token': officeCsrf(),
          'x-file-type': file.type || '',
          'x-lang': lang(),
        },
        body: file,
      });
    } catch {
      throw new OfficeError('Could not reach the office. Check your connection and try again.', 0, 'network');
    }
    const data = (await res.json().catch(() => null)) as (Partial<AttachedFile> & { message?: unknown; code?: unknown }) | null;
    if (!res.ok || !data?.id) {
      const said = typeof data?.message === 'string' ? data.message : '';
      const message = said || (res.status === 413 ? 'This file is too big to upload.' : `The upload failed (${res.status}).`);
      throw new OfficeError(message, res.status, typeof data?.code === 'string' ? data.code : '');
    }
    return { id: data.id, name: data.name ?? file.name, mime: data.mime ?? file.type, size: data.size ?? file.size };
  },

  /** A job for the AI worker. make=document: it also drafts a document, which waits in Documents for review. */
  ask: (body: { text: string; agent_id?: string | null; make: 'answer' | 'document'; file_ids: string[] }) =>
    officeFetch<AskResult>('POST', '/api/desk/ask', { ...body, text: body.text.slice(0, 4000), file_ids: body.file_ids.slice(0, 10) }),

  /** Where the sorting rules would put files of these names (no change made). */
  organizePreview: (body: { branch_id: string | null; department_id?: string | null; folder?: string; keywords?: string[]; names: string[] }) =>
    officeFetch<OrganizePreview>('POST', '/api/library/organize/preview', { folder: '', keywords: [], ...body }),
};

// ---------- What the AI is told ----------

export interface AiFileRef {
  id: string;
  name: string;
  folder?: string | null;
  company?: string | null;
}

export type AiScope =
  | { kind: 'files'; files: AiFileRef[] }
  | { kind: 'folder'; place: string; folder: string; files: AiFileRef[] }
  | { kind: 'library' };

const fileLine = (f: AiFileRef) =>
  `- "${f.name.replace(/"/g, "'")}" (file id ${f.id}${f.folder ? `, folder ${f.folder}` : ''}${f.company ? `, ${f.company}` : ''})`;

/** The question with what it is about: the files by name and id (read_file takes the id), the folder, or the Library. */
export function askMessage(question: string, scope: AiScope, first: boolean): string {
  const q = question.trim();
  const tail = '\nAnswer plainly in the language of the question, in short paragraphs or lists. Cite each source as [title p.N]. Say what you could not find.';
  if (scope.kind === 'files' && scope.files.length) {
    const list = scope.files.slice(0, 25).map(fileLine).join('\n');
    const more = scope.files.length > 25 ? `\n(and ${scope.files.length - 25} more)` : '';
    return `${q}\n\nThis is about ${scope.files.length === 1 ? 'this Library file' : `these ${scope.files.length} Library files`}. Open each with read_file and its file id:\n${list}${more}${first ? tail : ''}`;
  }
  if (scope.kind === 'folder') {
    const list = scope.files.slice(0, 30).map(fileLine).join('\n');
    const where = scope.folder ? `the folder "${scope.folder}" of ${scope.place}` : `the top level of ${scope.place}`;
    return `${q}\n\nThis is about ${where} in the Library.${list ? ` The files shown there (open them with read_file and the file id):\n${list}` : ''}\nUse search_documents for exact words in other files.${first ? tail : ''}`;
  }
  return `${q}\n\nLook in the company's Library: search_documents for exact words, amounts and names; search_library for guidance by meaning; open what you need with read_file.${first ? tail : ''}`;
}

/** What a tool being used means, for "Working: …". */
export function toolWords(name: string): string {
  const n = name.toLowerCase();
  if (n === 'read_file') return 'Reading a file';
  if (n === 'search_documents') return 'Searching inside documents';
  if (n === 'search_library' || n === 'find_sop') return 'Looking through the guidelines';
  if (n === 'list_files') return 'Looking at the files';
  if (n === 'view_image') return 'Looking at a picture';
  if (n.startsWith('draft_document') || n === 'list_templates') return 'Preparing a document';
  if (n.startsWith('prima_')) return 'Checking Prima';
  return 'Working';
}
