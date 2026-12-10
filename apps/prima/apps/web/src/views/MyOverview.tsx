import { LEAVE_LABEL } from '@prima/core';
import { type MyDuty as Duty } from '../api';
import { useApp } from '../App';
import { Chip, dateLabel, type Tone } from '../ui';
import '../styles/me.css';

/**
 * P181i (Fitri, 9 Dec 2026: "I don't see my details page in our Prima: my org, payslips, leaves, apply leave and so on"):
 * my requests on My details, with where each stands. P185d: the overview cards that sat above the tabs became the
 * header and the parts of the one My details page (MyDetails.tsx); this file keeps My requests. Claims stay on the
 * Claims screen (a button here), so My details, which everyone keeps, never opens the claims list to someone the office
 * has not given Claims.
 */

const LEAVE_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  rejected: { label: 'Not approved', tone: 'crit' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

type LeaveRow = Duty['profile']['leave']['requests'][number];
interface RequestItem {
  key: string;
  label: string;
  detail: string;
  at: string;
  status: { label: string; tone: Tone };
}

/** My leave requests, newest first, with where each stands. */
function myRequests(leave: LeaveRow[]): RequestItem[] {
  return leave
    .map((q) => ({
      key: `l-${q.id}`,
      label: LEAVE_LABEL[q.kind] ?? q.kind,
      detail: `${dateLabel(q.from)}${q.to && q.to !== q.from ? ` – ${dateLabel(q.to)}` : ''} · ${q.days} d`,
      at: q.requestedAt,
      status: LEAVE_STATUS[q.status] ?? { label: q.status, tone: 'neutral' as Tone },
    }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

function RequestRow({ r }: { r: RequestItem }) {
  return (
    <li>
      <span className="me-req-text">
        <span className="me-req-what">{r.label}</span>
        <span className="me-req-when num" data-no-translate>
          {r.detail}
        </span>
      </span>
      <Chip tone={r.status.tone}>{r.status.label}</Chip>
    </li>
  );
}

/** P181i: every leave request of mine with where it stands, and where to ask for more (claims, equipment). */
export function MyRequestsTab({ d, onApplyLeave }: { d: Duty; onApplyLeave: () => void }) {
  const { go, canOpen } = useApp();
  const rows = myRequests(d.profile.leave.requests);
  const waiting = d.profile.leave.requests.filter((q) => q.status === 'pending').length;
  return (
    <div className="hr-tab me-req">
      <div className="me-actions">
        {d.profile.access.requestLeave && (
          <button type="button" className="btn btn-sm" onClick={onApplyLeave}>
            Apply for leave
          </button>
        )}
        {canOpen?.('claims') && (
          <button type="button" className="btn btn-sm" onClick={() => go({ view: 'claims', tab: 'mine' })}>
            My claims
          </button>
        )}
        {canOpen?.('equiprequests') && (
          <button type="button" className="btn btn-sm" onClick={() => go({ view: 'equiprequests' })}>
            Ask for equipment
          </button>
        )}
      </div>
      {rows.length ? (
        <>
          <p className="me-req-sum">
            {waiting ? (
              <>
                <span className="num">{waiting}</span> <span>waiting for a decision</span>
              </>
            ) : (
              'Nothing is waiting for a decision.'
            )}
          </p>
          <ul className="me-list">
            {rows.map((r) => (
              <RequestRow key={r.key} r={r} />
            ))}
          </ul>
        </>
      ) : (
        <p className="me-empty">You have not asked for leave yet. What you ask for shows here with where it stands.</p>
      )}
    </div>
  );
}
