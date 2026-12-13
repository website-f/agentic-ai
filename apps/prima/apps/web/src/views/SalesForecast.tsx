import { useState } from 'react';
import { api } from '../api';
import { Help } from '../help';
import { Chip, ErrorNotice, Loading, useAction, useLoad } from '../ui';

/**
 * Sales forecast (plan "Adding the 11 Slack and Salesforce ideas", idea 9, Fauzan 12 Dec 2026, rule SALES-FORECAST).
 * Beside the leads on Commercial: expected new monthly value per company (each open lead and tender times its stage
 * chance), the COO's yearly target, and slipped deals. Read only, apart from a lead's optional expected start month and
 * the COO's target. Winning and losing stay as today.
 */
const rm = (n: number) => `RM${Math.round(n).toLocaleString('en-MY')}`;

export function SalesForecastPanel() {
  const { data, error, reload } = useLoad(() => api.salesForecast(), []);
  const act = useAction();
  const [target, setTarget] = useState<Record<string, string>>({});
  if (error) return null;
  if (!data) return <Loading what="sales forecast" />;
  return (
    <section className="panel" data-anchor="sales-forecast">
      <div className="panel-head">
        <div>
          <h2>Sales forecast</h2>
          <Help className="muted small">
            Expected new monthly contract value: each open lead and tender times the chance for its stage. Leads without an expected start
            month are under Month not known.
          </Help>
        </div>
      </div>
      <ErrorNotice error={act.error} />
      {data.companies.map((c) => (
        <details key={c.companyId} open={data.companies.length === 1}>
          <summary>
            <strong>{c.companyName}</strong> · <span className="num">{rm(c.expected)}</span>
            {c.target != null && (
              <>
                {' '}
                · <span>Target</span> <span className="num">{rm(c.target)}</span>
              </>
            )}
            {c.slipped.length > 0 && (
              <>
                {' '}
                <Chip tone="warn">{String(c.slipped.length)}</Chip> <span>Slipped</span>
              </>
            )}
          </summary>
          <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: '6px 0 12px' }}>
            <div>
              {c.byMonth.map((m) => (
                <span key={m.month} style={{ marginRight: 12 }}>
                  {m.month} <span className="num">{rm(m.expected)}</span>
                </span>
              ))}
              <span className="muted">
                Month not known <span className="num">{rm(c.monthUnknown)}</span>
              </span>
              {c.unvalued > 0 && (
                <span className="muted">
                  {' '}
                  · <span className="num">{c.unvalued}</span> <span>without a monthly value</span>
                </span>
              )}
            </div>
            <div className="list">
              {c.lines.map((x) => (
                <div key={x.kind + x.id} className="list-item">
                  <span>
                    {x.ref} · {x.name} <span className="muted">· {x.stage}</span>
                  </span>
                  <span className="row" style={{ gap: 6 }}>
                    <span className="num">{rm(x.expected)}</span>
                    {x.kind === 'lead' && (
                      <input
                        type="month"
                        className="input"
                        aria-label="Expected start month"
                        title="Expected start month"
                        value={x.month ?? ''}
                        onChange={(e) => void act.run(() => api.setLeadExpectedStart(x.id, e.target.value || null), 'Saved').then(reload)}
                      />
                    )}
                  </span>
                </div>
              ))}
            </div>
            {c.slipped.length > 0 && (
              <div>
                <strong>Slipped</strong>
                {c.slipped.map((s) => (
                  <div key={s.id} className="muted">
                    {s.ref} · {s.name} · {s.why}
                  </div>
                ))}
              </div>
            )}
            {data.canSetTarget && (
              <div className="row" style={{ gap: 6 }}>
                <input
                  className="input num"
                  inputMode="numeric"
                  aria-label="Yearly target"
                  placeholder="Yearly target (RM a month)"
                  value={target[c.companyId] ?? ''}
                  onChange={(e) => setTarget({ ...target, [c.companyId]: e.target.value })}
                />
                <button
                  className="btn btn-sm"
                  disabled={act.busy || !target[c.companyId]}
                  onClick={() =>
                    void act
                      .run(() => api.setSalesTarget(c.companyId, { year: data.year, amount: Number(target[c.companyId]) }), 'Target saved')
                      .then(reload)
                  }
                >
                  Set target
                </button>
              </div>
            )}
          </div>
        </details>
      ))}
    </section>
  );
}
