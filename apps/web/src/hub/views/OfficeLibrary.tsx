import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeftIcon, BooksIcon, SparkleIcon } from '@phosphor-icons/react';
import { useApp } from '../App';
import { LibraryBrowse } from './office/library/Browse';
import { LibraryFileSearch } from './office/library/FileSearch';
import { LibraryDocuments } from './office/library/Documents';
import { LibraryGuidelines } from './office/library/Guidelines';
import { LibraryTemplates } from './office/library/Templates';
import { LibraryPacks } from './office/library/Packs';
import { LibraryCompanyKit } from './office/library/CompanyKit';
import { LibrarySops } from './office/library/Sops';
import { LibraryHandoffs, useHandoffsAllowed } from './office/library/Handoffs';
import { LibraryAnalytics } from './office/library/Analytics';
import { FilePanel } from './office/library/file-panel';
import { AskAiPanel, LibAiContext, useAiAllowed, type AiHere, type AskRequest, type LibAi } from './office/library/ask-ai';
import { SmartSearch } from './office/library/explorer-smart-search';
import { FrameSlotContext } from './office/library/explorer-frame';
import { useMedia } from './office/library/explorer-logic';
import '../styles/office-library-shell.css';
import '../styles/office-explorer.css';

/**
 * P153 (Fitri, 30 Nov 2026: "move library from agentic to prima ... i dont want it to be like web display, i want it to
 * be like inside prima directly ... the file storage still act the same"): the Agentic Office's whole Library as one
 * Prima screen, drawn in Prima's own kit. Every tab calls the office's API on this same site with the office sign-in,
 * so the files stay in the office's file store and the office checks every permission again.
 *
 * P154 (Fitri, 1 Dec 2026: "full screen library with full capabilities like file explorer but with AI enhanced"): the
 * Library fills the whole screen like the office's own (apps/web pages/explorer/frame.tsx): one slim top bar (Back to
 * Prima, the title, the company picker of the Files tab, the smart search and Ask AI), the Library's tabs under it, then
 * the tab: Files is an explorer with its own panes and scrolling; the other tabs scroll in one area. The Ask AI panel
 * sits on the right on a computer and comes up from the bottom on a phone.
 *
 * Addresses: #library (Files), #library/<tab>, and links into one thing: #library/f:<file id>,
 * #library/folder:<path>, #library/unit:<hr|audit|finance>, #library/d:<document id>, #library/review,
 * #library/p:<pack id>, #library/sop:<SOP id>, #library/kit:<company id>, #library/handoffs, #library/search%3Fq%3D...,
 * #library/analytics (P183l: who uploaded what, and when)
 */
const TABS = [
  { id: 'browse', label: 'Files' },
  { id: 'search', label: 'Search inside files' },
  { id: 'documents', label: 'Documents' },
  { id: 'guidelines', label: 'Guidelines' },
  { id: 'templates', label: 'Templates' },
  { id: 'packs', label: 'Packs' },
  { id: 'kit', label: 'Company kit' },
  { id: 'sops', label: 'AI SOPs' },
  // P183l (Fitri, 9 Dec 2026): who uploaded what, today, this week and this month (also its own menu screen, #libanalytics).
  { id: 'analytics', label: 'Analytics' },
  // P154: the office's "For other companies" (handoffs), for the people the office shows it to (useHandoffsAllowed).
  { id: 'handoffs', label: 'For other companies' },
] as const;
type TabId = (typeof TABS)[number]['id'];

interface Parsed {
  tab: TabId;
  fileId?: string;
  folder?: string;
  unit?: 'hr' | 'audit' | 'finance';
  docId?: string;
  review?: boolean;
  packId?: string;
  sopId?: string;
  kitBranch?: string;
}

