import { api } from '../api';
import { useApp } from '../App';
import { Chip, ErrorNotice, ExpiryChip, Kpi, Loading, Sev, dateLabel, hhmm, useAction, useLoad } from '../ui';
import { useState } from 'react';
import { VacanciesPanel } from './HrJoinLeave';
import { GuardNeedsButton } from './GuardNeeds';
import { StaffMovementPanel } from './HrMovement';
import { UnbilledSitesPanel } from './FinanceMonitor';
import { StandardsDutiesPanel } from './StandardsDuties';
import { ProfitControlsPanel } from './ProfitControls';
import { Kpis } from '../kpis';

export function CompanyView() {
  const { companyId, go, me } = useApp();
  // HR asks the company head to sign vacancies and to accept staff moving in; the head cannot open the HR screen.
  const headHr =
    me.user.role === 'company_manager' ? (
      <>
        <VacanciesPanel />
        <StaffMovementPanel onlyIfAny />
        {/* F1 (Fauzan, 11 Nov 2026): the company manager sees its own company's unbilled sites. */}
        <UnbilledSitesPanel companyId={companyId} />
      </>
    ) : null;
  const { data, error } = useLoad(() => api.dashboard(companyId), [companyId]);
  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="today's picture" />
      </div>
    );
  const { row, today, attention, cases, branches } = data;

  if (!row.hasDetail) {
    return (
      <div className="page">
        <div className="page-head">
          <div>
            <h1>{data.company.name}</h1>
            <p>
              No detailed data for this company yet. Only licence dates are held. Operational figures show Unknown until the company is
              connected.
            </p>
          </div>
        </div>
        <Licences licences={row.licences} />
        {headHr}
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{data.company.name}</h1>
          <p>
            Head of company: {data.company.headOfCompany} · Branches: {branches.map((b) => `${b.name} (Model ${b.model})`).join(', ')}
          </p>
        </div>
        <GuardNeedsButton />
      </div>

      {(me.user.role === 'company_manager' || me.user.role === 'admin_exec') && <StandardsDutiesPanel />}
      {me.user.role === 'company_manager' && <ProfitControlsPanel />}

      <Kpis>
        <Kpi label="Shifts today" value={today.total} />
        <Kpi
          label="On duty"
          value={today.onDuty + today.lateOnDuty}
          tone="ok"
          note={today.lateOnDuty ? `${today.lateOnDuty} came late` : 'All on time'}
        />
        <Kpi
          label="No-shows"
          value={today.noShow}
          tone={today.noShow ? 'crit' : 'ok'}
          note={today.awaiting ? `${today.awaiting} starting now` : undefined}
        />
        <Kpi
          label="Unfilled today"
          value={today.unfilled}
          tone={today.unfilled ? 'warn' : 'ok'}
          note={`${attention.unfilledNext7} in next 7 days`}
        />
        <Kpi label="Later today" value={today.upcoming} />
        <Kpi label="Finished" value={today.done} />
      </Kpis>

      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <h2>No-shows right now</h2>
            <Chip tone={attention.noShows.length ? 'crit' : 'ok'}>{attention.noShows.length}</Chip>
          </div>
          <div className="list">
            {attention.noShows.length === 0 && <div className="empty">Everyone due on duty has clocked in.</div>}
            {attention.noShows.slice(0, 12).map((s) => (
              <div key={s.id} className="list-item">
                <div>
                  <div style={{ fontWeight: 600 }}>{s.personName}</div>
                  <div className="muted small">
                    {s.siteName} · {s.postName}
                  </div>
                </div>
                <div className="mono small">from {hhmm(s.start)}</div>
              </div>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Rostered but not allowed to work</h2>
            <Chip tone={attention.blockedRostered.length ? 'crit' : 'ok'}>{attention.blockedRostered.length}</Chip>
          </div>
          <div className="list">
            {attention.blockedRostered.length === 0 && (
              <div className="empty">Every rostered guard has valid papers for the next 7 days.</div>
            )}
            {attention.blockedRostered.map((b) => (
              <div key={b.personId} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                <button
                  className="link-row"
                  style={{ textAlign: 'left', background: 'none', border: 0, padding: 0, cursor: 'pointer' }}
                  onClick={() => go({ view: 'people', personId: b.personId })}
                >
                  <div style={{ fontWeight: 600 }}>
                    {b.name} <span className="mono muted">{b.staffNo}</span>
                  </div>
                  <div className="small" style={{ color: 'var(--crit)' }}>
                    {b.reasons.join(' ')}
                  </div>
                  <div className="muted small">
                    Next: {b.siteName}, {dateLabel(b.shiftStart)} {hhmm(b.shiftStart)}
                  </div>
                </button>
                {b.shiftIds.length > 0 &&
                  (b.canReplace ? (
                    <ReplaceBlocked shiftIds={b.shiftIds} name={b.name} />
                  ) : (
                    <div className="small muted">The site officer or the Operations Manager puts a replacement in on Roster.</div>
                  ))}
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="grid-2">
        <section className="panel">
          <div className="panel-head">
            <h2>Open cases</h2>
            <button className="btn btn-sm" onClick={() => go({ view: 'cases' })}>
              All cases
            </button>
          </div>
          <div className="list">
            {cases.filter((c) => c.status !== 'resolved').length === 0 && <div className="empty">No open cases.</div>}
            {cases
              .filter((c) => c.status !== 'resolved')
              .slice(0, 8)
              .map((c) => (
                <button key={c.id} className="list-item" onClick={() => go({ view: 'cases', caseId: c.id })}>
                  <div className="row" style={{ gap: 8, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                    <Sev s={c.severity} />
                    <div>
                      <div style={{ fontWeight: 600 }}>{c.title}</div>
                      <div className="muted small">{c.siteName}</div>
                    </div>
                  </div>
                  {c.sla === 'breached' ? <Chip tone="crit">Response late</Chip> : <Chip tone="neutral">{c.status}</Chip>}
                </button>
              ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Guard papers to fix</h2>
            <Chip tone={attention.credentialIssues.length ? 'warn' : 'ok'}>{attention.credentialIssues.length}</Chip>
          </div>
          <div className="list">
            {attention.credentialIssues.slice(0, 10).map((c, i) => (
              <button key={i} className="list-item" onClick={() => go({ view: 'people', personId: c.personId })}>
                <div>
                  <div style={{ fontWeight: 600 }}>{c.name}</div>
                  <div className="muted small">{c.message}</div>
                </div>
                <ExpiryChip status={c.status} daysLeft={c.daysLeft} text={c.chip} />
              </button>
            ))}
          </div>
        </section>
      </div>

      <Licences licences={row.licences} />
      {headHr}
    </div>
  );
}

function Licences({
  licences,
}: {
  licences: {
    type: string;
    label: string;
    expiresOn: string | null;
    status: 'OK' | 'DUE' | 'OVERDUE' | 'UNKNOWN';
    daysLeft: number | null;
  }[];
}) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Company licences</h2>
        <span className="muted small">Reminders start: KDN 120 days, MOF 90, insurance 90, SSM 60</span>
      </div>
      <div className="table-wrap" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Licence</th>
              <th>Expires</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {licences.map((l) => (
              <tr key={l.type}>
                <td>{l.label}</td>
                <td className="num">{l.expiresOn ? dateLabel(l.expiresOn) : 'No record'}</td>
                <td>
                  <ExpiryChip status={l.status} daysLeft={l.daysLeft} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type ReplacePick = { shiftId: string; start: string; siteName: string; personId: string | null; personName: string | null; note: string };

/**
 * Staff ease recheck (Fauzan, 29 Nov 2026: "Let system do more work"): for a guard who cannot work, Prima picks a
 * replacement for each coming shift from the roster's own candidate list (allowed to work first, normal rate before
 * overtime, same branch first) and the manager confirms once. Each swap is the ordinary roster change, checked again by
 * the server; a shift with nobody suitable stays for the manager to fill by hand.
 */
function ReplaceBlocked({ shiftIds, name }: { shiftIds: string[]; name: string }) {
  const [picks, setPicks] = useState<ReplacePick[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const act = useAction();
  const find = async () => {
    setBusy(true);
    setErr(null);
    try {
      const out: ReplacePick[] = [];
      const taken = new Map<string, string[]>(); // personId -> dates already given here
      for (const id of shiftIds) {
        const c = await api.candidates(id);
        // Spread the shifts: someone not yet picked in this batch first, then normal rate before overtime.
        const ok = c.candidates
          .filter((x) => !x.blocked && !(taken.get(x.person.id) ?? []).includes(c.shift.date))
          .map((x, i) => ({ x, i, n: (taken.get(x.person.id) ?? []).length }))
          .sort((a, b) => a.n - b.n || Number(a.x.extraOt > 0) - Number(b.x.extraOt > 0) || a.i - b.i)
          .map((r) => r.x);
        const best = ok[0] ?? null;
        if (best) taken.set(best.person.id, [...(taken.get(best.person.id) ?? []), c.shift.date]);
        out.push({
          shiftId: id,
          start: c.shift.start,
          siteName: c.site.name,
          personId: best?.person.id ?? null,
          personName: best?.person.name ?? null,
          note: !best ? 'Nobody suitable: fill it by hand on Roster' : best.extraOt > 0 ? `overtime ${best.extraOt} h` : 'normal rate',
        });
      }
      setPicks(out);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Prima could not pick replacements. Try again or fill it on Roster.');
    } finally {
      setBusy(false);
    }
  };
  if (!picks)
    return (
      <div>
        <button className="btn btn-sm" disabled={busy} onClick={() => void find()}>
          {busy ? 'Prima is picking…' : `Find a replacement for ${shiftIds.length} shift${shiftIds.length === 1 ? '' : 's'}`}
        </button>
        <ErrorNotice error={err} />
      </div>
    );
  const ready = picks.filter((p) => p.personId);
  return (
    <div className="panel" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div className="small" style={{ fontWeight: 600 }}>
        {`Prima's picks to replace ${name}`}
      </div>
      {picks.map((p) => (
        <div key={p.shiftId} className="small">
          {`${dateLabel(p.start)} ${hhmm(p.start)} · ${p.siteName} · ${p.personName ?? '—'}`} <span className="muted">{`(${p.note})`}</span>
        </div>
      ))}
      <ErrorNotice error={act.error} />
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {ready.length > 0 && (
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy}
            onClick={() =>
              act.run(
                async () => {
                  for (const p of ready) await api.assign(p.shiftId, p.personId);
                  return ready.length;
                },
                `${ready.length} shift${ready.length === 1 ? '' : 's'} given to the replacement.`,
              )
            }
          >
            {`Confirm ${ready.length} swap${ready.length === 1 ? '' : 's'}`}
          </button>
        )}
        <button className="btn btn-sm" onClick={() => setPicks(null)}>
          Close
        </button>
      </div>
    </div>
  );
}
