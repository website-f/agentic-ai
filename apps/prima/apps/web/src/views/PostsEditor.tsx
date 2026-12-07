import { useEffect, useMemo, useState } from 'react';
import { PlusIcon, TreeStructureIcon, UserPlusIcon } from '@phosphor-icons/react';
import { api } from '../api';
import { Select } from '../SearchSelect';
import { Named } from '../named';
import { useApp } from '../App';
import { Card, Empty, Stat, Stats } from '../kit';
import { Chip, Drawer, ErrorNotice, Loading, useAction, useLoad } from '../ui';
import { DataTable, type DtColumn, type DtFilter } from '../DataTable';
import { onStructureChanged, structure, type PositionRow, type Structure } from '../api/structure';

/**
 * P178 (Fitri, 7 Dec 2026: "clear the staff posts and do from scratch, they are not in sync with the original Prima. Follow
 * the original Prima posts, make sure each role and its permission is active and takes action immediately. Keep this UI,
 * let me add a new post name when it does not exist, and make it easy for me to fill the people in by hand").
 *
 * The posts are Prima's own (staff-posts-v1, the same 52 as the original Prima, packages/core/src/staff-posts.ts): a
 * person's post IS the set of job fields on their Prima account, so putting someone in a post changes what they may do
 * at once (prima.set_staff_post; office-accounts.ts no longer asks the office's level over a post set here). Taking
 * someone out is prima.clear_staff_post (module office-staff-posts-clear-v1). The Chief of Staff, the Deputy or the CEO
 * does both, with a reason; the server checks every rule again.
 *
 * A post that Prima does not have (for example "Payroll Executive") is added as a custom post: its own name, the Prima
 * post whose access it carries ("works like") and the post it sits under. It is kept by the office (an org position
 * with the aliases `prima:<post>` and `under:<post>`); its holders are the people in the "works like" post whose job
 * title is the custom name. Before P178 this tab edited the office's own role list from the PDFs (P145/P176), which was
 * not Prima's; that list was cleared on live.
 */

type Map = Awaited<ReturnType<typeof api.orgPosts>>;
/** P179p: the posts map, for the office's post picker (views/office/PostPicker.tsx). */
export type PostsMap = Map;
type PrimaRow = Map['rows'][number];
type Holder = PrimaRow['holders'][number];
type Template = Map['templates'][number];
type Status = 'ok' | 'vacant' | 'short' | 'over' | 'open';

export interface Row {
  key: string;
  label: string;
  unit: string;
  boss: string;
  depth: number;
  holders: Holder[];
  status: Status;
  planned: string | null;
  /** The Prima post whose job fields (access) the people in this row carry; null when Prima sets it elsewhere. */
  tpl: string | null;
  /** The job title written on the account when someone is put in (custom posts: their own name). */
  title: string;
  duties: string[];
  approves: string[];
  custom: PositionRow | null;
  why: string | null;
  /** Prima's own posts: HR's own job description lines, and whether the planned number may be changed here. */
  hrLines: string[];
  planEditable: boolean;
  plannedSet: { min: number; max: number } | null;
}

const STATUS_WORD: Record<Status, string> = { ok: 'Filled', vacant: 'Vacant', short: 'Short of plan', over: 'Over plan', open: 'Nobody yet' };
const STATUS_TONE: Record<Status, 'ok' | 'crit' | 'warn' | 'info' | 'neutral'> = { ok: 'ok', vacant: 'crit', short: 'warn', over: 'info', open: 'neutral' };
const REASON = "Staff posts set up again from Prima's post list";
const tag = (p: PositionRow, k: string) => p.aliases.find((a) => a.startsWith(`${k}:`))?.slice(k.length + 1) ?? '';
const isCustom = (p: PositionRow) => !!tag(p, 'prima');

/** Why Prima does not set this post on this screen (a leader's account, or a post set by its own decision). */
function notHere(r: PrimaRow): string | null {
  if (r.settable) return null;
  if (r.group === 'leaders' || ['coo', 'ogm', 'ops_director', 'finance_director', 'cos', 'deputy_cos', 'act_director', 'asset_director'].includes(r.key))
    return "A leader's post. It is set on the leader's account in Accounts and access, not here.";
  return 'This post is set by its own decision in Prima (its own screen), not here.';
}

