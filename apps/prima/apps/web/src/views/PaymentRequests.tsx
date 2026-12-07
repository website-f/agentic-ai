import { Select } from '../SearchSelect';
import { Named } from '../named';
import { useState } from 'react';
import { CheckCircleIcon, HourglassIcon, PlusIcon, TrayIcon, ArrowUUpLeftIcon } from '@phosphor-icons/react';
import { FinGuide } from './FinGuide';
import type { FinRequestAction } from '@prima/core';
import { api, type FinRequestList } from '../api';
import { useApp } from '../App';
import { Card, Empty, Facts, PageHead, Stat, Stats, Steps, type StepState } from '../kit';
import { SopHelp } from '../sop/SopHelp';
import { Chip, Drawer, ErrorNotice, Loading, dateLabel, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';
import { DataTable, type DtColumn, type DtFilter } from '../DataTable';
import '../styles/biz.css';
import { rm } from '../money';

/**
 * Payment requests (Fauzan, 1 Nov 2026): the company head creates the request and says what it is for; the head of that
 * department approves; Finance checks the calculation; the COO (or the Finance Director for Finance) approves; then
 * Finance prepares and pays it. The request's final approval is the payment's approval, never given twice.
 * Fauzan, 28 Nov 2026 ("Settle the gap"): HR's Teams Approvals templates become request types (rule FIN-REQUEST-KINDS);
 * each fixes the department and asks its own fields; JV expenses and loan disbursements are approved by the CEO alone.
 */

type Req = FinRequestList['requests'][number];
type Kind = FinRequestList['kinds'][number];

/** The type's own fields (pay month, vehicle, hostel and dates...). */
function KindFields({
  kind,
  values,
  onChange,
}: {
  kind: Kind | undefined;
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
}) {
  if (!kind || kind.fields.length === 0) return null;
  return (
    <>
      {kind.fields.map((fd) => (
        <Field key={fd.key} label={fd.label}>
          <input
            className="input"
            type={fd.type === 'month' ? 'month' : fd.type === 'date' ? 'date' : 'text'}
            inputMode={fd.type === 'count' ? 'numeric' : undefined}
            value={values[fd.key] ?? ''}
            onChange={(e) => onChange(fd.key, e.target.value)}
          />
        </Field>
      ))}
    </>
  );
}
const STATUS: Record<Req['status'], [Tone, string]> = {
  head_review: ['warn', 'With the department head'],
  od_review: ['warn', 'With the Operations Director'],
  finance_verify: ['warn', 'Finance checking the calculation'],
  final_approval: ['warn', 'Waiting for final approval'],
  approved: ['ok', 'Approved'],
  returned: ['crit', 'Returned to the company head'],
  cancelled: ['neutral', 'Cancelled'],
};
const ACT: Record<FinRequestAction, string> = {
  head: 'Approve as department head',
  od: 'Approve as Operations Director',
  verify: 'Calculation is correct',
  approve: 'Approve',
  return: 'Return',
  resubmit: 'Resubmit',
  cancel: 'Cancel',
};
const IN_PROGRESS: Req['status'][] = ['head_review', 'od_review', 'finance_verify', 'final_approval'];

function Field({ label, children, span }: { label: string; children: React.ReactNode; span?: boolean }) {
  return (
    <label className={span ? 'field bz-span' : 'field'}>
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

/** Where a request is in its chain: created, department head (when there is one), Operations Director (when there is one), Finance check, final approval, Finance pays. */
function chainSteps(r: Req): { label: string; state: StepState; note?: string }[] {
  const keys: ('created' | 'head' | 'od' | 'verify' | 'final' | 'pay')[] = [
    'created',
    ...(r.headName ? (['head'] as const) : []),
    ...(r.odName ? (['od'] as const) : []),
    'verify',
    'final',
    'pay',
  ];
  const label = {
    created: 'Created by the company head',
    head: `Approved by the ${r.headName}`,
    od: `Approved by the ${r.odName}`,
    verify: 'Calculation checked by Finance',
    final: `Approved by the ${r.finalName}`,
    pay: 'Finance pays',
  };
  const at: Record<Req['status'], number> = {
    head_review: keys.indexOf('head'),
    od_review: keys.indexOf('od'),
    finance_verify: keys.indexOf('verify'),
    final_approval: keys.indexOf('final'),
    approved: keys.indexOf('pay'),
    returned: 0,
    cancelled: 0,
  };
  const now = at[r.status];
  const stopped = r.status === 'returned' || r.status === 'cancelled';
  return keys.map((k, i) => ({
    label: label[k],
    state: stopped ? (i === 0 ? 'stopped' : 'todo') : i < now ? 'done' : i === now ? 'now' : 'todo',
    note:
      k === 'created' ? (stopped ? STATUS[r.status][1] : r.created.by) : k === 'pay' && r.paymentId ? `Payment ${r.paymentId}` : undefined,
  }));
}

/** A compact progress strip for a row: one segment per step of the chain. */
function Track({ r }: { r: Req }) {
  const steps = chainSteps(r);
  const done = steps.filter((s) => s.state === 'done').length;
  return (
    <span className="bz-pr-track" aria-label={`Step ${Math.min(done + 1, steps.length)} of ${steps.length}`}>
      {steps.map((s, i) => (
        <span key={i} data-state={s.state} />
      ))}
    </span>
  );
}

/** P107: "Other requests" as a data table: what, company, what it is for, needed by, payment, where it is, amount. */
const OTHER_COLUMNS: DtColumn<Req>[] = [
  { id: 'title', label: 'Request', value: (r) => r.title, render: (r) => <strong>{r.title}</strong>, phone: 'title' },
  { id: 'company', label: 'Company', value: (r) => r.companyName, phone: 'sub' },
  {
    id: 'for',
    label: 'For',
    value: (r) => `${r.kind && r.kind !== 'general' ? `${r.kindLabel} · ` : ''}${r.subjectLabel}${r.sector ? ` (${r.sector})` : ''}`,
    hideBelow: 1200,
  },
  { id: 'due', label: 'Needed by', value: (r) => r.dueOn, sort: 'date' },
  {
    id: 'payment',
    label: 'Payment',
    value: (r) => r.paymentId ?? '',
    render: (r) => (r.paymentId ? <span className="mono">{r.paymentId}</span> : '–'),
    hideBelow: 1400,
    phone: 'hidden',
  },
  {
    id: 'status',
    label: 'Status',
    value: (r) => STATUS[r.status][1],
    translate: true,
    render: (r) => (
      <span className="bz-pr-progress" style={{ marginTop: 0 }}>
        <Track r={r} />
        <Chip tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Chip>
      </span>
    ),
  },
  { id: 'amount', label: 'Amount', value: (r) => r.amount, sort: 'money', render: (r) => rm(r.amount) },
];
const OTHER_FILTERS: DtFilter<Req>[] = [
  {
    id: 'status',
    label: 'Status',
    value: (r) => r.status,
    options: (Object.keys(STATUS) as Req['status'][]).map((k) => ({ value: k, label: STATUS[k][1] })),
  },
  { id: 'company', label: 'Company', value: (r) => r.companyName },
  { id: 'kind', label: 'Type', value: (r) => r.kindLabel },
  { id: 'for', label: 'For', value: (r) => r.subjectLabel },
  {
    id: 'sector',
    label: 'Sites',
    value: (r) => r.sector,
    options: [
      { value: 'government', label: 'Government' },
      { value: 'private', label: 'Private' },
    ],
  },
];

export function PaymentRequestsView() {
  const [tick, setTick] = useState(0);
  const { data, error } = useLoad(() => api.finRequests(), [tick]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="payment requests" />
      </div>
    );
  const mine = data.requests.filter((r) => r.may.some((m) => m !== 'cancel'));
  const others = data.requests.filter((r) => !mine.includes(r));
  const sel = data.requests.find((r) => r.id === open) ?? null;
  const done = () => {
    setOpen(null);
    setAdding(false);
    setTick((t) => t + 1);
  };
  const sum = (list: Req[]) => rm(list.reduce((a, r) => a + r.amount, 0));
  const moving = data.requests.filter((r) => IN_PROGRESS.includes(r.status));
  const returned = data.requests.filter((r) => r.status === 'returned');
  const approved = data.requests.filter((r) => r.status === 'approved');
  return (
    <div className="page bz-pr-page">
      <PageHead
        title="Payment requests"
        sub="The company head, or a person the company head named, creates the request and chooses what it is for. The head of that department approves, Finance checks the calculation, and the COO (or the Finance Director, for Finance) approves. Finance then pays it; that final approval is the payment's approval. Nobody acts twice on a request, and a return sends it back to the company head for the whole chain again."
        actions={
          <>
            <SopHelp id="finance-payment-request" />
            {data.canCreate.length > 0 && (
              <button className="btn btn-primary" onClick={() => setAdding(true)}>
                <PlusIcon size={16} weight="bold" aria-hidden="true" />
                New payment request
              </button>
            )}
          </>
        }
      />
      <TypesSwitch data={data} onDone={done} />
      <Submitters data={data} onDone={done} />
      <Stats>
        <Stat
          label="Waiting for you"
          value={mine.length}
          note={mine.length ? sum(mine) : 'Nothing to act on'}
          tone={mine.length ? 'warn' : undefined}
          icon={<TrayIcon size={16} />}
        />
        <Stat
          label="In the chain"
          value={moving.length}
          note={moving.length ? sum(moving) : 'None moving'}
          tone="info"
          icon={<HourglassIcon size={16} />}
        />
        <Stat
          label="Returned"
          value={returned.length}
          note="Back with the company head"
          tone={returned.length ? 'crit' : undefined}
          icon={<ArrowUUpLeftIcon size={16} />}
        />
        <Stat
          label="Approved"
          value={approved.length}
          note={approved.length ? sum(approved) : 'Finance pays approved requests'}
          tone={approved.length ? 'ok' : undefined}
          icon={<CheckCircleIcon size={16} />}
        />
      </Stats>
      {(
        [
          ['Waiting for you', mine, 'Your step in the chain. Open one to approve, check or return it.'],
          ['Other requests', others, 'Requests you can see that are with someone else, or finished.'],
        ] as [string, Req[], string][]
      ).map(([title, list, sub]) => (
        <Card key={title} title={title} sub={sub} actions={<span className="bz-count">{list.length}</span>} flush>
          {list.length === 0 ? (
            <Empty
              title={data.requests.length ? 'None.' : 'No payment requests yet.'}
              action={
                !data.requests.length && title === 'Other requests' && data.canCreate.length > 0 ? (
                  <button className="btn btn-primary" onClick={() => setAdding(true)}>
                    <PlusIcon size={16} weight="bold" aria-hidden="true" />
                    New payment request
                  </button>
                ) : undefined
              }
            >
              {!data.requests.length && title === 'Other requests'
                ? 'A request starts here: say what it is for, and the chain of approvers follows.'
                : undefined}
            </Empty>
          ) : title === 'Other requests' ? (
            /* P107: every request ever, so a data table (search, filters, sort, pages; cards on a phone). */
            <DataTable
              label="Other requests"
              stateKey="payreq.others"
              rows={list}
              rowKey={(r) => r.id}
              columns={OTHER_COLUMNS}
              filters={OTHER_FILTERS}
              searchText={(r) => `${r.id} ${r.payee}`}
              onRowClick={(r) => setOpen(r.id)}
              rowTone={(r) => (r.status === 'returned' ? 'crit' : undefined)}
              rowEnd={(r) =>
                r.may.includes('resubmit') ? (
                  <button className="btn btn-sm btn-primary" aria-label={`Edit returned request ${r.title}`} onClick={() => setOpen(r.id)}>
                    Edit
                  </button>
                ) : null
              }
            />
          ) : (
            <ul className="bz-rows">
              {list.map((r) => (
                <li key={r.id} className="bz-pr-item">
                  <button
                    className="bz-row bz-pr-row"
                    data-tone={r.status === 'returned' ? 'crit' : title === 'Waiting for you' ? 'warn' : undefined}
                    onClick={() => setOpen(r.id)}
                  >
                    <span className="bz-row-main">
                      <span className="bz-row-title">{r.title}</span>
                      <span className="bz-row-meta">
                        {r.companyName} · {r.kind && r.kind !== 'general' ? `${r.kindLabel} · ` : ''}
                        {r.subjectLabel}
                        {r.sector ? ` (${r.sector})` : ''} · needed by {dateLabel(r.dueOn)}
                        {r.paymentId ? ` · payment ${r.paymentId}` : ''}
                      </span>
                      <span className="bz-pr-progress">
                        <Track r={r} />
                        <Chip tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Chip>
                      </span>
                    </span>
                    <span className="bz-row-side">
                      <span className="bz-amt bz-pr-amt">{rm(r.amount)}</span>
                    </span>
                  </button>
                  {r.may.includes('resubmit') && (
                    <button
                      className="btn btn-sm btn-primary bz-pr-edit"
                      aria-label={`Edit returned request ${r.title}`}
                      onClick={() => setOpen(r.id)}
                    >
                      Edit
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
      {sel && <RequestDrawer r={sel} kinds={data.kinds} onClose={() => setOpen(null)} onDone={done} />}
      {adding && <NewRequest data={data} onClose={() => setAdding(false)} onDone={done} />}
    </div>
  );
}

/**
 * Who submits payment requests (Fauzan, 29 Nov 2026: "Company leader or the person needed"): the company head, and the
 * people the company head names here for that company. Each name or removal needs a reason and is in the audit log.
 */
function Submitters({ data, onDone }: { data: FinRequestList; onDone: () => void }) {
  const act = useAction();
  const [pick, setPick] = useState<Record<string, string>>({});
  const [reason, setReason] = useState<Record<string, string>>({});
  if (!data.submitters.length) return null;
  const go = async (companyId: string, userId: string, on: boolean) => {
    const ok = await act.run(
      () => api.finSetRequestSubmitter(companyId, userId, on, reason[companyId] ?? ''),
      on ? 'Named to submit payment requests.' : 'Removed.',
    );
    if (ok) {
      setPick({ ...pick, [companyId]: '' });
      setReason({ ...reason, [companyId]: '' });
      onDone();
    }
  };
  return (
    <Card
      title="Who else submits payment requests"
      sub="You submit for your company. You can also name the person a payment needs, for example the one who keeps the HQ insurance or the hostel bills."
    >
      {data.submitters.map((c) => (
        <div key={c.companyId} className="stack" style={{ gap: 6, marginTop: 6 }}>
          {data.submitters.length > 1 && (
            <div className="small" style={{ fontWeight: 600 }}>
              {c.companyName}
            </div>
          )}
          {c.list.length === 0 && <div className="muted small">Nobody else yet.</div>}
          {c.list.map((x) => (
            <div key={x.userId} className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <span className="small">
                {x.name} · named by {x.by} {dateLabel(x.at.slice(0, 10))}: {x.reason}
              </span>
              <button
                className="btn btn-sm"
                disabled={act.busy || (reason[c.companyId] ?? '').trim().length < 10}
                onClick={() => go(c.companyId, x.userId, false)}
              >
                Remove
              </button>
            </div>
          ))}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Named label="Person">
              <Select
                className="select"
                aria-label="Person"
                value={pick[c.companyId] ?? ''}
                onChange={(e) => setPick({ ...pick, [c.companyId]: e.target.value })}
                searchable
              >
                <option value="">Choose a person</option>
                {c.candidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Named>
            <Named label="Reason">
              <input
                className="input"
                aria-label="Reason"
                placeholder="Reason (at least 10 letters)"
                value={reason[c.companyId] ?? ''}
                onChange={(e) => setReason({ ...reason, [c.companyId]: e.target.value })}
              />
            </Named>
            <button
              className="btn btn-sm btn-primary"
              disabled={act.busy || !pick[c.companyId] || (reason[c.companyId] ?? '').trim().length < 10}
              onClick={() => go(c.companyId, pick[c.companyId]!, true)}
            >
              Name
            </button>
          </div>
        </div>
      ))}
      <ErrorNotice error={act.error} />
    </Card>
  );
}

/**
 * HR's request types (guard pay, cleaner pay, hostel transit, JV, loans...) are off until the ACT Director checks them
 * against the real Teams forms and turns them on (Fauzan, 28 Nov 2026: "Let the button turn on by act director").
 */
function TypesSwitch({ data, onDone }: { data: FinRequestList; onDone: () => void }) {
  const act = useAction();
  const [reason, setReason] = useState('');
  const s = data.typesSwitch;
  if (!s.canSet && s.on) return null;
  const last = s.history[s.history.length - 1];
  return (
    <Card title="Request types from the Teams forms" actions={<Chip tone={s.on ? 'ok' : 'warn'}>{s.on ? 'On' : 'Off'}</Chip>}>
      <p className="muted small">
        {!s.installed
          ? 'Other kinds are not switched on yet; use Other payment. Ask IT.'
          : s.on
            ? 'Guard pay, cleaner pay, operations fuel and claims, vehicle servicing, asset cover, hostel transit, JV expenses and loan disbursements can be requested.'
            : 'Off until the ACT Director checks the types against the real Teams forms and turns them on. Until then only "Other payment" can be used.'}
        {last ? ` Last: ${last.on ? 'on' : 'off'} by ${last.by}, ${dateTimeLabel(last.at)}: ${last.reason}` : ''}
      </p>
      {s.canSet && s.installed && (
        <>
          <Field label={s.on ? 'Why turn them off' : 'What you checked against the Teams forms'}>
            <textarea className="textarea" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <button
            className={`btn btn-sm ${s.on ? '' : 'btn-primary'}`}
            disabled={act.busy || reason.trim().length < 10}
            onClick={async () => {
              const ok = await act.run(
                () => api.finSetRequestTypes(!s.on, reason),
                s.on ? 'Request types turned off.' : 'Request types turned on.',
              );
              if (ok) {
                setReason('');
                onDone();
              }
            }}
          >
            {s.on ? 'Turn off' : 'Turn on'}
          </button>
          <ErrorNotice error={act.error} />
        </>
      )}
    </Card>
  );
}

function RequestDrawer({ r, kinds, onClose, onDone }: { r: Req; kinds: Kind[]; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const { go, canOpen } = useApp();
  const [comment, setComment] = useState('');
  const kind = kinds.find((k) => k.id === (r.kind ?? 'general'));
  const [details, setDetails] = useState<Record<string, string>>(Object.fromEntries((r.details ?? []).map((d) => [d.key, d.value])));
  const [e, setE] = useState({
    title: r.title,
    purpose: r.purpose,
    amount: String(r.amount),
    payee: r.payee,
    dueOn: r.dueOn,
    calc: r.calc,
    docs: '',
  });
  const setF = (k: keyof typeof e) => (x: { target: { value: string } }) => setE((v) => ({ ...v, [k]: x.target.value }));
  const lastReturn = [...r.steps].reverse().find((s) => s.step === 'returned');
  const resubmit = async () => {
    const ok = await act.run(
      () =>
        api.finRequestStep(r.companyId, r.id, 'resubmit', {
          subject: r.subject,
          sector: r.sector,
          kind: r.kind ?? 'general',
          details,
          title: e.title,
          purpose: e.purpose,
          amount: Number(e.amount),
          payee: e.payee,
          dueOn: e.dueOn,
          calc: e.calc,
          evidence: [
            ...r.evidence,
            ...e.docs
              .split('\n')
              .map((x) => x.trim())
              .filter(Boolean),
          ],
          comment,
        }),
      'Corrected and sent along the chain again.',
    );
    if (ok) onDone();
  };
  const run = async (a: FinRequestAction) => {
    const ok = await act.run(() => api.finRequestStep(r.companyId, r.id, a, { comment }), `${ACT[a]}: done.`);
    if (ok) onDone();
  };
  return (
    <Drawer title={r.title} sub={`${r.companyName} · ${r.id}`} onClose={onClose}>
      <ErrorNotice error={act.error} />
      <div className="bz-pr-total">
        <strong className="bz-amt">{rm(r.amount)}</strong>
        <Chip tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Chip>
      </div>
      <section className="bz-sec">
        <h3>The chain</h3>
        <Steps steps={chainSteps(r)} />
      </section>
      <div className="bz-facts">
        <Facts
          items={[
            ['Type', r.kindLabel],
            ['For', `${r.subjectLabel}${r.sector ? ` (${r.sector} sites)` : ''}`],
            ...(r.details ?? []).map((d) => [d.label, d.value] as [string, string]),
            ['Pay to', r.payee],
            ['Needed by', dateLabel(r.dueOn)],
            ['Payment', r.paymentId ?? 'Not prepared yet'],
          ]}
        />
      </div>
      {/* P177b (workflow FIN-2, last step): an approved request is paid from Finance > Payments, choosing this request. */}
      {r.status === 'approved' && !r.paymentId && canOpen?.('finance') && (
        <p className="notice" data-tone="info">
          <span>
            Approved. Finance pays it from Finance › Payments: New payment, then choose this request. Its final approval is the payment's
            approval.
          </span>{' '}
          <button type="button" className="btn btn-sm btn-primary" onClick={() => go({ view: 'finance', tab: 'payments' })}>
            Open Finance › Payments
          </button>
        </p>
      )}
      <section className="bz-sec">
        <h3>Why</h3>
        <p className="bz-pr-text">{r.purpose}</p>
      </section>
      <section className="bz-sec">
        <h3>How the amount was worked out</h3>
        <p className="bz-pr-text">{r.calc}</p>
      </section>
      <section className="bz-sec">
        <h3>Documents</h3>
        {r.evidence.length === 0 ? (
          <p className="muted small">None listed.</p>
        ) : (
          <ul className="bz-pr-docs">
            {r.evidence.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ul>
        )}
      </section>
      <section className="bz-sec">
        <h3>History</h3>
        <ol className="bz-pr-history">
          <li>
            <span>Created by {r.created.by}</span>
            <time>{dateTimeLabel(r.created.at)}</time>
          </li>
          {r.steps.map((s, i) => (
            <li key={i}>
              <span>
                {s.step === 'od_approved' ? 'Operations Director approved' : s.step.replace('_', ' ')} by {s.by}
                {s.comment ? `: ${s.comment}` : ''}
              </span>
              <time>{dateTimeLabel(s.at)}</time>
            </li>
          ))}
        </ol>
      </section>
      {r.may.includes('resubmit') && (
        <section className="bz-act">
          <h3 className="bz-pr-act-title">Correct and resubmit</h3>
          <FinGuide id="fin.request.create" />
          {lastReturn && (
            <p className="notice" data-tone="warn">
              Returned by {lastReturn.by}: {lastReturn.comment}
            </p>
          )}
          <div className="bz-form">
            <Field label="What the payment is" span>
              <input className="input" value={e.title} onChange={setF('title')} />
            </Field>
            <Field label="Why it is needed" span>
              <textarea className="textarea" rows={2} value={e.purpose} onChange={setF('purpose')} />
            </Field>
            <KindFields kind={kind} values={details} onChange={(k, v) => setDetails((x) => ({ ...x, [k]: v }))} />
            <Field label="Amount (RM)">
              <input className="input" inputMode="decimal" value={e.amount} onChange={setF('amount')} />
            </Field>
            <Field label="Needed by">
              <input className="input" type="date" value={e.dueOn} onChange={setF('dueOn')} />
            </Field>
            <Field label="How the amount was worked out" span>
              <textarea className="textarea" rows={2} value={e.calc} onChange={setF('calc')} />
            </Field>
            <Field label="Who is paid" span>
              <input className="input" value={e.payee} onChange={setF('payee')} />
            </Field>
            <div className="bz-span bz-note">Documents attached (kept): {r.evidence.join(', ')}</div>
            <Field label="Add documents (one per line)" span>
              <textarea className="textarea" rows={2} value={e.docs} onChange={setF('docs')} />
            </Field>
            <Field label="What you changed" span>
              <textarea className="textarea" rows={2} value={comment} onChange={(x) => setComment(x.target.value)} />
            </Field>
          </div>
          <div className="bz-actions">
            <button className="btn btn-primary" disabled={act.busy || !(Number(e.amount) > 0)} onClick={() => void resubmit()}>
              Save and resubmit
            </button>
          </div>
        </section>
      )}
      {r.may.some((a) => a !== 'resubmit') && (
        <section className="bz-act">
          <h3 className="bz-pr-act-title">Your step</h3>
          <FinGuide id="fin.request.check" />
          <Field label="Comment (every step needs one; a return needs the reason)">
            <textarea className="textarea" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
          <div className="bz-actions">
            {r.may
              .filter((a) => a !== 'resubmit')
              .map((a) => (
                <button
                  key={a}
                  className={`btn ${a === 'return' || a === 'cancel' ? '' : 'btn-primary'}`}
                  disabled={act.busy || !comment.trim()}
                  onClick={() => void run(a)}
                >
                  {ACT[a]}
                </button>
              ))}
          </div>
        </section>
      )}
    </Drawer>
  );
}

function NewRequest({ data, onClose, onDone }: { data: FinRequestList; onClose: () => void; onDone: () => void }) {
  const act = useAction();
  const [f, setF] = useState({
    companyId: data.canCreate[0] ?? '',
    kind: 'general',
    subject: 'operations',
    sector: 'government',
    title: '',
    purpose: '',
    amount: '',
    payee: '',
    dueOn: '',
    calc: '',
    evidence: '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const [details, setDetails] = useState<Record<string, string>>({});
  const kind = data.kinds.find((k) => k.id === f.kind);
  const subjects = data.subjects.filter((s) => !kind || kind.subjects.includes(s.id));
  const subj = data.subjects.find((s) => s.id === f.subject);
  const pickKind = (id: string) => {
    const k = data.kinds.find((x) => x.id === id);
    setDetails({});
    setF((x) => ({
      ...x,
      kind: id,
      subject: k && !k.subjects.includes(x.subject as Kind['subjects'][number]) ? k.subjects[0] : x.subject,
    }));
  };
  const submit = async () => {
    const ok = await act.run(
      () =>
        api.finCreateRequest(f.companyId, {
          ...f,
          details,
          sector: f.subject === 'operations' ? f.sector : null,
          amount: Number(f.amount),
          evidence: f.evidence
            .split('\n')
            .map((x) => x.trim())
            .filter(Boolean),
        }),
      'Request created. It goes to the next person in the chain.',
    );
    if (ok) onDone();
  };
  return (
    <Drawer title="New payment request" sub="Choose what it is for; that decides who approves" onClose={onClose}>
      <FinGuide id="fin.request.create" />
      <ErrorNotice error={act.error} />
      <div className="bz-form">
        {data.canCreate.length > 1 && (
          <Field label="Company" span>
            <Select className="select" value={f.companyId} onChange={set('companyId')}>
              {data.canCreate.map((c) => (
                <option key={c} value={c}>
                  {data.companyNames?.[c] ?? c}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {data.kinds.length > 1 && (
          <Field label="Request type" span>
            <Select className="select" value={f.kind} onChange={(e) => pickKind(e.target.value)}>
              {data.kinds.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {kind && kind.id !== 'general' && <p className="bz-span muted small">{kind.hint}</p>}
        <Field label="What it is for" span={f.subject !== 'operations'}>
          <Select className="select" value={f.subject} onChange={set('subject')}>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
        {f.subject === 'operations' && (
          <Field label="Sites">
            <select className="select" value={f.sector} onChange={set('sector')}>
              <option value="government">Government (the Operations General Manager approves)</option>
              <option value="private">Private (the Operations Director approves)</option>
            </select>
          </Field>
        )}
        <p className="bz-span bz-pr-chain">
          Chain:{' '}
          {subj?.id === 'operations'
            ? f.sector === 'government'
              ? 'Operations General Manager'
              : 'Operations Director'
            : (subj?.head ?? 'no department head')}{' '}
          → Finance checks the calculation → {kind?.ceoOnly ? 'CEO' : subj?.final} → Finance pays.
        </p>
        <KindFields kind={kind} values={details} onChange={(k, v) => setDetails((x) => ({ ...x, [k]: v }))} />
        <Field label="What the payment is" span>
          <input className="input" value={f.title} onChange={set('title')} />
        </Field>
        <Field label="Why it is needed" span>
          <textarea className="textarea" rows={2} value={f.purpose} onChange={set('purpose')} />
        </Field>
        <Field label="Amount (RM)">
          <input className="input" inputMode="decimal" value={f.amount} onChange={set('amount')} />
        </Field>
        <Field label="Needed by">
          <input className="input" type="date" value={f.dueOn} onChange={set('dueOn')} />
        </Field>
        <Field label="How the amount was worked out (Finance checks it)" span>
          <textarea className="textarea" rows={2} value={f.calc} onChange={set('calc')} />
        </Field>
        <Field label="Who is paid" span>
          <input className="input" value={f.payee} onChange={set('payee')} />
        </Field>
        <Field label="Supporting documents, one per line (never bank passwords or account numbers)" span>
          <textarea className="textarea" rows={2} value={f.evidence} onChange={set('evidence')} />
        </Field>
      </div>
      <div className="bz-form-foot">
        <button className="btn btn-primary" disabled={act.busy} onClick={() => void submit()}>
          Create request
        </button>
      </div>
    </Drawer>
  );
}
