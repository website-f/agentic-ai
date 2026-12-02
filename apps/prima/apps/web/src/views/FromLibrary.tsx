/**
 * P170 "From the Library" (Fitri, 2 Dec 2026: "In the Library, users have already uploaded many things, so why are
 * Prima's pages still empty (Forms too)? Shouldn't the agent that controls the Library detect it?"; she asked for both:
 * fill Prima's records from the Library files as drafts a person confirms, and show the files on Prima's pages).
 *
 * System first, AI last, nothing saved by itself (Prima's rules, CLAUDE.md "Document desk"):
 * - the office lists the Library files the person already sees that look like records (licences and permits, insurance
 *   papers, road tax, Puspakom and vehicle papers, staff papers, contracts, forms), best first, from what it read once at
 *   upload (title, kind, key facts, expiry): GET /api/library/topics/candidates. No AI model is called per page view;
 * - Prima's own rules read each paper here: archiveMatchAbout ties it to a person, company, vehicle, policy or licence
 *   among the records this person's own screens already show them, and archiveProposals says which record it fills;
 * - each proposal is that record's own form (RecordButton) filled in for the person to check; only the record's keepers
 *   see the button and can save, and the server checks again;
 * - a paper a record was saved from, or set aside with "Not a record", leaves the list for everyone (office table
 *   library_record_marks) and can be put back under "Already handled".
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowSquareOutIcon, BooksIcon, XCircleIcon } from '@phosphor-icons/react';
import { ARCHIVE_ABOUT_LABELS, archiveMatchAbout, archiveProposals, type ArchiveAbout, type DeskLookups, type RecordKind, type RecordValues } from '@prima/core';
import { api } from '../api';
import { useApp } from '../App';
import { useLang } from '../i18n';
import { Empty, PageHead, Stat, Stats } from '../kit';
import { FoldSection } from '../fold';
import { Chip, ErrorNotice, Loading, dateLabel, dateTimeLabel, useAction, useLoad, useToast } from '../ui';
import { RecordButton } from './RecordForm';
import { useHasLibrary, useOpenLibraryFile } from './office/library/FromLibraryPanel';
import { RECORD_TOPICS, TOPIC_LABEL, libraryTopics, type LibraryTopic, type RecordCandidate } from '../api/office-library-topics';
import { officeForms } from '../api/office-forms';
import '../styles/from-library.css';

const PAGE = 25;

export function FromLibraryView() {
  if (!useHasLibrary())
    return (
      <section>
        <PageHead title="From the Library" />
        <Empty title="No Library for you yet">The office has not given you the Library. Ask whoever manages members to add it.</Empty>
      </section>
    );
  return <FromLibrary />;
}

function FromLibrary() {
  const [topic, setTopic] = useState<LibraryTopic | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const list = useLoad(() => libraryTopics.candidates({ topic, limit }), [topic, limit]);
  // Files handled on this screen leave the list at once (the office already keeps them out of the next load).
  const [gone, setGone] = useState<Set<string>>(new Set());
  const items = (list.data?.items ?? []).filter((c) => !gone.has(c.id));
  const needPeople = items.some((c) => c.topics.includes('staff'));
  const lk = useDeskLookups(needPeople);
  const counts = list.data?.counts ?? {};
  const drop = (id: string) => setGone((g) => new Set(g).add(id));
  const [handledTick, setHandledTick] = useState(0);
  return (
    <section>
      <PageHead
        title="From the Library"
        sub="Files uploaded to the Library that look like Prima records: licences and permits, insurance papers, vehicle papers, staff papers, contracts and forms. Prima reads each one with its own rules and opens the record's form filled in for you to check. Nothing is saved until you press Save, and only the people who keep that record can save it."
      />
      <Stats>
        <Stat label="Files to look at" value={list.data ? list.data.total : '…'} tone={list.data?.total ? 'info' : undefined} icon={<BooksIcon />} />
        <Stat label="Vehicle papers" value={list.data ? (counts.vehicles ?? 0) : '…'} onClick={() => (setTopic('vehicles'), setLimit(PAGE))} />
        <Stat label="Licences and permits" value={list.data ? (counts.licences ?? 0) : '…'} onClick={() => (setTopic('licences'), setLimit(PAGE))} />
        <Stat label="Insurance" value={list.data ? (counts.insurance ?? 0) : '…'} onClick={() => (setTopic('insurance'), setLimit(PAGE))} />
      </Stats>
      <div className="fl-filters seg" role="group" aria-label="Which papers">
        <button type="button" aria-pressed={topic === null} onClick={() => (setTopic(null), setLimit(PAGE))}>
          All
        </button>
        {RECORD_TOPICS.map((t) => (
          <button key={t} type="button" aria-pressed={topic === t} onClick={() => (setTopic(t), setLimit(PAGE))}>
            {TOPIC_LABEL[t]}
          </button>
        ))}
      </div>
      {list.loading && !list.data ? (
        <Loading what="the Library's papers" />
      ) : list.error ? (
        <ErrorNotice error={list.error} />
      ) : items.length === 0 ? (
        <Empty title="Nothing to fill from the Library">
          No Library file you can see looks like a record that is not handled yet. Upload papers to the Library and they show here once the office has read them.
        </Empty>
      ) : (
        <ul className="fl-cards">
          {items.map((c) => (
            <CandidateCard
              key={c.id}
              c={c}
              lk={lk}
              onGone={() => {
                drop(c.id);
                setHandledTick((n) => n + 1);
              }}
            />
          ))}
        </ul>
      )}
      {list.data && list.data.total > limit ? (
        <button type="button" className="btn fl-more" onClick={() => setLimit((n) => Math.min(60, n + PAGE))} disabled={limit >= 60}>
          {limit >= 60 ? 'Handle these first to see more' : 'Show more'}
        </button>
      ) : null}
      <Handled tick={handledTick} onBack={() => (setGone(new Set()), list.reload())} />
    </section>
  );
}

// ---------- Prima's records the papers are matched against ----------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Every object under `root` (a screen's answer) that `pick` accepts, by its id: the screens differ in shape. */
function collect<T extends { id: string }>(root: unknown, pick: (o: Obj) => T | null, out = new Map<string, T>(), depth = 0): Map<string, T> {
  if (depth > 5 || !root) return out;
  if (Array.isArray(root)) {
    for (const x of root) collect(x, pick, out, depth + 1);
    return out;
  }
  if (!isObj(root)) return out;
  const hit = pick(root);
  if (hit && !out.has(hit.id)) out.set(hit.id, hit);
  for (const v of Object.values(root)) if (v && typeof v === 'object') collect(v, pick, out, depth + 1);
  return out;
}