/** P179p: Roles and access asks for the add-a-post form (a flag for this browser tab, read once). */
const ADD_ASK = 'prima.posts.add';
export function askAddPost() {
  try {
    sessionStorage.setItem(ADD_ASK, '1');
  } catch {
    /* private mode: the form is opened by hand */
  }
}
function takeAddAsk(): boolean {
  try {
    const v = sessionStorage.getItem(ADD_ASK);
    sessionStorage.removeItem(ADD_ASK);
    return v === '1';
  } catch {
    return false;
  }
}

export function buildRows(m: Map, s: Structure | null): Row[] {
  const customs = (s?.positions ?? []).filter(isCustom);
  const customTitles = new Map<string, Set<string>>();
  for (const c of customs) {
    const t = tag(c, 'prima');
    customTitles.set(t, new Set([...(customTitles.get(t) ?? []), c.title.trim().toLowerCase()]));
  }
  const tplOf = new Set(m.templates.map((t) => t.key));
  const holdersOfCustom = (c: PositionRow) =>
    (m.rows.find((r) => r.key === tag(c, 'prima'))?.holders ?? []).filter((h) => h.title.trim().toLowerCase() === c.title.trim().toLowerCase());
  const out: Row[] = [];
  const customRow = (c: PositionRow, depth: number, boss: string): Row => {
    const holders = holdersOfCustom(c);
    const plan = c.headcount;
    const status: Status = !holders.length ? (plan === 0 ? 'ok' : plan == null ? 'open' : 'vacant') : plan == null ? 'ok' : holders.length < plan ? 'short' : holders.length > plan ? 'over' : 'ok';
    const like = m.templates.find((t) => t.key === tag(c, 'prima'));
    return {
      key: `custom:${c.id}`,
      label: c.title,
      unit: like ? `Works like ${like.label}` : 'Custom post',
      boss,
      depth,
      holders,
      status,
      planned: plan == null ? null : String(plan),
      tpl: like ? like.key : null,
      title: c.title,
      duties: (c.duties ?? '').split('\n').map((x) => x.trim()).filter(Boolean),
      approves: [],
      custom: c,
      why: like ? null : 'The Prima post this one works like is not there any more. Edit the post and choose it again.',
      hrLines: [],
      planEditable: false,
      plannedSet: null,
    };
  };
  const addCustomsUnder = (under: string, depth: number, boss: string) => {
    for (const c of customs.filter((x) => tag(x, 'under') === under).sort((a, b) => a.title.localeCompare(b.title))) {
      out.push(customRow(c, depth, boss));
      addCustomsUnder(`custom:${c.id}`, depth + 1, c.title);
    }
  };
  for (const r of m.rows) {
    const mine = customTitles.get(r.key);
    out.push({
      key: r.key,
      label: r.label,
      unit: r.unit,
      boss: r.reportsTo.join(' or ') || '(top)',
      depth: r.level,
      holders: mine ? r.holders.filter((h) => !mine.has(h.title.trim().toLowerCase())) : r.holders,
      status: r.status,
      planned: r.planned,
      tpl: r.settable && tplOf.has(r.key) ? r.key : null,
      title: m.templates.find((t) => t.key === r.key)?.label ?? r.label,
      duties: [...r.duties, ...r.hrLines],
      approves: r.approves,
      custom: null,
      why: notHere(r),
      hrLines: r.hrLines,
      planEditable: r.planEditable,
      plannedSet: r.plannedSet ? { min: r.plannedSet.min, max: r.plannedSet.max } : null,
    });
    addCustomsUnder(r.key, r.level + 1, r.label);
  }
  const placed = new Set(out.map((r) => r.key));
  for (const c of customs) if (!placed.has(`custom:${c.id}`)) out.push(customRow(c, 0, '(top)'));
  return out;
}

