// Deployment proposal in Guard duty plans (Fauzan, 30 Nov 2026, after Shahirah's OPS 6 test; rule DEPLOY-PROPOSAL).
// The OM types the client's posts, shifts and terms; Prima works out the guards on duty, relief guards and the month's
// price, ticks each client term and our legal limits, and gives a page to download and show the client.
// A planning aid: nothing is saved and no roster changes.
// Site parameters (Fauzan, 1 Dec 2026; rule DEPLOY-SIZING): each post can carry the premise's own numbers, Prima works
// out the guards the post needs, and the client's page shows how, so the client sees a realistic guard number.
import { Help } from '../help';
import { useMemo, useState } from 'react';
import { PREMISE_RISKS, PREMISE_TYPES, deploymentProposal, type DeploymentProposal } from '@prima/core';
import { Named } from '../named';
import { Chip, Kpi, useAction } from '../ui';
import { api } from '../api';
import { useApp } from '../App';
import { rm as RM } from '../money';

type PostForm = {
  name: string;
  guardsPerShift: string;
  open: boolean;
  vehiclesPerHour: string;
  visitorsPerHour: string;
  cameras: string;
  patrolMetres: string;
  patrolPoints: string;
  patrolEveryMin: string;
  twoPerson: boolean;
  /** Shift names the post runs; empty runs every shift. */
  shifts: string[];
};
const PARAMS: { key: keyof PostForm; label: string; hint: string }[] = [
  { key: 'vehiclesPerHour', label: 'Vehicles in the busiest hour', hint: 'in and out at this gate' },
  { key: 'visitorsPerHour', label: 'Visitors in the busiest hour', hint: 'to check and register' },
  { key: 'cameras', label: 'Cameras watched live', hint: 'guard house or control room' },
  { key: 'patrolMetres', label: 'Patrol route (metres)', hint: 'one full round' },
  { key: 'patrolPoints', label: 'Tour points on the route', hint: 'points tapped each round' },
  { key: 'patrolEveryMin', label: 'A round every (minutes)', hint: 'how often the client wants one' },
];
const newPost = (name: string, guards = '1'): PostForm => ({
  name,
  guardsPerShift: guards,
  open: false,
  vehiclesPerHour: '',
  visitorsPerHour: '',
  cameras: '',
  patrolMetres: '',
  patrolPoints: '',
  patrolEveryMin: '',
  twoPerson: false,
  shifts: [],
});

type Form = {
  title: string;
  clientName: string;
  posts: PostForm[];
  shifts: { name: string; start: string; end: string }[];
  daysPerWeek: string;
  ratePerGuardHour: string;
  costPerGuardMonth: string;
  minCheckpoints: string;
  siteCheckpoints: string;
  officerVisitDays: string;
  dailyReportBy: string;
  coverHoursPerDay: string;
  /** This site's own limits (Fauzan, 2 Dec 2026); empty uses the rule DEPLOY-PROPOSAL value. */
  limits: Record<LimitKey, string>;
  surveyOn: boolean;
  survey: Survey;
};

type Survey = {
  premiseType: string;
  risk: string;
  vehicleGates24h: string;
  vehicleGatesDay: string;
  vehiclesPerHour: string;
  pedestrianGates: string;
  visitorsPerHour: string;
  lobbies: string;
  cameras: string;
  patrolMetres: string;
  tourPoints: string;
  roundEveryMin: string;
};

const SURVEY_START: Survey = {
  premiseType: 'office',
  risk: 'medium',
  vehicleGates24h: '1',
  vehicleGatesDay: '0',
  vehiclesPerHour: '',
  pedestrianGates: '0',
  visitorsPerHour: '',
  lobbies: '0',
  cameras: '',
  patrolMetres: '',
  tourPoints: '',
  roundEveryMin: '',
};

const PREMISE_LABEL: Record<string, string> = {
  office: 'Office',
  factory: 'Factory',
  warehouse: 'Warehouse',
  residential: 'Residential',
  hospital: 'Hospital or clinic',
  school: 'School or campus',
  government: 'Government building',
  retail: 'Shop or mall',
  construction: 'Construction site',
  other: 'Other',
};

