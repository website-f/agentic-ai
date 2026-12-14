import { useEffect, useMemo, useState } from 'react';
import { PlusIcon, TreeStructureIcon, UserPlusIcon } from '@phosphor-icons/react';
import { api } from '../api';
import { officeFetch } from '../api/office';
import { Select } from '../SearchSelect';
import { Named } from '../named';
import { useApp } from '../App';
import { Card, Empty, Stat, Stats } from '../kit';
import { Chip, Drawer, ErrorNotice, Loading, useAction, useLoad, useToast } from '../ui';
import { DataTable, type DtColumn, type DtFilter } from '../DataTable';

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
 * A post that Prima does not have (for example "Payroll Executive") is an added post, Fauzan's (P181c, Fitri 9 Dec 2026:
 * "move to Fauzan's custom posts"; module custom-posts-v1, prima.post_customs): its own name on the access of an
 * existing post, its company for a company office post, the post it reports to and its duties, made, changed and ended
 * through Prima's own calls (orgPostsAct custom / custom-hold / custom-end). A person in it must hold its base post,
 * so "Put people in" sets the base post first when needed, then puts them in. The office's own added posts (P178, org
 * positions) are retired; `python -m agentic.admin custom-posts-to-prima` moved them here. Before P178 this tab edited
 * the office's own role list from the PDFs (P145/P176), which was not Prima's; that list was cleared on live.
 */

type Map = Awaited<ReturnType<typeof api.orgPosts>>;
/** P179p: the posts map, for the office's post picker (views/office/PostPicker.tsx). */
export type PostsMap = Map;
type PrimaRow = Map['rows'][number];
type Holder = PrimaRow['holders'][number];
type Template = Map['templates'][number];
/** An added post (Fauzan's custom-posts-v1), as the posts map gives it. */
export type CustomInfo = NonNullable<PrimaRow['custom']>;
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
  custom: CustomInfo | null;
  why: string | null;
  /** Prima's own posts: HR's own job description lines, and whether the planned number may be changed here. */
  hrLines: string[];
  planEditable: boolean;
  plannedSet: { min: number; max: number } | null;
}

const STATUS_WORD: Record<Status, string> = { ok: 'Filled', vacant: 'Vacant', short: 'Short of plan', over: 'Over plan', open: 'Nobody yet' };
const STATUS_TONE: Record<Status, 'ok' | 'crit' | 'warn' | 'info' | 'neutral'> = { ok: 'ok', vacant: 'crit', short: 'warn', over: 'info', open: 'neutral' };
const REASON = "Staff posts set up again from Prima's post list";
const NL = String.fromCharCode(10);

/** Why Prima does not set this post on this screen (a leader's account, or a post set by its own decision). */
function notHere(r: PrimaRow): string | null {
  if (r.settable) return null;
  // P192 (Fitri, 13 Dec 2026: "why I cant people in some posts?"): say why, and where it is set instead.
  if (r.key === 'ceo') return "The CEO's own account. It is not changed from inside Prima.";
  if (r.key === 'site_officer' || r.key === 'patrol_officer')
    return 'Officers work in the JA app (Fauzan, 25 Oct 2026): their accounts come from there, and this list shows who holds the post.';
  if (ADD_ON_POSTS.includes(r.key)) return null;
  if (r.group === 'leaders' || ['coo', 'ogm', 'ops_director', 'finance_director', 'cos', 'deputy_cos', 'act_director', 'asset_director'].includes(r.key))
    return "A leader's post. It is set on the leader's account in Accounts and access, not here.";
  return 'This post is set by its own decision in Prima (its own screen), not here.';
}

/** P192: posts that sit on top of a person's own post, each set with its own picker in the post's drawer. */
const ADD_ON_POSTS = ['sector_head', 'finance_deputy_director', 'credit_officer', 'branch_manager'];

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

export function buildRows(m: Map): Row[] {
  const tplOf = new Set(m.templates.map((t) => t.key));
  return m.rows.map((r): Row => {
    const boss = r.reportsTo.join(' or ') || '(top)';
    if (r.custom) {
      // An added post: people in it carry its base post's access; Prima lists them here, not under the base post.
      const like = m.templates.find((t) => t.key === r.custom!.basedOn);
      return {
        key: r.key,
        label: r.label,
        unit: r.unit,
        boss,
        depth: r.level,
        holders: r.holders,
        status: r.status,
        planned: null,
        tpl: like ? like.key : null,
        title: r.label,
        duties: r.duties,
        approves: r.approves,
        custom: r.custom,
        why: like || !m.canSet ? null : `People are not put in this post here: its access (${r.custom.basedOnLabel}) is set by its own decision.`,
        hrLines: [],
        planEditable: false,
        plannedSet: null,
      };
    }
    return {
      key: r.key,
      label: r.label,
      unit: r.unit,
      boss,
      depth: r.level,
      holders: r.holders,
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
    };
  });
}

/** Take everyone out of an added post (they go back to its base post), then end it. Prima keeps it on record. */
async function endCustom(r: Row) {
  const reason = 'Post deleted on Staff posts';
  for (const h of r.holders) await api.orgPostsAct('custom-hold', { id: r.custom!.id, userId: h.id, hold: false, reason });
  await api.orgPostsAct('custom-end', { id: r.custom!.id, reason });
}

