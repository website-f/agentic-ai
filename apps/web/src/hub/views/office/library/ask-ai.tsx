/**
 * P154 (owner, 1 Dec 2026: "full screen library ... with AI enhanced"): the Library's Ask AI panel. It asks the
 * person's own AI worker (the first of GET /api/desk/ask-targets; another can be picked) about the selected files, the
 * open folder or the whole Library, and shows the answer as it is written (POST /api/agents/{id}/chat/stream).
 * Follow-up questions stay in the same conversation. Files the answer names open with one tap. "Make it a document"
 * gives the job to the AI worker (POST /api/desk/ask, make=document): the draft waits in Documents for review.
 *
 * Also here: the Library's AI context (useLibAi), so the explorer, the file panel and the search can open the panel
 * with a question, open a file or look for similar files. All AI actions hide when the office turns AI off for the
 * Library (me.office.docs.ai === false).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowClockwiseIcon,
  ArrowUpIcon,
  BooksIcon,
  CopyIcon,
  FileTextIcon,
  FilesIcon,
  FolderOpenIcon,
  PaperclipIcon,
  PlusIcon,
  RobotIcon,
  SparkleIcon,
  StopIcon,
  XIcon,
} from '@phosphor-icons/react';
import { useApp } from '../../../App';
import { useBackClose } from '../../../back-close';
import { useToast } from '../../../ui';
import { OfficeError } from '../../../api/office';
import { safeHref } from '../../../api/office-library';
import {
  aiProblem,
  askMessage,
  officeAi,
  toolWords,
  type AiFileRef,
  type AiScope,
  type AiWorker,
  type AttachedFile,
  type ChatEvent,
} from '../../../api/office-ai';

export type { AiFileRef, AiScope };

// ---------- the Library's AI context ----------

/** Where the explorer is now: what is selected, the open folder (and its files), for the panel's "about" choice. */
export interface AiHere {
  selected: AiFileRef[];
  folder: { place: string; folder: string; files: AiFileRef[] } | null;
}

export interface AskRequest {
  question?: string;
  /** Pin what it is about (a file's own actions). None: what the explorer shows now. */
  scope?: AiScope;
  /** Send at once. */
  send?: boolean;
}

export interface LibAi {
  /** The office lets the Library use AI (me.office.docs.ai is not false). */
  enabled: boolean;
  ask: (r: AskRequest) => void;
  setHere: (h: AiHere | null) => void;
  openFile: (id: string, page?: number | null) => void;
  /** Search by meaning for files like this one (the top bar's results). */
  findSimilar: (q: string) => void;
}

const noop = () => undefined;
export const LibAiContext = createContext<LibAi>({ enabled: false, ask: noop, setHere: noop, openFile: noop, findSimilar: noop });
export const useLibAi = () => useContext(LibAiContext);

/** me.office.docs.ai: undefined counts as on. */
export function useAiAllowed(): boolean {
  const { me } = useApp();
  const docs = (me as { office?: { docs?: { ai?: boolean } | null } | null } | undefined)?.office?.docs;
  return docs?.ai !== false;
}

// ---------- safe, simple markdown ----------

type Block = { kind: 'p'; text: string } | { kind: 'h'; text: string } | { kind: 'ul' | 'ol'; items: string[] } | { kind: 'table'; rows: string[][] } | { kind: 'pre'; text: string };