const SURVEY_FIELDS: { key: Exclude<keyof Survey, 'premiseType' | 'risk'>; label: string }[] = [
  { key: 'vehicleGates24h', label: 'Vehicle gates open 24 hours' },
  { key: 'vehicleGatesDay', label: 'Vehicle gates open by day' },
  { key: 'vehiclesPerHour', label: 'Vehicles in the busiest hour' },
  { key: 'pedestrianGates', label: 'Pedestrian gates' },
  { key: 'visitorsPerHour', label: 'Visitors in the busiest hour' },
  { key: 'lobbies', label: 'Lobbies or counters to man' },
  { key: 'cameras', label: 'Cameras watched live' },
  { key: 'patrolMetres', label: 'Patrol route (metres)' },
  { key: 'tourPoints', label: 'Tour points on the route' },
  { key: 'roundEveryMin', label: 'A round every (minutes)' },
];

type LimitKey = 'restDaysPerWeek' | 'leaveReliefPct' | 'normalHoursPerWeek' | 'normalHoursPerDay' | 'maxShiftHours' | 'maxOtHoursMonth';
const LIMITS: { key: LimitKey; label: string; max: number }[] = [
  { key: 'restDaysPerWeek', label: 'Rest days a week', max: 3 },
  { key: 'leaveReliefPct', label: 'Relief for leave and MC (%)', max: 50 },
  { key: 'normalHoursPerWeek', label: 'Normal hours a week', max: 45 },
  { key: 'normalHoursPerDay', label: 'Normal hours a day', max: 8 },
  { key: 'maxShiftHours', label: 'Longest shift (hours)', max: 12 },
  { key: 'maxOtHoursMonth', label: 'Overtime a month (hours)', max: 104 },
];

const START: Form = {
  title: 'Guard deployment proposal',
  clientName: '',
  posts: [newPost('Main gate')],
  shifts: [
    { name: 'Day', start: '08:00', end: '20:00' },
    { name: 'Night', start: '20:00', end: '08:00' },
  ],
  daysPerWeek: '7',
  ratePerGuardHour: '',
  costPerGuardMonth: '',
  minCheckpoints: '',
  siteCheckpoints: '',
  officerVisitDays: '',
  dailyReportBy: '',
  coverHoursPerDay: '24',
  limits: {
    restDaysPerWeek: '',
    leaveReliefPct: '',
    normalHoursPerWeek: '',
    normalHoursPerDay: '',
    maxShiftHours: '',
    maxOtHoursMonth: '',
  },
  surveyOn: true,
  survey: SURVEY_START,
};

const mark = (ok: boolean | null) => (ok === true ? 'Met' : ok === false ? 'Not met' : 'To agree');

