import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { JobEmailClient } from './job-emails-client';
import { mailboxSetupMarker } from './setup-request';
import { MailConnectionSession } from './connection-session';
const reasons = {
  FeatureDisabled: 'Selected-email access is disabled on this server.',
  ServerConfigurationRequired: 'Server configuration is still required; staff cannot grant it from this screen.',
  StorageNotReady: 'Protected email storage needs administrator setup.',
  MicrosoftSignInRequired: 'Sign in with your authorized Microsoft account before a selected-message preview.',
  ReadyForSelectedPreview:
    'Server prerequisites are present. Actual message access is checked only when you preview a selected email on an authorized job.',
};
export function MailConnectionCard({ userId, client }: { userId: string; client: JobEmailClient }) {
  const session = useMemo(() => new MailConnectionSession(userId, client, mailboxSetupMarker(userId)), [userId, client]),
    s = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  useEffect(() => {
    session.start();
    return session.dispose;
  }, [session]);
  if (s.owner !== userId)
    return (
      <section aria-label="Outlook selected-email connection">
        <p>Loading this account’s setup status…</p>
      </section>
    );
  return (
    <section className="panel ix-conn" aria-label="Outlook selected-email connection">
      <div className="ix-conn-head">
        <h2>Outlook, selected email on an IT job</h2>
        <span
          role="status"
          className="chip"
          data-tone={s.phase === 'loading' || s.configured === null ? 'unknown' : s.configured ? 'warn' : 'unknown'}
        >
          {s.phase === 'loading'
            ? 'Reading Prima setup status…'
            : s.configured === null
              ? 'Setup status not verified'
              : s.configured
                ? 'Server setup present, mailbox access not yet verified'
                : 'Not configured'}
        </span>
      </div>
      <div className="ix-conn-body">
        {s.setupReason && (
          <p className="notice" data-tone="info">
            {reasons[s.setupReason]}
          </p>
        )}
        <p className="ix-meta">
          Opening Connections checks Prima's own settings only. It does not read your mail or show that your mailbox can be reached.
        </p>
        <p className="ix-meta">
          Open an IT job you are authorized to use, then open “Outlook emails on this job”. Paste one message link, explicitly preview your
          selected message and review the job audience before attaching. That job-specific preview checks actual access; there is no generic
          mailbox scan here.
        </p>
        <p className="ix-meta">
          Send and reply in Outlook. No Mail.Send, autonomous replies, attachment downloads or AI transfer are enabled by this card.
        </p>
        {s.failure && (
          <p role="alert" className="notice" data-tone="crit">
            The status or request outcome could not be verified. Refresh status or reconcile the same pending setup request; do not create a
            duplicate.
          </p>
        )}
        {s.storageBlocked && (
          <p role="alert" className="notice" data-tone="crit">
            Safe setup-request recovery storage is unavailable. Setup submission is blocked; no recovery identity has been cleared.
          </p>
        )}
        {s.pending && (
          <p role="status" className="notice" data-tone="warn">
            A setup request may already exist. Reconcile its saved operation identity before starting another.
          </p>
        )}
        {s.ticketRef && (
          <p role="status" className="notice" data-tone="info">
            Setup request {s.ticketRef} recorded. This is an IT work request, not Microsoft consent or a connected mailbox.
          </p>
        )}
        {s.phase === 'requesting' && (
          <p role="status" className="ix-meta">
            Recording or reconciling the same setup request. Leaving this screen does not cancel a submitted request.
          </p>
        )}
      </div>
      <div className="ix-conn-foot">
        <button className="btn btn-sm" disabled={s.phase !== 'idle'} onClick={() => void session.refresh()}>
          Refresh Outlook setup status
        </button>
        {s.phase === 'loading' && (
          <button data-no-confirm className="btn btn-sm" onClick={session.cancelRead}>
            Cancel status read
          </button>
        )}
        {s.configured !== null && (!s.configured || s.pending) && (!s.ticketRef || s.pending) && (
          <button
            className="btn btn-sm btn-primary"
            disabled={s.phase !== 'idle' || s.storageBlocked}
            onClick={() => void session.request()}
          >
            {s.pending ? 'Reconcile pending Outlook setup request' : 'Request selected-email setup'}
          </button>
        )}
      </div>
    </section>
  );
}