const EMPTY: DeskLookups = { people: [], companies: [], sites: [], vehicles: [], policies: [], licences: [] };

/**
 * The records this person's own screens already show them (company names, Renewals' licences, Insurance's policies, the
 * vehicle board, and staff of up to 12 companies when a staff paper is listed), in the shape Prima's document desk reads.
 * A screen that refuses the person adds nothing, so a paper is only ever tied to a record they may see.
 */
function useDeskLookups(withPeople: boolean): DeskLookups | null {
  const [lk, setLk] = useState<DeskLookups | null>(null);
  const peopleAsked = useRef(false);
  useEffect(() => {
    let live = true;
    const safe = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
    void Promise.all([safe(api.companyNames()), safe(api.renewalBoard()), safe(api.insurance()), safe(api.fleetBoard())]).then(([names, renewals, insurance, fleet]) => {
      if (!live) return;
      const companies = new Map<string, DeskLookups['companies'][number]>();
      for (const c of names ?? []) companies.set(c.id, { id: c.id, name: c.name });
      collect(renewals, (o) => (str(o.companyId) && str(o.companyName) ? { id: str(o.companyId), name: str(o.companyName) } : null), companies);
      const licences = collect(renewals, (o) => (str(o.id) && str(o.companyId) && str(o.reference) && str(o.type) ? { id: str(o.id), companyId: str(o.companyId), reference: str(o.reference), title: str(o.title) || undefined } : null));
      const policies = collect(insurance, (o) => (str(o.id) && str(o.companyId) && str(o.policyNo) ? { id: str(o.id), companyId: str(o.companyId), policyNo: str(o.policyNo), insurer: str(o.insurer) || undefined } : null));
      const vehicles = collect(fleet, (o) => (str(o.id) && str(o.companyId) && str(o.plate) ? { id: str(o.id), companyId: str(o.companyId), plate: str(o.plate) } : null));
      setLk((prev) => ({ ...EMPTY, people: prev?.people ?? [], companies: [...companies.values()], licences: [...licences.values()], policies: [...policies.values()], vehicles: [...vehicles.values()] }));
    });
    return () => {
      live = false;
    };
  }, []);
  // Staff are read per company (People), so only when a staff paper is listed, once.
  const companyIds = (lk?.companies ?? []).map((c) => c.id).slice(0, 12).join(',');
  useEffect(() => {
    if (!withPeople || peopleAsked.current || !companyIds) return;
    peopleAsked.current = true;
    void Promise.all(companyIds.split(',').map((id) => api.people(id).catch(() => null))).then((lists) => {
      const people = new Map<string, DeskLookups['people'][number]>();
      for (const list of lists)
        collect(list, (o) => (str(o.id) && str(o.companyId) && str(o.name) && 'staffNo' in o ? { id: str(o.id), companyId: str(o.companyId), name: str(o.name), staffNo: str(o.staffNo) || undefined, idMasked: str(o.idMasked) || undefined } : null), people);
      setLk((prev) => ({ ...(prev ?? EMPTY), people: [...people.values()] }));
    });
  }, [withPeople, companyIds]);
  return lk;
}

