import { Select } from '../SearchSelect';
import { useState } from 'react';
import { BuildingsIcon, SirenIcon, UserCheckIcon, WarningIcon } from '@phosphor-icons/react';
import { ShiftBrief } from './ShiftBrief';
import { siteHasCleaning, siteServicesLabel, type SiteService } from '@prima/core';
import { api } from '../api';
import { useApp } from '../App';
import { SopHelp } from '../sop/SopHelp';
import { Card, Empty, Facts, PageHead, Stat, Stats } from '../kit';
import { EmptyStart } from '../empty-start';
import { DataTable, useTableState, type DtColumn, type DtFilter } from '../DataTable';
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
import { RecordButton, RecordDrawer, useRecordKinds } from './RecordForm';
import { ImportButton } from './ImportDrawer';
import { SiteCheckpoints } from './SiteCheckpoints';
import { PatrolRouteSection } from './PatrolRoute';
import { Chip, Drawer, ErrorNotice, Loading, Sev, hhmm, useAction, useLoad, statusWord } from '../ui';
import { SHIFT_STATE } from './shared';
import '../styles/ops.css';

type SiteRow = Awaited<ReturnType<typeof api.sites>>[number];
const RISK: Record<string, string> = { high: 'High', medium: 'Medium', low: 'Low' };

/** P107: the site list's columns: the old row (name with risk and armed chips, code and address, branch, figures). */
const SITE_COLUMNS: DtColumn<SiteRow>[] = [
  {
    id: 'name',
    label: 'Site',
    value: (r) => r.site.name,
    phone: 'title',
    render: (r) => (
      <span className="st-main">
        <span className="st-name">
          {r.site.name}
          <Chip tone={r.site.risk === 'high' ? 'crit' : r.site.risk === 'medium' ? 'warn' : 'neutral'}>{r.site.risk}</Chip>
          {r.site.armed && <Chip tone="crit">Armed</Chip>}
          {siteHasCleaning(r.site) && <Chip tone="info">{siteServicesLabel(r.site)}</Chip>}
        </span>
      </span>
    ),
  },
  {
    id: 'code',
    label: 'Code and address',
    value: (r) => `${r.site.code} · ${r.site.address}`,
    phone: 'sub',
    hideBelow: 1100,
    render: (r) => (
      <span className="st-sub">
        <span className="mono">{r.site.code}</span> · {r.site.address}
      </span>
    ),
  },
  { id: 'branch', label: 'Branch', value: (r) => r.branchName, hideBelow: 900 },
  { id: 'posts', label: 'Posts', value: (r) => r.posts, sort: 'number' },
  { id: 'onDuty', label: 'On duty', value: (r) => r.onDuty, sort: 'number', render: (r) => `${r.onDuty} / ${r.shiftsToday}` },
  {
    id: 'problems',
    label: 'Problems',
    value: (r) => r.problems,
    sort: 'number',
    render: (r) => (
      <span className="op-num" data-tone={r.problems ? 'crit' : undefined}>
        {r.problems}
      </span>
    ),
  },
  { id: 'cases', label: 'Cases', value: (r) => r.openCases, sort: 'number' },
];
const SITE_FILTERS: DtFilter<SiteRow>[] = [
  {
    id: 'show',
    label: 'Show',
    value: (r) => [...(r.problems > 0 ? ['problems'] : []), ...(r.site.armed ? ['armed'] : [])],
    options: [
      { value: 'problems', label: 'Needs attention' },
      { value: 'armed', label: 'Armed' },
    ],
  },
  { id: 'risk', label: 'Risk', value: (r) => r.site.risk, optionLabel: (v) => RISK[v] ?? v },
  { id: 'branch', label: 'Branch', value: (r) => r.branchName },
];