export function PostsEditor() {
  const { go, canOpen } = useApp();
  const load = useLoad(() => api.orgPosts(), []);
  const office = useLoad(() => structure.get().catch(() => null), []);
  const reloadOffice = office.reload;
  useEffect(() => onStructureChanged(reloadOffice), [reloadOffice]);
  const [people, setPeople] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ post: PositionRow | null; under?: string } | null>(null);
  const [placing, setPlacing] = useState<{ id: string; name: string; title: string } | null>(null);
  const m = load.data;
  const s = office.data ?? null;
  // P179p: "Add a role" on Members & organization > Roles and access opens the add-a-post form here (roles are posts).
  const canAdd = !!m?.canSet && !!s?.can_edit;
  useEffect(() => {
    if (canAdd && takeAddAsk()) setEditing({ post: null });
  }, [canAdd]);
  const rows = useMemo(() => (m ? buildRows(m, s) : []), [m, s]);
  const reload = () => {
    load.reload();
    office.reload();
  };
  if (load.error && !m)
    return (
      <Card title="Posts">
        <ErrorNotice error={load.error} />
      </Card>
    );
  if (!m) return <Loading what="the posts" />;
  const can = m.canSet;
  const canCustom = can && !!s?.can_edit;
  const vacant = rows.filter((r) => r.status === 'vacant').length;
  const short = rows.filter((r) => r.status === 'short').length;
  const open = people ? rows.find((r) => r.key === people) ?? null : null;
  const columns: DtColumn<Row>[] = [
    {
      id: 'post',
      label: 'Post',
      value: (r) => r.label,
      sort: false,
      phone: 'title',
      render: (r) => (
        <span className="post-name" style={{ paddingLeft: `${Math.min(r.depth, 8) * 1.1}rem` }}>
          {r.depth > 0 && <span className="muted" aria-hidden="true">└ </span>}
          <strong>{r.label}</strong>
          {r.custom && (
            <>
              {' '}
              <Chip tone="info">Added here</Chip>
            </>
          )}
        </span>
      ),
    },
    { id: 'unit', label: 'Department', value: (r) => r.unit, phone: 'sub', hideBelow: 900 },
    { id: 'boss', label: 'Reports to', value: (r) => r.boss, hideBelow: 700 },
    {
      id: 'holders',
      label: 'People in this post',
      value: (r) => r.holders.map((h) => h.name).join(', '),
      render: (r) =>
        r.holders.length ? (
          <span className="post-holders">
            {r.holders.slice(0, 6).map((h) => (
              <Chip key={h.id} tone="neutral">
                {h.name}
              </Chip>
            ))}
            {r.holders.length > 6 && <span className="muted small"> +{r.holders.length - 6} more</span>}
          </span>
        ) : (
          <Chip tone={r.status === 'vacant' ? 'crit' : 'neutral'}>Nobody yet</Chip>
        ),
    },
    {
      id: 'plan',
      label: 'Filled / planned',
      value: (r) => r.holders.length,
      sort: 'number',
      align: 'right',
      render: (r) => (
        <Chip tone={STATUS_TONE[r.status]}>
          {r.holders.length}
          {r.planned ? ` / ${r.planned}` : ''}
        </Chip>
      ),
    },
  ];
  const filters: DtFilter<Row>[] = [
    { id: 'status', label: 'Status', value: (r) => r.status, optionLabel: (v) => STATUS_WORD[v as Status] ?? v },
    { id: 'kind', label: 'Who sets it', value: (r) => (r.tpl ? 'here' : 'elsewhere'), optionLabel: (v) => (v === 'here' ? 'Set on this screen' : 'Set elsewhere (leaders)') },
  ];
  return (
    <>
      <Card
        title="Posts"
        sub="Prima's posts, top down (the same list as the original Prima). Putting a person in a post gives them that post's access straight away."
        actions={
          <>
            {canCustom && (
              <button type="button" className="btn btn-primary" onClick={() => setEditing({ post: null })}>
                <PlusIcon size={16} aria-hidden="true" /> Add a post
              </button>
            )}
            {(canOpen?.('orgchart') ?? true) && (
              <button type="button" className="btn" onClick={() => go({ view: 'orgchart' })}>
                <TreeStructureIcon size={16} aria-hidden="true" /> Open the org chart
              </button>
            )}
          </>
        }
      >
        <ol className="post-steps small">
          <li>
            <strong>Open a post</strong> and choose <em>Put people in</em>: tick one or more people, then press <em>Put in this post</em>. Their
            access changes at once, and the org chart places them under the post above.
          </li>
          <li>
            <strong>Not in the list?</strong> <em>Add a post</em> with its own name, the Prima post whose access it carries, and the post it sits under.
          </li>
          <li>
            <strong>Wrong person?</strong> Open the post and press <em>Take out</em>, or put them in another post.
          </li>
        </ol>
        {!can && <p className="muted small">You can see the posts. The Chief of Staff, the Deputy Chief of Staff or the CEO puts people in them.</p>}
        {!m.installed && <p className="small" style={{ color: 'var(--crit)' }}>Setting posts is not switched on in this Prima yet (module staff-posts-v1). Ask IT.</p>}
        <Stats>
          <Stat label="Posts" value={rows.length} />
          <Stat label="Vacant" value={vacant} tone={vacant ? 'crit' : 'ok'} />
          <Stat label="Short of plan" value={short} tone={short ? 'warn' : 'ok'} />
          <Stat label="People with no post" value={m.unmatched.length} tone={m.unmatched.length ? 'warn' : 'ok'} />
        </Stats>
      </Card>
      <DataTable
        label="Posts"
        stateKey="posts.prima"
        rows={rows}
        rowKey={(r) => r.key}
        columns={columns}
        filters={filters}
        exportName="staff-posts"
        searchText={(r) => `${r.label} ${r.unit} ${r.boss} ${r.holders.map((h) => `${h.name} ${h.title}`).join(' ')}`}
        searchPlaceholder="Find a post, department or person"
        rowTone={(r) => (r.status === 'vacant' ? 'crit' : r.status === 'short' ? 'warn' : undefined)}
        onRowClick={(r) => setPeople(r.key)}
        actions={(r) => [
          { label: r.tpl && can ? 'Put people in' : 'People in this post', onClick: () => setPeople(r.key) },
          ...(canCustom ? [{ label: 'Add a post under this one', onClick: () => setEditing({ post: null, under: r.key }) }] : []),
          ...(canCustom && r.custom ? [{ label: 'Edit post', onClick: () => setEditing({ post: r.custom }) }] : []),
        ]}
        onDelete={canCustom ? (r) => (r.custom ? structure.removePosition(r.custom.id, true) : Promise.reject(new Error("Prima's own posts stay. Only a post added here can be deleted."))) : undefined}
        deleteLabel="Delete post"
        deleteNote="Only a post added here can be deleted. The people in it keep their access until you put them in another post or take them out."
        empty={<Empty title="No posts.">Prima's post list could not be read.</Empty>}
      />
      {m.unmatched.length > 0 && (
        <Card title="People with no post" sub="Put each person in their post: it gives them the access of that post and their place on the org chart." flush>
          <DataTable
            label="People with no post"
            stateKey="posts.nopost.prima"
            rows={m.unmatched}
            rowKey={(p) => p.id}
            columns={[
              { id: 'name', label: 'Name', value: (p) => p.name, phone: 'title' },
              { id: 'title', label: 'Job title now', value: (p) => p.title },
            ]}
            actions={can ? (p) => [{ label: 'Put in a post', onClick: () => setPlacing(p) }] : undefined}
            onRowClick={can ? (p) => setPlacing(p) : undefined}
          />
        </Card>
      )}
      {open && <PeopleInPost m={m} r={open} rows={rows} can={can} onClose={() => setPeople(null)} onChanged={reload} />}
      {editing && s && <CustomPostForm m={m} s={s} rows={rows} post={editing.post} under={editing.under} onClose={() => setEditing(null)} onSaved={reload} />}
      {placing && <PlaceOne m={m} who={placing} rows={rows} onClose={() => setPlacing(null)} onChanged={reload} />}
    </>
  );
}

