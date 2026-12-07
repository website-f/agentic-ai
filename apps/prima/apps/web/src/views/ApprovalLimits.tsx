import { Help } from '../help';
import { Named } from '../named';
import { useState } from 'react';
import { api } from '../api';
import { Chip, ErrorNotice, Loading, useAction, useLoad } from '../ui';
import '../styles/gov.css';
import { rmOr } from '../money';

const rm = rmOr('No limit');

// Approval value limits (Fauzan, 3 Nov 2026: "will set later in the app. create setting button in the app for ceo to
// decide"). Empty means no limit: the COO approves every staff claim, and the COO and the CEO approve every purchase.

const parse = (s: string): number | null => (s.trim() === '' ? null : Number(s));

export function ApprovalLimitsPanel() {
  const { data, error, reload } = useLoad(() => api.approvalLimits(), []);
  const [open, setOpen] = useState(false);
  const [claims, setClaims] = useState('');
  const [purchases, setPurchases] = useState('');
  const [online, setOnline] = useState('');
  const [comment, setComment] = useState('');
  const act = useAction();
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="approval limits" />;
  const start = () => {
    setClaims(data.claimsMax == null ? '' : String(data.claimsMax));
    setPurchases(data.purchasesMax == null ? '' : String(data.purchasesMax));
    setOnline(data.onlineBuyMax == null ? '' : String(data.onlineBuyMax));
    setComment('');
    setOpen(true);
  };
  const save = () =>
    act
      .run(
        () => api.setApprovalLimits({ claimsMax: parse(claims), purchasesMax: parse(purchases), onlineBuyMax: parse(online), comment }),
        'Approval limits saved.',
      )
      .then((r) => {
        if (r === undefined) return;
        setOpen(false);
        reload();
      });
  return (
    <section className="k-card" aria-labelledby="limits-title">
      <div className="k-card-head">
        <div className="k-card-title">
          <h2 id="limits-title">Approval limits</h2>
        </div>
        <div className="k-card-actions">
          <Chip tone={data.claimsMax == null && data.purchasesMax == null ? 'info' : 'ok'}>
            {data.set ? `Set by ${data.set.by}` : 'Not set'}
          </Chip>
          {data.canSet && !open && (
            <button className="btn btn-sm" onClick={start}>
              Change limits
            </button>
          )}
        </div>
      </div>
      <div className="k-card-body gv-stack-sm">
        <Help className="gv-intro">
          Small amounts you choose skip a leader's step. Empty means no limit: the COO approves every staff claim, and the COO and the CEO
          approve every purchase. HR's check, the company head's verification and Procurement's three quotes always stay.
        </Help>
        <div className="gv-limits">
          <div className="gv-limit">
            <span className="gv-limit-label">Staff claims final without the COO, up to</span>
            <span className="gv-limit-value">{rm(data.claimsMax)}</span>
            <span className="muted small">After HR checks and the company head verifies</span>
          </div>
          <div className="gv-limit">
            <span className="gv-limit-label">Purchases approved by the COO alone, up to</span>
            <span className="gv-limit-value">{rm(data.purchasesMax)}</span>
            <span className="muted small">Above this, the CEO approves too</span>
          </div>
          <div className="gv-limit">
            <span className="gv-limit-label">Buying from an online platform (Shopee, Lazada), up to</span>
            <span className="gv-limit-value">{data.onlineBuyMax == null ? 'Off' : rm(data.onlineBuyMax)}</span>
            <span className="muted small">
              Finance approves the payment first; the listing screenshot and the platform receipt are kept
            </span>
          </div>
        </div>
        {data.set && (
          <p className="muted small">
            Last change: {data.set.by}, {data.set.at.slice(0, 16).replace('T', ' ')}: {data.set.comment}
          </p>
        )}
        {data.canSet && open && (
          <div className="gv-box">
            <div className="gv-form">
              <label className="field">
                <span className="label">Staff claims without the COO, up to RM (empty = no limit)</span>
                <input
                  className="input"
                  inputMode="decimal"
                  aria-label="Staff claims limit"
                  value={claims}
                  onChange={(e) => setClaims(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="label">Purchases without the CEO, up to RM (empty = no limit)</span>
                <input
                  className="input"
                  inputMode="decimal"
                  aria-label="Purchases limit"
                  value={purchases}
                  onChange={(e) => setPurchases(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="label">Buying from an online platform, up to RM (empty = off)</span>
                <input
                  className="input"
                  inputMode="decimal"
                  aria-label="Online buying limit"
                  value={online}
                  onChange={(e) => setOnline(e.target.value)}
                />
              </label>
              <label className="field gv-span">
                <span className="label">Why</span>
                <input
                  className="input"
                  aria-label="Why"
                  placeholder="Why (needed)"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                />
              </label>
            </div>
            <ErrorNotice error={act.error} />
            <div className="gv-form-foot">
              <button className="btn btn-primary btn-sm" disabled={act.busy || comment.trim().length < 3} onClick={save}>
                Save
              </button>
              <button className="btn btn-sm" disabled={act.busy} onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

// B3 (Fauzan, 14 Nov 2026 "No skipping. We run also."): office staff leave goes HR, then the Vice Chairman consents.
// The CEO can switch the Vice Chairman's step off (HR's approval is then final) and on again, always with a reason.
export function StaffLeaveVcPanel() {
  const { data, error, reload } = useLoad(() => api.staffLeaveVc(), []);
  const [reason, setReason] = useState('');
  const act = useAction();
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="leave consent setting" />;
  const save = (on: boolean, scope?: 'all' | 'unpaid') =>
    act
      .run(() => api.setStaffLeaveVc({ on, scope, reason }), 'Leave setting saved.')
      .then((r) => {
        if (r === undefined) return;
        setReason('');
        reload();
      });
  const last = data.history[0];
  return (
    <section className="panel" aria-labelledby="leave-vc-title">
      <div className="panel-head">
        <h2 id="leave-vc-title">Office staff leave: Vice Chairman's consent</h2>
        <Help className="muted small">
          {!data.on
            ? "HR's approval is final. Leave already waiting for the Vice Chairman still waits."
            : data.scope === 'unpaid'
              ? "Leave paid from the person's balance ends at HR. Only unpaid leave goes to the Vice Chairman, whose answer the CoS or HR records."
              : 'HR approves office staff leave, then the Vice Chairman consents (the CoS or HR records his answer).'}
        </Help>
        <Chip tone={data.on ? 'ok' : 'info'}>{data.on ? 'On' : 'Off'}</Chip>
      </div>
      {last && (
        <div className="muted small">
          Last change: {last.by}, {last.at.slice(0, 16).replace('T', ' ')}: {last.reason}
        </div>
      )}
      {data.canSet && (
        <div className="row" style={{ marginTop: 8, gap: 6 }}>
          <Named label="Why">
            <input
              className="input"
              aria-label="Why"
              placeholder="Why (needed)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Named>
          <button className="btn btn-sm" disabled={act.busy || reason.trim().length < 5} onClick={() => save(!data.on, data.scope)}>
            {data.on ? 'Switch off' : 'Switch on'}
          </button>
          {data.on && (
            <button
              className="btn btn-sm"
              disabled={act.busy || reason.trim().length < 5}
              onClick={() => save(true, data.scope === 'unpaid' ? 'all' : 'unpaid')}
            >
              {data.scope === 'unpaid' ? 'Send all leave to the Vice Chairman' : 'Only unpaid leave to the Vice Chairman'}
            </button>
          )}
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}
