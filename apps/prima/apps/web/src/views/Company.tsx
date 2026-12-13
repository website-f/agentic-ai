import {
  ArrowRightIcon,
  CalendarCheckIcon,
  CheckCircleIcon,
  ClockIcon,
  UserCheckIcon,
  UserMinusIcon,
  WarningIcon,
} from '@phosphor-icons/react';
import { api } from '../api';
import { useApp } from '../App';
import { Chip, ErrorNotice, ExpiryChip, Loading, Sev, dateLabel, hhmm, useAction, useLoad } from '../ui';
import { Card, Empty, PageHead, Person, Stat, Stats } from '../kit';
import { useState } from 'react';
import { VacanciesPanel } from './HrJoinLeave';
import { GuardNeedsButton } from './GuardNeeds';
import { StaffMovementPanel } from './HrMovement';
import { RecordButton, useRecordKinds } from './RecordForm';
import { ImportButton } from './ImportDrawer';
import '../styles/leadership.css';
import { UnbilledSitesPanel } from './FinanceMonitor';
import { StandardsDutiesPanel } from './StandardsDuties';
import { ProfitControlsPanel } from './ProfitControls';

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
      <div className="page ld">
        <PageHead
          title={data.company.name}
          sub="No detailed data for this company yet. Only licence dates are held. Operational figures show Unknown until the company is connected."
          actions={<LicenceAdd companyId={data.company.id} />}
        />
        <Licences licences={row.licences} companyId={data.company.id} onAll={() => go({ view: 'compliance' })} />
        {headHr}
      </div>
    );
  }

  const open = cases.filter((c) => c.status !== 'resolved');
  return (
    <div className="page ld">
      <PageHead
        title={data.company.name}
        sub={<>Head of company: {data.company.headOfCompany || 'not recorded yet'}</>}
        actions={
          <>
            <GuardNeedsButton />
            <LicenceAdd companyId={data.company.id} />
          </>
        }
      >
        {branches.length > 0 && (
          <div className="ld-branches" aria-label="Branches">
            <span className="label">Branches</span>
            {branches.map((b) => (
              <span key={b.name} className="ld-branch">
                {b.name} <span className="muted">Model {b.model}</span>
              </span>
            ))}
          </div>
        )}
      </PageHead>

      {(me.user.role === 'company_manager' || me.user.role === 'admin_exec') && <StandardsDutiesPanel />}
      {me.user.role === 'company_manager' && <ProfitControlsPanel />}

      <Stats>
        <Stat label="Shifts today" value={today.total} icon={<CalendarCheckIcon />} tone="info" />
        <Stat
          label="On duty"
          value={today.onDuty + today.lateOnDuty}
          tone="ok"
          note={today.lateOnDuty ? `${today.lateOnDuty} came late` : 'All on time'}
          icon={<UserCheckIcon />}
        />
        <Stat
          label="No-shows"
          value={today.noShow}
          tone={today.noShow ? 'crit' : 'ok'}
          note={today.awaiting ? `${today.awaiting} starting now` : undefined}
          icon={<UserMinusIcon />}
        />
        <Stat
          label="Unfilled today"
          value={today.unfilled}
          tone={today.unfilled ? 'warn' : 'ok'}
          note={`${attention.unfilledNext7} in next 7 days`}
          icon={<WarningIcon />}
        />
        <Stat label="Later today" value={today.upcoming} icon={<ClockIcon />} />
        <Stat label="Finished" value={today.done} icon={<CheckCircleIcon />} />
      </Stats>

      <section className="ld-section" aria-labelledby="ld-people-now">
        <div className="ld-section-head">
          <h2 id="ld-people-now">People on duty</h2>
        </div>
        <div className="ld-cols">
          <Card
            title="No-shows right now"
            actions={<Chip tone={attention.noShows.length ? 'crit' : 'ok'}>{attention.noShows.length}</Chip>}
            flush
          >
            {attention.noShows.length === 0 ? (
              <Empty title="Everyone due on duty has clocked in." />
            ) : (
              <ul className="ld-rows">
                {attention.noShows.slice(0, 12).map((s) => (
                  <li key={s.id} className="ld-row" data-tone="crit">
                    {s.personName ? (
                      <Person name={s.personName} sub={`${s.siteName} · ${s.postName}`} size={32} />
                    ) : (
                      <span className="ld-row-main">
                        <span className="ld-row-meta">
                          {s.siteName} · {s.postName}
                        </span>
                      </span>
                    )}
                    <span className="ld-row-aside mono small">from {hhmm(s.start)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            title="Rostered but not allowed to work"
            actions={<Chip tone={attention.blockedRostered.length ? 'crit' : 'ok'}>{attention.blockedRostered.length}</Chip>}
            flush
          >
            {attention.blockedRostered.length === 0 ? (
              <Empty title="Every rostered guard has valid papers for the next 7 days." />
            ) : (
              <ul className="ld-rows ld-scroll">
                {attention.blockedRostered.map((b) => (
                  <li key={b.personId}>
                    <button type="button" className="ld-row" data-tone="crit" onClick={() => go({ view: 'people', personId: b.personId })}>
                      <span className="ld-row-main">
                        <span className="ld-row-title">
                          {b.name} <span className="mono muted small">{b.staffNo}</span>
                        </span>
                        <span className="ld-row-crit">{b.reasons.join(' ')}</span>
                        <span className="ld-row-meta">
                          Next: {b.siteName}, {dateLabel(b.shiftStart)} {hhmm(b.shiftStart)}
                        </span>
                      </span>
                      <ArrowRightIcon className="ld-row-go" size={14} aria-hidden="true" />
                    </button>
                    {b.shiftIds.length > 0 &&
                      (b.canReplace ? (
                        <ReplaceBlocked shiftIds={b.shiftIds} name={b.name} />
                      ) : (
                        <div className="small muted">The site officer or the Operations Manager puts a replacement in on Roster.</div>
                      ))}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </section>

      <section className="ld-section" aria-labelledby="ld-incidents">
        <div className="ld-section-head">
          <h2 id="ld-incidents">Incidents and papers</h2>
        </div>
        <div className="ld-cols">
          <Card
            title="Open cases"
            actions={
              <>
                <Chip tone={open.some((c) => c.severity === 'P1') ? 'crit' : open.length ? 'warn' : 'ok'}>{open.length}</Chip>
                <button className="btn btn-sm" onClick={() => go({ view: 'cases' })}>
                  All cases
                </button>
              </>
            }
            flush
          >
            {open.length === 0 ? (
              <Empty title="No open cases." />
            ) : (
              <ul className="ld-rows">
                {open.slice(0, 8).map((c) => (
                  <li key={c.id}>
                    <button type="button" className="ld-row ld-row-sev" onClick={() => go({ view: 'cases', caseId: c.id })}>
                      <Sev s={c.severity} />
                      <span className="ld-row-main">
                        <span className="ld-row-title">{c.title}</span>
                        <span className="ld-row-meta">{c.siteName}</span>
                      </span>
                      <span className="ld-row-aside">
                        {c.sla === 'breached' ? <Chip tone="crit">Response late</Chip> : <Chip tone="neutral">{c.status}</Chip>}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            title="Guard papers to fix"
            actions={<Chip tone={attention.credentialIssues.length ? 'warn' : 'ok'}>{attention.credentialIssues.length}</Chip>}
            flush
          >
            {attention.credentialIssues.length === 0 ? (
              <Empty title="No guard papers to fix." />
            ) : (
              <ul className="ld-rows">
                {attention.credentialIssues.slice(0, 10).map((c, i) => (
                  <li key={i}>
                    <button type="button" className="ld-row" onClick={() => go({ view: 'people', personId: c.personId })}>
                      <span className="ld-row-main">
                        <span className="ld-row-title">{c.name}</span>
                        <span className="ld-row-meta">{c.message}</span>
                      </span>
                      <span className="ld-row-aside">
                        <ExpiryChip status={c.status} daysLeft={c.daysLeft} text={c.chip} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </section>

      <Licences licences={row.licences} companyId={data.company.id} onAll={() => go({ view: 'compliance' })} />
      {headHr}
    </div>
  );
}

/**
 * P91: the company's licences are the records kept from this screen; Add and Import sit at the top for those who keep them.
 * P121: the Head of Company also drafts the company record here (Central Admin 5A part 3; before, only Group had the
 * button, which a Company Manager cannot open). The button shows only to those the server lets keep it.
 */
function LicenceAdd({ companyId }: { companyId: string }) {
  const kinds = useRecordKinds();
  return (
    <>
      <RecordButton kind="company" companyId={companyId} label="Company record" />
      {kinds.has('licence') && (
        <>
          <RecordButton kind="licence" companyId={companyId} label="Add licence" primary />
          <ImportButton kind="licence" companyId={companyId} />
        </>
      )}
    </>
  );
}

function Licences({
  licences,
  companyId,
  onAll,
}: {
  licences: {
    type: string;
    label: string;
    expiresOn: string | null;
    status: 'OK' | 'DUE' | 'OVERDUE' | 'UNKNOWN';
    daysLeft: number | null;
  }[];
  companyId: string;
  onAll: () => void;
}) {
  return (
    <Card
      title="Company licences"
      sub="Reminders start: KDN 120 days, MOF 90, insurance 90, SSM 60"
      flush
      actions={
        <>
          <RecordButton kind="licence" companyId={companyId} label="Add licence" />
          <ImportButton kind="licence" companyId={companyId} />
          <button className="btn btn-sm" onClick={onAll}>
            All licences
          </button>
        </>
      }
    >
      <ul className="ld-licences">
        {licences.map((l) => (
          <li key={l.type} className="ld-licence" data-status={l.status}>
            <span className="ld-licence-name">{l.label}</span>
            <span className="ld-licence-date">
              <span className="label">Expires</span>
              {l.expiresOn ? dateLabel(l.expiresOn) : 'No record'}
            </span>
            <ExpiryChip status={l.status} daysLeft={l.daysLeft} />
          </li>
        ))}
      </ul>
    </Card>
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