function blocks(src: string): Block[] {
  const out: Block[] = [];
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const line = raw.trim();
    if (line.startsWith('```')) {
      flush();
      const code: string[] = [];
      for (i += 1; i < lines.length && !lines[i]!.trim().startsWith('```'); i++) code.push(lines[i]!);
      out.push({ kind: 'pre', text: code.join('\n') });
      continue;
    }
    if (!line) {
      flush();
      continue;
    }
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      flush();
      out.push({ kind: 'h', text: h[1]! });
      continue;
    }
    const ul = /^[-*•]\s+(.*)$/.exec(line);
    const ol = /^\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      flush();
      const kind = ul ? 'ul' : 'ol';
      const last = out[out.length - 1];
      const text = (ul ?? ol)![1]!;
      if (last && last.kind === kind) last.items.push(text);
      else out.push({ kind, items: [text] });
      continue;
    }
    if (line.startsWith('|') && line.endsWith('|')) {
      flush();
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue; // the line under the heading
      const last = out[out.length - 1];
      if (last && last.kind === 'table') last.rows.push(cells);
      else out.push({ kind: 'table', rows: [cells] });
      continue;
    }
    // A list item's next line, indented: part of that item.
    const last = out[out.length - 1];
    if (!para.length && /^\s{2,}/.test(raw) && last && (last.kind === 'ul' || last.kind === 'ol')) {
      last.items[last.items.length - 1] += ` ${line}`;
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface Known {
  /** name, title or name without extension (lower case) -> file. */
  byName: Map<string, AiFileRef>;
  byId: Map<string, AiFileRef>;
  re: RegExp | null;
}

function knownOf(files: AiFileRef[]): Known {
  const byName = new Map<string, AiFileRef>();
  const byId = new Map<string, AiFileRef>();
  for (const f of files.slice(0, 200)) {
    byId.set(f.id, f);
    const n = f.name.trim();
    if (n.length >= 4) byName.set(n.toLowerCase(), f);
    const stem = n.replace(/\.[a-z0-9]{1,6}$/i, '');
    if (stem.length >= 4) byName.set(stem.toLowerCase(), f);
  }
  const words = [...byName.keys(), ...[...byId.keys()].filter((k) => k.length >= 6)].sort((a, b) => b.length - a.length).slice(0, 120);
  return { byName, byId, re: words.length ? new RegExp(`(${words.map(esc).join('|')})`, 'gi') : null };
}

function citeOf(inner: string, known: Known): { file: AiFileRef; page: number | null } | null {
  const m = /^(.*?)(?:[,\s]+(?:p\.?|page|ms\.?|hlm\.?)\s*(\d+)(?:\s*[-–]\s*\d+)?)?$/i.exec(inner.trim());
  const title = (m?.[1] ?? inner).trim().toLowerCase();
  const page = m?.[2] ? Number(m[2]) : null;
  const file = known.byName.get(title) ?? known.byName.get(title.replace(/\.[a-z0-9]{1,6}$/i, '')) ?? known.byId.get(inner.trim());
  return file ? { file, page } : null;
}

function Inline({ text, known, onFile }: { text: string; known: Known; onFile: (id: string, page: number | null) => void }) {
  const parts: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]\n]{1,200})\](?:\(([^)\s]{1,500})\))?/g;
  let at = 0;
  let k = 0;
  const plain = (s: string) => {
    if (!s) return;
    if (!known.re) {
      parts.push(s);
      return;
    }
    let j = 0;
    for (const m of s.matchAll(known.re)) {
      const i = m.index ?? 0;
      if (i > j) parts.push(s.slice(j, i));
      const hit = known.byName.get(m[0].toLowerCase()) ?? known.byId.get(m[0]);
      if (hit)
        parts.push(
          <button key={`f${k++}`} type="button" className="libx-ai-file" onClick={() => onFile(hit.id, null)} title="Open this file" data-no-translate>
            {m[0]}
          </button>,
        );
      else parts.push(m[0]);
      j = i + m[0].length;
    }
    if (j < s.length) parts.push(s.slice(j));
  };
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    plain(text.slice(at, i));
    if (m[1] !== undefined) parts.push(<strong key={`b${k++}`}>{m[1]}</strong>);
    else if (m[2] !== undefined) parts.push(<code key={`c${k++}`}>{m[2]}</code>);
    else if (m[4] !== undefined) {
      // P162: a link naming a saved file (a bare fl_ id, a sandbox: or download path) opens it here, in the viewer.
      const fileId = /(?:^|[^a-z0-9_])(fl_[0-9a-z]{10,40})(?![0-9a-z])/i.exec(m[4])?.[1];
      const href = /^https:\/\//i.test(m[4]) ? m[4] : safeHref(m[4]);
      if (fileId && !/^https:\/\//i.test(m[4])) {
        const id = fileId.toLowerCase();
        parts.push(
          <button key={`f${k++}`} type="button" className="libx-ai-file" onClick={() => onFile(id, null)} title="Open this file">
            {m[3]}
          </button>,
        );
      } else parts.push(
        href ? (
          <a key={`a${k++}`} href={href} target="_blank" rel="noreferrer noopener">
            {m[3]}
          </a>
        ) : (
          m[3]
        ),
      );
    } else {
      const cite = citeOf(m[3]!, known);
      parts.push(
        cite ? (
          <button key={`s${k++}`} type="button" className="libx-ai-cite" onClick={() => onFile(cite.file.id, cite.page)} title={cite.page ? `Open at page ${cite.page}` : 'Open this file'} data-no-translate>
            {m[3]}
          </button>
        ) : (
          <span key={`s${k++}`} className="libx-ai-cite" data-dead data-no-translate>
            {m[3]}
          </span>
        ),
      );
    }
    at = i + m[0].length;
  }
  plain(text.slice(at));
  return <>{parts}</>;
}

