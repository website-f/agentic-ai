import { useState } from 'react';
import { api } from '../api';
import { Chip, ErrorNotice, Loading, useAction, useLoad } from '../ui';

type Board = Awaited<ReturnType<typeof api.signInChecksBoard>> & { on?: boolean | null };
type Row = Board['rows'][number];

const FRESH: Record<string, string> = { daily: 'Every day', weekly: 'Every week', monthly: 'Once a month' };

/**
 * Sign-in check (Fauzan, 1 Dec 2026; rule SIGNIN-CHECK; decision card "HR sets per staff in Prima"): HR picks for each
 * office person how long a Prima tab may sit idle before it locks, and how often Prima asks for a fresh Microsoft sign-in
 * with the password (daily or weekly). Unlocking inside that period needs no password. The CEO and the ACT Director sign
 * in once a month ("Let act director and ceo wont need authenticator. Just done once a month"), and HR cannot change it.
 * Whether the Authenticator shows at a fresh sign-in is the company's Microsoft setting, which IT keeps.
 */
export function SignInChecksPanel() {
  const { data, error } = useLoad(() => api.signInChecksBoard() as Promise<Board>, []);
  const [filter, setFilter] = useState('');
  if (error) return null;
  if (!data) return <Loading what="sign-in checks" />;
  const f = filter.trim().toLowerCase();
  const rows = f ? data.rows.filter((r) => `${r.name} ${r.title ?? ''} ${r.department ?? ''}`.toLowerCase().includes(f)) : data.rows;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Lock time and Microsoft sign-in check</h2>
        {data.on === true && <Chip tone="ok">On</Chip>}
        {data.on === false && <Chip tone="warn">Not switched on yet</Chip>}
      </div>
      <div className="muted small" style={{ padding: '8px 12px' }}>
        A Prima tab left alone locks after the person's lock time. Inside their sign-in period they unlock without the password; when the
        period is up, Microsoft asks for the password again (and the Authenticator, if IT has it on). Money and HR jobs start at every day,
        others at every week. The CEO and the ACT Director sign in once a month.
        {data.on === false && ' Prima keeps the settings now; IT switches the check on once the CEO says so.'}
      </div>
      {!data.installed && (
        <div className="muted small" style={{ padding: '8px 12px' }}>
          Setting a person's check needs the database module sign-in-checks-v1. Until then everyone has the default shown below.
        </div>
      )}
      <div className="row" style={{ padding: '0 12px' }}>
        <input
          className="input"
          aria-label="Find a person"
          placeholder="Find a person"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      <div className="table-wrap" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Person</th>
              <th>Lock after</th>
              <th>Microsoft sign-in</th>
              <th className="hide-sm">Set by</th>
              {data.canSet && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <CheckRow key={r.userId} r={r} lockChoices={data.lockChoices} canSet={data.canSet} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CheckRow({ r, lockChoices, canSet }: { r: Row; lockChoices: number[]; canSet: boolean }) {
  const [open, setOpen] = useState(false);
  const [lock, setLock] = useState(r.lockSet ? String(r.lockMinutes) : '');
  const [fresh, setFresh] = useState(r.freshSet ? r.fresh : '');
  const [reason, setReason] = useState('');
  const act = useAction();
  return (
    <>
      <tr>
        <td>
          {r.name}
          {r.title ? <div className="muted small">{r.title}</div> : null}
        </td>
        <td>
          {r.lockMinutes} minutes{!r.lockSet && <span className="muted small"> (default)</span>}
        </td>
        <td>
          {FRESH[r.fresh] ?? r.fresh}
          {r.fixed ? (
            <span className="muted small"> (fixed by the owner)</span>
          ) : (
            !r.freshSet && <span className="muted small"> (default)</span>
          )}
        </td>
        <td className="hide-sm small">{r.setBy ?? ''}</td>
        {canSet && (
          <td>
            {r.canSet && !open && (
              <button className="btn btn-sm" onClick={() => setOpen(true)}>
                Change
              </button>
            )}
          </td>
        )}
      </tr>
      {canSet && open && (
        <tr>
          <td colSpan={5}>
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <label className="small">
                Lock after{' '}
                <select className="input" aria-label="Lock after" value={lock} onChange={(e) => setLock(e.target.value)}>
                  <option value="">Default ({r.moneyHr ? 60 : 120} minutes)</option>
                  {lockChoices.map((m) => (
                    <option key={m} value={String(m)}>
                      {m} minutes
                    </option>
                  ))}
                </select>
              </label>
              <label className="small">
                Microsoft sign-in{' '}
                <select className="input" aria-label="Microsoft sign-in" value={fresh} onChange={(e) => setFresh(e.target.value)}>
                  <option value="">Default ({r.moneyHr ? 'every day' : 'every week'})</option>
                  <option value="daily">Every day</option>
                  <option value="weekly">Every week</option>
                </select>
              </label>
              <input
                className="input"
                aria-label="Reason"
                placeholder="Reason (needed)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <ErrorNotice error={act.error} />
            <div className="row">
              <button
                className="btn btn-primary btn-sm"
                disabled={act.busy || reason.trim().length < 10}
                onClick={() =>
                  act
                    .run(
                      () =>
                        api.setSignInCheck({
                          userId: r.userId,
                          lockMinutes: lock ? Number(lock) : null,
                          fresh: fresh === 'daily' || fresh === 'weekly' ? fresh : null,
                          reason,
                        }),
                      `Saved ${r.name}'s sign-in check.`,
                    )
                    .then((x) => {
                      if (x !== undefined) setOpen(false);
                    })
                }
              >
                Save
              </button>
              <button className="btn btn-sm" onClick={() => setOpen(false)}>
                Close
              </button>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
