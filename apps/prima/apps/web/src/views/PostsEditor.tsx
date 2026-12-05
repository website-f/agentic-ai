import { useEffect, useMemo, useState } from 'react';
import { PlusIcon, TreeStructureIcon, UserPlusIcon } from '@phosphor-icons/react';
import { Select } from '../SearchSelect';
import { Named } from '../named';
import { useApp } from '../App';
import { Card, Empty, Stat, Stats } from '../kit';
import { Chip, Drawer, ErrorNotice, Loading, useAction, useLoad } from '../ui';
import { DataTable, type DtColumn, type DtFilter } from '../DataTable';
import { onStructureChanged, structure, type OrgUnitRow, type PositionRow, type Structure, type StructureMember } from '../api/structure';

/**
 * P176 (Fitri, 5 Dec 2026: "we prioritize staff posts, so all staff posts must be the main and org chart is based on the
 * staff posts. and then editing and adding must exist in staff posts as well. make it seamless and user friendly").
 *
 * The posts of the organisation, as one list: add a post, change it (name, department, who it reports to, planned
 * number, duties), put people in it or take them out, delete it. The org chart is drawn from this list: each post sits
 * under the post it reports to, and a person reports to whoever holds the post above theirs (the office keeps their
 * reporting line in step, and the line goes on to Prima's chart on the next sync). Whoever may change the organisation
 * in the office (org.manage or members.manage, or the head of HR) sees the buttons; the office checks every change.
 */

type Status = 'filled' | 'vacant' | 'short' | 'over' | 'open';

interface Row {
  p: PositionRow;
  depth: number;
  unit: string;
  boss: PositionRow | null;
  holders: StructureMember[];
  status: Status;
}

const STATUS_WORD: Record<Status, string> = {
  filled: 'Filled',
  vacant: 'Vacant',
  short: 'Short of plan',
  over: 'Over plan',
  open: 'No plan set',
};
const STATUS_TONE: Record<Status, 'ok' | 'crit' | 'warn' | 'info' | 'neutral'> = {
  filled: 'ok',
  vacant: 'crit',
  short: 'warn',
  over: 'info',
  open: 'neutral',
};

function unitPath(units: Map<string, OrgUnitRow>, id: string): string {
  const out: string[] = [];
  let at = units.get(id);
  for (let n = 0; at && n < 12; n++) {
    out.unshift(at.name);
    at = at.parent_id ? units.get(at.parent_id) : undefined;
  }
  return out.join(' › ');
}

/** The posts top down: each post right after the post it reports to, deeper ones indented. */
export function postRows(s: Structure): Row[] {
  const units = new Map(s.units.map((u) => [u.id, u]));
  const byId = new Map(s.positions.map((p) => [p.id, p]));
  const kids = new Map<string, PositionRow[]>();
  for (const p of s.positions) {
    const parent = p.reports_to_id && byId.has(p.reports_to_id) ? p.reports_to_id : '';
    kids.set(parent, [...(kids.get(parent) ?? []), p]);
  }
  for (const list of kids.values()) list.sort((a, b) => a.sort - b.sort || a.title.localeCompare(b.title));
  const holders = new Map<string, StructureMember[]>();
  for (const m of s.members) if (m.is_active && m.position_id) holders.set(m.position_id, [...(holders.get(m.position_id) ?? []), m]);
  const out: Row[] = [];
  const seen = new Set<string>();
  const walk = (parent: string, depth: number) => {
    for (const p of kids.get(parent) ?? []) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const h = (holders.get(p.id) ?? []).sort((a, b) => a.name.localeCompare(b.name));
      const plan = p.headcount;
      const status: Status = !h.length ? 'vacant' : plan == null ? (h.length ? 'filled' : 'open') : h.length < plan ? 'short' : h.length > plan ? 'over' : 'filled';
      out.push({ p, depth, unit: unitPath(units, p.unit_id), boss: p.reports_to_id ? byId.get(p.reports_to_id) ?? null : null, holders: h, status });
      walk(p.id, depth + 1);
    }
  };
  walk('', 0);
  return out;
}

/** Every post that sits under this one (a post cannot report to its own sub-post). */
function below(s: Structure, id: string): Set<string> {
  const out = new Set<string>([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of s.positions)
      if (p.reports_to_id && out.has(p.reports_to_id) && !out.has(p.id)) {
        out.add(p.id);
        grew = true;
      }
  }
  return out;
}

