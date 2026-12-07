import { useState } from 'react';
import type { ProofInput } from '@prima/core';
import { api, type GateOpeningView } from '../api';
import { Chip, ErrorNotice, Loading, dateTimeLabel, useAction, useLoad } from '../ui';
import { ProofPicker } from './Proof';

/**
 * Prima Home may open a site gate only with the company's signed, written consent (Fauzan, 4 Dec 2026; rule
 * GATE-OPEN-CONSENT). The company office records the signed letter with the scan; a second person confirms it (the
 * company manager, or the CEO or COO when the company manager recorded it). The company manager, the CEO or the COO
 * withdraws it at once. Every request from Prima Home is in the log below, allowed or refused.
 */
export function GateOpeningSection({ companyId, siteId }: { companyId: string; siteId?: string }) {
  const [v, setV] = useState(0);
  const { data, error } = useLoad(() => api.gateOpening(companyId), [companyId, v]);
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="gate opening consent" />;
  return <Body data={data} siteId={siteId} reload={() => setV((x) => x + 1)} />;
}

function Body({ data, siteId, reload }: { data: GateOpeningView; siteId?: string; reload: () => void }) {
  const act = useAction();
  const [recording, setRecording] = useState(false);
  const [comment, setComment] = useState('');
  if (!data.installed)
    return (
      <p className="muted small">
        Prima Home gate opening is not switched on yet (module gate-open-consent-v1). It stays off for every site.
      </p>
    );
  const a = data.consent?.active ?? null;
  const p = data.consent?.pending ?? null;
  const here = siteId ? data.sites.find((s) => s.id === siteId) : null;
  const log = siteId ? data.log.filter((x) => x.siteId === siteId) : data.log;
  const decide = (op: 'confirm' | 'return' | 'withdraw') =>
    act
      .run(
        () => api.gateOpeningAct(data.companyId, { op, comment, recordedAt: p?.recordedAt }),
        {
          confirm: 'Consent confirmed: Prima Home may open gates at the listed sites',
          return: 'Letter sent back',
          withdraw: 'Withdrawn: Prima Home may not open any gate of this company',
        }[op],
      )
      .then((r) => {
        if (r !== undefined) {
          setComment('');
          reload();
        }
      });
  return (
    <div data-gate-opening style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <p className="muted small">
        Prima Home (the residents' app) may open a gate only at sites in {data.companyName}'s signed letter, once a second person has
        confirmed it. Off until then. Prima Secure answers yes or no and keeps every request; the barrier is moved by the site's own gate
        system.
      </p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {here && (
          <Chip tone={here.covered ? 'ok' : 'neutral'}>{here.covered ? 'This site: Prima Home may open the gate' : 'This site: off'}</Chip>
        )}
        <Chip tone={a ? 'ok' : 'neutral'}>
          {a
            ? `Consent version ${a.version} in force, ${a.siteIds.length} ${a.siteIds.length === 1 ? 'site' : 'sites'}`
            : 'No confirmed consent'}
        </Chip>
        {p && <Chip tone="warn">A letter waits for a second person</Chip>}
      </div>
      {a && (
        <div className="small">
          Signed by {a.signedBy} ({a.signedRole}) on {a.signedOn}
          {a.until ? `, until ${a.until}` : ''}. Recorded by {a.recordedBy.name}, confirmed by {a.confirmedBy.name} on{' '}
          {a.confirmedAt.slice(0, 10)}: {a.comment}
          {a.docs.length > 0 && <span className="muted"> · Letter: {a.docs.map((d) => d.name).join(', ')}</span>}
        </div>
      )}
      {p && (
        <div className="small" data-gate-opening-pending>
          Waiting: signed by {p.signedBy} ({p.signedRole}) on {p.signedOn}
          {p.until ? `, until ${p.until}` : ''}, for {p.siteIds.length} sites (
          {data.sites
            .filter((s) => p.siteIds.includes(s.id))
            .map((s) => s.code)
            .join(', ')}
          ). Recorded by {p.recordedBy.name}.
          {p.docs.length > 0 && <span className="muted"> Letter: {p.docs.map((d) => d.name).join(', ')}</span>}
        </div>
      )}
      <ErrorNotice error={act.error} />
      {(data.canConfirm || data.canWithdraw) && (
        <label className="field">
          <span className="label">{data.canConfirm ? 'Comment (checked against the signed letter)' : 'Reason to withdraw'}</span>
          <input className="input" value={comment} maxLength={600} onChange={(e) => setComment(e.target.value)} />
        </label>
      )}
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {data.canConfirm && (
          <>
            <button className="btn btn-primary" disabled={act.busy || comment.trim().length < 5} onClick={() => void decide('confirm')}>
              Confirm the letter
            </button>
            <button className="btn" disabled={act.busy || comment.trim().length < 5} onClick={() => void decide('return')}>
              Send back
            </button>
          </>
        )}
        {data.canWithdraw && !data.canConfirm && (
          <button
            data-step="final"
            className="btn btn-danger"
            disabled={act.busy || comment.trim().length < 5}
            onClick={() => void decide('withdraw')}
          >
            Withdraw the consent
          </button>
        )}
        {data.canRecord && !recording && (
          <button className="btn btn-sm" onClick={() => setRecording(true)}>
            {a ? 'Record a new signed letter' : 'Record the signed letter'}
          </button>
        )}
      </div>
      {recording && <RecordLetter data={data} onDone={() => (setRecording(false), reload())} />}
      <h4 style={{ margin: '6px 0 0' }}>Gate opening log{siteId ? ' for this site' : ''}</h4>
      <div className="list">
        {log.length === 0 && <div className="empty">No requests from Prima Home in the last {data.rule.value.logDays} days.</div>}
        {log.map((x) => (
          <div key={x.id} className="list-item">
            <div>
              <div>
                {x.gate} at {x.siteName} · {x.askedBy} · visit {x.visitRef}
              </div>
              <div className="muted small">
                {dateTimeLabel(x.receivedAt)} · {x.why}
              </div>
            </div>
            <Chip tone={x.decision === 'allowed' ? 'ok' : 'warn'}>{x.decision === 'allowed' ? 'Allowed' : 'Refused'}</Chip>
          </div>
        ))}
      </div>
    </div>
  );
}

function RecordLetter({ data, onDone }: { data: GateOpeningView; onDone: () => void }) {
  const act = useAction();
  const [siteIds, setSiteIds] = useState<string[]>([]);
  const [signedBy, setSignedBy] = useState('');
  const [signedRole, setSignedRole] = useState('');
  const [signedOn, setSignedOn] = useState('');
  const [until, setUntil] = useState('');
  const [note, setNote] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const toggle = (id: string) => setSiteIds((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  return (
    <section className="panel" data-gate-opening-record>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span className="label">Sites the letter covers</span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 220, overflow: 'auto' }}>
          {data.sites.map((s) => (
            <label key={s.id} className="row small" style={{ gap: 6 }}>
              <input type="checkbox" checked={siteIds.includes(s.id)} onChange={() => toggle(s.id)} />
              {s.code} {s.name}
            </label>
          ))}
        </div>
        <label className="field">
          <span className="label">Signed for the company by</span>
          <input className="input" value={signedBy} maxLength={120} onChange={(e) => setSignedBy(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Their post</span>
          <input
            className="input"
            value={signedRole}
            maxLength={80}
            onChange={(e) => setSignedRole(e.target.value)}
            placeholder="e.g. Director"
          />
        </label>
        <label className="field">
          <span className="label">Date signed</span>
          <input className="input" type="date" value={signedOn} onChange={(e) => setSignedOn(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Ends on (if the letter says)</span>
          <input className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Note (optional)</span>
          <input className="input" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </label>
        <span className="label">The scanned signed letter</span>
        <ProofPicker site={null} refText="Gate opening consent" items={proof} onChange={setProof} documentsOnly required noLinks />
        <ErrorNotice error={act.error} />
        <div className="row" style={{ gap: 8 }}>
          <button
            className="btn btn-primary"
            disabled={act.busy || !siteIds.length || !signedBy.trim() || !signedRole.trim() || !signedOn || !proof.length}
            onClick={async () => {
              const r = await act.run(
                () =>
                  api.gateOpeningAct(data.companyId, {
                    op: 'record',
                    siteIds,
                    signedBy,
                    signedRole,
                    signedOn,
                    until: until || null,
                    proof,
                    comment: note,
                  }),
                'Letter recorded: it waits for a second person to confirm',
              );
              if (r !== undefined) onDone();
            }}
          >
            Record the letter
          </button>
          <button className="btn btn-ghost" onClick={onDone}>
            Close
          </button>
        </div>
      </div>
    </section>
  );
}
