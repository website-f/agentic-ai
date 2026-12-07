import { useState } from 'react';
import type { SiteDeviceLinkView } from '@prima/core';
import { api } from '../api';
import { Chip, ErrorNotice, Loading, useAction, useLoad, type Tone } from '../ui';

/**
 * The shared site phone's Prima device code (Fauzan, 30 Nov 2026: decision card "Prima device code"; rule
 * SITE-DEVICE-LINK). No person signs in as the site phone: the OM asks IT for a code, IT approves, the OM shows the code
 * once at the post and types it on the phone, and IT, the CEO or the OM can cut the phone off. Every guard still signs
 * each line on the phone with their own staff number and PIN.
 */

const STATUS: Record<SiteDeviceLinkView['status'], { t: string; tone: Tone }> = {
  requested: { t: 'Waiting for IT', tone: 'warn' },
  refused: { t: 'Refused by IT', tone: 'neutral' },
  approved: { t: 'Approved, code not used yet', tone: 'info' },
  enrolled: { t: 'Phone set up', tone: 'ok' },
  revoked: { t: 'Cut off', tone: 'neutral' },
};

type SiteBoard = { installed: boolean; canRequest: boolean; canCutOff: boolean; meId?: string; links: SiteDeviceLinkView[] };
type ItBoard = { installed: boolean; canDecide?: boolean; meId?: string; links: SiteDeviceLinkView[] };

const when = (t: string | null) => (t ? `${t.slice(0, 10)} ${t.slice(11, 16)}` : '');

function LinkLine({ l, children }: { l: SiteDeviceLinkView; children?: React.ReactNode }) {
  const s = STATUS[l.status];
  return (
    <div className="list-item" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }} data-site-phone={l.id}>
      <div style={{ flex: 1, minWidth: 220 }}>
        <div>
          <Chip tone={s.tone}>{s.t}</Chip> <b>{l.siteCode}</b> {l.siteName}
          {l.phoneLabel ? ` · ${l.phoneLabel}` : ''}
        </div>
        <div className="muted small">
          Asked by {l.requestedBy} {when(l.requestedAt)}: {l.reason}
          {l.decidedBy && ` · ${l.status === 'refused' ? 'Refused' : 'Approved'} by ${l.decidedBy}: ${l.decisionNote}`}
          {l.enrolledAt && ` · Set up ${when(l.enrolledAt)}`}
          {l.lastSeenAt && l.status === 'enrolled' && ` · Last used ${when(l.lastSeenAt)}`}
          {l.endedAt && ` · Cut off by ${l.endedBy} ${when(l.endedAt)}: ${l.endReason}`}
          {l.codeLive && ` · A code is showing until ${when(l.codeExpiresAt)}`}
        </div>
      </div>
      {children}
    </div>
  );
}

function CutOff({ id }: { id: string }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  if (!open)
    return (
      <button data-no-confirm="" className="btn btn-sm" onClick={() => setOpen(true)}>
        Cut off
      </button>
    );
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <input
        className="input"
        placeholder="Why (for example: phone lost)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        aria-label="Reason to cut off"
      />
      <button
        data-step="final"
        className="btn btn-sm btn-danger"
        disabled={act.busy}
        onClick={() => act.run(() => api.siteDeviceAct('revoke', { id, reason }), 'Phone cut off. It stops at its next request.')}
      >
        Cut off now
      </button>
      {act.error && (
        <span className="small" style={{ color: 'var(--crit)' }}>
          {act.error.message}
        </span>
      )}
    </div>
  );
}

function ShowCode({ id }: { id: string }) {
  const act = useAction();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  if (code)
    return (
      <div className="notice" data-tone="info" style={{ minWidth: 220 }}>
        <div className="small">
          Type this on the site phone (Set up this site phone). It works once, until {code.expiresAt.slice(11, 16)}.
        </div>
        <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: 2, fontFamily: 'monospace' }} data-device-code>
          {code.code}
        </div>
        <div className="muted small">Do not send it by WhatsApp or email. It is not shown again; press Show code for a new one.</div>
      </div>
    );
  return (
    <>
      <button
        className="btn btn-sm btn-primary"
        disabled={act.busy}
        onClick={() => act.run(async () => setCode((await api.siteDeviceAct('showCode', { id })) as { code: string; expiresAt: string }))}
      >
        Show code
      </button>
      {act.error && (
        <span className="small" style={{ color: 'var(--crit)' }}>
          {act.error.message}
        </span>
      )}
    </>
  );
}

