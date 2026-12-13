import { Help } from '../help';
import { Named } from '../named';
import { Fragment, useMemo, useState } from 'react';
import { api } from '../api';
import { Chip, Drawer, ErrorNotice, Kpi, Loading, dateLabel, useAction, useLoad } from '../ui';
import { Kpis } from '../kpis';
import { chartPeopleByPost, useChartHolders } from './StaffPostsChart';
import { useRouteTab } from '../App';
import { Empty, PageHead } from '../kit';
import { PostsEditor, SamePerson, WaitingAsks } from './PostsEditor';
import { SealCheckIcon } from '@phosphor-icons/react';
import { RunByForm } from './Office';
import { MultiPick } from '../MultiPick';

/**
 * Staff posts (Fauzan, 28 Nov 2026: "Staff mapping so we can set what staff for what post. What it need to do. What
 * staff underhim" and "Make sure you table out the mapping. So we can see the organizational hierarchy and structure
 * and chart"). One table of every post in hierarchy order: who fills it, who it reports to, who is under each holder,
 * what it must do and approve. The Chief of Staff, the Deputy or the CEO sets a person's post straight away with a
 * reason (decision card, 28 Nov 2026). The server checks every rule again; this screen only helps.
 */
type Map = Awaited<ReturnType<typeof api.orgPosts>>;
type PostRow = Map['rows'][number];

const STATUS: Record<PostRow['status'], { tone: 'ok' | 'warn' | 'crit' | 'neutral' | 'info'; text: string }> = {
  ok: { tone: 'ok', text: 'Filled' },
  vacant: { tone: 'crit', text: 'Vacant' },
  short: { tone: 'warn', text: 'Short' },
  over: { tone: 'info', text: 'Over plan' },
  open: { tone: 'neutral', text: 'No one yet' },
};
const GROUPS: { key: 'all' | PostRow['group']; label: string }[] = [
  { key: 'all', label: 'All posts' },
  { key: 'leaders', label: 'Leaders' },
  { key: 'central', label: 'Central departments' },
  { key: 'operations', label: 'Operations' },
  { key: 'company', label: 'Company offices' },
];

const STAFF_POST_TABS = ['posts', 'duties'] as const;
type StaffPostTab = (typeof STAFF_POST_TABS)[number];

/**
 * P176 (Fitri, 5 Dec 2026: "staff posts must be the main and org chart is based on the staff posts; editing and adding
 * must exist in staff posts"): the Posts tab first (add, change, delete posts and put people in them; the org chart is
 * drawn from it), then Fauzan's post map with each job's duties, approvals and access (set a person's job post).
 */
export function StaffPosts() {
  const [tab, setTab] = useRouteTab<StaffPostTab>('posts', STAFF_POST_TABS);
  // P194 (Fitri, 14 Dec 2026: "all approval things ... instead do a modal or offcanvas"): approvals open in a side panel.
  const [approvals, setApprovals] = useState(false);
  const [tick, setTick] = useState(0);
  const posts = useLoad(() => api.orgPosts(), [tick]);
  const waiting = posts.data?.asks.length ?? 0;
  return (
    <div className="page">
      <PageHead
        title="Staff posts"
        sub="The organisation: every post, who holds it and who it reports to. The org chart is drawn from here."
        actions={
          <button type="button" className="btn sp-appr-btn" onClick={() => setApprovals(true)} aria-haspopup="dialog">
            <SealCheckIcon size={17} aria-hidden="true" />
            Approvals
            {waiting > 0 && (
              <span className="sp-appr-count" aria-label={`${waiting} waiting`}>
                {waiting}
              </span>
            )}
          </button>
        }
      />
      {waiting > 0 && (
        <button type="button" className="sp-appr-strip" onClick={() => setApprovals(true)}>
          <SealCheckIcon size={18} aria-hidden="true" />
          <span>{waiting === 1 ? '1 post change is waiting for approval.' : `${waiting} post changes are waiting for approval.`}</span>
          <span className="sp-appr-open">Open</span>
        </button>
      )}
      <div className="tabbar" role="tablist" aria-label="Staff posts">
        <button role="tab" aria-selected={tab === 'posts'} onClick={() => setTab('posts')}>
          Posts and people
        </button>
        <button role="tab" aria-selected={tab === 'duties'} onClick={() => setTab('duties')}>
          Job duties and access
        </button>
      </div>
      {tab === 'posts' ? <PostsEditor key={tick} /> : <JobDuties key={tick} />}
      {approvals && posts.data && (
        <PostApprovals m={posts.data} onClose={() => setApprovals(false)} onChanged={() => setTick((n) => n + 1)} />
      )}
    </div>
  );
}

/** P194: every approval on Staff posts in one side panel: waiting changes, same-person sign-ins, who sets posts. */
function PostApprovals({ m, onClose, onChanged }: { m: Map; onClose: () => void; onChanged: () => void }) {
  const office = (api as { office?: boolean }).office === true;
  const rules = m.whole || m.setters.canTune || m.setters.canNameAct;
  const tabs = [
    { id: 'waiting' as const, label: m.asks.length ? `Waiting (${m.asks.length})` : 'Waiting' },
    ...(office ? [{ id: 'same' as const, label: 'Same person' }] : []),
    ...(rules ? [{ id: 'rules' as const, label: 'Who sets posts' }] : []),
  ];
  const [tab, setTab] = useState<(typeof tabs)[number]['id']>('waiting');
  return (
    <Drawer title="Approvals" sub="Post changes waiting for approval, and who may set and approve posts." onClose={onClose}>
      <div className="sp-appr">
        <div className="seg sp-appr-tabs" role="tablist" aria-label="Approvals">
          {tabs.map((x) => (
            <button key={x.id} role="tab" aria-selected={tab === x.id} aria-pressed={tab === x.id} onClick={() => setTab(x.id)}>
              {x.label}
            </button>
          ))}
        </div>
        {tab === 'waiting' &&
          (m.asks.length ? (
            <WaitingAsks m={m} onChanged={onChanged} />
          ) : (
            <Empty title="Nothing is waiting.">Post changes that need an approval show here until they are approved or withdrawn.</Empty>
          ))}
        {tab === 'same' && <SamePerson onChanged={onChanged} />}
        {tab === 'rules' && <Setters m={m} onDone={onChanged} />}
      </div>
    </Drawer>
  );
}

