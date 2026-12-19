import { Help } from '../help';
import { Named } from '../named';
import { Fragment, useMemo, useState } from 'react';
import { api } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, dateLabel, useAction, useLoad } from '../ui';
import { Kpis } from '../kpis';
import { RunByForm } from './Office';
// Agentic Office (P209): Staff posts names without brackets and the screen's look (display only).
import { Person, SectionNav, clean, personLine } from './staff-posts-ux';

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

export function StaffPosts() {
  const m = useLoad(() => api.orgPosts(), []);
  if (m.loading && !m.data) return <Loading what="the staff post map" />;
  if (m.error || !m.data)
    return (
      <section className="panel">
        <h3>Staff posts</h3>
        <ErrorNotice error={m.error} />
      </section>
    );
  return <Screen m={m.data} reload={m.reload} />;
}

function Screen({ m, reload }: { m: Map; reload: () => void }) {
  const [group, setGroup] = useState<'all' | PostRow['group']>('all');
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  // Agentic Office (P209): filter the map by status too (display only).
  const [status, setStatus] = useState<'' | PostRow['status']>('');
  const q = find.trim().toLowerCase();
  const narrow = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 700px)').matches;
  const rows = useMemo(
    () =>
      m.rows.filter(
        (r) =>
          (group === 'all' || r.group === group) &&
          (!status || r.status === status) &&
          (!q ||
            `${r.label} ${r.unit} ${clean(r.label)} ${clean(r.unit)} ${r.holders.map((h) => `${h.name} ${h.title}`).join(' ')}`
              .toLowerCase()
              .includes(q)),
      ),
    [m, group, q, status],
  );
  // Agentic Office (P209): the tree indent only shows on the whole, unfiltered list.
  const flat = !!q || group !== 'all' || !!status;
  const inGroup = m.rows.filter((r) => group === 'all' || r.group === group);
  const statusCount = (k: PostRow['status']) => inGroup.filter((r) => r.status === k).length;
  const vacant = m.rows.filter((r) => r.status === 'vacant').length;
  const short = m.rows.filter((r) => r.status === 'short').length;
  return (
    <div data-sp-ux>
      {/* Agentic Office (P209): a bar to jump to each part of this long screen. */}
      <SectionNav
        items={[
          { id: 'sp-map', label: 'Post map' },
          { id: 'sp-mine', label: 'My post' },
          { id: 'sp-set', label: 'Set a post' },
          { id: 'sp-setters', label: 'Who sets posts' },
          { id: 'sp-checks', label: 'Structure checks' },
          { id: 'sp-add', label: 'Add a post' },
          { id: 'sp-runby', label: 'More than one company' },
          { id: 'sp-sectors', label: 'Sectors' },
          { id: 'sp-raci', label: 'Who does what' },
          { id: 'sp-nomatch', label: 'No post matched' },
          { id: 'sp-changes', label: 'Post changes' },
        ]}
      />
      <section className="panel">
        <div className="panel-head">
          <h3>Staff posts and hierarchy</h3>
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
          <Kpi label="Short of plan" value={short} tone={short ? 'warn' : 'ok'} />
          {m.whole && <Kpi label="Staff with no post" value={m.unmatched.length} tone={m.unmatched.length ? 'warn' : 'ok'} />}
        </Kpis>
      </section>
      <Mine m={m} />
      {m.canSetPost && <SetPost m={m} onDone={reload} />}
      {(m.whole || m.setters.canTune || m.setters.canNameAct) && <Setters m={m} onDone={reload} />}
      <section className="panel" id="sp-map">
        <div className="panel-head">
          <h3>Post map</h3>
        </div>
        <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
          {/* Agentic Office (P209): groups as tabs with counts, a status filter and a clearable search (display only). */}
          <div className="tabbar" role="tablist" aria-label="Post groups">
            {GROUPS.map((g) => (
              <button key={g.key} type="button" role="tab" aria-selected={group === g.key} onClick={() => setGroup(g.key)}>
                {g.label}
                <span className="sp-count">{g.key === 'all' ? m.rows.length : m.rows.filter((r) => r.group === g.key).length}</span>
              </button>
            ))}
          </div>
          <div className="sp-tools">
            <div className="sp-find">
              <input
                className="input"
                type="search"
                aria-label="Find"
                placeholder="Find a post, unit or name"
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
              {find && (
                <button type="button" className="sp-find-clear" aria-label="Clear the search" onClick={() => setFind('')}>
                  ×
                </button>
              )}
            </div>
            <div className="sp-status" role="group" aria-label="Status">
              <button type="button" aria-pressed={!status} onClick={() => setStatus('')}>
                Any status
              </button>
              {(Object.keys(STATUS) as PostRow['status'][])
                .filter((k) => statusCount(k) > 0 || status === k)
                .map((k) => (
                  <button
                    key={k}
                    type="button"
                    data-tone={STATUS[k].tone}
                    aria-pressed={status === k}
                    onClick={() => setStatus(status === k ? '' : k)}
                  >
                    {STATUS[k].text}
                    <span className="sp-count">{statusCount(k)}</span>
                  </button>
                ))}
            </div>
          </div>
          <div className="sp-showing small muted" aria-live="polite">
            {rows.length === m.rows.length ? `${rows.length} posts` : `Showing ${rows.length} of ${m.rows.length} posts`}
            {flat && (
              <button
                type="button"
                className="sp-link"
                onClick={() => {
                  setGroup('all');
                  setFind('');
                  setStatus('');
                }}
              >
                Show all
              </button>
            )}
          </div>
          {narrow ? (
            <div className="list">
              {rows.map((r) => (
                <div
                  key={r.key}
                  className="list-item sp-card"
                  data-open={open === r.key || undefined}
                  style={{
                    flexDirection: 'column',
                    alignItems: 'stretch',
                    gap: 4,
                    marginLeft: flat ? 0 : Math.min(r.level, 4) * 10,
                  }}
                >
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <strong>{clean(r.label)}</strong> <Chip tone={STATUS[r.status].tone}>{STATUS[r.status].text}</Chip>
                  </div>
                  <div className="small muted">{`${clean(r.unit)} · reports to ${r.reportsTo.map(clean).join(' or ') || 'nobody (top)'} · planned ${r.planned ?? 'not set'}`}</div>
                  <div className="small">
                    {r.holders.map((h) => h.name).join(', ') || 'Nobody'}
                    {r.hiddenHolders > 0 ? ` · ${r.hiddenHolders} outside your line` : ''}
                    {r.holders.reduce((n, h) => n + h.underCount, 0) ? ` · ${r.holders.reduce((n, h) => n + h.underCount, 0)} under` : ''}
                  </div>
                  <button
                    className="btn btn-sm sp-more"
                    style={{ alignSelf: 'flex-start' }}
                    aria-expanded={open === r.key}
                    onClick={() => setOpen(open === r.key ? null : r.key)}
                  >
                    {open === r.key ? 'Close' : 'Duties'}
                  </button>
                  {open === r.key && (
                    <div className="sp-detail">
                      <Detail r={r} m={m} onDone={reload} />
                    </div>
                  )}
                </div>
              ))}
              {!rows.length && <p className="muted small">No post matches.</p>}
            </div>
          ) : (
            <div className="table-wrap sp-map-wrap" tabIndex={0}>
              <table className="table small sp-map">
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
                      {/* Agentic Office (P209): cleaner names, holders as badges, the open row marked (display only). */}
                      <tr data-open={open === r.key || undefined}>
                        <td
                          style={{
                            paddingLeft: 8 + (flat ? 0 : Math.min(r.level, 6) * 16),
                          }}
                        >
                          <div className="sp-post">
                            {r.level > 0 && !flat && (
                              <span className="sp-tree" aria-hidden="true">
                                └
                              </span>
                            )}
                            <strong>{clean(r.label)}</strong>
                          </div>
                          <Chip tone={STATUS[r.status].tone}>{STATUS[r.status].text}</Chip>
                        </td>
                        <td>
                          <span className="sp-unit">{clean(r.unit)}</span>
                        </td>
                        <td>
                          {r.reportsTo.map(clean).join(r.key === 'act_director' ? ' and ' : ' or ') || 'Nobody (top)'}
                          {r.dotted.length > 0 && <div className="muted">{`Dotted: ${r.dotted.map((d) => clean(d.to)).join(', ')}`}</div>}
                        </td>
                        <td className="num">{r.planned ?? 'Not set'}</td>
                        <td>
                          <div className="sp-holders">
                            {r.holders.map((h) => (
                              <Person key={h.id} name={h.name}>
                                {/* Agentic Office (P207, Fitri 18 Dec 2026): no "(company)" after the holder's name. */}
                                {h.alsoRuns.length > 0 && <span className="sp-person-title">{`Also runs: ${h.alsoRuns.join(', ')}`}</span>}
                              </Person>
                            ))}
                          </div>
                          {r.hiddenHolders > 0 && <div className="muted">{`${r.hiddenHolders} outside your line`}</div>}
                          {!r.filled && <span className="muted">Nobody</span>}
                        </td>
                        <td className="num">
                          {r.holders.reduce((n, h) => n + h.underCount, 0) ? (
                            <span className="sp-under">{r.holders.reduce((n, h) => n + h.underCount, 0)}</span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>
                          <button
                            className="btn btn-sm sp-more"
                            aria-expanded={open === r.key}
                            onClick={() => setOpen(open === r.key ? null : r.key)}
                          >
                            {open === r.key ? 'Close' : 'Duties'}
                          </button>
                        </td>
                      </tr>
                      {open === r.key && (
                        <tr className="sp-detail-row">
                          <td colSpan={7}>
                            <div className="sp-detail">
                              <Detail r={r} m={m} onDone={reload} />
                            </div>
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
        <section className="panel" id="sp-nomatch">
          <div className="panel-head">
            <h3>Staff whose account matches no post</h3>
          </div>
          <div className="panel-body">
            <Help className="muted small">
              Their job fields fit no post. Set their post here, or check the account in Accounts and access.
            </Help>
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
              {m.unmatched.map((u) => (
                <li key={u.id}>{personLine(u.name, u.title)}</li>
              ))}
            </ul>
          </div>
        </section>
      )}
      {m.whole && m.history.length > 0 && (
        <section className="panel" id="sp-changes">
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
                    <td>{clean(h.from)}</td>
                    <td>{personLine(clean(h.to), h.title)}</td>
                    <td>{h.reason}</td>
                    <td>{h.by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function Mine({ m }: { m: Map }) {
  const row = m.rows.find((r) => r.key === m.me.postKey);
  return (
    <section className="panel" id="sp-mine">
      <div className="panel-head">
        <h3>My post</h3>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
        <div>
          <strong>{m.me.post ? clean(m.me.post) : 'No post matched'}</strong> <span className="muted small">{clean(m.me.title)}</span>
        </div>
        <div className="small">
          {m.me.manager ? `Reports to ${personLine(m.me.manager.name, null, m.me.manager.post)}` : 'Reports to nobody in the chart.'}
        </div>
        {row && <Duties r={row} />}
        <div className="small">
          <strong>{`Staff under me (${m.me.under.length})`}</strong>
          {m.me.under.length ? (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {m.me.under.map((u) => (
                <li key={u.id}>{personLine(u.name, u.title, u.post)}</li>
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
          <strong>{h.name}</strong> <span className="muted">{clean(h.title)}</span>
          {h.alsoRuns.length > 0 && <span>{` · also runs ${h.alsoRuns.join(', ')}`}</span>}
          {h.managerName && <span>{` · reports to ${h.managerName}${h.managerAssumed ? ' (assumed: no line yet)' : ''}`}</span>}
          {h.under.length > 0 ? (
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              {h.under.map((u) => (
                <li key={u.id}>{personLine(u.name, u.title, u.post)}</li>
              ))}
            </ul>
          ) : (
            <span className="muted">{h.underCount ? ` · ${h.underCount} under (outside your line)` : ' · nobody under'}</span>
          )}
          {!r.custom && h.canSet && <TakeOut r={r} h={h} m={m} onDone={onDone} />}
          {!r.custom && !h.canSet && h.notSetWhy && <div className="muted">{`Not taken out here: ${h.notSetWhy}.`}</div>}
        </div>
      ))}
      {r.custom && (
        <div className="small muted">{`Added post on the access of ${clean(r.custom.basedOnLabel)}${r.custom.company ? `, ${r.custom.company}` : ''}. ${r.basis}`}</div>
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

type Holder = PostRow['holders'][number];

/**
 * Take a wrongly placed person out of a post (Fauzan, 15 Dec 2026: "Why i cos cannot take out some one from post. As
 * it put wrongfully"). Everyone holds one post, so taking them out means moving them to the right one: the post they
 * held before the change is chosen for them when Prima knows it. A reason is required; the server checks every rule.
 */
function TakeOut({ r, h, m, onDone }: { r: PostRow; h: Holder; m: Map; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const back = h.putBack;
  if (!open)
    return (
      <div>
        <button className="btn btn-sm" onClick={() => setOpen(true)}>
          {`Take ${h.name} out of ${clean(r.label)}`}
        </button>
      </div>
    );
  return (
    <SetPost
      m={m}
      fixed={{ who: h.id, from: clean(r.label), back }}
      onDone={() => (setOpen(false), onDone())}
      onCancel={() => setOpen(false)}
    />
  );
}

function SetPost({
  m,
  onDone,
  fixed,
  onCancel,
}: {
  m: Map;
  onDone: () => void;
  /** Taking one person out of a post: the person is fixed, and the post they held before is offered first. */
  fixed?: { who: string; from: string; back: Holder['putBack'] };
  onCancel?: () => void;
}) {
  const act = useAction();
  const back = fixed?.back ?? null;
  const [who, setWho] = useState(fixed?.who ?? '');
  const [post, setPost] = useState(back?.post ?? '');
  const [title, setTitle] = useState(back?.title ?? '');
  const [companyId, setCompanyId] = useState('');
  const [financeTeam, setFinanceTeam] = useState(back?.financeTeam ? String(back.financeTeam) : '');
  const [actTeam, setActTeam] = useState(back?.actTeam ? String(back.actTeam) : '');
  const [opsSector, setOpsSector] = useState(back?.opsSector ?? '');
  const [regionIds, setRegionIds] = useState<string[]>(back?.regionIds ?? []);
  const [areaStates, setAreaStates] = useState<string[]>(back?.areaStates ?? []);
  const [reason, setReason] = useState('');
  const t = m.templates.find((x) => x.key === post);
  const pickMany = (e: React.ChangeEvent<HTMLSelectElement>) => [...e.target.selectedOptions].map((o) => o.value);
  const person = m.people.find((p) => p.id === who);
  return (
    <section className="panel" id={fixed ? undefined : 'sp-set'}>
      <div className="panel-head">
        <h3>{fixed ? `Take ${person?.name ?? 'this person'} out of ${fixed.from}` : "Set a staff member's post"}</h3>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 6 }}>
        {fixed ? (
          <p className="small" role="note">
            {back
              ? `Before ${back.changedBy} changed it on ${dateLabel(back.changedAt.slice(0, 10))}, ${person?.name ?? 'they'} held ${clean(
                  m.templates.find((x) => x.key === back.post)?.label ?? back.post,
                )}: that post is chosen below. Choose another if that was wrong too.`
              : 'Everyone holds one post, so choose the right post for them. Prima has no earlier post on record for them.'}
          </p>
        ) : (
          <Help className="muted small">
            The post decides what screens and approvals the person gets. It changes at once; their org chart line and any unit they head
            stay. Moving into a company office post ends their other company access. Leaders' posts and your own are not set here.
          </Help>
        )}
        {t?.where === 'office' && (
          <p className="small" role="alert">
            {`Check before saving: ${clean(t.label)} is a company office post. Saving ends ${person?.name ?? 'this person'}'s access to every other company; only the company chosen below stays.`}
          </p>
        )}
        {t && m.secondPosts.includes(t.key) && (
          <p className="small" role="note">
            This post handles money, pay, stock or controlled items. Saving sends it to the Chief of Staff, the Deputy Chief of Staff or the
            CEO, and it changes when one of them confirms it.
          </p>
        )}
        <ErrorNotice error={act.error} />
        <Named label="Staff member">
          <select className="input" aria-label="Staff member" value={who} disabled={!!fixed} onChange={(e) => setWho(e.target.value)}>
            <option value="">Choose the staff member…</option>
            {m.people.map((p) => (
              <option key={p.id} value={p.id}>
                {`${personLine(p.name, p.title)}, now ${clean(p.post)}`}
              </option>
            ))}
          </select>
        </Named>
        <Named label="Post">
          <select className="input" aria-label="Post" value={post} onChange={(e) => setPost(e.target.value)}>
            <option value="">Choose the post…</option>
            {m.templates.map((x) => (
              <option key={x.key} value={x.key}>
                {clean(x.label)}
              </option>
            ))}
          </select>
        </Named>
        <Named label="Job title">
          <input
            className="input"
            aria-label="Job title"
            placeholder={t ? `Job title (empty: ${clean(t.label)})` : 'Job title'}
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
              {/* Agentic Office (P209): no bracket after the side's name. */}
              <option value="government">Government</option>
              <option value="private">Private · Sasa Team</option>
            </select>
          </Named>
        )}
        {t?.needs.includes('regionIds') && (
          <label className="field">
            <span>Regions covered</span>
            <select className="input" multiple value={regionIds} onChange={(e) => setRegionIds(pickMany(e))}>
              {m.regions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {t?.needs.includes('areaStates') && (
          <label className="field">
            <span>States the OM covers</span>
            <select className="input" multiple value={areaStates} onChange={(e) => setAreaStates(pickMany(e))}>
              {m.states.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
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
                `${person?.name ?? 'Staff member'} is now ${t ? clean(t.label) : 'in the new post'}.`,
              )
              .then((r) => r && (setWho(fixed?.who ?? ''), setPost(''), setTitle(''), setReason(''), onDone()))
          }
        >
          {fixed ? 'Move to this post' : 'Set post'}
        </button>
        {onCancel && (
          <button className="btn btn-sm" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </section>
  );
}

export default StaffPosts;

function Checks({ m }: { m: Map }) {
  return (
    <section className="panel" id="sp-checks">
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
              {clean(b.label)}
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
                {clean(x.label)}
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
    <section className="panel" data-anchor="add-post" id="sp-add">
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
              : `Nobody on ${clean(c.basedOnLabel)}${c.company ? ` in ${c.company}` : ''} yet: set their post above first`}
          </option>
          {fit.map((p) => (
            <option key={p.id} value={p.id}>{`${personLine(p.name, p.title)}, now ${clean(p.post)}`}</option>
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
      <section className="panel" data-anchor="run-by" id="sp-runby">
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
    <section className="panel" id="sp-sectors">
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
                {personLine(x.head.name, x.head.title)}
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
              {personLine(h.name, h.title)}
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
          {clean(x.post)}
          <span className="muted">
            {x.vacant
              ? ' · vacant'
              : x.names.length
                ? `: ${x.names.join(', ')}${x.hidden ? ` +${x.hidden}` : ''}`
                : x.hidden
                  ? `: ${x.hidden} outside your line`
                  : ''}
          </span>
        </div>
      ))
    ) : (
      <span className="muted">—</span>
    );
  const narrow = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 700px)').matches;
  return (
    <section className="panel" id="sp-raci">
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
    <section className="panel" id="sp-setters">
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
                    {personLine(p.name, p.title)}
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
            <label className="field">
              <span>Other named staff</span>
              <select className="input" multiple value={ids} onChange={(e) => setIds([...e.target.selectedOptions].map((o) => o.value))}>
                {s.candidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {personLine(p.name, p.title)}
                  </option>
                ))}
              </select>
            </label>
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
