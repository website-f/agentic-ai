import { api, type LeaverCases } from '../api';
import { useApp } from '../App';
import { setScreenTarget } from '../screenTarget';
import { Chip, Loading, dateLabel, useLoad } from '../ui';

type Row = LeaverCases['rows'][number];
type Link = Row['parts'][number]['go'];

const KIND: Record<string, string> = {
  resigned: 'Resigned',
  terminated: 'Terminated',
  contract_end: 'Contract ended',
  retired: 'Retired',
  transferred: 'Transferred',
};

/**
 * Audit fix H5 (Fauzan, 1 Dec 2026): one leaver case per office person leaving. Each part is read from its own flow's
 * records and opens where it is done; nothing is done from here, so each part keeps its owner and rules.
 */
export function LeaverCasesPanel() {
  const { data, error } = useLoad(() => api.leaverCases(), []);
  const { go, setCompanyId } = useApp();
  if (error) return null;
  if (!data) return <Loading what="leavers" />;
  const open = (l: Link) => {
    setScreenTarget(l.tab || l.anchor ? { view: l.view, tab: l.tab, anchor: l.anchor } : null);
    if (l.companyId) setCompanyId(l.companyId);
    go({ view: l.view as never });
  };
  return (
    <section className="panel" aria-label="Leavers">
      <div className="panel-head">
        <h2>Leavers: one case each</h2>
      </div>
      <p className="muted small" style={{ padding: '0 12px' }}>
        Every part of a person leaving on one line, read from where each part is done. Open a part to do it there.
      </p>
      {!data.rows.length ? (
        <div className="empty">No one leaving in the last 120 days.</div>
      ) : (
        <div className="list">
          {data.rows.map((r: Row) => (
            <details key={r.personId} className="list-item" open={r.open > 0 && data.rows.length <= 5}>
              <summary>
                <strong>{r.name}</strong>{' '}
                <span className="muted small">
                  {r.staffNo} · {r.companyName}
                  {r.jobTitle ? ` · ${r.jobTitle}` : ''}
                </span>{' '}
                <Chip tone="info">{KIND[r.kind] ?? r.kind}</Chip> last day {dateLabel(r.lastDayOn)}{' '}
                {r.open ? <Chip tone="warn">{r.open} open</Chip> : <Chip tone="ok">All done</Chip>}
              </summary>
              <table>
                <tbody>
                  {r.parts.map((p) => (
                    <tr key={p.key}>
                      <td>{p.done ? <Chip tone="ok">Done</Chip> : <Chip tone="warn">Open</Chip>}</td>
                      <td>
                        {p.label}
                        {p.open.map((o) => (
                          <div key={o} className="muted small">
                            {o}
                          </div>
                        ))}
                      </td>
                      <td>
                        {!p.done && (
                          <button className="btn btn-sm" onClick={() => open(p.go)}>
                            Open
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