function JobDuties() {
  const m = useLoad(() => api.orgPosts(), []);
  if (m.loading && !m.data) return <Loading what="the staff post map" />;
  if (m.error || !m.data)
    return (
      <section className="panel">
        <h3>Job duties and access</h3>
        <ErrorNotice error={m.error} />
      </section>
    );
  return <Screen m={m.data} reload={m.reload} />;
}

function Screen({ m, reload }: { m: Map; reload: () => void }) {
  // P166: the org chart's roles and holders, beside Prima's posts.
  const chart = useChartHolders();
  const byPost = useMemo(() => chartPeopleByPost(chart.s, m.rows), [chart.s, m.rows]);
  const onChart = (key: string) => (byPost.get(key) ?? []).map((p) => p.name);
  const onChartOnly = (r: PostRow) => !r.filled && onChart(r.key).length > 0;
  const [group, setGroup] = useState<'all' | PostRow['group']>('all');
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const q = find.trim().toLowerCase();
  const narrow = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 700px)').matches;
  const rows = useMemo(
    () =>
      m.rows.filter(
        (r) =>
          (group === 'all' || r.group === group) &&
          (!q ||
            `${r.label} ${r.unit} ${r.holders.map((h) => `${h.name} ${h.title}`).join(' ')} ${onChart(r.key).join(' ')}`
              .toLowerCase()
              .includes(q)),
      ),
    [m, group, q, byPost],
  );
  const vacant = m.rows.filter((r) => r.status === 'vacant' && !onChartOnly(r)).length;
  const fromChart = m.rows.filter(onChartOnly).length;
  const short = m.rows.filter((r) => r.status === 'short').length;
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h3>Job duties and access</h3>
        </div>
        <div className="panel-body">
          <Help className="muted small">
            Every post (jawatan) in the group, top down: who fills it, who it reports to, who is under each holder, and what the post must
            do. Reporting lines follow the org chart.{' '}
            {m.canSetPost
              ? "You can set a person's post with a reason; it takes effect at once and is kept in the history."
              : 'The Chief of Staff, the Deputy Chief of Staff, the CEO or staff the ACT Director switched on set posts.'}{' '}
            {m.whole ? 'You see the whole group.' : 'You see names in your own line only.'}
          </Help>
          {!m.installed && <p className="small">The table shows posts from each account. Changing them is not switched on yet. Ask IT.</p>}
        </div>
        <Kpis>
          <Kpi label="Posts" value={m.rows.length} />
          <Kpi label="Vacant" value={vacant} tone={vacant ? 'crit' : 'ok'} />
          {fromChart > 0 && <Kpi label="Filled on the org chart" value={fromChart} tone="info" />}
          <Kpi label="Short of plan" value={short} tone={short ? 'warn' : 'ok'} />
          {m.whole && <Kpi label="Staff with no post" value={m.unmatched.length} tone={m.unmatched.length ? 'warn' : 'ok'} />}
        </Kpis>
      </section>
      <Mine m={m} />
      {m.canSetPost && <SetPost m={m} onDone={reload} />}
      <section className="panel">
        <div className="panel-head">
          <h3>Post map</h3>
        </div>
        <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {GROUPS.map((g) => (
              <button key={g.key} className={`btn btn-sm${group === g.key ? ' btn-primary' : ''}`} onClick={() => setGroup(g.key)}>
                {g.label}
              </button>
            ))}
          </div>
          <input
            className="input"
            aria-label="Find"
            placeholder="Find a post, unit or name"
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
          {narrow ? (
            <div className="list">
              {rows.map((r) => (
                <div
                  key={r.key}
                  className="list-item"
                  style={{
                    flexDirection: 'column',
                    alignItems: 'stretch',
                    gap: 4,
                    marginLeft: q || group !== 'all' ? 0 : Math.min(r.level, 4) * 10,
                  }}
                >
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <strong>{r.label}</strong>{' '}
                    <Chip tone={onChartOnly(r) ? 'info' : STATUS[r.status].tone}>
                      {onChartOnly(r) ? 'On the org chart' : STATUS[r.status].text}
                    </Chip>
                  </div>
                  <div className="small muted">{`${r.unit} · reports to ${r.reportsTo.join(' or ') || 'nobody (top)'} · planned ${r.planned ?? 'not set'}`}</div>
                  <div className="small">
                    {r.holders.map((h) => h.name).join(', ') ||
                      (onChart(r.key).length ? `On the org chart: ${onChart(r.key).join(', ')}` : 'Nobody')}
                    {r.hiddenHolders > 0 ? ` (+${r.hiddenHolders} outside your line)` : ''}
                    {r.holders.reduce((n, h) => n + h.underCount, 0) ? ` · ${r.holders.reduce((n, h) => n + h.underCount, 0)} under` : ''}
                  </div>
                  <button
                    className="btn btn-sm"
                    style={{ alignSelf: 'flex-start' }}
                    aria-expanded={open === r.key}
                    onClick={() => setOpen(open === r.key ? null : r.key)}
                  >
                    {open === r.key ? 'Close' : 'Duties'}
                  </button>
                  {open === r.key && <Detail r={r} m={m} onDone={reload} />}
                </div>
              ))}
              {!rows.length && <p className="muted small">No post matches.</p>}
            </div>
          ) : (
            <div className="table-wrap" tabIndex={0}>
              <table className="table small">
                <thead>
                  <tr>
                    <th>Post</th>
                    <th>Unit</th>
                    <th>Reports to</th>
                    <th>Planned</th>
                    <th>Filled by</th>
                    <th>Staff under</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <Fragment key={r.key}>
                      <tr>
                        <td
                          style={{
                            paddingLeft: 8 + (q || group !== 'all' ? 0 : Math.min(r.level, 6) * 16),
                          }}
                        >
                          {r.level > 0 && !q && group === 'all' ? '└ ' : ''}
                          <strong>{r.label}</strong>{' '}
                          <Chip tone={onChartOnly(r) ? 'info' : STATUS[r.status].tone}>
                            {onChartOnly(r) ? 'On the org chart' : STATUS[r.status].text}
                          </Chip>
                        </td>
                        <td>{r.unit}</td>
                        <td>
                          {r.reportsTo.join(r.key === 'act_director' ? ' and ' : ' or ') || 'Nobody (top)'}
                          {r.dotted.length > 0 && <div className="muted">{`Dotted: ${r.dotted.map((d) => d.to).join(', ')}`}</div>}
                        </td>
                        <td>{r.planned ?? 'Not set'}</td>
                        <td>
                          {r.holders.map((h) => (
                            <div key={h.id}>
                              {h.name}
                              {h.companies.length ? <span className="muted">{` (${h.companies.join(', ')})`}</span> : null}
                              {h.alsoRuns.length > 0 && <div className="small">{`Also runs: ${h.alsoRuns.join(', ')}`}</div>}
                            </div>
                          ))}
                          {r.hiddenHolders > 0 && <div className="muted">{`${r.hiddenHolders} outside your line`}</div>}
                          {!r.filled &&
                            (onChart(r.key).length ? (
                              <div title="Placed in this role on the org chart; their Prima post is not set yet.">
                                {(byPost.get(r.key) ?? []).map((p) => (
                                  <div key={`${p.name}|${p.role}|${p.unit}`}>
                                    {p.name}
                                    <span className="muted">{` (${p.unit})`}</span>
                                  </div>
                                ))}
                                <Chip tone="info">From the org chart</Chip>
                              </div>
                            ) : (
                              <span className="muted">Nobody</span>
                            ))}
                        </td>
                        <td>{r.holders.reduce((n, h) => n + h.underCount, 0) || '—'}</td>
                        <td>
                          <button
                            className="btn btn-sm"
                            aria-expanded={open === r.key}
                            onClick={() => setOpen(open === r.key ? null : r.key)}
                          >
                            {open === r.key ? 'Close' : 'Duties'}
                          </button>
                        </td>
                      </tr>
                      {open === r.key && (
                        <tr>
                          <td colSpan={7}>
                            <Detail r={r} m={m} onDone={reload} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                  {!rows.length && (
                    <tr>
                      <td colSpan={7} className="muted">
                        No post matches.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
      {m.checks.length > 0 && <Checks m={m} />}
      {m.customs.canSet && <CustomForm m={m} onDone={reload} />}
      <RunBy m={m} onDone={reload} />
      <Sectors m={m} onDone={reload} />
      <Raci m={m} />
      {m.whole && m.unmatched.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h3>Staff whose account matches no post</h3>
          </div>
          <div className="panel-body">
            <Help className="muted small">
              Their job fields fit no post. Set their post here, or check the account in Accounts and access.
            </Help>
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              {m.unmatched.map((u) => (
                <li key={u.id}>{`${u.name} (${u.title})`}</li>
              ))}
            </ul>
          </div>
        </section>
      )}
      {m.whole && m.history.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h3>Post changes</h3>
          </div>
          <div className="table-wrap" tabIndex={0}>
            <table className="table small">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>From</th>
                  <th>To</th>
                  <th>Reason</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {m.history.map((h) => (
                  <tr key={h.id}>
                    <td>{dateLabel(h.at)}</td>
                    <td>{h.name}</td>
                    <td>{h.from}</td>
                    <td>{`${h.to} (${h.title})`}</td>
                    <td>{h.reason}</td>
                    <td>{h.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

function Mine({ m }: { m: Map }) {
  const row = m.rows.find((r) => r.key === m.me.postKey);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>My post</h3>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
        <div>
          <strong>{m.me.post ?? 'No post matched'}</strong> <span className="muted small">{m.me.title}</span>
        </div>
        <div className="small">
          {m.me.manager ? `Reports to ${m.me.manager.name} (${m.me.manager.post})` : 'Reports to nobody in the chart.'}
        </div>
        {row && <Duties r={row} />}
        <div className="small">
          <strong>{`Staff under me (${m.me.under.length})`}</strong>
          {m.me.under.length ? (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {m.me.under.map((u) => (
                <li key={u.id}>{`${u.name}, ${u.post} (${u.title})`}</li>
              ))}
            </ul>
          ) : (
            <span className="muted"> Nobody reports to you directly.</span>
          )}
        </div>
      </div>
    </section>
  );
}

function Duties({ r }: { r: PostRow }) {
  return (
    <div className="small" style={{ display: 'grid', gap: 4 }}>
      <div>
        <strong>What this post must do</strong>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {r.duties.map((d) => (
            <li key={d}>{d}</li>
          ))}
          {r.hrLines.map((d) => (
            <li key={`hr-${d}`}>{d}</li>
          ))}
        </ul>
      </div>
      {r.approves.length > 0 && <div>{`Approves or decides: ${r.approves.join('; ')}.`}</div>}
      {r.dotted.length > 0 && (
        <div>
          <strong>Dotted lines (not the line manager)</strong>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {r.dotted.map((d) => (
              <li key={d.to}>{`${d.to}: ${d.what}`}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="muted">{`Basis: ${r.basis}.${r.hrLinesBy ? ` HR lines by ${r.hrLinesBy.by}, ${dateLabel(r.hrLinesBy.at)}.` : ''}`}</div>
    </div>
  );
}

function Detail({ r, m, onDone }: { r: PostRow; m: Map; onDone: () => void }) {
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <Duties r={r} />
      {r.holders.map((h) => (
        <div key={h.id} className="small">
          <strong>{h.name}</strong> <span className="muted">{h.title}</span>
          {h.alsoRuns.length > 0 && <span>{` · also runs ${h.alsoRuns.join(', ')}`}</span>}
          {h.managerName && <span>{` · reports to ${h.managerName}${h.managerAssumed ? ' (assumed: no line yet)' : ''}`}</span>}
          {h.under.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {h.under.map((u) => (
                <li key={u.id}>{`${u.name}, ${u.post} (${u.title})`}</li>
              ))}
            </ul>
          ) : (
            <span className="muted">{h.underCount ? ` · ${h.underCount} under (outside your line)` : ' · nobody under'}</span>
          )}
        </div>
      ))}
      {r.custom && (
        <div className="small muted">{`Added post on the access of ${r.custom.basedOnLabel}${r.custom.company ? `, ${r.custom.company}` : ''}. ${r.basis}`}</div>
      )}
      {r.planEditable && <PlanForm r={r} onDone={onDone} />}
      {r.custom && m.customs.canSet && <CustomHold r={r} m={m} onDone={onDone} />}
      {r.custom && m.customs.canSet && <CustomForm m={m} edit={r} onDone={onDone} />}
      {m.canSet && !r.custom && <NoteForm r={r} onDone={onDone} />}
    </div>
  );
}

function NoteForm({ r, onDone }: { r: PostRow; onDone: () => void }) {
  const act = useAction();
  const [lines, setLines] = useState(r.hrLines.join('\n'));
  const [reason, setReason] = useState('');
  return (
    <div className="panel" style={{ padding: 8, display: 'grid', gap: 6 }}>
      <ErrorNotice error={act.error} />
      <label className="field">
        <span>HR job description lines for this post (one per line, at most 20)</span>
        <textarea className="input" rows={3} value={lines} onChange={(e) => setLines(e.target.value)} />
      </label>
      <Named label="Reason">
        <input
          className="input"
          aria-label="Reason"

          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Named>
      <button
        className="btn btn-sm"
        disabled={act.busy || reason.trim().length < 3}
        onClick={() =>
          act.run(() => api.orgPostsAct('note', { post: r.key, lines, reason }), 'Job description saved.').then((x) => x && onDone())
        }
      >
        Save job description
      </button>
    </div>
  );
}

function SetPost({ m, onDone }: { m: Map; onDone: () => void }) {
  const act = useAction();
  const [who, setWho] = useState('');
  const [post, setPost] = useState('');
  const [title, setTitle] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [financeTeam, setFinanceTeam] = useState('');
  const [actTeam, setActTeam] = useState('');
  const [opsSector, setOpsSector] = useState('');
  const [regionIds, setRegionIds] = useState<string[]>([]);
  const [areaStates, setAreaStates] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const t = m.templates.find((x) => x.key === post);
  const person = m.people.find((p) => p.id === who);
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Set a staff member's post</h3>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
        <Help className="muted small">
          The post decides what screens and approvals the person gets. It changes at once; their org chart line and any unit they head stay.
          Moving into a company office post ends their other company access. Leaders' posts and your own are not set here.
        </Help>
        {t && m.secondPosts.includes(t.key) && (
          <p className="small" role="note">
            This post handles money, pay, stock or controlled items. Saving sends it to the Chief of Staff, the Deputy Chief of Staff or the
            CEO, and it changes when one of them confirms it.
          </p>
        )}
        <ErrorNotice error={act.error} />
        <Named label="Staff member">
          <select className="input" aria-label="Staff member" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Choose the staff member…</option>
            {m.people.map((p) => (
              <option key={p.id} value={p.id}>
                {`${p.name} (${p.title}), now ${p.post}`}
              </option>
            ))}
          </select>
        </Named>
        <Named label="Post">
          <select className="input" aria-label="Post" value={post} onChange={(e) => setPost(e.target.value)}>
            <option value="">Choose the post…</option>
            {m.templates.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </select>
        </Named>
        <Named label="Job title">
          <input
            className="input"
            aria-label="Job title"
            placeholder={t ? `Job title (empty: ${t.label})` : 'Job title'}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </Named>
        {t?.where === 'office' && (
          <Named label="Company">
            <select className="input" aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              <option value="">Choose the company…</option>
              {m.companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Named>
        )}
        {t?.needs.includes('financeTeam') && (
          <Named label="Finance team">
            <select className="input" aria-label="Finance team" value={financeTeam} onChange={(e) => setFinanceTeam(e.target.value)}>
              <option value="">Finance team…</option>
              {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                <option key={n} value={n}>{`Team ${n}`}</option>
              ))}
            </select>
          </Named>
        )}
        {t?.needs.includes('actTeam') && (
          <Named label="ACT team">
            <select className="input" aria-label="ACT team" value={actTeam} onChange={(e) => setActTeam(e.target.value)}>
              <option value="">ACT team…</option>
              <option value="1">Team 1</option>
              <option value="2">Team 2</option>
            </select>
          </Named>
        )}
        {t?.needs.includes('opsSector') && (
          <Named label="Side">
            <select className="input" aria-label="Side" value={opsSector} onChange={(e) => setOpsSector(e.target.value)}>
              <option value="">Both sides</option>
              <option value="government">Government (Goodwill Empire)</option>
              <option value="private">Private (Sasa Team)</option>
            </select>
          </Named>
        )}
        {t?.needs.includes('regionIds') && (
          <div className="field">
            <span>Regions covered</span>
            <MultiPick
              label="Regions covered"
              value={regionIds}
              onChange={setRegionIds}
              placeholder="Search a region to add…"
              options={m.regions.map((r) => ({ value: r.id, label: r.name }))}
            />
          </div>
        )}
        {t?.needs.includes('areaStates') && (
          <div className="field">
            <span>States the OM covers</span>
            <MultiPick
              label="States the OM covers"
              value={areaStates}
              onChange={setAreaStates}
              placeholder="Search a state to add…"
              options={m.states.map((s) => ({ value: s, label: s }))}
            />
          </div>
        )}
        <Named label="Reason">
          <input
            className="input"
            aria-label="Reason"
            placeholder="Reason, e.g. Promoted to IT Lead from 1 Dec"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Named>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || !who || !post || reason.trim().length < 3}
          onClick={() =>
            act
              .run(
                () =>
                  api.orgPostsAct('set', {
                    userId: who,
                    post,
                    title: title || undefined,
                    companyId: companyId || undefined,
                    financeTeam: financeTeam ? Number(financeTeam) : undefined,
                    actTeam: actTeam ? Number(actTeam) : undefined,
                    opsSector: opsSector || undefined,
                    regionIds,
                    areaStates,
                    reason,
                  }),
                // Agentic Office (P151): a money post waits for a second CoS, DCoS or CEO (integrity module); say so.
                (r) =>
                  (r as { pending?: boolean } | undefined)?.pending
                    ? `${person?.name ?? 'Staff member'} as ${t?.label ?? 'the new post'}: waiting for a second person to confirm it (Integrity checks).`
                    : `${person?.name ?? 'Staff member'} is now ${t?.label ?? 'in the new post'}.`,
              )
              .then((r) => r && (setWho(''), setPost(''), setTitle(''), setReason(''), onDone()))
          }
        >
          Set post
        </button>
      </div>
    </section>
  );
}

export default StaffPosts;

function Checks({ m }: { m: Map }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Structure checks</h3>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
        <p className="muted small">
          Prima runs these by itself from the chart and today's roster. It never moves anyone; a head or the HR Director acts.
        </p>
        {m.checks.map((c) => (
          <div key={c.key} className="small">
            <Chip tone={c.ok ? 'ok' : 'warn'}>{c.ok ? 'OK' : 'Check'}</Chip> {c.text}
            {c.people.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {c.people.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * Add a post (Fauzan, 7 Dec 2026, card "New post on an existing access"): its own name, company or unit, reports-to and
 * duties, on the access of an existing post. No new permission: the server checks everything again.
 */
function CustomForm({ m, edit, onDone }: { m: Map; edit?: PostRow; onDone: () => void }) {
  const act = useAction();
  const c = edit?.custom;
  const [label, setLabel] = useState(edit?.label ?? '');
  const [basedOn, setBasedOn] = useState(c?.basedOn ?? '');
  const [companyId, setCompanyId] = useState(c?.companyId ?? '');
  const [unit, setUnit] = useState(c ? edit!.unit.split(' · ')[0] : '');
  const [reportsTo, setReportsTo] = useState(c?.reportsToKey ?? '');
  const [duties, setDuties] = useState(edit?.duties.join('\n') ?? '');
  const [reason, setReason] = useState('');
  const base = m.customs.bases.find((b) => b.key === basedOn);
  const body = (
    <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
      {!edit && (
        <Help className="muted small">
          For a post that is not on the list, such as an Assistant in one company or a Data entry clerk. Give it a name, where it sits, who
          it reports to and its duties, and pick the existing post whose access it uses. It gets no new permission: the people in it keep
          exactly what the base post can do.
        </Help>
      )}
      <ErrorNotice error={act.error} />
      <Named label="Post name">
        <input
          className="input"
          aria-label="Post name"
          value={label}
          maxLength={80}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="For example: Assistant"
        />
      </Named>
      <Named label="Uses the access of">
        <select className="input" aria-label="Uses the access of" value={basedOn} onChange={(e) => setBasedOn(e.target.value)}>
          <option value="">Choose the existing post…</option>
          {m.customs.bases.map((b) => (
            <option key={b.key} value={b.key}>
              {b.label}
            </option>
          ))}
        </select>
      </Named>
      {base?.office && (
        <Named label="Company">
          <select className="input" aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            <option value="">Choose the company…</option>
            {m.companies.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Named>
      )}
      <Named label="Unit">
        <input
          className="input"
          aria-label="Unit"
          value={unit}
          maxLength={80}
          onChange={(e) => setUnit(e.target.value)}
          placeholder="Empty: the base post's unit"
        />
      </Named>
      <Named label="Reports to">
        <select className="input" aria-label="Reports to" value={reportsTo} onChange={(e) => setReportsTo(e.target.value)}>
          <option value="">Choose the post it reports to…</option>
          {m.customs.reportsTo
            .filter((x) => x.key !== c?.id)
            .map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
        </select>
      </Named>
      <label className="field">
        <span>Duties (one per line, at most 12)</span>
        <textarea className="input" rows={3} value={duties} onChange={(e) => setDuties(e.target.value)} />
      </label>
      <Named label="Reason">
        <input className="input" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Named>
      <div className="row" style={{ gap: 6 }}>
        <button
          className="btn btn-sm"
          disabled={act.busy || reason.trim().length < 3 || !label.trim() || !basedOn || !reportsTo}
          onClick={() =>
            act
              .run(
                () =>
                  api.orgPostsAct('custom', {
                    id: c?.id,
                    label,
                    basedOn,
                    companyId: companyId || null,
                    unit,
                    reportsTo,
                    duties: duties.split('\n'),
                    reason,
                  }),
                edit ? 'Post saved.' : 'Post added.',
              )
              .then((x) => {
                if (!x) return;
                if (!edit) {
                  setLabel('');
                  setDuties('');
                  setReason('');
                }
                onDone();
              })
          }
        >
          {edit ? 'Save post' : 'Add post'}
        </button>
        {edit && !edit.filled && (
          <button
            data-step="final"
            className="btn btn-sm"
            disabled={act.busy || reason.trim().length < 3}
            onClick={() => act.run(() => api.orgPostsAct('custom-end', { id: c!.id, reason }), 'Post ended.').then((x) => x && onDone())}
          >
            End this post
          </button>
        )}
      </div>
    </div>
  );
  if (edit)
    return (
      <div className="panel" style={{ padding: 8 }}>
        {body}
      </div>
    );
  return (
    <section className="panel" data-anchor="add-post">
      <div className="panel-head">
        <h3>Add a post</h3>
      </div>
      {body}
    </section>
  );
}

/** Put a person in an added post or take them out. Only people already on its base post (and in its company) are offered. */
function CustomHold({ r, m, onDone }: { r: PostRow; m: Map; onDone: () => void }) {
  const act = useAction();
  const [who, setWho] = useState('');
  const [reason, setReason] = useState('');
  const c = r.custom!;
  const fit = m.people.filter(
    (p) => p.postKey === c.basedOn && (!c.companyId || p.companyIds.includes(c.companyId)) && p.customId !== c.id,
  );
  return (
    <div className="panel" style={{ padding: 8, display: 'grid', gap: 6 }}>
      <ErrorNotice error={act.error} />
      <Named label="Put in this post">
        <select className="input" aria-label="Put in this post" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">
            {fit.length
              ? 'Choose the staff member…'
              : `Nobody on ${c.basedOnLabel}${c.company ? ` in ${c.company}` : ''} yet: set their post above first`}
          </option>
          {fit.map((p) => (
            <option key={p.id} value={p.id}>{`${p.name} (${p.title}), now ${p.post}`}</option>
          ))}
        </select>
      </Named>
      <Named label="Reason">
        <input className="input" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Named>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button
          className="btn btn-sm"
          disabled={act.busy || !who || reason.trim().length < 3}
          onClick={() =>
            act
              .run(() => api.orgPostsAct('custom-hold', { id: c.id, userId: who, reason }), 'Put in the post.')
              .then((x) => x && (setWho(''), onDone()))
          }
        >
          Put in post
        </button>
        {r.holders.map((h) => (
          <button
            key={h.id}
            data-step="final"
            className="btn btn-sm"
            disabled={act.busy || reason.trim().length < 3}
            onClick={() =>
              act
                .run(() => api.orgPostsAct('custom-hold', { id: c.id, userId: h.id, hold: false, reason }), 'Taken out of the post.')
                .then((x) => x && onDone())
            }
          >
            {`Take out ${h.name}`}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Managers holding more than one company (Fauzan, 7 Dec 2026: "So at the staff post column?" and "Let cos or dcos also
 * set this"): which companies another company's office runs, settable here by the CoS, the DCoS or the CEO, as on
 * Company office. The server checks every rule again.
 */
function RunBy({ m, onDone }: { m: Map; onDone: () => void }) {
  const rb = m.runBy;
  if (!rb.canSet && !rb.rows.some((r) => r.runs.length)) return null;
  const running = rb.rows.filter((r) => r.runs.length);
  return (
    <>
      <section className="panel" data-anchor="run-by">
        <div className="panel-head">
          <h3>Managers holding more than one company</h3>
        </div>
        <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
          <Help className="muted small">
            A Company Manager or GM can also run another company (one without a licence, or without enough work of its own). They head it
            with the same rights as in their own company, and their executives can work there too. One level only.
          </Help>
          {running.map((r) => (
            <div key={r.company.id} className="small">
              <strong>{`The ${r.company.name} office`}</strong>
              {` also runs ${r.runs.map((x) => x.name).join(', ')}`}
            </div>
          ))}
          {!running.length && <p className="muted small">No company is run by another office yet.</p>}
        </div>
      </section>
      {rb.canSet && <RunByForm rows={rb.rows} onDone={onDone} />}
    </>
  );
}

function Sectors({ m, onDone }: { m: Map; onDone: () => void }) {
  const sv = m.sectors;
  if (!sv.list.length && !m.canSet && !sv.notInSector.length) return null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Company sectors</h3>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
        <Help className="muted small">
          {`Each sector holds up to ${sv.max} licensed companies. Its head is the Company Manager of one of them, keeps that company and reports to the CEO; the other company heads report to the sector head. Companies in no sector stay under the COO.`}
        </Help>
        {sv.list.map((x) => (
          <div key={x.id} className="small">
            <strong>{x.name}</strong>
            {' · head '}
            {x.head ? (
              <>
                {`${x.head.name} (${x.head.title})`}
                {!x.head.valid && <Chip tone="warn">Not a Company Manager of these companies</Chip>}
              </>
            ) : (
              <Chip tone="warn">No head yet</Chip>
            )}
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {x.companies.map((c) => (
                <li key={c.id}>{`${c.name}${c.head ? `: ${c.head}` : ': no Company Manager'}`}</li>
              ))}
            </ul>
            <span className="muted">{`Set by ${x.by}, ${dateLabel(x.at)}: ${x.reason}`}</span>
          </div>
        ))}
        {!sv.list.length && <p className="muted small">No sector set yet.</p>}
        {sv.notInSector.length > 0 && (
          <div className="small">
            <strong>{`Companies in no sector (${sv.notInSector.length})`}</strong>
            <div className="muted">{sv.notInSector.map((c) => c.name).join(', ')}</div>
          </div>
        )}
        {m.canSet && <SectorForm m={m} onDone={onDone} />}
      </div>
    </section>
  );
}

function SectorForm({ m, onDone }: { m: Map; onDone: () => void }) {
  const act = useAction();
  const sv = m.sectors;
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [companyIds, setCompanyIds] = useState<string[]>([]);
  const [headId, setHeadId] = useState('');
  const [reason, setReason] = useState('');
  const pickSector = (v: string) => {
    setId(v);
    const x = sv.list.find((s) => s.id === v);
    setName(x?.name ?? '');
    setCompanyIds(x ? x.companies.map((c) => c.id) : []);
    setHeadId(x?.head?.id ?? '');
  };
  const taken = new Set(sv.list.filter((x) => x.id !== id).flatMap((x) => x.companies.map((c) => c.id)));
  const choices = m.companies.filter((c) => !taken.has(c.id));
  const heads = sv.heads.filter((h) => h.companyId && companyIds.includes(h.companyId));
  return (
    <div className="panel" style={{ padding: 8, display: 'grid', gap: 6 }}>
      <strong className="small">Set a sector</strong>
      <ErrorNotice error={act.error} />
      <Named label="Sector">
        <select className="input" aria-label="Sector" value={id} onChange={(e) => pickSector(e.target.value)}>
          <option value="">New sector</option>
          {sv.list.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </Named>
      <Named label="Sector name">
        <input
          className="input"
          aria-label="Sector name"
          placeholder="Sector name, for example Northern sector"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Named>
      <div className="small">{`Companies (${companyIds.length} of ${sv.max})`}</div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {choices.map((c) => {
          const on = companyIds.includes(c.id);
          return (
            <label key={c.id} className="small" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <input
                type="checkbox"
                checked={on}
                disabled={!on && companyIds.length >= sv.max}
                onChange={() => setCompanyIds(on ? companyIds.filter((x) => x !== c.id) : [...companyIds, c.id])}
              />
              {c.name}
            </label>
          );
        })}
      </div>
      <Named label="Sector head">
        <select className="input" aria-label="Sector head" value={headId} onChange={(e) => setHeadId(e.target.value)}>
          <option value="">No head yet</option>
          {heads.map((h) => (
            <option key={h.id} value={h.id}>
              {`${h.name} (${h.title})`}
            </option>
          ))}
        </select>
      </Named>
      <Named label="Reason">
        <input className="input" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Named>
      <button
        className="btn btn-sm btn-primary"
        disabled={act.busy || reason.trim().length < 3 || name.trim().length < 2 || !companyIds.length}
        onClick={() =>
          act
            .run(
              () => api.orgPostsAct('sector', { id: id || undefined, name, companyIds, headId: headId || null, reason }),
              'Sector saved.',
            )
            .then((x) => {
              if (!x) return;
              pickSector('');
              setReason('');
              onDone();
            })
        }
      >
        Save sector
      </button>
    </div>
  );
}

function PlanForm({ r, onDone }: { r: PostRow; onDone: () => void }) {
  const act = useAction();
  const [min, setMin] = useState(r.plannedSet ? String(r.plannedSet.min) : '');
  const [max, setMax] = useState(r.plannedSet ? String(r.plannedSet.max) : '');
  const [reason, setReason] = useState('');
  return (
    <div className="panel" style={{ padding: 8, display: 'grid', gap: 6 }}>
      <strong className="small">{`Planned number${r.perCompany ? ' per company' : ''}`}</strong>
      {r.plannedSet && (
        <span className="muted small">{`Set by ${r.plannedSet.by}, ${dateLabel(r.plannedSet.at)}: ${r.plannedSet.reason}`}</span>
      )}
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6 }}>
        <Named label="Least">
          <input className="input" inputMode="numeric" aria-label="Least" value={min} onChange={(e) => setMin(e.target.value)} />
        </Named>
        <Named label="Most">
          <input
            className="input"
            inputMode="numeric"
            aria-label="Most"
            placeholder="Most (blank: same)"
            value={max}
            onChange={(e) => setMax(e.target.value)}
          />
        </Named>
      </div>
      <Named label="Reason">
        <input className="input" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Named>
      <button
        className="btn btn-sm"
        disabled={act.busy || reason.trim().length < 3 || min.trim() === ''}
        onClick={() =>
          act
            .run(
              () => api.orgPostsAct('plan', { post: r.key, min: Number(min), max: max.trim() === '' ? undefined : Number(max), reason }),
              'Planned number saved.',
            )
            .then((x) => x && onDone())
        }
      >
        Save planned number
      </button>
    </div>
  );
}

function Raci({ m }: { m: Map }) {
  const cell = (xs: Map['raci'][number]['r']) =>
    xs.length ? (
      xs.map((x) => (
        <div key={x.post}>
          {x.post}
          <span className="muted">
            {x.vacant
              ? ' (vacant)'
              : x.names.length
                ? `: ${x.names.join(', ')}${x.hidden ? ` +${x.hidden}` : ''}`
                : x.hidden
                  ? ` (${x.hidden})`
                  : ''}
          </span>
        </div>
      ))
    ) : (
      <span className="muted">—</span>
    );
  const narrow = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 700px)').matches;
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Who does what (RACI)</h3>
      </div>
      <div className="panel-body">
        <Help className="muted small">
          R prepares, A decides last, C is consulted or approves first, I is told. Prima fills in who holds each post today and checks each
          row by itself, so the table follows every post change.
        </Help>
      </div>
      {narrow ? (
        <div className="list">
          {m.raci.map((r) => (
            <div key={r.key} className="list-item small" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
              <strong>{r.decision}</strong>
              {r.flags.map((f) => (
                <div key={f}>
                  <Chip tone="warn">{f}</Chip>
                </div>
              ))}
              {(['r', 'a', 'c', 'i'] as const).map((k) =>
                r[k].length ? (
                  <div key={k} className="row" style={{ gap: 6, alignItems: 'flex-start', flexWrap: 'nowrap' }}>
                    <strong style={{ minWidth: 16 }}>{k.toUpperCase()}</strong>
                    <div style={{ flex: 1, minWidth: 0 }}>{cell(r[k])}</div>
                  </div>
                ) : null,
              )}
              <div className="muted">{r.basis}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="table-wrap" tabIndex={0}>
          <table className="table small">
            <thead>
              <tr>
                <th>Decision</th>
                <th>R</th>
                <th>A</th>
                <th>C</th>
                <th>I</th>
              </tr>
            </thead>
            <tbody>
              {m.raci.map((r) => (
                <tr key={r.key}>
                  <td>
                    <strong>{r.decision}</strong>
                    {r.flags.map((f) => (
                      <div key={f}>
                        <Chip tone="warn">{f}</Chip>
                      </div>
                    ))}
                    <div className="muted">{r.basis}</div>
                  </td>
                  <td>{cell(r.r)}</td>
                  <td>{cell(r.a)}</td>
                  <td>{cell(r.c)}</td>
                  <td>{cell(r.i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/**
 * Who sets staff posts besides the CoS, DCoS or CEO (Fauzan, 9 Dec 2026: "Let act director turn on and off for which
 * person can do this"). Everyone on the whole chart sees the list; the ACT Director or the CEO changes it with a reason, and
 * the CEO names the ACT Director (Fauzan, 11 Dec 2026).
 */
function Setters({ m, onDone }: { m: Map; onDone: () => void }) {
  const s = m.setters;
  const act = useAction();
  const [hrAdmin, setHrAdmin] = useState(s.hrAdmin);
  const [itTeam, setItTeam] = useState(s.itTeam);
  const [second, setSecond] = useState(s.moneyNeedsSecond);
  const [ids, setIds] = useState<string[]>(s.people.map((p) => p.id));
  const [reason, setReason] = useState('');
  const [actId, setActId] = useState('');
  const [actWhy, setActWhy] = useState('');
  const now = [s.hrAdmin && 'the HR Administrator', s.itTeam && 'the IT team', ...s.people.map((p) => p.name)].filter(Boolean).join(', ');
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>Who sets staff posts</h3>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
        <Help className="muted small">
          Besides the Chief of Staff, the Deputy Chief of Staff and the CEO, these staff set posts and org chart reporting lines. The ACT
          Director or the CEO chooses them, and turns on the approval for posts that handle money once all staff are entered.
        </Help>
        {!s.installed && (
          <p className="small">Choosing who sets posts is not switched on yet. Ask IT. Until then the HR Administrator sets posts.</p>
        )}
        <p className="small">{`ACT Director: ${s.actDirector?.name ?? 'nobody named yet'}.`}</p>
        {s.canNameAct && (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label="Name the ACT Director">
              <select className="input" aria-label="Name the ACT Director" value={actId} onChange={(e) => setActId(e.target.value)}>
                <option value="">Choose the staff member…</option>
                {s.actCandidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {`${p.name} (${p.title})`}
                  </option>
                ))}
              </select>
            </Named>
            <Named label="Reason">
              <input
                className="input"
                aria-label="Reason for the ACT Director"
                placeholder="Reason"
                value={actWhy}
                onChange={(e) => setActWhy(e.target.value)}
              />
            </Named>
            <button
              className="btn"
              data-step="final"
              disabled={act.busy || !actId || actWhy.trim().length < 3}
              onClick={() =>
                act
                  .run(() => api.orgPostsAct('act-director', { userId: actId, reason: actWhy }), 'ACT Director named.')
                  .then((x) => x && (setActId(''), setActWhy(''), onDone()))
              }
            >
              Make ACT Director
            </button>
          </div>
        )}
        <p className="small">{`Now: ${now || 'only the Chief of Staff, the Deputy Chief of Staff and the CEO'}.`}</p>
        <p className="small">
          {s.moneyNeedsSecond
            ? 'Approval is on: a post that handles money waits for the Chief of Staff, the Deputy Chief of Staff or the CEO.'
            : 'Approval is off for now: every post is set straight away, to enter all staff faster.'}
        </p>
        {s.canTune && (
          <>
            <ErrorNotice error={act.error} />
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={hrAdmin} onChange={(e) => setHrAdmin(e.target.checked)} /> The HR Administrator (PWVSB HR)
            </label>
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={itTeam} onChange={(e) => setItTeam(e.target.checked)} /> The IT team
            </label>
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={second} onChange={(e) => setSecond(e.target.checked)} /> Posts that handle money need approval
            </label>
            <div className="field">
              <span>Other named staff</span>
              <MultiPick
                label="Other named staff"
                value={ids}
                onChange={setIds}
                placeholder="Search a person to add…"
                options={s.candidates.map((p) => ({ value: p.id, label: p.name, hint: p.title || undefined }))}
              />
            </div>
            <Named label="Reason">
              <input
                className="input"
                aria-label="Reason"
                placeholder="Reason for the change"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Named>
            <div className="row">
              <button
                className="btn btn-primary"
                data-step="final"
                disabled={act.busy || reason.trim().length < 3}
                onClick={() =>
                  act
                    .run(
                      () => api.orgPostsAct('setters', { hrAdmin, itTeam, moneyNeedsSecond: second, userIds: ids, reason }),
                      'Saved who sets staff posts.',
                    )
                    .then((x) => x && (setReason(''), onDone()))
                }
              >
                Save who sets posts
              </button>
            </div>
          </>
        )}
        {s.history.length > 0 && (
          <div className="list">
            {s.history.map((h) => (
              <div key={h.at} className="list-item small">
                {`${dateLabel(h.at.slice(0, 10))}: ${h.by} set ${[h.hrAdmin && 'HR Administrator', h.itTeam && 'IT team', h.userIds.length && `${h.userIds.length} named`].filter(Boolean).join(', ') || 'nobody'}, approval ${h.moneyNeedsSecond ? 'on' : 'off'}. ${h.reason}`}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
