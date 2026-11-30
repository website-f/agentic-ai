import { useMemo } from 'react';
import { useApp } from '../App';
import { PageHead } from '../kit';
import { LibraryBrowse } from './office/library/Browse';
import { LibraryFileSearch } from './office/library/FileSearch';
import { LibraryDocuments } from './office/library/Documents';
import { LibraryGuidelines } from './office/library/Guidelines';
import { LibraryTemplates } from './office/library/Templates';
import { LibraryPacks } from './office/library/Packs';
import { LibraryCompanyKit } from './office/library/CompanyKit';
import { LibrarySops } from './office/library/Sops';
import '../styles/office-library-shell.css';

/**
 * P153 (Fitri, 30 Nov 2026: "move library from agentic to prima ... i dont want it to be like web display, i want it to
 * be like inside prima directly ... the file storage still act the same"): the Agentic Office's whole Library as one
 * Prima screen, drawn in Prima's own kit. Every tab calls the office's API on this same site with the office sign-in,
 * so the files stay in the office's file store and the office checks every permission again.
 *
 * Addresses: #library (Browse), #library/<tab>, and links into one thing: #library/f:<file id>,
 * #library/folder:<path>, #library/unit:<hr|audit|finance>, #library/d:<document id>, #library/review,
 * #library/p:<pack id>.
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
}

/** What #library/<part> asks for. */
export function parseLibraryTab(raw: string | undefined): Parsed {
  const t = raw ?? '';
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
  return { tab: (TABS.some((x) => x.id === t) ? t : 'browse') as TabId };
}

export function OfficeLibraryView() {
  const { route, go } = useApp();
  const asked = useMemo(() => parseLibraryTab(route?.view === 'library' ? route.tab : undefined), [route]);
  const tab = asked.tab;
  const pick = (id: TabId) => go({ view: 'library', tab: id === 'browse' ? undefined : id });
  return (
    <div className={`page libx-page${tab === 'browse' ? ' libx-page-browse' : ''}`}>
      <PageHead title="Library" sub="Every company file and document in one place. Files stay in the group's own file storage.">
        <div className="tabbar lib-tabs" role="tablist" aria-label="Library">
          {TABS.map((t) => (
            <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => pick(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
      </PageHead>
      {tab === 'browse' && <LibraryBrowse key={`${asked.fileId ?? ''}|${asked.folder ?? ''}|${asked.unit ?? ''}`} fileId={asked.fileId} folder={asked.folder} unit={asked.unit} />}
      {tab === 'search' && <LibraryFileSearch />}
      {tab === 'documents' && <LibraryDocuments key={`${asked.docId ?? ''}|${asked.review ? 1 : 0}`} docId={asked.docId} reviewOnly={asked.review} />}
      {tab === 'guidelines' && <LibraryGuidelines />}
      {tab === 'templates' && <LibraryTemplates />}
      {tab === 'packs' && <LibraryPacks key={asked.packId ?? ''} packId={asked.packId} />}
      {tab === 'kit' && <LibraryCompanyKit />}
      {tab === 'sops' && <LibrarySops />}
    </div>
  );
}
