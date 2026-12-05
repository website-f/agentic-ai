import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowLeftIcon,
  ArrowLineUpIcon,
  ArrowsClockwiseIcon,
  ArrowsInIcon,
  ArrowsOutIcon,
  CaretDownIcon,
  CaretRightIcon,
  CornersOutIcon,
  CrosshairIcon,
  MagnifyingGlassIcon,
  MinusIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrayIcon,
  TreeStructureIcon,
  UserPlusIcon,
  UsersIcon,
  XIcon,
} from '@phosphor-icons/react';
import type { api } from '../api';
import { Avatar } from '../kit';
import { Chip, dateLabel } from '../ui';
import '../styles/org-canvas.css';
import { CompaniesTree } from './OrgCompanies';
import { MyPlaceView } from './OrgMyPlace';
import { CompanyStructure, StructurePanels, StructureTree, useStructure, type PrimaBridge } from './OrgStructure';
import { useOrgCamera } from './org-camera';
import { canvas, clearChartReturn, saveChart, takeChartReturn } from './org-memory';

/**
 * P129 (Fitri, 24 Nov 2026: "the org chart in Prima, make it visually nice with a canvas, draggable, zoom in and out like
 * the Agentic side ... fully advanced, a full page with a back button, hierarchy layout"). The whole chart as boxes
 * joined by lines on a canvas that fills the screen: drag the background (or two fingers) to move, the wheel, a pinch or
 * the buttons to zoom, Fit to see it all. Each box opens and closes the people under it; a head with six or more people
 * who have nobody under them shows them as one team list (as on a paper chart). Find a person and the chart opens the
 * path to them and moves to them. From a box: Change line (who they report to) and Put someone under (a person whose
 * line this person may change). The server checks every rule again; this is only a way to see and reach it.
 */
type Chart = Awaited<ReturnType<typeof api.orgChart>>;
type Person = Chart['people'][number];
type Unit = Chart['units'][number];
// P150: 'me' is My place (who I report to, beside me, under me), for everyone who opens the chart.
type Mode = 'lines' | 'units' | 'companies' | 'me';

/** The people of a Prima unit: its central department's staff, or a central company's (core unitsOfMember). */
function membersOf(u: Unit, people: Person[]): Person[] {
  // P141: a department added in the chart lists its own people.
  if (u.memberIds) {
    const ids = new Set(u.memberIds);
    return people.filter((p) => ids.has(p.id)).sort((a, b) => a.name.localeCompare(b.name));
  }
  const co = u.key.startsWith('c_') ? u.key.slice(2) : null;
  return people.filter((p) => (u.key.startsWith('d_') && `d_${p.department}` === u.key) || (co !== null && p.companyIds.includes(co))).sort((a, b) => a.name.localeCompare(b.name));
}

const TEAM_BOX = 6;

const HOW: Record<Person['how'], { tone: 'ok' | 'info' | 'warn' | 'neutral'; text: string }> = {
  set: { tone: 'info', text: 'Set by a head' },
  standard: { tone: 'neutral', text: 'From the job' },
  assumed: { tone: 'warn', text: 'Assumed: no line yet' },
  top: { tone: 'ok', text: 'Top of the group' },
};