/** The details a post needs (company, Finance team, ACT team, side, regions, states), and the reason. */
export interface Detail {
  companyId: string;
  financeTeam: string;
  actTeam: string;
  opsSector: string;
  regionIds: string[];
  areaStates: string[];
  reason: string;
}
export const noDetail: Detail = { companyId: '', financeTeam: '', actTeam: '', opsSector: '', regionIds: [], areaStates: [], reason: REASON };

export function detailOk(t: Template | undefined, d: Detail): boolean {
  if (!t) return false;
  if (t.where === 'office' && !d.companyId) return false;
  if (t.needs.includes('financeTeam') && !d.financeTeam) return false;
  if (t.needs.includes('actTeam') && !d.actTeam) return false;
  if (t.needs.includes('regionIds') && !d.regionIds.length) return false;
  if (t.needs.includes('areaStates') && !d.areaStates.length) return false;
  return d.reason.trim().length >= 3;
}

function Ticks({ all, value, onChange, label }: { all: { id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void; label: string }) {
  return (
    <fieldset className="posts-ticks" aria-label={label}>
      {all.map((x) => (
        <label key={x.id} className="row small" style={{ gap: 6 }}>
          <input type="checkbox" checked={value.includes(x.id)} onChange={(e) => onChange(e.target.checked ? [...value, x.id] : value.filter((v) => v !== x.id))} />
          {x.name}
        </label>
      ))}
    </fieldset>
  );
}

export function DetailFields({ m, t, d, set }: { m: Map; t: Template | undefined; d: Detail; set: (d: Detail) => void }) {
  if (!t) return null;
  return (
    <>
      {t.where === 'office' && (
        <Named label="Company they work for">
          <Select className="input" value={d.companyId} onChange={(e) => set({ ...d, companyId: e.target.value })} searchable>
            <option value="">Choose the company…</option>
            {m.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Named>
      )}
      {t.needs.includes('financeTeam') && (
        <Named label="Finance team">
          <select className="input" value={d.financeTeam} onChange={(e) => set({ ...d, financeTeam: e.target.value })}>
            <option value="">Choose…</option>
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>
                Team {n}
              </option>
            ))}
          </select>
        </Named>
      )}
      {t.needs.includes('actTeam') && (
        <Named label="ACT team">
          <select className="input" value={d.actTeam} onChange={(e) => set({ ...d, actTeam: e.target.value })}>
            <option value="">Choose…</option>
            <option value="1">Team 1</option>
            <option value="2">Team 2</option>
          </select>
        </Named>
      )}
      {t.needs.includes('opsSector') && (
        <Named label="Side (optional)">
          <select className="input" value={d.opsSector} onChange={(e) => set({ ...d, opsSector: e.target.value })}>
            <option value="">Both</option>
            <option value="government">Government</option>
            <option value="private">Private</option>
          </select>
        </Named>
      )}
      {t.needs.includes('regionIds') && (
        <Named label="Regions covered">
          <Ticks label="Regions covered" all={m.regions} value={d.regionIds} onChange={(v) => set({ ...d, regionIds: v })} />
        </Named>
      )}
      {t.needs.includes('areaStates') && (
        <Named label="States covered">
          <Ticks label="States covered" all={m.states.map((x) => ({ id: x, name: x }))} value={d.areaStates} onChange={(v) => set({ ...d, areaStates: v })} />
        </Named>
      )}
      <Named label="Reason (kept in the post history)">
        <input className="input" value={d.reason} maxLength={300} onChange={(e) => set({ ...d, reason: e.target.value })} />
      </Named>
    </>
  );
}