export function PostsEditor() {
  const { go, canOpen } = useApp();
  const load = useLoad(() => api.orgPosts(), []);
  const [people, setPeople] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ post: Row | null; under?: string } | null>(null);
  const [placing, setPlacing] = useState<{ id: string; name: string; title: string } | null>(null);
  const m = load.data;
  // P179p: "Add a role" on Members & organization > Roles and access opens the add-a-post form here (roles are posts).
  const canAdd = !!m?.customs.canSet;
  useEffect(() => {
    if (canAdd && takeAddAsk()) setEditing({ post: null });
  }, [canAdd]);
  const rows = useMemo(() => (m ? buildRows(m) : []), [m]);
  const reload = () => load.reload();
  if (load.error && !m)
    return (
      <Card title="Posts">
        <ErrorNotice error={load.error} />
      </Card>
    );
  if (!m) return <Loading what="the posts" />;
  const can = m.canSet;
  // P190 (Fitri, 11 Dec 2026: "all IT manager, lead, exec can do staff posting"): everyone who sets posts puts people in.
  const put = m.canSetPost;
  const canCustom = can && m.customs.canSet;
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
              <Chip tone="info">Added post</Chip>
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
            <strong>Not in the list?</strong> <em>Add a post</em> with its own name, the existing post whose access it uses, and the post it reports to.
          </li>
          <li>
            <strong>Wrong person?</strong> Open the post and press <em>Take out</em>, or put them in another post.
          </li>
        </ol>
        {!put && <p className="muted small">You can see the posts. The Chief of Staff, the Deputy Chief of Staff or the CEO puts people in them.</p>}
        {!m.installed && <p className="small" style={{ color: 'var(--crit)' }}>Setting posts is not switched on in this Prima yet (module staff-posts-v1). Ask IT.</p>}
        {m.installed && can && !m.customs.installed && <p className="small muted">Adding posts is not switched on in this Prima yet (module custom-posts-v1). Ask IT.</p>}
        {m.itView && <ItViewNote m={m} />}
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
          { label: r.tpl && put ? 'Put people in' : 'People in this post', onClick: () => setPeople(r.key) },
          ...(canCustom ? [{ label: 'Add a post under this one', onClick: () => setEditing({ post: null, under: r.key }) }] : []),
          ...(canCustom && r.custom ? [{ label: 'Edit post', onClick: () => setEditing({ post: r }) }] : []),
        ]}
        onDelete={canCustom ? (r) => (r.custom ? endCustom(r).finally(reload) : Promise.reject(new Error("Prima's own posts stay. Only an added post can be deleted."))) : undefined}
        deleteLabel="Delete post"
        deleteNote="Only an added post can be deleted (Prima keeps it on record as ended). The people in it go back to the post whose access it uses and keep that access."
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
            actions={put ? (p) => [{ label: 'Put in a post', onClick: () => setPlacing(p) }] : undefined}
            onRowClick={put ? (p) => setPlacing(p) : undefined}
          />
        </Card>
      )}
      {open && <PeopleInPost m={m} r={open} rows={rows} can={put} amend={can} onClose={() => setPeople(null)} onChanged={reload} />}
      {editing && <CustomPostForm m={m} rows={rows} post={editing.post} under={editing.under} onClose={() => setEditing(null)} onSaved={reload} />}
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