function work(f: Form): { p: DeploymentProposal | null; error: string | null } {
  try {
    const n = (v: string) => (v === '' ? null : Number(v));
    const posts = f.posts.map((x) => ({
      name: x.name,
      guardsPerShift: n(x.guardsPerShift),
      vehiclesPerHour: n(x.vehiclesPerHour),
      visitorsPerHour: n(x.visitorsPerHour),
      cameras: n(x.cameras),
      patrolMetres: n(x.patrolMetres),
      patrolPoints: n(x.patrolPoints),
      patrolEveryMin: n(x.patrolEveryMin),
      twoPerson: x.twoPerson,
      shifts: x.shifts,
    }));
    const { surveyOn, survey, limits: lim, ...rest } = f;
    const limits = Object.fromEntries(
      Object.entries(lim)
        .filter(([, v]) => v.trim() !== '')
        .map(([k, v]) => [k, Number(v)]),
    );
    const sv = surveyOn
      ? Object.fromEntries(Object.entries(survey).map(([k, v]) => [k, k === 'premiseType' || k === 'risk' ? v : n(v)]))
      : null;
    return { p: deploymentProposal({ ...rest, posts, survey: sv, limits: Object.keys(limits).length ? limits : null }), error: null };
  } catch (e) {
    return { p: null, error: e instanceof Error ? e.message : String(e) };
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A plain page the OM can open, print to PDF and send to the client. Our cost, margin and own legal checks stay out of it. */
function surveyPart(p: DeploymentProposal): string {
  const sv = p.input.survey;
  const r = p.survey;
  if (!sv || !r) return '';
  const facts: [string, string | number][] = [
    ['Premise', PREMISE_LABEL[sv.premiseType] ?? sv.premiseType],
    ['Risk', sv.risk === 'low' ? 'Low' : sv.risk === 'high' ? 'High' : 'Medium'],
    ['Vehicle gates open 24 hours', sv.vehicleGates24h],
    ['Vehicle gates open by day', sv.vehicleGatesDay],
    ['Vehicles in the busiest hour', sv.vehiclesPerHour],
    ['Pedestrian gates', sv.pedestrianGates],
    ['Visitors in the busiest hour', sv.visitorsPerHour],
    ['Lobbies or counters', sv.lobbies],
    ['Cameras watched live', sv.cameras],
    ['Patrol route (metres)', sv.patrolMetres],
    ['Tour points on the route', sv.tourPoints],
    ['A round every (minutes)', sv.roundEveryMin ?? 0],
  ];
  const f = facts
    .filter(([, v]) => v !== 0)
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(String(v))}</td></tr>`)
    .join('');
  const why = r.posts
    .map(
      (x) =>
        `<tr><td>${esc(x.post.name)}</td><td>${x.needed}</td><td>${x.when === 'day' ? 'Day shifts' : 'Every shift'}</td><td>${esc(x.why)}</td></tr>`,
    )
    .join('');
  const per = r.perShift.map((x) => `<tr><td>${esc(x.shift)}</td><td>${x.needed}</td><td>${x.planned}</td></tr>`).join('');
  return `<h2>The premise</h2><table><tr><th>Survey</th><th>Found</th></tr>${f}</table>
<h2>Posts the premise needs</h2><table><tr><th>Post</th><th>Guards</th><th>When</th><th>Why</th></tr>${why}</table>
<h2>Guards on each shift</h2><table><tr><th>Shift</th><th>The premise needs</th><th>This plan</th></tr>${per}</table>`;
}

export function proposalPage(p: DeploymentProposal): string {
  const i = p.input;
  const rows = p.rows
    .map((r) => `<tr><td>${esc(r.post)}</td><td>${esc(r.shift)} ${r.start}-${r.end}</td><td>${r.hours}</td><td>${r.guards}</td></tr>`)
    .join('');
  const sized = p.sizing.filter((z) => z.needed != null);
  const why = sized.length
    ? `<h2>Why this many guards</h2><p>Worked out from the premise's own numbers for each post. A number below what a post needs leaves duties undone in the busiest hour.</p><table><tr><th>Post</th><th>Guards needed on a shift</th><th>Guards in this plan</th><th>How</th></tr>${sized
        .map((z) => `<tr><td>${esc(z.post)}</td><td>${z.needed}</td><td>${z.planned}</td><td>${z.reasons.map(esc).join('<br>')}</td></tr>`)
        .join('')}</table>`
    : '';
  const ticks = p.ticks
    .filter((t) => t.kind === 'client')
    .map((t) => `<tr><td>${esc(t.term)}</td><td>${mark(t.ok)}</td><td>${esc(t.detail)}</td></tr>`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(i.title)}</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;color:#111;background:#fff}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border:1px solid #bbb;padding:6px;text-align:left;font-size:14px}h1{font-size:22px}h2{font-size:17px;margin-top:24px}.k{display:inline-block;margin:0 24px 8px 0}</style></head><body>
<h1>${esc(i.title)}</h1>${i.clientName ? `<p>For ${esc(i.clientName)}</p>` : ''}
<div><span class="k"><b>${p.onDutyPerDay}</b> guards on duty each day</span><span class="k"><b>${p.relief}</b> relief guards</span><span class="k"><b>${p.headcount}</b> guards in all</span><span class="k"><b>${p.guardHoursPerMonth}</b> guard-hours a month</span>${p.monthlyPrice != null ? `<span class="k"><b>${RM(p.monthlyPrice)}</b> a month at ${RM(i.ratePerGuardHour!)} a guard-hour</span>` : ''}</div>
<h2>Posts and shifts (${i.daysPerWeek} days a week)</h2><table><tr><th>Post</th><th>Shift</th><th>Hours</th><th>Guards</th></tr>${rows}</table>
${surveyPart(p)}${why}<h2>How the plan meets the terms</h2><table><tr><th>Term</th><th>Result</th><th>How</th></tr>${ticks}</table>
<p style="font-size:12px;color:#555">Prepared with Prima (rules ${p.rule} and DEPLOY-SIZING). Relief covers each guard's weekly rest day, leave and MC.</p></body></html>`;
}

