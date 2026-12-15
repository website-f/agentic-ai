import { useEffect, useMemo, useReducer, useState } from 'react';
import type {
  MetricAction,
  MetricBoardRow,
  MetricBoardView,
  MetricChoicesView,
  MetricOperation,
  MetricRecoveryView,
  MetricRef,
  MetricTarget,
  MetricTargetsView,
} from '@prima/core';
import { api } from '../api';
import { useApp } from '../App';
import { Loading, useLoad } from '../ui';
import type { ManualSession } from '../it-manual/session';
import {
  createMetricsSession,
  decodeMetricBoard,
  decodeMetricChoices,
  decodeMetricRecovery,
  decodeMetricTargets,
  knownCount,
  knownFlag,
  knownRate,
  malaysiaReviewTime,
  metricComplexities,
  metricStages,
  metricWorkflowNames,
  minutes,
  refKey,
} from '../it-metrics/client';
export const metricActionLabels: Record<MetricOperation, string> = {
  open: 'Start timing',
  start: 'Start work',
  pause: 'Pause',
  wait: 'Waiting for someone outside',
  resume: 'Resume work',
  submit: 'Ready to hand over',
  sync: 'Check if the job is finished',
  target: 'Set target times',
  reconcile: 'Sort out a changed job',
};
type Snapshot = {
  owner: string;
  choices: MetricChoicesView | null;
  board: MetricBoardView | null;
  recovery: MetricRecoveryView | null;
  targets: MetricTargetsView | null;
  errors: string[];
};
type Selection = { kind: MetricOperation; id: string };
export function ItMetrics() {
  const { me } = useApp();
  return <MetricsPanel key={me.user.id} owner={me.user.id} />;
}
export function MetricsPanel({ owner }: { owner: string }) {
  const [selection, setSelection] = useState<Selection | null>(null),
    [epoch, setEpoch] = useState(0),
    [, render] = useReducer((x) => x + 1, 0);
  const { data, error, reload } = useLoad(async () => {
    const result: Snapshot = { owner, choices: null, board: null, recovery: null, targets: null, errors: [] };
    await Promise.all(
      [
        ['choices', 'metricsChoices', decodeMetricChoices],
        ['board', 'metricsBoard', decodeMetricBoard],
        ['recovery', 'metricsRecovery', decodeMetricRecovery],
      ].map(async ([key, action, decode]) => {
        try {
          const value = await api.itMetricsAct(owner, action as string, {});
          (result as unknown as Record<string, unknown>)[key as string] = (decode as (v: unknown, u: string) => unknown)(value, owner);
        } catch {
          result.errors.push(
            `${key === 'recovery' ? 'Own boundary recovery' : key === 'board' ? 'Scoped measurements' : 'Authorized timing choices'} could not be verified. Refresh after checking current sign-in and setup.`,
          );
        }
      }),
    );
    if (result.choices?.configuration === 'ready' && result.choices.canReviewTargets)
      try {
        result.targets = decodeMetricTargets(await api.itMetricsAct(owner, 'metricsTargets', {}), owner);
      } catch {
        result.errors.push('Current target review authority or target revisions could not be verified.');
      }
    return result;
  }, [owner]);
  const session = useMemo(
    () =>
      createMetricsSession(
        owner,
        (a, i) => api.itMetricsAct(owner, a, i),
        () => render(),
      ),
    [owner, epoch],
  );
  useEffect(() => {
    session.start();
    return () => session.dispose();
  }, [session]);
  const state = session.snapshot(),
    close = () => {
      setSelection(null);
      setEpoch((x) => x + 1);
      reload();
    };
  if (!data || data.owner !== owner)
    return (
      <section className="page">
        <h1>Workflow time and quality</h1>
        {error ? (
          <p role="alert">Your times could not be loaded. Check your connection and try again.</p>
        ) : (
          <Loading what="current authorized workflow timing" />
        )}
        <button onClick={reload}>Try again</button>
        <MetricsReceiptControls session={session} onDone={close} />
      </section>
    );
  const b = data.board,
    c = data.choices,
    canBegin = state.phase === 'editing' && !selection,
    selected = selection ? resolveMetricSelection(data, selection) : null;
  return (
    <section className="page">
      <h1>Workflow time and quality</h1>
      <p>
        Time you record on your own jobs: when you start, pause, wait for someone outside, and hand over. It is not attendance, not screen
        watching and not a staff ranking. Timing starts when you open it; earlier time is not guessed. These buttons never approve, pay or
        send the job itself.
      </p>
      <p>HR reviews KPIs on the Work KPIs screen, not here. This screen does not show your times to HR.</p>
      <p>
        Times shown are as of the last refresh, not a live stopwatch. Press Refresh to update. Total time since the job opened never pauses.
      </p>
      <button onClick={reload}>Refresh</button>
      {data.errors.map((e, i) => (
        <p role="alert" key={i}>
          {e}
        </p>
      ))}
      <MetricsReceiptControls session={session} onDone={close} />
      {(c?.configuration === 'setup_required' || b?.configuration === 'setup_required') && (
        <p role="status">Timing is not set up yet on this system (IT sets it up). Nothing can be timed for now.</p>
      )}
      {c && (
        <section className="panel">
          <h2>Which work can be timed</h2>
          <ul>
            {c.coverage.map((x) => (
              <li key={x.workflow}>
                {x.workflow.replaceAll('_', ' ')}:{' '}
                {x.state === 'not_instrumented'
                  ? 'Not instrumented'
                  : x.state === 'linked_ticket_only'
                    ? 'Linked website tickets only'
                    : 'Current source-backed stages available'}
                {x.stages.length ? ` (${x.stages.join(', ')})` : ''}.
              </li>
            ))}
          </ul>
          <p>
            Only the work listed here can be timed. Jobs are not yet split into simple and complex. Inspection work is timed under its IT
            job.
          </p>
          {c.configuration === 'ready' &&
            c.choices
              .filter((x) => !b?.rows.some((r) => refKey(r.stream.ref) === refKey(x.ref)))
              .map((x) => (
                <article className="card" key={refKey(x.ref)}>
                  <strong>{x.label}</strong>
                  <p>{refLabel(x.ref)}</p>
                  {canBegin && <button onClick={() => setSelection({ kind: 'open', id: refKey(x.ref) })}>Start timing this job</button>}
                </article>
              ))}
          {!c.choices.length && <p>No new job to time for you right now.</p>}
        </section>
      )}
      {b?.rows.map((row) => (
        <section className="panel" key={row.stream.id}>
          <MetricMeasurement row={row} />
          {canBegin && b.configuration === 'ready' && (
            <>
              {row.allowedActions.map((action) => (
                <button key={action} onClick={() => setSelection({ kind: action, id: row.stream.id })}>
                  {metricActionLabels[action]}
                </button>
              ))}
              {row.canSyncTerminal && (
                <button onClick={() => setSelection({ kind: 'sync', id: row.stream.id })}>Check if the job is finished</button>
              )}
            </>
          )}
        </section>
      ))}
      {data.recovery && (
        <section className="panel">
          <h2>Timers that need sorting out</h2>
          <p>
            These are your own timers whose job changed (moved to someone else, or a new round). Sorting one out keeps what you recorded but
            marks its time as unknown. It does not count as finishing the job.
          </p>
          {data.recovery.rows.map((r) => (
            <article key={r.streamId}>
              <p>
                {refLabel(r.ref)} ·{' '}
                {r.boundaryUnknown ? 'Boundary recorded unknown; no measured completion claimed' : 'Original timer retained'}.
              </p>
              {canBegin && r.canReconcileBoundary && (
                <button onClick={() => setSelection({ kind: 'reconcile', id: r.streamId })}>Sort out this timer</button>
              )}
            </article>
          ))}
        </section>
      )}
      {b && <MetricsCohorts board={b} />}
      <section className="panel">
        <h2>Target times and working days</h2>
        <p>
          Target times are first estimates, not fixed standards, and they never change a job's due date. A target left blank stays unknown.
          Timers already running keep the target they started with.
        </p>
        {c?.canReviewTargets && data.targets ? (
          <>
            <p>
              Current reviewed calendar:{' '}
              {data.targets.calendar
                ? `version ${data.targets.calendar.version}, ${data.targets.calendar.timezone}`
                : 'Not configured, business elapsed and target-based on-time measurement remain unknown'}
              .
            </p>
            {canBegin && <button onClick={() => setSelection({ kind: 'target', id: 'targets' })}>Set target times</button>}
          </>
        ) : (
          <p>Only the IT Manager sets target times.</p>
        )}
      </section>
      {selection &&
        (selected ? (
          <MetricsEditor
            key={`${owner}:${selection.kind}:${selection.id}`}
            live={data}
            selected={selected}
            kind={selection.kind}
            session={session}
            onClose={close}
          />
        ) : (
          <section>
            <p role="alert">
              The job changed while you were here, so your unsaved step is hidden. Check your last step first, then try again.
            </p>
            <button onClick={close}>Reload</button>
          </section>
        ))}
    </section>
  );
}
export function MetricsReceiptControls({ session, onDone }: { session: ManualSession; onDone: () => void }) {
  const s = session.snapshot();
  return (
    <section aria-label="Own timing operation recovery">
      {s.message && <p role="status">{s.phase === 'done' ? 'Saved. Only your timer changed.' : s.message}</p>}
      {s.pending && (
        <p>Pending operation {s.pending.requestId}. Only owner-bound UUID/kind is stored locally, not workflow content or evidence.</p>
      )}
      {s.phase === 'uncertain' && (
        <>
          <button disabled={!s.pending} onClick={() => void session.recover()}>
            Check my last step
          </button>
          <button disabled={!s.pending} onClick={() => void session.cancelPending()}>
            Finish or close my last step
          </button>
        </>
      )}
      {s.phase === 'done' && <button onClick={onDone}>Done, reload</button>}
    </section>
  );
}
export const refLabel = (r: MetricRef) =>
  `${r.workflow} ${r.recordId} · ${r.stage} · cycle ${r.cycle} · coverage segment ${r.coverageSegment} · ${r.complexity}`;
