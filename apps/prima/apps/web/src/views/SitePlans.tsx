import { Named } from '../named';
// Site stock and fittings (Inventory monitors every site, guard uniforms included), the per-site fittings plan with
// contract-end take back, and guard / patrolling officer duty plans (Fauzan, 4 Nov 2026). Execution of guard duties
// stays in the JA app or another app; Prima prepares and publishes the plan.
import { Select } from '../SearchSelect';
import { useEffect, useState } from 'react';
import {
  SITE_KIT_CATEGORY_LABEL,
  SITE_KIT_OWNER_LABEL,
  dateOf,
  KPM_GUARD_RULES,
  kpmGuardKit,
  kpmGuardTerms,
  siteHasGuards,
  type SiteKitCategory,
  type SiteKitItem,
  type SiteKitOwner,
} from '@prima/core';
import { api, type CleaningProofInput, type GuardTermsInput, type OfficerHoursInput } from '../api';
import { useApp, useRouteTab } from '../App';
import { SopHelp } from '../sop/SopHelp';
import { Chip, Drawer, ErrorNotice, Kpi, Loading, dateLabel, hhmm, useAction, useLoad } from '../ui';
import { ReturnSpec, TimeMarkedPhoto } from './Cleaning';
import { p91MayImport } from '@prima/core';
import { PlusIcon } from '@phosphor-icons/react';
import { ImportButton } from './ImportDrawer';
import { DataTable } from '../DataTable';
import { DeploymentProposalPanel } from './DeploymentProposal';
import { rm as RM } from '../money';

// ---------- Site stock and fittings ----------

