import { useState } from 'react';
import { api } from '../api';
import { Chip, ErrorNotice, Loading, useAction, useLoad } from '../ui';
import { FIGURE_LABEL, FIGURE_SOURCES, SHIFT_FIGURES, type FigureName, type FigureSource, type HomeFigure } from '@prima/core';

/**
 * Sites > site > Gate records (docs/prima-home/03; Fauzan, 5 Dec 2026 "Go"): how long the site's gate records are kept,
 * visitors turned away at the gate, and the patrol's checks of the still-inside list. The PDPA officer or the Chief of
 * Staff sets the keep period inside 2 to 7 years with a reason; records already saved keep their date. The OM marks an
 * ID mismatch seen. The server decides who may do each step.
 */
export function GateRecordsSection({ siteId }: { siteId: string }) {
  const board = useLoad(() => api.gateHomeBoard(siteId), [siteId]);
  const act = useAction();
  const [years, setYears] = useState('');
  const [reason, setReason] = useState('');
  if (board.error) return <ErrorNotice error={board.error} />;
  if (!board.data) return <Loading what="gate records" />;
  const d = board.data;
  if (!d.installed) return <span className="muted small">{d.message}</span>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-gate-records>
      <ErrorNotice error={act.error} />
      <section className="panel">
        <div className="panel-head">
          <h3>Keep period</h3>
          <Chip tone="info">{d.keep.years} years</Chip>
        </div>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span className="muted small">{d.keep.note}</span>
          {d.keep.own && (
            <span className="muted small">
              Set by {d.keep.own.setBy} on {d.keep.own.setAt.slice(0, 10)}: {d.keep.own.reason}
            </span>
          )}
          {d.keep.canSet && (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <select className="input" value={years} onChange={(e) => setYears(e.target.value)} aria-label="Years">
                <option value="">Years…</option>
                {Array.from({ length: d.keep.max - d.keep.min + 1 }, (_, i) => d.keep.min + i).map((y) => (
                  <option key={y} value={y}>
                    {y} years
                  </option>
                ))}
              </select>
              <input className="input" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="Reason" />
              <button
                className="btn btn-sm"
                disabled={act.busy || !years || reason.trim().length < 5}
                onClick={async () => {
                  if (await act.run(() => api.gateKeepSet(siteId, { keepYears: Number(years), reason }), 'Keep period set')) {
                    setReason('');
                    board.reload();
                  }
                }}
              >
                Set keep period
              </button>
            </div>
          )}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h3>Refused at the gate (30 days)</h3>
        </div>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {d.refusals.length === 0 && <div className="empty">No one was refused in the last 30 days.</div>}
          {d.refusals.map((r) => (
            <div key={r.id} className="list-item">
              <span>
                <b>{r.ref}</b> {r.deviceAt.slice(0, 16).replace('T', ' ')} · {r.reasonLabel}
                {r.unitLabel ? ` · unit ${r.unitLabel}` : ''}
                {r.visitor?.name ? ` · ${r.visitor.name}` : ''}
                {r.plate ? ` · ${r.plate}` : ''} · by {r.by.name}
              </span>
              {r.omSeenAt ? (
                <Chip tone="neutral">Seen by {r.omSeenBy}</Chip>
              ) : d.can.markSeen && ['id_face_mismatch', 'id_name_mismatch'].includes(r.reason) ? (
                <button
                  className="btn btn-sm"
                  disabled={act.busy}
                  onClick={async () => (await act.run(() => api.gateRefusalSeen(r.id), 'Marked seen')) && board.reload()}
                >
                  Seen
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </section>
      <section className="panel">
        <div className="panel-head">
          <h3>Still-inside checks (30 days)</h3>
        </div>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="muted small">
            Nobody saw these visitors leave, so their gate record has no exit. The patrol's check is kept on its own.
          </span>
          {d.insideChecks.length === 0 && <div className="empty">No checks in the last 30 days.</div>}
          {d.insideChecks.map((c) => (
            <div key={c.id} className="list-item">
              {c.at.slice(0, 16).replace('T', ' ')} · {c.outcome.replace('_', ' ')} {c.note ? `· ${c.note}` : ''} · by {c.by.name}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

type SpotRow = { photoOk: boolean; idOk: boolean; answerOk: boolean; timeOutOk: boolean; note: string };

/**
 * Sites > site > Prima Home gate (docs/prima-home/04 F and settings): the OM covering the site sets the gate settings
 * (no-ID rule, main gate device, walk-in wait, rider time, cut-off hour, no-answer rule, call-back list), records the
 * daily gate check against barrier openings, and the weekly spot check of a sample of entries. The server decides who
 * may do each step.
 */
export function GateScreensSection({ siteId }: { siteId: string }) {
  const board = useLoad(() => api.gateScreensBoard(siteId), [siteId]);
  const act = useAction();
  const [edit, setEdit] = useState<Parameters<typeof api.gateSettingsSet>[1] | null>(null);
  const [openings, setOpenings] = useState('');
  const [dayNote, setDayNote] = useState('');
  const [spot, setSpot] = useState<Awaited<ReturnType<typeof api.gateSpotSample>> | null>(null);
  const [rows, setRows] = useState<Record<string, SpotRow>>({});
  if (board.error) return <ErrorNotice error={board.error} />;
  if (!board.data) return <Loading what="Prima Home gate" />;
  const d = board.data;
  if (!d.installed) return <span className="muted small">Prima Home gate settings and checks need module gate-home-v1. Ask IT.</span>;
  const s = d.settings;
  const e = edit ?? {
    noIdRule: s.noIdRule,
    primaryGateDeviceId: s.primaryGateDeviceId,
    walkinExpiryMin: s.walkinExpiryMin,
    riderMinutes: s.riderMinutes,
    cutOffHour: s.cutOffHour,
    noAnswerRule: s.noAnswerRule,
    callbacks: s.callbacks,
    homePanicToCms: s.homePanicToCms === true,
    homeFeeds: s.homeFeeds ?? { dutyCoverage: false, patrolRounds: false, incidentSummary: false, hardwareStatus: false, cmsEvents: false },
  };
  const set = (p: Partial<typeof e>) => setEdit({ ...e, ...p });
  const cbs = e.callbacks ?? [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-gate-screens>
      <ErrorNotice error={act.error} />
      <section className="panel">
        <div className="panel-head">
          <h3>Gate settings</h3>
          <span className="muted small">
            Set by {s.setBy} {s.setAt ? `on ${s.setAt.slice(0, 10)}` : ''}
          </span>
        </div>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label className="field">
            <span className="label">Visitor with no ID</span>
            <select
              className="select"
              disabled={!d.can.set}
              value={e.noIdRule}
              onChange={(x) => set({ noIdRule: x.target.value as typeof s.noIdRule })}
            >
              <option value="resident_at_gate">Resident comes to the gate and signs (condos)</option>
              <option value="household_answer">The household's yes is enough</option>
            </select>
          </label>
          <label className="field">
            <span className="label">Main gate device</span>
            <select
              className="select"
              disabled={!d.can.set}
              value={e.primaryGateDeviceId ?? ''}
              onChange={(x) => set({ primaryGateDeviceId: x.target.value || null })}
            >
              <option value="">Any of the site's devices</option>
              {d.devices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <label className="field">
              <span className="label">Walk-in wait (minutes)</span>
              <input
                className="input"
                type="number"
                disabled={!d.can.set}
                value={e.walkinExpiryMin}
                onChange={(x) => set({ walkinExpiryMin: Number(x.target.value) })}
                style={{ maxWidth: 90 }}
              />
            </label>
            <label className="field">
              <span className="label">Rider time inside (minutes)</span>
              <input
                className="input"
                type="number"
                disabled={!d.can.set}
                value={e.riderMinutes}
                onChange={(x) => set({ riderMinutes: Number(x.target.value) })}
                style={{ maxWidth: 90 }}
              />
            </label>
            <label className="field">
              <span className="label">Still-inside cut-off (hour)</span>
              <input
                className="input"
                type="number"
                disabled={!d.can.set}
                value={e.cutOffHour}
                onChange={(x) => set({ cutOffHour: Number(x.target.value) })}
                style={{ maxWidth: 90 }}
              />
            </label>
          </div>
          <label className="field">
            <span className="label">When nobody answers</span>
            <select
              className="select"
              disabled={!d.can.set}
              value={e.noAnswerRule}
              onChange={(x) => set({ noAnswerRule: x.target.value as typeof s.noAnswerRule })}
            >
              <option value="wait">Visitor waits at the gate</option>
              <option value="turn_back">Turn back</option>
              <option value="lobby">Wait in the lobby</option>
            </select>
          </label>
          <label className="row small" style={{ gap: 6 }}>
            <input
              type="checkbox"
              data-panic-cms
              disabled={!d.can.set}
              checked={e.homePanicToCms === true}
              onChange={(x) => set({ homePanicToCms: x.target.checked })}
            />
            Residents' panics, guard duress and a gate device going silent also go to CMS (only once CMS has agreed to take them)
          </label>
          <span className="label">Daily feeds to Prima Home (each off until you switch it on; no guard names)</span>
          {(
            [
              ['dutyCoverage', 'Duty coverage: guards contracted, present and late per shift, for yesterday'],
              ['patrolRounds', 'Patrol rounds by area, two days late so they are never live'],
              ['incidentSummary', 'Incident summaries when a case closes (reference, kind, severity, status)'],
              ['hardwareStatus', 'Gate hardware every 5 minutes: cameras and alarm panel as CMS sees them, and the site device'],
              [
                'cmsEvents',
                'CMS alarms once a CMS operator acknowledged them (kind, place, times, roles only; Prima Home sends back a signed summary)',
              ],
            ] as const
          ).map(([k, l]) => (
            <label key={k} className="row small" style={{ gap: 6 }}>
              <input
                type="checkbox"
                data-feed={k}
                disabled={!d.can.set}
                checked={e.homeFeeds?.[k] === true}
                onChange={(x) =>
                  set({
                    homeFeeds: {
                      ...(e.homeFeeds ?? {
                        dutyCoverage: false,
                        patrolRounds: false,
                        incidentSummary: false,
                        hardwareStatus: false,
                        cmsEvents: false,
                      }),
                      [k]: x.target.checked,
                    },
                  })
                }
              />
              {l}
            </label>
          ))}
          <span className="label">Call-back list for contractors, utilities and officials</span>
          {cbs.map((c, i) => (
            <div key={c.id || i} className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <input
                className="input"
                disabled={!d.can.set}
                placeholder="Name"
                value={c.name}
                onChange={(x) => set({ callbacks: cbs.map((y, j) => (j === i ? { ...y, name: x.target.value } : y)) })}
              />
              <input
                className="input"
                disabled={!d.can.set}
                placeholder="Organisation"
                value={c.org}
                onChange={(x) => set({ callbacks: cbs.map((y, j) => (j === i ? { ...y, org: x.target.value } : y)) })}
              />
              <input
                className="input mono"
                disabled={!d.can.set}
                placeholder="Phone"
                value={c.phone}
                onChange={(x) => set({ callbacks: cbs.map((y, j) => (j === i ? { ...y, phone: x.target.value } : y)) })}
              />
              {d.can.set && (
                <button className="btn btn-sm btn-ghost" onClick={() => set({ callbacks: cbs.filter((_, j) => j !== i) })}>
                  Remove
                </button>
              )}
            </div>
          ))}
          {d.can.set && (
            <div className="row" style={{ gap: 8 }}>
              <button className="btn btn-sm" onClick={() => set({ callbacks: [...cbs, { id: '', name: '', org: '', phone: '' }] })}>
                Add a contact
              </button>
              <button
                className="btn btn-sm btn-primary"
                disabled={act.busy || !edit}
                onClick={() =>
                  act.run(() => api.gateSettingsSet(siteId, e), 'Gate settings saved').then((r) => r && (setEdit(null), board.reload()))
                }
              >
                Save settings
              </button>
            </div>
          )}
          {s.history.length > 0 && <span className="muted small">Last change: {s.history[s.history.length - 1].what}</span>}
        </div>
      </section>
      <HomePanicsSection siteId={siteId} />
      <HomeFiguresSection siteId={siteId} />
      <GoLiveDrillsSection siteId={siteId} drills={s.drills ?? {}} canRecord={d.can.check} onSaved={() => board.reload()} />
      <HomeThanksSection siteId={siteId} />
      <HomeCmsSummariesSection siteId={siteId} />
      <HomeClipsSection siteId={siteId} />
      {d.yesterday && (
        <section className="panel">
          <div className="panel-head">
            <h3>Daily gate check · {d.yesterday.date}</h3>
            {d.yesterday.checked ? <Chip tone="ok">Checked</Chip> : <Chip tone="warn">To check</Chip>}
          </div>
          <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span className="small">
              {d.yesterday.entries} in · {d.yesterday.exits} out · {d.yesterday.refused} refused
            </span>
            {d.can.check && !d.yesterday.checked && (
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="input"
                  type="number"
                  placeholder="Barrier openings (camera)"
                  value={openings}
                  onChange={(x) => setOpenings(x.target.value)}
                  style={{ maxWidth: 200 }}
                />
                <input className="input" placeholder="Note" value={dayNote} onChange={(x) => setDayNote(x.target.value)} />
                <button
                  className="btn btn-sm btn-primary"
                  disabled={act.busy}
                  onClick={() =>
                    act
                      .run(
                        () =>
                          api.gateDayCheck(siteId, {
                            date: d.yesterday!.date,
                            barrierOpenings: openings === '' ? null : Number(openings),
                            note: dayNote,
                          }),
                        'Day check recorded',
                      )
                      .then((r) => r && board.reload())
                  }
                >
                  Record day check
                </button>
              </div>
            )}
          </div>
        </section>
      )}
      {d.can.check && (
        <section className="panel">
          <div className="panel-head">
            <h3>Weekly spot check</h3>
            <button
              className="btn btn-sm"
              disabled={act.busy}
              onClick={() => act.run(() => api.gateSpotSample(siteId)).then((r) => r && (setSpot(r), setRows({})))}
            >
              Last week's sample
            </button>
          </div>
          {spot && (
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <span className="muted small">
                Week of {spot.week} · {spot.entries.length} entries{spot.done ? ` · checked by ${spot.done.by}` : ''}
              </span>
              {!spot.done &&
                spot.entries.map((g) => {
                  const r = rows[g.id] ?? { photoOk: true, idOk: true, answerOk: true, timeOutOk: true, note: '' };
                  const put = (p: Partial<SpotRow>) => setRows((x) => ({ ...x, [g.id]: { ...r, ...p } }));
                  return (
                    <div key={g.id} className="list-item" style={{ flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontWeight: 600 }}>
                          {g.ref} · {g.visitorName ?? 'Vehicle'} · {g.unitLabel}
                        </div>
                        <div className="muted small">
                          ID {g.idKind ?? '-'} …{g.idLast4 ?? ''} · answer {g.answer ?? 'pass'} · {g.outAt ? 'left' : 'no time out'}
                        </div>
                      </div>
                      <div className="row small" style={{ gap: 8, flexWrap: 'wrap' }}>
                        {(['photoOk', 'idOk', 'answerOk', 'timeOutOk'] as const).map((k) => (
                          <label key={k} className="row" style={{ gap: 4 }}>
                            <input type="checkbox" checked={r[k]} onChange={(x) => put({ [k]: x.target.checked })} />
                            {{ photoOk: 'Photo fits name', idOk: 'ID recorded', answerOk: 'Answer fits', timeOutOk: 'Time out' }[k]}
                          </label>
                        ))}
                        {!(r.photoOk && r.idOk && r.answerOk && r.timeOutOk) && (
                          <input
                            className="input"
                            placeholder="What is wrong"
                            value={r.note}
                            onChange={(x) => put({ note: x.target.value })}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              {!spot.done && spot.entries.length > 0 && (
                <button
                  className="btn btn-sm btn-primary"
                  style={{ alignSelf: 'flex-start' }}
                  disabled={act.busy}
                  onClick={() =>
                    act
                      .run(
                        () =>
                          api.gateSpotCheck(siteId, {
                            week: spot.week,
                            results: spot.entries.map((g) => ({
                              gateEntryId: g.id,
                              ref: g.ref,
                              ...(rows[g.id] ?? { photoOk: true, idOk: true, answerOk: true, timeOutOk: true, note: '' }),
                            })),
                          }),
                        'Spot check recorded',
                      )
                      .then((r) => r && (setSpot(null), board.reload()))
                  }
                >
                  Record spot check
                </button>
              )}
            </div>
          )}
          {d.checks.length > 0 && (
            <div className="list">
              {d.checks.slice(0, 8).map((c) => (
                <div key={c.id} className="list-item">
                  <span className="small">
                    {c.kind === 'day'
                      ? `Day ${c.date}: ${c.counts?.entries ?? 0} in, ${c.counts?.exits ?? 0} out, barrier ${c.counts?.barrierOpenings ?? '-'}`
                      : `Spot week ${c.date}: ${c.sample.length} checked, ${c.sample.filter((x) => !(x.photoOk && x.idOk && x.answerOk && x.timeOutOk)).length} with a problem`}
                  </span>
                  <span className="muted small">{c.by}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

const PANIC_STATUS: Record<string, { label: string; tone: 'crit' | 'warn' | 'ok' | 'neutral' }> = {
  ringing: { label: 'Not taken', tone: 'crit' },
  taken: { label: 'Guard on it', tone: 'warn' },
  resolved: { label: 'Resolved: to check', tone: 'warn' },
  checked: { label: 'Checked', tone: 'ok' },
  cancelled: { label: 'Cancelled by the resident', tone: 'neutral' },
};
const t = (iso: string | null | undefined) => (iso ? new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(11, 19) : '-');

/**
 * Residents' panics at the site (docs/prima-home/06, W4.2): the five times (received, taken, moved up, arrived,
 * resolved), what the guard found, and the OM's check. The OM covering the site checks each resolved one.
 */
export function HomePanicsSection({ siteId }: { siteId: string }) {
  const board = useLoad(() => api.homePanicBoard(siteId), [siteId]);
  const act = useAction();
  const [notes, setNotes] = useState<Record<string, string>>({});
  if (board.error) return <ErrorNotice error={board.error} />;
  if (!board.data) return <Loading what="panics" />;
  const d = board.data;
  if (!d.installed) return null;
  return (
    <section className="panel" data-home-panics>
      <div className="panel-head">
        <h3>Residents' panics</h3>
        <span className="muted small">{d.panics.length} recent</span>
      </div>
      <div className="list">
        {d.panics.length === 0 && <div className="empty">No panics from residents at this site.</div>}
        {d.panics.map((p) => {
          const st = PANIC_STATUS[p.status] ?? { label: p.status, tone: 'neutral' as const };
          return (
            <div key={p.id} className="list-item" style={{ flexWrap: 'wrap' }} data-home-panic={p.id}>
              <div>
                <div style={{ fontWeight: 600 }}>
                  Unit {p.unitLabel} · {p.place.label}
                  {p.test ? ' · test press' : ''}
                  {p.silent ? ' · silent' : ''}
                </div>
                <div className="muted small mono">
                  received {t(p.times.received)} · taken {t(p.times.acknowledged)} · moved up {t(p.times.escalated)} · arrived{' '}
                  {t(p.times.arrived)} · resolved {t(p.times.resolved)}
                </div>
                {p.outcome && (
                  <div className="small">
                    {p.outcome === 'real' ? 'Real' : p.outcome === 'false' ? 'False alarm' : 'Test'}: {p.note}
                  </div>
                )}
              </div>
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <Chip tone={st.tone}>{st.label}</Chip>
                {d.canCheck && p.status === 'resolved' && (
                  <>
                    <input
                      className="input"
                      placeholder="What you checked"
                      data-panic-check-note
                      value={notes[p.id] ?? ''}
                      onChange={(x) => setNotes((n) => ({ ...n, [p.id]: x.target.value }))}
                    />
                    <button
                      className="btn btn-sm btn-primary"
                      data-panic-check
                      disabled={act.busy || (notes[p.id] ?? '').trim().length < 5}
                      onClick={() =>
                        act
                          .run(() => api.homePanicCheck(p.id, notes[p.id] ?? ''), 'Panic checked; the resident sees it')
                          .then((r) => r && board.reload())
                      }
                    >
                      Checked
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <ErrorNotice error={act.error} />
    </section>
  );
}

type FigureRow = { key: string; name: FigureName; shift: 'D' | 'N' | null; value: string };
const ROWS: FigureRow[] = [
  ...(['D', 'N'] as const).flatMap((sh) =>
    (['guards_contracted', 'guards_present', 'shortfall_action'] as const).map((n) => ({
      key: `${n}:${sh}`,
      name: n,
      shift: sh,
      value: '',
    })),
  ),
  ...(['patrol_rounds_done', 'patrol_rounds_missed', 'incidents_closed'] as const).map((n) => ({
    key: `${n}:`,
    name: n,
    shift: null,
    value: '',
  })),
];

/**
 * Sites > site > Prima Home gate > Figures and monthly report (docs/prima-home/07). The OM checks Prima's suggestion
 * from its own records, fills or changes each figure and sends. A blank figure is not sent, so Prima Home shows it as
 * Unknown, never 0. The month's report waits here until the OM checks it.
 */
export function HomeFiguresSection({ siteId }: { siteId: string }) {
  const [q, setQ] = useState<{ kind: 'day' | 'month'; from?: string }>({ kind: 'day' });
  const board = useLoad(() => api.homeFiguresBoard(siteId, q), [siteId, q.kind, q.from]);
  const act = useAction();
  const [rows, setRows] = useState<Record<string, string> | null>(null);
  const [source, setSource] = useState<FigureSource>('roster');
  const [note, setNote] = useState('');
  const [reportNote, setReportNote] = useState<Record<string, string>>({});
  if (board.error) return <ErrorNotice error={board.error} />;
  if (!board.data) return <Loading what="figures" />;
  const d = board.data;
  if (!d.installed) return null;
  const suggested: Record<string, string> = {};
  for (const f of d.suggestion.figures) suggested[`${f.name}:${f.shift ?? ''}`] = f.text ?? (f.value != null ? String(f.value) : '');
  const vals = rows ?? suggested;
  const already = d.sent.some((f) => f.period.kind === d.period.kind && f.period.from === d.period.from);
  const figures: HomeFigure[] = ROWS.filter((r) => (vals[r.key] ?? '').trim() !== '').map((r) => ({
    name: r.name,
    ...(SHIFT_FIGURES.includes(r.name) ? { shift: r.shift } : {}),
    ...(r.name === 'shortfall_action' ? { text: vals[r.key].trim() } : { value: Number(vals[r.key]) }),
  }));
  return (
    <section className="panel" data-anchor="home-figures" data-home-figures>
      <div className="panel-head">
        <h3>Figures and monthly report to Prima Home</h3>
        <div className="seg">
          <button aria-pressed={q.kind === 'day'} onClick={() => (setQ({ kind: 'day' }), setRows(null))}>
            Day
          </button>
          <button aria-pressed={q.kind === 'month'} onClick={() => (setQ({ kind: 'month' }), setRows(null))}>
            Month
          </button>
        </div>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {!d.tied && (
          <span className="muted small">This site is not tied to a Prima Home estate with its screens on, so nothing is sent.</span>
        )}
        <label className="field">
          <span className="label">{q.kind === 'day' ? 'Day' : 'Month starting'}</span>
          <input
            className="input"
            type="date"
            data-figures-from
            value={d.period.from}
            onChange={(x) => (setQ({ kind: q.kind, from: x.target.value }), setRows(null))}
            style={{ maxWidth: 180 }}
          />
        </label>
        <span className="muted small">
          {d.period.from}
          {d.period.to !== d.period.from ? ` to ${d.period.to}` : ''}. Prima filled what its records show. Leave a figure blank if it was
          not recorded: Prima Home then shows Unknown, never 0.
        </span>
        {d.suggestion.notes.map((n) => (
          <span key={n} className="muted small">
            {n}
          </span>
        ))}
        <div className="list">
          {ROWS.map((r) => (
            <div key={r.key} className="list-item">
              <span>
                {FIGURE_LABEL[r.name]}
                {r.shift ? ` (${r.shift === 'D' ? 'day' : 'night'} shift)` : ''}
              </span>
              <input
                className="input"
                data-figure={r.key}
                disabled={!d.canSend}
                inputMode={r.name === 'shortfall_action' ? 'text' : 'numeric'}
                value={vals[r.key] ?? ''}
                onChange={(x) =>
                  setRows({
                    ...vals,
                    [r.key]: r.name === 'shortfall_action' ? x.target.value : x.target.value.replace(/\D/g, '').slice(0, 3),
                  })
                }
                style={{ maxWidth: r.name === 'shortfall_action' ? 280 : 80 }}
              />
            </div>
          ))}
        </div>
        {d.canSend && (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <select className="select" value={source} onChange={(x) => setSource(x.target.value as FigureSource)} style={{ maxWidth: 160 }}>
              {FIGURE_SOURCES.map((s) => (
                <option key={s} value={s}>
                  From: {s}
                </option>
              ))}
            </select>
            <input
              className="input"
              data-figures-note
              placeholder={already ? 'Why you are correcting (needed)' : 'Note (optional)'}
              value={note}
              onChange={(x) => setNote(x.target.value)}
            />
            <button
              className="btn btn-sm btn-primary"
              data-figures-send
              disabled={act.busy || figures.length === 0 || (already && note.trim().length < 5)}
              onClick={() =>
                act
                  .run(
                    () => api.homeFiguresSend(siteId, { period: d.period, figures, source, note }),
                    already ? 'Correction sent to Prima Home' : 'Figures sent to Prima Home',
                  )
                  .then((r) => r && (setRows(null), setNote(''), board.reload()))
              }
            >
              {already ? 'Send correction' : 'Checked, send'}
            </button>
          </div>
        )}
        {d.sent.length > 0 && (
          <div className="list">
            {d.sent.slice(0, 8).map((f) => (
              <div key={f.id} className="list-item" data-figures-sent={f.period.from}>
                <span className="small">
                  {f.period.kind === 'day' ? f.period.from : `${f.period.from.slice(0, 7)} month`} · {f.figures.length} figures · from{' '}
                  {f.source}
                  {f.revision > 1 ? ` · correction ${f.revision}` : ''}
                </span>
                <span className="muted small">{f.by}</span>
              </div>
            ))}
          </div>
        )}
        <h4 style={{ margin: '8px 0 0' }}>Monthly security report</h4>
        {d.reports.length === 0 && <span className="muted small">Made on the 1st for the month before.</span>}
        {d.reports.map((r) => (
          <div key={r.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch' }} data-home-report={r.month}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>{r.month}</strong>
              <Chip tone={r.status === 'sent' ? 'ok' : 'warn'}>{r.status === 'sent' ? `Sent ${r.sentAt?.slice(0, 10)}` : 'To check'}</Chip>
            </div>
            <ul className="small" style={{ margin: '4px 0' }}>
              {r.lines.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
            {r.status === 'draft' && d.canSend && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <input
                  className="input"
                  placeholder="Your note for the estate office (optional)"
                  value={reportNote[r.id] ?? ''}
                  onChange={(x) => setReportNote((n) => ({ ...n, [r.id]: x.target.value }))}
                />
                <button
                  className="btn btn-sm btn-primary"
                  data-report-send
                  disabled={act.busy}
                  onClick={() =>
                    act
                      .run(() => api.homeReportSend(r.id, reportNote[r.id] ?? ''), 'Report sent to Prima Home')
                      .then((x) => x && board.reload())
                  }
                >
                  Checked, send
                </button>
              </div>
            )}
          </div>
        ))}
        <ErrorNotice error={act.error} />
      </div>
    </section>
  );
}

const DRILLS: { kind: 'offline_1h' | 'offline_24h' | 'spare_swap'; label: string; how: string }[] = [
  {
    kind: 'offline_1h',
    label: 'Offline drill, 1 hour',
    how: "Turn off the post phone's data for an hour; guards keep working; check every entry reaches Prima after.",
  },
  { kind: 'offline_24h', label: 'Offline drill, 24 hours', how: 'The same for a whole day; check the queue is kept and nothing is lost.' },
  {
    kind: 'spare_swap',
    label: 'Spare phone swapped in',
    how: 'Take the working phone away; a guard signs in on the spare, syncs and opens a pass and the still-inside list.',
  },
];

/**
 * Sites > site > Prima Home gate > Go-live drills (docs/prima-home/08; W2.13, M6): the OM covering the site records each
 * drill with what was done and seen. infra/check-golive.sh --site reads the last record of each.
 */
export function GoLiveDrillsSection({
  siteId,
  drills,
  canRecord,
  onSaved,
}: {
  siteId: string;
  drills: Partial<Record<string, { at: string; by: string; passed: boolean; note: string }>>;
  canRecord: boolean;
  onSaved: () => void;
}) {
  const act = useAction();
  const [note, setNote] = useState<Record<string, string>>({});
  return (
    <section className="panel" data-anchor="golive-drills" data-golive-drills>
      <div className="panel-head">
        <h3>Go-live drills</h3>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <ErrorNotice error={act.error} />
        <span className="muted small">Each must pass before the site goes live with Prima Home. The last record of each counts.</span>
        {DRILLS.map((x) => {
          const last = drills[x.kind];
          return (
            <div key={x.kind} data-drill={x.kind} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <strong>{x.label}</strong>
              <span className="muted small">{x.how}</span>
              <span className="small" data-drill-last>
                {last ? `${last.passed ? 'Passed' : 'Failed'} on ${last.at.slice(0, 10)} (${last.by}): ${last.note}` : 'Not recorded yet'}
              </span>
              {canRecord && (
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    data-drill-note
                    placeholder="What was done and what was seen"
                    value={note[x.kind] ?? ''}
                    onChange={(e) => setNote({ ...note, [x.kind]: e.target.value })}
                  />
                  {[true, false].map((passed) => (
                    <button
                      key={String(passed)}
                      className={`btn btn-sm${passed ? ' btn-primary' : ''}`}
                      data-drill-record={passed ? 'pass' : 'fail'}
                      disabled={act.busy || (note[x.kind] ?? '').trim().length < 5}
                      onClick={() =>
                        act
                          .run(() => api.gateDrillRecord(siteId, { kind: x.kind, passed, note: note[x.kind] ?? '' }), 'Drill recorded')
                          .then((r) => r && (setNote({ ...note, [x.kind]: '' }), onSaved()))
                      }
                    >
                      {passed ? 'Passed' : 'Failed'}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Addition 30: the CMS event summaries Prima Home's OM checked and signed. A record only. */
export function HomeCmsSummariesSection({ siteId }: { siteId: string }) {
  const board = useLoad(() => api.homeCmsSummaries(siteId), [siteId]);
  if (board.error) return <ErrorNotice error={board.error} />;
  if (!board.data || !board.data.length) return null;
  return (
    <section className="panel" data-anchor="home-cms-summaries" data-home-cms-summaries>
      <div className="panel-head">
        <h3>CMS event summaries from Prima Home</h3>
        <span className="muted small">{board.data.length}</span>
      </div>
      <div className="list">
        {board.data.map((c) => (
          <div key={c.eventId} className="list-item">
            <div>
              <div style={{ fontWeight: 600 }}>
                {c.alarmKind ?? 'CMS event'} {c.alarmAt ? `· ${c.alarmAt.slice(0, 16).replace('T', ' ')}` : ''}
              </div>
              <div className="small">{c.summary}</div>
              <div className="muted small">
                Drafted by Arisha, checked and signed by the OM in Prima Home {c.signedAt.slice(0, 16).replace('T', ' ')}. A record only.
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

const CLIP_STATUS: Record<string, string> = {
  arriving: 'Arriving from CMS',
  sent: 'Sent, waiting for Prima Home to store it',
  stored: 'Stored by Prima Home',
  none: 'Answered: no clip',
  refused: 'Refused (did not check out)',
};

/** Piece 11: camera clips CMS exported for Prima Home, and open requests. Prima Secure keeps the record, not the video. */
export function HomeClipsSection({ siteId }: { siteId: string }) {
  const board = useLoad(() => api.homeClips(siteId), [siteId]);
  if (board.error) return <ErrorNotice error={board.error} />;
  if (!board.data || !board.data.installed || (!board.data.clips.length && !board.data.requests)) return null;
  const d = board.data;
  return (
    <section className="panel" data-anchor="home-clips" data-home-clips>
      <div className="panel-head">
        <h3>Camera clips for Prima Home</h3>
        <span className="muted small">{d.requests ? `${d.requests} request(s) waiting at CMS` : ''}</span>
      </div>
      <p className="muted small">
        Full recordings stay on the site recorder. CMS exports a short clip for an incident or a Prima Home request; Prima Home keeps it 6
        months. Prima Secure keeps this record for 6 months, not the video.
      </p>
      <div className="list">
        {d.clips.map((c) => (
          <div key={c.id} className="list-item" data-clip-status={c.status}>
            <div>
              <div style={{ fontWeight: 600 }}>
                {c.gateRef ? `Gate entry ${c.gateRef}` : c.eventId ? 'CMS event' : 'Request'}
                {c.requestId ? ` · request ${c.requestId}` : ''}
                {c.from ? ` · ${c.from.slice(0, 19).replace('T', ' ')}` : ''}
              </div>
              <div className="small">
                {CLIP_STATUS[c.status] ?? c.status}
                {c.refusedReason ? `: ${c.refusedReason}` : ''}
                {c.noneReason ? ` (${c.noneReason.replace(/_/g, ' ')})` : ''}
                {c.homeKeepUntil ? `, kept by Prima Home to ${c.homeKeepUntil}` : ''}
              </div>
              <div className="muted small">
                {c.reason} · {c.exportedBy}
                {c.sizeBytes ? ` · ${Math.round(c.sizeBytes / 1000)} kB from ${c.deviceId}` : ''}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Link addition 22: residents' thanks to the guard on duty, found from the clock-ins (Prima Home holds no guard names). */
export function HomeThanksSection({ siteId }: { siteId: string }) {
  const board = useLoad(() => api.homeThanksBoard(siteId), [siteId]);
  if (board.error) return <ErrorNotice error={board.error} />;
  if (!board.data || !board.data.installed || !board.data.thanks.length) return null;
  return (
    <section className="panel" data-anchor="home-thanks" data-home-thanks>
      <div className="panel-head">
        <h3>Thanks from residents</h3>
        <span className="muted small">{board.data.thanks.length}</span>
      </div>
      <div className="list">
        {board.data.thanks.map((t) => (
          <div key={t.id} className="list-item">
            <div>
              <div style={{ fontWeight: 600 }}>{t.guard ?? 'No guard clocked in then'}</div>
              <div className="muted small">
                {t.at.slice(0, 16).replace('T', ' ')} · {t.about}
                {t.unitLabel ? ` · unit ${t.unitLabel}` : ''}
              </div>
              <div className="small">{t.text}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