/** What #library/<part> asks for. */
export function parseLibraryTab(raw: string | undefined): Parsed {
  let t = raw ?? '';
  // P154: a tab may carry its own address parts, percent-encoded (#library/search%3Fq%3D..., guidelines%3Fms%3D...).
  if (/^[a-z]+%3F/i.test(t)) {
    try {
      t = decodeURIComponent(t);
    } catch {
      /* keep it as it is */
    }
  }
  if (t === 'search' || t.startsWith('search?') || t.startsWith('q:')) return { tab: 'search' };
  if (t.startsWith('guidelines?')) return { tab: 'guidelines' };
  const after = (p: string) => (t.startsWith(p) ? t.slice(p.length) : undefined);
  const f = after('f:');
  if (f) return { tab: 'browse', fileId: f };
  const folder = after('folder:');
  if (folder !== undefined) return { tab: 'browse', folder };
  const unit = after('unit:');
  if (unit === 'hr' || unit === 'audit' || unit === 'finance') return { tab: 'browse', unit };
  const d = after('d:');
  if (d) return { tab: 'documents', docId: d };
  if (t === 'review') return { tab: 'documents', review: true };
  const p = after('p:');
  if (p) return { tab: 'packs', packId: p };
  const sop = after('sop:');
  if (sop) return { tab: 'sops', sopId: decodeURIComponent(sop) };
  const kit = after('kit:');
  if (kit) return { tab: 'kit', kitBranch: decodeURIComponent(kit) };
  return { tab: (TABS.some((x) => x.id === t) ? t : 'browse') as TabId };
}

/**
 * P205: leave the full-screen Library for the office page it was opened from. Moving inside the Library adds
 * history entries (#library/...), so step back past all of them (the Navigation API knows); else the office home.
 */
function leaveToOffice() {
  try {
    const nav = (window as unknown as { navigation?: { currentEntry?: { index: number }; entries?: () => { url: string | null }[] } }).navigation;
    if (nav?.currentEntry && typeof nav.entries === 'function') {
      const all = nav.entries();
      for (let i = nav.currentEntry.index - 1; i >= 0; i--) {
        const url = all[i]?.url;
        if (!url) break;
        const u = new URL(url);
        if (u.origin !== location.origin) break;
        if (u.pathname !== location.pathname) {
          history.go(i - nav.currentEntry.index);
          return;
        }
      }
    }
  } catch {
    /* fall through to the office home */
  }
  window.location.href = '/?office=1';
}

