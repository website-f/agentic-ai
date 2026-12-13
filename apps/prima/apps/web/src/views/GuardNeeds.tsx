import { useState } from 'react';
import { isGroupLeader } from '@prima/core';
import { api } from '../api';
import { useApp } from '../App';
import { Help } from '../help';
import { Chip, Drawer, ErrorNotice, Loading, dateLabel, useLoad } from '../ui';

/**
 * Guard needs look-ahead (plan "Adding the 11 Slack and Salesforce ideas", idea 4, Fauzan 12 Dec 2026). One button where
 * each team already works (company page, Foreign workers, Vacancies) opens the same read-only panel: needed, have,
 * going and gap by month, and the lists behind them. Hiring still goes through the vacancy approval and FW-2.
 */
export function canSeeGuardNeeds(u: ReturnType<typeof useApp>['me']['user']): boolean {
  if (u.integration) return false;
  return (
    isGroupLeader(u) ||
    u.role === 'company_manager' ||
    u.role === 'admin_exec' ||
    u.opsTier === 'ops_director' ||
    u.opsTier === 'ogm' ||
    u.opsTier === 'coo' ||
    (u.role === 'pwvsb_officer' && (u.department === 'hr' || u.department === 'fwm'))
  );
}

export function GuardNeedsButton() {
  const { me, companyId } = useApp();
  const [open, setOpen] = useState(false);
  if (!canSeeGuardNeeds(me.user)) return null;
  return (
    <>
      <button className="btn btn-sm" onClick={() => setOpen(true)}>
        Guard needs
      </button>
      {open && <GuardNeedsDrawer start={companyId} onClose={() => setOpen(false)} />}
    </>
  );
}

const GOING: Record<'permit' | 'age' | 'leaving', string> = {
  permit: 'Permit ends, no renewal submitted',
  age: 'Over the age limit',
  leaving: 'Last day recorded',
};

function GuardNeedsDrawer({ start, onClose }: { start: string; onClose: () => void }) {
  const { me } = useApp();
  const companies = me.companies ?? [];
  const [companyId, setCompanyId] = useState(start || companies[0]?.id || '');
  const { data, error } = useLoad(() => api.guardNeeds(companyId), [companyId]);
  const [list, setList] = useState<'sites' | 'new' | 'maybe' | 'ending' | 'going' | null>(null);
  return (
    <Drawer title="Guard needs" sub={data ? `${data.companyName} · next ${data.months.length} months` : undefined} onClose={onClose}>
      {companies.length > 1 && (
        <label className="small">
          Company{' '}
          <select className="input" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <ErrorNotice error={error} />}
      {!data && !error && <Loading what="guard needs" />}
      {data && (
        <>
          <Help className="muted small">
            Posts per day times the relief factor, plus won work, less contracts ending. Going counts permits ending with no renewal
            submitted, guards over the age limit and recorded last days. Numbers only: hiring still goes through Vacancies and foreign
            worker recruitment.
          </Help>
          <div className="wrap">
            <table className="table small">
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Needed</th>
                  <th>Have</th>
                  <th>Going</th>
                  <th>Gap</th>
                  <th>Maybe</th>
                </tr>
              </thead>
              <tbody>
                {data.months.map((m) => (
                  <tr key={m.month}>
                    <td>{m.month}</td>
                    <td className="num">{m.needed}</td>
                    <td className="num">{m.have}</td>
                    <td className="num">{m.going}</td>
                    <td className="num">
                      <Chip tone={m.gap > 0 ? 'crit' : 'ok'}>{m.gap > 0 ? `+${m.gap}` : String(m.gap)}</Chip>
                    </td>
                    <td className="num">{m.maybe}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="muted small">Relief factor {data.relief}</div>
          {data.unknownSites > 0 && (
            <Chip tone="warn" title="These sites have no roster coverage and no contract shifts, so needed is a floor">
              {`${data.unknownSites} sites without posts`}
            </Chip>
          )}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            {(
              [
                ['sites', 'Sites', data.sites.length],
                ['new', 'Won work', data.newWork.length],
                ['maybe', 'Proposals', data.maybe.length],
                ['ending', 'Contracts ending', data.ending.length],
                ['going', 'Going', data.going.length],
              ] as const
            ).map(([k, label, n]) => (
              <button key={k} className="btn btn-sm" aria-pressed={list === k} onClick={() => setList(list === k ? null : k)}>
                {label} <span className="num">{n}</span>
              </button>
            ))}
          </div>
          <div className="list">
            {list === 'sites' &&
              data.sites.map((s) => (
                <div key={s.id} className="list-item">
                  <span>{s.name}</span>
                  <span className="muted small">
                    <span className="num">{s.posts}</span>{' '}
                    {s.from === 'coverage' ? '· roster' : s.from === 'contract' ? '· contract' : '· not set'}
                  </span>
                </div>
              ))}
            {list === 'new' &&
              data.newWork.map((w) => (
                <div key={w.id} className="list-item">
                  <span>{w.name}</span>
                  <span className="muted small">
                    <span className="num">{w.guards}</span> {w.kind === 'lead' ? '· lead won' : '· tender won'}
                  </span>
                </div>
              ))}
            {list === 'maybe' &&
              data.maybe.map((w) => (
                <div key={w.id} className="list-item">
                  <span>{w.name}</span>
                  <span className="num muted small">{w.guards}</span>
                </div>
              ))}
            {list === 'ending' &&
              data.ending.map((e) => (
                <div key={e.clientId} className="list-item">
                  <span>{e.name}</span>
                  <span className="muted small">
                    {dateLabel(e.endsOn)} · <span className="num">{e.posts}</span>
                  </span>
                </div>
              ))}
            {list === 'going' &&
              data.going.map((g) => (
                <div key={g.id} className="list-item">
                  <span>
                    {g.name} <span className="muted small">{g.staffNo}</span>
                  </span>
                  <span className="muted small">
                    {GOING[g.reason]} · {dateLabel(g.on)}
                  </span>
                </div>
              ))}
          </div>
        </>
      )}
    </Drawer>
  );
}