export function DetailFields({ m, t, d, set, fixedCompany }: { m: Map; t: Template | undefined; d: Detail; set: (d: Detail) => void; fixedCompany?: boolean }) {
  if (!t) return null;
  return (
    <>
      {t.where === 'office' && !fixedCompany && (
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

/** For an added post: whether this person already holds its base post (and is in its company). */
export function onBase(m: Map, c: CustomInfo, id: string): boolean {
  const p = m.people.find((x) => x.id === id);
  return !!p && p.postKey === c.basedOn && (!c.companyId || p.companyIds.includes(c.companyId));
}

/** The details a post change needs for this row: an added post's company is its own. */
export const detailFor = (r: Row | undefined, d: Detail): Detail => (r?.custom?.companyId ? { ...d, companyId: r.custom.companyId } : d);

/**
 * Puts each person in a row's post. An added post (Fauzan's custom-posts-v1): the base post is set first for whoever
 * does not hold it yet (with the added post's name as their job title), then they are put in the added post. A plain
 * post: whoever is in an added post leaves it first (Prima would keep them on its list for when they return).
 */
export async function putInRow(m: Map, r: Row, ids: string[], names: Record<string, string>, d: Detail): Promise<{ done: number; waiting: number; failed: string[] }> {
  const c = r.custom;
  if (!c) {
    const failed: string[] = [];
    const go: string[] = [];
    for (const id of ids) {
      const was = m.people.find((x) => x.id === id)?.customId;
      try {
        if (was) await api.orgPostsAct('custom-hold', { id: was, userId: id, hold: false, reason: d.reason.trim() });
        go.push(id);
      } catch (e) {
        failed.push(`${names[id] ?? id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const res = await putIn(go, names, r.tpl!, r.title, d);
    return { ...res, failed: [...failed, ...res.failed] };
  }
  let done = 0;
  let waiting = 0;
  const failed: string[] = [];
  for (const id of ids) {
    const name = names[id] ?? id;
    try {
      if (!onBase(m, c, id)) {
        const res = (await api.orgPostsAct('set', body(id, c.basedOn, r.label, detailFor(r, d)))) as { pending?: boolean } | null;
        if (res && res.pending) {
          waiting++;
          failed.push(`${name}: ${c.basedOnLabel} waits for a second person to confirm. Put them in ${r.label} once it is confirmed.`);
          continue;
        }
      }
      await api.orgPostsAct('custom-hold', { id: c.id, userId: id, reason: d.reason.trim() });
      done++;
    } catch (e) {
      failed.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { done, waiting, failed };
}

/** Whether the details are complete for putting these people in the row's post (none needed when all hold the base post). */
export function detailOkFor(m: Map, r: Row | undefined, t: Template | undefined, ids: string[], d: Detail): boolean {
  if (r?.custom && ids.length && ids.every((id) => onBase(m, r.custom!, id))) return d.reason.trim().length >= 3;
  return detailOk(t, detailFor(r, d));
}

function PeopleInPost({ m, r, rows, can, amend, onClose, onChanged }: { m: Map; r: Row; rows: Row[]; can: boolean; amend: boolean; onClose: () => void; onChanged: () => void }) {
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
            {r.custom ? (
              <>
                Take <strong>{taking.name}</strong> out of {r.label}? They go back to {r.custom.basedOnLabel} and keep its access.
              </>
            ) : (
              <>
                Take <strong>{taking.name}</strong> out of {r.label}? They lose this post&apos;s access now and keep only their own record, clock, leave and claims.
              </>
            )}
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
                  if (r.custom) await api.orgPostsAct('custom-hold', { id: r.custom.id, userId: taking.id, hold: false, reason: d.reason.trim() });
                  else await api.orgPostsAct('clear', { userId: taking.id, reason: d.reason.trim() });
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
      {ADD_ON_POSTS.includes(r.key) && <AddOnPlace m={m} r={r} onChanged={onChanged} />}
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
          {r.custom && <p className="small muted">They need the post {r.custom.basedOnLabel}{r.custom.company ? ` in ${r.custom.company}` : ''}: whoever does not hold it yet is put in it first.</p>}
          <div className="form-grid">
            <DetailFields m={m} t={t} d={d} set={setD} fixedCompany={!!r.custom?.companyId} />
          </div>
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 10 }}
            disabled={!picked.length || !detailOkFor(m, r, t, picked, d) || act.busy}
            onClick={() =>
              act.run(async () => {
                const res = await putInRow(m, r, picked, names, d);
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
      {amend && !r.custom && <AmendPrimaPost r={r} onChanged={onChanged} />}
      <ErrorNotice error={act.error} />
    </Drawer>
  );
}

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
  // P191 (Fitri, 13 Dec 2026): the person's post from Staff posts, never an office level such as "Group HOD".
  const nowKey = m.people.find((p) => p.id === who.id)?.postKey ?? null;
  const nowPost = nowKey ? (rows.find((x) => x.key === nowKey) ?? null) : null;
  return (
    <Drawer title={`Put ${who.name} in a post`} sub={nowPost ? `Post now: ${nowPost.label}` : 'No post yet (staff)'} onClose={onClose}>
      <PostNow row={nowPost} />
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
                    {`${'  '.repeat(Math.min(x.depth, 6))}${x.label}${x.custom ? ' (added post)' : ''}`}
                  </option>
                ))}
            </Select>
          </Named>
          <div className="form-grid">
            <DetailFields m={m} t={t} d={d} set={setD} fixedCompany={!!r?.custom?.companyId} />
          </div>
          <p className="small muted">They get this post&apos;s access straight away.</p>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 8, marginTop: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!r || !detailOkFor(m, r, t, [who.id], d) || act.busy}
              onClick={() =>
                act.run(async () => {
                  const res = await putInRow(m, r!, [who.id], { [who.id]: who.name }, d);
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

function CustomPostForm({ m, rows, post, under, onClose, onSaved }: { m: Map; rows: Row[]; post: Row | null; under?: string; onClose: () => void; onSaved: () => void }) {
  const act = useAction();
  const c = post?.custom ?? null;
  const [label, setLabel] = useState(post?.label ?? '');
  const [like, setLike] = useState(c?.basedOn ?? rows.find((r) => r.key === under)?.tpl ?? '');
  const [companyId, setCompanyId] = useState(c?.companyId ?? '');
  const [unit, setUnit] = useState(c && post ? post.unit.split(' · ')[0] : '');
  const [boss, setBoss] = useState(c?.reportsToKey ?? under ?? '');
  const [duties, setDuties] = useState(post?.duties.join(NL) ?? '');
  const [reason, setReason] = useState(c ? '' : 'Added on Staff posts');
  const base = m.customs.bases.find((b) => b.key === like);
  const office = !!base?.office;
  const held = (post?.holders.length ?? 0) > 0;
  const lines = duties
    .split(NL)
    .map((x) => x.trim())
    .filter(Boolean);
  const name = label.trim().toLowerCase();
  // Prima refuses the name of one of its own posts, and the name of another added post in the same company.
  const clash = rows.some((r) => r.key !== post?.key && r.label.trim().toLowerCase() === name && (!r.custom || (r.custom.companyId ?? '') === (office ? companyId : '')));
  const dutiesOk = lines.length >= 1 && lines.length <= 12 && lines.every((x) => x.length <= 200);
  const ok = label.trim().length >= 2 && label.trim().length <= 80 && !!base && !!boss && !clash && dutiesOk && reason.trim().length >= 3 && (!office || !!companyId);
  const save = () =>
    act.run(async () => {
      await api.orgPostsAct('custom', {
        id: c?.id,
        label: label.trim(),
        basedOn: like,
        companyId: office ? companyId : null,
        unit: unit.trim(),
        reportsTo: boss,
        duties: lines,
        reason: reason.trim(),
      });
      onSaved();
      onClose();
    }, post ? 'Post saved.' : 'Post added. Now put people in it.');
  return (
    <Drawer title={post ? `Edit post: ${post.label}` : 'Add a post'} sub="A post Prima does not have, on the access of an existing post" onClose={onClose}>
      <div className="form-grid">
        <Named label="Post name">
          <input className="input" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="For example: Payroll Executive" autoFocus />
        </Named>
        {clash && <p className="small" style={{ color: 'var(--crit)' }}>There is already a post with this name: open it instead.</p>}
        <Named label="Uses the access of">
          <Select className="input" value={like} onChange={(e) => setLike(e.target.value)} searchable disabled={held}>
            <option value="">Choose the existing post whose access it uses…</option>
            {m.customs.bases.map((b) => (
              <option key={b.key} value={b.key}>
                {b.label}
              </option>
            ))}
          </Select>
        </Named>
        {office && (
          <Named label="Company">
            <Select className="input" value={companyId} onChange={(e) => setCompanyId(e.target.value)} searchable disabled={held}>
              <option value="">Choose the company…</option>
              {m.companies.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </Named>
        )}
        {held && <p className="small muted">Take the people out of the post to change whose access it uses or its company.</p>}
        <Named label="Department or unit (optional)">
          <input className="input" value={unit} maxLength={80} onChange={(e) => setUnit(e.target.value)} placeholder="Empty: the department of the post whose access it uses" />
        </Named>
        <Named label="Reports to">
          <Select className="input" value={boss} onChange={(e) => setBoss(e.target.value)} searchable>
            <option value="">Choose the post above…</option>
            {rows
              .filter((r) => r.key !== post?.key)
              .map((r) => (
                <option key={r.key} value={r.key}>
                  {`${'  '.repeat(Math.min(r.depth, 6))}${r.label}`}
                </option>
              ))}
          </Select>
        </Named>
        <Named label="Duties (one line each, 1 to 12)">
          <textarea className="input" rows={4} value={duties} maxLength={2600} onChange={(e) => setDuties(e.target.value)} placeholder="What this post does, one line each" />
        </Named>
        {!dutiesOk && duties.trim() !== '' && <p className="small" style={{ color: 'var(--crit)' }}>Write 1 to 12 duties, each up to 200 characters.</p>}
        <Named label="Reason (kept in the post history)">
          <input className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
        </Named>
      </div>
      <p className="small muted">People in this post keep exactly the access of the post it uses, with this name as their post. It gives no new permission.</p>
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

/**
 * P191 (Fitri, 13 Dec 2026): what the person's post gives them, as Prima's own posts set it: its duties, what it approves
 * or decides, and that its access (screens and rules) is exactly the post's.
 */
function PostNow({ row }: { row: Row | null }) {
  if (!row)
    return (
      <p className="small muted">
        No post yet: they have a staff member&apos;s own screens only (their details, clock, leave and claims). Their post gives them its
        access.
      </p>
    );
  return (
    <div className="small" style={{ marginBottom: 12 }}>
      <p>
        <strong>{row.label}</strong>
        {row.unit ? ` · ${row.unit}` : ''}
        {row.boss && row.boss !== '(top)' ? ` · reports to ${row.boss}` : ''}
      </p>
      {row.duties.length > 0 && (
        <ul>
          {row.duties.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      {row.approves.length > 0 && <p>Approves or decides: {row.approves.join('; ')}.</p>}
      <p className="muted">
        Their screens and permissions are exactly this post&apos;s, as Prima sets them. A new post replaces them straight away.
      </p>
    </div>
  );
}

/** P191: the IT team sees Staff posts differently from the CoS, DCoS, CEO and ACT Director; said plainly. */
function ItViewNote({ m }: { m: Map }) {
  const first = m.approvers[0];
  return (
    <div className="notice small" role="note" style={{ margin: '8px 0' }}>
      <strong>IT team view.</strong> You put people in posts, and each change waits for approval by{' '}
      {first ? `${first.name} (${first.post ?? 'Chief of Staff'})` : 'the Chief of Staff'}
      {m.approvers.length > 1 ? ' or the other approvers' : ''} before it takes effect. You do not take people out of posts. You see the
      people you can place and your own line of the org chart; the Chief of Staff, the Deputy, the CEO and the ACT Director see every line.
    </div>
  );
}

/**
 * P191: the post changes waiting for approval: approve, withdraw your own, or remind the approver by email.
 * P198 (Fitri, 14 Dec 2026: "when i click approve nothing happens"): the refusal showed under 68 rows, out of sight. Now
 * the message shows on the row pressed; a change already in place says so and Close just closes it; an approver can
 * refuse one, close every change already in place at once, or approve all of them in one go (asked first).
 */
export function WaitingAsks({ m, onChanged }: { m: Map; onChanged: () => void }) {
  const act = useAction();
  const toast = useToast();
  const inOffice = (api as { office?: boolean }).office === true;
  const [sent, setSent] = useState<Record<string, string>>({});
  const [pressed, setPressed] = useState<string | null>(null);
  const [bulk, setBulk] = useState<'already' | 'all' | 'mine' | null>(null);
  const [run, setRun] = useState<{ done: number; of: number; failed: { name: string; why: string }[]; busy: boolean } | null>(null);
  const to = m.approvers[0];
  const approvable = m.asks.filter((a) => a.canApprove);
  const already = approvable.filter((a) => a.already);
  // P199 (Fitri, 14 Dec 2026): the CoS needs no approval (upstream); her own asks from before 9 Dec are set by her now,
  // except those where someone changed the person's post after she asked (she checks those one by one).
  const ownNow = m.asks.filter((a) => a.canSetNow);
  const mineNow = ownNow.filter((a) => !a.changedSince);
  const busy = act.busy || !!run?.busy;
  const approve = (a: (typeof m.asks)[number]) =>
    api.orgPostsAct('set', { userId: a.userId, post: a.post, askId: a.id, reason: `Approved: ${a.reason}`.slice(0, 300) });
  const one = (a: (typeof m.asks)[number], fn: () => Promise<unknown>, ok: string) => {
    setPressed(a.id);
    void act.run(async () => {
      await fn();
      onChanged();
    }, ok);
  };
  const setNow = (a: (typeof m.asks)[number]) =>
    api.orgPostsAct('set', { userId: a.userId, post: a.post, askId: a.id, reason: a.reason.slice(0, 300) });
  const runBulk = async (list: typeof m.asks, fn: (a: (typeof m.asks)[number]) => Promise<unknown> = approve) => {
    setBulk(null);
    const failed: { name: string; why: string }[] = [];
    setRun({ done: 0, of: list.length, failed, busy: true });
    for (let i = 0; i < list.length; i++) {
      try {
        await fn(list[i]);
      } catch (e) {
        failed.push({ name: list[i].userName, why: e instanceof Error ? e.message : String(e) });
      }
      setRun({ done: i + 1, of: list.length, failed: [...failed], busy: true });
    }
    setRun({ done: list.length, of: list.length, failed, busy: false });
    toast(failed.length ? `${list.length - failed.length} done, ${failed.length} not done.` : `${list.length} done.`);
    onChanged();
  };
  return (
    <Card title="Waiting for approval" sub="Post changes that take effect once approved." flush>
      {ownNow.length > 0 && (
        <div className="notice small sp-bulk-run" role="note">
          You do not need approval for these: your post changes take effect at once. They were asked before 9 Dec, when money
          posts needed a second person. Set them now, or withdraw any that are no longer right.
        </div>
      )}
      {(approvable.length > 1 || mineNow.length > 1) && (
        <div className="sp-bulk">
          {bulk ? (
            <>
              <span>
                {bulk === 'already'
                  ? `Close the ${already.length} changes already in place?`
                  : bulk === 'mine'
                    ? `Set your ${mineNow.length} changes now? Each person's post is set as you asked.`
                    : `Approve all ${approvable.length} changes? Each person's post is set as asked.`}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busy}
                onClick={() =>
                  void (bulk === 'mine' ? runBulk(mineNow, setNow) : runBulk(bulk === 'already' ? already : approvable))
                }
              >
                Yes
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setBulk(null)}>
                No
              </button>
            </>
          ) : (
            <>
              {mineNow.length > 1 && (
                <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => setBulk('mine')}>
                  {`Set all ${mineNow.length} now`}
                </button>
              )}
              {already.length > 0 && (
                <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setBulk('already')}>
                  {`Close ${already.length} already in place`}
                </button>
              )}
              {approvable.length > 1 && (
                <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => setBulk('all')}>
                  {`Approve all ${approvable.length}`}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {run && (
        <div className={`notice small sp-bulk-run${run.failed.length ? ' is-warn' : ''}`} role="status" aria-live="polite">
          {run.busy ? `Working: ${run.done} of ${run.of}…` : `Finished: ${run.of - run.failed.length} of ${run.of} done.`}
          {run.failed.length > 0 && (
            <ul>
              {run.failed.slice(0, 20).map((f, i) => (
                <li key={i}>
                  <strong>{f.name}</strong>: {f.why}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ul className="list" style={{ margin: 0 }}>
        {m.asks.map((a) => (
          <li key={a.id} className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '8px 12px' }}>
            {a.already ? <Chip tone="ok">already in place</Chip> : <Chip tone="warn">waiting</Chip>}
            {a.changedSince && !a.already && !a.closed && <Chip tone="info">post changed since asked</Chip>}
            {a.closed && <Chip tone="crit">account closed</Chip>}
            <span>
              <strong>{a.userName}</strong> to {a.postLabel}
              <span className="muted small">
                {' '}
                · asked by {a.createdBy}
                {a.itAsk ? ' (IT team)' : ''}: {a.reason}
              </span>
            </span>
            <span className="row" style={{ gap: 6, marginLeft: 'auto' }}>
              {a.canApprove && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busy}
                  title={a.already ? 'This person already holds this post; closing marks the change done.' : undefined}
                  onClick={() => one(a, () => approve(a), a.already ? 'Closed: already in this post.' : 'Approved and set.')}
                >
                  {a.already ? 'Close' : 'Approve'}
                </button>
              )}
              {a.canApprove && !a.already && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() =>
                    one(a, () => api.integrityAct('post_ask.step', { id: a.id, action: 'refuse', note: 'Refused on Staff posts.' }), 'Refused.')
                  }
                >
                  Refuse
                </button>
              )}
              {a.mine && a.itAsk && inOffice && to && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy || !!sent[a.id]}
                  onClick={() =>
                    void act.run(async () => {
                      setPressed(a.id);
                      const r = await officeFetch<{ to_name: string }>('POST', '/api/prima/post-asks/remind', { ask_id: a.id });
                      setSent((s) => ({ ...s, [a.id]: r.to_name }));
                    })
                  }
                >
                  {sent[a.id] ? `Reminder sent to ${sent[a.id]}` : `Remind ${to.name.split(' ')[0]} by email`}
                </button>
              )}
              {a.canSetNow && (
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busy}
                  title={a.changedSince ? "Someone changed this person's post after you asked; check it is still right." : undefined}
                  onClick={() => one(a, () => setNow(a), a.already ? 'Closed: already in this post.' : 'Set.')}
                >
                  {a.already ? 'Close' : 'Set now'}
                </button>
              )}
              {a.mine && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() =>
                    one(a, () => api.integrityAct('post_ask.step', { id: a.id, action: 'withdraw', note: 'Withdrawn on Staff posts.' }), 'Withdrawn.')
                  }
                >
                  Withdraw
                </button>
              )}
            </span>
            {a.closed && (
              <div className="sp-row-err muted small">
                This account is closed (merged into their other account), so it cannot be set. Withdraw it and set the person directly.
              </div>
            )}
            {act.error && pressed === a.id && (
              <div className="sp-row-err">
                <ErrorNotice error={act.error} />
              </div>
            )}
          </li>
        ))}
      </ul>
      {act.error && !m.asks.some((a) => a.id === pressed) && <ErrorNotice error={act.error} />}
    </Card>
  );
}

