import { useState } from 'react';
import { ShiftBrief } from './ShiftBrief';
import { siteHasCleaning, siteServicesLabel, type SiteService } from '@prima/core';
import { api } from '../api';
import { useApp } from '../App';
import { SavedViews } from '../SavedViews';
import { RecordNotes } from './RecordNotes';
import { SiteVisitsSection } from './Visits';
import { SiteDutyLogView } from './DutyDevice';
import { SiteTasksView } from './SiteTasks';
import { PrimaHomeSiteSection } from './PrimaHomeSite';
import { GateRecordsSection, GateScreensSection } from './GateRecords';
import { SitePhonesSection } from './SitePhones';
import { SiteRunbookSection } from './SiteRunbook';
import { GateOpeningSection } from './GateOpening';
import { RecordButton } from './RecordForm';
import { SiteCheckpoints } from './SiteCheckpoints';
import { PatrolRouteSection } from './PatrolRoute';
import { Chip, Drawer, ErrorNotice, Loading, Sev, hhmm, useAction, useLoad, statusWord } from '../ui';
import { SHIFT_STATE } from './shared';

export function Sites({ openSiteId }: { openSiteId?: string }) {
  const { companyId } = useApp();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | undefined>(openSiteId);
  const { data, error } = useLoad(() => api.sites(companyId), [companyId]);
  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="sites" />
      </div>
    );
  const ql = q.trim().toLowerCase();
  const rows = data.filter(
    (r) =>
      !ql || r.site.name.toLowerCase().includes(ql) || r.site.code.toLowerCase().includes(ql) || r.site.address.toLowerCase().includes(ql),
  );

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Sites</h1>
          <p>{data.length} sites. Problems counts no-shows, late guards and unfilled shifts today.</p>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <input
            id="site-search"
            className="input"
            placeholder="Search name, code or town"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <SavedViews screen="sites" value={{ q }} defaults={{ q: '' }} onApply={(v) => setQ(v.q)} />
          <RecordButton kind="site" companyId={companyId} label="Add site" primary />
        </div>
      </div>
      <section className="panel">
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Site</th>
                <th className="hide-sm">Branch</th>
                <th>Risk</th>
                <th className="num">Posts</th>
                <th className="num">On duty</th>
                <th className="num">Problems</th>
                <th className="num">Cases</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.site.id} className="clickable" onClick={() => setOpen(r.site.id)}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{r.site.name}</div>
                    <div className="muted small">
                      <span className="mono">{r.site.code}</span> · {r.site.address}
                    </div>
                  </td>
                  <td className="hide-sm">{r.branchName}</td>
                  <td>
                    <Chip tone={r.site.risk === 'high' ? 'crit' : r.site.risk === 'medium' ? 'warn' : 'neutral'}>{r.site.risk}</Chip>
                    {siteHasCleaning(r.site) && (
                      <div>
                        <Chip tone="info">{siteServicesLabel(r.site)}</Chip>
                      </div>
                    )}
                    {r.site.armed && (
                      <div>
                        <Chip tone="crit">Armed</Chip>
                      </div>
                    )}
                  </td>
                  <td className="num">{r.posts}</td>
                  <td className="num">
                    {r.onDuty} / {r.shiftsToday}
                  </td>
                  <td className="num">{r.problems ? <Chip tone="crit">{r.problems}</Chip> : '0'}</td>
                  <td className="num">{r.openCases}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <div className="empty">No site matches “{q}”.</div>}
        </div>
      </section>
      {open && <SiteDrawer siteId={open} onClose={() => setOpen(undefined)} />}
    </div>
  );
}

