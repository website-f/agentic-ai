import { Select } from '../SearchSelect';
import {ItPurchaseDecision} from './ItPurchaseDecision';
import { ItSitePhonesPanel } from './SitePhones';
import { WarrantyClaimsSection } from './Warranty';
import { ProblemReportsSection } from './ReportProblem';
import {WebTicketReview,WebTicketHistory} from './WebTicketReview';
import{RentalCorrections}from'./RentalCorrections';
import { ItOnboardingStep } from './ItOnboardingStep';
import { useState } from 'react';
import { DataTable, useTableState, type DtColumn, type DtFilter } from '../DataTable';
import { BookOpenTextIcon, ClockCountdownIcon, DesktopIcon, LifebuoyIcon, PlusIcon, ShoppingCartIcon, StethoscopeIcon, UserSwitchIcon } from '@phosphor-icons/react';
import { arishaLeader } from '@prima/core';
import { api, type ItBoard } from '../api';
import { useApp, useRouteTab } from '../App';
import { SopHelp } from '../sop/SopHelp';
import { Card, Empty, Facts, PageHead, Search, Stat, Stats, Toolbar } from '../kit';
import { AssignPick, Jobs, MyWork, Systems, Team } from './ItWork';
import { AwayPanel, BuyFlow, ItAudit, ItTenders, LogTicket, RecordConfirm } from './ItPilot';
import { WebsitesView } from './Websites';
import { ItPlanView } from './ItPlan';
import { LoginHandoverPanel } from './LoginHandover';
import { ItImport } from './ItImport';
import { ItManualPanel, manualItVisible, type IntakePrefill } from './ItManual';
import { ImportButton } from './ImportDrawer';
import { ItOperations } from './ItOperations';
import { ItGuide } from './ItGuide';
import { SignedInComputers } from './SignedInComputers';
import { Chip, Drawer, ErrorNotice, Loading, dataNotice, dateLabel, dateTimeLabel, useAction, useLoad } from '../ui';
import '../styles/it.css';
import { IT_PRIORITY_HELP, IT_TICKET_PRIORITIES, type ProofInput } from '@prima/core';
import { ItPolicyPanel } from './ItPolicyPanel';
import { ProofPicker } from './Proof';
import { RecordPrimaConfirm, ServiceReport, TicketPolicyFacts, TicketPolicyTools } from './ItPolicies';
import { takeScreenTab } from '../screenTarget';

/**
 * IT (Fauzan, 27 Oct 2026). IT runs the full lifecycle of IT and electronic assets: request, purchase, receive and tag,
 * assign, maintain and repair, dispose. It also watches domains and websites, answers help requests, sets up joiners
 * and leavers, and fills the IT part of tenders. The COO monitors and approves purchases; the CEO oversees.
 * Everyone else uses this screen to ask IT for help.
 *
 * P75 layout (service-desk standard): one page head, the numbers that matter as tiles that open their tab, the sections
 * as tabs, help requests as a queue with priority, time limit and owner, assets as a register with status, purchases as
 * an approval inbox. Staff who only ask IT for help see their own form and requests, nothing else.
 */

type Tab = 'guide' | 'import' | 'audit' | 'work' | 'plan' | 'rental' | 'jobs' | 'team' | 'systems' | 'assets' | 'purchases' | 'maintenance' | 'websites' | 'tickets' | 'onboarding' | 'tenders' | 'mine' | 'policy' | 'signedin';
/** P121: every tab a link may ask for (#it/tickets); the screen still opens only a tab this person has (see `current`). 'start' = this person's first tab. */
const LINK_TABS: readonly (Tab | 'start')[] = ['start', 'guide', 'import', 'audit', 'work', 'plan', 'rental', 'jobs', 'team', 'systems', 'assets', 'purchases', 'maintenance', 'websites', 'tickets', 'onboarding', 'tenders', 'mine', 'policy', 'signedin'];
type AssetRow = NonNullable<ItBoard['assets']>[number];
type Asset = AssetRow['asset'];
const manualRecord=(row:unknown)=>(row as {manual?:{kind?:string;unitLabel?:string;companyId?:string|null;purchaseDateUnknown?:boolean;personUserId?:string|null}}).manual;
const assetProvenance=(row:AssetRow)=>manualRecord(row.asset)?.kind==='asset'?`Existing-stock record · ${manualRecord(row.asset)?.companyId?row.ownerName:(manualRecord(row.asset)?.unitLabel||'Unlinked organization')} (registration alone does not establish rental charges)`:`Rented to ${row.ownerName}`;