interface SameSignIn {
  user_id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  last_sign_in: string | null;
  prima_id: string | null;
  same: boolean;
}
interface SameGroup {
  name: string;
  done: boolean;
  suggested_main: string;
  sign_ins: SameSignIn[];
}

/**
 * P191b (Fitri, 13 Dec 2026: "some of the staff posts assignment cause duplication and redundant data"): people with
 * several office sign-ins (a company email and an outlook.com one) had a Prima account each, so they showed twice here.
 * Owners and admins make them one person: every sign-in opens one Prima account (the one with the post is kept, the
 * other closed). Each sign-in keeps its own office chats, tasks and files. The office refuses everyone else (hidden).
 */
export function SamePerson({ onChanged }: { onChanged: () => void }) {
  const act = useAction();
  const [groups, setGroups] = useState<SameGroup[] | null>(null);
  const [main, setMain] = useState<Record<string, string>>({});
  const load = () =>
    officeFetch<{ groups: SameGroup[] }>('GET', '/api/prima/same-person')
      .then((r) => setGroups(r.groups))
      .catch(() => setGroups([]));
  useEffect(() => {
    void load();
  }, []);
  const open = (groups ?? []).filter((g) => !g.done);
  if (!open.length) return null;
  const when = (s: SameSignIn) => (s.last_sign_in ? s.last_sign_in.slice(0, 10) : 'never');
  return (
    <Card
      title="Same person, several sign-ins"
      sub="These people sign in with more than one email, so Prima had an account for each. Make each one person: all their sign-ins then open one Prima account, with one post."
      flush
    >
      <ul className="list" style={{ margin: 0 }}>
        {open.map((g) => {
          const pick = main[g.name] ?? g.suggested_main;
          return (
            <li key={g.name} style={{ padding: '10px 12px' }}>
              <strong>{g.name}</strong>
              <div className="small" style={{ margin: '6px 0' }}>
                {g.sign_ins.map((s) => (
                  <label key={s.user_id} className="row" style={{ gap: 8, alignItems: 'center' }}>
                    <input type="radio" name={`main-${g.name}`} checked={pick === s.user_id} disabled={!s.active} onChange={() => setMain((x) => ({ ...x, [g.name]: s.user_id }))} />
                    <span>
                      {s.email} · {s.role} · last sign-in {when(s)}
                      {!s.active ? ' · no longer used' : ''}
                      {s.same ? ' · already one person' : ''}
                    </span>
                  </label>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={act.busy}
                onClick={() =>
                  void act.run(async () => {
                    for (const s of g.sign_ins)
                      if (s.user_id !== pick && !s.same)
                        await officeFetch('POST', '/api/prima/same-person', { main_user_id: pick, other_user_id: s.user_id });
                    await load();
                    onChanged();
                  }, 'Made one person.')
                }
              >
                Make one person
              </button>
            </li>
          );
        })}
      </ul>
      <p className="small muted" style={{ padding: '0 12px' }}>
        The chosen sign-in is the main one. Prima keeps the account that holds a post and closes the other. Each sign-in keeps its own office chats, tasks and files.
      </p>
      <ErrorNotice error={act.error} />
    </Card>
  );
}

/**
 * P192 (Agentic Office, Fitri 13 Dec 2026: "why I cant people in some posts?", then "yes proceed"): the four posts that
 * sit on top of a person's own post are set here, each its own way. Sector Head: a company head of the sector (company
 * sectors). Deputy Finance Director: a Finance team leader named deputy of Finance (as on the org chart). Credit officer
 * and Branch Manager: one field on the person's account (setAddOn). The CEO, the Chief of Staff or the Deputy sets them.
 */
function AddOnPlace({ m, r, onChanged }: { m: Map; r: Row; onChanged: () => void }) {
  const a = m.addOns;
  if (!a) return <p className="small muted">The CEO, the Chief of Staff or the Deputy Chief of Staff sets this post.</p>;
  if (r.key === 'sector_head') return <SectorHeadPlace m={m} onChanged={onChanged} />;
  if (r.key === 'finance_deputy_director') return <DeputyFdPlace a={a} onChanged={onChanged} />;
  return <FieldPostPlace a={a} r={r} onChanged={onChanged} />;
}

type AddOns = NonNullable<Map['addOns']>;

function ReasonAnd({ reason, setReason, children }: { reason: string; setReason: (v: string) => void; children: React.ReactNode }) {
  return (
    <>
      <Named label="Reason">
        <input className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
      </Named>
      <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        {children}
      </div>
    </>
  );
}

/** Credit officer or Branch Manager: put a person in (a branch for a Branch Manager), or take a holder off. */
function FieldPostPlace({ a, r, onChanged }: { a: AddOns; r: Row; onChanged: () => void }) {
  const act = useAction();
  const branchPost = r.key === 'branch_manager';
  const [branch, setBranch] = useState('');
  const [who, setWho] = useState('');
  const [reason, setReason] = useState('');
  const b = a.branches.find((x) => x.id === branch) ?? null;
  const choices = a.people.filter((p) => !p.creditOfficer && !p.branchId && (!branchPost || (b ? p.companyIds.includes(b.companyId) : false)));
  const holders = branchPost ? a.people.filter((p) => p.branchId) : a.people.filter((p) => p.creditOfficer);
  const send = (userId: string, on: boolean, name: string) =>
    act.run(async () => {
      await api.orgPostsAct('addon', { post: r.key, userId, on, branchId: on && branchPost ? branch : null, reason: reason.trim() });
      setWho('');
      onChanged();
    }, on ? `${name} is now ${r.label}.` : `${name} is no longer ${r.label}.`);
  const ok = reason.trim().length >= 3 && !act.busy;
  return (
    <div className="panel" style={{ padding: 12, marginTop: 12 }}>
      <h3 className="small">Put a person in</h3>
      <p className="small muted">
        {branchPost
          ? 'A Branch Manager runs one branch of a company they work for, one manager to a branch. Their own post stays.'
          : 'The credit officer watches PWVSB financing to the companies. Their own post stays.'}
      </p>
      <div className="form-grid">
        {branchPost && (
          <Named label="Branch">
            <Select className="input" value={branch} onChange={(e) => (setBranch(e.target.value), setWho(''))} searchable>
              <option value="">Choose the branch…</option>
              {a.branches.map((x) => (
                <option key={x.id} value={x.id} disabled={!!x.managerId}>
                  {`${x.company} · ${x.name}${x.managerName ? ` (managed by ${x.managerName})` : ''}`}
                </option>
              ))}
            </Select>
          </Named>
        )}
        <Named label="Person">
          <Select className="input" value={who} onChange={(e) => setWho(e.target.value)} searchable disabled={branchPost && !b}>
            <option value="">{branchPost && !b ? 'Choose the branch first' : 'Choose the person…'}</option>
            {choices.map((p) => (
              <option key={p.id} value={p.id}>
                {`${p.name} · ${p.title}`}
              </option>
            ))}
          </Select>
        </Named>
      </div>
      {branchPost && b && !choices.length && <p className="small muted">Nobody of {b.company} can take it: they are already the credit officer or manage a branch.</p>}
      <ReasonAnd reason={reason} setReason={setReason}>
        <button type="button" className="btn btn-primary" disabled={!who || !ok} onClick={() => send(who, true, choices.find((p) => p.id === who)?.name ?? '')}>
          <UserPlusIcon size={16} aria-hidden="true" /> Put in this post
        </button>
      </ReasonAnd>
      {holders.length > 0 && (
        <>
          <h3 className="small" style={{ marginTop: 12 }}>
            Take off
          </h3>
          <ul className="list">
            {holders.map((h) => (
              <li key={h.id} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                <span>
                  <strong>{h.name}</strong>
                  {branchPost && <span className="muted small"> · {a.branches.find((x) => x.id === h.branchId)?.name ?? h.branchId}</span>}
                </span>
                <button type="button" className="btn btn-sm" disabled={!ok} onClick={() => send(h.id, false, h.name)}>
                  Take off
                </button>
              </li>
            ))}
          </ul>
          {reason.trim().length < 3 && <p className="small muted">Write the reason above first.</p>}
        </>
      )}
    </div>
  );
}

/** Deputy Finance Director: a Finance team leader named deputy of Finance; the head of Finance stays as named. */
function DeputyFdPlace({ a, onChanged }: { a: AddOns; onChanged: () => void }) {
  const act = useAction();
  const [who, setWho] = useState('');
  const [reason, setReason] = useState('');
  const f = a.finance;
  const set = (deputyId: string | null) =>
    act.run(async () => {
      await api.orgSetHead({ unit: 'd_finance', headId: f.headId, deputyId, reason: reason.trim() });
      setWho('');
      onChanged();
    }, deputyId ? 'Deputy Finance Director named.' : 'Deputy Finance Director taken off.');
  const ok = reason.trim().length >= 3 && !act.busy;
  return (
    <div className="panel" style={{ padding: 12, marginTop: 12 }}>
      <h3 className="small">Name the Deputy Finance Director</h3>
      <p className="small muted">
        A Finance team leader, named deputy of Finance (the same as on the org chart). They still lead their own team. Head of Finance now:{' '}
        {f.headName ?? 'not named'}. Deputy now: {f.deputyName ?? 'nobody'}.
      </p>
      <Named label="Finance team leader">
        <Select className="input" value={who} onChange={(e) => setWho(e.target.value)} searchable>
          <option value="">Choose the team leader…</option>
          {f.leaders
            .filter((p) => p.id !== f.deputyId)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {`${p.name}${p.team ? ` · team ${p.team}` : ''}`}
              </option>
            ))}
        </Select>
      </Named>
      {!f.leaders.length && <p className="small muted">No Finance team leaders yet: put someone in Finance team leader first.</p>}
      <ReasonAnd reason={reason} setReason={setReason}>
        <button type="button" className="btn btn-primary" disabled={!who || !ok} onClick={() => set(who)}>
          <UserPlusIcon size={16} aria-hidden="true" /> Name as deputy
        </button>
        {f.deputyId && (
          <button type="button" className="btn" disabled={!ok} onClick={() => set(null)}>
            Take off {f.deputyName}
          </button>
        )}
      </ReasonAnd>
    </div>
  );
}

/** Sector Head: the head of one of the sector's companies (Fauzan, 28 Nov 2026); a new sector takes up to 5 companies. */
function SectorHeadPlace({ m, onChanged }: { m: Map; onChanged: () => void }) {
  const act = useAction();
  const s = m.sectors;
  const [sector, setSector] = useState(s.list[0]?.id ?? '');
  const [who, setWho] = useState('');
  const [reason, setReason] = useState('');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const isNew = sector === 'new';
  const cur = s.list.find((x) => x.id === sector) ?? null;
  const ids = isNew ? picked : (cur?.companies.map((c) => c.id) ?? []);
  const heads = s.heads.filter((h) => h.companyId && ids.includes(h.companyId));
  const ok = reason.trim().length >= 3 && !act.busy;
  const save = (headId: string | null) =>
    act.run(async () => {
      await api.orgPostsAct('sector', isNew ? { name: name.trim(), companyIds: picked, headId, reason: reason.trim() } : { id: cur!.id, name: cur!.name, companyIds: ids, headId, reason: reason.trim() });
      setWho('');
      if (isNew) {
        setName('');
        setPicked([]);
      }
      onChanged();
    }, headId ? 'Sector Head named.' : 'Sector Head taken off.');
  return (
    <div className="panel" style={{ padding: 12, marginTop: 12 }}>
      <h3 className="small">Name a Sector Head</h3>
      <p className="small muted">A Sector Head leads up to {s.max} companies and still heads their own company: choose the sector, then one of its company heads.</p>
      <Named label="Sector">
        <Select className="input" value={sector} onChange={(e) => (setSector(e.target.value), setWho(''))}>
          {s.list.map((x) => (
            <option key={x.id} value={x.id}>
              {`${x.name} (${x.companies.length} companies)${x.head ? ` · head ${x.head.name}` : ' · no head'}`}
            </option>
          ))}
          <option value="new">A new sector…</option>
        </Select>
      </Named>
      {isNew && (
        <>
          <Named label="Sector name">
            <input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Named>
          <div className="posts-pick" role="group" aria-label="Companies">
            {s.notInSector.map((c) => (
              <label key={c.id} className="row small" style={{ gap: 8 }}>
                <input
                  type="checkbox"
                  checked={picked.includes(c.id)}
                  disabled={!picked.includes(c.id) && picked.length >= s.max}
                  onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))}
                />
                <span>{c.name}</span>
              </label>
            ))}
            {!s.notInSector.length && <p className="muted small">Every company is in a sector already.</p>}
          </div>
        </>
      )}
      <Named label="Sector Head">
        <Select className="input" value={who} onChange={(e) => setWho(e.target.value)} searchable disabled={!ids.length}>
          <option value="">{ids.length ? 'Choose a company head…' : 'Choose the companies first'}</option>
          {heads.map((h) => (
            <option key={h.id} value={h.id}>
              {`${h.name} · ${h.title}`}
            </option>
          ))}
        </Select>
      </Named>
      {ids.length > 0 && !heads.length && <p className="small muted">These companies have no company head yet: put someone in Company manager first.</p>}
      <ReasonAnd reason={reason} setReason={setReason}>
        <button type="button" className="btn btn-primary" disabled={!who || !ok || (isNew && (name.trim().length < 2 || !picked.length))} onClick={() => save(who)}>
          <UserPlusIcon size={16} aria-hidden="true" /> Name as Sector Head
        </button>
        {!isNew && cur?.head && (
          <button type="button" className="btn" disabled={!ok} onClick={() => save(null)}>
            Take off {cur.head.name}
          </button>
        )}
      </ReasonAnd>
    </div>
  );
}
