import { Fragment, useMemo, useState } from 'react';

import { structure, type OrgUnitRow, type PositionRow, type Structure, type StructureMember } from '../api/structure';
import { Help } from '../help';
import { Kpis } from '../kpis';
import { Chip, Kpi, useLoad } from '../ui';

/**
 * P166 (Fitri, 2 Dec 2026: "staff posts page and org chart, why not synced? I saw nobody in staff posts. In org chart we
 * already have a few, so put them in staff posts"): Staff posts reads each person's post from their Prima account's job
 * fields, which nobody has set yet; the org chart places people in the office's roles. This shows the org chart's roles
 * and who holds them on Staff posts (read only), and names who holds a role with the same title beside each post.
 * Setting a post in Prima stays with the Chief of Staff, the Deputy or the CEO (it changes what the person may do).
 */

export const titleKey = (s: string | null | undefined) =>
  (s ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * P166 (Fitri, 2 Dec 2026: "staff posts is their duties ... the org chart is their structure, so both must sync each
 * other"): the Prima post each org chart role is. Checked in order (a Regional OM before an OM, the Deputy Chief of
 * Staff before the Chief of Staff); then a role titled exactly like a post.
 */
const ROLE_TO_POST: [RegExp, string][] = [
  [/^vice chairman/, 'vice_chairman'],
  [/^chairman/, 'chairman'],
  [/^(chief executive officer|ceo|group ceo)$/, 'ceo'],
  [/^(chief operating officer|coo)$/, 'coo'],
  [/^deputy chief of staff/, 'deputy_cos'],
  [/^chief of staff/, 'cos'],
  [/^(director of finance|finance director)/, 'finance_director'],
  [/^deputy finance director/, 'finance_deputy_director'],
  [/^finance account manager/, 'finance_account_manager'],
  [/^finance team leader/, 'finance_leader'],
  [/^(finance executive|finance|finance staff)$/, 'finance_staff'],
  [/^credit officer/, 'credit_officer'],
  [/^(head of company|company manager|general manager)\b/, 'company_manager'],
  [/^(local company administrator|admin executive|goodwill admin executive|admin exec)/, 'admin_exec'],
  [/^branch manager/, 'branch_manager'],
  [/^sector head/, 'sector_head'],
  [/^operations general manager/, 'ogm'],
  [/^operations director/, 'ops_director'],
  [/^regional operations manager/, 'ops_regional'],
  [/^operations manager/, 'ops_om'],
  [/^(operations executive|operations staff)/, 'ops_staff'],
  [/^(head of it|it manager)\b/, 'it_manager'],
  [/^it lead/, 'it_lead'],
  [/^it executive/, 'it_executive'],
  [/^(hr manager|hr administrator|hr executive|head of human resources|hr staff)/, 'hr'],
  [/^(head of fwm|fwm manager)/, 'fwm_manager'],
  [/^fwm deputy/, 'fwm_deputy'],
  [/^fwm executive/, 'fwm_executive'],
  [/^act director/, 'act_director'],
  [/^act manager/, 'act_manager'],
  [/^(act executive|act auditor)/, 'act_auditor'],
  [/^act enforcement/, 'act_enforcement'],
  [/^(director of asset management|asset director)/, 'asset_director'],
  [/^asset (executive|staff)/, 'asset_staff'],
  [/^cms/, 'cms'],
  [/^arms control/, 'arms_control'],
  [/^inventory manager/, 'proc_manager'],
  [/^(inventory executive|procurement executive)/, 'proc_executive'],
  [/^(storekeeper|store helper)/, 'proc_storekeeper'],
  [/^(logistics|transport)/, 'transport'],
  [/^marketing manager/, 'marketing_manager'],
  [/^deputy marketing manager/, 'marketing_deputy'],
  [/^tender executive/, 'marketing_executive'],
  [/^pdpa/, 'pdpa'],
  [/^legal/, 'legal'],
  [/^director office/, 'director_office'],
];

/** The Prima post an org chart role is, or null. `posts`: every post's key and label (an exact title match). */
export function postKeyOf(p: Pick<PositionRow, 'title' | 'aliases'>, posts: { key: string; label: string }[]): string | null {
  const titles = [p.title, ...(p.aliases ?? [])].map(titleKey).filter(Boolean);
  for (const t of titles) for (const [re, key] of ROLE_TO_POST) if (re.test(t)) return key;
  for (const t of titles) {
    const hit = posts.find((x) => titleKey(x.label) === t);
    if (hit) return hit.key;
  }
  return null;
}

export interface ChartPerson {
  name: string;
  role: string;
  unit: string;
}

export interface ChartHolders {
  s: Structure | null;
  /** Names holding an org chart role, by the role's title (and its other names). */
  byTitle: Map<string, string[]>;
}

/** P166: who holds each Prima post on the org chart (by the role they are placed in). */
export function chartPeopleByPost(s: Structure | null, posts: { key: string; label: string }[]): Map<string, ChartPerson[]> {
  const out = new Map<string, ChartPerson[]>();
  if (!s) return out;
  const pos = new Map(s.positions.map((p) => [p.id, p]));
  const units = new Map(s.units.map((u) => [u.id, u]));
  for (const m of s.members) {
    if (!m.is_active || !m.position_id) continue;
    const p = pos.get(m.position_id);
    const key = p ? postKeyOf(p, posts) : null;
    if (!p || !key) continue;
    out.set(key, [...(out.get(key) ?? []), { name: m.name, role: p.title, unit: units.get(p.unit_id)?.name ?? '' }]);
  }
  for (const list of out.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/** The office's org chart, when Prima runs inside the office (else nothing). */
export function useChartHolders(): ChartHolders {
  const got = useLoad(() => structure.get().catch(() => null), []);
  return useMemo(() => {
    const s = got.data ?? null;
    const byTitle = new Map<string, string[]>();
    if (!s) return { s, byTitle };
    const pos = new Map(s.positions.map((p) => [p.id, p]));
    for (const m of s.members) {
      if (!m.is_active || !m.position_id) continue;
      const p = pos.get(m.position_id);
      if (!p) continue;
      for (const t of [p.title, p.title_ms, ...(p.aliases ?? [])]) {
        const k = titleKey(t);
        if (!k) continue;
        const list = byTitle.get(k) ?? [];
        if (!list.includes(m.name)) list.push(m.name);
        byTitle.set(k, list);
      }
    }
    return { s, byTitle };
  }, [got.data]);
}

interface Line {
  unit: OrgUnitRow;
  depth: number;
  roles: { p: PositionRow; people: StructureMember[]; boss: string }[];
}

function linesOf(s: Structure): Line[] {
  const kids = new Map<string, OrgUnitRow[]>();
  for (const u of s.units) {
    if (u.hidden) continue;
    const k = u.parent_id ?? '';
    kids.set(k, [...(kids.get(k) ?? []), u]);
  }
  for (const list of kids.values()) list.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  const pos = new Map(s.positions.map((p) => [p.id, p]));
  const holders = new Map<string, StructureMember[]>();
  for (const m of s.members) if (m.is_active && m.position_id) holders.set(m.position_id, [...(holders.get(m.position_id) ?? []), m]);
  const out: Line[] = [];
  const walk = (parent: string, depth: number) => {
    for (const u of kids.get(parent) ?? []) {
      const roles = s.positions
        .filter((p) => p.unit_id === u.id)
        .sort((a, b) => a.level - b.level || a.sort - b.sort || a.title.localeCompare(b.title))
        .map((p) => ({
          p,
          people: (holders.get(p.id) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
          boss: p.reports_to_id ? (pos.get(p.reports_to_id)?.title ?? '') : '',
        }));
      out.push({ unit: u, depth, roles });
      walk(u.id, depth + 1);
    }
  };
  walk('', 0);
  return out;
}

export function OrgChartPosts({ s }: { s: Structure }) {
  const [find, setFind] = useState('');
  const [filledOnly, setFilledOnly] = useState(true);
  const all = useMemo(() => linesOf(s), [s]);
  const q = titleKey(find);
  const lines = useMemo(
    () =>
      all
        .map((l) => ({
          ...l,
          roles: l.roles.filter(
            (r) =>
              (!filledOnly || r.people.length > 0) &&
              (!q || titleKey(`${l.unit.name} ${r.p.title} ${r.people.map((m) => m.name).join(' ')}`).includes(q)),
          ),
        }))
        .filter((l) => l.roles.length > 0),
    [all, filledOnly, q],
  );
  const roles = all.reduce((n, l) => n + l.roles.length, 0);
  const filled = all.reduce((n, l) => n + l.roles.filter((r) => r.people.length).length, 0);
  const placed = s.members.filter((m) => m.is_active && m.position_id).length;
  return (
    <section className="panel">
      <div className="panel-head">
        <h3>From the org chart</h3>
      </div>
      <div className="panel-body" style={{ display: 'grid', gap: 8 }}>
        <Help className="muted small">
          Who holds each role on the org chart, unit by unit, as it is now. Changes on the org chart show here at once.
          A Prima post (above) is set separately, because it changes what the person may do in Prima.
        </Help>
        <Kpis>
          <Kpi label="Roles on the chart" value={roles} />
          <Kpi label="Roles filled" value={filled} tone="ok" />
          <Kpi label="People placed" value={placed} />
        </Kpis>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input className="input" style={{ flex: '1 1 240px' }} aria-label="Find on the org chart" placeholder="Find a unit, role or name" value={find} onChange={(e) => setFind(e.target.value)} />
          <label className="small row" style={{ gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={filledOnly} onChange={(e) => setFilledOnly(e.target.checked)} />
            Only roles someone holds
          </label>
        </div>
      </div>
      <div className="table-wrap">
        <table className="table small">
          <thead>
            <tr>
              <th>Role</th>
              <th>Reports to</th>
              <th>Held by</th>
              <th>Planned</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <Fragment key={l.unit.id}>
                <tr>
                  <td colSpan={4} style={{ paddingLeft: 8 + Math.min(l.depth, 6) * 14, background: 'var(--surface-2)' }}>
                    <strong data-no-translate>{l.unit.name}</strong>
                  </td>
                </tr>
                {l.roles.map((r) => (
                  <tr key={r.p.id}>
                    <td style={{ paddingLeft: 20 + Math.min(l.depth, 6) * 14 }}>
                      <span data-no-translate>{r.p.title}</span>{' '}
                      {r.people.length ? null : <Chip tone="neutral">Nobody</Chip>}
                    </td>
                    <td data-no-translate>{r.boss || '—'}</td>
                    <td data-no-translate>{r.people.map((m) => m.name).join(', ') || '—'}</td>
                    <td>{r.p.headcount ?? '—'}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
            {!lines.length && (
              <tr>
                <td colSpan={4} className="muted">
                  Nothing matches.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