/** A steady colour per department, for the band on top of each box. */
function hueOf(dept: string | null): number | null {
  if (!dept) return null;
  let h = 0;
  for (const ch of dept) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

const DEPT: Record<string, string> = {
  hr: 'HR',
  finance: 'Finance',
  operations: 'Operations',
  it: 'IT',
  procurement: 'Procurement',
  legal: 'Legal',
  audit: 'Audit',
  transport: 'Transport',
  chief_of_staff: 'Chief of Staff office',
  director_office: 'Director Office',
  asset: 'Asset Management',
  pdpa: 'PDPA',
  fwm: 'Foreign workers',
  cms: 'CMS',
  marketing: 'Marketing',
  arms_control: 'Arms control',
};
const deptLabel = (d: string | null) => (d ? (DEPT[d] ?? d.replace(/_/g, ' ')) : '');

export function OrgCanvas({
  c,
  byId,
  kids,
  unitName,
  onMove,
  onAddUnder,
  onPlace,
  onUnit,
  onUnitEdit,
  onPerson,
  onQuick,
  onBack,
  children,
}: {
  c: Chart;
  byId: Map<string, Person>;
  kids: Map<string, Person[]>;
  unitName: Map<string, string>;
  onMove: (p: Person) => void;
  onAddUnder: (p: Person) => void;
  /** P137: a box dropped on another: put `who` under `boss` (a drawer asks the reason). */
  onPlace?: (who: Person, boss: Person) => void;
  /** P138: a department's + or a person dropped on it: head, deputy or member (a drawer asks). */
  onUnit?: (unit: Unit, who: Person | null) => void;
  /** P141: add a department (null) or rename / take away one; open a person to change their role, place and access. */
  onUnitEdit?: (unit: Unit | null) => void;
  onPerson?: (p: Person) => void;
  /** P146: a member's settings in a drawer over the chart (Quick edit), the chart staying as it is. */
  onQuick?: (userId: string, name: string) => void;
  onBack: () => void;
  /** Drawers opened from the chart, drawn inside it so they sit above the canvas. */
  children?: ReactNode;
}) {
  // P146: back from a member's page opened here, the chart is where it was (view, zoom and pan, open boxes, Unsorted).
  const [memory] = useState(takeChartReturn);
  // P170: "more like an advanced editor ... smooth and fast": the move and zoom live in the camera (org-camera.ts), written
  // straight to the canvas, so moving never draws the tree again.
  const snapshot = useRef<() => void>(() => undefined);
  const camera = useOrgCamera(memory?.t ?? null, () => snapshot.current());
  const [focus, setFocus] = useState<string | null>(null);
  const [q, setQ] = useState('');
  // P129: Prima's own structure (its departments and central companies, each with its head and deputy) or the lines.
  const [mode, setModeState] = useState<Mode>(() => {
    if (memory) return memory.mode;
    try {
      // P176 (Fitri, 5 Dec 2026: "org chart is based on the staff posts"): the chart opens on the posts (a new key, so
      // everyone starts there once; their own choice is remembered after that).
      const saved = localStorage.getItem('prima.org.mode2');
      return saved === 'lines' || saved === 'units' || saved === 'companies' || saved === 'me' ? saved : 'units';
    } catch {
      return 'units';
    }
  });
  const setMode = (m: Mode) => {
    setModeState(m);
    try {
      localStorage.setItem('prima.org.mode2', m);
    } catch {
      /* this browser only */
    }
    // P170: the new view's top fitted before it is painted (and again while it settles), not on the old one.
    camera.requestFit('roots', false);
  };
  const canAddUnder = useMemo(() => new Set(c.managerChoices.map((m) => m.id)), [c]);
  const movable = useMemo(() => c.people.some((p) => p.canMove), [c]);

  // Depth of each person and the path above them.
  const parentOf = useCallback((id: string) => {
    const p = byId.get(id);
    return p?.managerId && byId.has(p.managerId) ? p.managerId : null;
  }, [byId]);
  const pathTo = useCallback((id: string) => {
    const out: string[] = [];
    for (let at = parentOf(id), n = 0; at && n < 40; at = parentOf(at), n++) out.push(at);
    return out;
  }, [parentOf]);

  // Closed boxes: from the third level down, except the path to the signed-in person.
  const [closed, setClosed] = useState<Set<string>>(() => {
    if (memory) return new Set(memory.closed);
    const open = new Set([c.meId, ...pathTo(c.meId)]);
    const s = new Set<string>();
    const walk = (id: string, depth: number) => {
      const under = kids.get(id) ?? [];
      if (under.length && depth >= 1 && !open.has(id)) s.add(id);
      for (const k of under) walk(k.id, depth + 1);
    };
    for (const r of kids.get('') ?? []) walk(r.id, 0);
    return s;
  });
  const toggle = (id: string) => setClosed((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  // P170 (Fitri: "When I Open all or Close all ... make it automatically go to the root items"): once the new layout is
  // drawn the chart glides to its top, fitted to the width when it can be.
  const openAll = () => {
    camera.requestFit('roots', true);
    setClosed(new Set());
    setOpenUnits(new Set(c.units.map((u) => u.key)));
    st.openAll();
  };
  const closeAll = () => {
    camera.requestFit('roots', true);
    setClosed(new Set(c.people.filter((p) => (kids.get(p.id) ?? []).length).map((p) => p.id)));
    setOpenUnits(new Set());
    st.closeAll();
  };
  // P145: the group's structure (units, roles, who holds them) for the Departments view, from the office.
  const st = useStructure(memory);

  // ---------- moving and zooming ----------
  // P170: a fresh chart opens at its top, fitted before it is painted; every render after a change keeps the box last
  // touched on its spot (or runs the fit asked for) before the change is painted.
  useLayoutEffect(() => {
    if (!memory) camera.requestFit('roots', false);
  }, [camera, memory]);
  const ready = !!st.model;
  useLayoutEffect(() => {
    // The structure arrived after the view was fitted on "Loading the structure…": fit what is there now.
    if (ready && (mode === 'units' || mode === 'companies')) camera.refitIfUntouched();
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => camera.afterCommit());

  // Keys: + and - zoom, 0 or F fits, Home centers on the top, arrows move (Shift: further), Space + drag moves over the
  // boxes, Escape goes back (when nothing else is open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName ?? '';
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target as HTMLElement | null)?.isContentEditable || document.querySelector('.drawer, .oc-side')) return;
      // Ctrl/Cmd with + - 0 is the browser's own zoom.
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const step = e.shiftKey ? 240 : 80;
      if (e.key === '+' || e.key === '=') camera.zoom(1.2);
      else if (e.key === '-' || e.key === '_') camera.zoom(1 / 1.2);
      else if (e.key === '0' || e.key === 'f' || e.key === 'F') camera.fitAll();
      else if (e.key === 'Home') camera.centerTop();
      else if (e.key === 'ArrowLeft') camera.pan(step, 0);
      else if (e.key === 'ArrowRight') camera.pan(-step, 0);
      else if (e.key === 'ArrowUp') camera.pan(0, step);
      else if (e.key === 'ArrowDown') camera.pan(0, -step);
      else if (e.key === 'Escape') onBack();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [camera, onBack]);

  // ---------- finding a person ----------
  const hits = useMemo(() => {
    const w = q.trim().toLowerCase();
    if (!w) return [];
    return c.people.filter((p) => `${p.name} ${p.title} ${deptLabel(p.department)}`.toLowerCase().includes(w)).slice(0, 8);
  }, [q, c]);
  const goTo = (id: string) => {
    if (mode !== 'lines') setModeState('lines');
    const up = pathTo(id);
    setClosed((s) => new Set([...s].filter((x) => !up.includes(x))));
    setFocus(id);
    setQ('');
    // After the boxes above have opened (P170: measured once they are drawn, then a glide to the person).
    camera.after(() => {
      const node = camera.inner.current?.querySelector<HTMLElement>(`[data-pid="${CSS.escape(id)}"]`);
      if (node) camera.centerOn(node);
    });
  };

  const roots = kids.get('') ?? [];
  const [openUnits, setOpenUnits] = useState<Set<string>>(() => new Set(memory?.openUnits ?? []));
  const toggleUnit = (key: string) =>
    setOpenUnits((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  // P137 (Fitri, 26 Nov 2026: "drag and drop in the chart ... click a plus button, search the member, add"): who is being
  // dragged, and where it may land (not on themselves, nor on anyone under them).
  const [dragId, setDragId] = useState<string | null>(null);
  const under = useCallback(
    (top: string, id: string): boolean => (kids.get(top) ?? []).some((k) => k.id === id || under(k.id, id)),
    [kids],
  );
  // "Move": pick someone, then press Put here on the person they go under (works on a phone too).
  const [picked, setPicked] = useState<Person | null>(null);
  const moving = dragId ?? picked?.id ?? null;
  const canDrop = useCallback(
    (boss: Person) => !!moving && moving !== boss.id && !under(moving, boss.id) && byId.get(moving)?.managerId !== boss.id,
    [moving, under, byId],
  );
  const place = (boss: Person) => {
    const who = moving ? byId.get(moving) : undefined;
    setDragId(null);
    setPicked(null);
    if (who && onPlace && canDrop(boss)) onPlace(who, boss);
  };
  useEffect(() => {
    if (!picked) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setPicked(null);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [picked]);
  // P146: where the chart is, kept for this tab while it is shown (a member's page opened from it comes back here).
  snapshot.current = () =>
    saveChart({
      mode,
      t: { ...camera.cam.current },
      closed: [...closed],
      openUnits: [...openUnits],
      open: st.open ? [...st.open] : null,
      unsorted: st.unsorted,
      unsortedCompany: st.unsortedCompany,
    });
  useEffect(() => {
    canvas.shown = true;
    clearChartReturn();
    return () => {
      canvas.shown = false;
      // Leaving (a member's page opened from here): exactly as it is now.
      snapshot.current();
    };
  }, []);
  useEffect(() => {
    const id = setTimeout(() => snapshot.current(), 250);
    return () => clearTimeout(id);
  }, [mode, closed, openUnits, st.open, st.unsorted, st.unsortedCompany]);
  const ctx: Ctx = { c, kids, byId, unitName, closed, toggle, focus, canAddUnder, onMove, onAddUnder, openUnits, toggleUnit, dragId, setDragId, canDrop, place, dnd: !!onPlace, picked, pick: setPicked, onUnit: c.canNameHeads ? onUnit : undefined, onUnitEdit: c.canEditUnits ? onUnitEdit : undefined, onPerson };
  const bridge: PrimaBridge = {
    units: c.units,
    byId,
    dragId,
    setDragId,
    onUnit: ctx.onUnit,
    onUnitEdit: ctx.onUnitEdit,
    renderUnit: (u) => <UnitNode u={u} ctx={ctx} />,
    renderTeam: (people) => <TeamBox people={people} ctx={ctx} />,
    membersOf: (u) => membersOf(u, c.people),
    onQuick,
  };
  const unsortedCount = st.model?.unsorted.length ?? 0;
  return (
    <div className="oc-full" role="dialog" aria-label="Org chart">
      <header className="oc-bar">
        <button type="button" className="btn oc-back" onClick={onBack}>
          <ArrowLeftIcon size={16} aria-hidden="true" />
          Back
        </button>
        <div className="oc-title">
          <strong>Org chart</strong>
          <span className="muted small">
            <span className="num">{c.people.length}</span> <span>people</span> · <span>{c.whole ? 'The whole group' : 'Your line'}</span>
          </span>
        </div>
        <div className="oc-find">
          <MagnifyingGlassIcon size={16} aria-hidden="true" className="oc-find-icon" />
          <input
            className="input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && hits[0]) goTo(hits[0].id);
              if (e.key === 'Escape') setQ('');
            }}
            placeholder="Find a person, title or department"
            aria-label="Find a person"
          />
          {q && (
            <button type="button" className="oc-find-clear" aria-label="Clear" onClick={() => setQ('')}>
              <XIcon size={14} aria-hidden="true" />
            </button>
          )}
          {q.trim() && (
            <ul className="oc-hits" role="listbox" aria-label="People found">
              {hits.length ? (
                hits.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => goTo(p.id)}>
                      <Avatar name={p.name} size={28} />
                      <span>
                        <strong>{p.name}</strong>
                        <span className="muted small">{[p.title, deptLabel(p.department)].filter(Boolean).join(' · ')}</span>
                      </span>
                    </button>
                  </li>
                ))
              ) : (
                <li className="muted small oc-hits-none">Nobody matches.</li>
              )}
            </ul>
          )}
        </div>
        <div className="seg oc-mode" role="group" aria-label="Show">
          <button type="button" aria-pressed={mode === 'units'} onClick={() => setMode('units')} title="Drawn from Staff posts: each department with its posts and the people in them">
            By post
          </button>
          <button type="button" aria-pressed={mode === 'lines'} onClick={() => setMode('lines')}>
            Reporting lines
          </button>
          <button type="button" aria-pressed={mode === 'companies'} onClick={() => setMode('companies')}>
            Companies
          </button>
          <button type="button" aria-pressed={mode === 'me'} onClick={() => setMode('me')} title="Who you report to, who works beside you and who reports to you">
            My place
          </button>
        </div>
        <div className="oc-tools" role="group" aria-label="Chart tools">
          {/* P176: posts are added and changed in Staff posts; the chart follows. */}
          <a className="btn btn-sm" href="#posts" title="Add or change posts and who holds them">
            <TreeStructureIcon size={16} aria-hidden="true" />
            <span className="hide-sm">Edit posts</span>
          </a>
          <button type="button" className="btn btn-sm" onClick={() => (byId.has(c.meId) ? goTo(c.meId) : setMode('me'))} title="Find me">
            <CrosshairIcon size={16} aria-hidden="true" />
            <span className="hide-sm">Me</span>
          </button>
          <button type="button" className="btn btn-sm" onClick={openAll} title="Open every box">
            <ArrowsOutIcon size={16} aria-hidden="true" />
            <span className="hide-sm">Open all</span>
          </button>
          <button type="button" className="btn btn-sm" onClick={closeAll} title="Close every box">
            <ArrowsInIcon size={16} aria-hidden="true" />
            <span className="hide-sm">Close all</span>
          </button>
          {(mode === 'units' || mode === 'companies') && st.model && (
            // P146: every unit by its roles or by its people (each unit can still switch on its own).
            <span className="seg oc-layout-all" role="group" aria-label="Units shown">
              <button type="button" aria-pressed={st.layout.all === 'role' && !Object.values(st.layout.units).includes('people')} onClick={() => st.setLayout(null, 'role')} title="Every unit by its roles">
                <TreeStructureIcon size={15} aria-hidden="true" />
                <span className="hide-sm">By role</span>
              </button>
              <button type="button" aria-pressed={st.layout.all === 'people' && !Object.values(st.layout.units).includes('role')} onClick={() => st.setLayout(null, 'people')} title="Every unit by its people: who reports to whom, pairs side by side">
                <UsersIcon size={15} aria-hidden="true" />
                <span className="hide-sm">By people</span>
              </button>
            </span>
          )}
          {(mode === 'units' || mode === 'companies') && st.model?.s.can_edit && (
            <button
              type="button"
              className="btn btn-sm oc-unsorted-btn"
              aria-pressed={st.unsorted}
              data-some={unsortedCount > 0 || undefined}
              onClick={() => (st.unsorted ? st.setUnsorted(false) : st.openUnsorted(''))}
              title="People with no role yet: sort them"
            >
              <TrayIcon size={16} aria-hidden="true" />
              <span>Unsorted</span> <span className="num">({unsortedCount})</span>
            </button>
          )}
        </div>
      </header>
      {picked && (
        <div className="oc-pickbar" role="status">
          <ArrowsClockwiseIcon size={16} aria-hidden="true" />
          <span>
            <span>Moving</span> <strong>{picked.name}</strong>: <span>press Put here on the person they go under.</span>
          </span>
          <button type="button" className="btn btn-sm" onClick={() => setPicked(null)}>
            Cancel
          </button>
        </div>
      )}
      <div
        className="oc-view"
        ref={camera.view}
        {...camera.bind}
        tabIndex={0}
        aria-label="Chart canvas: drag to move, wheel or pinch to zoom"
        onDragOver={(e) => {
          if (dragId) e.preventDefault();
        }}
        onDrop={(e) => {
          // Dropped on the empty canvas (dragged out): their line opens, to pick another head or go back to the job's.
          if (!dragId || (e.target as HTMLElement).closest('.oc-box')) return;
          e.preventDefault();
          const who = byId.get(dragId);
          setDragId(null);
          if (who) onMove(who);
        }}
      >
        {/* P170: the transform is written by the camera (never by a render). */}
        <div className="oc-inner" ref={camera.inner}>
          {mode === 'me' ? (
            <MyPlaceView chart={c} onShown={() => camera.requestFit('roots', false)} />
          ) : mode === 'companies' ? (
            // P146: the companies as the same structure editor as Departments (the office's list if it cannot be read).
            st.model ? (
              <CompanyStructure st={st} prima={bridge} />
            ) : st.load.error ? (
              <CompaniesTree />
            ) : (
              <p className="muted">Loading the structure…</p>
            )
          ) : mode === 'units' ? (
            st.model ? (
              <StructureTree st={st} prima={bridge} />
            ) : st.load.error ? (
              // The office's structure could not be read: Prima's own departments, as before.
              <UnitsTree ctx={ctx} />
            ) : (
              <p className="muted">Loading the structure…</p>
            )
          ) : roots.length ? (
            <div className="oc-roots">
              {roots.map((p) => (
                <TreeNode key={p.id} p={p} ctx={ctx} />
              ))}
            </div>
          ) : (
            <p className="muted">Nobody on the chart yet.</p>
          )}
        </div>
        <div className="oc-zoom" role="group" aria-label="Zoom">
          {/* P170: the size and the disabled ends are written by the camera as it zooms (no render per step). */}
          <button type="button" ref={camera.zoomOutBtn} onClick={() => camera.zoom(1 / 1.2)} aria-label="Zoom out" title="Zoom out (-)">
            <MinusIcon size={16} aria-hidden="true" />
          </button>
          <button type="button" className="oc-zoom-pct num" onClick={() => camera.zoomTo(1)} title="Back to 100%">
            <span ref={camera.pct} />
          </button>
          <button type="button" ref={camera.zoomInBtn} onClick={() => camera.zoom(1.2)} aria-label="Zoom in" title="Zoom in (+)">
            <PlusIcon size={16} aria-hidden="true" />
          </button>
          <button type="button" onClick={camera.fitAll} aria-label="Fit the chart to the screen" title="Fit (F)">
            <CornersOutIcon size={16} aria-hidden="true" />
          </button>
          <button type="button" onClick={camera.centerTop} aria-label="Center on the top of the chart" title="Center on the top (Home)">
            <ArrowLineUpIcon size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="oc-legend" aria-label="Key">
          <span className="oc-dot" data-how="set" /> <span>Set by a head</span>
          <span className="oc-dot" data-how="standard" /> <span>From the job</span>
          <span className="oc-dot" data-how="assumed" /> <span>Assumed</span>
          {movable && (
            <span className="muted hide-sm">
              · <span>Drag to move</span> · <span>Wheel to zoom</span> · <span>Space + drag over boxes</span> · <span>F to fit</span>
            </span>
          )}
        </div>
      </div>
      {(mode === 'units' || mode === 'companies') && <StructurePanels st={st} prima={bridge} />}
      {children}
    </div>
  );
}