export function SiteDrawer({ siteId, onClose }: { siteId: string; onClose: () => void }) {
  const { go, me } = useApp();
  // OPS 5 (Shahirah's test, 30 Nov 2026): an OM could not find where to set site tasks. Operations managers, who set
  // them, get the section open; others keep it folded. The server still decides who may set a task.
  const setsTasks = ['om', 'regional', 'ogm', 'ops_director'].includes(me.user.opsTier ?? '');
  const { data, error } = useLoad(() => api.site(siteId), [siteId]);
  return (
    <Drawer title={data?.site.name ?? 'Site'} sub={data ? `${data.site.code} · ${data.site.client}` : undefined} onClose={onClose}>
      <ErrorNotice error={error} />
      {!data && !error && <Loading what="site" />}
      {data && (
        <>
          <div className="row">
            <button className="btn btn-primary" onClick={() => go({ view: 'roster', siteId })}>
              Open roster
            </button>
            <RecordButton kind="site" id={siteId} label="Edit site" />
            <span className="muted small">
              Clock-in allowed within {data.site.geofenceM} m · {data.branch?.name}
            </span>
          </div>
          <ShiftBrief siteId={siteId} />
          <section>
            <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
              <h3>Posts</h3>
              <RecordButton kind="post" companyId={data.site.companyId} label="Add post" />
            </div>
            <div className="list">
              {data.posts.length === 0 && <div className="empty">No posts yet.</div>}
              {data.posts.map((p) => (
                <div key={p.id} className="list-item">
                  <div>
                    <div>{p.name}</div>
                    <div className="muted small">
                      {p.shiftStructure === 'X'
                        ? `Own hours: ${(p.shiftsPerDay ?? 1) > 1 ? `${p.shiftsPerDay} x ` : ''}${p.shiftHours} h${p.restHours ? `, ${p.restHours} h rest` : ''}`
                        : `Pattern ${p.shiftStructure}`}{' '}
                      · {p.guardsPerShift} per shift
                    </div>
                  </div>
                  <RecordButton kind="post" id={p.id} />
                </div>
              ))}
            </div>
          </section>
          <SiteVisitsSection siteId={siteId} />
          {/* What the client needs and the tasks the OM sets from it (Fauzan, 6 Nov 2026). */}
          <details open={setsTasks} data-site-tasks>
            <summary className="label" style={{ cursor: 'pointer' }}>
              Site tasks for the site device, and client needs
            </summary>
            <SiteTasksView siteId={siteId} />
          </details>
          {/* What CMS does for each kind of alarm, approved by the company manager (Fauzan, 2 Dec 2026; rule CMS-RUNBOOK). */}
          <details data-site-runbook-section data-anchor="cms-runbook">
            <summary className="label" style={{ cursor: 'pointer' }}>
              CMS runbook: what CMS does for each alarm
            </summary>
            <SiteRunbookSection siteId={siteId} />
          </details>
          {/* Prima Home: tie the site to an estate, its device screens and the link (docs/prima-home/02, 5 Dec 2026). */}
          <details data-primahome-section data-anchor="prima-home">
            <summary className="label" style={{ cursor: 'pointer' }}>
              Prima Home: estate, device screens and link
            </summary>
            <PrimaHomeSiteSection siteId={siteId} />
          </details>
          {/* Gate records: keep period, refused entries, still-inside checks (docs/prima-home/03, 5 Dec 2026). */}
          <details data-gate-records-section data-anchor="gate-records">
            <summary className="label" style={{ cursor: 'pointer' }}>
              Gate records: keep period, refused entries, still-inside checks
            </summary>
            <GateRecordsSection siteId={siteId} />
          </details>
          {/* Prima Home gate settings, daily gate check and weekly spot check (docs/prima-home/04, 5 Dec 2026). */}
          <details data-gate-screens-section data-anchor="gate-screens">
            <summary className="label" style={{ cursor: 'pointer' }}>
              Prima Home gate: settings, daily check, spot check
            </summary>
            <GateScreensSection siteId={siteId} />
          </details>
          {/* Prima Home may open the gate only with the company's signed consent (Fauzan, 4 Dec 2026; rule GATE-OPEN-CONSENT). */}
          <details data-gate-opening-section data-anchor="gate-opening">
            <summary className="label" style={{ cursor: 'pointer' }}>
              Prima Home gate opening: company consent and log
            </summary>
            <GateOpeningSection companyId={data.site.companyId} siteId={siteId} />
          </details>
          {/* The site's shared phone and its one-time Prima device code (Fauzan, 30 Nov 2026; rule SITE-DEVICE-LINK). */}
          <details data-site-phones>
            <summary className="label" style={{ cursor: 'pointer' }}>
              Site phone: set up with a device code
            </summary>
            <SitePhonesSection siteId={siteId} />
          </details>
          {/* Post log and gate log from the site's shared device (Fauzan, 6 Nov 2026). */}
          <details>
            <summary className="label" style={{ cursor: 'pointer' }}>
              Duty log: post log and gate
            </summary>
            <SiteDutyLogView siteId={siteId} />
          </details>
          <section>
            <h3>On duty and today</h3>
            <div className="list">
              {data.shifts.length === 0 && <div className="empty">No shifts today.</div>}
              {data.shifts.map((s) => {
                const st = SHIFT_STATE[s.state];
                return (
                  <div key={s.id} className="list-item">
                    <div>
                      <div style={{ fontWeight: 600 }}>{s.personName ?? 'Nobody assigned'}</div>
                      <div className="muted small">
                        {s.postName} · {hhmm(s.start)}–{hhmm(s.end)}
                        {s.attendance?.clockIn && ` · in ${hhmm(s.attendance.clockIn)}`}
                        {s.attendance?.flags.length ? ` · ${s.attendance.flags.join(', ').toLowerCase().replace(/_/g, ' ')}` : ''}
                      </div>
                    </div>
                    <Chip tone={st.tone}>{st.label}</Chip>
                  </div>
                );
              })}
            </div>
          </section>
          <SiteServicesSection siteId={siteId} services={data.services} />
          <PatrolTime siteId={siteId} patrol={data.patrol} />
          {data.patrol.routeDate && <PatrolRouteSection siteId={siteId} today={data.patrol.routeDate} />}
          <SiteCheckpoints
            siteId={siteId}
            siteCode={data.site.code}
            site={data.site}
            companyId={data.site.companyId}
            rows={data.checkpoints}
            canSet={data.patrol.canSetCheckpoints}
          />
          <section>
            <h3>Cases</h3>
            <div className="list">
              {data.cases.length === 0 && <div className="empty">No open cases at this site.</div>}
              {data.cases.map((c) => (
                <button key={c.id} className="list-item" onClick={() => go({ view: 'cases', caseId: c.id })}>
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <Sev s={c.severity} />
                    <span>{c.title}</span>
                  </div>
                  <Chip tone="neutral">{statusWord(c.status)}</Chip>
                </button>
              ))}
            </div>
          </section>
          <RecordNotes kind="site" id={siteId} />
        </>
      )}
    </Drawer>
  );
}