export function OfficeLibraryView() {
  const { route, go } = useApp();
  const asked = useMemo(() => parseLibraryTab(route?.view === 'library' ? route.tab : undefined), [route]);
  const tab = asked.tab;
  const pick = (id: TabId) => go({ view: 'library', tab: id === 'browse' ? undefined : id });
  const aiAllowed = useAiAllowed();
  const handoffs = useHandoffsAllowed();
  const dockAi = useMedia('(min-width: 1100px)');
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiReq, setAiReq] = useState<(AskRequest & { n: number }) | null>(null);
  const [here, setHere] = useState<AiHere | null>(null);
  const [frameFile, setFrameFile] = useState<{ id: string; page: number | null } | null>(null);
  const [searchRun, setSearchRun] = useState<{ q: string; n: number } | null>(null);

  const ai: LibAi = useMemo(
    () => ({
      enabled: aiAllowed,
      ask: (r: AskRequest) => {
        setAiOpen(true);
        setAiReq((x) => ({ ...r, n: (x?.n ?? 0) + 1 }));
      },
      setHere,
      openFile: (id: string, page?: number | null) => setFrameFile({ id, page: page ?? null }),
      findSimilar: (q: string) => setSearchRun((x) => ({ q, n: (x?.n ?? 0) + 1 })),
    }),
    [aiAllowed],
  );

  // The address keeps the open file (#library/f:<id>), so a link to it works again after the panel closes.
  const onPlace = useCallback(
    (p: { fileId?: string }) => {
      if (tab !== 'browse') return;
      if ((p.fileId ?? '') === (asked.fileId ?? '')) return;
      if (p.fileId) go({ view: 'library', tab: `f:${p.fileId}` });
      else if (asked.fileId) go({ view: 'library' });
    },
    [tab, asked.fileId, go],
  );

  // "/" puts the cursor in the search, as in a file manager's search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable='true']") || document.querySelector("[role='dialog'][aria-modal='true']")) return;
      const input = document.querySelector<HTMLInputElement>('.libx-ss input');
      if (!input) return;
      e.preventDefault();
      if (input.offsetParent === null) document.querySelector<HTMLButtonElement>('.libx-ss-toggle')?.click();
      else input.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const showAi = aiAllowed && aiOpen;
  const goTab = (t: string) => go({ view: 'library', tab: t === 'browse' ? undefined : t });

  return (
    <LibAiContext.Provider value={ai}>
      <FrameSlotContext.Provider value={tab === 'browse' ? slot : null}>
        <div className="libx-app" data-tab={tab} data-ai={(showAi && dockAi) || undefined}>
          <header className="libx-topbar">
            {/* P205: the Library opens full screen (its own page, /hub.html#library): Back returns to the office. */}
            {window.parent === window && (
              <>
                <button type="button" className="btn btn-ghost libx-back" onClick={leaveToOffice} aria-label="Back to the office" title="Back to the office">
                  <ArrowLeftIcon size={18} weight="bold" aria-hidden="true" /> <span className="libx-back-word">Back</span>
                </button>
                <span className="libx-topbar-sep" aria-hidden="true" />
              </>
            )}
            <span className="libx-brand" aria-hidden="true">
              <BooksIcon size={18} weight="duotone" />
            </span>
            <h1 className="libx-title">Library</h1>
            <div className="libx-slot" ref={setSlot} />
            <span className="libx-grow-x" />
            <SmartSearch
              companyId={null}
              ai={aiAllowed}
              onOpenFile={(id, page) => setFrameFile({ id, page })}
              onTab={goTab}
              onAsk={(q) => ai.ask({ question: q, send: true, scope: { kind: 'library' } })}
              run={searchRun}
            />
            {aiAllowed && (
              <button type="button" className="btn libx-ask" aria-pressed={showAi} onClick={() => (showAi ? setAiOpen(false) : ai.ask({}))} title="Ask AI about your files">
                <SparkleIcon size={16} weight="fill" aria-hidden="true" /> <span className="libx-ask-word">Ask AI</span>
              </button>
            )}
          </header>

          <nav className="libx-tabs" role="tablist" aria-label="Library">
            {TABS.filter((t) => t.id !== 'handoffs' || handoffs || tab === 'handoffs').map((t) => (
              <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => pick(t.id)}>
                {t.label}
              </button>
            ))}
          </nav>

          <div className="libx-body">
            {tab === 'browse' ? (
              <div className="libx-files">
                <LibraryBrowse fileId={asked.fileId} folder={asked.folder} unit={asked.unit} onPlace={onPlace} />
              </div>
            ) : (
              <main className="libx-tabpane">
                <div className="page libx-tab-page">
                  {tab === 'search' && <LibraryFileSearch />}
                  {tab === 'documents' && <LibraryDocuments key={`${asked.docId ?? ''}|${asked.review ? 1 : 0}`} docId={asked.docId} reviewOnly={asked.review} />}
                  {tab === 'guidelines' && <LibraryGuidelines />}
                  {tab === 'templates' && <LibraryTemplates />}
                  {tab === 'packs' && <LibraryPacks key={asked.packId ?? ''} packId={asked.packId} />}
                  {tab === 'kit' && <LibraryCompanyKit key={asked.kitBranch ?? ''} branchId={asked.kitBranch} />}
                  {tab === 'sops' && <LibrarySops key={asked.sopId ?? ''} sopId={asked.sopId} />}
                  {tab === 'handoffs' && <LibraryHandoffs />}
                  {tab === 'analytics' && <LibraryAnalytics inLibrary />}
                </div>
              </main>
            )}
            {showAi && (
              <AskAiPanel
                request={aiReq}
                here={tab === 'browse' ? here : null}
                sheet={!dockAi}
                onClose={() => setAiOpen(false)}
                onOpenFile={(id, page) => setFrameFile({ id, page })}
                onDocuments={() => goTab('documents')}
              />
            )}
          </div>

          {frameFile && <FilePanel key={`${frameFile.id}:${frameFile.page ?? ''}`} id={frameFile.id} page={frameFile.page} onClose={() => setFrameFile(null)} />}
        </div>
      </FrameSlotContext.Provider>
    </LibAiContext.Provider>
  );
}