type Ctx = {
  c: Chart;
  kids: Map<string, Person[]>;
  byId: Map<string, Person>;
  unitName: Map<string, string>;
  closed: Set<string>;
  toggle: (id: string) => void;
  focus: string | null;
  canAddUnder: Set<string>;
  onMove: (p: Person) => void;
  onAddUnder: (p: Person) => void;
  openUnits: Set<string>;
  toggleUnit: (key: string) => void;
  dragId: string | null;
  setDragId: (id: string | null) => void;
  canDrop: (boss: Person) => boolean;
  place: (boss: Person) => void;
  dnd: boolean;
  picked: Person | null;
  pick: (p: Person | null) => void;
  onUnit?: (unit: Unit, who: Person | null) => void;
  onUnitEdit?: (unit: Unit | null) => void;
  onPerson?: (p: Person) => void;
};

function TreeNode({ p, ctx }: { p: Person; ctx: Ctx }) {
  const under = ctx.kids.get(p.id) ?? [];
  const open = !ctx.closed.has(p.id);
  const team = under.length >= TEAM_BOX && under.every((k) => !(ctx.kids.get(k.id) ?? []).length);
  return (
    <div className="oc-node">
      <Box p={p} ctx={ctx} count={under.length} open={open} />
      {under.length > 0 && open && (
        <>
          <span className="oc-stem" aria-hidden="true" />
          {team ? (
            <TeamBox people={under} ctx={ctx} />
          ) : (
            <ul className="oc-kids">
              {under.map((k) => (
                <li key={k.id}>
                  <TreeNode p={k} ctx={ctx} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function Box({ p, ctx, count, open }: { p: Person; ctx: Ctx; count: number; open: boolean }) {
  const [menu, setMenu] = useState(false);
  const me = p.id === ctx.c.meId;
  const hue = hueOf(p.department);
  const how = HOW[p.how];
  const total = useMemo(() => {
    let n = 0;
    const walk = (id: string) => (ctx.kids.get(id) ?? []).forEach((k) => (n++, walk(k.id)));
    walk(p.id);
    return n;
  }, [ctx.kids, p.id]);
  const canAdd = ctx.canAddUnder.has(p.id);
  const [over, setOver] = useState(false);
  const drags = ctx.dnd && p.canMove;
  return (
    <div
      className="oc-box"
      draggable={drags || undefined}
      data-drop={(over && ctx.canDrop(p)) || undefined}
      data-dragging={ctx.dragId === p.id || ctx.picked?.id === p.id || undefined}
      onDragStart={
        drags
          ? (e) => {
              e.dataTransfer.setData('text/plain', p.id);
              e.dataTransfer.effectAllowed = 'move';
              ctx.setDragId(p.id);
            }
          : undefined
      }
      onDragEnd={drags ? () => ctx.setDragId(null) : undefined}
      onDragOver={(e) => {
        if (!ctx.canDrop(p)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!over) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        ctx.place(p);
      }}
      title={drags ? 'Drag onto another box to put them under that person' : undefined}
      data-pid={p.id}
      data-me={me || undefined}
      data-focus={ctx.focus === p.id || undefined}
      data-how={p.how}
      style={hue == null ? undefined : ({ '--oc-h': hue } as CSSProperties)}
    >
      <span className="oc-band" aria-hidden="true" />
      <div className="oc-box-main">
        <Avatar name={p.name} size={40} />
        <div className="oc-box-text">
          <strong className="oc-name" title={p.name}>
            {p.name}
            {me && <Chip tone="info">You</Chip>}
          </strong>
          <span className="oc-role" title={p.title}>
            {p.title}
          </span>
          <span className="oc-meta">
            {deptLabel(p.department) && <span className="oc-dept">{deptLabel(p.department)}</span>}
            <span className="oc-how" data-how={p.how} title={p.setBy ? `${p.setBy.by}, ${dateLabel(p.setBy.at)}: ${p.setBy.reason}` : how.text}>
              {p.setBy?.until ? `Until ${dateLabel(p.setBy.until)}` : how.text}
            </span>
          </span>
          {p.heads.length > 0 && (
            <span className="oc-heads" title={p.heads.map((k) => ctx.unitName.get(k) ?? k).join(', ')}>
              {`Head: ${p.heads.map((k) => ctx.unitName.get(k) ?? k).join(', ')}`}
            </span>
          )}
        </div>
        {(p.canMove || canAdd) && (
          <div className="oc-menu-wrap">
            <button type="button" className="oc-more" aria-label={`Actions for ${p.name}`} aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
              ⋯
            </button>
            {menu && (
              <div className="oc-menu" role="menu" onMouseLeave={() => setMenu(false)}>
                {p.canMove && ctx.dnd && (
                  <button type="button" role="menuitem" onClick={() => (setMenu(false), ctx.pick(p))}>
                    <ArrowsClockwiseIcon size={15} aria-hidden="true" />
                    Move (then press Put here)
                  </button>
                )}
                {p.canMove && (
                  <button type="button" role="menuitem" onClick={() => (setMenu(false), ctx.onMove(p))}>
                    <ArrowsClockwiseIcon size={15} aria-hidden="true" />
                    Change line
                  </button>
                )}
                {canAdd && (
                  <button type="button" role="menuitem" onClick={() => (setMenu(false), ctx.onAddUnder(p))}>
                    <UserPlusIcon size={15} aria-hidden="true" />
                    Put someone under
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {ctx.picked && ctx.canDrop(p) && (
        <button type="button" className="oc-puthere" onClick={() => ctx.place(p)}>
          Put here
        </button>
      )}
      {canAdd && !ctx.picked && (
        <button type="button" className="oc-add" title={`Put someone under ${p.name}`} aria-label={`Put someone under ${p.name}`} onClick={() => ctx.onAddUnder(p)}>
          <PlusIcon size={13} weight="bold" aria-hidden="true" />
        </button>
      )}
      {count > 0 && (
        <button type="button" className="oc-toggle" aria-expanded={open} onClick={() => ctx.toggle(p.id)} title={open ? 'Close' : `Open: ${total} under`}>
          {open ? <CaretDownIcon size={11} weight="bold" aria-hidden="true" /> : <CaretRightIcon size={11} weight="bold" aria-hidden="true" />}
          <span className="num">{open ? count : total}</span>
        </button>
      )}
    </div>
  );
}

/**
 * P129 (Fitri, 24 Nov 2026: "follow the Prima side"): Prima's own structure. The top of the group, then each central
 * department and central company Prima knows, with its head (by job, or named in Prima), its deputy and its staff.
 */
function UnitsTree({ ctx }: { ctx: Ctx }) {
  const tops = ctx.c.people.filter((p) => p.how === 'top');
  const units = ctx.c.units;
  return (
    <div className="oc-node">
      <div className="oc-box oc-group" style={{ '--oc-h': 160 } as CSSProperties}>
        <span className="oc-band" aria-hidden="true" />
        <div className="oc-box-main">
          <div className="oc-box-text">
            <strong className="oc-name">PWVSB Security Group</strong>
            <span className="oc-role">{tops.length ? tops.map((t) => `${t.name} (${t.title})`).join(' · ') : 'Group leadership'}</span>
            <span className="oc-meta">
              <span className="oc-dept">
                <span className="num">{units.length}</span> <span>units</span>
              </span>
            </span>
          </div>
        </div>
        {ctx.onUnitEdit && (
          <button type="button" className="oc-add" title="Add a department" aria-label="Add a department" onClick={() => ctx.onUnitEdit?.(null)}>
            <PlusIcon size={13} weight="bold" aria-hidden="true" />
          </button>
        )}
      </div>
      {units.length > 0 && (
        <>
          <span className="oc-stem" aria-hidden="true" />
          <ul className="oc-kids oc-wrap">
            {units.map((u) => (
              <li key={u.key}>
                <UnitNode u={u} ctx={ctx} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function UnitNode({ u, ctx }: { u: Unit; ctx: Ctx }) {
  const id = `unit:${u.key}`;
  const open = !ctx.closed.has(id) && ctx.openUnits.has(u.key);
  const members = useMemo(() => membersOf(u, ctx.c.people), [u, ctx.c.people]);
  const hue = hueOf(u.key);
  const [over, setOver] = useState(false);
  const edits = !!ctx.onUnit;
  return (
    <div className="oc-node">
      <div
        className="oc-box oc-unit"
        data-nohead={!u.heads.length || undefined}
        data-drop={(over && edits && !!ctx.dragId) || undefined}
        style={hue == null ? undefined : ({ '--oc-h': hue } as CSSProperties)}
        onDragOver={(e) => {
          if (!edits || !ctx.dragId) return;
          e.preventDefault();
          if (!over) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const who = ctx.dragId ? ctx.byId.get(ctx.dragId) : undefined;
          ctx.setDragId(null);
          if (who && ctx.onUnit) ctx.onUnit(u, who);
        }}
      >
        <span className="oc-band" aria-hidden="true" />
        <div className="oc-box-main">
          <div className="oc-box-text">
            <span className="oc-unit-title">
              <strong className="oc-name" title={u.label}>
                {u.label}
              </strong>
              {ctx.onUnitEdit && (
                <button type="button" className="oc-rename" title={`Rename ${u.label}`} aria-label={`Rename ${u.label}`} onClick={() => ctx.onUnitEdit?.(u)}>
                  <PencilSimpleIcon size={13} aria-hidden="true" />
                </button>
              )}
            </span>
            {u.custom && <span className="oc-how">Added department</span>}
            {u.heads.length ? (
              u.heads.map((h) => (
                <span key={h.id} className="oc-unit-person">
                  <Avatar name={h.name} size={22} />
                  <span>
                    <strong>{h.name}</strong>
                    <span className="muted"> · {h.how === 'named' ? 'Head (named)' : 'Head'}</span>
                  </span>
                </span>
              ))
            ) : (
              <span className="oc-how" data-how="assumed">
                No head named
              </span>
            )}
            {u.deputy && (
              <span className="oc-unit-person">
                <Avatar name={u.deputy.name} size={22} />
                <span>
                  <strong>{u.deputy.name}</strong>
                  <span className="muted"> · Deputy</span>
                </span>
              </span>
            )}
          </div>
        </div>
        {edits && (
          <button type="button" className="oc-add" title={`Add to ${u.label}: head, deputy or member`} aria-label={`Add to ${u.label}`} onClick={() => ctx.onUnit?.(u, null)}>
            <PlusIcon size={13} weight="bold" aria-hidden="true" />
          </button>
        )}
        {members.length > 0 && (
          <button type="button" className="oc-toggle" aria-expanded={open} onClick={() => ctx.toggleUnit(u.key)} title={open ? 'Close' : 'Staff'}>
            {open ? <CaretDownIcon size={11} weight="bold" aria-hidden="true" /> : <CaretRightIcon size={11} weight="bold" aria-hidden="true" />}
            <span className="num">{members.length}</span>
          </button>
        )}
      </div>
      {open && members.length > 0 && (
        <>
          <span className="oc-stem" aria-hidden="true" />
          <TeamBox people={members} ctx={ctx} />
        </>
      )}
    </div>
  );
}

/** Six or more people with nobody under them: one list box, as on a paper chart. */
function TeamBox({ people, ctx }: { people: Person[]; ctx: Ctx }) {
  // P141 (Fitri, 27 Nov 2026: "when I open the members, a search bar to search as well").
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length ? people.filter((p) => words.every((w) => `${p.name} ${p.title}`.toLowerCase().includes(w))) : people;
  return (
    <div className="oc-team">
      <div className="oc-team-head">
        <span>Team</span> · <span className="num">{people.length}</span>
      </div>
      {people.length > 5 && (
        <label className="oc-team-find">
          <MagnifyingGlassIcon size={13} aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find in this team" aria-label="Find in this team" />
          {q && (
            <button type="button" aria-label="Clear" onClick={() => setQ('')}>
              <XIcon size={12} aria-hidden="true" />
            </button>
          )}
        </label>
      )}
      {words.length > 0 && shown.length === 0 && <p className="oc-team-none muted small">Nobody matches.</p>}
      <ul>
        {shown.map((p) => (
          <li
            key={p.id}
            data-pid={p.id}
            data-focus={ctx.focus === p.id || undefined}
            data-me={p.id === ctx.c.meId || undefined}
            draggable={ctx.dnd || undefined}
            onDragStart={
              ctx.dnd
                ? (e) => {
                    e.dataTransfer.setData('text/plain', p.id);
                    ctx.setDragId(p.id);
                  }
                : undefined
            }
            onDragEnd={ctx.dnd ? () => ctx.setDragId(null) : undefined}
          >
            <Avatar name={p.name} size={26} />
            {ctx.onPerson ? (
              <button type="button" className="oc-team-text oc-team-open" title={`Open ${p.name}: role, place and access`} onClick={() => ctx.onPerson?.(p)}>
                <strong>{p.name}</strong>
                <span className="muted small">{p.title}</span>
              </button>
            ) : (
              <span className="oc-team-text">
                <strong title={p.name}>{p.name}</strong>
                <span className="muted small" title={p.title}>
                  {p.title}
                </span>
              </span>
            )}
            {p.canMove && (
              <button type="button" className="oc-team-act" title="Change line" aria-label={`Change line: ${p.name}`} onClick={() => ctx.onMove(p)}>
                <ArrowsClockwiseIcon size={14} aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