const rm = (n: number) => `RM${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const KIND: Record<Asset['kind'], string> = {
  LAPTOP: 'Laptops',
  DESKTOP: 'Desktops',
  PHONE: 'Phones',
  TABLET: 'Tablets',
  PRINTER: 'Printers',
  NETWORK: 'Network',
  CCTV: 'CCTV',
  OTHER: 'Other',
};
const STATUS: Record<Asset['status'], [Parameters<typeof Chip>[0]['tone'], string]> = {
  in_use: ['ok', 'In use'],
  spare: ['info', 'Spare'],
  repair: ['warn', 'In repair'],
  disposal_pending: ['warn', 'Disposal asked'],
  disposed: ['unknown', 'Disposed'],
  lost: ['crit', 'Hilang'],
  stolen: ['crit', 'Dicuri'],
};
const CATEGORY = {
  ACCOUNT: 'Account or password',
  DEVICE: 'Device',
  M365: 'Microsoft 365',
  NETWORK: 'Internet or network',
  PRIMA: 'Prima',
  WEBSITE: 'Website',
  SOCIAL: 'Social media',
  EMAIL: 'Company email',
  SOFTWARE: 'Software (Perisian)',
  SECURITY: 'Security (Keselamatan)',
  PROCUREMENT: 'Buy IT equipment (Perolehan)',
  OTHER: 'Other',
} as const;

export function ItView() {
  const { me } = useApp();
  const { data, error } = useLoad(() => api.itBoard(), []);
  // P121: the tab can come from a link (#it/mine). A tab this person does not have opens their first tab instead.
  // Upstream (#243): a Home to-do line may also name the tab to open on (takeScreenTab, read once); a #it/<tab> link still wins.
  const [asked] = useState(() => takeScreenTab<Tab>('it'));
  const [tab, setTab] = useRouteTab<Tab | 'start'>(asked ?? 'start', LINK_TABS);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="IT" />;
  const k = data.kpis;
  const staff = data.role === 'manager' || data.role === 'team';
  const watcher = data.role === 'coo' || data.role === 'view';
  const tabs: [Tab, string][] = !k
    ? [['mine', 'My requests'], ['signedin', 'Signed-in computers'], ['policy', 'IT policies']]
    : data.role === 'hr'
      ? [
          ['team', 'Team'],
          ['jobs', 'Jobs'],
          ['signedin', 'Signed-in computers'],
        ]
      : data.role === 'finance'
        ? [
            ['purchases', 'Purchases'],
            ['rental', 'Device rental'],
            ['assets', 'Assets'],
            ['signedin', 'Signed-in computers'],
            ['policy', 'IT policies'],
          ]
      : data.role === 'audit'
        ? [
            ['audit', 'Audit'],
            ['policy', 'IT policies'],
            ['plan', 'Plan'],
            ['team', 'Team'],
            ['jobs', 'Jobs'],
            ['tickets', 'Help requests'],
            ['purchases', 'Purchases'],
            ['tenders', 'Tenders (eP)'],
            ['systems', 'Systems and access'],
            ['assets', 'Assets'],
            ['rental', 'Device rental'],
            ['onboarding', 'Joining and leaving'],
            ['signedin', 'Signed-in computers'],
          ]
        : [
        ...(staff ? ([['work', 'My work']] as [Tab, string][]) : []),
        // The week, month and year plan: the IT Manager plans, everyone else looks (Fauzan, 28 Oct 2026).
        ...(data.assigner && !watcher ? ([['plan', 'Plan']] as [Tab, string][]) : []),
        ...(watcher ? ([['team', 'Team'], ['plan', 'Plan']] as [Tab, string][]) : []),
        ['jobs', 'Jobs'],
        ['tickets', 'Help requests'],
        ...(staff && !watcher && data.assigner ? ([['team', 'Team']] as [Tab, string][]) : []),
        ['systems', 'Systems and access'],
        ['assets', 'Assets'],
        ...(staff || watcher ? ([['rental', 'Device rental']] as [Tab, string][]) : []),
        ['purchases', 'Purchases'],
        ['maintenance', 'Maintenance'],
        ['websites', 'Websites and domains'],
        ['tenders', 'Tenders (eP)'],
        ['onboarding', 'Joining and leaving'],
        ['mine', 'My requests'],
        ['signedin', 'Signed-in computers'],
        ['policy', 'IT policies'],
        // The CEO's batch import of open IT work (task T9).
        ...(arishaLeader(me.user) === 'ceo' ? ([['import', 'Import']] as [Tab, string][]) : []),
      ];
  const has = (t: Tab | 'start') => tabs.some(([x]) => x === t);
  const current: Tab = tab === 'guide' && k ? 'guide' : tab !== 'start' && has(tab) ? tab : tabs[0][0];
  /** A tile opens its tab when this person has that tab. */
  const opens = (t: Tab) => (has(t) ? () => setTab(t) : undefined);
  const selfService = tabs.length === 1;
  return (
    <div className="page it-page">
      <PageHead
        title="IT"
        sub={
          k
            ? 'Jobs given with a due date and done with proof, help requests, IT and electronic assets from purchase to disposal, joining and leaving, and the IT part of tenders. The IT Manager supervises, the IT Lead is technical, the COO monitors and the CEO owns every system.'
            : 'Ask IT for help with your account, device, Microsoft 365, the network or Prima, and follow your requests here.'
        }
        actions={
          <>
            {/* P121: the SOP and workflow guide for IT (every IT flow, step by step, with its links). */}
            <SopHelp id="it" />
            {/* The step-by-step guide to every IT workflow, for this person's own screens (P78). */}
            {k && current !== 'guide' && (
              <button className="btn" onClick={() => setTab('guide')}>
                <BookOpenTextIcon size={16} aria-hidden="true" />
                Workflow guide
              </button>
            )}
            {has('mine') && current !== 'mine' && (
              <button className="btn btn-primary" onClick={() => setTab('mine')}>
                <PlusIcon size={16} weight="bold" aria-hidden="true" />
                Ask IT for help
              </button>
            )}
          </>
        }
      />
      <p className="notice it-notice" data-tone="info">
        <span>{dataNotice(me.dataMode)}</span>
        {data.pilot?.on && (
          <span>{` Pilot: only IT, the COO, the CEO, the ACT head, the HR administrator and the Finance Director sign in. Others reach IT on Teams, email or phone and IT logs it for them; approvals given in Teams Approvals are recorded here with a screenshot (${data.pilot.stack}).`}</span>
        )}
      </p>
      {k && (
        <Stats>
          <Stat
            label="Jobs late"
            value={k.jobsLate}
            tone={k.jobsLate ? 'crit' : 'ok'}
            note={`${k.jobsOpen} open · ${k.jobsWaitingCheck} to check`}
            icon={<ClockCountdownIcon size={16} />}
            onClick={opens('jobs')}
          />
          <Stat
            label="Help requests open"
            value={k.ticketsOpen}
            tone={k.ticketsLate ? 'crit' : 'ok'}
            note={`${k.ticketsLate} first response late`}
            icon={<LifebuoyIcon size={16} />}
            onClick={opens('tickets')}
          />
          <Stat
            label="Purchases waiting"
            value={k.purchasesWaiting}
            tone={k.purchasesWaiting ? 'warn' : 'ok'}
            icon={<ShoppingCartIcon size={16} />}
            onClick={opens('purchases')}
          />
          <Stat
            label="Assets"
            value={k.assets}
            note={`${k.inRepair} in repair · ${k.serviceDue} service due`}
            icon={<DesktopIcon size={16} />}
            onClick={opens('assets')}
          />
          <Stat
            label="Health inspection due / initial check"
            value={k.checkLate}
            tone={k.checkLate ? 'warn' : 'ok'}
            icon={<StethoscopeIcon size={16} />}
            onClick={opens('maintenance')}
          />
          <Stat
            label="Joiners or leavers late"
            value={k.onboardingLate}
            tone={k.onboardingLate ? 'crit' : 'ok'}
            icon={<UserSwitchIcon size={16} />}
            onClick={opens('onboarding')}
          />
        </Stats>
      )}
      {(staff || me.user.opsTier === 'ceo') && <LoginHandoverPanel />}
      {!selfService && (
        <div className="tabbar it-tabs" role="tablist" aria-label="IT sections">
          {tabs.map(([t, l]) => (
            <button key={t} role="tab" aria-selected={current === t} onClick={() => setTab(t)}>
              {l}
            </button>
          ))}
        </div>
      )}
      <div className="it-panel" role={selfService ? undefined : 'tabpanel'} aria-label={selfService ? undefined : (tabs.find(([t]) => t === current)?.[1] ?? 'Workflow guide')}>
        {current === 'guide' && (
          <>
            <div className="it-actions">
              <button className="btn btn-sm" onClick={() => setTab('start')}>
                Back to IT
              </button>
            </div>
            <ItGuide allowedTabs={tabs.map(([t]) => t)} onOpen={(t) => setTab(t)} />
          </>
        )}
        {current === 'audit' && <ItAudit data={data} />}
        {current === 'signedin' && <SignedInComputers />}
        {current === 'work' && <MyWork data={data} openTab={setTab} />}
        {current === 'plan' && <ItPlanView board={data} />}
        {current === 'rental' && <><ItOperations mode="billing" /><RentalCorrections/></>}
        {current === 'jobs' && <><Jobs data={data} /><ProblemReportsSection /></>}
        {current === 'team' && (
          <>
            <AwayPanel data={data} />
            <Team data={data} />
          </>
        )}
        {current === 'systems' && <>{manualItVisible(me.user)&&<ItManualPanel mode="systems"/>}<Systems data={data} />{((me.user.department === 'it' && ['manager', 'lead'].includes(me.user.itRole ?? '')) || me.user.opsTier === 'ceo') && <ItSitePhonesPanel />}</>}
        {current === 'assets' && <>{manualItVisible(me.user)&&<ItManualPanel mode="assets" extra={<ImportButton kind="itAsset" label="Import IT equipment from file" />}/>}<Assets data={data} staff={staff} /><WarrantyClaimsSection source="it_asset" /></>}
        {current === 'purchases' && <Purchases data={data} staff={staff} />}
        {current === 'maintenance' && <><Maintenance data={data} staff={staff} /><ItOperations mode="inspection"/></>}
        {current === 'websites' && <WebsitesView />}
        {current === 'tickets' && <Tickets data={data} staff={staff} />}
        {current === 'onboarding' && <><FromHr data={data} staff={staff} />{manualItVisible(me.user)&&<ItManualPanel mode="intake"/>}<Onboarding data={data} staff={staff} /></>}
        {current === 'tenders' && <ItTenders data={data} />}
        {current === 'mine' && <><CompanyRentals data={data} /><Mine data={data} onForms={has('policy') ? () => setTab('policy') : undefined} /></>}
        {current === 'policy' && <ItPolicyPanel assets={(data.assets ?? []).map((r) => ({ id: r.asset.id, label: `${r.asset.tag} · ${r.asset.model}` }))} companyNames={Object.fromEntries((data.assets ?? []).map((r) => [r.asset.ownerId, r.ownerName]))} />}
        {current === 'import' && arishaLeader(me.user) === 'ceo' && <ItImport />}
      </div>
    </div>
  );
}

/** The flags on one asset that need attention, as short words for a row. */
function assetFlags(r: AssetRow) {
  return [r.checkLate ? 'health inspection due or initial check needed' : '', r.serviceDue ? 'service due' : '', r.warrantySoon ? 'warranty ending' : ''].filter(Boolean);
}

/** P107: the asset register's columns and filters (DataTable). */
const ASSET_COLUMNS: DtColumn<AssetRow>[] = [
  {
    id: 'asset',
    label: 'Asset',
    value: (r) => `${r.asset.tag} ${r.asset.model}`,
    render: (r) => (
      <span className="it-asset-main">
        <span className="it-row-title">
          <span className="it-ref">{r.asset.tag}</span> {r.asset.model}
        </span>
      </span>
    ),
    phone: 'title',
  },
  { id: 'kind', label: 'Kind', value: (r) => KIND[r.asset.kind], translate: true, phone: 'sub' },
  { id: 'with', label: 'With', value: (r) => r.asset.assignedTo ?? r.asset.location },
  { id: 'owner', label: 'Owner and record', value: (r) => assetProvenance(r), translate: true, hideBelow: 1100 },
  {
    id: 'status',
    label: 'Status',
    value: (r) => STATUS[r.asset.status][1],
    translate: true,
    render: (r) => (
      <span className="it-asset-state">
        <Chip tone={STATUS[r.asset.status][0]}>{STATUS[r.asset.status][1]}</Chip>
        {assetFlags(r).map((f) => (
          <span key={f} className="it-flag">
            {f}
          </span>
        ))}
      </span>
    ),
  },
];
const ASSET_FLAGS = [
  { value: 'check', label: 'Health inspection due or initial check needed' },
  { value: 'service', label: 'Service due' },
  { value: 'warranty', label: 'Warranty ending' },
];
const ASSET_FILTERS: DtFilter<AssetRow>[] = [
  { id: 'kind', label: 'Kind', value: (r) => r.asset.kind, options: (Object.keys(KIND) as Asset['kind'][]).map((x) => ({ value: x, label: KIND[x] })) },
  { id: 'status', label: 'Status', value: (r) => r.asset.status, options: (Object.keys(STATUS) as Asset['status'][]).map((s) => ({ value: s, label: STATUS[s][1] })) },
  { id: 'company', label: 'Company', value: (r) => r.ownerName },
  { id: 'flag', label: 'Needs attention', value: (r) => [r.checkLate ? 'check' : '', r.serviceDue ? 'service' : '', r.warrantySoon ? 'warranty' : ''], options: ASSET_FLAGS },
];

function Assets({ data, staff }: { data: ItBoard; staff: boolean }) {
  // P107: the register is a data table; the kind tiles pick its Kind filter.
  const table = useTableState('it.assets');
  const kind = table.state.f.kind ?? '';
  const [open, setOpen] = useState<string | null>(null);
  const row = (data.assets ?? []).find((r) => r.asset.id === open) ?? null;
  return (
    <>
      <Card title="By kind" sub="Choose a kind to show only those in the register.">
        <div className="it-kinds">
          {(data.byKind ?? []).map((b) => (
            <button
              key={b.kind}
              type="button"
              className="it-kind"
              aria-pressed={kind === b.kind}
              onClick={() => table.set({ f: { kind: kind === b.kind ? '' : b.kind } })}
            >
              <span className="it-kind-name">{KIND[b.kind]}</span>
              <span className="it-kind-total">{b.total}</span>
              <span className="it-kind-note">
                {b.inUse} in use{b.repair ? ` · ${b.repair} in repair` : ''}
              </span>
            </button>
          ))}
        </div>
      </Card>
      <Card title="Register">
        <DataTable
          label="Asset register"
          control={table}
          rows={data.assets ?? []}
          rowKey={(r) => r.asset.id}
          columns={ASSET_COLUMNS}
          filters={ASSET_FILTERS}
          searchPlaceholder="Tag, model, holder or company"
          searchText={(r) => `${r.asset.assignedTo ?? ''} ${r.ownerName}`}
          onView={(r) => setOpen(r.asset.id)}
          rowTone={(r) => (assetFlags(r).length ? 'warn' : undefined)}
          empty={<Empty title="Nothing matches.">Change the search or the filters.</Empty>}
        />
      </Card>
      {row && <AssetDrawer row={row} staff={staff} manager={data.role === 'manager'} onClose={() => setOpen(null)} />}
    </>
  );
}

function AssetDrawer({ row: r, staff, manager, onClose }: { row: AssetRow; staff: boolean; manager: boolean; onClose: () => void }) {
  const act = useAction();
  const a = r.asset;
  const [who, setWho] = useState(a.assignedTo ?? '');
  const [note, setNote] = useState('');
  const [cost, setCost] = useState('');
  // RBA C2 (8 Nov 2026): a disposal names the licensed e-waste contractor and its consignment note or certificate.
  const [contractor, setContractor] = useState('');
  const [noteRef, setNoteRef] = useState('');
  const move = (status: Exclude<Asset['status'], 'lost' | 'stolen'>, ok: string) =>
    act.run(() => api.setItAsset(a.id, status, status === 'in_use' ? who : null, note, status === 'disposed' ? { contractor: contractor.trim(), noteRef: noteRef.trim() } : null), ok);
  return (
    <Drawer title={`${a.tag} · ${a.model}`} sub={`${KIND[a.kind]} · ${manualRecord(a)?.kind==='asset'?assetProvenance(r):`owned by Merdeka Network, rented to ${r.ownerName}`}`} onClose={onClose}>
      <ErrorNotice error={act.error} />
      <div className="it-drawer">
        <div className="it-facts">
          <Facts
            items={[
              ['Status', <Chip key="s" tone={STATUS[a.status][0]}>{STATUS[a.status][1]}</Chip>],
              ['With', a.assignedTo ?? a.location],
              ['Bought', a.boughtOn ? dateLabel(a.boughtOn) : 'Unknown, no purchase date recorded'],
              ['Warranty to', a.warrantyTo ? dateLabel(a.warrantyTo) : 'Not recorded'],
              ['Legacy/general check (not health inspection)', a.lastCheckedOn ? dateLabel(a.lastCheckedOn) : 'Not recorded'],
              ...(a.nextServiceOn ? ([['Next service', dateLabel(a.nextServiceOn)]] as [string, string][]) : []),
              ['Serial', a.serial || 'Not recorded'],
            ]}
          />
        </div>
        {a.disposal && (
          <div className="notice" data-tone="warn">
            Disposal asked by {a.disposal.askedBy} on {dateTimeLabel(a.disposal.askedAt)}: {a.disposal.reason}
            {a.disposal.doneBy ? `. Disposed by ${a.disposal.doneBy}.` : '. Waiting for the IT Manager.'}
            {a.disposal.ewaste ? ` E-waste: ${a.disposal.ewaste.contractor}, note ${a.disposal.ewaste.noteRef}.` : ''}
          </div>
        )}
        {staff && a.status !== 'disposed' && (
          <section className="it-sec">
            <h3>Move</h3>
            <div className="it-form">
              <label className="field">
                <span className="label">Holder</span>
                <input className="input" aria-label="Holder" placeholder="Who has it (to assign)" value={who} onChange={(e) => setWho(e.target.value)} />
              </label>
              <label className="field">
                <span className="label">Note</span>
                <input className="input" aria-label="Note" placeholder="Note (needed to ask for disposal)" value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              {a.status === 'disposal_pending' && manager && (
                <>
                  <label className="field">
                    <span className="label">E-waste contractor</span>
                    <input className="input" aria-label="E-waste contractor" placeholder="Licensed e-waste contractor (DOE scheduled waste)" value={contractor} onChange={(e) => setContractor(e.target.value)} />
                  </label>
                  <label className="field">
                    <span className="label">Consignment note or certificate</span>
                    <input className="input" aria-label="Consignment note or certificate" placeholder="Consignment note or disposal certificate number" value={noteRef} onChange={(e) => setNoteRef(e.target.value)} />
                  </label>
                  <span className="muted small">Both are needed to dispose. Wipe the data first.</span>
                </>
              )}
            </div>
            <div className="it-actions">
              <button className="btn btn-sm" disabled={act.busy || !who.trim()} onClick={() => move('in_use', 'Assigned.')}>
                Assign
              </button>
              <button className="btn btn-sm" disabled={act.busy} onClick={() => move('spare', 'Back in the store.')}>
                Return to store
              </button>
              <button className="btn btn-sm" disabled={act.busy} onClick={() => move('repair', 'Sent for repair.')}>
                Send for repair
              </button>
              {a.status !== 'disposal_pending' && (
                <button className="btn btn-sm" disabled={act.busy || !note.trim()} onClick={() => move('disposal_pending', 'Disposal asked.')}>
                  Ask to dispose
                </button>
              )}
              {a.status === 'disposal_pending' && manager && (
                <button className="btn btn-sm btn-danger" disabled={act.busy || contractor.trim().length < 3 || noteRef.trim().length < 3} onClick={() => move('disposed', 'Disposed. The record is kept.')}>
                  Dispose
                </button>
              )}
            </div>
          </section>
        )}
        <ItOperations mode="inspection" assetId={a.id}/>
        <section className="it-sec">
          <h3>Service and repair history (separate from health inspections)</h3>
          {!(a.maintenance ?? []).length && <p className="it-none">None recorded.</p>}
          {!!(a.maintenance ?? []).length && (
            <ul className="it-history">
              {[...(a.maintenance ?? [])].reverse().map((m) => (
                <li key={m.at}>
                  <span className="it-row-title">
                    {m.kind === 'service' ? 'Service' : 'Repair'}: {m.note}
                  </span>
                  <span className="it-row-meta">
                    {dateTimeLabel(m.at)} · {m.by} · {rm(m.cost)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {staff && a.status !== 'disposed' && (
            <div className="it-box">
              <label className="field">
                <span className="label">Cost, RM</span>
                <input className="input" inputMode="decimal" aria-label="Cost" placeholder="Cost, RM" value={cost} onChange={(e) => setCost(e.target.value)} />
              </label>
              <p className="it-hint">Write what was done in the note above.</p>
              <div className="it-actions">
                <button
                  className="btn btn-sm"
                  disabled={act.busy || !note.trim()}
                  onClick={() => act.run(() => api.itMaintenance(a.id, 'service', note, Number(cost)), 'Service recorded.')}
                >
                  Record service
                </button>
                <button
                  className="btn btn-sm"
                  disabled={act.busy || !note.trim()}
                  onClick={() => act.run(() => api.itMaintenance(a.id, 'repair', note, Number(cost)), 'Repair recorded.')}
                >
                  Record repair
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </Drawer>
  );
}

type PurchaseRow = NonNullable<ItBoard['purchases']>[number];
const purchaseWaits = (r: PurchaseRow) => !!(r.canApprove || r.canDecide);
/** A purchase's state chip: its tone and words (the list and the purchase drawer). */
function purchaseState(row: PurchaseRow): [Parameters<typeof Chip>[0]['tone'], string] {
  const p = row.purchase;
  const tone = p.status === 'rejected' ? 'crit' : p.status === 'received' ? 'ok' : purchaseWaits(row) ? 'warn' : 'info';
  return [tone, p.status === 'rejected' ? 'Rejected' : p.status === 'received' ? 'Received' : `With ${row.waitingOn}`];
}
/** P107: the purchases list's columns and filters (DataTable). */
const PURCHASE_COLUMNS: DtColumn<PurchaseRow>[] = [
  { id: 'ref', label: 'Reference', value: (r) => r.purchase.ref, render: (r) => <span className="it-ref">{r.purchase.ref}</span>, phone: 'title' },
  { id: 'items', label: 'Items', value: (r) => r.purchase.items.map((i) => `${i.qty} × ${i.description}`).join(', '), phone: 'sub' },
  { id: 'total', label: 'Total', value: (r) => r.purchase.total, sort: 'money' },
  { id: 'company', label: 'For', value: (r) => r.ownerName },
  { id: 'reason', label: 'Reason', value: (r) => r.purchase.reason, hideBelow: 1300, phone: 'hidden' },
  { id: 'by', label: 'Asked by', value: (r) => r.purchase.requestedBy, hideBelow: 1100 },
  { id: 'at', label: 'Asked on', value: (r) => r.purchase.at, sort: 'date', hideBelow: 1200 },
  { id: 'status', label: 'Status', value: (r) => purchaseState(r)[1], translate: true, render: (r) => <Chip tone={purchaseState(r)[0]}>{purchaseState(r)[1]}</Chip> },
];
const PURCHASE_FILTERS: DtFilter<PurchaseRow>[] = [
  {
    id: 'mine',
    label: 'Your decision',
    value: (r) => (purchaseWaits(r) ? 'yes' : 'no'),
    options: [
      { value: 'yes', label: 'Waiting for your decision' },
      { value: 'no', label: 'Other purchases' },
    ],
  },
  { id: 'status', label: 'Status', value: (r) => purchaseState(r)[1] },
  { id: 'company', label: 'For', value: (r) => r.ownerName },
];

function Purchases({ data, staff }: { data: ItBoard; staff: boolean }) {
  const [form, setForm] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // IT asks to buy; so may the owner (P78). The IT Manager still agrees the need.
  const canAsk = staff || !!data.canRaisePurchase;
  const all = data.purchases ?? [];
  // The approval inbox: what waits for this person's decision comes first, then everything else in the same order.
  const mine = all.filter((p) => purchaseWaits(p));
  const rest = all.filter((p) => !purchaseWaits(p));
  const chosen = all.find((p) => p.purchase.id === openId) ?? null;
  return (
    <Card
      title="Purchases"
      sub={mine.length ? `${mine.length} waiting for your decision · ${all.length} in all` : `${all.length} in all`}
      actions={
        canAsk && (
          <button className={form ? 'btn btn-sm' : 'btn btn-sm btn-primary'} aria-expanded={form} onClick={() => setForm(!form)}>
            {!form && <PlusIcon size={14} weight="bold" aria-hidden="true" />}
            {form ? 'Close' : 'Ask to buy'}
          </button>
        )
      }
    >
      <p className="it-rule">
        {data.pilot?.on
          ? `An IT Executive asks and the IT Manager agrees the need. IT then gets ${data.buyRule.quotesNeeded} quotes from different suppliers and records one evidenced online comparison, each with its listing link and separate evidence. The COO approves, then the CEO in Prima; trusted Teams approval integration remains pending. Nothing is bought before both. The configured Finance team records the PO; IT records actual goods receipts; Finance matches the invoice before recording payment. A separate advance exception needs current COO then CEO approval. Use IT purchase fulfilment; no bank action is executed.`
          : 'An IT Executive asks and the IT Manager agrees the need (the COO when the IT Manager asks). Procurement then buys it: three quotes, an approved supplier, COO and CEO approval, and the goods received note. IT tags only what was received.'}
      </p>
      {form && (
        <div className="it-inset">
          <PurchaseForm onDone={() => setForm(false)} />
        </div>
      )}
      <DataTable
        label="Purchases"
        stateKey="it.purchases"
        rows={[...mine, ...rest]}
        rowKey={(r) => r.purchase.id}
        columns={PURCHASE_COLUMNS}
        filters={PURCHASE_FILTERS}
        searchPlaceholder="Reference, item, company or person"
        onView={(r) => setOpenId(r.purchase.id)}
        rowTone={(r) => (purchaseWaits(r) ? 'warn' : r.purchase.status === 'rejected' ? 'crit' : undefined)}
        empty={<Empty title="No purchases yet.">{canAsk ? 'Use Ask to buy to start one.' : 'Purchases IT asks for appear here.'}</Empty>}
      />
      {chosen && (
        <Drawer title={`${chosen.purchase.ref} ${rm(chosen.purchase.total)}`} sub={chosen.ownerName} onClose={() => setOpenId(null)}>
          <ul className="it-rows">
            <PurchaseLine key={chosen.purchase.id} p={chosen} staff={staff} data={data} />
          </ul>
        </Drawer>
      )}
    </Card>
  );
}

function PurchaseLine({ p: row, staff, data }: { p: NonNullable<ItBoard['purchases']>[number]; staff: boolean; data: ItBoard }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const { go, canOpen } = useApp();
  const p = row.purchase;
  const tone = p.status === 'rejected' ? 'crit' : p.status === 'received' ? 'ok' : row.canApprove || row.canDecide ? 'warn' : 'info';
  return (
    <li className="it-item" data-wait={row.canApprove || row.canDecide ? 'yes' : undefined}>
      <div className="it-item-head">
        <div className="it-item-main">
          <span className="it-row-title">
            <span className="it-ref">{p.ref}</span> {rm(p.total)}
          </span>
          <span className="it-item-what">{p.items.map((i) => `${i.qty} × ${i.description}`).join(', ')} · {row.ownerName} · {p.reason}</span>
          <span className="it-row-meta">
            Asked by {p.requestedBy} {dateTimeLabel(p.at)}
            {p.managerStep ? ` · IT Manager: ${p.managerStep.by}` : ''}
            {p.cooStep && !p.quotes ? ` · COO: ${p.cooStep.by}` : ''}
            {row.purRequest ? ` · Procurement ${row.purRequest.ref}` : ''}
            {p.received ? ` · ${p.received.assetIds.length} tagged` : ''}
            {(p.cooStep?.note || p.managerStep?.note) && p.status === 'rejected' ? ` · ${p.cooStep?.note || p.managerStep?.note}` : ''}
          </span>
        </div>
        <Chip tone={tone}>{p.status === 'rejected' ? 'Rejected' : p.status === 'received' ? 'Received' : `With ${row.waitingOn}`}</Chip>
      </div>
      {row.canApprove && (
        <div className="it-decide">
          <ItPurchaseDecision note={note} onNote={setNote} busy={act.busy}
            onDecide={(action, reason) => act.run(() => api.itPurchaseStep(p.id, action, { note: reason }), action === 'approve' ? 'Approved.' : 'Rejected.')} />
        </div>
      )}
      <BuyFlow row={row} data={data} />
      {row.canTag&&<p className="notice" data-tone="info"><span>Record actual delivery quantities in IT purchase fulfilment. The previous direct tag/receipt shortcut is not used for the protected workflow.</span>{canOpen?.('it-procurement')&&<button className="btn btn-sm" onClick={()=>go({view:'it-procurement'})}>Open IT purchase fulfilment</button>}</p>}
      <ErrorNotice error={act.error} />
    </li>
  );
}

function PurchaseForm({ onDone }: { onDone: () => void }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  const [owner, setOwner] = useState('pwvsb');
  const [kind, setKind] = useState<Asset['kind']>('LAPTOP');
  const [desc, setDesc] = useState('');
  const [qty, setQty] = useState('1');
  const [price, setPrice] = useState('');
  const [type, setType] = useState<'EQUIPMENT' | 'SOFTWARE_SUBSCRIPTION'>('EQUIPMENT');
  return (
    <div className="it-form">
      <label className="field it-span">
        <span className="label">Purchase type</span>
        <Select className="select" aria-label="Purchase type" value={type} onChange={(e) => setType(e.target.value as 'EQUIPMENT' | 'SOFTWARE_SUBSCRIPTION')}>
          <option value="EQUIPMENT">Peralatan / equipment</option>
          <option value="SOFTWARE_SUBSCRIPTION">Perisian / langganan (software or subscription)</option>
        </Select>
      </label>
      <label className="field it-span">
        <span className="label">Why it is needed</span>
        <input className="input" aria-label="Why" placeholder="Why it is needed" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <label className="field">
        <span className="label">For</span>
        <select className="select" aria-label="For" value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="pwvsb">PWVSB</option>
          <option value="co-sasa">Sasa (pilot)</option>
          <option value="co-arsh">Arrow Shield (pilot)</option>
          <option value="co-inas">Inas (pilot)</option>
        </select>
      </label>
      <label className="field">
        <span className="label">Kind</span>
        <Select className="select" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as Asset['kind'])}>
          {(Object.keys(KIND) as Asset['kind'][]).map((x) => (
            <option key={x} value={x}>
              {KIND[x]}
            </option>
          ))}
        </Select>
      </label>
      <label className="field it-span">
        <span className="label">Item and model</span>
        <input className="input" aria-label="Item" placeholder="Item and model" value={desc} onChange={(e) => setDesc(e.target.value)} />
      </label>
      <label className="field">
        <span className="label">Quantity</span>
        <input className="input" inputMode="numeric" aria-label="Quantity" placeholder="Qty" value={qty} onChange={(e) => setQty(e.target.value)} />
      </label>
      <label className="field">
        <span className="label">Unit price, RM</span>
        <input
          className="input"
          inputMode="decimal"
          aria-label="Unit price"
          placeholder="Unit price, RM"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </label>
      <div className="it-form-foot it-span">
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy}
          onClick={() =>
            act
              .run(
                () => api.raiseItPurchase({ ownerId: owner, reason, type, items: [{ kind, description: desc, qty: Number(qty), unitPrice: Number(price) }] }),
                'Sent to the IT Manager.',
              )
              .then((r) => r && onDone())
          }
        >
          Send for approval
        </button>
      </div>
    </div>
  );
}

type MaintLine = { key: string; r: AssetRow; group: 'Service' | 'Repair' | 'IT Manager'; groupLabel: string; detail: string; due: string | null; tone: Parameters<typeof Chip>[0]['tone'] };
/** P107: service due, in repair and disposal asked in one table (DataTable); the group is a column and a filter. */
const MAINT_COLUMNS: DtColumn<MaintLine>[] = [
  {
    id: 'asset',
    label: 'Asset',
    value: (l) => `${l.r.asset.tag} ${l.r.asset.model}`,
    render: (l) => (
      <span className="it-row-title">
        <span className="it-ref">{l.r.asset.tag}</span> {l.r.asset.model}
      </span>
    ),
    phone: 'title',
  },
  { id: 'group', label: 'List', value: (l) => l.groupLabel, translate: true, render: (l) => <Chip tone={l.tone}>{l.group}</Chip> },
  { id: 'kind', label: 'Kind', value: (l) => KIND[l.r.asset.kind], translate: true, hideBelow: 1100 },
  { id: 'company', label: 'Company', value: (l) => l.r.ownerName, phone: 'sub' },
  { id: 'detail', label: 'Detail', value: (l) => l.detail },
  { id: 'due', label: 'Service due', value: (l) => l.due, sort: 'date' },
];
const MAINT_FILTERS: DtFilter<MaintLine>[] = [
  { id: 'group', label: 'List', value: (l) => l.groupLabel },
  { id: 'kind', label: 'Kind', value: (l) => l.r.asset.kind, optionLabel: (k) => KIND[k as Asset['kind']] ?? k },
  { id: 'company', label: 'Company', value: (l) => l.r.ownerName },
];

function Maintenance({ data, staff }: { data: ItBoard; staff: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const due = (data.assets ?? []).filter((r) => r.serviceDue).sort((a, b) => (a.asset.nextServiceOn ?? '').localeCompare(b.asset.nextServiceOn ?? ''));
  const repair = (data.assets ?? []).filter((r) => r.asset.status === 'repair');
  const disposal = (data.assets ?? []).filter((r) => r.asset.status === 'disposal_pending');
  const row = (data.assets ?? []).find((r) => r.asset.id === open) ?? null;
  const lines: MaintLine[] = [
    ...due.map((r): MaintLine => ({ key: `due:${r.asset.id}`, r, group: 'Service', groupLabel: 'Service due', detail: `due ${dateLabel(r.asset.nextServiceOn!)}`, due: r.asset.nextServiceOn ?? null, tone: r.asset.nextServiceOn! < today ? 'crit' : 'warn' })),
    ...repair.map((r): MaintLine => ({ key: `repair:${r.asset.id}`, r, group: 'Repair', groupLabel: 'In repair', detail: r.asset.maintenance?.at(-1)?.note ?? 'No note', due: null, tone: 'warn' })),
    ...disposal.map((r): MaintLine => ({ key: `disposal:${r.asset.id}`, r, group: 'IT Manager', groupLabel: 'Disposal asked', detail: r.asset.disposal?.reason ?? '', due: null, tone: 'warn' })),
  ];
  return (
    <>
      <Card
        title="Service, repair and disposal"
        sub={`Service due (CCTV, network, printers): ${due.length} in the next 14 days · In repair: ${repair.length} away · Disposal asked: ${disposal.length} waiting for the IT Manager`}
      >
        <DataTable
          label="Service, repair and disposal"
          stateKey="it.maintenance"
          rows={lines}
          rowKey={(l) => l.key}
          columns={MAINT_COLUMNS}
          filters={MAINT_FILTERS}
          searchPlaceholder="Tag, model or company"
          onView={(l) => setOpen(l.r.asset.id)}
          rowTone={(l) => (l.tone === 'crit' ? 'crit' : undefined)}
          empty={<p className="it-none">Nothing due in the next 14 days, nothing in repair and no disposal asked.</p>}
        />
      </Card>
      {row && <AssetDrawer row={row} staff={staff} manager={data.role === 'manager'} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The domain and website register moved to its own Websites screen (Fauzan, 27 Oct 2026), so there is one register. */
type TicketRow = NonNullable<ItBoard['tickets']>[number];
/** A request's state chip: its tone and words (the queue and the request drawer). */
function ticketState(row: TicketRow): [Parameters<typeof Chip>[0]['tone'], string] {
  const t = row.ticket;
  const done = t.status === 'resolved';
  const tone = row.breached && !done ? 'crit' : done ? 'ok' : t.status === 'in_progress' ? 'info' : 'warn';
  const label = row.webPolicy && done ? (t.confirmedAt ? 'Fix confirmed' : 'Resolved; confirmation pending') : row.breached ? (done ? 'Resolved; response was late' : row.response.respondedAt ? 'Response was late' : 'No response yet, late') : done ? 'Resolved' : t.status === 'in_progress' ? 'Being worked' : 'Open';
  return [tone, label];
}
/** P107: the help request queue's columns and filters (DataTable). */
const TICKET_COLUMNS: DtColumn<TicketRow>[] = [
  { id: 'priority', label: 'Priority', value: (r) => r.ticket.priority, render: (r) => <span className="it-pri" data-pri={r.ticket.priority}>{r.ticket.priority}</span>, width: '6rem' },
  {
    id: 'request',
    label: 'Request',
    value: (r) => `${r.ticket.ref} ${r.ticket.title}`,
    render: (r) => (
      <span className="it-row-title">
        <span className="it-ref">{r.ticket.ref}</span> {r.ticket.title}
      </span>
    ),
    phone: 'title',
  },
  { id: 'category', label: 'Category', value: (r) => CATEGORY[r.ticket.category], translate: true, hideBelow: 1200 },
  {
    id: 'raisedBy',
    label: 'Raised by',
    value: (r) => r.ticket.raisedBy,
    render: (r) => (
      <>
        {r.ticket.raisedBy}
        {r.ticket.raisedFor ? ` (logged by IT, via ${r.ticket.channel === 'in_person' ? 'in person' : r.ticket.channel})` : ''}
      </>
    ),
    phone: 'sub',
  },
  { id: 'at', label: 'Raised', value: (r) => r.ticket.at, sort: 'date', render: (r) => dateTimeLabel(r.ticket.at), hideBelow: 1300, phone: 'hidden' },
  { id: 'owner', label: 'Owner', value: (r) => r.ticket.assignedTo ?? '', render: (r) => (r.ticket.assignedTo ? `with ${r.ticket.assignedTo}` : <span className="it-faint">Nobody yet</span>) },
  {
    id: 'due',
    label: 'Due',
    value: (r) => String(r.due ?? ''),
    sort: 'date',
    render: (r) => (r.response.respondedAt ? r.response.responseLabel : `${r.response.responseLabel} (by ${dateTimeLabel(r.due)})`),
  },
  { id: 'status', label: 'Status', value: (r) => ticketState(r)[1], translate: true, render: (r) => <Chip tone={ticketState(r)[0]}>{ticketState(r)[1]}</Chip> },
];
const TICKET_FILTERS: DtFilter<TicketRow>[] = [
  {
    id: 'open',
    label: 'Show',
    value: (r) => (r.ticket.status === 'resolved' ? 'resolved' : 'open'),
    options: [
      { value: 'open', label: 'Open' },
      { value: 'resolved', label: 'Resolved' },
    ],
    allLabel: 'Open and resolved',
  },
  { id: 'status', label: 'Status', value: (r) => ticketState(r)[1] },
  { id: 'priority', label: 'Priority', value: (r) => r.ticket.priority },
  { id: 'category', label: 'Category', value: (r) => r.ticket.category, optionLabel: (c) => CATEGORY[c as keyof typeof CATEGORY] ?? c },
  { id: 'owner', label: 'Owner', value: (r) => r.ticket.assignedTo ?? 'Nobody yet' },
  {
    id: 'late',
    label: 'Time limit',
    value: (r) => (r.breached && r.ticket.status !== 'resolved' ? 'late' : 'ok'),
    options: [
      { value: 'late', label: 'Past the time limit' },
      { value: 'ok', label: 'Within the time limit' },
    ],
  },
];

function Tickets({ data, staff }: { data: ItBoard; staff: boolean }) {
  const [log, setLog] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const all = data.tickets ?? [];
  // The queue: open requests first, the nearest time limit at the top. P107: "Show" (open at first) replaces Show resolved.
  const rows = all
    .slice()
    .sort((a, b) => Number(a.ticket.status === 'resolved') - Number(b.ticket.status === 'resolved') || String(a.due).localeCompare(String(b.due)));
  const open = all.filter((t) => t.ticket.status !== 'resolved');
  const late = open.filter((t) => t.breached).length;
  const nobody = open.filter((t) => !t.ticket.assignedTo).length;
  const chosen = all.find((t) => t.ticket.id === openId) ?? null;
  return (
    <Card
      title="Help requests"
      sub={`Response targets (Merdeka ticket policy): P1 ${data.rule.responseMinutes.P1} minutes, P2 ${data.rule.responseMinutes.P2 / 60} hour, P3 ${data.rule.responseMinutes.P3 / 60} hours, P4 ${data.rule.p4ResponseWorkingDays} working day (${data.rule.officeHours.start}-${data.rule.officeHours.end}, Monday to Friday). The resolved time is shown for information only. A request closes only when the person confirms.`}
      actions={
        (staff || !!data.canLogTicket) && (
          <button className={log ? 'btn btn-sm' : 'btn btn-sm btn-primary'} aria-expanded={log} onClick={() => setLog(!log)}>
            {!log && <PlusIcon size={14} weight="bold" aria-hidden="true" />}
            Log a request
          </button>
        )
      }
    >
      <div className="it-queue-sum">
        <span>
          <strong>{open.length}</strong> open
        </span>
        <span data-tone={late ? 'crit' : undefined}>
          <strong>{late}</strong> past the time limit
        </span>
        <span data-tone={nobody ? 'warn' : undefined}>
          <strong>{nobody}</strong> not given to anyone
        </span>
      </div>
      {log && (
        <div className="it-inset">
          <LogTicket onDone={() => setLog(false)} />
        </div>
      )}
      {!data.holidaysSet && <p className="muted small">Public holidays are not entered yet, so the P4 working day counts every weekday.</p>}
      <ServiceReport role={data.role} />
      <DataTable
        label="Help requests"
        stateKey="it.tickets"
        defaults={{ f: { open: 'open' } }}
        rows={rows}
        rowKey={(r) => r.ticket.id}
        columns={TICKET_COLUMNS}
        filters={TICKET_FILTERS}
        searchPlaceholder="Reference, request, person or owner"
        searchText={(r) => `${r.ticket.channel} ${r.ticket.resolution ?? ''} ${r.ticket.resolvedBy ?? ''}`}
        onView={(r) => setOpenId(r.ticket.id)}
        rowTone={(r) => (r.breached && r.ticket.status !== 'resolved' ? 'crit' : undefined)}
        empty={<Empty title="Nothing open.">{staff || data.canLogTicket ? 'Use Log a request when someone reaches IT by Teams, email, phone or in person.' : 'New help requests appear here with their time limit.'}</Empty>}
      />
      {chosen && (
        <Drawer title={`${chosen.ticket.ref} ${chosen.ticket.title}`} sub={`${CATEGORY[chosen.ticket.category]} · ${chosen.ticket.raisedBy} · ${dateTimeLabel(chosen.ticket.at)}`} onClose={() => setOpenId(null)}>
          <ul className="it-rows">
            <TicketLine key={chosen.ticket.id} t={chosen} staff={staff} data={data} />
          </ul>
        </Drawer>
      )}
    </Card>
  );
}

function TicketLine({ t: row, staff, data }: { t: NonNullable<ItBoard['tickets']>[number]; staff: boolean; data: ItBoard }) {
  const act = useAction();
  const [note, setNote] = useState('');
  const [rootCause, setRootCause] = useState('');
  const { me } = useApp();
  const t = row.ticket;
  const done = t.status === 'resolved';
  const extra = [
    done ? `Selesai ${dateTimeLabel(t.resolvedAt ?? t.at)} · ${t.resolution}` : '',
    done && t.resolvedBy ? `fixed by ${t.resolvedBy}` : '',
    done && !row.webPolicy ? (row.confirm === 'confirmed' ? (t.confirmedVia ? `confirmed: ${t.confirmedVia}` : 'confirmed by the person') : row.confirmState.state === 'chase' ? `menunggu pengesahan (${row.confirmState.daysWaiting} days): chase the person` : 'waiting for the person to confirm') : '',
    t.rootCause ? `punca utama: ${t.rootCause}` : '',
    t.reopened ? `reopened ${t.reopened}×` : '',
    row.toCoo ? 'the COO sees it' : '',
  ].filter(Boolean);
  return (
    <li className="it-item" data-late={row.breached && !done ? 'yes' : undefined}>
      <div className="it-ticket">
        <span className="it-pri" data-pri={t.priority}>{t.priority}</span>
        <span className="it-ticket-main">
          <span className="it-row-title">
            <span className="it-ref">{t.ref}</span> {t.title}
          </span>
          <span className="it-row-meta">
            {CATEGORY[t.category]} · {t.raisedBy}
            {t.raisedFor ? ` (logged by IT, via ${t.channel === 'in_person' ? 'in person' : t.channel})` : ''} · {dateTimeLabel(t.at)}
          </span>
          {extra.length > 0 && <span className="it-row-meta">{extra.join(' · ')}</span>}
        </span>
        <span className="it-ticket-owner">
          <span className="it-cell-label">Owner </span>
          {t.assignedTo ? `with ${t.assignedTo}` : <span className="it-faint">Nobody yet</span>}
        </span>
        <span className="it-ticket-due">
          <span className="it-cell-label">Due </span>
          {row.response.respondedAt ? row.response.responseLabel : `${row.response.responseLabel} (by ${dateTimeLabel(row.due)})`}
        </span>
        <span className="it-ticket-state">
          <Chip tone={ticketState(row)[0]}>{ticketState(row)[1]}</Chip>
        </span>
      </div>
      <TicketPolicyFacts ticket={t} />
      {!row.webPolicy && row.canRecord && row.confirm === 'waiting' && <RecordConfirm id={t.id} />}
      {!row.webPolicy && staff && done && !t.confirmedAt && !t.raisedFor && (row.confirmState.state === 'reminder' || row.confirmState.state === 'chase') && <RecordPrimaConfirm id={t.id} />}
      {row.webPolicy&&<WebTicketReview key={t.id} confirmedAt={t.confirmedAt} policy={row.webPolicy} submit={(action,note,expectedResolutionVersion)=>api.itAct(action==='reopen'?'reopenWebTicket':'confirmTicket',{id:t.id,note,expectedResolutionVersion,...(action==='reopen'?{}:{fixed:action==='confirm'})})}/>}
      {row.webPolicy&&<WebTicketHistory entries={t.webHistory}/>}
      {staff && !done && !row.webPolicy && <TicketPolicyTools ticket={t} lead={me.user.itRole === 'lead' || me.user.itRole === 'manager'} />}
      {(row.canAssign || (staff && row.canWork)) && (
        <div className="it-work">
          {row.canAssign && (
            <AssignPick data={data} current={t.assignedToId} busy={act.busy} onPick={(id) => void act.run(() => api.itAct('assignTicket', { id: t.id, toId: id }), 'Given.')} />
          )}
          {staff && row.canWork && (
            <>
              <input className="input it-work-note" aria-label="What fixed it" placeholder="What fixed it" value={note} onChange={(e) => setNote(e.target.value)} />
              {row.rootCauseNeeded && <input className="input it-work-note" aria-label="Root cause" placeholder="Punca utama (root cause, required for P1 and security)" value={rootCause} onChange={(e) => setRootCause(e.target.value)} />}
              {t.status === 'open' && (
                <button className="btn btn-sm" disabled={act.busy} onClick={() => act.run(() => api.itTicketStep(t.id, 'take', ''), 'Taken.')}>
                  Take it
                </button>
              )}
              <button
                className="btn btn-sm btn-primary"
                disabled={act.busy || !note.trim() || (row.rootCauseNeeded && rootCause.trim().length < 3)}
                onClick={() => act.run(() => api.itAct('ticketStep', { id: t.id, step: 'resolve', note, rootCause }), 'Resolved.')}
              >
                Resolve
              </button>
            </>
          )}
        </div>
      )}
      <ErrorNotice error={act.error} />
    </li>
  );
}

type OnboardRow = NonNullable<ItBoard['onboarding']>[number];
const onboardOrg = (o: OnboardRow) => (manualRecord(o.item) && !manualRecord(o.item)?.companyId ? `${manualRecord(o.item)?.unitLabel || 'Unlinked organization'} (not verified)` : o.ownerName);
/** A joiner's or leaver's state chip: its tone and words. */
function onboardState(o: OnboardRow): [Parameters<typeof Chip>[0]['tone'], string] {
  return [o.late ? 'crit' : o.soon ? 'warn' : o.open ? 'info' : 'ok', o.open ? (o.late ? `${o.open} late` : `${o.open} to do`) : 'All steps recorded, not independently checked'];
}
/** P107: joining and leaving as a table (DataTable); a row opens its checklist. */
const ONBOARD_COLUMNS: DtColumn<OnboardRow>[] = [
  {
    id: 'person',
    label: 'Person',
    value: (o) => o.item.personName,
    render: (o) => (
      <span className="it-person-name">
        {o.item.personName}
        {manualRecord(o.item) && !manualRecord(o.item)?.personUserId && <Chip tone="unknown">Unlinked identity</Chip>}
      </span>
    ),
    phone: 'title',
  },
  { id: 'kind', label: 'Joins or leaves', value: (o) => (o.item.kind === 'join' ? 'Joins' : 'Leaves'), translate: true },
  { id: 'on', label: 'Date', value: (o) => o.item.on, sort: 'date' },
  { id: 'job', label: 'Job title', value: (o) => o.item.jobTitle, phone: 'sub', hideBelow: 1100 },
  { id: 'company', label: 'Company', value: (o) => onboardOrg(o), hideBelow: 1200 },
  { id: 'owner', label: 'Owner', value: (o) => o.staffName ?? 'not given to anyone', hideBelow: 1300 },
  {
    id: 'steps',
    label: 'Steps recorded',
    value: (o) => (o.item.steps.length ? o.item.steps.filter((s) => s.doneAt).length / o.item.steps.length : null),
    sort: 'number',
    render: (o) => `${o.item.steps.filter((s) => s.doneAt).length} of ${o.item.steps.length}`,
  },
  { id: 'state', label: 'Status', value: (o) => onboardState(o)[1], translate: true, render: (o) => <Chip tone={onboardState(o)[0]}>{onboardState(o)[1]}</Chip> },
];
const ONBOARD_FILTERS: DtFilter<OnboardRow>[] = [
  {
    id: 'kind',
    label: 'Joins or leaves',
    value: (o) => o.item.kind,
    options: [
      { value: 'join', label: 'Joins' },
      { value: 'leave', label: 'Leaves' },
    ],
  },
  {
    id: 'state',
    label: 'Status',
    value: (o) => (o.late ? 'late' : o.open ? 'open' : 'done'),
    options: [
      { value: 'late', label: 'Late' },
      { value: 'open', label: 'Steps to do' },
      { value: 'done', label: 'All steps recorded' },
    ],
  },
  { id: 'company', label: 'Company', value: (o) => onboardOrg(o) },
];

function Onboarding({ data, staff }: { data: ItBoard; staff: boolean }) {
  const act = useAction();
  const list = data.onboarding ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  const o = list.find((x) => x.item.id === openId) ?? null;

  return (
    <Card
      title="Joining and leaving"
      sub="Track the work needed for joiners and leavers. These checklists record staff-reported completion with evidence, not independent checking or certification. They do not create accounts, revoke access or prove changes in Microsoft."
    >
      <ErrorNotice error={act.error} />
      <DataTable
        label="Joining and leaving"
        stateKey="it.onboarding"
        rows={list}
        rowKey={(x) => x.item.id}
        columns={ONBOARD_COLUMNS}
        filters={ONBOARD_FILTERS}
        searchPlaceholder="Person, job title or company"
        onView={(x) => setOpenId(x.item.id)}
        rowTone={(x) => (x.late ? 'crit' : undefined)}
        empty={<Empty title="No joiners or leavers.">People joining or leaving appear here with their IT steps. Use Add joining / leaving request above to record one.</Empty>}
      />
      {o && (() => {
        const total = o.item.steps.length;
        const recorded = o.item.steps.filter((s) => s.doneAt).length;
        return (
          <Drawer
            title={o.item.personName}
            sub={`${o.item.kind === 'join' ? 'Joins' : 'Leaves'} ${dateLabel(o.item.on)} · ${o.item.jobTitle} · ${onboardOrg(o)} · ${o.staffName ?? 'not given to anyone'}`}
            onClose={() => setOpenId(null)}
          >
            <article className="it-person" data-late={o.late ? 'yes' : undefined}>
              <div className="it-item-head">
                <div className="it-item-main">
                  <span className="it-person-name">
                    {o.item.personName}
                    {manualRecord(o.item)&&!manualRecord(o.item)?.personUserId&&<Chip tone="unknown">Unlinked identity</Chip>}
                  </span>
                </div>
                <Chip tone={onboardState(o)[0]}>{onboardState(o)[1]}</Chip>
              </div>
              {total > 0 && (
                <div className="it-progress" aria-label={`${recorded} of ${total} steps recorded`}>
                  <span className="it-progress-track">
                    <span className="it-progress-fill" style={{ width: `${Math.round((recorded / total) * 100)}%` }} />
                  </span>
                  <span className="it-progress-text">
                    {recorded} of {total} steps recorded
                  </span>
                </div>
              )}
              {data.assigner && o.open > 0 && (
                <div className="it-actions">
                  <span className="it-cell-label it-cell-label-on">Owner</span>
                  <AssignPick
                    data={data}
                    current={o.item.ownerStaffId}
                    busy={act.busy}
                    onPick={(id) => void act.run(() => api.itAct('setOwner', { what: 'onboarding', id: o.item.id, toId: id }), 'Given.')}
                  />
                </div>
              )}
              <div className="it-steps">
                {o.item.steps.map((s) => <ItOnboardingStep key={s.key} step={s} canTick={o.canTick} busy={act.busy} onSave={(done,evidence,version)=>void act.run(()=>api.setItOnboardingStep(o.item.id,s.key,done,evidence,version))}/>)}
              </div>
              <ErrorNotice error={act.error} />
            </article>
          </Drawer>
        );
      })()}
    </Card>
  );
}

function Mine({ data, onForms }: { data: ItBoard; /** P121: opens IT policies, where the other request forms are. */ onForms?: () => void }) {
  const act = useAction();
  const [category, setCategory] = useState<keyof typeof CATEGORY>('M365');
  const [priority, setPriority] = useState<'P1' | 'P2' | 'P3' | 'P4'>('P3');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const openCount = data.mine.filter((t) => t.status !== 'resolved').length;
  const [phone, setPhone] = useState('');
  const [photos, setPhotos] = useState<ProofInput[]>([]);
  const [dup, setDup] = useState<{ id: string; ref: string; title: string } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const reset = (ref: string) => {
    setSaved(ref);
    setTitle('');
    setDetail('');
    setPhotos([]);
    setDup(null);
  };
  const send = () =>
    act.run(() => api.raiseItTicket({ category, priority, title, detail, contactPhone: phone || null, photos }), 'Sent to IT.').then((r) => {
      if (r) reset((r as { ref: string }).ref);
    });
  return (
    <div className="it-mine">
      {/* P121: equipment, Microsoft 365 accounts, domains and websites are asked for on the IT policies tab; say so here, where people look first. */}
      {onForms && (
        <Card title="Need equipment, an account, a domain or a website?" sub="Ask for IT equipment, a Microsoft 365 account, a new domain or a new company website with the request forms under IT policies.">
          <button className="btn btn-sm btn-primary" onClick={onForms}>
            <PlusIcon size={14} weight="bold" aria-hidden="true" />
            Open the request forms
          </button>
        </Card>
      )}
      <Card title="Ask IT for help" sub="Say what is wrong and how much it stops your work. IT replies within the time limit for that urgency.">
        <div className="it-form">
          <label className="field">
            <span className="label">About</span>
            <Select className="select" aria-label="About" value={category} onChange={(e) => setCategory(e.target.value as keyof typeof CATEGORY)}>
              {(Object.keys(CATEGORY) as (keyof typeof CATEGORY)[]).map((c) => (
                <option key={c} value={c}>
                  {CATEGORY[c]}
                </option>
              ))}
            </Select>
          </label>
          <label className="field">
            <span className="label">Urgency</span>
            <Select className="select" aria-label="Urgency" value={priority} onChange={(e) => setPriority(e.target.value as 'P1' | 'P2' | 'P3' | 'P4')}>
              {IT_TICKET_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}: {IT_PRIORITY_HELP[p]}
                </option>
              ))}
            </Select>
          </label>
          {category === 'SECURITY' && <p className="muted small it-span">A security request starts at P1 or P2 and goes to the IT Lead at once.</p>}
          <label className="field it-span">
            <span className="label">What is wrong</span>
            <input className="input" aria-label="What is wrong" placeholder="Apa masalahnya? (wajib)" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field it-span">
            <span className="label">Details (optional)</span>
            <textarea className="input" aria-label="Details" placeholder="Details (optional)" value={detail} onChange={(e) => setDetail(e.target.value)} />
          </label>
          <label className="field">
            <span className="label">Contact number</span>
            <input className="input" aria-label="Contact number" placeholder="Nombor telefon untuk dihubungi" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </label>
          <div className="field it-span">
            <ProofPicker site={null} refText="Tangkapan skrin atau gambar (pilihan)" items={photos} onChange={setPhotos} documentsOnly noLinks />
          </div>
          <div className="it-form-foot it-span">
            <ErrorNotice error={act.error} />
            {dup ? (
              <div className="notice" data-tone="warn">
                <span>
                  Ini masalah yang sama? You already have {dup.ref} ({dup.title}) open from the last 24 hours.
                </span>
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn btn-sm btn-primary" disabled={act.busy} onClick={() => void act.run(() => api.itAct('ticketAddNote', { id: dup.id, note: `${title}${detail ? `: ${detail}` : ''}` }), 'Added to your request.').then((r) => r && reset(dup.ref))}>
                    Ya, tambah pada {dup.ref}
                  </button>
                  <button className="btn btn-sm" disabled={act.busy} onClick={() => void send()}>
                    Tidak, permintaan baharu
                  </button>
                </div>
              </div>
            ) : (
              <button
                className="btn btn-primary"
                disabled={act.busy || !title.trim()}
                onClick={() =>
                  void act.run(() => api.itAct('ticketDuplicate', { category })).then((d) => {
                    if (d) setDup(d as { id: string; ref: string; title: string });
                    else void send();
                  })
                }
              >
                Send to IT
              </button>
            )}
          </div>
          {saved && <p className="notice it-span" data-tone="ok"><span>Nombor tiket anda: {saved}. IT akan menghubungi anda.</span></p>}
        </div>
      </Card>
      <Card title="My requests" sub={data.mine.length ? `${openCount} open · ${data.mine.length} in all` : undefined} flush>
        {!data.mine.length && <Empty title="You have not asked IT for anything yet.">Requests you send appear here so you can follow them.</Empty>}
        <ul className="it-rows">
          {data.mine.map((t) => (
            <li key={t.id} className="it-item">
              <div className="it-item-head">
                <div className="it-item-main">
                  <span className="it-row-title">
                    <span className="it-pri" data-pri={t.priority}>{t.priority}</span> <span className="it-ref">{t.ref}</span> {t.title}
                  </span>
                  <span className="it-row-meta">
                    {CATEGORY[t.category]} · {dateTimeLabel(t.at)}
                    {t.assignedTo ? ` · with ${t.assignedTo}` : ''}
                    {t.resolution ? ` · ${t.resolution}` : ''}
                  </span>
                </div>
                <Chip tone={t.status === 'resolved' ? 'ok' : t.status === 'in_progress' ? 'info' : 'warn'}>
                  {t.status === 'resolved' ? (t.confirmedAt ? 'Fixed, confirmed' : 'Resolved') : t.status === 'in_progress' ? 'Being worked' : 'Open'}
                </Chip>
              </div>
              {t.webPolicy?<WebTicketReview key={t.id} confirmedAt={t.confirmedAt} policy={t.webPolicy} submit={(action,note,expectedResolutionVersion)=>api.itAct(action==='reopen'?'reopenWebTicket':'confirmTicket',{id:t.id,note,expectedResolutionVersion,...(action==='reopen'?{}:{fixed:action==='confirm'})})}/>:t.canConfirm&&<ConfirmFix id={t.id}/>}
              {t.webPolicy&&<WebTicketHistory entries={t.webHistory}/>}
              {!t.webPolicy && t.confirmNote && <p className="it-row-meta">{t.confirmNote}</p>}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

/** The person who asked says whether it is really fixed; "not fixed" reopens it with the same IT person. */
function ConfirmFix({ id }: { id: string }) {
  const act = useAction();
  const [note, setNote] = useState('');
  return (
    <div className="it-confirm">
      <p className="it-confirm-q">Is it fixed?</p>
      <div className="it-work">
        <button className="btn btn-sm btn-primary" disabled={act.busy} onClick={() => void act.run(() => api.itAct('confirmTicket', { id, fixed: true }), 'Thank you. Confirmed.')}>
          Yes, it is fixed
        </button>
        <input className="input it-work-note" aria-label="What is still wrong" placeholder="What is still wrong" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn btn-sm" disabled={act.busy || !note.trim()} onClick={() => void act.run(() => api.itAct('confirmTicket', { id, fixed: false, note }), 'Sent back to IT.')}>
          Not fixed
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

type FromHrRow = NonNullable<ItBoard['fromHr']>[number];

/**
 * IT gaps B1 + D1 (Fauzan, 23 Nov 2026): new joiners approved in Accounts and Access and leavers whose access HR closed,
 * until IT has finished. IT starts the checklist from here; a joiner's approval also counts as the Microsoft 365 approval.
 */
function FromHr({ data, staff }: { data: ItBoard; staff: boolean }) {
  const act = useAction();
  const [open, setOpen] = useState<FromHrRow | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const rows = (data.fromHr ?? []).filter((r) => !done.includes(`${r.kind}:${r.userId}`));
  const prefill = (r: FromHrRow): IntakePrefill => ({ kind: r.kind, personUserId: r.userId, personName: r.name, jobTitle: r.title || 'Staff', on: r.on, companyId: r.companyId });
  const m365 = (r: FromHrRow) =>
    act.run(
      () => api.itAct('policyAct', { op: 'acctFromAccess', accessRequestId: r.accessRequestId, userId: r.userId }),
      `Microsoft 365 approval recorded for ${r.name} (approved in Accounts and Access by ${r.approvedBy ?? 'the approver'}).`,
    ).then((x) => { if (x) setDone((d) => [...d, `m365:${r.userId}`]); });
  const columns: DtColumn<FromHrRow>[] = [
    { id: 'person', label: 'Person', value: (r) => r.name, render: (r) => <><strong>{r.name}</strong>{r.title && <div className="muted small">{r.title}</div>}</>, phone: 'title' },
    {
      id: 'kind',
      label: 'From HR',
      value: (r) => r.on,
      sort: 'date',
      render: (r) => (
        <>
          {r.kind === 'join' ? <Chip tone="info">Joining</Chip> : <Chip tone="warn">Leaving</Chip>} {dateLabel(r.on)}
          {r.approvedBy && <div className="muted small">Approved by {r.approvedBy}</div>}
        </>
      ),
      phone: 'sub',
    },
    {
      id: 'devices',
      label: 'Devices still held',
      value: (r) => r.devices.map((d) => d.tag).join(', '),
      render: (r) => (r.devices.length ? r.devices.map((d) => <div key={d.id}><Chip tone="crit">{d.tag}</Chip> {d.kind} {d.model}</div>) : <span className="muted">None</span>),
    },
    { id: 'checklist', label: 'IT checklist', value: (r) => (r.checklist ? `${r.checklist.done}/${r.checklist.total} done` : 'Not started'), render: (r) => (r.checklist ? `${r.checklist.done}/${r.checklist.total} done` : <Chip tone="warn">Not started</Chip>) },
    { id: 'todo', label: 'To do', value: (r) => r.todo.join('; '), sort: false },
  ];
  return (
    <Card
      title="From HR: new joiners and leavers"
      sub="New accounts approved in Accounts and Access and leavers whose Prima access HR closed, until IT has finished. A joiner approved there needs no second Microsoft 365 approval. A leaver stays here while any device is still with them."
      flush
    >
      <ErrorNotice error={act.error} />
      <DataTable
        label="From HR: new joiners and leavers"
        stateKey="it.fromHr"
        rows={rows}
        rowKey={(r) => `${r.kind}:${r.userId}`}
        columns={columns}
        filters={[{ id: 'kind', label: 'From HR', value: (r) => r.kind, options: [{ value: 'join', label: 'Joining' }, { value: 'leave', label: 'Leaving' }] }]}
        rowTone={(r) => (r.kind === 'leave' && r.devices.length ? 'crit' : !r.checklist ? 'warn' : undefined)}
        rowEnd={
          staff
            ? (r) => (
                <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {!r.checklist && (
                    <button className="btn btn-sm btn-primary" onClick={() => setOpen(r)}>
                      Start {r.kind === 'join' ? 'joining' : 'leaver'} checklist
                    </button>
                  )}
                  {r.kind === 'join' && !r.m365Approved && !r.m365Active && r.accessRequestId && !done.includes(`m365:${r.userId}`) && (
                    <button className="btn btn-sm" disabled={act.busy} onClick={() => void m365(r)}>
                      Record Microsoft 365 approval
                    </button>
                  )}
                </span>
              )
            : undefined
        }
        empty={<Empty title="Nothing from HR waiting for IT." />}
      />
      {open && (
        <Drawer title={`${open.kind === 'join' ? 'Joining' : 'Leaver'} checklist: ${open.name}`} onClose={() => setOpen(null)}>
          <ItManualPanel mode="intake" prefill={prefill(open)} onDone={() => { setDone((d) => [...d, `${open.kind}:${open.userId}`]); setOpen(null); }} />
        </Drawer>
      )}
    </Card>
  );
}

type RentalCompany = NonNullable<ItBoard['companyRentals']>[number];

/** IT gaps B3 (Fauzan, 23 Nov 2026): a company manager sees the devices the company rents from Merdeka and its bills. */
function CompanyRentals({ data }: { data: ItBoard }) {
  const { me } = useApp();
  const list = data.companyRentals ?? [];
  if (!list.length) return null;
  const nameOf = (id: string) => me.companies.find((c) => c.id === id)?.name ?? id;
  const deviceColumns: DtColumn<RentalCompany['devices'][number]>[] = [
    { id: 'tag', label: 'Tag', value: (d) => d.tag, render: (d) => <strong>{d.tag}</strong>, phone: 'title' },
    { id: 'kind', label: 'Kind', value: (d) => d.kind, phone: 'sub' },
    { id: 'model', label: 'Model', value: (d) => d.model },
    { id: 'status', label: 'Status', value: (d) => (d.status === 'repair' ? 'In repair' : 'In use'), translate: true, render: (d) => (d.status === 'repair' ? <Chip tone="warn">In repair</Chip> : 'In use') },
    { id: 'with', label: 'With', value: (d) => d.assignedTo ?? '-' },
    { id: 'location', label: 'Location', value: (d) => d.location, hideBelow: 1100 },
  ];
  const billColumns: DtColumn<RentalCompany['bills'][number]>[] = [
    { id: 'period', label: 'Month', value: (b) => b.period, phone: 'title' },
    { id: 'invoice', label: 'Invoice', value: (b) => b.invoiceRef, phone: 'sub' },
    { id: 'total', label: 'Total (RM)', value: (b) => b.total, sort: 'number', render: (b) => b.total.toFixed(2) },
    { id: 'paid', label: 'Paid', value: (b) => (b.paid ? 'Paid' : 'Not yet'), translate: true, render: (b) => (b.paid ? <Chip tone="ok">Paid</Chip> : <Chip tone="warn">Not yet</Chip>) },
  ];
  return (
    <>
      {list.map((c) => (
        <Card
          key={c.companyId}
          title={list.length > 1 ? `Our IT devices and bills: ${nameOf(c.companyId)}` : 'Our IT devices and bills'}
          sub="Devices your company rents from Merdeka Network and the monthly rental bills. Read only; ask IT on My requests for any change."
          flush
        >
          <DataTable
            label="Rented devices"
            stateKey={`it.rentals.devices.${c.companyId}`}
            rows={c.devices}
            rowKey={(d) => d.tag}
            columns={deviceColumns}
            empty={<Empty title="No rented devices." />}
          />
          <DataTable
            label="Rental bills"
            stateKey={`it.rentals.bills.${c.companyId}`}
            rows={c.bills}
            rowKey={(b) => b.period}
            columns={billColumns}
            defaults={{ sort: 'period', dir: 'desc' }}
            empty={<Empty title="No bills yet." />}
          />
        </Card>
      ))}
    </>
  );
}