export function DeploymentProposalPanel() {
  const [f, setF] = useState<Form>(START);
  const { p, error } = useMemo(() => work(f), [f]);
  const set = (patch: Partial<Form>) => setF({ ...f, ...patch });
  const setPost = (i: number, patch: Partial<Form['posts'][number]>) =>
    set({ posts: f.posts.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const setShift = (i: number, patch: Partial<Form['shifts'][number]>) => {
    const old = f.shifts[i].name;
    const shifts = f.shifts.map((x, j) => (j === i ? { ...x, ...patch } : x));
    // A renamed shift keeps its posts.
    const posts =
      patch.name !== undefined ? f.posts.map((x) => ({ ...x, shifts: x.shifts.map((n) => (n === old ? patch.name! : n)) })) : f.posts;
    set({ shifts, posts });
  };
  const setSurvey = (patch: Partial<Survey>) => set({ survey: { ...f.survey, ...patch } });
  const s = (v: number | null | undefined) => (v == null ? '' : String(v));
  const useRecommended = () => {
    if (!p?.survey) return;
    set({
      posts: p.survey.posts.map((r) => ({
        ...newPost(r.post.name, s(r.post.guardsPerShift)),
        vehiclesPerHour: s(r.post.vehiclesPerHour),
        visitorsPerHour: s(r.post.visitorsPerHour),
        cameras: s(r.post.cameras),
        patrolMetres: s(r.post.patrolMetres),
        patrolPoints: s(r.post.patrolPoints),
        patrolEveryMin: s(r.post.patrolEveryMin),
        twoPerson: !!r.post.twoPerson,
        shifts: r.post.shifts,
      })),
    });
  };
  const download = () => {
    if (!p) return;
    const url = URL.createObjectURL(new Blob([proposalPage(p)], { type: 'text/html' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(p.input.clientName || 'deployment').replace(/[^\w-]+/g, '-').toLowerCase()}-proposal.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const field = (label: string, key: keyof Form, props: Record<string, unknown> = {}) => (
    <Named label={label}>
      <input
        className="input"
        aria-label={label}
        value={f[key] as string}
        onChange={(e) => set({ [key]: e.target.value } as Partial<Form>)}
        {...props}
      />
    </Named>
  );
  return (
    <section className="panel" data-deployment-proposal>
      <div className="panel-head">
        <h2>Deployment proposal</h2>
        <div className="row">
          <Chip tone="neutral">Planning only: nothing is saved</Chip>
          <button className="btn btn-primary btn-sm" disabled={!p} onClick={download}>
            Download for the client
          </button>
        </div>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 10 }}>
        <Help className="small muted">
          Fill in the premise survey: Prima lists the posts the site needs, with the reason and guards for each, and Use these posts fills
          them in. Each post runs on the shifts you tick. Or type the client's posts, shifts and terms. Open Site parameters on a post
          (busiest-hour vehicles and visitors, cameras, patrol route) and Prima works out the guards that post needs, so the number is
          realistic and the client's page shows why. Prima also works out the relief guards and the month's price, and ticks each term and
          our legal limits. Our cost, margin and the law lines stay off the client's page: fix any law line that is not met before you send
          it.
        </Help>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {field('Proposal title', 'title', { style: { minWidth: 240 } })}
          {field('Client', 'clientName', { style: { minWidth: 220 } })}
          {field('Days a week', 'daysPerWeek', { type: 'number', min: 1, max: 7, style: { maxWidth: 90 } })}
          {field('Hours a day to cover', 'coverHoursPerDay', { type: 'number', min: 1, max: 24, style: { maxWidth: 110 } })}
        </div>
        <details data-site-limits>
          <summary>
            This site's limits{' '}
            {p?.siteLimits ? (
              <Chip tone="info">Set for this site</Chip>
            ) : (
              <span className="small muted">
                (empty uses the usual:{' '}
                {p
                  ? `${p.limits.restDaysPerWeek} rest day, ${p.limits.leaveReliefPct}% relief, ${p.limits.normalHoursPerWeek} hours a week`
                  : 'rule values'}
                )
              </span>
            )}
          </summary>
          <div className="small muted" style={{ margin: '6px 0' }}>
            Some sites need their own numbers. Leave a box empty for the usual value. A site may be stricter than the law, never looser.
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {LIMITS.map((l) => (
              <Named key={l.key} label={l.label}>
                <input
                  className="input"
                  aria-label={l.label}
                  type="number"
                  min={0}
                  max={l.max}
                  style={{ maxWidth: 110 }}
                  placeholder={p ? String(p.limits[l.key]) : ''}
                  value={f.limits[l.key]}
                  onChange={(e) => set({ limits: { ...f.limits, [l.key]: e.target.value } })}
                />
              </Named>
            ))}
          </div>
        </details>
        <div data-premise-survey>
          <label className="row small" style={{ gap: 6, fontWeight: 600 }}>
            <input type="checkbox" checked={f.surveyOn} onChange={(e) => set({ surveyOn: e.target.checked })} />
            Premise survey: which posts the site needs
          </label>
          {f.surveyOn && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
              <Named label="Premise">
                <select
                  className="input"
                  aria-label="Premise"
                  value={f.survey.premiseType}
                  onChange={(e) => setSurvey({ premiseType: e.target.value })}
                >
                  {PREMISE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {PREMISE_LABEL[t]}
                    </option>
                  ))}
                </select>
              </Named>
              <Named label="Risk">
                <select className="input" aria-label="Risk" value={f.survey.risk} onChange={(e) => setSurvey({ risk: e.target.value })}>
                  {PREMISE_RISKS.map((t) => (
                    <option key={t} value={t}>
                      {t === 'low' ? 'Low' : t === 'medium' ? 'Medium' : 'High'}
                    </option>
                  ))}
                </select>
              </Named>
              {SURVEY_FIELDS.map((x) => (
                <Named key={x.key} label={x.label}>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    aria-label={x.label}
                    value={f.survey[x.key]}
                    onChange={(e) => setSurvey({ [x.key]: e.target.value } as Partial<Survey>)}
                    style={{ maxWidth: 130 }}
                  />
                </Named>
              ))}
            </div>
          )}
        </div>
        {p?.survey && (
          <div data-recommended-posts>
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <div className="small" style={{ fontWeight: 600 }}>
                Posts the premise needs
              </div>
              <button className="btn btn-sm" onClick={useRecommended}>
                Use these posts
              </button>
            </div>
            <div className="table-wrap" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th>Post</th>
                    <th>Guards</th>
                    <th>When</th>
                    <th>Why</th>
                  </tr>
                </thead>
                <tbody>
                  {p.survey.posts.map((x) => (
                    <tr key={x.post.name}>
                      <td>{x.post.name}</td>
                      <td>{x.needed}</td>
                      <td>{x.when === 'day' ? 'Day shifts' : 'Every shift'}</td>
                      <td className="small">{x.why}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {p.survey.perShift.map((x) => (
                <Chip key={x.shift} tone={x.planned >= x.needed ? 'ok' : 'crit'}>
                  {x.shift}: {x.planned} planned, {x.needed} needed
                </Chip>
              ))}
            </div>
          </div>
        )}
        <div>
          <div className="small" style={{ fontWeight: 600 }}>
            Posts
          </div>
          {f.posts.map((x, i) => (
            <div className="row" key={i} style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
              <input
                className="input"
                aria-label={`Post ${i + 1} name`}
                value={x.name}
                onChange={(e) => setPost(i, { name: e.target.value })}
              />
              <input
                className="input"
                type="number"
                min={1}
                max={50}
                aria-label={`Post ${i + 1} guards on each shift`}
                value={x.guardsPerShift}
                onChange={(e) => setPost(i, { guardsPerShift: e.target.value })}
                style={{ maxWidth: 90 }}
              />
              <span className="small muted">guards, on</span>
              {f.shifts.map((sh) => (
                <label key={sh.name} className="row small" style={{ gap: 4 }}>
                  <input
                    type="checkbox"
                    aria-label={`Post ${i + 1} on ${sh.name}`}
                    checked={x.shifts.length === 0 || x.shifts.includes(sh.name)}
                    onChange={(e) => {
                      const on = x.shifts.length === 0 ? f.shifts.map((y) => y.name) : x.shifts;
                      const next = e.target.checked ? [...on, sh.name] : on.filter((n) => n !== sh.name);
                      setPost(i, { shifts: next.length === f.shifts.length ? [] : next });
                    }}
                  />
                  {sh.name}
                </label>
              ))}
              {(() => {
                const z = p?.sizing[i];
                if (!z || z.needed == null) return null;
                const short = x.guardsPerShift !== '' && Number(x.guardsPerShift) < z.needed;
                return (
                  <>
                    <Chip tone={short ? 'crit' : 'ok'}>Prima: {z.needed} needed</Chip>
                    {String(z.needed) !== x.guardsPerShift && (
                      <button className="btn btn-sm" onClick={() => setPost(i, { guardsPerShift: String(z.needed) })}>
                        Use {z.needed}
                      </button>
                    )}
                  </>
                );
              })()}
              <button className="btn btn-ghost btn-sm" aria-expanded={x.open} onClick={() => setPost(i, { open: !x.open })}>
                {x.open ? 'Hide site parameters' : 'Site parameters'}
              </button>
              {f.posts.length > 1 && (
                <button data-no-confirm className="btn btn-ghost btn-sm" onClick={() => set({ posts: f.posts.filter((_, j) => j !== i) })}>
                  Take out
                </button>
              )}
              {x.open && (
                <div data-post-params style={{ display: 'grid', gap: 6, width: '100%', paddingLeft: 8 }}>
                  <div className="small muted">
                    Fill only what applies to this post. Prima works out the guards it needs; leave guards on each shift empty to take
                    Prima's number.
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                    {PARAMS.map((q) => (
                      <Named key={q.key} label={q.label}>
                        <input
                          className="input"
                          type="number"
                          min={0}
                          aria-label={`Post ${i + 1} ${q.label}`}
                          placeholder={q.hint}
                          value={x[q.key] as string}
                          onChange={(e) => setPost(i, { [q.key]: e.target.value } as Partial<PostForm>)}
                          style={{ maxWidth: 170 }}
                        />
                      </Named>
                    ))}
                  </div>
                  <label className="row small" style={{ gap: 6 }}>
                    <input type="checkbox" checked={x.twoPerson} onChange={(e) => setPost(i, { twoPerson: e.target.checked })} />
                    Two guards together at all times (cash, armed or high-risk post)
                  </label>
                  {p?.sizing[i]?.reasons.map((r) => (
                    <div className="small" key={r}>
                      {r}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
          {f.posts.length < 30 && (
            <button
              className="btn btn-sm"
              style={{ marginTop: 4 }}
              onClick={() => set({ posts: [...f.posts, newPost(`Post ${f.posts.length + 1}`)] })}
            >
              Add a post
            </button>
          )}
        </div>
        <div>
          <div className="small" style={{ fontWeight: 600 }}>
            Shifts
          </div>
          {f.shifts.map((x, i) => (
            <div className="row" key={i} style={{ gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
              <input
                className="input"
                aria-label={`Shift ${i + 1} name`}
                value={x.name}
                onChange={(e) => setShift(i, { name: e.target.value })}
                style={{ maxWidth: 140 }}
              />
              <input
                className="input"
                type="time"
                aria-label={`Shift ${i + 1} start`}
                value={x.start}
                onChange={(e) => setShift(i, { start: e.target.value })}
                style={{ maxWidth: 130 }}
              />
              <input
                className="input"
                type="time"
                aria-label={`Shift ${i + 1} end`}
                value={x.end}
                onChange={(e) => setShift(i, { end: e.target.value })}
                style={{ maxWidth: 130 }}
              />
              {f.shifts.length > 1 && (
                <button
                  data-no-confirm
                  className="btn btn-ghost btn-sm"
                  onClick={() =>
                    set({
                      shifts: f.shifts.filter((_, j) => j !== i),
                      posts: f.posts.map((y) => ({ ...y, shifts: y.shifts.filter((n) => n !== x.name) })),
                    })
                  }
                >
                  Take out
                </button>
              )}
            </div>
          ))}
          {f.shifts.length < 4 && (
            <button
              className="btn btn-sm"
              style={{ marginTop: 4 }}
              onClick={() => set({ shifts: [...f.shifts, { name: `Shift ${f.shifts.length + 1}`, start: '08:00', end: '16:00' }] })}
            >
              Add a shift
            </button>
          )}
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {field('Price per guard-hour (RM)', 'ratePerGuardHour', { type: 'number', min: 0, step: '0.01', style: { maxWidth: 140 } })}
          {field('Our cost of one guard a month (RM)', 'costPerGuardMonth', {
            type: 'number',
            min: 0,
            step: '0.01',
            style: { maxWidth: 160 },
          })}
          {field('Guard tour points asked', 'minCheckpoints', { type: 'number', min: 0, style: { maxWidth: 110 } })}
          {field('Points at the premise', 'siteCheckpoints', { type: 'number', min: 0, style: { maxWidth: 110 } })}
          {field('Officer visit every (days)', 'officerVisitDays', { type: 'number', min: 1, style: { maxWidth: 110 } })}
          {field('Daily report by', 'dailyReportBy', { type: 'time', style: { maxWidth: 130 } })}
        </div>
        {error && (
          <div className="notice" data-tone="warn">
            {error}
          </div>
        )}
        {p && (
          <>
            <div className="kpis">
              <Kpi label="Guards on duty each day" value={p.onDutyPerDay} />
              <Kpi label="Relief guards" value={p.relief} />
              <Kpi label="Guards in all" value={p.headcount} />
              <Kpi label="Guard-hours a month" value={p.guardHoursPerMonth} />
              {p.monthlyPrice != null && <Kpi label="Price a month" value={RM(p.monthlyPrice)} />}
              {p.margin != null && <Kpi label="Margin a month (ours only)" value={RM(p.margin)} />}
            </div>
            <div className="table-wrap" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th>Term</th>
                    <th>From</th>
                    <th>Result</th>
                    <th>How</th>
                  </tr>
                </thead>
                <tbody>
                  {p.ticks.map((t) => (
                    <tr key={t.term}>
                      <td>{t.term}</td>
                      <td>{t.kind === 'law' ? 'Law' : 'Client'}</td>
                      <td>
                        <Chip tone={t.ok === true ? 'ok' : t.ok === false ? 'crit' : 'warn'}>{mark(t.ok)}</Chip>
                      </td>
                      <td className="small">{t.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <QuotationFromPlan p={p} />
          </>
        )}
      </div>
    </section>
  );
}

/**
 * Make the quotation from this plan (Fauzan, 3 Dec 2026: "Yes carry through"). The quotation keeps the posts and shifts,
 * the contract made from it takes one line per post and shift, and the contract makes the site's posts: keyed once.
 */
function QuotationFromPlan({ p }: { p: DeploymentProposal }) {
  const { me } = useApp();
  const act = useAction();
  const [companyId, setCompanyId] = useState(me.companies[0]?.id ?? '');
  const [siteName, setSiteName] = useState('');
  const [validDays, setValidDays] = useState('30');
  const [made, setMade] = useState<string | null>(null);
  if (!me.companies.length) return null;
  const rate = p.monthlyPrice != null && p.headcount ? Math.round((p.monthlyPrice / p.headcount) * 100) / 100 : null;
  return (
    <div className="card" data-anchor="quotation-from-plan" style={{ display: 'grid', gap: 8 }}>
      <strong>Make the quotation from this plan</strong>
      <Help className="small muted">
        The quotation takes {p.headcount} guards{rate != null ? ` at ${RM(rate)} a guard a month` : ''} and keeps every post and shift. When
        the client accepts, Contracts starts the contract from it with one line per post and shift, and the contract makes the site&apos;s
        posts.
      </Help>
      {rate == null ? <p className="small muted">Give the client&apos;s price per guard-hour first.</p> : null}
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <Named label="Company">
          <select className="input" aria-label="Company" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            {me.companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Named>
        <Named label="Site name">
          <input className="input" aria-label="Site name" value={siteName} onChange={(e) => setSiteName(e.target.value)} />
        </Named>
        <Named label="Valid for (days)">
          <input
            className="input"
            aria-label="Valid for (days)"
            style={{ width: 80 }}
            value={validDays}
            onChange={(e) => setValidDays(e.target.value)}
          />
        </Named>
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy || rate == null || !companyId || !p.input.clientName.trim()}
          onClick={async () => {
            const q = await act.run(
              () =>
                api.createQuotation(companyId, {
                  client: p.input.clientName,
                  siteName,
                  tenderId: null,
                  guards: p.headcount,
                  hoursPerDay: 12,
                  ratePerGuard: rate ?? 0,
                  validDays: Number(validDays) || 30,
                  deployment: p.input,
                }),
              (x) => `${x.ref} saved as a draft with the plan's posts and shifts.`,
            );
            if (q) setMade(q.ref);
          }}
        >
          Make the quotation
        </button>
      </div>
      {!p.input.clientName.trim() ? <p className="small muted">Give the client&apos;s name first.</p> : null}
      {made ? (
        <p className="small">{made} is a draft in Commercial. The company manager approves it before it goes to the client.</p>
      ) : null}
    </div>
  );
}