/** In the site drawer: this site's phones, for the OM (ask, show the code, cut off) and the company (view). */
export function SitePhonesSection({ siteId }: { siteId: string }) {
  const board = useLoad(() => api.siteDeviceAct('board', { siteId }) as Promise<SiteBoard>, [siteId]);
  const act = useAction();
  const [reason, setReason] = useState('');
  if (board.error) return <ErrorNotice error={board.error} />;
  if (!board.data) return <Loading what="site phones" />;
  const d = board.data;
  if (!d.installed)
    return <div className="muted small">Site phone sign-in is not installed in this database yet (module site-device-links-v1).</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span className="muted small">
        No person signs in as the site phone. It stays at the post, locked to this site. Each guard signs every line on it with their own
        staff number and PIN. The OM asks IT for a one-time code, shows it here at the post and types it on the phone.
      </span>
      {d.canRequest && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <input
            className="input"
            placeholder="Why (for example: new phone for the guard post)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-label="Reason for a site phone"
          />
          <button
            className="btn btn-sm"
            disabled={act.busy}
            onClick={() =>
              act.run(() => api.siteDeviceAct('request', { siteId, reason }), 'Sent to IT for approval.').then((r) => r && setReason(''))
            }
          >
            Ask IT for a site phone code
          </button>
          {act.error && (
            <span className="small" style={{ color: 'var(--crit)' }}>
              {act.error.message}
            </span>
          )}
        </div>
      )}
      <div className="list">
        {d.links.length === 0 && <div className="empty">No site phone set up yet.</div>}
        {d.links.map((l) => (
          <LinkLine key={l.id} l={l}>
            {l.status === 'approved' && l.requestedById === d.meId && <ShowCode id={l.id} />}
            {d.canCutOff && (l.status === 'enrolled' || l.status === 'approved') && <CutOff id={l.id} />}
          </LinkLine>
        ))}
      </div>
    </div>
  );
}

function Decide({ id }: { id: string }) {
  const act = useAction();
  const [note, setNote] = useState('');
  return (
    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
      <input
        className="input"
        placeholder="Comment"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        aria-label="Comment on the request"
      />
      <button
        className="btn btn-sm btn-primary"
        disabled={act.busy}
        onClick={() =>
          act.run(() => api.siteDeviceAct('decide', { id, approve: true, note }), 'Approved. The OM can now show the code at the post.')
        }
      >
        Approve
      </button>
      <button
        className="btn btn-sm"
        disabled={act.busy}
        onClick={() => act.run(() => api.siteDeviceAct('decide', { id, approve: false, note }), 'Refused.')}
      >
        Reject
      </button>
      {act.error && (
        <span className="small" style={{ color: 'var(--crit)' }}>
          {act.error.message}
        </span>
      )}
    </div>
  );
}

/** For IT (the IT Manager and IT Lead decide) and the CEO: every request and live site phone. */
export function ItSitePhonesPanel() {
  const board = useLoad(() => api.siteDeviceAct('itBoard', {}) as Promise<ItBoard>, []);
  if (board.error) return <ErrorNotice error={board.error} />;
  if (!board.data) return <Loading what="site phones" />;
  const d = board.data;
  if (!d.installed)
    return <div className="empty">Site phone sign-in is not installed in this database yet (module site-device-links-v1).</div>;
  const waiting = d.links.filter((l) => l.status === 'requested');
  const rest = d.links.filter((l) => l.status !== 'requested');
  return (
    <section className="panel" data-it-site-phones>
      <div className="panel-head">
        <h3>Site phones</h3>
        <span className="muted small">The OM asks, IT approves (never your own request), the OM shows the one-time code at the post.</span>
      </div>
      <div className="list">
        {waiting.length === 0 && <div className="empty">No site phone request is waiting.</div>}
        {waiting.map((l) => (
          <LinkLine key={l.id} l={l}>
            {d.canDecide && l.requestedById !== d.meId && <Decide id={l.id} />}
          </LinkLine>
        ))}
        {rest.map((l) => (
          <LinkLine key={l.id} l={l}>
            {(l.status === 'enrolled' || l.status === 'approved') && <CutOff id={l.id} />}
          </LinkLine>
        ))}
      </div>
    </section>
  );
}
