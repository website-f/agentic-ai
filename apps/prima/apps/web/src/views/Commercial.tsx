import { Select } from '../SearchSelect';
import { Help } from '../help';
import { SalesForecastPanel } from './SalesForecast';
import { JointTenders } from './JointTenders';
import { TenderCounterPanel } from './TenderCounter';
import { TenderOpportunitiesPanel } from './TenderOpportunities';
import { LeadsPanel } from './Leads';
import { ImportButton } from './ImportDrawer';
import { CompanyPapersPanel } from './CompanyPapers';
import { useEffect, useState } from 'react';
import type { Quotation, QuotationStatus, TenderStatus } from '@prima/core';
import { api, type Commercial, type QuotationAction } from '../api';
import { useApp, useRouteTab } from '../App';
import { ProtocolPanel, TenderSteps, stepsMissing } from './TenderProtocol';
import { TenderKkmPanel } from './TenderKkm';
import {
  PriorityChip,
  TenderBidFiles,
  TenderChecklist,
  TenderChecks,
  TenderDecisionPanel,
  TenderPapers,
  TenderQueries,
  TenderRecordPanel,
  TenderAttendancePanel,
  TenderItPart,
} from './TenderFlow';
import { Chip, Drawer, ErrorNotice, ExpiryChip, Findings, Loading, dateLabel, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';
import { Card, Empty, Facts, PageHead, Stat, Stats } from '../kit';
import { SopHelp } from '../sop/SopHelp';
import { CalendarBlankIcon, FileTextIcon, HourglassIcon, PlusIcon, ProhibitIcon } from '@phosphor-icons/react';
import '../styles/biz.css';
import { scrollToAnchor } from '../screenTarget';

const TENDER_STATUS: Record<TenderStatus, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'info' },
  preparing: { label: 'Preparing', tone: 'warn' },
  submitted: { label: 'Submitted', tone: 'neutral' },
  won: { label: 'Won', tone: 'ok' },
  lost: { label: 'Lost', tone: 'neutral' },
  no_bid: { label: 'No bid', tone: 'neutral' },
};

const QUOTE_STATUS: Record<QuotationStatus, { label: string; tone: Tone }> = {
  draft: { label: 'Draft', tone: 'neutral' },
  awaiting_approval: { label: 'Waiting for approval', tone: 'warn' },
  returned: { label: 'Returned for changes', tone: 'crit' },
  approved: { label: 'Approved, not sent', tone: 'info' },
  sent: { label: 'Sent to client', tone: 'neutral' },
  accepted: { label: 'Accepted', tone: 'ok' },
  rejected: { label: 'Rejected', tone: 'neutral' },
};

type TenderRow = Commercial['tenders'][number];