export function Sites({ openSiteId }: { openSiteId?: string }) {
  const { companyId } = useApp();
  const table = useTableState('sites.list');
  const [open, setOpen] = useState<string | undefined>(openSiteId);
  // P107b: Add site and Edit site open the existing site form, for the people who keep site records (as before).
  const mayKeep = useRecordKinds().has('site');
  const [record, setRecord] = useState<{ id: string | null } | null>(null);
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
  const show = table.state.f.show ?? '';
  const setShow = (v: '' | 'problems') => table.set({ f: { show: v } });
  const sum = (k: 'posts' | 'onDuty' | 'shiftsToday' | 'problems' | 'openCases') => data.reduce((n, r) => n + r[k], 0);
  const problemSites = data.filter((r) => r.problems > 0).length;
  const armed = data.filter((r) => r.site.armed).length;

  return (
    <div className="page">
      <PageHead
        title="Sites"
        sub={`${data.length} sites. Problems counts no-shows, late guards and unfilled shifts today.`}
        actions={
          <>
            {/* Upstream (12 Dec 2026): saved list views keep the search and the table's filters. */}
            <SavedViews
              screen="sites"
              value={{ q: table.state.q, show: table.state.f.show ?? '', risk: table.state.f.risk ?? '', branch: table.state.f.branch ?? '' }}
              defaults={{ q: '', show: '', risk: '', branch: '' }}
              onApply={(v) => table.set({ q: v.q, f: { show: v.show, risk: v.risk, branch: v.branch } })}
            />
            <SopHelp id="ops" />
          </>
        }
      />
      <Stats>
        <Stat
          label="Sites"
          value={data.length}
          note={`${sum('posts')} posts${armed ? `, ${armed} armed sites` : ''}`}
          icon={<BuildingsIcon size={16} />}
          tone="info"
        />
        <Stat
          label="On duty now"
          value={`${sum('onDuty')} / ${sum('shiftsToday')}`}
          note="Guards on duty of shifts today"
          icon={<UserCheckIcon size={16} />}
        />
        <Stat
          label="Problems today"
          value={sum('problems')}
          note={
            problemSites
              ? `At ${problemSites} site${problemSites === 1 ? '' : 's'}${show === 'problems' ? ', showing only these' : ''}`
              : 'No-shows, late, unfilled'
          }
          tone={sum('problems') ? 'crit' : 'ok'}
          icon={<WarningIcon size={16} />}
          onClick={() => setShow(show === 'problems' ? '' : 'problems')}
        />
        <Stat
          label="Open cases"
          value={sum('openCases')}
          note="At these sites"
          tone={sum('openCases') ? 'warn' : undefined}
          icon={<SirenIcon size={16} />}
        />
      </Stats>

      {/* P107: the site list as a data table; the old search and All / Needs attention / Armed buttons are its search
          and Show filter (the Problems tile still picks Needs attention). P107b: View (the site drawer), Edit site, ticks
          and Export; Add site and Import from file moved from the page head into the table's toolbar. No Delete: Prima
          has no close or remove action for a site (sites are kept; the API has none). */}
      <Card title="Site list" sub={`${data.length} sites`} flush>
        <DataTable
          label="Site list"
          control={table}
          rows={data}
          rowKey={(r) => r.site.id}
          onView={(r) => setOpen(r.site.id)}
          onEdit={mayKeep ? (r) => setRecord({ id: r.site.id }) : undefined}
          editLabel="Edit site"
          onAdd={mayKeep ? () => setRecord({ id: null }) : undefined}
          addLabel="Add site"
          importKind="site"
          importCompanyId={companyId}
          selectable
          exportName="sites"
          rowTone={(r) => (r.problems > 0 ? 'crit' : undefined)}
          searchPlaceholder="Search name, code or town"
          columns={SITE_COLUMNS}
          filters={SITE_FILTERS}
          empty={
            <EmptyStart title="No sites yet.">Add the site, then its posts and patrol checkpoints. Its roster opens from here.</EmptyStart>
          }
        />
      </Card>
      {open && <SiteDrawer siteId={open} onClose={() => setOpen(undefined)} />}
      {record && <RecordDrawer kind="site" id={record.id} companyId={record.id ? null : companyId} onClose={() => setRecord(null)} />}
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
          <div className="st-actions">
            <button className="btn btn-primary" onClick={() => go({ view: 'roster', siteId })}>
              Open roster
            </button>
            <RecordButton kind="site" id={siteId} label="Edit site" />
          </div>
          <div className="op-facts">
            <Facts
              items={[
                ['Client', data.site.client],
                ['Branch', data.branch?.name ?? '-'],
                ['Clock-in allowed within', `${data.site.geofenceM} m`],
                ['Posts', data.posts.length],
                ['Shifts today', data.shifts.length],
                ['Open cases', data.cases.length],
              ]}
            />
          </div>
          <ShiftBrief siteId={siteId} />

          <SiteVisitsSection siteId={siteId} />

          {/* What the client needs and the tasks the OM sets from it (Fauzan, 6 Nov 2026). */}
          <details className="op-sec" open={setsTasks} data-site-tasks>
            <summary className="op-sec-head" style={{ cursor: 'pointer' }}>
              <h3>Site tasks for the site device, and client needs</h3>
            </summary>
            <SiteTasksView siteId={siteId} />
          </details>
          {/* What CMS does for each kind of alarm, approved by the company manager (Fauzan, 2 Dec 2026; rule CMS-RUNBOOK). */}
          <details className="op-sec" data-site-runbook-section data-anchor="cms-runbook">
            <summary className="op-sec-head" style={{ cursor: 'pointer' }}>
              <h3>CMS runbook: what CMS does for each alarm</h3>
            </summary>
            <SiteRunbookSection siteId={siteId} />
          </details>
          <PrimaHomeParts siteId={siteId} companyId={data.site.companyId} />
          {/* The site's shared phone and its one-time Prima device code (Fauzan, 30 Nov 2026; rule SITE-DEVICE-LINK). */}
          <details className="op-sec" data-site-phones>
            <summary className="op-sec-head" style={{ cursor: 'pointer' }}>
              <h3>Site phone: set up with a device code</h3>
            </summary>
            <SitePhonesSection siteId={siteId} />
          </details>

          {/* Post log and gate log from the site's shared device (Fauzan, 6 Nov 2026). */}
          <details className="op-sec">
            <summary className="op-sec-head" style={{ cursor: 'pointer' }}>
              <h3>Duty log: post log and gate</h3>
            </summary>
            <SiteDutyLogView siteId={siteId} layout="cards" />
          </details>

          <section className="op-sec">
            <div className="op-sec-head">
              <h3>On duty and today</h3>
            </div>
            <div className="op-box">
              {data.shifts.length === 0 && <Empty title="No shifts today." />}
              {data.shifts.map((s) => {
                const st = SHIFT_STATE[s.state];
                return (
                  <div key={s.id} className="op-item">
                    <div className="op-line">
                      <div className="op-main">
                        <span className="op-title">{s.personName ?? 'Nobody assigned'}</span>
                        <span className="op-meta">
                          {s.postName} · {hhmm(s.start)}–{hhmm(s.end)}
                          {s.attendance?.clockIn && ` · in ${hhmm(s.attendance.clockIn)}`}
                          {s.attendance?.flags.length ? ` · ${s.attendance.flags.join(', ').toLowerCase().replace(/_/g, ' ')}` : ''}
                        </span>
                      </div>
                      <Chip tone={st.tone}>{st.label}</Chip>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="op-sec">
            <div className="op-sec-head">
              <h3>Cases</h3>
            </div>
            <div className="op-box">
              {data.cases.length === 0 && <Empty title="No open cases at this site." />}
              {data.cases.map((c) => (
                <button key={c.id} className="op-item" onClick={() => go({ view: 'cases', caseId: c.id })}>
                  <div className="op-line">
                    <div className="op-chips">
                      <Sev s={c.severity} />
                      <span className="op-title">{c.title}</span>
                    </div>
                    <Chip tone="neutral">{statusWord(c.status)}</Chip>
                  </div>
                </button>
              ))}
            </div>
          </section>

          <section className="op-sec">
            <div className="op-sec-head">
              <h3>Posts</h3>
              <span className="row" style={{ gap: 6 }}>
                <ImportButton kind="post" companyId={data.site.companyId} />
                <RecordButton kind="post" companyId={data.site.companyId} label="Add post" />
              </span>
            </div>
            <div className="op-box">
              {data.posts.length === 0 && <Empty title="No posts yet." />}
              {data.posts.map((p) => (
                <div key={p.id} className="op-item">
                  <div className="op-line">
                    <div className="op-main">
                      <span className="op-title">{p.name}</span>
                      <span className="op-meta">
                        {p.shiftStructure === 'X'
                          ? `Own hours: ${(p.shiftsPerDay ?? 1) > 1 ? `${p.shiftsPerDay} x ` : ''}${p.shiftHours} h${p.restHours ? `, ${p.restHours} h rest` : ''}`
                          : `Pattern ${p.shiftStructure}`}{' '}
                        · {p.guardsPerShift} per shift
                      </span>
                    </div>
                    <RecordButton kind="post" id={p.id} />
                  </div>
                </div>
              ))}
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
          {/* P121: Site visits are shown once, near the top (they were drawn twice, so the visit form appeared twice). */}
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
    <section className="op-sec">
      <div className="op-sec-head">
        <h3>Patrol time</h3>
      </div>
      <div className="op-box">
        <div className="op-item">
          <div className="st-patrol">
            <div className="op-main">
              <span className="op-title">Patrol every {every(patrol.intervalMin)}</span>
              <span className="op-meta">{patrol.clientSet ? `Client request: ${patrol.note}` : 'Group default'}</span>
            </div>
            {patrol.canSet && !editing && (
              <button className="btn btn-sm" onClick={() => setEditing(true)}>
                Change
              </button>
            )}
          </div>
          {editing && (
            <div className="op-form">
              <ErrorNotice error={error} />
              <div className="field">
                <label htmlFor="pt-m">Patrol time</label>
                <Select id="pt-m" className="select" value={minutes} onChange={(e) => setMinutes(e.target.value)}>
                  <option value="default">Group default (every {every(patrol.defaultMin)})</option>
                  {PATROL_CHOICES.map((m) => (
                    <option key={m} value={m}>
                      Every {every(m)}
                    </option>
                  ))}
                </Select>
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
              <div className="op-form-actions">
                <button className="btn" onClick={() => setEditing(false)}>
                  Close
                </button>
                <button className="btn btn-primary" disabled={busy} onClick={save}>
                  Save
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * Upstream's Prima Home parts of a site (docs/prima-home/02-04, gate opening consent; Fauzan, 4-5 Dec 2026). P177u: the
 * office holds their modules back (primahome-link-v1, gate-home-v1, gate-open-consent-v1, pending the go-ahead), so each
 * part shows only once its module is installed; until then the site drawer stays as it was.
 */
function PrimaHomeParts({ siteId, companyId }: { siteId: string; companyId: string }) {
  const home = useLoad(() => api.primaHomeSite(siteId), [siteId]);
  const gate = useLoad(() => api.gateHomeBoard(siteId), [siteId]);
  const opening = useLoad(() => api.gateOpening(companyId), [companyId]);
  return (
    <>
      {home.data?.installed && (
        <details className="op-sec" data-primahome-section data-anchor="prima-home">
          <summary className="op-sec-head" style={{ cursor: 'pointer' }}>
            <h3>Prima Home: estate, device screens and link</h3>
          </summary>
          <PrimaHomeSiteSection siteId={siteId} />
        </details>
      )}
      {gate.data?.installed && (
        <>
          {/* Gate records: keep period, refused entries, still-inside checks (docs/prima-home/03, 5 Dec 2026). */}
          <details className="op-sec" data-gate-records-section data-anchor="gate-records">
            <summary className="op-sec-head" style={{ cursor: 'pointer' }}>
              <h3>Gate records: keep period, refused entries, still-inside checks</h3>
            </summary>
            <GateRecordsSection siteId={siteId} />
          </details>
          {/* Prima Home gate settings, daily gate check and weekly spot check (docs/prima-home/04, 5 Dec 2026). */}
          <details className="op-sec" data-gate-screens-section data-anchor="gate-screens">
            <summary className="op-sec-head" style={{ cursor: 'pointer' }}>
              <h3>Prima Home gate: settings, daily check, spot check</h3>
            </summary>
            <GateScreensSection siteId={siteId} />
          </details>
        </>
      )}
      {opening.data?.installed && (
        // Prima Home may open the gate only with the company's signed consent (Fauzan, 4 Dec 2026; rule GATE-OPEN-CONSENT).
        <details className="op-sec" data-gate-opening-section data-anchor="gate-opening">
          <summary className="op-sec-head" style={{ cursor: 'pointer' }}>
            <h3>Prima Home gate opening: company consent and log</h3>
          </summary>
          <GateOpeningSection companyId={companyId} siteId={siteId} />
        </details>
      )}
    </>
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
            <Select id="sv-c" className="select" value={choice} onChange={(e) => setChoice(e.target.value)}>
              {SERVICE_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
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