export function PostsEditor() {
  const { go, canOpen } = useApp();
  const load = useLoad(() => structure.get(), []);
  const { reload } = load;
  useEffect(() => onStructureChanged(reload), [reload]);
  const [editing, setEditing] = useState<{ post: PositionRow | null; parent?: PositionRow } | null>(null);
  const [people, setPeople] = useState<PositionRow | null>(null);
  const [placing, setPlacing] = useState<StructureMember | null>(null);
  const s = load.data;
  const rows = useMemo(() => (s ? postRows(s) : []), [s]);
  if (load.error && !s)
    return (
      <Card title="Posts">
        <ErrorNotice error={load.error} />
        <p className="muted small">The posts are kept by the Agentic Office. Open Prima from the office to see and change them.</p>
      </Card>
    );
  if (!s) return <Loading what="the posts" />;
  const can = s.can_edit;
  const noPost = s.members.filter((m) => m.is_active && !m.position_id).sort((a, b) => a.name.localeCompare(b.name));
  const vacant = rows.filter((r) => r.status === 'vacant').length;
  const short = rows.filter((r) => r.status === 'short').length;
  const columns: DtColumn<Row>[] = [
    {
      id: 'post',
      label: 'Post',
      value: (r) => r.p.title,
      sort: false,
      phone: 'title',
      render: (r) => (
        <span className="post-name" style={{ paddingLeft: `${Math.min(r.depth, 8) * 1.1}rem` }}>
          {r.depth > 0 && <span className="muted" aria-hidden="true">└ </span>}
          <strong>{r.p.title}</strong>
          {r.p.title_ms && <span className="muted small"> · {r.p.title_ms}</span>}
        </span>
      ),
    },
    { id: 'unit', label: 'Department', value: (r) => r.unit, phone: 'sub', hideBelow: 900 },
    { id: 'boss', label: 'Reports to', value: (r) => r.boss?.title ?? '(top)', hideBelow: 700 },
    {
      id: 'holders',
      label: 'People in this post',
      value: (r) => r.holders.map((h) => h.name).join(', '),
      render: (r) =>
        r.holders.length ? (
          <span className="post-holders">
            {r.holders.map((h) => (
              <Chip key={h.user_id} tone="neutral">
                {h.name}
              </Chip>
            ))}
          </span>
        ) : (
          <Chip tone="crit">Vacant</Chip>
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
          {r.p.headcount != null ? ` / ${r.p.headcount}` : ''}
        </Chip>
      ),
    },
    { id: 'duties', label: 'Duties', value: (r) => r.p.duties ?? '', hideBelow: 1200, render: (r) => <span className="small muted">{(r.p.duties ?? '').slice(0, 140)}</span> },
  ];
  const filters: DtFilter<Row>[] = [
    { id: 'unit', label: 'Department', value: (r) => r.unit },
    { id: 'status', label: 'Status', value: (r) => r.status, optionLabel: (v) => STATUS_WORD[v as Status] ?? v },
  ];
  return (
    <>
      <Card
        title="Posts"
        sub="Every post in the organisation, top down. The org chart is drawn from this list: a person reports to whoever holds the post above theirs."
        actions={
          <>
            {can && (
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
            <strong>Add a post</strong> (button above): its name, its department and the post it reports to.
          </li>
          <li>
            <strong>Put people in it</strong>: open the post (or its ⋯ menu) and choose <em>People in this post</em>. Their
            manager becomes whoever holds the post above.
          </li>
          <li>
            <strong>Change or delete</strong> a post from its ⋯ menu. The org chart and everyone&apos;s reporting line follow at once.
          </li>
        </ol>
        {!can && <p className="muted small">You can see the posts. HR or an office administrator adds and changes them.</p>}
        <Stats>
          <Stat label="Posts" value={rows.length} />
          <Stat label="Vacant" value={vacant} tone={vacant ? 'crit' : 'ok'} />
          <Stat label="Short of plan" value={short} tone={short ? 'warn' : 'ok'} />
          <Stat label="People with no post" value={noPost.length} tone={noPost.length ? 'warn' : 'ok'} />
        </Stats>
      </Card>
      <DataTable
        label="Posts"
        stateKey="posts.office"
        rows={rows}
        rowKey={(r) => r.p.id}
        columns={columns}
        filters={filters}
        exportName="staff-posts"
        searchText={(r) => `${r.p.title} ${r.p.title_ms ?? ''} ${r.unit} ${r.holders.map((h) => `${h.name} ${h.job_title ?? ''}`).join(' ')}`}
        searchPlaceholder="Find a post, department or person"
        rowTone={(r) => (r.status === 'vacant' ? 'crit' : r.status === 'short' ? 'warn' : undefined)}
        onRowClick={(r) => setPeople(r.p)}
        actions={(r) => [
          { label: 'People in this post', onClick: () => setPeople(r.p) },
          ...(can
            ? [
                { label: 'Edit post', onClick: () => setEditing({ post: r.p }) },
                { label: 'Add a post under this one', onClick: () => setEditing({ post: null, parent: r.p }) },
              ]
            : []),
        ]}
        onDelete={can ? (r) => structure.removePosition(r.p.id, true) : undefined}
        deleteLabel="Delete post"
        deleteNote="The people in it move to “No post”; the posts under it move up to the post above."
        empty={
          <Empty title="No posts yet." action={can ? <button className="btn btn-primary" onClick={() => setEditing({ post: null })}>Add the first post</button> : undefined}>
            Add the top post first (for example the CEO), then the posts that report to it.
          </Empty>
        }
      />
      {noPost.length > 0 && (
        <Card title="People with no post" sub="Put each person in their post so they appear in the right place on the org chart." flush>
          <DataTable
            label="People with no post"
            stateKey="posts.nopost"
            rows={noPost}
            rowKey={(m) => m.user_id}
            columns={[
              { id: 'name', label: 'Name', value: (m) => m.name, phone: 'title' },
              { id: 'title', label: 'Job title', value: (m) => m.job_title ?? '' },
              { id: 'where', label: 'Company / department', value: (m) => [m.branch_name, m.department_name].filter(Boolean).join(' · ') },
            ]}
            actions={can ? (m) => [{ label: 'Put in a post', onClick: () => setPlacing(m) }] : undefined}
            onRowClick={can ? (m) => setPlacing(m) : undefined}
          />
        </Card>
      )}
      {editing && <PostForm s={s} post={editing.post} parent={editing.parent} onClose={() => setEditing(null)} />}
      {people && <PeopleInPost s={s} post={people} can={can} onClose={() => setPeople(null)} onEdit={() => (setEditing({ post: people }), setPeople(null))} />}
      {placing && <PlaceMember s={s} m={placing} onClose={() => setPlacing(null)} />}
    </>
  );
}

function PostForm({ s, post, parent, onClose }: { s: Structure; post: PositionRow | null; parent?: PositionRow; onClose: () => void }) {
  const act = useAction();
  const units = useMemo(() => new Map(s.units.map((u) => [u.id, u])), [s]);
  const unitChoices = useMemo(
    () => s.units.filter((u) => !u.hidden).map((u) => ({ id: u.id, label: unitPath(units, u.id) })).sort((a, b) => a.label.localeCompare(b.label)),
    [s, units],
  );
  const blocked = useMemo(() => (post ? below(s, post.id) : new Set<string>()), [s, post]);
  const bossChoices = useMemo(() => postRows(s).filter((r) => !blocked.has(r.p.id)), [s, blocked]);
  const [title, setTitle] = useState(post?.title ?? '');
  const [titleMs, setTitleMs] = useState(post?.title_ms ?? '');
  const [unitId, setUnitId] = useState(post?.unit_id ?? parent?.unit_id ?? '');
  const [boss, setBoss] = useState(post ? post.reports_to_id ?? '' : parent?.id ?? '');
  const [plan, setPlan] = useState(post?.headcount != null ? String(post.headcount) : '');
  const [duties, setDuties] = useState(post?.duties ?? '');
  const planNum = plan.trim() === '' ? null : Math.max(0, Math.min(999, Math.round(Number(plan))));
  const ok = title.trim().length > 0 && !!unitId && (plan.trim() === '' || Number.isFinite(Number(plan)));
  const save = () =>
    act.run(async () => {
      const body = { title: title.trim(), title_ms: titleMs.trim() || null, unit_id: unitId, reports_to_id: boss || null, headcount: planNum, duties: duties.trim() || null };
      if (post) await structure.updatePosition(post.id, body);
      else await structure.addPosition(body);
      onClose();
    }, post ? 'Post saved. The org chart follows.' : 'Post added. Now put people in it.');
  return (
    <Drawer title={post ? `Edit post: ${post.title}` : parent ? `Add a post under ${parent.title}` : 'Add a post'} onClose={onClose}>
      <div className="form-grid">
        <Named label="Post name">
          <input className="input" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} placeholder="For example: HR Executive" autoFocus />
        </Named>
        <Named label="Name in Malay (optional)">
          <input className="input" value={titleMs} maxLength={160} onChange={(e) => setTitleMs(e.target.value)} placeholder="Contoh: Eksekutif HR" />
        </Named>
        <Named label="Department">
          <Select className="input" value={unitId} onChange={(e) => setUnitId(e.target.value)} searchable>
            <option value="">Choose the department…</option>
            {unitChoices.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
              </option>
            ))}
          </Select>
        </Named>
        <Named label="Reports to (post)">
          <Select className="input" value={boss} onChange={(e) => setBoss(e.target.value)} searchable>
            <option value="">Nobody (a top post)</option>
            {bossChoices.map((r) => (
              <option key={r.p.id} value={r.p.id}>
                {`${r.p.title}${r.holders.length ? ` (${r.holders.map((h) => h.name).join(', ')})` : ''}`}
              </option>
            ))}
          </Select>
        </Named>
        <Named label="Planned number of people (optional)">
          <input className="input" inputMode="numeric" value={plan} onChange={(e) => setPlan(e.target.value.replace(/[^0-9]/g, ''))} placeholder="For example: 2" />
        </Named>
        <Named label="Duties (optional)">
          <textarea className="input" rows={5} value={duties} maxLength={4000} onChange={(e) => setDuties(e.target.value)} placeholder="What this post does, one line each" />
        </Named>
      </div>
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

function PeopleInPost({ s, post, can, onClose, onEdit }: { s: Structure; post: PositionRow; can: boolean; onClose: () => void; onEdit: () => void }) {
  const act = useAction();
  const [pick, setPick] = useState('');
  const row = postRows(s).find((r) => r.p.id === post.id);
  const holders = row?.holders ?? [];
  const bossHolders = row?.boss ? postRows(s).find((r) => r.p.id === row.boss!.id)?.holders ?? [] : [];
  const choices = s.members.filter((m) => m.is_active && m.position_id !== post.id).sort((a, b) => a.name.localeCompare(b.name));
  const posTitle = new Map(s.positions.map((p) => [p.id, p.title]));
  return (
    <Drawer title={post.title} sub={row ? `${row.unit}${row.boss ? ` · reports to ${row.boss.title}` : ' · a top post'}` : undefined} onClose={onClose}>
      <h3 className="small">People in this post</h3>
      {holders.length ? (
        <ul className="list">
          {holders.map((h) => (
            <li key={h.user_id} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
              <span>
                <strong>{h.name}</strong>
                {h.job_title && <span className="muted small"> · {h.job_title}</span>}
              </span>
              {can && (
                <button type="button" className="btn btn-sm" disabled={act.busy} onClick={() => act.run(() => structure.setPosition(h.user_id, null, false), `${h.name} taken out of the post.`)}>
                  Take out
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nobody holds this post yet.</p>
      )}
      {row?.boss && (
        <p className="small muted">
          They report to {bossHolders.length ? bossHolders.map((h) => h.name).join(' or ') : `the holder of ${row.boss.title} (vacant now)`}.
        </p>
      )}
      {can && (
        <>
          <h3 className="small" style={{ marginTop: 16 }}>
            Put someone in this post
          </h3>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <Select className="input" value={pick} onChange={(e) => setPick(e.target.value)} searchable aria-label="Person">
              <option value="">Choose a person…</option>
              {choices.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {`${m.name}${m.position_id ? ` (now: ${posTitle.get(m.position_id) ?? 'another post'})` : ' (no post)'}`}
                </option>
              ))}
            </Select>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!pick || act.busy}
              onClick={() =>
                act.run(async () => {
                  await structure.assign([pick], post.id);
                  setPick('');
                }, 'Done. Their reporting line follows the post.')
              }
            >
              <UserPlusIcon size={16} aria-hidden="true" /> Put in this post
            </button>
          </div>
        </>
      )}
      {post.duties && (
        <>
          <h3 className="small" style={{ marginTop: 16 }}>
            Duties
          </h3>
          <p className="small" style={{ whiteSpace: 'pre-line' }}>
            {post.duties}
          </p>
        </>
      )}
      <ErrorNotice error={act.error} />
      {can && (
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button type="button" className="btn" onClick={onEdit}>
            Edit this post
          </button>
        </div>
      )}
    </Drawer>
  );
}

function PlaceMember({ s, m, onClose }: { s: Structure; m: StructureMember; onClose: () => void }) {
  const act = useAction();
  const [pick, setPick] = useState('');
  const rows = useMemo(() => postRows(s), [s]);
  return (
    <Drawer title={`Put ${m.name} in a post`} sub={[m.job_title, m.branch_name, m.department_name].filter(Boolean).join(' · ')} onClose={onClose}>
      <Named label="Post">
        <Select className="input" value={pick} onChange={(e) => setPick(e.target.value)} searchable>
          <option value="">Choose the post…</option>
          {rows.map((r) => (
            <option key={r.p.id} value={r.p.id}>
              {`${r.p.title} · ${r.unit}`}
            </option>
          ))}
        </Select>
      </Named>
      <p className="small muted">Their reporting line becomes whoever holds the post above the one you choose.</p>
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button type="button" className="btn btn-primary" disabled={!pick || act.busy} onClick={() => act.run(async () => { await structure.assign([m.user_id], pick); onClose(); }, `${m.name} is in the post.`)}>
          Put in the post
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Drawer>
  );
}