export function Answer({ text, known, onFile }: { text: string; known: Known; onFile: (id: string, page: number | null) => void }) {
  const bs = useMemo(() => blocks(text), [text]);
  return (
    <div className="libx-ai-md" data-no-translate>
      {bs.map((b, i) => {
        if (b.kind === 'h') return <h4 key={i}><Inline text={b.text} known={known} onFile={onFile} /></h4>;
        if (b.kind === 'pre') return <pre key={i}>{b.text}</pre>;
        if (b.kind === 'ul' || b.kind === 'ol') {
          const L = b.kind;
          return (
            <L key={i}>
              {b.items.map((it, j) => (
                <li key={j}>
                  <Inline text={it} known={known} onFile={onFile} />
                </li>
              ))}
            </L>
          );
        }
        if (b.kind === 'table')
          return (
            <div key={i} className="libx-ai-table">
              <table>
                <tbody>
                  {b.rows.map((r, j) => (
                    <tr key={j}>
                      {r.map((c, n) => (j === 0 ? <th key={n}><Inline text={c} known={known} onFile={onFile} /></th> : <td key={n}><Inline text={c} known={known} onFile={onFile} /></td>))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        return (
          <p key={i}>
            <Inline text={'text' in b ? b.text : ''} known={known} onFile={onFile} />
          </p>
        );
      })}
    </div>
  );
}

// ---------- the panel ----------

interface Turn {
  id: number;
  q: string;
  about: string;
  scope: AiScope;
  text: string;
  tools: string[];
  state: 'waiting' | 'streaming' | 'done' | 'stopped' | 'error';
  error?: string;
  doc?: 'sending' | 'sent' | string;
  files?: AttachedFile[]; // P159: attached from the computer
}

type Pick = 'selected' | 'folder' | 'library' | 'pinned';

const WORKER_KEY = 'prima.library.ai.worker';
function savedWorker(): string {
  try {
    return localStorage.getItem(WORKER_KEY) ?? '';
  } catch {
    return '';
  }
}

function aboutWords(s: AiScope): string {
  if (s.kind === 'files') return s.files.length === 1 ? s.files[0]!.name : `${s.files.length} files`;
  if (s.kind === 'folder') return s.folder ? `the folder ${s.folder}` : `the top of ${s.place}`;
  return 'the whole Library';
}

const scopeKey = (s: AiScope) => (s.kind === 'files' ? `f:${s.files.map((f) => f.id).join(',')}` : s.kind === 'folder' ? `d:${s.place}|${s.folder}` : 'l');

export interface AskAiPanelProps {
  request: (AskRequest & { n: number }) | null;
  here: AiHere | null;
  onClose: () => void;
  onOpenFile: (id: string, page: number | null) => void;
  /** Open the Library's Documents tab. */
  onDocuments: () => void;
  /** A phone: a sheet from the bottom (Back closes it). */
  sheet: boolean;
}

export function AskAiPanel({ request, here, onClose, onOpenFile, onDocuments, sheet }: AskAiPanelProps) {
  const toast = useToast();
  const [workers, setWorkers] = useState<AiWorker[] | null>(null);
  const [workersError, setWorkersError] = useState<string | null>(null);
  const [workerId, setWorkerId] = useState(savedWorker);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [pick, setPick] = useState<Pick>('library');
  const [pinned, setPinned] = useState<AiScope | null>(null);
  const abort = useRef<AbortController | null>(null);
  const lastScope = useRef<string | null>(null);
  const pending = useRef<AskRequest | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const nextId = useRef(1);
  // P159: files from the computer for the next question (uploaded to the person's own workspace first).
  const [attached, setAttached] = useState<AttachedFile[]>([]);
  const [uploading, setUploading] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  useBackClose(sheet, onClose);

  useEffect(() => {
    let live = true;
    officeAi.targets().then(
      (ws) => {
        if (!live) return;
        setWorkers(ws);
        setWorkerId((w) => (ws.some((x) => x.id === w) ? w : (ws[0]?.id ?? '')));
      },
      (e: unknown) => live && setWorkersError(aiProblem(e)),
    );
    return () => {
      live = false;
      abort.current?.abort();
    };
  }, []);

  // The explorer's place sets the default "about" (selection first), unless a file's own action pinned one.
  const hasSel = !!here?.selected.length;
  const hasFolder = !!here?.folder;
  useEffect(() => {
    if (pinned) return;
    setPick(hasSel ? 'selected' : hasFolder ? 'folder' : 'library');
  }, [hasSel, hasFolder, pinned]);

  const scope: AiScope =
    pick === 'pinned' && pinned
      ? pinned
      : pick === 'selected' && here?.selected.length
        ? { kind: 'files', files: here.selected }
        : pick === 'folder' && here?.folder
          ? { kind: 'folder', place: here.folder.place, folder: here.folder.folder, files: here.folder.files }
          : { kind: 'library' };

  const known = useMemo(() => {
    const all: AiFileRef[] = [];
    for (const t of turns) if (t.scope.kind !== 'library') all.push(...t.scope.files);
    if (scope.kind !== 'library') all.push(...scope.files);
    if (here?.folder) all.push(...here.folder.files);
    return knownOf(all);
  }, [turns, scope, here]);

  const busy = turns.some((t) => t.state === 'waiting' || t.state === 'streaming');
  const worker = workers?.find((w) => w.id === workerId) ?? null;

  const patch = (id: number, p: Partial<Turn> | ((t: Turn) => Partial<Turn>)) =>
    setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...(typeof p === 'function' ? p(t) : p) } : t)));

  const send = useCallback(
    async (question: string, about: AiScope) => {
      const files = attached;
      const q = question.trim() || (files.length ? 'Please read the attached files.' : '');
      if (!q || !workerId || uploading) return;
      const id = nextId.current++;
      const key = scopeKey(about);
      const first = !sessionId;
      const message = askMessage(q, about, first);
      const withContext = first || key !== lastScope.current;
      lastScope.current = key;
      setTurns((ts) => [...ts, { id, q, about: aboutWords(about), scope: about, text: '', tools: [], state: 'waiting', files }]);
      setInput('');
      setAttached([]);
      const ctrl = new AbortController();
      abort.current = ctrl;
      let got = false;
      try {
        await officeAi.chat(
          workerId,
          { message: withContext ? message : q, session_id: sessionId, file_ids: files.map((f) => f.id) },
          (e: ChatEvent) => {
            if (e.t === 'start') setSessionId(e.session_id);
            else if (e.t === 'delta') patch(id, (t) => ({ text: t.text + e.text, state: 'streaming' }));
            else if (e.t === 'reset') patch(id, { text: '' });
            else if (e.t === 'tool') patch(id, (t) => ({ tools: [...t.tools, e.name], state: t.state === 'waiting' ? 'waiting' : t.state }));
            else if (e.t === 'done') {
              got = true;
              setSessionId(e.session_id);
              patch(id, { text: e.reply, state: 'done' });
            } else if (e.t === 'error') {
              got = true;
              patch(id, { state: 'error', error: e.code === 'no_model_available' ? 'No AI model is free right now. Try again in a minute.' : e.message || 'The AI could not answer. Try again.' });
            }
          },
          ctrl.signal,
        );
        if (ctrl.signal.aborted) patch(id, { state: 'stopped' });
        else if (!got) patch(id, (t) => (t.text ? { state: 'done' } : { state: 'error', error: 'The answer was cut off. Try again.' }));
      } catch (e) {
        patch(id, { state: 'error', error: aiProblem(e) });
        if (e instanceof OfficeError && e.code === 'session_not_found') setSessionId(null);
      } finally {
        if (abort.current === ctrl) abort.current = null;
      }
    },
    [workerId, sessionId, attached, uploading],
  );

  const attach = async (list: File[]) => {
    const room = 10 - attached.length - uploading;
    if (list.length > room) toast('Up to 10 files on one question.');
    const take = list.slice(0, Math.max(0, room));
    setUploading((n) => n + take.length);
    for (const f of take) {
      try {
        const up = await officeAi.attach(f);
        setAttached((xs) => (xs.some((x) => x.id === up.id) ? xs : [...xs, up]));
      } catch (e) {
        toast(`${f.name}: ${aiProblem(e)}`);
      }
      setUploading((n) => n - 1);
    }
  };

  // A question from elsewhere (a file's Summarise, the search's Ask AI).
  const lastReq = useRef(0);
  useEffect(() => {
    if (!request || request.n === lastReq.current) return;
    lastReq.current = request.n;
    if (request.scope) {
      setPinned(request.scope);
      setPick('pinned');
    }
    if (request.question) setInput(request.question);
    if (request.send && request.question) pending.current = request;
    else setTimeout(() => box.current?.focus(), 30);
  }, [request]);
  useEffect(() => {
    const p = pending.current;
    if (!p || !workers || !workerId || busy) return;
    pending.current = null;
    void send(p.question ?? '', p.scope ?? scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workers, workerId, request, busy]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns]);

  const newChat = () => {
    abort.current?.abort();
    setTurns([]);
    setSessionId(null);
    lastScope.current = null;
    setPinned(null);
    setPick(hasSel ? 'selected' : hasFolder ? 'folder' : 'library');
    setTimeout(() => box.current?.focus(), 30);
  };

  const makeDoc = async (t: Turn) => {
    patch(t.id, { doc: 'sending' });
    try {
      const fileIds = t.scope.kind === 'library' ? [] : t.scope.files.map((f) => f.id);
      const r = await officeAi.ask({ text: t.q.length >= 3 ? t.q : `Prepare a document: ${t.q}`, agent_id: workerId || null, make: 'document', file_ids: fileIds });
      patch(t.id, { doc: 'sent' });
      if (r.note) toast(r.note);
    } catch (e) {
      patch(t.id, { doc: aiProblem(e) });
    }
  };

  const pickWorker = (id: string) => {
    setWorkerId(id);
    try {
      localStorage.setItem(WORKER_KEY, id);
    } catch {
      /* ignore */
    }
    // Another worker is another conversation.
    setSessionId(null);
    lastScope.current = null;
  };

  const noWorker = workers && !workers.length;
  const suggestions =
    scope.kind === 'files'
      ? scope.files.length === 1
        ? ['Summarise this file in a few points', 'What dates, amounts or deadlines are in it?', 'What should I do next with this?']
        : ['Summarise these files', 'Compare these files: what is different?', 'List the dates and amounts in them']
      : scope.kind === 'folder'
        ? ['What is in this folder?', 'Which files here are expiring or need action?', 'Find the latest version of each document here']
        : ['Where is our latest payroll file?', 'Which licences or certificates expire soon?', 'Find our SOP for a late guard'];

  const panel = (
    <aside className="libx-ai" data-sheet={sheet || undefined} aria-label="Ask AI" role={sheet ? 'dialog' : 'complementary'} aria-modal={sheet || undefined}>
      <header className="libx-ai-head">
        <span className="libx-ai-mark" aria-hidden="true">
          <SparkleIcon size={16} weight="fill" />
        </span>
        <div className="libx-ai-title">
          <b>Ask AI</b>
          {workers && workers.length > 1 ? (
            <select className="libx-ai-worker" value={workerId} aria-label="AI worker" onChange={(e) => pickWorker(e.target.value)} disabled={busy}>
              {workers.map((w, i) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                  {i === 0 ? ' (yours)' : ''}
                </option>
              ))}
            </select>
          ) : worker ? (
            <span className="muted small" data-no-translate>
              {worker.name}
            </span>
          ) : null}
        </div>
        {turns.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={newChat} title="New conversation" aria-label="New conversation">
            <PlusIcon size={16} />
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close Ask AI">
          <XIcon size={17} />
        </button>
      </header>

      <div className="libx-ai-about" role="group" aria-label="Ask about">
        {pinned && (
          <button type="button" className="libx-fchip" aria-pressed={pick === 'pinned'} onClick={() => setPick('pinned')}>
            <FileTextIcon size={13} aria-hidden="true" /> <span data-no-translate>{aboutWords(pinned)}</span>
          </button>
        )}
        {hasSel && (
          <button type="button" className="libx-fchip" aria-pressed={pick === 'selected'} onClick={() => setPick('selected')}>
            <FilesIcon size={13} aria-hidden="true" /> {here!.selected.length === 1 ? 'The selected file' : `${here!.selected.length} selected files`}
          </button>
        )}
        {hasFolder && (
          <button type="button" className="libx-fchip" aria-pressed={pick === 'folder'} onClick={() => setPick('folder')}>
            <FolderOpenIcon size={13} aria-hidden="true" /> This folder
          </button>
        )}
        <button type="button" className="libx-fchip" aria-pressed={pick === 'library'} onClick={() => setPick('library')}>
          <BooksIcon size={13} aria-hidden="true" /> Whole Library
        </button>
      </div>

      <div ref={scroller} className="libx-ai-body" aria-live="polite">
        {workersError ? (
          <div className="libx-ai-note" data-tone="crit">
            <p>{workersError}</p>
          </div>
        ) : noWorker ? (
          <div className="libx-ai-note">
            <RobotIcon size={26} weight="duotone" aria-hidden="true" />
            <p>
              <b>No AI worker yet</b>
            </p>
            <p className="muted small">You have no AI worker yet. Hire one in My AI, or pick an agent.</p>
          </div>
        ) : !turns.length ? (
          <div className="libx-ai-empty">
            <p className="muted small">
              Ask about <b data-no-translate>{aboutWords(scope)}</b>. The AI reads the files and says where each answer came from.
            </p>
            <div className="libx-ai-sugg">
              {suggestions.map((s) => (
                <button key={s} type="button" className="libx-ai-sugg-btn" disabled={!workers || !workerId} onClick={() => void send(s, scope)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((t) => (
            <div key={t.id} className="libx-ai-turn">
              <div className="libx-ai-q">
                <p>{t.q}</p>
                {t.files?.length ? (
                  <span className="muted small" data-no-translate>
                    <PaperclipIcon size={12} aria-hidden="true" /> {t.files.map((f) => f.name).join(', ')}
                  </span>
                ) : null}
                <span className="muted small">
                  About <span data-no-translate>{t.about}</span>
                </span>
              </div>
              <div className="libx-ai-a" data-state={t.state}>
                {t.text ? <Answer text={t.text} known={known} onFile={onOpenFile} /> : null}
                {(t.state === 'waiting' || t.state === 'streaming') && (
                  <p className="libx-ai-working">
                    <span className="libx-ai-dots" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                    </span>
                    {t.tools.length ? `${toolWords(t.tools[t.tools.length - 1]!)}…` : t.text ? 'Writing…' : 'Thinking…'}
                  </p>
                )}
                {t.state === 'stopped' && <p className="muted small">Stopped. The AI may still finish; its answer is kept in your chats with it.</p>}
                {t.state === 'error' && (
                  <div className="libx-ai-note" data-tone="crit">
                    <p>{t.error}</p>
                    <button type="button" className="btn btn-sm" onClick={() => void send(t.q, t.scope)} disabled={busy}>
                      <ArrowClockwiseIcon size={14} aria-hidden="true" /> Try again
                    </button>
                  </div>
                )}
                {t.state === 'done' && (
                  <div className="libx-ai-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        void navigator.clipboard?.writeText(t.text).then(
                          () => toast('Answer copied.'),
                          () => toast('Could not copy. Select the text instead.'),
                        );
                      }}
                    >
                      <CopyIcon size={14} aria-hidden="true" /> Copy
                    </button>
                    {!t.doc && (
                      <button type="button" className="btn btn-sm" onClick={() => void makeDoc(t)}>
                        <FileTextIcon size={14} aria-hidden="true" /> Make it a document
                      </button>
                    )}
                    {t.doc === 'sending' && <span className="muted small">Sending to your AI worker…</span>}
                  </div>
                )}
                {t.doc === 'sent' && (
                  <div className="libx-ai-note" data-tone="ok">
                    <p>Your AI worker is preparing the document. The draft will appear in Documents for review.</p>
                    <button type="button" className="btn btn-sm" onClick={onDocuments}>
                      Open Documents
                    </button>
                  </div>
                )}
                {t.doc && t.doc !== 'sending' && t.doc !== 'sent' && (
                  <div className="libx-ai-note" data-tone="crit">
                    <p>{t.doc}</p>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {attached.length || uploading ? (
        <ul aria-label="Attached files" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: 0, padding: '8px 12px 0', listStyle: 'none' }}>
          {attached.map((f) => (
            <li key={f.id} className="chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: '100%', minHeight: 40 }}>
              <PaperclipIcon size={13} aria-hidden="true" />
              <span data-no-translate style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                {f.name}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ minWidth: 40, minHeight: 40 }}
                aria-label={`Remove ${f.name}`}
                onClick={() => setAttached((xs) => xs.filter((x) => x.id !== f.id))}
              >
                <XIcon size={13} />
              </button>
            </li>
          ))}
          {uploading ? (
            <li className="muted small" aria-live="polite" style={{ alignSelf: 'center' }}>
              Uploading {uploading} file(s)…
            </li>
          ) : null}
        </ul>
      ) : null}
      <form
        className="libx-ai-compose"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void send(input, scope);
        }}
      >
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            const list = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (list.length) void attach(list);
          }}
        />
        <button
          type="button"
          className="btn btn-ghost libx-ai-send"
          aria-label="Attach files"
          title="Attach files"
          disabled={!!workersError || !!noWorker}
          onClick={() => picker.current?.click()}
        >
          <PaperclipIcon size={18} />
        </button>
        <textarea
          ref={box}
          className="input"
          rows={2}
          maxLength={3000}
          value={input}
          disabled={!!workersError || !!noWorker}
          placeholder={turns.length ? 'Ask a follow-up question' : 'Ask about your files'}
          aria-label="Your question"
          onChange={(e) => setInput(e.target.value)}
          onPaste={(e) => {
            const list = Array.from(e.clipboardData?.files ?? []);
            if (!list.length) return;
            e.preventDefault();
            void attach(list);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!busy) void send(input, scope);
            }
          }}
        />
        {busy ? (
          <button type="button" className="btn libx-ai-send" aria-label="Stop" title="Stop" onClick={() => abort.current?.abort()}>
            <StopIcon size={16} weight="fill" />
          </button>
        ) : (
          <button type="submit" className="btn btn-primary libx-ai-send" aria-label="Send" title="Send" disabled={(!input.trim() && !attached.length) || !workerId || uploading > 0}>
            <ArrowUpIcon size={16} weight="bold" />
          </button>
        )}
      </form>
    </aside>
  );

  if (!sheet) return panel;
  return (
    <>
      <div className="scrim libx-ai-scrim" onClick={onClose} />
      {panel}
    </>
  );
}
