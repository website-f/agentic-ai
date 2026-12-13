import { useState } from 'react';
import type { WhatIfChange, WhatIfSide } from '@prima/core';
import { api, type GuardRosterBoard } from '../api';
import { rm } from '../money';
import { Chip, ErrorNotice } from '../ui';

// Roster what-if, "Cuba dulu" (Slack and Salesforce plan, idea 11; Fauzan 12 Dec 2026: "We can create idea 11").
// Tries one change on a copy of the draft and shows it beside the draft. Nothing is saved: to use a change, make it in
// the draft as today; it still goes OM prepares, supervisor verifies, Operations Director or OGM publishes.
const DAYS = [
  [1, 'Mon'],
  [2, 'Tue'],
  [3, 'Wed'],
  [4, 'Thu'],
  [5, 'Fri'],
  [6, 'Sat'],
  [0, 'Sun'],
] as const;

type Result = Awaited<ReturnType<typeof api.guardRosterWhatIf>>;

export function RosterWhatIf({ b }: { b: GuardRosterBoard }) {
  const shifts = (b.coverage?.shifts ?? []).map((s) => s.code);
  const [kind, setKind] = useState<'more_guards' | 'shift_hours'>('more_guards');
  const [shift, setShift] = useState(shifts[0] ?? 'D');
  const [count, setCount] = useState(1);
  const [weekdays, setWeekdays] = useState<number[]>([5]);
  const [hours, setHours] = useState<8 | 12>(8);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  if (!b.current) return <p className="muted">Draw the month first, then try a change here.</p>;
  const change: WhatIfChange = kind === 'shift_hours' ? { kind, hours } : { kind, shift, count, weekdays };
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api.guardRosterWhatIf(b.site.id, b.month, change));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>Try first</h3>
          <div className="muted small">
            Try one change on a copy of this draft. Nothing is saved. To use it, make the change in the draft as today.
          </div>
        </div>
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div className="seg" role="group" aria-label="Change to try">
          <button aria-pressed={kind === 'more_guards'} onClick={() => setKind('more_guards')}>
            More people on a shift
          </button>
          <button aria-pressed={kind === 'shift_hours'} onClick={() => setKind('shift_hours')}>
            Duty hours
          </button>
        </div>
        {kind === 'more_guards' ? (
          <>
            <label className="small">
              Shift
              <select className="input" value={shift} onChange={(e) => setShift(e.target.value)}>
                {shifts.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="small">
              How many
              <select className="input" value={count} onChange={(e) => setCount(Number(e.target.value))}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <div className="seg" role="group" aria-label="Days of the week">
              {DAYS.map(([d, label]) => (
                <button
                  key={d}
                  aria-pressed={weekdays.includes(d)}
                  onClick={() => setWeekdays(weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d])}
                >
                  {label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="seg" role="group" aria-label="Hours a duty">
            <button aria-pressed={hours === 8} onClick={() => setHours(8)}>
              8 hours
            </button>
            <button aria-pressed={hours === 12} onClick={() => setHours(12)}>
              12 hours
            </button>
          </div>
        )}
        <button className="btn btn-sm btn-primary" disabled={busy || (kind === 'more_guards' && !weekdays.length)} onClick={run}>
          Try it
        </button>
      </div>
      <ErrorNotice error={error} />
      {result && (
        <>
          {result.notes.map((n, i) => (
            <p key={i} className="muted small">
              {n}
            </p>
          ))}
          <div className="table-wrap" tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th></th>
                  <th>Draft now</th>
                  <th>With the change</th>
                </tr>
              </thead>
              <tbody>
                <Line label="Blocks publishing" a={result.before.findings.block} b={result.after.findings.block} />
                <Line label="Law points (red)" a={result.before.findings.red} b={result.after.findings.red} />
                <Line label="Client limits and warnings (amber)" a={result.before.findings.amber} b={result.after.findings.amber} />
                <Line label="People on the roster" a={result.before.guards} b={result.after.guards} />
                <Line label="Duty hours in the month" a={result.before.dutyHours} b={result.after.dutyHours} />
                {result.before.pay && result.after.pay ? (
                  <>
                    <Line label="Overtime hours" a={result.before.pay.otHours} b={result.after.pay.otHours} />
                    <Line label="Rest-day hours" a={result.before.pay.restDayHours} b={result.after.pay.restDayHours} />
                    <Line label="Pay for the month" a={result.before.pay.gross} b={result.after.pay.gross} money />
                  </>
                ) : (
                  <tr>
                    <td colSpan={3} className="muted small">
                      This site has no guard pay formula for the month, so pay is not shown.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {result.formula && (
            <p className="muted small">
              <span>Pay worked with formula</span> {result.formula.code},{' '}
              <span>as if every duty is worked as planned. It is an estimate, not a pay run.</span>
            </p>
          )}
          <Top side={result.after} />
        </>
      )}
    </section>
  );
}

function Line({ label, a, b, money }: { label: string; a: number; b: number; money?: boolean }) {
  const show = (n: number) => (money ? rm(n) : String(n));
  return (
    <tr>
      <td>{label}</td>
      <td>{show(a)}</td>
      <td>
        {show(b)}{' '}
        {b !== a && <Chip tone="neutral">{(b > a ? '+' : '') + (money ? rm(b - a) : String(Math.round((b - a) * 100) / 100))}</Chip>}
      </td>
    </tr>
  );
}

function Top({ side }: { side: WhatIfSide }) {
  if (!side.top.length) return <p className="muted small">No problems found by the checker with the change.</p>;
  return (
    <ul className="list" aria-label="Checks with the change">
      {side.top.map((f, i) => (
        <li key={i}>
          <Chip tone={f.level === 'block' || f.level === 'red' ? 'crit' : f.level === 'amber' ? 'warn' : 'info'}>
            {f.level === 'block' ? 'Blocks publishing' : f.level.toUpperCase()}
          </Chip>{' '}
          {f.date ?? ''} {f.message}
        </li>
      ))}
    </ul>
  );
}