// ---------- One paper ----------

/** A date the office read ("2027-01-31", "31/01/2027", "31-01-2027", "31.01.2027") as YYYY-MM-DD, or ''. */
function isoDate(v: unknown): string {
  const s = str(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}

/** The first key fact whose label matches, as the office read it (trimmed, short). */
function fact(fields: Record<string, unknown>, label: RegExp): string {
  for (const [k, v] of Object.entries(fields)) if (label.test(k) && (typeof v === 'string' || typeof v === 'number')) return String(v).trim().slice(0, 80);
  return '';
}

interface Proposal {
  kind: RecordKind;
  id: string | null;
  companyId: string | null;
  values: RecordValues;
  label: string;
  primary: boolean;
}

/**
 * Prima's own proposals first (archiveProposals: update a matched licence, policy or vehicle, or a new licence for a
 * matched company). When Prima has no record of that kind for the paper, a new one from the key facts the office already
 * read (plate, policy number, licence reference, expiry), only with the values the paper gave; the form asks for the rest.
 */
function proposalsFor(c: RecordCandidate, about: ArchiveAbout[], en: boolean): Proposal[] {
  const folder = c.topics.includes('licences') ? 'licences' : c.topics.includes('insurance') ? 'insurance' : 'other';
  const title = c.title || c.name;
  const out: Proposal[] = archiveProposals({ folder, title, words: c.text, about }).map((p) => ({ kind: p.kind, id: p.id, companyId: p.companyId, values: p.values, label: en ? p.what.en : p.what.bm, primary: true }));
  const has = (k: RecordKind) => out.some((p) => p.kind === k) || about.some((a) => (k === 'vehicle' && a.kind === 'vehicle') || (k === 'insurancePolicy' && a.kind === 'policy') || (k === 'licence' && a.kind === 'licence'));
  const firm = about.find((a) => a.kind === 'company')?.companyId ?? null;
  const f = c.fields ?? {};
  const exp = c.expires_on ?? '';
  const low = `${title}\n${c.text}`.toLowerCase();
  const put = (kind: RecordKind, values: RecordValues, label: string) => {
    const v = Object.fromEntries(Object.entries(values).filter(([, x]) => x !== '' && x !== null)) as RecordValues;
    if (Object.keys(v).length >= 2) out.push({ kind, id: null, companyId: firm, values: v, label, primary: false });
  };
  if (c.topics.includes('vehicles') && !has('vehicle')) {
    const roadTax = /road tax|cukai jalan|lkm|motor vehicle licence/.test(low);
    put('vehicle', { plate: fact(f, /plate|registration no|no\.? ?pendaftaran|vehicle no|no\.? kenderaan/i), model: fact(f, /make|model|jenama/i), roadTax: roadTax ? exp : '' }, 'New vehicle from this paper');
  }
  if (c.topics.includes('insurance') && !has('insurancePolicy')) {
    put(
      'insurancePolicy',
      { policyNo: fact(f, /polic|polisi|cover note/i), insurer: fact(f, /insurer|penanggung|takaful operator|insurance company|syarikat insurans/i), startsOn: isoDate(fact(f, /start|mula|effective|from|commence/i)), expiresOn: exp || isoDate(fact(f, /expir|tamat|until|hingga|to date/i)) },
      'New insurance policy from this paper',
    );
  }
  if (c.topics.includes('licences') && !has('licence')) {
    put('licence', { title: title.slice(0, 80), reference: fact(f, /licen[cs]e no|lesen|permit no|reference|rujukan|registration no|no\.? pendaftaran|certificate no|no\.? sijil/i), issuer: fact(f, /issued by|issuer|dikeluarkan|authority|pihak berkuasa/i), expiresOn: exp }, 'New licence from this paper');
  }
  return out;
}

function CandidateCard({ c, lk, onGone }: { c: RecordCandidate; lk: DeskLookups | null; onGone: () => void }) {
  const { go, me } = useApp();
  const open = useOpenLibraryFile();
  const act = useAction();
  const toast = useToast();
  const about = useMemo(() => (lk ? archiveMatchAbout(c.name, `${c.title}\n${c.text}`, lk) : []), [c, lk]);
  const { lang } = useLang();
  const en = lang === 'en';
  const proposals = useMemo(() => proposalsFor(c, about, en), [c, about, en]);
  const people = about.filter((a) => a.kind === 'person');
  const formsManage = !!me.office?.docs?.formsManage;
  const saved = (kind: string, id: string | null) => (r: unknown) => {
    const newId = id ?? (isObj(r) ? str(r.id) : '');
    void libraryTopics.mark(c.id, 'saved', { kind, id: newId }).then(onGone, () => onGone());
  };
  return (
    <li className="fl-card" data-file={c.id}>
      <div className="fl-card-head">
        <div className="fl-main">
          <button type="button" className="fl-title" onClick={() => open(c.id)} title={c.name} data-no-translate>
            {c.title || c.name}
          </button>
          <span className="fl-meta muted small">
            {dateLabel(c.created_at.slice(0, 10))}
            {c.folder ? (
              <>
                {' · '}
                <span data-no-translate>{c.folder}</span>
              </>
            ) : null}
            {c.branch_name ? (
              <>
                {' · '}
                <span data-no-translate>{c.branch_name}</span>
              </>
            ) : null}
            {c.kind ? (
              <>
                {' · '}
                <span data-no-translate>{c.kind}</span>
              </>
            ) : null}
          </span>
        </div>
        <div className="fl-tags">
          {c.topics.filter((t) => t !== 'assets').map((t) => (
            <Chip key={t} tone="neutral">
              {TOPIC_LABEL[t]}
            </Chip>
          ))}
          {c.expires_on ? <Chip tone="info">Expires {dateLabel(c.expires_on)}</Chip> : null}
        </div>
      </div>
      {c.summary ? (
        <p className="fl-card-summary" data-no-translate>
          {c.summary}
        </p>
      ) : null}
      {about.length ? (
        <div className="fl-tags small">
          <span className="muted">About:</span>
          {about.map((a) => (
            <Chip key={`${a.kind}:${a.id}`} tone={a.confirmed ? 'ok' : 'neutral'} title={a.why}>
              <span data-no-translate>{en ? ARCHIVE_ABOUT_LABELS[a.kind].en : ARCHIVE_ABOUT_LABELS[a.kind].bm}</span>: <span data-no-translate>{a.label}</span>
              {a.confirmed ? '' : ' ?'}
            </Chip>
          ))}
        </div>
      ) : !lk ? (
        <span className="muted small">Reading Prima's records…</span>
      ) : null}
      <ErrorNotice error={act.error} />
      <div className="fl-card-actions">
        {proposals.map((p, i) => (
          <RecordButton key={`${p.kind}:${p.id ?? 'new'}:${i}`} kind={p.kind} id={p.id} companyId={p.companyId} prefill={p.values} label={p.label} primary={p.primary} onSaved={saved(p.kind, p.id)} />
        ))}
        {people.map((a) => (
          <button key={a.id} type="button" className="btn btn-sm" onClick={() => go({ view: 'people', personId: a.id })}>
            Open <span data-no-translate>{a.label}</span>
          </button>
        ))}
        {c.topics.includes('contracts') ? (
          <button type="button" className="btn btn-sm" onClick={() => go({ view: 'contracts' })}>
            Open Contracts
          </button>
        ) : null}
        {c.topics.includes('forms') && formsManage ? (
          <button
            type="button"
            className="btn btn-sm"
            disabled={act.busy}
            onClick={() =>
              void act
                .run(() => officeForms.add({ name: (c.title || c.name).slice(0, 160), kind: 'other', branch_id: c.branch_id, file_id: c.id, schedule: { every: 'none' } }))
                .then((f) => {
                  if (!f) return;
                  toast('Added to Forms. Set its deadline on the Forms page.');
                  saved('form', f.id)(f);
                })
            }
          >
            Use as a form
          </button>
        ) : null}
        <button type="button" className="btn btn-sm" onClick={() => open(c.id)}>
          <ArrowSquareOutIcon size={14} aria-hidden="true" /> Open in Library
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={act.busy}
          title="Leaves this list for everyone; it stays in the Library. Put it back under Already handled."
          onClick={() => void act.run(() => libraryTopics.mark(c.id, 'dismissed'), 'Set aside: not a record.').then((r) => r && onGone())}
        >
          <XCircleIcon size={14} aria-hidden="true" /> Not a record
        </button>
      </div>
      {lk && !proposals.length ? <p className="muted small">Prima found no record to fill from this paper. Read it in the Library, or key the record in on its own screen.</p> : null}
    </li>
  );
}

// ---------- Already handled ----------

function Handled({ tick, onBack }: { tick: number; onBack: () => void }) {
  const marks = useLoad(() => libraryTopics.marks(), [tick]);
  const act = useAction();
  const open = useOpenLibraryFile();
  const rows = marks.data ?? [];
  if (!rows.length) return null;
  return (
    <FoldSection id="fromlib.handled" title="Already handled" badge={<Chip tone="neutral">{rows.length}</Chip>} summary="Papers a record was saved from, or set aside as not a record." defaultOpen={false}>
      <ErrorNotice error={act.error} />
      <ul className="fl-list">
        {rows.map((m) => (
          <li key={m.file_id} className="fl-row">
            <div className="fl-main">
              <button type="button" className="fl-title" onClick={() => open(m.file_id)} title={m.name} data-no-translate>
                {m.title || m.name}
              </button>
              <span className="fl-meta muted small">
                {m.state === 'saved' ? 'Record saved' : 'Not a record'}
                {m.by_name ? (
                  <>
                    {' · '}
                    <span data-no-translate>{m.by_name}</span>
                  </>
                ) : null}
                {' · '}
                {dateTimeLabel(m.at)}
              </span>
            </div>
            <div className="fl-actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={act.busy}
                onClick={() => void act.run(() => libraryTopics.unmark(m.file_id), 'Put back in the list.').then(() => (marks.reload(), onBack()))}
              >
                Put back
              </button>
            </div>
          </li>
        ))}
      </ul>
    </FoldSection>
  );
}