const PATROL_CHOICES = [30, 60, 90, 120, 180, 240];

function every(m: number): string {
  return m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : m > 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} minutes`;
}

/** Patrol rounds follow the group default of 2 hours unless the client asked for another time (Fauzan, 25 Oct 2026). */
function PatrolTime({
  siteId,
  patrol,
}: {
  siteId: string;
  patrol: { intervalMin: number; clientSet: boolean; note: string | null; defaultMin: number; canSet: boolean };
}) {
  const [editing, setEditing] = useState(false);
  const [minutes, setMinutes] = useState<string>(patrol.clientSet ? String(patrol.intervalMin) : 'default');
  const [note, setNote] = useState(patrol.note ?? '');
  const { run, busy, error } = useAction();
  const save = async () => {
    const m = minutes === 'default' ? null : Number(minutes);
    const r = await run(
      () => api.setPatrolInterval(siteId, { minutes: m, note }),
      (x) => `Patrol every ${every(x.intervalMin)} saved`,
    );
    if (r) setEditing(false);
  };
  return (
    <section>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontWeight: 600 }}>Patrol every {every(patrol.intervalMin)}</div>
          <div className="muted small">{patrol.clientSet ? `Client request: ${patrol.note}` : 'Group default'}</div>
        </div>
        {patrol.canSet && !editing && (
          <button className="btn btn-sm" onClick={() => setEditing(true)}>
            Change
          </button>
        )}
      </div>
      {editing && (
        <div className="list" style={{ gap: 10, marginTop: 10 }}>
          <ErrorNotice error={error} />
          <div className="field">
            <label htmlFor="pt-m">Patrol time</label>
            <select id="pt-m" className="select" value={minutes} onChange={(e) => setMinutes(e.target.value)}>
              <option value="default">Group default (every {every(patrol.defaultMin)})</option>
              {PATROL_CHOICES.map((m) => (
                <option key={m} value={m}>
                  Every {every(m)}
                </option>
              ))}
            </select>
          </div>
          {minutes !== 'default' && (
            <div className="field">
              <label htmlFor="pt-n">Client request it follows</label>
              <input
                id="pt-n"
                className="input"
                placeholder="e.g. Client email 25 Oct: hourly rounds"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          )}
          <div className="row">
            <button className="btn btn-primary" disabled={busy} onClick={save}>
              Save
            </button>
            <button className="btn" onClick={() => setEditing(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

const SERVICE_CHOICES: { value: string; label: string; list: SiteService[] }[] = [
  { value: 'security', label: 'Security only', list: ['security'] },
  { value: 'cleaning', label: 'Cleaning only', list: ['cleaning'] },
  { value: 'both', label: 'Security and cleaning', list: ['security', 'cleaning'] },
];

/**
 * Security, cleaning or both (Fauzan, 12 Dec 2026: "Some is security sites, some is cleaner services sites"). Guard
 * screens list sites with security; Cleaning plans starts only on sites with cleaning.
 */
function SiteServicesSection({
  siteId,
  services,
}: {
  siteId: string;
  services: { list: SiteService[]; note: string | null; canSet: boolean };
}) {
  const [saved, setSaved] = useState<{ list: SiteService[]; note: string | null }>(services);
  const [editing, setEditing] = useState(false);
  const pick = (l: SiteService[]) => (l.length === 2 ? 'both' : l[0]);
  const [choice, setChoice] = useState(pick(saved.list));
  const [note, setNote] = useState('');
  const { run, busy, error } = useAction();
  const save = async () => {
    const list = SERVICE_CHOICES.find((c) => c.value === choice)?.list ?? ['security'];
    const r = await run(
      () => api.setSiteServices(siteId, { services: list, note }),
      (x) => `Saved: ${siteServicesLabel({ services: x.services })}`,
    );
    if (r) {
      setSaved({ list: r.services, note });
      setEditing(false);
    }
  };
  return (
    <section>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontWeight: 600 }}>Service: {siteServicesLabel({ services: saved.list })}</div>
          <div className="muted small">
            {saved.note ?? 'Not marked yet, so treated as security only.'} Guard screens list sites with security; Cleaning plans uses sites
            with cleaning.
          </div>
        </div>
        {services.canSet && !editing && (
          <button className="btn btn-sm" onClick={() => setEditing(true)}>
            Change
          </button>
        )}
      </div>
      {editing && (
        <div className="list" style={{ gap: 10, marginTop: 10 }}>
          <ErrorNotice error={error} />
          <div className="field">
            <label htmlFor="sv-c">What we provide here</label>
            <select id="sv-c" className="select" value={choice} onChange={(e) => setChoice(e.target.value)}>
              {SERVICE_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sv-n">Contract or client letter it follows</label>
            <input
              id="sv-n"
              className="input"
              placeholder="e.g. KPM cleaning contract 2026"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <div className="row">
            <button className="btn btn-primary" disabled={busy} onClick={save}>
              Save
            </button>
            <button className="btn" onClick={() => setEditing(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