const body = (userId: string, post: string, title: string, d: Detail) => ({
  userId,
  post,
  title,
  reason: d.reason.trim(),
  companyId: d.companyId || undefined,
  financeTeam: d.financeTeam || undefined,
  actTeam: d.actTeam || undefined,
  opsSector: d.opsSector || undefined,
  regionIds: d.regionIds.length ? d.regionIds : undefined,
  areaStates: d.areaStates.length ? d.areaStates : undefined,
});

/** Puts each person in, one by one; returns a line per person that did not go through. */
export async function putIn(ids: string[], names: Record<string, string>, post: string, title: string, d: Detail): Promise<{ done: number; waiting: number; failed: string[] }> {
  let done = 0;
  let waiting = 0;
  const failed: string[] = [];
  for (const id of ids) {
    try {
      const r = (await api.orgPostsAct('set', body(id, post, title, d))) as { pending?: boolean } | null;
      if (r && r.pending) waiting++;
      else done++;
    } catch (e) {
      failed.push(`${names[id] ?? id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { done, waiting, failed };
}

function PeopleInPost({ m, r, rows, can, onClose, onChanged }: { m: Map; r: Row; rows: Row[]; can: boolean; onClose: () => void; onChanged: () => void }) {
  const act = useAction();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [d, setD] = useState<Detail>(noDetail);
  const [out, setOut] = useState<string[]>([]);
  const [taking, setTaking] = useState<Holder | null>(null);
  const t = m.templates.find((x) => x.key === r.tpl);
  const here = new Set(r.holders.map((h) => h.id));
  const postOf = new Map(m.people.map((p) => [p.id, p.post]));
  const choices = m.people.filter((p) => !here.has(p.id) && (!q.trim() || `${p.name} ${p.title} ${p.post}`.toLowerCase().includes(q.trim().toLowerCase())));
  const names = Object.fromEntries(m.people.map((p) => [p.id, p.name]));
  const settable = can && !!t && !r.why;
  const above = rows.find((x) => x.label === r.boss);
  return (
    <Drawer title={r.label} sub={`${r.unit}${r.boss && r.boss !== '(top)' ? ` · reports to ${r.boss}` : ' · a top post'}`} onClose={onClose}>
      <h3 className="small">People in this post ({r.holders.length})</h3>
      {r.holders.length ? (
        <ul className="list">
          {r.holders.map((h) => (
            <li key={h.id} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
              <span>
                <strong>{h.name}</strong>
                <span className="muted small">
                  {' '}
                  · {h.title}
                  {h.companies.length ? ` · ${h.companies.join(', ')}` : ''}
                </span>
              </span>
              {settable && h.canSet && (
                <button type="button" className="btn btn-sm" disabled={act.busy} onClick={() => setTaking(h)}>
                  Take out
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nobody holds this post yet.</p>
      )}
      {taking && (
        <div className="panel" style={{ padding: 12, marginTop: 8 }}>
          <p className="small">
            Take <strong>{taking.name}</strong> out of {r.label}? They lose this post&apos;s access now and keep only their own record, clock, leave and claims.
          </p>
          <Named label="Reason">
            <input className="input" value={d.reason} maxLength={300} onChange={(e) => setD({ ...d, reason: e.target.value })} />
          </Named>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={act.busy || d.reason.trim().length < 3}
              onClick={() =>
                act.run(async () => {
                  await api.orgPostsAct('clear', { userId: taking.id, reason: d.reason.trim() });
                  setTaking(null);
                  onChanged();
                }, `${taking.name} taken out of the post.`)
              }
            >
              Take out
            </button>
            <button type="button" className="btn" onClick={() => setTaking(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {above && r.depth > 0 && (
        <p className="small muted">
          They report to {above.holders.length ? above.holders.map((h) => h.name).join(' or ') : `the holder of ${above.label} (nobody yet)`}.
        </p>
      )}
      {r.why && <p className="small">{r.why}</p>}
      {settable && (
        <>
          <h3 className="small" style={{ marginTop: 16 }}>
            Put people in
          </h3>
          <input className="input" placeholder="Search a name, job title or post" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
          <div className="posts-pick" role="group" aria-label="People">
            {choices.slice(0, 200).map((p) => (
              <label key={p.id} className="row small" style={{ gap: 8 }}>
                <input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} />
                <span>
                  <strong>{p.name}</strong>
                  <span className="muted"> · {postOf.get(p.id) ? `now ${postOf.get(p.id)}` : 'no post'}</span>
                </span>
              </label>
            ))}
            {!choices.length && <p className="muted small">Nobody matches.</p>}
          </div>
          {picked.length > 0 && <p className="small">{picked.length} ticked.</p>}
          <div className="form-grid">
            <DetailFields m={m} t={t} d={d} set={setD} />
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 10 }}
            disabled={!picked.length || !detailOk(t, d) || act.busy}
            onClick={() =>
              act.run(async () => {
                const res = await putIn(picked, names, r.tpl!, r.title, d);
                setOut(res.failed);
                setPicked([]);
                onChanged();
                if (!res.done && !res.waiting) throw new Error('Nobody was put in. See the lines below.');
              }, 'Done. Their access changed now.')
            }
          >
            <UserPlusIcon size={16} aria-hidden="true" /> Put in this post
          </button>
          {out.length > 0 && (
            <ul className="small" style={{ color: 'var(--crit)' }}>
              {out.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          )}
          {t && m.templates.length > 0 && ['finance_leader', 'finance_deputy', 'finance_data_entry', 'finance_account_manager', 'finance_staff'].includes(t.key) && (
            <p className="muted small">A money post may need a second person to confirm: it then waits on the Integrity screen.</p>
          )}
        </>
      )}
      {(r.duties.length > 0 || r.approves.length > 0) && (
        <>
          <h3 className="small" style={{ marginTop: 16 }}>
            What this post does
          </h3>
          <ul className="small">
            {r.duties.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          {r.approves.length > 0 && <p className="small">Approves or decides: {r.approves.join('; ')}.</p>}
        </>
      )}
      {can && !r.custom && <AmendPrimaPost r={r} onChanged={onChanged} />}
      <ErrorNotice error={act.error} />
    </Drawer>
  );
}

const NL = String.fromCharCode(10);

/** Prima's own posts: HR adds its own job description lines and sets the planned number (staff-posts-v1). */
function AmendPrimaPost({ r, onChanged }: { r: Row; onChanged: () => void }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState(r.hrLines.join(NL));
  const [min, setMin] = useState(r.plannedSet ? String(r.plannedSet.min) : '');
  const [max, setMax] = useState(r.plannedSet ? String(r.plannedSet.max) : '');
  const [reason, setReason] = useState('');
  if (!open)
    return (
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button type="button" className="btn" onClick={() => setOpen(true)}>
          Edit this post
        </button>
      </div>
    );
  const planOk = !r.planEditable || min.trim() === '' || (Number.isInteger(Number(min)) && (max.trim() === '' || Number(max) >= Number(min)));
  return (
    <div className="panel" style={{ padding: 12, marginTop: 12 }}>
      <h3 className="small">Edit this post</h3>
      <p className="small muted">The post itself and its access are Prima&apos;s. You can add your own duty lines and set how many people are planned.</p>
      <div className="form-grid">
        <Named label="Extra duties (one line each; empty removes them)">
          <textarea className="input" rows={4} value={lines} maxLength={4000} onChange={(e) => setLines(e.target.value)} />
        </Named>
        {r.planEditable && (
          <>
            <Named label="Planned: at least">
              <input className="input" inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value.replace(/[^0-9]/g, ''))} placeholder="For example: 2" />
            </Named>
            <Named label="Planned: at most (optional)">
              <input className="input" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/[^0-9]/g, ''))} />
            </Named>
          </>
        )}
        <Named label="Reason">
          <input className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="For example: agreed with the CEO" />
        </Named>
      </div>
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={act.busy || reason.trim().length < 3 || !planOk}
          onClick={() =>
            act.run(async () => {
              const newLines = lines.split(NL).map((x) => x.trim()).filter(Boolean);
              if (newLines.join(NL) !== r.hrLines.join(NL)) await api.orgPostsAct('note', { post: r.key, lines: newLines, reason: reason.trim() });
              if (r.planEditable && min.trim() !== '' && (String(r.plannedSet?.min ?? '') !== min || String(r.plannedSet?.max ?? '') !== (max || min)))
                await api.orgPostsAct('plan', { post: r.key, min: Number(min), max: max.trim() === '' ? Number(min) : Number(max), reason: reason.trim() });
              setOpen(false);
              onChanged();
            }, 'Post saved.')
          }
        >
          Save
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function PlaceOne({ m, who, rows, onClose, onChanged }: { m: Map; who: { id: string; name: string; title: string }; rows: Row[]; onClose: () => void; onChanged: () => void }) {
  const act = useAction();
  const [pick, setPick] = useState('');
  const [d, setD] = useState<Detail>(noDetail);
  const r = rows.find((x) => x.key === pick);
  const t = m.templates.find((x) => x.key === r?.tpl);
  const settableHere = m.people.some((p) => p.id === who.id);
  return (
    <Drawer title={`Put ${who.name} in a post`} sub={who.title} onClose={onClose}>
      {!settableHere ? (
        <p className="small">This account&apos;s post is not set here (a leader, an officer, a closed account or a system account).</p>
      ) : (
        <>
          <Named label="Post">
            <Select className="input" value={pick} onChange={(e) => setPick(e.target.value)} searchable>
              <option value="">Choose the post…</option>
              {rows
                .filter((x) => x.tpl && !x.why)
                .map((x) => (
                  <option key={x.key} value={x.key}>
                    {`${'  '.repeat(Math.min(x.depth, 6))}${x.label}${x.custom ? ' (added here)' : ''}`}
                  </option>
                ))}
            </Select>
          </Named>
          <div className="form-grid">
            <DetailFields m={m} t={t} d={d} set={setD} />
          </div>
          <p className="small muted">They get this post&apos;s access straight away.</p>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 8, marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!r || !detailOk(t, d) || act.busy}
              onClick={() =>
                act.run(async () => {
                  const res = await putIn([who.id], { [who.id]: who.name }, r!.tpl!, r!.title, d);
                  if (res.failed.length) throw new Error(res.failed[0]);
                  onChanged();
                  onClose();
                }, `${who.name} is in the post.`)
              }
            >
              Put in the post
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
          </div>
        </>
      )}
    </Drawer>
  );
}

function CustomPostForm({ m, s, rows, post, under, onClose, onSaved }: { m: Map; s: Structure; rows: Row[]; post: PositionRow | null; under?: string; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const [title, setTitle] = useState(post?.title ?? '');
  const [like, setLike] = useState(post ? tag(post, 'prima') : rows.find((r) => r.key === under)?.tpl ?? '');
  const [boss, setBoss] = useState(post ? tag(post, 'under') : under ?? '');
  const [plan, setPlan] = useState(post?.headcount != null ? String(post.headcount) : '');
  const [duties, setDuties] = useState(post?.duties ?? '');
  const self = post ? `custom:${post.id}` : '';
  const clash = rows.some((r) => r.key !== self && r.label.trim().toLowerCase() === title.trim().toLowerCase());
  const ok = title.trim().length >= 2 && !!like && !!boss && !clash && (plan.trim() === '' || Number.isFinite(Number(plan)));
  const unit = s.units.find((u) => !u.parent_id && !u.hidden) ?? s.units[0];
  const holders = post ? rows.find((r) => r.key === self)?.holders ?? [] : [];
  const save = () =>
    act.run(async () => {
      const headcount = plan.trim() === '' ? null : Math.max(0, Math.min(999, Math.round(Number(plan))));
      const aliases = [`prima:${like}`, `under:${boss}`];
      const changedShape = post && (tag(post, 'prima') !== like || tag(post, 'under') !== boss);
      if (post && !changedShape) await structure.updatePosition(post.id, { title: title.trim(), headcount, duties: duties.trim() || null });
      else {
        if (!unit) throw new Error('The office has no unit to keep the post in. Open Prima from the office and try again.');
        await structure.addPosition({ title: title.trim(), unit_id: unit.id, reports_to_id: null, headcount, duties: duties.trim() || null, aliases });
        if (post) await structure.removePosition(post.id, true);
      }
      // The people in it carry the post's name as their job title (and the access of the post it works like).
      if (post && holders.length && (post.title !== title.trim() || tag(post, 'prima') !== like)) {
        const res = await putIn(holders.map((h) => h.id), Object.fromEntries(holders.map((h) => [h.id, h.name])), like, title.trim(), { ...noDetail, reason: `Post renamed to ${title.trim()}` });
        if (res.failed.length) throw new Error(`Saved, but some people were not moved: ${res.failed.join('; ')}`);
      }
      onSaved();
      onClose();
    }, post ? 'Post saved.' : 'Post added. Now put people in it.');
  return (
    <Drawer title={post ? `Edit post: ${post.title}` : 'Add a post'} sub="A post Prima does not have, with its own name" onClose={onClose}>
      <div className="form-grid">
        <Named label="Post name">
          <input className="input" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} placeholder="For example: Payroll Executive" autoFocus />
        </Named>
        {clash && <p className="small" style={{ color: 'var(--crit)' }}>There is already a post with this name: open it instead.</p>}
        <Named label="Works like (the access it gives)">
          <Select className="input" value={like} onChange={(e) => setLike(e.target.value)} searchable>
            <option value="">Choose the Prima post whose access it carries…</option>
            {m.templates.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </Select>
        </Named>
        <Named label="Sits under (reports to)">
          <Select className="input" value={boss} onChange={(e) => setBoss(e.target.value)} searchable>
            <option value="">Choose the post above…</option>
            {rows
              .filter((r) => r.key !== self)
              .map((r) => (
                <option key={r.key} value={r.key}>
                  {`${'  '.repeat(Math.min(r.depth, 6))}${r.label}`}
                </option>
              ))}
          </Select>
        </Named>
        <Named label="Planned number of people (optional)">
          <input className="input" inputMode="numeric" value={plan} onChange={(e) => setPlan(e.target.value.replace(/[^0-9]/g, ''))} placeholder="For example: 2" />
        </Named>
        <Named label="Duties (optional)">
          <textarea className="input" rows={4} value={duties} maxLength={4000} onChange={(e) => setDuties(e.target.value)} placeholder="What this post does, one line each" />
        </Named>
      </div>
      <p className="small muted">People put in this post get the access of the post it works like, with this name as their job title.</p>
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button type="button" className="btn btn-primary" disabled={!ok || act.busy} onClick={save}>
          {post ? 'Save the post' : 'Add the post'}
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Drawer>
  );
}
