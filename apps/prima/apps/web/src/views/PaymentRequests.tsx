import { Help } from '../help';
import { useState } from 'react';
import { FinGuide } from './FinGuide';
import type { FinRequestAction } from '@prima/core';
import { api, type FinRequestList } from '../api';
import { Chip, Drawer, ErrorNotice, Loading, dateLabel, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';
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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field" style={{ display: 'block', marginBottom: 8 }}>
      <span className="small muted">{label}</span>
      {children}
    </label>
  );
}

export function PaymentRequestsView() {
  const [tick, setTick] = useState(0);
  const { data, error } = useLoad(() => api.finRequests(), [tick]);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="payment requests" />;
  const mine = data.requests.filter((r) => r.may.some((m) => m !== 'cancel'));
  const others = data.requests.filter((r) => !mine.includes(r));
  const sel = data.requests.find((r) => r.id === open) ?? null;
  const done = () => {
    setOpen(null);
    setAdding(false);
    setTick((t) => t + 1);
  };
  return (
    <div className="page">
      <h2>Payment requests</h2>
      <Help className="notice" data-tone="info">
        The company head, or a person the company head named, creates the request and chooses what it is for. The head of that department
        approves, Finance checks the calculation, and the COO (or the Finance Director, for Finance) approves. Finance then pays it; that
        final approval is the payment&apos;s approval. Nobody acts twice on a request, and a return sends it back to the company head for
        the whole chain again.
      </Help>
      <TypesSwitch data={data} onDone={done} />
      <Submitters data={data} onDone={done} />
      {data.canCreate.length > 0 && (
        <div className="row" style={{ marginBottom: 8 }}>
          <button className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>
            New payment request
          </button>
        </div>
      )}
      {[
        ['Waiting for you', mine],
        ['Other requests', others],
      ].map(([title, list]) => (
        <section className="panel" key={title as string}>
          <div className="panel-head">
            <h3>{title as string}</h3>
            <span className="muted small">{(list as Req[]).length}</span>
          </div>
          <div className="list">
            {(list as Req[]).length === 0 && <div className="empty">None.</div>}
            {(list as Req[]).map((r) => (
              <div key={r.id} className="row" style={{ gap: 6, alignItems: 'stretch' }}>
                <button
                  className="list-item"
                  style={{ flex: 1, textAlign: 'left', flexWrap: 'wrap', gap: 6 }}
                  onClick={() => setOpen(r.id)}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>
                      {r.title} · {rm(r.amount)}
                    </div>
                    <div className="muted small">
                      {r.companyName} · {r.kind && r.kind !== 'general' ? `${r.kindLabel} · ` : ''}
                      {r.subjectLabel}
                      {r.sector ? ` (${r.sector})` : ''} · needed by {dateLabel(r.dueOn)}
                      {r.paymentId ? ` · payment ${r.paymentId}` : ''}
                    </div>
                  </div>
                  <Chip tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Chip>
                </button>
                {r.may.includes('resubmit') && (
                  <button
                    className="btn btn-sm btn-primary"
                    style={{ alignSelf: 'center' }}
                    aria-label={`Edit returned request ${r.title}`}
                    onClick={() => setOpen(r.id)}
                  >
                    Edit
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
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
    <section className="panel" style={{ padding: 12 }}>
      <strong>Who else submits payment requests</strong>
      <p className="muted small">
        You submit for your company. You can also name the person a payment needs, for example the one who keeps the HQ insurance or the
        hostel bills.
      </p>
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
            <select
              className="select"
              aria-label="Person"
              value={pick[c.companyId] ?? ''}
              onChange={(e) => setPick({ ...pick, [c.companyId]: e.target.value })}
            >
              <option value="">Choose a person</option>
              {c.candidates.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              className="input"
              aria-label="Reason"
              placeholder="Reason (at least 10 letters)"
              value={reason[c.companyId] ?? ''}
              onChange={(e) => setReason({ ...reason, [c.companyId]: e.target.value })}
            />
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
    </section>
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
    <section className="panel" style={{ padding: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <strong>Request types from the Teams forms</strong>
        <Chip tone={s.on ? 'ok' : 'warn'}>{s.on ? 'On' : 'Off'}</Chip>
      </div>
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
    </section>
  );
}

function RequestDrawer({ r, kinds, onClose, onDone }: { r: Req; kinds: Kind[]; onClose: () => void; onDone: () => void }) {
  const act = useAction();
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
  const chain = [
    ['Created by the company head', r.created.by],
    ...(r.headName ? [[`Approved by the ${r.headName}`, null]] : []),
    ...(r.odName ? [[`Approved by the ${r.odName}`, null]] : []),
    ['Calculation checked by Finance', null],
    [`Approved by the ${r.finalName}`, null],
  ];
  return (
    <Drawer title={`${r.title} · ${rm(r.amount)}`} sub={`${r.companyName} · ${r.id}`} onClose={onClose}>
      <ErrorNotice error={act.error} />
      <section className="panel">
        <div className="list">
          <div className="list-item">
            <span>Status</span>
            <Chip tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Chip>
          </div>
          <div className="list-item">
            <span>Type</span>
            <span>{r.kindLabel}</span>
          </div>
          <div className="list-item">
            <span>For</span>
            <span>
              {r.subjectLabel}
              {r.sector ? ` (${r.sector} sites)` : ''}
            </span>
          </div>
          {(r.details ?? []).map((d) => (
            <div key={d.key} className="list-item">
              <span>{d.label}</span>
              <span>{d.value}</span>
            </div>
          ))}
          <div className="list-item">
            <span>Pay to</span>
            <span>{r.payee}</span>
          </div>
          <div className="list-item">
            <span>Why</span>
            <span>{r.purpose}</span>
          </div>
          <div className="list-item">
            <span>How the amount was worked out</span>
            <span>{r.calc}</span>
          </div>
          <div className="list-item">
            <span>Documents</span>
            <span>{r.evidence.join(', ')}</span>
          </div>
          <div className="list-item">
            <span>The chain</span>
            <span>{chain.map((c) => c[0]).join(' → ')} → Finance pays</span>
          </div>
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h3>History</h3>
        </div>
        <div className="list">
          <div className="list-item small">
            Created by {r.created.by}, {dateTimeLabel(r.created.at)}
          </div>
          {r.steps.map((s, i) => (
            <div key={i} className="list-item small">
              {s.step === 'od_approved' ? 'Operations Director approved' : s.step.replace('_', ' ')} by {s.by}, {dateTimeLabel(s.at)}
              {s.comment ? `: ${s.comment}` : ''}
            </div>
          ))}
        </div>
      </section>
      {r.may.includes('resubmit') && (
        <section className="panel" style={{ padding: 12 }}>
          <div className="panel-head">
            <h3>Correct and resubmit</h3>
          </div>
          <FinGuide id="fin.request.create" />
          {lastReturn && (
            <p className="notice" data-tone="warn">
              Returned by {lastReturn.by}: {lastReturn.comment}
            </p>
          )}
          <Field label="What the payment is">
            <input className="input" value={e.title} onChange={setF('title')} />
          </Field>
          <Field label="Why it is needed">
            <textarea className="textarea" rows={2} value={e.purpose} onChange={setF('purpose')} />
          </Field>
          <KindFields kind={kind} values={details} onChange={(k, v) => setDetails((x) => ({ ...x, [k]: v }))} />
          <Field label="Amount (RM)">
            <input className="input" inputMode="decimal" value={e.amount} onChange={setF('amount')} />
          </Field>
          <Field label="How the amount was worked out">
            <textarea className="textarea" rows={2} value={e.calc} onChange={setF('calc')} />
          </Field>
          <Field label="Who is paid">
            <input className="input" value={e.payee} onChange={setF('payee')} />
          </Field>
          <Field label="Needed by">
            <input className="input" type="date" value={e.dueOn} onChange={setF('dueOn')} />
          </Field>
          <div className="muted small">Documents attached (kept): {r.evidence.join(', ')}</div>
          <Field label="Add documents (one per line)">
            <textarea className="textarea" rows={2} value={e.docs} onChange={setF('docs')} />
          </Field>
          <Field label="What you changed">
            <textarea className="textarea" rows={2} value={comment} onChange={(x) => setComment(x.target.value)} />
          </Field>
          <button className="btn btn-sm btn-primary" disabled={act.busy || !(Number(e.amount) > 0)} onClick={() => void resubmit()}>
            Save and resubmit
          </button>
        </section>
      )}
      {r.may.some((a) => a !== 'resubmit') && (
        <section className="panel">
          <FinGuide id="fin.request.check" />
          <Field label="Comment (every step needs one; a return needs the reason)">
            <textarea className="textarea" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {r.may
              .filter((a) => a !== 'resubmit')
              .map((a) => (
                <button
                  key={a}
                  className={`btn btn-sm ${a === 'return' || a === 'cancel' ? '' : 'btn-primary'}`}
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
      {data.canCreate.length > 1 && (
        <Field label="Company">
          <select className="select" value={f.companyId} onChange={set('companyId')}>
            {data.canCreate.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </Field>
      )}
      {data.kinds.length > 1 && (
        <Field label="Request type">
          <select className="select" value={f.kind} onChange={(e) => pickKind(e.target.value)}>
            {data.kinds.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      {kind && kind.id !== 'general' && <p className="muted small">{kind.hint}</p>}
      <Field label="What it is for">
        <select className="select" value={f.subject} onChange={set('subject')}>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>
      {f.subject === 'operations' && (
        <Field label="Sites">
          <select className="select" value={f.sector} onChange={set('sector')}>
            <option value="government">Government (the Operations General Manager approves)</option>
            <option value="private">Private (the Operations Director approves)</option>
          </select>
        </Field>
      )}
      <Help className="muted small">
        Chain:{' '}
        {subj?.id === 'operations'
          ? f.sector === 'government'
            ? 'Operations General Manager'
            : 'Operations Director'
          : (subj?.head ?? 'no department head')}{' '}
        → Finance checks the calculation → {kind?.ceoOnly ? 'CEO' : subj?.final} → Finance pays.
      </Help>
      <KindFields kind={kind} values={details} onChange={(k, v) => setDetails((x) => ({ ...x, [k]: v }))} />
      <Field label="What the payment is">
        <input className="input" value={f.title} onChange={set('title')} />
      </Field>
      <Field label="Why it is needed">
        <textarea className="textarea" rows={2} value={f.purpose} onChange={set('purpose')} />
      </Field>
      <Field label="Amount (RM)">
        <input className="input" inputMode="decimal" value={f.amount} onChange={set('amount')} />
      </Field>
      <Field label="How the amount was worked out (Finance checks it)">
        <textarea className="textarea" rows={2} value={f.calc} onChange={set('calc')} />
      </Field>
      <Field label="Who is paid">
        <input className="input" value={f.payee} onChange={set('payee')} />
      </Field>
      <Field label="Needed by">
        <input className="input" type="date" value={f.dueOn} onChange={set('dueOn')} />
      </Field>
      <Field label="Supporting documents, one per line (never bank passwords or account numbers)">
        <textarea className="textarea" rows={2} value={f.evidence} onChange={set('evidence')} />
      </Field>
      <button className="btn btn-primary" disabled={act.busy} onClick={() => void submit()}>
        Create request
      </button>
    </Drawer>
  );
}
