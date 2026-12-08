import { CalendarCheckIcon, ListChecksIcon, TreeStructureIcon, UserIcon } from '@phosphor-icons/react';
import { LEAVE_LABEL } from '@prima/core';
import { api, type MyDuty as Duty } from '../api';
import { structure } from '../api/structure';
import { useApp } from '../App';
import { myName } from '../office-access';
import { Chip, dateLabel, useLoad, type Tone } from '../ui';
import '../styles/me.css';

/**
 * P181i (Fitri, 9 Dec 2026: "I don't see my details page in our Prima: my org, payslips, leaves, apply leave and so on"):
 * the top of My details, one look at everything about me: who I am and how to reach me, where I sit in the organisation
 * (company, department, post, who I report to), my leave left with Apply for leave, and what I have asked for and where
 * it stands. Each card opens its full tab below (payslips, contributions, clock-ins, leave, my place, papers). Read from
 * My details' own calls (Prima's /api/me/duty) and the office's My place: nothing new is stored or asked. Claims stay
 * on the Claims screen (a button here), so My details, which everyone keeps, never opens the claims list to someone the
 * office has not given Claims.
 */

export type OverviewTab = 'leave' | 'org' | 'requests' | 'payslips' | 'work';

const inOffice = (api as { office?: boolean }).office === true;

const LEAVE_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  rejected: { label: 'Not approved', tone: 'crit' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export function MyOverview({ d, onTab, onApplyLeave }: { d: Duty; onTab: (t: OverviewTab) => void; onApplyLeave: () => void }) {
  const { me, go, canOpen } = useApp();
  const person = d.profile.person;
  const place = useLoad(() => (inOffice ? structure.me().catch(() => null) : Promise.resolve(null)), []);
  const bal = d.profile.leave.balances;
  const leave = d.profile.leave.requests;
  const waitingLeave = leave.filter((q) => q.status === 'pending');
  const boss = place.data?.chain[0] ?? null;
  const post = place.data?.position?.title ?? place.data?.me.position_title ?? place.data?.me.job_title ?? d.person.jobTitle ?? null;
  const dept = place.data?.me.department_name ?? null;
  const recent = myRequests(leave).slice(0, 4);
  const waiting = waitingLeave.length;

  return (
    <section className="me-grid" aria-label="About me">
      <article className="me-card">
        <h2>
          <UserIcon size={18} aria-hidden="true" /> <span>Me</span>
        </h2>
        <dl className="me-facts">
          <dt>Name</dt>
          <dd data-no-translate>{d.person.name}</dd>
          {myName(me) !== d.person.name && (
            <>
              <dt>Signed in as</dt>
              <dd data-no-translate>{myName(me)}</dd>
            </>
          )}
          <dt>Staff no.</dt>
          <dd data-no-translate>{d.person.staffNo || '—'}</dd>
          <dt>Phone</dt>
          <dd data-no-translate>{person.phone || '—'}</dd>
          <dt>Joined</dt>
          <dd>{person.hiredOn ? dateLabel(person.hiredOn) : '—'}</dd>
        </dl>
        {!person.phone && <p className="me-empty">HR has not added your phone number yet. Ask HR to add it to your staff record.</p>}
        <div className="me-actions">
          <button type="button" className="btn btn-sm" onClick={() => onTab('work')}>
            My papers
          </button>
        </div>
      </article>

      <article className="me-card">
        <h2>
          <TreeStructureIcon size={18} aria-hidden="true" /> <span>My organisation</span>
        </h2>
        <dl className="me-facts">
          <dt>Company</dt>
          <dd data-no-translate>{d.person.companyName || '—'}</dd>
          <dt>Department</dt>
          <dd data-no-translate>{dept || '—'}</dd>
          <dt>Post</dt>
          <dd data-no-translate>{post || '—'}</dd>
          <dt>Reports to</dt>
          <dd data-no-translate>{boss ? `${boss.name}${boss.position_title || boss.job_title ? ` (${boss.position_title ?? boss.job_title})` : ''}` : '—'}</dd>
        </dl>
        {!place.loading && !boss && (
          <p className="me-empty">Nobody is set above you yet. Your head or HR sets your reporting line on the org chart.</p>
        )}
        <div className="me-actions">
          <button type="button" className="btn btn-sm" onClick={() => onTab('org')}>
            See my place
          </button>
        </div>
      </article>

      <article className="me-card">
        <h2>
          <CalendarCheckIcon size={18} aria-hidden="true" /> <span>My leave</span>
        </h2>
        <div className="me-balances">
          <span className="me-balance">
            <b className="num">{bal.annual.left}</b>
            <span className="muted small">Annual leave left</span>
          </span>
          <span className="me-balance">
            <b className="num">{bal.sick.left}</b>
            <span className="muted small">Sick leave left</span>
          </span>
          <span className="me-balance">
            <b className="num">{waitingLeave.length}</b>
            <span className="muted small">Waiting for approval</span>
          </span>
        </div>
        {bal.annual.entitled === 0 && <p className="me-empty">HR has not set your leave entitlement yet. Ask HR to check your staff record.</p>}
        <div className="me-actions">
          {d.profile.access.requestLeave && (
            <button type="button" className="btn btn-primary btn-sm" onClick={onApplyLeave}>
              Apply for leave
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={() => onTab('leave')}>
            Leave history
          </button>
        </div>
      </article>

      <article className="me-card">
        <h2>
          <ListChecksIcon size={18} aria-hidden="true" /> <span>My requests</span>
        </h2>
        {recent.length ? (
          <ul className="me-list">
            {recent.map((r) => (
              <RequestRow key={r.key} r={r} />
            ))}
          </ul>
        ) : (
          <p className="me-empty">You have not asked for leave yet.</p>
        )}
        <p className="muted small">
          {waiting ? (
            <>
              <span className="num">{waiting}</span> <span>waiting for a decision</span>
            </>
          ) : (
            'Nothing is waiting for a decision.'
          )}
        </p>
        <div className="me-actions">
          <button type="button" className="btn btn-sm" onClick={() => onTab('requests')}>
            All my requests
          </button>
          {canOpen?.('claims') && (
            <button type="button" className="btn btn-sm" onClick={() => go({ view: 'claims', tab: 'mine' })}>
              My claims
            </button>
          )}
        </div>
      </article>
    </section>
  );
}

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
      <span>
        <span>{r.label}</span> <span className="muted small" data-no-translate>{r.detail}</span>
      </span>
      <Chip tone={r.status.tone}>{r.status.label}</Chip>
    </li>
  );
}

/** P181i: every leave request of mine with where it stands, and where to ask for more (claims, equipment). */
export function MyRequestsTab({ d, onApplyLeave }: { d: Duty; onApplyLeave: () => void }) {
  const { go, canOpen } = useApp();
  const rows = myRequests(d.profile.leave.requests);
  return (
    <div className="hr-tab">
      <div className="me-actions">
        {d.profile.access.requestLeave && (
          <button type="button" className="btn btn-primary btn-sm" onClick={onApplyLeave}>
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
        <ul className="me-list" style={{ marginTop: 12 }}>
          {rows.map((r) => (
            <RequestRow key={r.key} r={r} />
          ))}
        </ul>
      ) : (
        <p className="me-empty" style={{ marginTop: 12 }}>
          You have not asked for leave yet. What you ask for shows here with where it stands.
        </p>
      )}
    </div>
  );
}
