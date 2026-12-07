import { useState } from 'react';
import { api } from '../api';
import { ErrorNotice, Loading, dateTimeLabel, useAction, useLoad } from '../ui';

/**
 * Signed-in computers (Fauzan, 29 Nov 2026; rule WEB-IDLE-LOCK; decision card "Remote sign-out and lock"). Everyone
 * sees the computers they are signed in to Prima on and can sign any of them out; the CEO and the IT Manager also see
 * everyone's and sign one out with a reason. Only the browser's label and times are kept. Remote control of the
 * computer itself is Microsoft Intune's job (IT guide card "Help a person by seeing and driving their screen").
 */
export function SignedInComputers() {
  const { data, error, reload } = useLoad(() => api.webSessionsBoard(), []);
  const act = useAction();
  const [reason, setReason] = useState<Record<string, string>>({});
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="signed-in computers" />;
  if (!data.installed)
    return (
      <section className="card">
        <h2>Signed-in computers</h2>
        <p className="muted">
          Not set up on this database yet (module web-sessions-v1). Prima still locks a tab left alone in this browser.
        </p>
      </section>
    );
  const when = (iso: string) => dateTimeLabel(iso);
  return (
    <>
      <section className="card">
        <h2>Your signed-in computers</h2>
        <p className="muted">
          Prima locks a tab left alone for {data.idleMinutes} minutes; Microsoft then asks for your password. Left Prima open somewhere?
          Sign it out here, from any device.
        </p>
        {data.mine.length === 0 ? (
          <p className="muted">No other computer is signed in.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Computer</th>
                <th>Signed in</th>
                <th>Last used</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.mine.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.label}
                    {r.thisOne ? ' (this one)' : ''}
                    {r.idleLocked ? ' · locked' : ''}
                  </td>
                  <td>{when(r.startedAt)}</td>
                  <td>{when(r.lastActiveAt)}</td>
                  <td>
                    {!r.thisOne && (
                      <button
                        className="btn"
                        disabled={act.busy}
                        onClick={() => act.run(() => api.endWebSession(r.id, ''), 'Signed out.').then(reload)}
                      >
                        Sign out
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data.mine.some((r) => !r.thisOne) && (
          <button
            className="btn"
            disabled={act.busy}
            onClick={() =>
              act
                .run(
                  () => api.endMyOtherWebSessions(),
                  (r) => `Signed out ${r.ended} other computer(s).`,
                )
                .then(reload)
            }
          >
            Sign out all the others
          </button>
        )}
        <p className="muted">A computer you do not know on this list? Sign it out and tell IT at once.</p>
      </section>
      {data.canEndOthers && (
        <section className="card">
          <h2>Everyone's signed-in computers</h2>
          <p className="muted">
            For a Prima tab left open on a shared PC or a lost laptop. Write why; the person is told at their next click and the audit log
            keeps your reason. A lost laptop: sign Prima out here, then lock the laptop in Microsoft Intune.
          </p>
          {data.others.length === 0 ? (
            <p className="muted">Nobody else is signed in right now.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Computer</th>
                  <th>Last used</th>
                  <th>Why</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.others.map((r) => (
                  <tr key={r.id}>
                    <td>
                      {r.name}
                      {r.title ? <div className="muted">{r.title}</div> : null}
                    </td>
                    <td>
                      {r.label}
                      {r.idleLocked ? ' · locked' : ''}
                    </td>
                    <td>{when(r.lastActiveAt)}</td>
                    <td>
                      <input
                        aria-label={`Why sign out ${r.name}`}
                        value={reason[r.id] ?? ''}
                        maxLength={300}
                        onChange={(e) => setReason({ ...reason, [r.id]: e.target.value })}
                      />
                    </td>
                    <td>
                      <button
                        className="btn"
                        disabled={act.busy || (reason[r.id] ?? '').trim().length < 5}
                        onClick={() =>
                          act.run(() => api.endWebSession(r.id, reason[r.id] ?? ''), `Signed out ${r.name}'s computer.`).then(reload)
                        }
                      >
                        Sign out
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </>
  );
}