export function rm(n: number | null): string {
  return n === null ? '–' : `RM ${n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Company admin desk for bidding papers, tenders and quotations (V3 tenders, V4 admin roles, V12 quotation authority). */
/**
 * P121: the page is one long scroll; a link (#commercial/leads) or the "On this page" row jumps to a part of it. The
 * page itself is unchanged.
 */
// P177b: the bid paper library (COM-11) is a part a workflow step links to (#commercial/papers).
type Part = 'tenders' | 'quotes' | 'leads' | 'found' | 'joint' | 'counter' | 'papers' | 'protocol';
const PART_IDS: Part[] = ['tenders', 'quotes', 'leads', 'found', 'joint', 'counter', 'papers', 'protocol'];
const jumpTo = (p: Part) => document.getElementById(`cm-${p}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

export function CommercialView({ openTenderId }: { openTenderId?: string } = {}) {
  const { companyId, company, me } = useApp();
  const { data, error } = useLoad(() => api.commercial(companyId), [companyId]);
  const [part, setPart] = useRouteTab<Part>('tenders', PART_IDS);
  const loaded = !!data;
  useEffect(() => {
    if (loaded && part !== 'tenders') window.setTimeout(() => jumpTo(part), 300);
  }, [part, loaded]);
  const [openTender, setOpenTender] = useState<string | null>(openTenderId ?? null);
  const [openQuote, setOpenQuote] = useState<string | null>(null);
  const [newQuote, setNewQuote] = useState<{ tenderId: string | null; client: string } | null>(null);
  const [newTender, setNewTender] = useState(false);

  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="tenders and quotations" />
      </div>
    );

  const joint = me.user.role === 'company_manager' || me.user.role === 'admin_exec';
  const live = data.tenders.filter((t) => t.tender.status === 'open' || t.tender.status === 'preparing');
  const tender = data.tenders.find((t) => t.tender.id === openTender);
  const quote = data.quotations.find((q) => q.id === openQuote);

  const blocked = live.filter((t) => t.findings.some((f) => f.level === 'block')).length;
  const awaitingQuotes = data.quotations.filter((q) => q.status === 'awaiting_approval').length;
  const byClose = (a: TenderRow, b: TenderRow) => a.tender.closesOn.localeCompare(b.tender.closesOn);
  const stages: { key: string; label: string; rows: TenderRow[] }[] = [
    { key: 'open', label: 'Open', rows: data.tenders.filter((t) => t.tender.status === 'open').sort(byClose) },
    { key: 'preparing', label: 'Preparing', rows: data.tenders.filter((t) => t.tender.status === 'preparing').sort(byClose) },
    { key: 'submitted', label: 'Submitted', rows: data.tenders.filter((t) => t.tender.status === 'submitted').sort(byClose) },
    {
      key: 'decided',
      label: 'Decided',
      rows: data.tenders
        .filter((t) => t.tender.status === 'won' || t.tender.status === 'lost' || t.tender.status === 'no_bid')
        .sort((a, b) => byClose(b, a)),
    },
  ];

  return (
    <div className="page bz-tn-page">
      <PageHead
        title="Tenders and quotations"
        sub={
          <>
            Every bid and quotation is in {company?.name ?? 'this company'}'s own name, so its own papers decide whether it can bid.
            Government tenders are tracked by the Director Office Administrator, private ones by the COO / Private Sector team or a branch.
            The admin team prepares; the Company Manager approves.
          </>
        }
        actions={
          <>
            <SopHelp id="sales" />
            {(data.can.addTender || data.can.prepare) && (
              <>
                {data.can.addTender && (
                  <button className="btn btn-primary" onClick={() => setNewTender(true)}>
                    <PlusIcon size={16} weight="bold" aria-hidden="true" />
                    Add tender
                  </button>
                )}
                {data.can.addTender && <ImportButton kind="tender" companyId={companyId} label="Import tenders" />}
                {data.can.prepare && (
                  <button
                    className={data.can.addTender ? 'btn' : 'btn btn-primary'}
                    onClick={() => setNewQuote({ tenderId: null, client: '' })}
                  >
                    <PlusIcon size={16} weight="bold" aria-hidden="true" />
                    New quotation
                  </button>
                )}
              </>
            )}
          </>
        }
      />
      <nav
        className="cm-jump"
        aria-label="On this page"
        style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, margin: '0 0 12px' }}
      >
        <span className="muted small">On this page:</span>
        {(
          [
            ['tenders', 'Tender pipeline'],
            ['quotes', 'Quotations'],
            ['leads', 'Leads and client research'],
            ['found', 'Tenders and quotations found'],
            ...(joint ? ([['joint', 'Joint tenders']] as [Part, string][]) : []),
            ['counter', 'Tender counter'],
            ['papers', 'Company papers'],
            ['protocol', 'Tender protocol'],
          ] as [Part, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            className="btn btn-sm"
            aria-current={part === k ? 'true' : undefined}
            onClick={() => {
              setPart(k);
              jumpTo(k);
            }}
          >
            {label}
          </button>
        ))}
      </nav>

      <Stats>
        <Stat label="Tenders to work on" value={live.length} note="Open or being prepared" icon={<FileTextIcon size={16} />} tone="info" />
        <Stat
          label="Closing in 14 days"
          value={live.filter((t) => t.daysLeft <= 14).length}
          note={live.some((t) => t.daysLeft <= 7) ? 'At least one closes within a week' : 'Nothing closes within a week'}
          tone={live.some((t) => t.daysLeft <= 7) ? 'warn' : undefined}
          icon={<CalendarBlankIcon size={16} />}
        />
        <Stat
          label="Cannot bid yet"
          value={blocked}
          note="Papers block the bid"
          tone={blocked ? 'crit' : 'ok'}
          icon={<ProhibitIcon size={16} />}
        />
        <Stat
          label="Quotes waiting approval"
          value={awaitingQuotes}
          note="With the Company Manager"
          tone={awaitingQuotes ? 'warn' : undefined}
          icon={<HourglassIcon size={16} />}
        />
      </Stats>

      <Card
        id="cm-tenders"
        title="Tender pipeline"
        sub="Closing date first. Open a tender to work on its papers, steps and bid files."
        actions={<span className="bz-count">{data.tenders.length}</span>}
      >
        {data.tenders.length === 0 ? (
          <Empty
            title="No tenders recorded for this company yet."
            action={
              data.can.addTender ? (
                <button className="btn btn-primary" onClick={() => setNewTender(true)}>
                  <PlusIcon size={16} weight="bold" aria-hidden="true" />
                  Add tender
                </button>
              ) : undefined
            }
          >
            {data.can.addTender
              ? 'Enter a tender from MyProcurement, ePerolehan or a client invitation to start its protocol, papers and bid.'
              : 'The company admin team or the Director Office enters tenders here.'}
          </Empty>
        ) : (
          <div className="bz-board" aria-label="Tenders by stage">
            {stages.map((st) => (
              <section key={st.key} className="bz-col" aria-label={st.label}>
                <div className="bz-col-head">
                  <span>{st.label}</span>
                  <span className="bz-count">{st.rows.length}</span>
                </div>
                {st.rows.length === 0 && <div className="bz-col-empty">None</div>}
                {st.rows.map((t) => (
                  <TenderTile key={t.tender.id} t={t} onOpen={() => setOpenTender(t.tender.id)} />
                ))}
              </section>
            ))}
          </div>
        )}
      </Card>

      <div className="bz-two">
        <Card title="Can this company bid today?" sub="Government tenders also need MOF" flush>
          <ul className="bz-rows">
            {data.biddingPapers.map((p) => (
              <li key={p.type} className="bz-row">
                <span className="bz-row-main">
                  <span className="bz-row-title">{p.label}</span>
                  <span className="bz-row-meta">{p.expiresOn ? `Expires ${dateLabel(p.expiresOn)}` : 'No record'}</span>
                </span>
                <span className="bz-row-side">
                  <ExpiryChip status={p.status} daysLeft={p.daysLeft} />
                </span>
              </li>
            ))}
          </ul>
        </Card>

        <Card id="cm-quotes" title="Quotations" sub="Prices are typed in by the admin team until costing rules are approved" flush>
          {data.quotations.length === 0 ? (
            <Empty
              title="No quotations yet."
              action={
                data.can.prepare ? (
                  <button className="btn" onClick={() => setNewQuote({ tenderId: null, client: '' })}>
                    <PlusIcon size={16} weight="bold" aria-hidden="true" />
                    New quotation
                  </button>
                ) : undefined
              }
            />
          ) : (
            <ul className="bz-rows">
              {data.quotations.map((q) => (
                <li key={q.id}>
                  <button
                    className="bz-row"
                    data-tone={q.status === 'returned' ? 'crit' : q.status === 'awaiting_approval' ? 'warn' : undefined}
                    onClick={() => setOpenQuote(q.id)}
                  >
                    <span className="bz-row-main">
                      <span className="bz-row-title">
                        {q.client} <span className="muted small mono">{q.ref}</span>
                      </span>
                      <span className="bz-row-meta">
                        {q.siteName ? `${q.siteName} · ` : ''}
                        {q.guards} guards × {q.hoursPerDay}h · valid to {dateLabel(q.validUntil)}
                      </span>
                    </span>
                    <span className="bz-row-side">
                      <span className="bz-amt">{rm(q.monthlyTotal)}</span>
                      <span className="bz-sub">a month</span>
                      <Chip tone={QUOTE_STATUS[q.status].tone}>{QUOTE_STATUS[q.status].label}</Chip>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {joint && (
        <div id="cm-joint">
          <JointTenders />
        </div>
      )}

      <div id="cm-found">
        <TenderOpportunitiesPanel companyId={companyId} />
      </div>

      <div id="cm-counter">
        <TenderCounterPanel companyId={companyId} />
      </div>

      <div id="cm-papers">
        <CompanyPapersPanel companyId={companyId} />
      </div>

      <div id="cm-leads">
        <LeadsPanel companyId={companyId} />
        {/* Sales forecast (idea 9, 12 Dec 2026): beside the leads. */}
        <SalesForecastPanel />
      </div>

      <div id="cm-protocol">
        <ProtocolPanel p={data.protocol} />
      </div>

      {tender && (
        <TenderDrawer
          row={tender}
          can={data.can}
          doa={data.doa}
          reader={data.reader}
          quotations={data.quotations.filter((q) => q.tenderId === tender.tender.id)}
          onClose={() => setOpenTender(null)}
          onQuote={() => {
            setOpenTender(null);
            setNewQuote({ tenderId: tender.tender.id, client: tender.tender.buyer });
          }}
        />
      )}
      {quote && (
        <QuoteDrawer
          q={quote}
          can={data.can}
          tenderTitle={data.tenders.find((t) => t.tender.id === quote.tenderId)?.tender.title}
          onClose={() => setOpenQuote(null)}
        />
      )}
      {newQuote && <NewQuoteDrawer companyId={companyId} initial={newQuote} tenders={live} onClose={() => setNewQuote(null)} />}
      {newTender && (
        <NewTenderDrawer
          companyId={companyId}
          companyName={company?.name ?? 'this company'}
          onClose={() => setNewTender(false)}
          onSaved={(id) => {
            setNewTender(false);
            setOpenTender(id);
          }}
        />
      )}
    </div>
  );
}

/** One tender on the pipeline: the closing date is what matters most while it is live. */
function TenderTile({ t, onOpen }: { t: TenderRow; onOpen: () => void }) {
  const tn = t.tender;
  const isLive = tn.status === 'open' || tn.status === 'preparing';
  const tone = !isLive
    ? undefined
    : t.findings.some((f) => f.level === 'block') || t.daysLeft <= 7
      ? 'crit'
      : t.daysLeft <= 14
        ? 'warn'
        : undefined;
  return (
    <button type="button" className="bz-tile" data-tone={tone} onClick={onOpen}>
      <span className="bz-row-main">
        <span className="bz-row-title">{tn.title}</span>
        <span className="bz-row-meta">
          {tn.buyer} · <span className="mono">{tn.ref}</span>
        </span>
      </span>
      <span className="bz-tn-close" data-tone={tone}>
        <span className="bz-tn-close-date">
          <span className="bz-sub">Closes</span>
          <strong>{dateLabel(tn.closesOn)}</strong>
        </span>
        {isLive && <span className="bz-tn-days">{t.daysLeft >= 0 ? `${t.daysLeft} days left` : 'Closed'}</span>}
      </span>
      {isLive && <span className="bz-row-meta">Next: {t.next.what}</span>}
      <span className="bz-chips">
        {!isLive && <Chip tone={TENDER_STATUS[tn.status].tone}>{TENDER_STATUS[tn.status].label}</Chip>}
        {isLive && <EligibilityChip row={t} />}
        <PriorityChip p={t.priority} />
      </span>
      <span className="bz-tile-foot">
        <span>
          {tn.channel === 'GOVERNMENT' ? 'Government' : 'Private'} · {tn.owner}
        </span>
        <span>{tn.guards} guards</span>
      </span>
    </button>
  );
}

function EligibilityChip({ row }: { row: TenderRow }) {
  if (row.tender.status !== 'open' && row.tender.status !== 'preparing') return <span className="muted small">–</span>;
  if (row.findings.some((f) => f.level === 'block')) return <Chip tone="crit">Blocked</Chip>;
  if (row.findings.length) return <Chip tone="warn">Check papers</Chip>;
  return <Chip tone="ok">Can bid</Chip>;
}

const WHO = { MANAGER: 'Company manager', PREPARER: 'Admin team', DIRECTOR_OFFICE: 'Director Office', NONE: '' } as const;

/** The one next step of the bid, who does it and a button to the part of the screen where it is done (Fauzan, 1 Dec 2026). */
function NextStep({ row, canStart, onStart, busy }: { row: TenderRow; canStart: boolean; onStart: () => void; busy: boolean }) {
  const t = row.tender;
  const n = row.next;
  const live = t.status === 'open' || t.status === 'preparing';
  return (
    <div className="notice" data-tone={live ? (row.daysLeft <= 3 ? 'warn' : 'info') : 'ok'} data-anchor="tender-next">
      <div style={{ fontWeight: 600 }}>
        Next: {n.what}
        {n.who !== 'NONE' ? <span className="muted"> · {WHO[n.who]}</span> : null}
      </div>
      {live && !t.proposal && (
        <div className="small">
          Closes {dateLabel(t.closesOn)} at {row.closesAt.slice(11, 16)}
          {row.closingTimeKnown ? '' : ' (12 noon unless the tender record says otherwise)'}
          {row.daysLeft >= 0 ? ` · ${row.daysLeft === 0 ? 'today' : `${row.daysLeft} day${row.daysLeft === 1 ? '' : 's'} left`}` : ''}
        </div>
      )}
      {live && (
        <div className="row" style={{ marginTop: 6 }}>
          {n.what === 'Start preparing' && canStart ? (
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={onStart}>
              Start preparing
            </button>
          ) : n.anchor !== 'tender-next' ? (
            <button className="btn btn-sm" onClick={() => scrollToAnchor(n.anchor)}>
              Go there
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function TenderDrawer({
  row,
  can,
  doa,
  reader,
  quotations,
  onClose,
  onQuote,
}: {
  row: TenderRow;
  can: Commercial['can'];
  doa: boolean;
  reader: Commercial['reader'];
  quotations: Quotation[];
  onClose: () => void;
  onQuote: () => void;
}) {
  const t = row.tender;
  const { me } = useApp();
  const role = me.user.role;
  const act = useAction();
  const set = async (status: TenderStatus) => {
    const r = await act.run(() => api.updateTender(t.id, status), `${t.ref} marked ${TENDER_STATUS[status].label.toLowerCase()}.`);
    if (r) onClose();
  };
  return (
    <Drawer title={t.title} sub={`${t.buyer} · ${t.ref}`} onClose={onClose}>
      <div className="bz-chips">
        <Chip tone={TENDER_STATUS[t.status].tone}>{TENDER_STATUS[t.status].label}</Chip>
        {(t.status === 'open' || t.status === 'preparing') && <EligibilityChip row={row} />}
        <PriorityChip p={row.priority} />
      </div>
      <div className="bz-facts">
        <Facts
          items={[
            [
              t.proposal ? 'Send by' : 'Closes',
              <strong key="c">
                {dateLabel(t.closesOn)}
                {(t.status === 'open' || t.status === 'preparing') && row.daysLeft >= 0 ? ` · ${row.daysLeft} days left` : ''}
              </strong>,
            ],
            ['Estimated value', t.estMonthly ? `${rm(t.estMonthly)} a month` : 'Not known'],
            ['Size', `${t.guards} guards, ${t.sites} site${t.sites === 1 ? '' : 's'}`],
            ['Type', t.channel === 'GOVERNMENT' ? 'Government' : 'Private'],
            ['Source', t.source],
            ['Leads the pursuit', t.owner],
          ]}
        />
      </div>
      <NextStep
        row={row}
        canStart={can.prepare && t.status === 'open' && stepsMissing(row, 'preparing').length === 0}
        onStart={() => set('preparing')}
        busy={act.busy}
      />
      <section className="bz-sec">
        <h3>Can this company bid?</h3>
        {t.status !== 'open' && t.status !== 'preparing' ? (
          <p className="muted">This tender is {TENDER_STATUS[t.status].label.toLowerCase()}.</p>
        ) : row.findings.length === 0 ? (
          <div className="notice" data-tone="ok">
            Yes. The papers this tender needs are valid to the closing date.
          </div>
        ) : (
          <Findings items={row.findings} />
        )}
      </section>
      {t.proposal && (
        <div className="notice" data-tone="info">
          Proposal: our own offer to {t.buyer}, prepared by Marketing in the company's name, with no tender papers. What we offer:{' '}
          {t.proposal.scope.replace(/[.\s]*$/, '.')}
          {t.proposal.contact ? ` Client contact: ${t.proposal.contact}.` : ''} Send by {t.closesOn}.
        </div>
      )}
      {t.desk === 'MARKETING' && !t.proposal && (
        <div className="notice" data-tone="info">
          Marketing prepares and lodges this bid in the company's name. The company manager approves the price and the bid once, with a
          comment.
          {t.bidNotice && !t.decision && (t.status === 'open' || t.status === 'preparing')
            ? ` The company manager may say "do not bid" (Tidak bida, below) until ${dateTimeLabel(t.bidNotice.until)}; no answer means go ahead.`
            : ''}
        </div>
      )}
      {row.paperGaps && row.paperGaps.length > 0 && (
        <div className="notice" data-tone="warn">
          <strong>Company papers not ready for this bid</strong> (from the paper library; the tender papers decide what is needed):
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {row.paperGaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        </div>
      )}
      {row.bidWall && (
        <div className="notice" data-tone="info">
          Another group company also entered this tender. This company's own bid files, prices and notes are hidden from the Director
          Office.
        </div>
      )}
      <TenderRecordPanel row={row} canEdit={row.canWork || row.canConfirmNa} />
      {/* A proposal (AH8) has no tender papers, buyer's briefing, IT part, protocol or tender file list. */}
      {!t.proposal && <TenderAttendancePanel row={row} canEdit={row.canWork || row.canConfirmNa || can.prepare} />}
      {!t.proposal && <TenderItPart row={row} />}
      <TenderDecisionPanel row={row} />
      {!t.proposal && <TenderPapers row={row} canUpload={row.canWork || row.central} />}
      {!t.proposal && <TenderQueries row={row} canEdit={row.canWork || row.canConfirmNa} />}
      {!t.proposal && <TenderSteps row={row} canPrepare={row.canWork} isManager={can.approve && role === 'company_manager'} />}
      <TenderChecklist row={row} canPrepare={row.canWork} doa={row.central} reader={reader} />
      {!t.proposal && <TenderKkmPanel row={row} />}
      {!t.proposal && <TenderBidFiles row={row} canPrepare={row.canWork} doa={row.central} />}
      <TenderChecks row={row} canPrepare={row.canWork} missing={[...stepsMissing(row, 'submitted'), ...row.bidFileGaps]} />
      <section className="bz-sec">
        <h3>Quotations for this tender</h3>
        {quotations.length === 0 ? (
          <p className="muted">None yet.</p>
        ) : (
          <ul className="bz-rows bz-tn-boxed">
            {quotations.map((q) => (
              <li key={q.id} className="bz-row">
                <span className="bz-row-main">
                  <span className="bz-row-title mono">{q.ref}</span>
                  <span className="bz-row-meta">{rm(q.monthlyTotal)} a month</span>
                </span>
                <span className="bz-row-side">
                  <Chip tone={QUOTE_STATUS[q.status].tone}>{QUOTE_STATUS[q.status].label}</Chip>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ErrorNotice error={act.error} />
      <div className="bz-actions bz-tn-foot">
        {can.prepare && (t.status === 'open' || t.status === 'preparing') && (
          <button className="btn" onClick={onQuote}>
            Prepare quotation
          </button>
        )}
        {can.prepare && t.status === 'open' && (
          <button className="btn" disabled={act.busy || stepsMissing(row, 'preparing').length > 0} onClick={() => set('preparing')}>
            Start preparing
          </button>
        )}
        {can.approve && (t.status === 'open' || t.status === 'preparing') && (
          <button className="btn" disabled={act.busy} onClick={() => set('no_bid')}>
            Decide no bid
          </button>
        )}
        {can.approve && t.status === 'submitted' && (
          <>
            <button className="btn" disabled={act.busy} onClick={() => set('won')}>
              Mark won
            </button>
            <button className="btn" disabled={act.busy} onClick={() => set('lost')}>
              Mark lost
            </button>
          </>
        )}
      </div>
      {can.prepare && t.status === 'open' && stepsMissing(row, 'preparing').length > 0 && (
        <p className="muted small">Follow the protocol first. Still to do: {stepsMissing(row, 'preparing').join(', ')}.</p>
      )}
      {!can.prepare && <p className="muted small">You can view this tender. The company's admin team and manager update it.</p>}
      {!t.proposal && (
        <p className="muted small">
          The bid itself is lodged by an authorised person on the portal. The app records it and keeps the evidence.
        </p>
      )}
    </Drawer>
  );
}

function QuoteDrawer({
  q,
  can,
  tenderTitle,
  onClose,
}: {
  q: Quotation;
  can: Commercial['can'];
  tenderTitle?: string;
  onClose: () => void;
}) {
  const { me, go, canOpen } = useApp();
  const act = useAction();
  const [note, setNote] = useState('');
  const run = async (action: QuotationAction) => {
    const r = await act.run(
      () => api.quotationAction(q.id, action, note),
      (x) => `${x.ref}: ${QUOTE_STATUS[x.status].label.toLowerCase()}.`,
    );
    if (r) onClose();
  };
  const ownQuote = q.preparedById === me.user.id;
  // A draft or returned quotation's numbers can be corrected with a reason; every change is audited (review, 2 Nov 2026).
  const [fix, setFix] = useState<null | { guards: string; hoursPerDay: 8 | 12; ratePerGuard: string; validUntil: string; reason: string }>(
    null,
  );
  const saveFix = async () => {
    if (!fix) return;
    const r = await act.run(
      () =>
        api.correctQuotation(q.id, {
          guards: Number(fix.guards),
          hoursPerDay: fix.hoursPerDay,
          ratePerGuard: Number(fix.ratePerGuard),
          validUntil: fix.validUntil,
          reason: fix.reason,
        }),
      (x) => `${x.ref} corrected.`,
    );
    if (r) onClose();
  };
  return (
    <Drawer
      title={`${q.ref} · ${q.client}`}
      sub={<Chip tone={QUOTE_STATUS[q.status].tone}>{QUOTE_STATUS[q.status].label}</Chip>}
      onClose={onClose}
    >
      <div className="bz-tn-total">
        <span className="bz-sub">Total</span>
        <strong className="bz-amt">{rm(q.monthlyTotal)}</strong>
        <span className="bz-sub">a month</span>
      </div>
      <div className="bz-facts">
        <Facts
          items={[
            ['Site', q.siteName || '–'],
            ['Tender', tenderTitle ?? 'Direct quotation'],
            ['Guards', `${q.guards} × ${q.hoursPerDay}-hour shifts`],
            ['Rate per guard', `${rm(q.ratePerGuard)} a month`],
            ['Valid until', dateLabel(q.validUntil)],
            ['Prepared by', `${q.preparedBy}, ${dateTimeLabel(q.preparedAt)}`],
            ['Approved by', q.approvedBy ? `${q.approvedBy}, ${dateTimeLabel(q.approvedAt!)}` : '–'],
          ]}
        />
      </div>
      {q.note && (
        <div className="notice" data-tone={q.status === 'returned' ? 'warn' : 'info'}>
          {q.note}
        </div>
      )}
      <Help className="notice" data-tone="info">
        Price check is manual for now. Automatic cost checks (minimum wage, overtime, EPF, SOCSO, EIS) start once the costing rules are
        approved.
      </Help>
      {(can.prepare || can.approve) && ['draft', 'returned', 'awaiting_approval', 'approved', 'sent'].includes(q.status) && (
        <div className="field">
          <label className="label" htmlFor="q-note">
            Note{' '}
            {q.status === 'awaiting_approval' && can.approve
              ? '(needed to approve or return it; a short one is fine to approve)'
              : '(optional)'}
          </label>
          <textarea id="q-note" className="textarea" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      )}
      {can.prepare && (q.status === 'draft' || q.status === 'returned') && !fix && (
        <button
          className="btn btn-sm"
          onClick={() =>
            setFix({
              guards: String(q.guards),
              hoursPerDay: q.hoursPerDay,
              ratePerGuard: String(q.ratePerGuard),
              validUntil: q.validUntil,
              reason: '',
            })
          }
        >
          Correct guards, rate or date
        </button>
      )}
      {fix && (
        <div className="bz-act">
          <h3 className="bz-tn-act-title">Correct guards, rate or date</h3>
          <div className="bz-form">
            <label className="field">
              <span className="label">Guards</span>
              <input
                className="input"
                type="number"
                min={1}
                max={1000}
                value={fix.guards}
                onChange={(e) => setFix({ ...fix, guards: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="label">Hours a day</span>
              <select
                className="select"
                value={fix.hoursPerDay}
                onChange={(e) => setFix({ ...fix, hoursPerDay: Number(e.target.value) === 8 ? 8 : 12 })}
              >
                <option value={8}>8</option>
                <option value={12}>12</option>
              </select>
            </label>
            <label className="field">
              <span className="label">Rate per guard (RM a month)</span>
              <input
                className="input"
                type="number"
                min={1}
                step="0.01"
                value={fix.ratePerGuard}
                onChange={(e) => setFix({ ...fix, ratePerGuard: e.target.value })}
              />
            </label>
            <label className="field">
              <span className="label">Valid until</span>
              <input
                className="input"
                type="date"
                value={fix.validUntil}
                onChange={(e) => setFix({ ...fix, validUntil: e.target.value })}
              />
            </label>
            <label className="field bz-span">
              <span className="label">Reason for the correction (needed)</span>
              <input className="input" value={fix.reason} maxLength={500} onChange={(e) => setFix({ ...fix, reason: e.target.value })} />
            </label>
          </div>
          <div className="bz-actions">
            <button className="btn btn-sm btn-primary" disabled={act.busy || !fix.reason.trim()} onClick={saveFix}>
              Save correction
            </button>
            <button className="btn btn-sm" onClick={() => setFix(null)}>
              Close
            </button>
          </div>
        </div>
      )}
      <ErrorNotice error={act.error} />
      <div className="bz-actions bz-tn-foot">
        {can.prepare && (q.status === 'draft' || q.status === 'returned') && (
          <button className="btn btn-primary" disabled={act.busy} onClick={() => run('submit')}>
            Send to manager for approval
          </button>
        )}
        {can.approve && q.status === 'awaiting_approval' && (
          <>
            <button
              className="btn btn-primary btn-decide-yes"
              disabled={act.busy || ownQuote || !note.trim()}
              onClick={() => run('approve')}
            >
              Approve
            </button>
            <button className="btn btn-decide-no" disabled={act.busy} onClick={() => run('return')}>
              Return for changes
            </button>
          </>
        )}
        {can.prepare && q.status === 'approved' && (
          <button className="btn btn-primary" disabled={act.busy} onClick={() => run('sent')}>
            Mark sent to client
          </button>
        )}
        {can.prepare && q.status === 'sent' && (
          <>
            <button className="btn" disabled={act.busy} onClick={() => run('accepted')}>
              Client accepted
            </button>
            <button className="btn" disabled={act.busy} onClick={() => run('rejected')}>
              Client rejected
            </button>
          </>
        )}
      </div>
      {q.costCheck &&
        (q.costCheck.reasons.length > 0 ? (
          <div className="notice warn small" style={{ marginTop: 8 }}>
            <strong>Cost check:</strong> {q.costCheck.reasons.join(' ')}
            <div className="muted">
              Cost of one guard: RM{q.costCheck.perGuard.local.toFixed(2)}
              {q.costCheck.perGuard.nepali != null ? ` local, RM${q.costCheck.perGuard.nepali.toFixed(2)} Nepali` : ''}. {q.costCheck.basis}
            </div>
          </div>
        ) : (
          <p className="muted small">Cost check passed: the price covers wages, overtime, EPF, SOCSO, EIS and the cost rates entered.</p>
        ))}
      {ownQuote && q.status === 'awaiting_approval' && (
        <p className="muted small">You prepared this quotation, so another person must approve it.</p>
      )}
      {q.status === 'awaiting_approval' && !can.approve && <p className="muted small">Waiting for the Company Manager.</p>}
      {/* P177b (COM-3): an accepted quotation goes on to its signed contract and mobilisation on Contracts. */}
      {q.status === 'accepted' && (
        <p className="muted small">
          Next: record the signed contract and start mobilisation.{' '}
          {canOpen?.('contracts') && (
            <button type="button" className="btn btn-sm" onClick={() => go({ view: 'contracts' })}>
              Open Contracts
            </button>
          )}
        </p>
      )}
    </Drawer>
  );
}

/** P78: enter a tender so its protocol, papers, checks and bid can be worked from this screen. */
function NewTenderDrawer({
  companyId,
  companyName,
  onClose,
  onSaved,
}: {
  companyId: string;
  companyName: string;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const act = useAction();
  const today = new Date().toISOString().slice(0, 10);
  const [tried, setTried] = useState(false);
  const [f, setF] = useState({
    ref: '',
    title: '',
    buyer: '',
    channel: 'GOVERNMENT' as 'GOVERNMENT' | 'PRIVATE',
    source: '',
    owner: '',
    closesOn: '',
    guards: '',
    sites: '1',
    estMonthly: '',
    armed: false,
  });
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const whole = (v: string, min: number, max: number) => /^\d+$/.test(v.trim()) && Number(v) >= min && Number(v) <= max;
  const errors: Partial<Record<keyof typeof f, string>> = {};
  if (!f.ref.trim()) errors.ref = 'Give the tender reference number.';
  if (f.title.trim().length < 3) errors.title = 'Give the tender title.';
  if (!f.buyer.trim()) errors.buyer = 'Name the buyer.';
  if (!f.closesOn) errors.closesOn = 'Give the closing date.';
  else if (f.closesOn < today) errors.closesOn = 'The closing date cannot be in the past.';
  if (!whole(f.guards, 1, 1000)) errors.guards = 'A whole number from 1 to 1,000.';
  if (!whole(f.sites, 1, 500)) errors.sites = 'A whole number from 1 to 500.';
  if (f.estMonthly.trim() && !(Number(f.estMonthly) > 0)) errors.estMonthly = 'An amount in RM, or leave it empty.';
  const bad = Object.keys(errors).length > 0;
  const err = (k: keyof typeof f) => (tried && errors[k] ? <span className="bz-field-err">{errors[k]}</span> : null);
  const inv = (k: keyof typeof f) => (tried && errors[k] ? true : undefined);
  const save = async () => {
    setTried(true);
    if (bad) return;
    const t = await act.run(
      () =>
        api.addTender(companyId, {
          ref: f.ref.trim(),
          title: f.title.trim(),
          buyer: f.buyer.trim(),
          channel: f.channel,
          source: f.source.trim(),
          owner: f.owner.trim(),
          closesOn: f.closesOn,
          guards: Number(f.guards),
          sites: Number(f.sites),
          estMonthly: f.estMonthly.trim() ? Number(f.estMonthly) : null,
          armed: f.armed,
        }),
      (x) => `${x.ref} added. Follow its protocol next.`,
    );
    if (t) onSaved(t.id);
  };
  return (
    <Drawer
      title="Add tender"
      sub={`Entered in ${companyName}'s name. It starts open; the protocol, papers and the manager's signature follow.`}
      onClose={onClose}
    >
      <div className="bz-form">
        <label className="field">
          <span className="label">Tender reference</span>
          <input
            className="input"
            value={f.ref}
            maxLength={60}
            placeholder="e.g. JKR/T/2026/114"
            aria-invalid={inv('ref')}
            onChange={(e) => set({ ref: e.target.value })}
          />
          {err('ref')}
        </label>
        <div className="field">
          <span className="label">Type</span>
          <div className="seg" role="group" aria-label="Type of tender">
            <button type="button" aria-pressed={f.channel === 'GOVERNMENT'} onClick={() => set({ channel: 'GOVERNMENT' })}>
              Government
            </button>
            <button type="button" aria-pressed={f.channel === 'PRIVATE'} onClick={() => set({ channel: 'PRIVATE' })}>
              Private
            </button>
          </div>
        </div>
        <label className="field bz-span">
          <span className="label">Title</span>
          <input
            className="input"
            value={f.title}
            maxLength={160}
            placeholder="What the buyer wants guarded"
            aria-invalid={inv('title')}
            onChange={(e) => set({ title: e.target.value })}
          />
          {err('title')}
        </label>
        <label className="field bz-span">
          <span className="label">Buyer</span>
          <input
            className="input"
            value={f.buyer}
            maxLength={120}
            placeholder="Ministry, agency or client"
            aria-invalid={inv('buyer')}
            onChange={(e) => set({ buyer: e.target.value })}
          />
          {err('buyer')}
        </label>
        <label className="field">
          <span className="label">Closing date</span>
          <input
            className="input"
            type="date"
            min={today}
            value={f.closesOn}
            aria-invalid={inv('closesOn')}
            onChange={(e) => set({ closesOn: e.target.value })}
          />
          {err('closesOn')}
        </label>
        <label className="field">
          <span className="label">Where it came from (optional)</span>
          <input
            className="input"
            value={f.source}
            maxLength={80}
            placeholder="MyProcurement, ePerolehan, invitation"
            onChange={(e) => set({ source: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="label">Guards needed</span>
          <input
            className="input num"
            inputMode="numeric"
            value={f.guards}
            aria-invalid={inv('guards')}
            onChange={(e) => set({ guards: e.target.value })}
          />
          {err('guards')}
        </label>
        <label className="field">
          <span className="label">Sites</span>
          <input
            className="input num"
            inputMode="numeric"
            value={f.sites}
            aria-invalid={inv('sites')}
            onChange={(e) => set({ sites: e.target.value })}
          />
          {err('sites')}
        </label>
        <label className="field">
          <span className="label">Estimated value, RM a month (optional)</span>
          <input
            className="input num"
            inputMode="decimal"
            value={f.estMonthly}
            aria-invalid={inv('estMonthly')}
            onChange={(e) => set({ estMonthly: e.target.value })}
          />
          {err('estMonthly')}
        </label>
        <label className="field">
          <span className="label">Leads the pursuit (optional)</span>
          <input
            className="input"
            value={f.owner}
            maxLength={80}
            placeholder="You, if left empty"
            onChange={(e) => set({ owner: e.target.value })}
          />
        </label>
        <label className="row small bz-span">
          <input type="checkbox" checked={f.armed} onChange={(e) => set({ armed: e.target.checked })} /> The work needs armed guards (bank,
          cash, close protection). Arms Control follows it.
        </label>
      </div>
      <ErrorNotice error={act.error} />
      <div className="bz-form-foot">
        <button className="btn btn-primary" disabled={act.busy} onClick={save}>
          {act.busy ? 'Saving…' : 'Add tender'}
        </button>
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        {tried && bad && <span className="bz-field-err">Fix the fields marked above.</span>}
      </div>
    </Drawer>
  );
}

function NewQuoteDrawer({
  companyId,
  initial,
  tenders,
  onClose,
}: {
  companyId: string;
  initial: { tenderId: string | null; client: string };
  tenders: TenderRow[];
  onClose: () => void;
}) {
  const act = useAction();
  const [client, setClient] = useState(initial.client);
  const [siteName, setSiteName] = useState('');
  const [tenderId, setTenderId] = useState(initial.tenderId ?? '');
  const [guards, setGuards] = useState('4');
  const [hours, setHours] = useState<8 | 12>(12);
  const [rate, setRate] = useState('');
  const [validDays, setValidDays] = useState('30');
  const [nepali, setNepali] = useState('0');
  const total = (Number(guards) || 0) * (Number(rate) || 0);
  const save = async () => {
    const r = await act.run(
      () =>
        api.createQuotation(companyId, {
          client,
          siteName,
          tenderId: tenderId || null,
          guards: Number(guards),
          hoursPerDay: hours,
          ratePerGuard: Number(rate),
          validDays: Number(validDays),
          nepaliGuards: Number(nepali) || 0,
        }),
      (q) => `${q.ref} saved as a draft.`,
    );
    if (r) onClose();
  };
  return (
    <Drawer title="New quotation" sub="Saved as a draft. The Company Manager approves it before it goes to the client." onClose={onClose}>
      <div className="bz-form">
        <div className="field bz-span">
          <label className="label" htmlFor="nq-client">
            Client
          </label>
          <input id="nq-client" className="input" value={client} onChange={(e) => setClient(e.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="nq-site">
            Site
          </label>
          <input id="nq-site" className="input" value={siteName} onChange={(e) => setSiteName(e.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="nq-tender">
            For tender
          </label>
          <Select id="nq-tender" className="select" value={tenderId} onChange={(e) => setTenderId(e.target.value)}>
            <option value="">Direct quotation (no tender)</option>
            {tenders.map((t) => (
              <option key={t.tender.id} value={t.tender.id}>
                {t.tender.ref} · {t.tender.title}
              </option>
            ))}
          </Select>
        </div>
        <div className="field">
          <label className="label" htmlFor="nq-guards">
            Guards
          </label>
          <input id="nq-guards" className="input num" inputMode="numeric" value={guards} onChange={(e) => setGuards(e.target.value)} />
        </div>
        <div className="field">
          <span className="label">Shift length</span>
          <div className="seg" role="group" aria-label="Shift length">
            <button type="button" aria-pressed={hours === 12} onClick={() => setHours(12)}>
              12 hours
            </button>
            <button type="button" aria-pressed={hours === 8} onClick={() => setHours(8)}>
              8 hours
            </button>
          </div>
        </div>
        <div className="field">
          <label className="label" htmlFor="nq-rate">
            RM per guard a month
          </label>
          <input
            id="nq-rate"
            className="input num"
            inputMode="decimal"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            placeholder="e.g. 3200"
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="nq-valid">
            Valid for (days)
          </label>
          <input id="nq-valid" className="input num" inputMode="numeric" value={validDays} onChange={(e) => setValidDays(e.target.value)} />
        </div>
        <div className="field">
          <label className="label" htmlFor="nq-nepali">
            Of them, Nepali guards
          </label>
          <input id="nq-nepali" className="input num" inputMode="numeric" value={nepali} onChange={(e) => setNepali(e.target.value)} />
        </div>
      </div>
      <div className="notice" data-tone="info">
        Total {rm(total)} a month. Check the rate against wages, overtime and statutory contributions before sending it for approval.
      </div>
      <ErrorNotice error={act.error} />
      <div className="bz-form-foot">
        <button className="btn btn-primary" disabled={act.busy || !client.trim() || !rate} onClick={save}>
          Save draft
        </button>
      </div>
    </Drawer>
  );
}