export function MetricMeasurement({ row }: { row: MetricBoardRow }) {
  const s = row.stream,
    d = row.durations,
    q = row.quality,
    last = s.events.at(-1),
    t = s.target;
  return (
    <>
      <h2>{refLabel(s.ref)}</h2>
      <p>
        Owner {s.ownerId}; timer version {s.version};{' '}
        {s.mode === 'submitted' ? 'Staff marked ready for handoff, not domain submission' : s.mode}; coverage starts {s.openedAt}.
      </p>
      {d ? (
        <>
          <p>
            Snapshot {d.asOf}.{' '}
            {d.clockValid ? 'Server clock interval valid.' : 'Clock validity unavailable; do not use as performance evidence.'}
          </p>
          <dl>
            <dt>Time working (you recorded)</dt>
            <dd>{minutes(d.activeMinutes)}</dd>
            <dt>Internal queue</dt>
            <dd>{minutes(d.queueMinutes)}</dd>
            <dt>External waiting</dt>
            <dd>{minutes(d.externalWaitMinutes)}</dd>
            <dt>Time waiting after hand-over (you recorded)</dt>
            <dd>{minutes(d.handoffWaitMinutes)}</dd>
            <dt>Total elapsed</dt>
            <dd>{minutes(d.elapsedMinutes)}</dd>
            <dt>Working time since it opened</dt>
            <dd>{minutes(d.businessElapsedMinutes)}</dd>
          </dl>
        </>
      ) : (
        <p role="status">
          Duration unknown:{' '}
          {row.measurementIssue === 'domain_completion_needs_sync'
            ? 'domain completion awaits explicit source-verified sync'
            : row.measurementIssue === 'assignment_boundary_unverified'
              ? 'assignment or source boundary changed; do not continue old-owner timing'
              : row.measurementIssue === 'reconciled_unknown_boundary'
                ? 'boundary explicitly reconciled as unknown'
                : 'measurement evidence unavailable'}
          . This is not zero elapsed or completed work.
        </p>
      )}
      {last?.waiting && (
        <p>
          Waiting reason: {last.waiting.reason.replaceAll('_', ' ')}; accountable internal liaison {last.waiting.ownerId}; next review{' '}
          {last.waiting.reviewAt}. {last.waiting.note}. This does not say the supplier/provider accepted responsibility.
        </p>
      )}
      <p>
        Target snapshot:{' '}
        {t
          ? `${t.provisional ? 'Provisional' : 'Reviewed'} version ${t.version}; active range ${minutes(t.workMin)}–${minutes(t.workMax)}; business due ${minutes(t.businessDueMinutes)}. Reviewed by ${t.reviewedById} at ${t.reviewedAt}. ${t.reason}`
          : 'Unknown, no target installed when this segment opened'}
        .
      </p>
      <p>
        Calendar snapshot:{' '}
        {s.calendar ? `version ${s.calendar.version}, ${s.calendar.timezone}` : 'Unknown, no business-calendar duration inferred'}.
      </p>
      <h3>Quality (from the job itself, not self-rated)</h3>
      {s.mode === 'closed' && (
        <p>
          Quality is fixed when this step closed. A later acceptance or confirmation does not change it, so it may still say Unknown here.
        </p>
      )}
      <ul>
        <li>First-pass acceptance: {knownFlag(q.firstPassAccepted)}</li>
        <li>Returns: {knownCount(q.returnCount)}</li>
        <li>Reopened: {knownCount(q.reopenedCount)}</li>
        <li>Required evidence complete: {knownFlag(q.requiredEvidenceComplete)}</li>
        <li>Validated errors: {knownCount(q.errorCount)}</li>
        <li>Explicit requester confirmation: {knownFlag(q.requesterConfirmed)}</li>
      </ul>
      {q.evidenceRefs.length > 0 && <p>Source evidence references: {q.evidenceRefs.join(', ')}.</p>}
      <p>
        Send, check, approve or confirm the job on its own screen. “Ready to hand over” only changes your timer; press Resume if there is
        still work.
      </p>
    </>
  );
}
export function MetricsCohorts({ board }: { board: MetricBoardView }) {
  return (
    <section className="panel">
      <h2>Times compared with similar work</h2>
      <p>
        Finished jobs of the same kind and step, grouped together. Open jobs and unknown times are shown apart. This is not a company
        ranking or a fixed standard.
      </p>
      {!board.cohorts.length && <p>Nothing to compare yet.</p>}
      {board.cohorts.map((c) => (
        <article key={c.cohort}>
          <h3>{c.cohort}</h3>
          <p>
            Completed measured: {c.completedCount}; open: {c.openCount}; unknown measurements: {c.unknownMeasurementCount}.
          </p>
          <p>
            Active median {minutes(c.active.median)}, p90 {minutes(c.active.p90)} (n={c.active.sampleCount}). Elapsed median{' '}
            {minutes(c.elapsed.median)}, p90 {minutes(c.elapsed.p90)} (n={c.elapsed.sampleCount}). Open age median{' '}
            {minutes(c.openAge.median)}, p90 {minutes(c.openAge.p90)} (n={c.openAge.sampleCount}).
          </p>
          <p>
            First-pass: {knownRate(c.firstPass.passedCount, c.firstPass.knownCount)}. Explicit requester confirmation:{' '}
            {knownRate(c.requesterConfirmation.confirmedCount, c.requesterConfirmation.knownCount)}. Within snapshotted business-time
            target: {knownRate(c.onTime.passedCount, c.onTime.knownCount)}; not a domain SLA certification.
          </p>
        </article>
      ))}
    </section>
  );
}
type Selected =
  | { type: 'ref'; ref: MetricRef }
  | { type: 'row'; row: MetricBoardRow }
  | { type: 'recovery'; row: MetricRecoveryView['rows'][number] }
  | { type: 'target'; targets: MetricTargetsView };
