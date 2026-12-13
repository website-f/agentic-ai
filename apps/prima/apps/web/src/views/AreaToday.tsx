// My area today (Fauzan, 12 Dec 2026: "Om usually monitor both in its area. Some is security sites, some is cleaner
// services sites."). Every site the person covers or monitors, in every company, on one board: guard shifts and the
// guard duty plan for security sites, the cleaning plan for cleaning sites. Read only; a row opens the site's planner.
import { useState } from 'react';
import { dateOf, SITE_SERVICE_LABEL, type AreaSiteRow } from '@prima/core';
import { api } from '../api';
import { useApp } from '../App';
import { Chip, ErrorNotice, Kpi, Loading, useLoad } from '../ui';
import { Named } from '../named';

type Filter = 'all' | 'attention' | 'security' | 'cleaning';

function securityLine(s: NonNullable<AreaSiteRow['security']>): { text: string; tone: 'ok' | 'warn' | 'crit' | 'neutral' } {
  if (!s.shifts) return { text: 'Guards: no shifts today', tone: 'neutral' };
  const parts = [`${s.onDuty}/${s.shifts} on duty`];
  if (s.noShow) parts.push(`${s.noShow} no-show`);
  if (s.late) parts.push(`${s.late} late`);
  if (s.unfilled) parts.push(`${s.unfilled} unfilled`);
  const d = s.duty;
  parts.push(
    d
      ? `duties ${d.done + d.late}/${d.total} done${d.missed ? `, ${d.missed} missed` : ''}${d.notDone ? `, ${d.notDone} not done` : ''}`
      : 'no duty plan published',
  );
  const bad = s.noShow + s.unfilled + (d ? d.missed + d.notDone : 0);
  return { text: `Guards: ${parts.join(' · ')}`, tone: bad ? 'crit' : !d ? 'warn' : 'ok' };
}

function cleaningLine(c: NonNullable<AreaSiteRow['cleaning']>): { text: string; tone: 'ok' | 'warn' | 'crit' | 'neutral' } {
  if (!c.setUp) return { text: 'Cleaning: not set up yet', tone: 'warn' };
  if (!c.working) return { text: 'Cleaning: rest day', tone: 'neutral' };
  if (!c.status) return { text: 'Cleaning: no plan for today', tone: 'warn' };
  const parts = [`${c.status === 'draft' ? 'draft' : 'published'}`, `${c.done}/${c.total} done`];
  if (c.missed) parts.push(`${c.missed} missed`);
  if (c.redo) parts.push(`${c.redo} to redo`);
  if (c.uncovered) parts.push(`${c.uncovered} jobs not covered`);
  if (c.stockFlags) parts.push(`${c.stockFlags} stock flags`);
  if (c.slipsOutstanding) parts.push(`${c.slipsOutstanding} client slips waiting`);
  return { text: `Cleaning: ${parts.join(' · ')}`, tone: c.missed + c.redo ? 'crit' : c.status === 'draft' || c.uncovered ? 'warn' : 'ok' };
}

export function AreaTodayView() {
  const { me, go, setCompanyId, canOpen } = useApp();
  const today = dateOf(me.now);
  const [date, setDate] = useState(today);
  const [filter, setFilter] = useState<Filter>('attention');
  const board = useLoad(() => api.areaToday(date), [date]);
  const b = board.data;
  const rows = (b?.rows ?? []).filter((r) =>
    filter === 'attention' ? r.attention > 0 : filter === 'security' ? !!r.security : filter === 'cleaning' ? !!r.cleaning : true,
  );
  const open = (r: AreaSiteRow, view: 'duty' | 'cleaning') => {
    if (view === 'duty') setCompanyId(r.companyId);
    go({ view, siteId: r.siteId });
  };
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>My area today</h1>
          <p>Every guard and cleaning site you cover, in every company, on one board. Sites that need you come first.</p>
        </div>
        <Named label="Date">
          <input
            className="input"
            type="date"
            aria-label="Date"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            style={{ maxWidth: 170 }}
          />
        </Named>
      </div>
      <ErrorNotice error={board.error} />
      {!b && !board.error && <Loading what="your area" />}
      {b && (
        <>
          <div className="kpis">
            <Kpi label="Sites" value={b.totals.sites} note={`${b.totals.security} with guards · ${b.totals.cleaning} with cleaning`} />
            <Kpi label="Need you today" value={b.totals.needAttention} tone={b.totals.needAttention ? 'warn' : 'ok'} />
            <Kpi
              label="Guard no-shows and unfilled"
              value={b.totals.noShow + b.totals.unfilled}
              tone={b.totals.noShow + b.totals.unfilled ? 'crit' : 'ok'}
            />
            <Kpi
              label="Guard duties missed"
              value={b.totals.dutyMissed}
              note={`${b.totals.noDutyPlan} sites with no duty plan`}
              tone={b.totals.dutyMissed ? 'crit' : 'ok'}
            />
            <Kpi
              label="Cleaning missed or to redo"
              value={b.totals.cleaningMissed}
              note={`${b.totals.cleaningNoPlan} sites with no cleaning plan`}
              tone={b.totals.cleaningMissed ? 'crit' : 'ok'}
            />
          </div>
          <section className="panel">
            <div className="panel-head">
              <h2>Sites</h2>
              <div className="row" role="tablist" aria-label="Show">
                {(
                  [
                    ['attention', 'Need you'],
                    ['all', 'All'],
                    ['security', 'Guards'],
                    ['cleaning', 'Cleaning'],
                  ] as [Filter, string][]
                ).map(([k, label]) => (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={filter === k}
                    className={filter === k ? 'btn btn-sm btn-primary' : 'btn btn-sm'}
                    onClick={() => setFilter(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {!rows.length && <div className="empty">{filter === 'attention' ? 'Nothing needs you today.' : 'No sites here.'}</div>}
            <div className="list">
              {rows.map((r) => {
                const s = r.security ? securityLine(r.security) : null;
                const c = r.cleaning ? cleaningLine(r.cleaning) : null;
                return (
                  <div key={r.siteId} className="list-item" style={{ alignItems: 'flex-start' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{r.siteName}</div>
                      <div className="small muted">
                        {r.companyName} · <span className="mono">{r.code}</span>
                      </div>
                      {s && (
                        <div className="small" style={{ marginTop: 4 }}>
                          <Chip tone={s.tone}>{s.text}</Chip>
                        </div>
                      )}
                      {c && (
                        <div className="small" style={{ marginTop: 4 }}>
                          <Chip tone={c.tone}>{c.text}</Chip>
                        </div>
                      )}
                    </div>
                    <div className="row" style={{ justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                      {r.services.map((x) => (
                        <Chip key={x} tone="neutral">
                          {SITE_SERVICE_LABEL[x]}
                        </Chip>
                      ))}
                      {r.security && (canOpen?.('duty') ?? true) && (
                        <button className="btn btn-sm" onClick={() => open(r, 'duty')}>
                          Guard plan
                        </button>
                      )}
                      {r.cleaning && (canOpen?.('cleaning') ?? true) && (
                        <button className="btn btn-sm" onClick={() => open(r, 'cleaning')}>
                          Cleaning plan
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