export function SiteStockView({ openSiteId }: { openSiteId?: string } = {}) {
  const { me, setCompanyId } = useApp();
  const [siteId, setSiteId] = useState<string | null>(openSiteId ?? null);
  // P121: '#sitestock/fittings' opens the fittings of one site (links from the SOP guide).
  const [mode, setMode] = useRouteTab<'board' | 'fittings'>(openSiteId ? 'fittings' : 'board', ['board', 'fittings']);
  const board = useLoad(() => api.inventorySites(), []);
  const b = board.data;
  const mayAddFittings = p91MayImport(me.user, 'siteKitItem');
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Site stock and fittings</h1>
          <p>
            Cleaning supplies and equipment, guard uniforms and site fittings at every site you can see. Inventory monitors; the OM who
            covers the site records.
          </p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {/* P91: the OM adds a site's fittings, or loads them from the old list, from the top of the screen.
              P107b: on the All sites board the same two buttons sit in the table's toolbar. */}
          {mayAddFittings && mode === 'fittings' && (
            <>
              <button className="btn btn-primary" onClick={() => setMode('fittings')}>
                <PlusIcon size={16} weight="bold" aria-hidden="true" /> Add fittings
              </button>
              <ImportButton kind="siteKitItem" label="Import fittings" />
            </>
          )}
          <SopHelp id="equip-site-fittings" />
          <div className="seg">
            <button aria-pressed={mode === 'board'} onClick={() => setMode('board')}>
              All sites
            </button>
            <button aria-pressed={mode === 'fittings'} onClick={() => setMode('fittings')}>
              Fittings for one site
            </button>
          </div>
        </div>
      </div>
      {mode === 'board' && (
        <>
          <ErrorNotice error={board.error} />
          {!b && !board.error && <Loading what="site stock" />}
          {b && (
            <>
              <section className="kpis">
                <Kpi label="Sites" value={b.totals.sites} />
                <Kpi label="Cleaning stock flags" value={b.totals.cleaningFlags} tone={b.totals.cleaningFlags ? 'warn' : 'ok'} />
                <Kpi label="Guards with no uniform on record" value={b.totals.noUniform} tone={b.totals.noUniform ? 'crit' : 'ok'} />
                <Kpi
                  label="Issues not confirmed / disputed"
                  value={`${b.totals.unconfirmed} / ${b.totals.disputed}`}
                  tone={b.totals.disputed ? 'warn' : 'neutral'}
                />
                <Kpi
                  label="Fittings short or broken"
                  value={b.totals.fittingsShort}
                  tone={b.totals.fittingsShort ? 'warn' : 'ok'}
                  note={`${b.totals.fittingsCheckDue} checks due`}
                />
                <Kpi
                  label="Not recovered at contract end"
                  value={b.totals.notRecovered}
                  tone={b.totals.notRecovered ? 'crit' : 'ok'}
                  note={`${b.totals.missingOpen} missing items open, ${b.totals.awaitingStore} store counts waiting`}
                />
              </section>
              {b.todo.length > 0 && (
                <section className="panel" data-close-out-todo>
                  <div className="panel-head">
                    <h2>Contract end: to do</h2>
                  </div>
                  <div className="list">
                    {b.todo.map((t, i) => (
                      <div key={`${t.title}-${i}`} className="list-item">
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            <Chip tone={t.tone === 'crit' ? 'crit' : 'warn'}>{t.tag}</Chip> {t.title}
                          </div>
                          <div className="small muted">{t.detail}</div>
                        </div>
                        <button
                          className="btn btn-sm"
                          onClick={() => {
                            if (t.go.companyId) setCompanyId(t.go.companyId);
                            setSiteId(t.go.siteId ?? null);
                            setMode('fittings');
                          }}
                        >
                          Open
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <section className="panel">
                <div className="panel-head">
                  <h2>Sites</h2>
                  <Chip tone="neutral">
                    Supplies over {b.rule.value.overUsePct}% or under {b.rule.value.underUsePct}% of budget are flagged
                  </Chip>
                </div>
                {/* P107: the sites as a data table: find a site or company; filter by company and what needs a look;
                    each row keeps its cleaning, guard and fittings chips and its Fittings button. */}
                <div className="panel-body">
                  <DataTable
                    label="Sites"
                    stateKey="sitestock.sites"
                    rows={b.rows}
                    rowKey={(r) => r.siteId}
                    searchPlaceholder="Find a site or company"
                    empty={<div className="empty">Nothing to show.</div>}
                    // P107b: View opens every column read only (the board has no site card of its own); Fittings stays
                    // the row's own action (the OM edits the plan there). Ticks, Export; Add fittings and Import
                    // fittings for the people the page head showed them to. No Delete: a site's stock row is a summary.
                    details
                    selectable
                    exportName="site-stock"
                    onAdd={mayAddFittings ? () => setMode('fittings') : undefined}
                    addLabel="Add fittings"
                    importKind={mayAddFittings ? 'siteKitItem' : undefined}
                    importLabel="Import fittings"
                    actions={(r) => [
                      {
                        label: 'Fittings',
                        onClick: () => {
                          setCompanyId(r.companyId);
                          setSiteId(r.siteId);
                          setMode('fittings');
                        },
                      },
                    ]}
                    columns={[
                      {
                        id: 'site',
                        label: 'Site',
                        value: (r) => r.siteName,
                        phone: 'title',
                        render: (r) => <span style={{ fontWeight: 600 }}>{r.siteName}</span>,
                      },
                      { id: 'company', label: 'Company', value: (r) => r.companyName, phone: 'sub' },
                      {
                        id: 'cleaning',
                        label: 'Cleaning',
                        value: (r) => r.cleaning?.flagged.length ?? null,
                        exportValue: (r) =>
                          r.cleaning
                            ? [
                                ...r.cleaning.flagged.map(
                                  (f) =>
                                    `${f.name}: ${f.flags.map((x) => x.replace('_', ' ')).join(', ')}${f.usePct != null ? ` (${f.usePct}%)` : ''}`,
                                ),
                                ...r.cleaning.equipmentShort.map(
                                  (e) => `${e.name}: ${e.working ?? '–'} of ${e.required} working${e.broken ? `, ${e.broken} broken` : ''}`,
                                ),
                                ...(r.cleaning.pendingDeliveries ? [`${r.cleaning.pendingDeliveries} deliveries not yet received`] : []),
                                `Last check ${r.cleaning.lastCheck ?? 'none'}`,
                              ].join('; ')
                            : '',
                        sort: 'number',
                        align: 'left',
                        render: (r) =>
                          r.cleaning ? (
                            <div className="row small" style={{ gap: 4, flexWrap: 'wrap' }}>
                              {r.cleaning.flagged.map((f) => (
                                <Chip
                                  key={f.name}
                                  tone={
                                    f.flags.includes('over_use') || f.flags.includes('short_delivery')
                                      ? 'crit'
                                      : f.flags.includes('no_check')
                                        ? 'unknown'
                                        : 'warn'
                                  }
                                >
                                  {f.name}: {f.flags.map((x) => x.replace('_', ' ')).join(', ')}
                                  {f.usePct != null ? ` (${f.usePct}%)` : ''}
                                </Chip>
                              ))}
                              {r.cleaning.equipmentShort.map((e) => (
                                <Chip key={e.name} tone="warn">
                                  {e.name}: {e.working ?? '–'}/{e.required} working
                                  {e.broken ? `, ${e.broken} broken` : ''}
                                </Chip>
                              ))}
                              {r.cleaning.pendingDeliveries > 0 && (
                                <Chip tone="info">{r.cleaning.pendingDeliveries} deliveries not yet received</Chip>
                              )}
                              <span className="muted">Last check {r.cleaning.lastCheck ? dateLabel(r.cleaning.lastCheck) : 'none'}</span>
                            </div>
                          ) : (
                            '–'
                          ),
                      },
                      {
                        id: 'guards',
                        label: 'Guards',
                        value: (r) => r.security?.guards ?? null,
                        exportValue: (r) =>
                          r.security
                            ? [
                                `${r.security.guards} guards`,
                                ...(r.security.noUniform.length ? [`${r.security.noUniform.length} with no uniform on record`] : []),
                                ...(r.security.unconfirmed ? [`${r.security.unconfirmed} not confirmed by the guard`] : []),
                                ...(r.security.disputed ? [`${r.security.disputed} disputed`] : []),
                                ...(r.security.lostWaiting ? [`${r.security.lostWaiting} lost or damaged waiting`] : []),
                                ...r.security.held.map((h) => `${h.qty} x ${h.name}`),
                              ].join('; ')
                            : '',
                        sort: 'number',
                        align: 'left',
                        render: (r) =>
                          r.security ? (
                            <div className="row small" style={{ gap: 4, flexWrap: 'wrap' }}>
                              <span className="label">Guards ({r.security.guards})</span>
                              {r.security.noUniform.length > 0 && (
                                <Chip tone="crit" title={r.security.noUniform.map((p) => p.name).join(', ')}>
                                  {r.security.noUniform.length} with no uniform on record
                                </Chip>
                              )}
                              {r.security.unconfirmed > 0 && <Chip tone="warn">{r.security.unconfirmed} not confirmed by the guard</Chip>}
                              {r.security.disputed > 0 && <Chip tone="warn">{r.security.disputed} disputed</Chip>}
                              {r.security.lostWaiting > 0 && <Chip tone="warn">{r.security.lostWaiting} lost or damaged waiting</Chip>}
                              {r.security.held.slice(0, 5).map((h) => (
                                <Chip key={h.kind + h.name} tone="neutral">
                                  {h.qty} × {h.name}
                                </Chip>
                              ))}
                            </div>
                          ) : (
                            '–'
                          ),
                      },
                      {
                        id: 'fittings',
                        label: 'Fittings',
                        value: (r) => r.fittings?.items.length ?? null,
                        exportValue: (r) =>
                          r.fittings
                            ? [
                                ...r.fittings.items.map(
                                  (i) =>
                                    `${i.name}: ${i.working ?? 'not recorded'} of ${i.required}${i.broken ? `, ${i.broken} broken` : ''}`,
                                ),
                                ...(r.fittings.checkDue ? ['Monthly check due'] : []),
                                ...(r.fittings.notRecovered ? [`${r.fittings.notRecovered} not recovered`] : []),
                                ...(r.fittings.awaitingStore ? ['Store count waiting'] : []),
                                ...r.fittings.missingOpen.map(
                                  (m) =>
                                    `Missing since ${m.date}: ${m.qty} ${m.name}${m.explained ? ` (OM: ${m.explained})` : ' (not explained)'}`,
                                ),
                              ].join('; ') || 'All in place'
                            : '',
                        sort: 'number',
                        align: 'left',
                        render: (r) =>
                          r.fittings ? (
                            <div className="row small" style={{ gap: 4, flexWrap: 'wrap' }}>
                              {r.fittings.items.map((i) => (
                                <Chip key={i.name} tone={i.working == null ? 'unknown' : 'warn'}>
                                  {i.name}: {i.working ?? 'not recorded'}/{i.required}
                                  {i.broken ? `, ${i.broken} broken` : ''}
                                </Chip>
                              ))}
                              {r.fittings.checkDue && <Chip tone="warn">Monthly check due</Chip>}
                              {r.fittings.notRecovered > 0 && <Chip tone="crit">{r.fittings.notRecovered} not recovered</Chip>}
                              {r.fittings.awaitingStore > 0 && <Chip tone="warn">Store count waiting</Chip>}
                              {r.fittings.missingOpen.map((m) => (
                                <Chip key={`${m.date}-${m.name}`} tone="crit">
                                  Missing since {m.date}: {m.qty} {m.name}
                                  {m.explained ? ` (OM: ${m.explained})` : ' (not explained)'}
                                </Chip>
                              ))}
                              {!r.fittings.items.length && !r.fittings.checkDue && <Chip tone="ok">All in place</Chip>}
                            </div>
                          ) : (
                            '–'
                          ),
                      },
                    ]}
                    filters={[
                      { id: 'company', label: 'Company', value: (r) => r.companyName },
                      {
                        id: 'needs',
                        label: 'Show',
                        value: (r) => [
                          ...(r.cleaning && (r.cleaning.flagged.length || r.cleaning.equipmentShort.length) ? ['cleaning'] : []),
                          ...(r.security && r.security.noUniform.length ? ['uniform'] : []),
                          ...(r.fittings && (r.fittings.items.length || r.fittings.checkDue || r.fittings.notRecovered)
                            ? ['fittings']
                            : []),
                        ],
                        options: [
                          { value: 'cleaning', label: 'Cleaning stock flags' },
                          { value: 'uniform', label: 'Guards with no uniform on record' },
                          { value: 'fittings', label: 'Fittings short or broken' },
                        ],
                      },
                    ]}
                  />
                </div>
              </section>
            </>
          )}
        </>
      )}
      {mode === 'fittings' && <FittingsPicker siteId={siteId} setSiteId={setSiteId} today={dateOf(me.now)} />}
    </div>
  );
}

function FittingsPicker({ siteId, setSiteId, today }: { siteId: string | null; setSiteId: (s: string) => void; today: string }) {
  const { companyId } = useApp();
  const sites = useLoad(() => api.sites(companyId), [companyId]);
  useEffect(() => {
    if (!siteId && sites.data?.length) setSiteId(sites.data[0].site.id);
  }, [sites.data, siteId, setSiteId]);
  return (
    <>
      <div className="row">
        <Named label="Site">
          <Select
            className="select"
            aria-label="Site"
            value={siteId ?? ''}
            onChange={(e) => setSiteId(e.target.value)}
            style={{ maxWidth: 380 }}
          >
            {siteId && !sites.data?.some((s) => s.site.id === siteId) && <option value={siteId}>{siteId}</option>}
            {sites.data?.map((s) => (
              <option key={s.site.id} value={s.site.id}>
                {s.site.code} · {s.site.name}
              </option>
            ))}
          </Select>
        </Named>
      </div>
      {siteId && <Fittings siteId={siteId} today={today} />}
    </>
  );
}

const CATS = Object.keys(SITE_KIT_CATEGORY_LABEL) as SiteKitCategory[];
const OWNERS = Object.keys(SITE_KIT_OWNER_LABEL) as SiteKitOwner[];

function Fittings({ siteId, today }: { siteId: string; today: string }) {
  const { me } = useApp();
  const k = useLoad(() => api.siteKit(siteId), [siteId]);
  const [items, setItems] = useState<SiteKitItem[]>([]);
  const [rec, setRec] = useState<null | 'install' | 'check'>(null);
  const act = useAction();
  useEffect(() => setItems(k.data?.kit?.items ?? []), [k.data?.kit?.version, siteId]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = k.data;
  if (k.error) return <ErrorNotice error={k.error} />;
  if (!d) return <Loading what="fittings" />;
  const manage = d.access === 'manage';
  const dirty = JSON.stringify(items) !== JSON.stringify(d.kit?.items ?? []);
  const set = (i: number, p: Partial<SiteKitItem>) => setItems(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const addItem = () => {
    let n = items.length + 1;
    while (items.some((x) => x.id === `item-${n}`)) n++;
    setItems([
      ...items,
      {
        id: `item-${n}`,
        name: 'New item',
        category: 'furniture',
        required: 1,
        owner: 'company',
        note: '',
        atEnd: 'take_back',
        handOverRef: '',
      },
    ]);
  };
  const mgmt =
    me.user.role === 'director' || (me.user.role === 'pwvsb_officer' && (me.user.opsTier === 'coo' || me.user.opsTier === 'ceo'));
  return (
    <>
      <section className="panel">
        <div className="panel-head">
          <h2>Fittings plan: {d.site.name}</h2>
          <div className="row">
            {manage && (
              <button className="btn btn-primary btn-sm" onClick={addItem}>
                <PlusIcon size={14} weight="bold" aria-hidden="true" /> Add an item
              </button>
            )}
            <Chip tone={manage ? 'info' : 'neutral'}>{manage ? 'You manage this site' : 'View only'}</Chip>
            {d.status?.checkDue && <Chip tone="warn">Monthly check due</Chip>}
            {d.status?.lastRecord && <Chip tone="neutral">Last record {dateLabel(d.status.lastRecord)}</Chip>}
          </div>
        </div>
        <div className="table-wrap" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Kind</th>
                <th>Needed</th>
                <th>Owner</th>
                <th>In place / working</th>
                <th>At contract end</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, i) => {
                const st = d.status?.items.find((x) => x.item.id === it.id);
                return (
                  <tr key={it.id}>
                    <td>
                      <input
                        className="input"
                        disabled={!manage}
                        value={it.name}
                        onChange={(e) => set(i, { name: e.target.value })}
                        aria-label="Item name"
                      />
                    </td>
                    <td>
                      <Select
                        className="select"
                        disabled={!manage}
                        value={it.category}
                        onChange={(e) => set(i, { category: e.target.value as SiteKitCategory })}
                      >
                        {CATS.map((c) => (
                          <option key={c} value={c}>
                            {SITE_KIT_CATEGORY_LABEL[c]}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td>
                      <input
                        className="input"
                        type="number"
                        min={0}
                        disabled={!manage}
                        value={it.required}
                        onChange={(e) => set(i, { required: Number(e.target.value) })}
                        style={{ width: 70 }}
                        aria-label={`${it.name} needed`}
                      />
                    </td>
                    <td>
                      <Select
                        className="select"
                        disabled={!manage}
                        value={it.owner}
                        onChange={(e) => set(i, { owner: e.target.value as SiteKitOwner })}
                      >
                        {OWNERS.map((o) => (
                          <option key={o} value={o}>
                            {SITE_KIT_OWNER_LABEL[o]}
                          </option>
                        ))}
                      </Select>
                    </td>
                    <td>
                      {st?.inPlace == null ? (
                        <Chip tone="unknown">Not recorded</Chip>
                      ) : (
                        <Chip tone={(st.short ?? 0) > 0 || (st.broken ?? 0) > 0 ? 'warn' : 'ok'}>
                          {st.working}/{st.inPlace} working{st.broken ? `, ${st.broken} broken` : ''}
                        </Chip>
                      )}
                    </td>
                    <td>
                      <select
                        className="select"
                        disabled={!manage || it.owner === 'client'}
                        value={it.atEnd ?? 'take_back'}
                        onChange={(e) => set(i, { atEnd: e.target.value as 'take_back' | 'hand_over' })}
                      >
                        <option value="take_back">Take back</option>
                        <option value="hand_over">Hand over (contract says)</option>
                      </select>
                      {it.atEnd === 'hand_over' && (
                        <input
                          className="input"
                          disabled={!manage}
                          placeholder="Contract clause"
                          value={it.handOverRef ?? ''}
                          onChange={(e) => set(i, { handOverRef: e.target.value })}
                          aria-label="Contract clause"
                        />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!items.length && <div className="empty">No fittings planned for this site.</div>}
        {manage && (
          <div className="panel-body row">
            <button className="btn btn-sm" onClick={addItem}>
              Add an item
            </button>
            <button
              className="btn btn-sm"
              title="Adds the equipment a KPM guard contract asks for; change the numbers to the site's shifts"
              onClick={() => {
                const raw = window.prompt('Most guards on any one shift at this site?', '1');
                if (raw == null) return;
                const m = Math.max(1, Number(raw) || 1);
                const add = kpmGuardKit(m, m * 2).filter((x) => !items.some((y) => y.id === x.id));
                setItems([...items, ...add]);
              }}
            >
              Add KPM guard equipment
            </button>
            <button
              className="btn btn-primary btn-sm"
              disabled={!dirty || act.busy}
              onClick={() => act.run(() => api.saveSiteKit(siteId, items, d.kit?.version ?? null), 'Fittings plan saved.')}
            >
              Save plan
            </button>
            <button className="btn btn-sm" disabled={!d.kit || dirty} onClick={() => setRec('install')}>
              Record install
            </button>
            <button className="btn btn-sm" disabled={!d.kit || dirty} onClick={() => setRec('check')}>
              Record monthly check
            </button>
          </div>
        )}
        <ErrorNotice error={act.error} />
      </section>
      {d.kit && d.kit.records.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h2>Records</h2>
          </div>
          <div className="list">
            {[...d.kit.records]
              .reverse()
              .slice(0, 12)
              .map((r) => (
                <div key={r.id} className="list-item">
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {r.kind === 'install' ? 'Install' : r.kind === 'check' ? 'Monthly check' : 'Contract end'} · {dateLabel(r.date)}
                    </div>
                    <div className="small muted">
                      By {r.by}
                      {r.note ? ` · ${r.note}` : ''}
                    </div>
                  </div>
                  <Chip tone="neutral">{r.lines.length} lines</Chip>
                </div>
              ))}
          </div>
        </section>
      )}
      <CloseOut siteId={siteId} today={today} manage={manage} mgmt={mgmt} />
      {rec && d.kit && (
        <KitRecordDrawer
          siteId={siteId}
          kind={rec}
          items={d.kit.items}
          version={d.kit.version}
          today={today}
          onClose={() => setRec(null)}
        />
      )}
    </>
  );
}

function KitRecordDrawer({
  siteId,
  kind,
  items,
  version,
  today,
  onClose,
}: {
  siteId: string;
  kind: 'install' | 'check';
  items: SiteKitItem[];
  version: number;
  today: string;
  onClose: () => void;
}) {
  const [vals, setVals] = useState<Record<string, { inPlace: string; broken: string }>>({});
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<CleaningProofInput | null>(null);
  const act = useAction();
  const lines = items
    .filter((i) => kind === 'check' || vals[i.id]?.inPlace?.trim())
    .map((i) => ({ itemId: i.id, inPlace: Number(vals[i.id]?.inPlace || 0), broken: Number(vals[i.id]?.broken || 0) }));
  return (
    <Drawer title={kind === 'install' ? 'Record install' : 'Monthly check'} onClose={onClose}>
      <div style={{ display: 'grid', gap: 10 }}>
        {kind === 'check' && <div className="small muted">A check counts every item on the list (0 if none).</div>}
        {items.map((i) => (
          <div key={i.id} className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
            <span>{i.name}</span>
            <span className="row" style={{ flexWrap: 'nowrap' }}>
              <Named label={`${i.name} in place`}>
                <input
                  className="input"
                  type="number"
                  min={0}
                  placeholder="in place"
                  value={vals[i.id]?.inPlace ?? ''}
                  onChange={(e) => setVals({ ...vals, [i.id]: { broken: vals[i.id]?.broken ?? '', inPlace: e.target.value } })}
                  style={{ width: 80 }}
                  aria-label={`${i.name} in place`}
                />
              </Named>
              <Named label={`${i.name} broken`}>
                <input
                  className="input"
                  type="number"
                  min={0}
                  placeholder="broken"
                  value={vals[i.id]?.broken ?? ''}
                  onChange={(e) => setVals({ ...vals, [i.id]: { inPlace: vals[i.id]?.inPlace ?? '', broken: e.target.value } })}
                  style={{ width: 80 }}
                  aria-label={`${i.name} broken`}
                />
              </Named>
            </span>
          </div>
        ))}
        <TimeMarkedPhoto date={today} value={proof} onChange={setProof} />
        <label className="field">
          <span className="label">Note</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-primary"
          disabled={act.busy || !proof || !lines.length}
          onClick={async () => {
            const r = await act.run(
              () => api.recordSiteKit(siteId, { kind, date: today, lines, note, proof: proof! }, version),
              'Recorded.',
            );
            if (r) onClose();
          }}
        >
          Save
        </button>
      </div>
    </Drawer>
  );
}

function CloseOut({ siteId, today, manage, mgmt }: { siteId: string; today: string; manage: boolean; mgmt: boolean }) {
  const c = useLoad(() => api.closeOutList(siteId), [siteId]);
  const [open, setOpen] = useState(false);
  const [gift, setGift] = useState<{ ref: string; name: string } | null>(null);
  const [count, setCount] = useState<string | null>(null);
  const [sort, setSort] = useState<string | null>(null);
  const [settle, setSettle] = useState<{
    recordId: string;
    itemId: string;
    name: string;
    action: 'explain' | 'recovered' | 'write_off';
  } | null>(null);
  const d = c.data;
  if (c.error) return <ErrorNotice error={c.error} />;
  if (!d || !d.lines.length) return null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Contract end: take everything back</h2>
        {d.closed && (
          <Chip tone={d.notRecovered ? 'crit' : 'ok'}>{d.notRecovered ? `${d.notRecovered} not recovered` : 'All recovered'}</Chip>
        )}
      </div>
      <div className="small muted panel-body">
        Every item comes back unless the contract hands it over, or the COO or CEO approves giving it with a reason.
        {d.endedOn && !d.closed
          ? ` The contract ended on ${d.endedOn}: the OM records the take back within ${d.rule.value.omDays} days, then it goes to the ${'Operations Director or OGM'}, and to the COO after ${d.rule.value.cooAfterDays} days.`
          : ''}
      </div>
      <div className="table-wrap" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th>In place</th>
              <th>May hand over</th>
              <th>Back / handed over</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.ref}>
                <td>
                  {l.name}
                  <div className="small muted">
                    {l.atEnd === 'hand_over'
                      ? `Contract: ${l.handOverRef}`
                      : l.gift
                        ? `Approved by ${l.gift.by}: ${l.gift.reason}`
                        : 'Take back'}
                  </div>
                </td>
                <td className="mono">{l.inPlace}</td>
                <td className="mono">{l.mayGive}</td>
                <td className="mono">
                  {l.takenBack} / {l.handedOver}
                  {l.notRecovered ? <Chip tone="crit">{l.notRecovered} missing</Chip> : null}
                </td>
                <td>
                  {mgmt && l.atEnd !== 'hand_over' && (
                    <button className="btn btn-sm btn-decide-yes" onClick={() => setGift({ ref: l.ref, name: l.name })}>
                      Approve giving
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {manage && (
        <div className="panel-body">
          <button className="btn btn-sm" onClick={() => setOpen(true)}>
            Record take back at contract end
          </button>
        </div>
      )}
      {d.takeBacks.map((t) => (
        <div key={t.id} className="panel-body" data-take-back={t.id}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <strong>
              Take back of {t.date} by {t.by}
            </strong>
            {t.received && t.sorted ? (
              <Chip tone="ok">
                Sorted ({t.sorted.by}): {t.sorted.toStock} back in stock
                {t.sorted.out ? `, ${t.sorted.out} to gift or destroy (disposal case)` : ''}
              </Chip>
            ) : t.received && d.canReceive && t.receivedLines.length > 0 ? (
              <button className="btn btn-sm btn-primary" data-anchor="take-back-sort" onClick={() => setSort(t.id)}>
                Check usability and sort
              </button>
            ) : null}
            {t.received ? (
              <Chip tone="ok">Store counted ({t.received.by})</Chip>
            ) : d.canReceive ? (
              <button className="btn btn-sm btn-primary" onClick={() => setCount(t.id)}>
                Count what arrived at the store
              </button>
            ) : (
              <Chip tone="warn">Waiting for the store's count</Chip>
            )}
          </div>
          {t.missing.length > 0 && (
            <div className="table-wrap" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    <th>Not back</th>
                    <th>How many</th>
                    <th>What happened</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {t.missing.map((m) => (
                    <tr key={m.itemId}>
                      <td>{m.name}</td>
                      <td className="mono">{m.qty}</td>
                      <td className="small">
                        {m.explained ? `${m.explained.note} (${m.explained.by})` : <span className="muted">Not explained yet</span>}
                        {m.closed && (
                          <div>
                            <Chip tone={m.closed.how === 'recovered' ? 'ok' : 'warn'}>
                              {m.closed.how === 'recovered' ? 'Recovered' : 'Written off'}
                            </Chip>{' '}
                            {m.closed.note} ({m.closed.by})
                          </div>
                        )}
                      </td>
                      <td>
                        {!m.closed && manage && !m.explained && (
                          <button
                            className="btn btn-sm"
                            onClick={() => setSettle({ recordId: t.id, itemId: m.itemId, name: m.name, action: 'explain' })}
                          >
                            Explain
                          </button>
                        )}
                        {!m.closed && manage && (
                          <button
                            className="btn btn-sm"
                            onClick={() => setSettle({ recordId: t.id, itemId: m.itemId, name: m.name, action: 'recovered' })}
                          >
                            Recovered
                          </button>
                        )}
                        {!m.closed && d.canWriteOff && m.explained && (
                          <button
                            data-no-confirm=""
                            className="btn btn-sm btn-decide-no"
                            onClick={() => setSettle({ recordId: t.id, itemId: m.itemId, name: m.name, action: 'write_off' })}
                          >
                            Write off
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
      {open && <TakeBackDrawer siteId={siteId} lines={d.lines} today={today} onClose={() => setOpen(false)} />}
      {count && <StoreCountDrawer siteId={siteId} recordId={count} lines={d.lines} onClose={() => setCount(null)} />}
      {sort && (
        <SortTakeBackDrawer
          siteId={siteId}
          recordId={sort}
          lines={d.takeBacks.find((x) => x.id === sort)?.receivedLines ?? []}
          storeItems={d.storeItems}
          onClose={() => setSort(null)}
        />
      )}
      {settle && <SettleMissingDrawer siteId={siteId} today={today} item={settle} onClose={() => setSettle(null)} />}
      {gift && <GiftDrawer siteId={siteId} item={gift} onClose={() => setGift(null)} />}
    </section>
  );
}

/** The storekeeper's count of what arrived at the store (audit fix 1, Fauzan, 1 Dec 2026). */
function StoreCountDrawer({
  siteId,
  recordId,
  lines,
  onClose,
}: {
  siteId: string;
  recordId: string;
  lines: { ref: string; name: string; takenBack: number }[];
  onClose: () => void;
}) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const act = useAction();
  const done = lines.every((l) => (vals[l.ref] ?? '').trim() !== '');
  return (
    <Drawer title="Count what arrived at the store" sub="Count every line, including zero" onClose={onClose}>
      <div style={{ display: 'grid', gap: 10 }}>
        {lines.map((l) => (
          <div key={l.ref} className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
            <span>
              {l.name} <span className="small muted">(OM says {l.takenBack} back)</span>
            </span>
            <Named label={`${l.name} received`}>
              <input
                className="input"
                type="number"
                min={0}
                value={vals[l.ref] ?? ''}
                onChange={(e) => setVals({ ...vals, [l.ref]: e.target.value })}
                style={{ width: 80 }}
                aria-label={`${l.name} received`}
              />
            </Named>
          </div>
        ))}
        <label className="field">
          <span className="label">Note</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-primary"
          disabled={act.busy || !done}
          onClick={async () => {
            const r = await act.run(
              () =>
                api.confirmTakeBackReceipt(siteId, recordId, {
                  lines: lines.map((l) => ({ ref: l.ref, received: Number(vals[l.ref]) })),
                  note,
                }),
              'Store count saved.',
            );
            if (r) onClose();
          }}
        >
          Save the count
        </button>
      </div>
    </Drawer>
  );
}

/**
 * Returned kit (Fauzan, 3 Dec 2026): the store confirms how many of each line are usable and chooses gift or destroy.
 * A line with no choice goes straight back into store stock (usable only); gift and destroy open one disposal case.
 */
function SortTakeBackDrawer({
  siteId,
  recordId,
  lines,
  storeItems,
  onClose,
}: {
  siteId: string;
  recordId: string;
  lines: { ref: string; name: string; received: number; stockItemId: string | null }[];
  storeItems: { id: string; name: string }[];
  onClose: () => void;
}) {
  const [vals, setVals] = useState<
    Record<string, { usable: string; choice: '' | 'gift' | 'destroy'; giftTo: string; stockItemId: string }>
  >(() =>
    Object.fromEntries(
      lines.map((l) => [l.ref, { usable: String(l.received), choice: '' as const, giftTo: '', stockItemId: l.stockItemId ?? '' }]),
    ),
  );
  const [note, setNote] = useState('');
  const act = useAction();
  const set = (ref: string, patch: Partial<(typeof vals)[string]>) => setVals({ ...vals, [ref]: { ...vals[ref], ...patch } });
  return (
    <Drawer
      title="Check usability and sort"
      sub="No choice: it goes back into store stock. Not usable: choose gift or destroy."
      onClose={onClose}
    >
      <div style={{ display: 'grid', gap: 12 }}>
        {lines.map((l) => {
          const v = vals[l.ref];
          const notUsable = Math.max(0, l.received - (Number(v.usable) || 0));
          return (
            <div key={l.ref} className="card" style={{ display: 'grid', gap: 6 }}>
              <strong>
                {l.name} <span className="small muted">({l.received} arrived)</span>
              </strong>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <Named label={`${l.name} usable`}>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={l.received}
                    style={{ width: 80 }}
                    aria-label={`${l.name} usable`}
                    value={v.usable}
                    onChange={(e) => set(l.ref, { usable: e.target.value })}
                  />
                </Named>
                <span className="small muted">{notUsable} not usable</span>
                <Named label={`${l.name} choice`}>
                  <select
                    className="input"
                    aria-label={`${l.name} choice`}
                    value={v.choice}
                    onChange={(e) => set(l.ref, { choice: e.target.value as '' | 'gift' | 'destroy' })}
                  >
                    <option value="">Back into store stock</option>
                    <option value="gift">Gift</option>
                    <option value="destroy">Destroy</option>
                  </select>
                </Named>
                {v.choice === 'gift' && (
                  <Named label={`${l.name} given to`}>
                    <input
                      className="input"
                      aria-label={`${l.name} given to`}
                      placeholder="Given to"
                      value={v.giftTo}
                      onChange={(e) => set(l.ref, { giftTo: e.target.value })}
                    />
                  </Named>
                )}
                {!v.choice && (
                  <Named label={`${l.name} store item`}>
                    <select
                      className="input"
                      aria-label={`${l.name} store item`}
                      value={v.stockItemId}
                      onChange={(e) => set(l.ref, { stockItemId: e.target.value })}
                    >
                      <option value="">Choose the store item</option>
                      {storeItems.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                    </select>
                  </Named>
                )}
              </div>
              {!v.choice && notUsable > 0 && (
                <span className="small" data-tone="warn">
                  Only usable items go back into stock: choose gift or destroy for this line.
                </span>
              )}
            </div>
          );
        })}
        <label className="field">
          <span className="label">Note</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-primary"
          disabled={act.busy}
          onClick={async () => {
            const r = await act.run(
              () =>
                api.sortTakeBack(siteId, recordId, {
                  lines: lines.map((l) => ({
                    ref: l.ref,
                    usable: Number(vals[l.ref].usable),
                    choice: vals[l.ref].choice || null,
                    giftTo: vals[l.ref].giftTo,
                    stockItemId: vals[l.ref].stockItemId || null,
                  })),
                  note,
                }),
              'Sorted. Stock updated; gift and destroy lines are in a disposal case.',
            );
            if (r) onClose();
          }}
        >
          Save the sorting
        </button>
      </div>
    </Drawer>
  );
}

function SettleMissingDrawer({
  siteId,
  today,
  item,
  onClose,
}: {
  siteId: string;
  today: string;
  item: { recordId: string; itemId: string; name: string; action: 'explain' | 'recovered' | 'write_off' };
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<CleaningProofInput | null>(null);
  const act = useAction();
  const title =
    item.action === 'explain' ? 'Explain the missing item' : item.action === 'recovered' ? 'Record it recovered' : 'Write it off';
  const label =
    item.action === 'explain' ? 'What happened to it' : item.action === 'recovered' ? 'How it was recovered' : 'Reason for the write-off';
  return (
    <Drawer title={title} sub={item.name} onClose={onClose}>
      <div style={{ display: 'grid', gap: 10 }}>
        <label className="field">
          <span className="label">{label} (required)</span>
          <textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {item.action === 'recovered' && (
          <TimeMarkedPhoto date={today} value={proof} onChange={setProof} label="Time-marked photo of the item back at the store" />
        )}
        <ErrorNotice error={act.error} />
        <button
          className={`btn btn-primary${item.action === 'write_off' ? ' btn-decide-no' : ''}`}
          disabled={act.busy || !note.trim() || (item.action === 'recovered' && !proof)}
          onClick={async () => {
            const r = await act.run(
              () => api.settleMissing(siteId, item.recordId, item.itemId, { action: item.action, note, proof }),
              'Saved.',
            );
            if (r) onClose();
          }}
        >
          Save
        </button>
      </div>
    </Drawer>
  );
}

function GiftDrawer({ siteId, item, onClose }: { siteId: string; item: { ref: string; name: string }; onClose: () => void }) {
  const [qty, setQty] = useState('1');
  const [reason, setReason] = useState('');
  const act = useAction();
  return (
    <Drawer title="Approve giving to the client" sub={item.name} onClose={onClose}>
      <div style={{ display: 'grid', gap: 10 }}>
        <label className="field">
          <span className="label">How many</span>
          <input className="input" type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Reason (required)</span>
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-primary btn-decide-yes"
          disabled={act.busy || !reason.trim()}
          onClick={async () => {
            const r = await act.run(
              () => api.approveSiteGift(siteId, { ref: item.ref, qty: Number(qty), reason }),
              'Approved. The OM may hand it over at contract end.',
            );
            if (r) onClose();
          }}
        >
          Approve
        </button>
      </div>
    </Drawer>
  );
}

function TakeBackDrawer({
  siteId,
  lines,
  today,
  onClose,
}: {
  siteId: string;
  lines: { ref: string; name: string; inPlace: number; mayGive: number; handedOver: number }[];
  today: string;
  onClose: () => void;
}) {
  const [vals, setVals] = useState<Record<string, { back: string; given: string }>>({});
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<CleaningProofInput | null>(null);
  const act = useAction();
  const out = lines
    .filter((l) => vals[l.ref]?.back?.trim() || vals[l.ref]?.given?.trim())
    .map((l) => ({ ref: l.ref, takenBack: Number(vals[l.ref]?.back || 0), handedOver: Number(vals[l.ref]?.given || 0) }));
  return (
    <Drawer title="Take back at contract end" onClose={onClose}>
      <div style={{ display: 'grid', gap: 10 }}>
        {lines.map((l) => (
          <div key={l.ref} className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
            <span>
              {l.name} <span className="small muted">({l.inPlace} in place)</span>
            </span>
            <span className="row" style={{ flexWrap: 'nowrap' }}>
              <Named label={`${l.name} taken back`}>
                <input
                  className="input"
                  type="number"
                  min={0}
                  placeholder="back"
                  value={vals[l.ref]?.back ?? ''}
                  onChange={(e) => setVals({ ...vals, [l.ref]: { given: vals[l.ref]?.given ?? '', back: e.target.value } })}
                  style={{ width: 70 }}
                  aria-label={`${l.name} taken back`}
                />
              </Named>
              <Named label={`${l.name} handed over`}>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={l.mayGive - l.handedOver}
                  disabled={l.mayGive - l.handedOver <= 0}
                  placeholder="given"
                  value={vals[l.ref]?.given ?? ''}
                  onChange={(e) => setVals({ ...vals, [l.ref]: { back: vals[l.ref]?.back ?? '', given: e.target.value } })}
                  style={{ width: 70 }}
                  aria-label={`${l.name} handed over`}
                />
              </Named>
            </span>
          </div>
        ))}
        <TimeMarkedPhoto date={today} value={proof} onChange={setProof} label="Time-marked photo of the items collected" />
        <label className="field">
          <span className="label">Note</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-primary"
          disabled={act.busy || !proof || !out.length}
          onClick={async () => {
            const r = await act.run(
              () => api.recordTakeBack(siteId, { date: today, lines: out, note, proof: proof! }),
              'Take back recorded.',
            );
            if (r) onClose();
          }}
        >
          Save
        </button>
      </div>
    </Drawer>
  );
}

// ---------- Guard and patrolling officer duty plans ----------

export function DutyView({ openSiteId }: { openSiteId?: string } = {}) {
  const { me, companyId } = useApp();
  const today = dateOf(me.now);
  const [date, setDate] = useState(today);
  // P121: '#duty/posts' or '#duty/routes' opens that part (links from the SOP guide).
  const [mode, setMode] = useRouteTab<'posts' | 'routes' | 'proposal'>('posts', ['posts', 'routes', 'proposal']);
  const [siteId, setSiteId] = useState(openSiteId ?? '');
  const [officerId, setOfficerId] = useState('');
  // Guard duty plans list only sites with security; cleaning-only sites are planned in Cleaning plans (12 Dec 2026).
  const sites = useLoad(() => api.sites(companyId).then((l) => l.filter((r) => siteHasGuards(r.site))), [companyId]);
  const officers = useLoad(() => api.dutyOfficers(), []);
  useEffect(() => {
    if (!siteId && sites.data?.length) setSiteId(sites.data[0].site.id);
  }, [sites.data, siteId]);
  useEffect(() => {
    if (!officerId && officers.data?.length) setOfficerId(officers.data[0].id);
  }, [officers.data, officerId]);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Guard duty plans</h1>
          <p>
            Minute-by-minute duties for each post from the monthly roster, and each patrolling officer's daily route. Prima plans and
            publishes; each guard marks every duty done on their own phone, and you see done, late and missed here.
          </p>
        </div>
        <div className="row">
          <SopHelp id="ops-duty-plan" />
          <div className="seg">
            <button aria-pressed={mode === 'posts'} onClick={() => setMode('posts')}>
              Posts
            </button>
            <button aria-pressed={mode === 'routes'} onClick={() => setMode('routes')}>
              Officer routes
            </button>
            <button aria-pressed={mode === 'proposal'} onClick={() => setMode('proposal')}>
              Deployment proposal
            </button>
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
      </div>
      {mode === 'posts' && (
        <>
          <Named label="Site">
            <Select
              className="select"
              aria-label="Site"
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              style={{ maxWidth: 380 }}
            >
              {sites.data?.map((s) => (
                <option key={s.site.id} value={s.site.id}>
                  {s.site.code} · {s.site.name}
                </option>
              ))}
            </Select>
          </Named>
          {siteId && <PostPlan siteId={siteId} date={date} />}
        </>
      )}
      {mode === 'proposal' && <DeploymentProposalPanel />}
      {mode === 'routes' && (
        <>
          <ErrorNotice error={officers.error} />
          {officers.data && !officers.data.length && <div className="empty">No patrolling officers on sites you cover.</div>}
          {!!officers.data?.length && (
            <Named label="Officer">
              <Select
                className="select"
                aria-label="Officer"
                value={officerId}
                onChange={(e) => setOfficerId(e.target.value)}
                style={{ maxWidth: 380 }}
              >
                {officers.data.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} · {o.sites} sites
                  </option>
                ))}
              </Select>
            </Named>
          )}
          {officerId && <RoutePlan officerId={officerId} date={date} />}
        </>
      )}
    </div>
  );
}

type Duty = { id: string; who: string; whoName: string; kind: string; title: string; start: string; end: string; minutes: number };

type RunLine = { taskId: string; state: string; at: string | null; note: string };
const RUN_TONE: Record<string, 'ok' | 'warn' | 'crit' | 'neutral'> = {
  done: 'ok',
  late: 'warn',
  not_done: 'warn',
  missed: 'crit',
  now: 'neutral',
  to_come: 'neutral',
};
const RUN_TEXT: Record<string, string> = {
  done: 'Done',
  late: 'Done late',
  not_done: 'Not done',
  missed: 'Missed',
  now: 'Due now',
  to_come: 'To come',
};

function DutyColumns({ tasks, run }: { tasks: Duty[]; run?: RunLine[] }) {
  const runBy = new Map((run ?? []).map((r) => [r.taskId, r]));
  const by = new Map<string, Duty[]>();
  for (const t of tasks) by.set(t.who, [...(by.get(t.who) ?? []), t]);
  if (!tasks.length) return <div className="empty">Nothing planned.</div>;
  return (
    <div className="table-wrap" tabIndex={0}>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${by.size}, minmax(220px, 1fr))`, gap: 12, padding: 12 }}>
        {[...by.entries()].map(([who, list]) => (
          <div key={who}>
            <div style={{ fontWeight: 600 }}>{list[0].whoName}</div>
            <ol className="timeline" style={{ marginTop: 8 }}>
              {list.map((t) => (
                <li key={t.id}>
                  <time>
                    {hhmm(t.start)}
                    <br />
                    {hhmm(t.end)}
                  </time>
                  <div>
                    <div style={{ fontWeight: t.kind === 'patrol' || t.kind === 'visit' ? 600 : 400 }}>{t.title}</div>
                    <div className="small muted">{t.minutes} min</div>
                    {runBy.get(t.id) && (
                      <div className="row" style={{ gap: 4 }}>
                        <Chip tone={RUN_TONE[runBy.get(t.id)!.state] ?? 'neutral'}>
                          {RUN_TEXT[runBy.get(t.id)!.state] ?? runBy.get(t.id)!.state}
                        </Chip>
                        {runBy.get(t.id)!.at && <span className="small muted">at {hhmm(runBy.get(t.id)!.at!)}</span>}
                        {runBy.get(t.id)!.note && <span className="small">{runBy.get(t.id)!.note}</span>}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>
    </div>
  );
}

function PostPlan({ siteId, date }: { siteId: string; date: string }) {
  const p = useLoad(() => api.dutyPosts(siteId, date), [siteId, date]);
  const act = useAction();
  const d = p.data;
  if (p.error) return <ErrorNotice error={p.error} />;
  if (!d) return <Loading what="duty plan" />;
  const plan = d.saved ?? d.preview;
  return (
    <>
      <ContractTerms siteId={siteId} d={d} />
      <section className="panel">
        <div className="panel-head">
          <h2>{d.saved ? 'Published duty plan' : 'Preview (not published)'}</h2>
          <div className="row">
            <Chip tone="neutral">Round every {d.site.patrolEvery} min</Chip>
            {d.site.armed && <Chip tone="crit">Armed site</Chip>}
            {d.outOfDate && <Chip tone="warn">Roster changed since publishing</Chip>}
            {d.saved && <Chip tone="ok">Published by {d.saved.publishedBy}</Chip>}
            {d.access === 'manage' ? (
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy || (!!d.saved && !d.outOfDate)}
                onClick={() => act.run(() => api.publishDutyPosts(siteId, date), 'Duty plan published.')}
              >
                {d.saved ? 'Publish again' : 'Publish'}
              </button>
            ) : (
              <Chip tone="neutral">View only</Chip>
            )}
          </div>
        </div>
        <ErrorNotice error={act.error} />
        {plan.warnings.length > 0 && (
          <div className="notice" data-tone="warn">
            {plan.warnings.join(' ')}
          </div>
        )}
        {d.saved && (
          <div className="row" style={{ padding: '0 12px' }} data-testid="duty-run-totals">
            <Chip tone="ok">{d.runTotals.done} done</Chip>
            {d.runTotals.late > 0 && <Chip tone="warn">{d.runTotals.late} done late</Chip>}
            {d.runTotals.notDone > 0 && <Chip tone="warn">{d.runTotals.notDone} not done</Chip>}
            <Chip tone={d.runTotals.missed ? 'crit' : 'neutral'}>{d.runTotals.missed} missed</Chip>
            <span className="small muted">Guards mark each duty on their own phone.</span>
          </div>
        )}
        <div className="small muted" style={{ padding: '0 12px' }}>
          {d.source === 'monthly_roster'
            ? 'Made from the published monthly roster.'
            : 'Made from the shift list (no monthly roster published for this month).'}
        </div>
        <DutyColumns tasks={plan.tasks} run={d.saved ? d.run : undefined} />
      </section>
      <ReturnSpec spec={d.returnSpec} title="What the JA app (or the app in use) sends back each month" />
    </>
  );
}

type PostsView = Awaited<ReturnType<typeof api.dutyPosts>>;

/**
 * The site's contract terms (Fauzan, 4 Nov 2026, from the KPM guard contract): guards each shift needs and the rate per
 * guard-hour. The plan checks the roster against them and shows what a gap would cost under the contract's deductions.
 */
function ContractTerms({ siteId, d }: { siteId: string; d: PostsView }) {
  const t = d.terms;
  const manage = d.access === 'manage';
  const [edit, setEdit] = useState<GuardTermsInput | null>(null);
  const act = useAction();
  const start = () =>
    setEdit(
      t
        ? {
            contractRef: t.contractRef,
            ratePerGuardHour: t.ratePerGuardHour,
            shifts: t.shifts.map((x) => ({ ...x })),
            minCheckpoints: t.minCheckpoints,
            officerVisitDays: t.officerVisitDays,
            dailyReportBy: t.dailyReportBy,
            guardRules: t.guardRules ?? null,
          }
        : { contractRef: '', ratePerGuardHour: null, ...kpmGuardTerms(1), guardRules: null },
    );
  const NO_RULES: NonNullable<GuardTermsInput['guardRules']> = {
    maxAge: null,
    malaysiansOnly: false,
    csgWithinMonths: null,
    vettingWithinWorkingDays: null,
    urineTestWithinDays: null,
    maxRelatives: null,
  };
  const gr = edit?.guardRules ?? NO_RULES;
  const setGr = (patch: Partial<typeof NO_RULES>) => edit && setEdit({ ...edit, guardRules: { ...gr, ...patch } });
  const setShift = (i: number, patch: Partial<GuardTermsInput['shifts'][number]>) =>
    edit && setEdit({ ...edit, shifts: edit.shifts.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Contract terms</h2>
        <div className="row">
          {t ? <Chip tone="neutral">{t.contractRef || 'No reference'}</Chip> : <Chip tone="unknown">Not entered</Chip>}
          {manage && !edit && (
            <button className="btn btn-sm" onClick={start}>
              {t ? 'Change terms' : 'Enter the contract terms'}
            </button>
          )}
        </div>
      </div>
      {!t && !edit && (
        <div className="small muted panel-body">
          Enter the guards each shift needs and the rate per guard-hour from the client's contract, so the plan checks the roster and shows
          what a gap would cost.
        </div>
      )}
      {t && d.cover && !edit && (
        <>
          <div className="table-wrap" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>Shift</th>
                  <th>Hours</th>
                  <th>Contract needs</th>
                  <th>On the roster</th>
                  <th>If not filled</th>
                </tr>
              </thead>
              <tbody>
                {d.cover.cover.map((c) => (
                  <tr key={c.name + c.start}>
                    <td>
                      {c.name} {c.start}-{c.end}
                    </td>
                    <td className="mono">{c.hours}</td>
                    <td className="mono">{c.required}</td>
                    <td className="mono">
                      {c.rostered} {c.short > 0 ? <Chip tone="crit">{c.short} short</Chip> : <Chip tone="ok">Covered</Chip>}
                    </td>
                    <td className="mono">{c.short > 0 ? (c.deduction != null ? `≈ ${RM(c.deduction)}` : 'No rate entered') : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {d.cover.offTimes.length > 0 && (
            <div className="notice" data-tone="warn">
              Guards are rostered at {d.cover.offTimes.join(', ')}, which is not a shift time in the contract. They are not counted as
              cover. Change the roster or the terms.
            </div>
          )}
          <div className="small panel-body">
            {t.ratePerGuardHour != null
              ? `${RM(t.ratePerGuardHour)} per guard-hour · month's price ≈ ${RM(d.cover.monthlyPrice!)} · each missed clocking ≈ ${RM(d.cover.missedClockingCost!)}`
              : 'No rate per guard-hour entered.'}
            {' · '}Guard tour points: at least {t.minCheckpoints} ({d.site.checkpoints} set)
            {t.officerVisitDays ? ` · Officer visits at least every ${t.officerVisitDays} days` : ''}
            {t.dailyReportBy ? ` · Daily report to the premise administrator by ${t.dailyReportBy} next day` : ''}
          </div>
          {d.ruleClashes.length > 0 && (
            <div className="panel-body">
              <div className="label">Contract and our rules differ (our rules apply)</div>
              <div className="table-wrap" tabIndex={0}>
                <table>
                  <thead>
                    <tr>
                      <th>Topic</th>
                      <th>Our rule</th>
                      <th>Contract</th>
                      <th>What it means here</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.ruleClashes.map((c) => (
                      <tr key={c.topic}>
                        <td>
                          <Chip tone="warn">{c.topic}</Chip>
                        </td>
                        <td className="small">{c.ours}</td>
                        <td className="small">{c.contract}</td>
                        <td className="small">{c.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <details className="panel-body small">
            <summary>Contract deductions (KPM Lampiran A3, estimates only: the client decides)</summary>
            <ul>
              {d.deductionRules.map((r) => (
                <li key={r.key}>
                  {r.what}: <span className="mono">{r.formula}</span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      {edit && (
        <div className="panel-body" style={{ display: 'grid', gap: 8 }}>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <label className="field">
              <span className="label">Contract reference</span>
              <input className="input" value={edit.contractRef} onChange={(e) => setEdit({ ...edit, contractRef: e.target.value })} />
            </label>
            <label className="field">
              <span className="label">Rate per guard-hour (RM)</span>
              <input
                className="input"
                type="number"
                min={0}
                step="0.01"
                value={edit.ratePerGuardHour ?? ''}
                onChange={(e) => setEdit({ ...edit, ratePerGuardHour: e.target.value === '' ? null : Number(e.target.value) })}
                style={{ width: 120 }}
              />
            </label>
            <label className="field">
              <span className="label">Guard tour points (least)</span>
              <input
                className="input"
                type="number"
                min={0}
                value={edit.minCheckpoints}
                onChange={(e) => setEdit({ ...edit, minCheckpoints: Number(e.target.value) || 0 })}
                style={{ width: 90 }}
              />
            </label>
            <label className="field">
              <span className="label">Officer visit every (days)</span>
              <input
                className="input"
                type="number"
                min={1}
                value={edit.officerVisitDays ?? ''}
                onChange={(e) => setEdit({ ...edit, officerVisitDays: e.target.value === '' ? null : Number(e.target.value) })}
                style={{ width: 90 }}
              />
            </label>
            <label className="field">
              <span className="label">Daily report by</span>
              <input
                className="input"
                type="time"
                value={edit.dailyReportBy ?? ''}
                onChange={(e) => setEdit({ ...edit, dailyReportBy: e.target.value || null })}
              />
            </label>
          </div>
          <div className="label">What the contract says about the guards (compared with our rules and flagged; our rules apply)</div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label className="field">
              <span className="label">Oldest age allowed</span>
              <input
                className="input"
                type="number"
                min={0}
                value={gr.maxAge ?? ''}
                onChange={(e) => setGr({ maxAge: e.target.value === '' ? null : Number(e.target.value) })}
                style={{ width: 80 }}
              />
            </label>
            <label className="field">
              <span className="label">CSG within (months)</span>
              <input
                className="input"
                type="number"
                min={0}
                value={gr.csgWithinMonths ?? ''}
                onChange={(e) => setGr({ csgWithinMonths: e.target.value === '' ? null : Number(e.target.value) })}
                style={{ width: 80 }}
              />
            </label>
            <label className="field">
              <span className="label">KDN vetting within (working days)</span>
              <input
                className="input"
                type="number"
                min={0}
                value={gr.vettingWithinWorkingDays ?? ''}
                onChange={(e) => setGr({ vettingWithinWorkingDays: e.target.value === '' ? null : Number(e.target.value) })}
                style={{ width: 100 }}
              />
            </label>
            <label className="field">
              <span className="label">Urine test within (days)</span>
              <input
                className="input"
                type="number"
                min={0}
                value={gr.urineTestWithinDays ?? ''}
                onChange={(e) => setGr({ urineTestWithinDays: e.target.value === '' ? null : Number(e.target.value) })}
                style={{ width: 80 }}
              />
            </label>
            <label className="field">
              <span className="label">Most related guards</span>
              <input
                className="input"
                type="number"
                min={0}
                value={gr.maxRelatives ?? ''}
                onChange={(e) => setGr({ maxRelatives: e.target.value === '' ? null : Number(e.target.value) })}
                style={{ width: 80 }}
              />
            </label>
            <label className="row small" style={{ gap: 4 }}>
              <input type="checkbox" checked={gr.malaysiansOnly} onChange={(e) => setGr({ malaysiansOnly: e.target.checked })} />
              Malaysians only
            </label>
            <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ ...edit, guardRules: { ...KPM_GUARD_RULES } })}>
              KPM contract rules
            </button>
          </div>
          <div className="label">Shifts and guards the contract needs</div>
          {edit.shifts.map((x, i) => (
            <div key={i} className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <Named label="Shift name">
                <input
                  className="input"
                  aria-label="Shift name"
                  value={x.name}
                  onChange={(e) => setShift(i, { name: e.target.value })}
                  style={{ maxWidth: 140 }}
                />
              </Named>
              <Named label="Shift start">
                <input
                  className="input"
                  type="time"
                  aria-label="Shift start"
                  value={x.start}
                  onChange={(e) => setShift(i, { start: e.target.value })}
                />
              </Named>
              <Named label="Shift end">
                <input
                  className="input"
                  type="time"
                  aria-label="Shift end"
                  value={x.end}
                  onChange={(e) => setShift(i, { end: e.target.value })}
                />
              </Named>
              <Named label="Guards">
                <input
                  className="input"
                  type="number"
                  min={0}
                  aria-label="Guards"
                  value={x.guards}
                  onChange={(e) => setShift(i, { guards: Number(e.target.value) || 0 })}
                  style={{ width: 80 }}
                />
              </Named>
              <span className="small">guards</span>
              {edit.shifts.length > 1 && (
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={() => setEdit({ ...edit, shifts: edit.shifts.filter((_, j) => j !== i) })}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {edit.shifts.length < 4 && (
              <button
                className="btn btn-sm"
                onClick={() =>
                  setEdit({
                    ...edit,
                    shifts: [...edit.shifts, { name: `Shift ${edit.shifts.length + 1}`, start: '08:00', end: '20:00', guards: 1 }],
                  })
                }
              >
                Add a shift
              </button>
            )}
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => setEdit({ ...edit, ...kpmGuardTerms(edit.shifts[0]?.guards || 1), guardRules: { ...KPM_GUARD_RULES } })}
            >
              Use the KPM school contract (2 x 12 h, 4 points, weekly visit, report by 9am)
            </button>
          </div>
          <ErrorNotice error={act.error} />
          <div className="row" style={{ gap: 6 }}>
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy}
              onClick={async () => {
                const r = await act.run(() => api.saveDutyTerms(siteId, edit, t?.version ?? null), 'Contract terms saved.');
                if (r) setEdit(null);
              }}
            >
              Save terms
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => setEdit(null)}>
              Close
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function RoutePlan({ officerId, date }: { officerId: string; date: string }) {
  // The officer's hours are flexible, day or night (Fauzan, 4 Nov 2026): the OM sets them and the route follows.
  const [hours, setHours] = useState<OfficerHoursInput | null>(null);
  const [draft, setDraft] = useState<OfficerHoursInput | null>(null);
  useEffect(() => {
    setHours(null);
    setDraft(null);
  }, [officerId, date]);
  const r = useLoad(() => api.dutyRoute(officerId, date, hours), [officerId, date, hours?.start, hours?.end, hours?.mealMin]);
  const act = useAction();
  const d = r.data;
  useEffect(() => {
    if (d && !draft) setDraft(d.hours);
  }, [d, draft]);
  if (r.error)
    return (
      <>
        <ErrorNotice error={r.error} />
        <button
          className="btn btn-sm"
          onClick={() => {
            setHours(null);
            setDraft(null);
          }}
        >
          Back to the usual hours
        </button>
      </>
    );
  if (!d) return <Loading what="route" />;
  const changed = !!hours;
  const plan = changed || !d.saved ? d.preview : d.saved;
  const hm = (s: string) => /^\d{2}:\d{2}$/.test(s);
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{d.saved ? 'Published route' : 'Preview (not published)'}</h2>
        <div className="row">
          {d.saved && <Chip tone="ok">Published by {d.saved.publishedBy}</Chip>}
          {d.access === 'manage' ? (
            <button
              className="btn btn-primary btn-sm"
              disabled={act.busy}
              onClick={() =>
                act.run(() => api.publishDutyRoute(officerId, date, d.saved?.publishedAt ?? null, d.hours), 'Route published.')
              }
            >
              {d.saved ? 'Publish again' : 'Publish'}
            </button>
          ) : (
            <Chip tone="neutral">View only</Chip>
          )}
        </div>
      </div>
      {draft && (
        <div className="panel-body row" style={{ alignItems: 'flex-end' }}>
          <label className="field">
            <span className="label">Starts</span>
            <input
              className="input"
              type="time"
              aria-label="Officer starts"
              disabled={d.access !== 'manage'}
              value={draft.start}
              onChange={(e) => setDraft({ ...draft, start: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="label">Ends (next day if earlier)</span>
            <input
              className="input"
              type="time"
              aria-label="Officer ends"
              disabled={d.access !== 'manage'}
              value={draft.end}
              onChange={(e) => setDraft({ ...draft, end: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="label">Meal break (min)</span>
            <input
              className="input"
              type="number"
              min={0}
              max={120}
              aria-label="Meal break minutes"
              disabled={d.access !== 'manage'}
              value={draft.mealMin}
              onChange={(e) => setDraft({ ...draft, mealMin: Number(e.target.value) })}
              style={{ width: 90 }}
            />
          </label>
          {d.access === 'manage' && (
            <button
              className="btn btn-sm"
              disabled={
                !hm(draft.start) ||
                !hm(draft.end) ||
                (draft.start === d.hours.start && draft.end === d.hours.end && draft.mealMin === d.hours.mealMin)
              }
              onClick={() => setHours(draft)}
            >
              Plan with these hours
            </button>
          )}
          {changed && <Chip tone="warn">Not published yet at these hours</Chip>}
        </div>
      )}
      <ErrorNotice error={act.error} />
      {plan.warnings.length > 0 && (
        <div className="notice" data-tone="warn">
          {plan.warnings.join(' ')}
        </div>
      )}
      <DutyColumns tasks={plan.tasks} />
    </section>
  );
}