export function resolveMetricSelection(s: Snapshot, p: Selection): Selected | null {
  if (p.kind === 'target')
    return s.choices?.configuration === 'ready' && s.choices.canReviewTargets && s.targets ? { type: 'target', targets: s.targets } : null;
  if (p.kind === 'open') {
    const r = s.choices?.configuration === 'ready' ? s.choices.choices.find((c) => refKey(c.ref) === p.id) : null;
    return r && !s.board?.rows.some((x) => refKey(x.stream.ref) === p.id) ? { type: 'ref', ref: r.ref } : null;
  }
  if (p.kind === 'reconcile') {
    const r = s.recovery?.rows.find((x) => x.streamId === p.id && x.canReconcileBoundary);
    return r ? { type: 'recovery', row: r } : null;
  }
  const r = s.board?.configuration === 'ready' ? s.board.rows.find((x) => x.stream.id === p.id) : null;
  return r && (p.kind === 'sync' ? r.canSyncTerminal : r.allowedActions.includes(p.kind as MetricAction)) ? { type: 'row', row: r } : null;
}
const targetKey = (t: { workflow: string; stage: string; complexity: string }) => [t.workflow, t.stage, t.complexity].join(':');
export function metricsPayload(kind: MetricOperation, selected: Selected, v: Record<string, string>) {
  if (selected.type === 'ref' && kind === 'open') return { ref: selected.ref };
  if (selected.type === 'recovery' && kind === 'reconcile' && selected.row.canReconcileBoundary) return { ref: selected.row.ref };
  if (selected.type === 'target' && kind === 'target') {
    if (
      !metricWorkflowNames.includes(v.workflow as (typeof metricWorkflowNames)[number]) ||
      !metricStages.includes(v.stage as (typeof metricStages)[number]) ||
      !metricComplexities.includes(v.complexity as (typeof metricComplexities)[number])
    )
      throw Error('Choose an exact target cohort.');
    const previous = selected.targets.targets
        .filter((t) => targetKey(t) === targetKey(v as never))
        .sort((a, b) => b.version - a.version)[0],
      whole = (key: string) => {
        const value = v[key]?.trim() ?? '';
        if (value === '') return null;
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 2147483647)
          throw Error('Targets must be positive whole minutes, or blank for unknown.');
        return Number(value);
      },
      workMin = whole('workMin'),
      workMax = whole('workMax'),
      reason = (v.reason ?? '').trim();
    if ((workMin === null) !== (workMax === null) || (workMin !== null && workMax !== null && workMin > workMax))
      throw Error('Give both ordered active range bounds, or leave both unknown.');
    if (reason.length < 3 || reason.length > 500 || /[\u0000-\u001f\u007f]/.test(reason))
      throw Error('Give a bounded single-line reason for this target review.');
    return {
      workflow: v.workflow,
      stage: v.stage,
      complexity: v.complexity,
      expectedVersion: previous?.version ?? 0,
      workMin,
      workMax,
      businessDueMinutes: whole('businessDueMinutes'),
      provisional: true,
      reason,
    };
  }
  if (selected.type !== 'row') throw Error('Current source action is unavailable.');
  const r = selected.row;
  if (kind === 'sync' && r.canSyncTerminal) return { ref: r.stream.ref };
  if (!r.allowedActions.includes(kind as MetricAction)) throw Error('The server does not currently permit this interval action.');
  let waiting = null;
  if (kind === 'wait') {
    if (
      !['requester_information', 'supplier', 'provider_permission', 'physical_access', 'other'].includes(v.reason) ||
      !r.eligibleWaitOwnerIds.includes(v.ownerId)
    )
      throw Error('Choose a permitted internal waiting owner and reason.');
    const note = (v.note ?? '').trim();
    if (note.length < 3 || note.length > 500 || /[\u0000-\u001f\u007f]/.test(note)) throw Error('Give a bounded single-line waiting note.');
    waiting = { reason: v.reason, ownerId: v.ownerId, note, reviewAt: malaysiaReviewTime(v.reviewAt ?? '') };
  }
  return { streamId: r.stream.id, expectedVersion: r.stream.version, sourceVersion: r.currentSourceVersion, waiting };
}
export function MetricsEditor({
  live,
  selected: current,
  kind,
  session,
  onClose,
}: {
  live: Snapshot;
  selected: Selected;
  kind: MetricOperation;
  session: ManualSession;
  onClose: () => void;
}) {
  const [admitted] = useState(() => JSON.stringify(live)),
    [selected] = useState(() => current),
    [owner] = useState(live.owner),
    [v, setV] = useState<Record<string, string>>({}),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState('');
  const s = session.snapshot(),
    stale = JSON.stringify(live) !== admitted,
    blocked = stale || s.phase !== 'editing';
  if (live.owner !== owner || current.type !== selected.type)
    return <p role="alert">You signed in as someone else, so the unsaved step is hidden.</p>;
  const put = (k: string, value: string) => {
      setV((x) => ({ ...x, [k]: value }));
      setConfirmed(false);
    },
    field = (label: string, k: string, type = 'text') => (
      <label className="field">
        {label}
        <input aria-label={label} type={type} value={v[k] ?? ''} maxLength={500} onChange={(e) => put(k, e.target.value)} />
      </label>
    ),
    select = (label: string, k: string, values: string[]) => (
      <label className="field">
        {label}
        <select aria-label={label} required value={v[k] ?? ''} onChange={(e) => put(k, e.target.value)}>
          <option value="">Choose exact value</option>
          {values.map((x) => (
            <option key={x} value={x}>
              {x.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </label>
    );
  const ref =
    selected.type === 'ref'
      ? selected.ref
      : selected.type === 'row'
        ? selected.row.stream.ref
        : selected.type === 'recovery'
          ? selected.row.ref
          : null;
  const previous =
    selected.type === 'target'
      ? selected.targets.targets.filter((t) => targetKey(t) === targetKey(v as never)).sort((a, b) => b.version - a.version)[0]
      : null;
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (blocked || !confirmed) return;
    setError('');
    try {
      void session.save(kind, metricsPayload(kind, selected, v));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <section className="panel" aria-label="Exact timing action editor">
      <h2>{metricActionLabels[kind]}</h2>
      {ref && <p>{refLabel(ref)}</p>}
      {selected.type === 'row' && (
        <p>
          Timer version {selected.row.stream.version}; source evidence {selected.row.currentSourceVersion}.
        </p>
      )}
      {kind === 'open' && (
        <p>This starts timing from now (time before now is not counted). Press Start when you actually begin the work.</p>
      )}
      {kind === 'submit' && (
        <p>This only marks your timer as ready to hand over. It does not send or approve the job; do that on the job's own screen.</p>
      )}
      {kind === 'sync' && (
        <p>Prima checks whether the job itself is finished and closes the timer if so. It does not send, approve or confirm anything.</p>
      )}
      {kind === 'reconcile' && (
        <p>This keeps what you recorded, frees the timer and marks this part's time as unknown. It does not say the work finished.</p>
      )}
      {stale && <p role="alert">Something changed since you opened this. Close it and look again.</p>}
      {error && <p role="alert">{error}</p>}
      <form onSubmit={submit}>
        <fieldset disabled={blocked} style={{ border: 0 }}>
          {kind === 'wait' && selected.type === 'row' && (
            <>
              {select('Waiting for', 'reason', ['requester_information', 'supplier', 'provider_permission', 'physical_access', 'other'])}
              {select('Prima staff who follows up', 'ownerId', selected.row.eligibleWaitOwnerIds)}
              {field('Note (no passwords)', 'note')}
              {field('Check again on (Malaysia time)', 'reviewAt', 'datetime-local')}
              <p>The follow-up person is a Prima staff member, not the outside party. Total time keeps running.</p>
            </>
          )}
          {kind === 'target' && selected.type === 'target' && (
            <>
              {select('Target workflow', 'workflow', [...metricWorkflowNames])}
              {select('Target stage', 'stage', [...metricStages])}
              {select('Target complexity', 'complexity', [...metricComplexities])}
              <p>
                {previous
                  ? `Latest exact series version ${previous.version}: active ${minutes(previous.workMin)}–${minutes(previous.workMax)}, business due ${minutes(previous.businessDueMinutes)}. ${previous.reason}`
                  : 'No matching target revision in this current authorized target list; a new series starts at expected version 0.'}
              </p>
              {field('Provisional active minimum minutes, blank means unknown', 'workMin')}
              {field('Provisional active maximum minutes, blank means unknown', 'workMax')}
              {field('Provisional business due minutes, blank means unknown', 'businessDueMinutes')}
              {field('Reason for this provisional target review', 'reason')}
              <p>This saves a new first estimate. It does not change timers already running or any due date.</p>
            </>
          )}
          <label className="field">
            <input type="checkbox" required checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I checked this step. It
            changes only my timer, not the job, any payment or any access.
          </label>
          <button className="btn btn-primary" disabled={!confirmed}>
            Save timing step
          </button>
          <button data-no-confirm type="button" onClick={onClose}>
            Cancel this step
          </button>
        </fieldset>
        {blocked && (
          <button type="button" onClick={onClose}>
            {s.pending ? 'Close (your last step is kept)' : 'Close and reload'}
          </button>
        )}
      </form>
    </section>
  );
}
