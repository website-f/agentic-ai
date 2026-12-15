import { useState } from 'react';
import { Named } from '../named';
import { api } from '../api';
import type { ProofInput } from '@prima/core';
import { ProofPicker } from './Proof';
import { Chip, ErrorNotice, dateTimeLabel, useAction, useLoad, type Tone } from '../ui';

/**
 * The last five gaps (Fauzan, 29 Nov 2026). Acting head and mandatory leave show on Home only for the people they
 * concern; the keys register and lost and found sit in the company office. Every rule is checked again on the server.
 */

const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

/** 1. A company head or a department head names who acts for them while away (up to 30 days). */
export function ActingPanel() {
  const { data } = useLoad(() => api.actingBoard(), []);
  const act = useAction();
  const [who, setWho] = useState('');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [reason, setReason] = useState('');
  const [endNote, setEndNote] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  if (!data || !data.installed || (!data.canName && !data.rows.length && !data.actingNow)) return null;
  const live = data.rows.filter((r) => r.state === 'acting' || r.state === 'coming');
  // Staff ease recheck (29 Nov 2026): used a few times a year, so the form waits behind one button on Home.
  if (!formOpen && !live.length && !data.actingNow)
    return (
      <div className="row" style={{ justifyContent: 'flex-end', margin: '4px 0 12px' }}>
        <button className="btn btn-sm btn-ghost" onClick={() => setFormOpen(true)}>
          Going away? Name who acts
        </button>
      </div>
    );
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Acting head</h2>
        {data.actingNow && <Chip tone="info">You act for {data.actingNow.holderName}</Chip>}
      </div>
      {data.actingNow && (
        <p className="small">
          You act as {data.actingNow.post} for {data.actingNow.holderName} until {data.actingNow.to}. You approve what they would approve,
          never your own work.
        </p>
      )}
      {live.map((r) => (
        <div key={r.line.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
          <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontWeight: 600 }}>
                {r.line.actingName} acts as {r.line.post} for {r.line.holderName}
              </div>
              <div className="muted small">
                {r.line.from} to {r.line.to}: {r.line.reason}
              </div>
            </div>
            <Chip tone={r.state === 'acting' ? 'ok' : 'neutral'}>{r.state === 'acting' ? 'Acting now' : 'Coming'}</Chip>
          </div>
          {r.canEnd && (
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <Named label="Why it ends early">
                <input className="input" aria-label="Why it ends early" value={endNote} onChange={(e) => setEndNote(e.target.value)} />
              </Named>
              <button
                data-step="final"
                className="btn btn-sm"
                disabled={act.busy || endNote.trim().length < 3}
                onClick={() => act.run(() => api.endActing(r.line.id, endNote), 'Acting ended.')}
              >
                End now
              </button>
            </div>
          )}
        </div>
      ))}
      {data.canName && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          <Named label={`Who acts for you as ${data.post}`}>
            <select className="input" aria-label="Who acts for you" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Choose…</option>
              {data.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.title ? ` (${p.title})` : ''}
                </option>
              ))}
            </select>
          </Named>
          <Named label="First day">
            <input className="input" type="date" aria-label="First day" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Named>
          <Named label="Last day">
            <input className="input" type="date" aria-label="Last day" value={to} onChange={(e) => setTo(e.target.value)} />
          </Named>
          <Named label="Why">
            <input
              className="input"
              aria-label="Why"
              placeholder="Annual leave 1-5 Dec"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || !who || reason.trim().length < 5}
            onClick={() => act.run(() => api.nameActing(who, from, to, reason), 'Acting head named.')}
          >
            Name acting
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

const ML_TONE: Record<string, [Tone, string]> = { taken: ['ok', 'Taken'], booked: ['info', 'Booked'], not_yet: ['warn', 'Not yet'] };

/** 3. Mandatory leave for money posts: the Chief of Staff sets who and how many days in a row. */
export function MandatoryLeavePanel() {
  const { data } = useLoad(() => api.mandatoryLeaveBoard(), []);
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(5);
  const [pick, setPick] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  if (!data || !data.installed || (!data.canSet && !data.rows.length)) return null;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Mandatory leave {data.year}</h2>
        {data.days != null && <span className="muted small">{data.days} days in a row of annual leave</span>}
      </div>
      <div className="list">
        {data.rows.length === 0 && <div className="empty">No one is listed yet.</div>}
        {data.rows.map((r) => (
          <div key={r.userId} className="list-item">
            <div>
              <div style={{ fontWeight: 600 }}>{r.name}</div>
              <div className="muted small">
                {r.post} · longest block {r.booked} day{r.booked === 1 ? '' : 's'}
              </div>
            </div>
            <Chip tone={ML_TONE[r.state][0]}>{ML_TONE[r.state][1]}</Chip>
          </div>
        ))}
      </div>
      {data.canSet && (
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setOpen(!open);
            setPick(data.setting?.staff.map((s) => s.userId) ?? []);
            setDays(data.days ?? 5);
          }}
        >
          {open ? 'Close' : 'Set the list'}
        </button>
      )}
      {open && data.canSet && (
        <div style={{ display: 'grid', gap: 8 }}>
          <Named label="Days in a row">
            <input
              className="input"
              type="number"
              min={3}
              max={15}
              aria-label="Days in a row"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            />
          </Named>
          <Named label="Staff in money posts">
            <select
              className="input"
              multiple
              size={8}
              aria-label="Staff in money posts"
              value={pick}
              onChange={(e) => setPick([...e.target.selectedOptions].map((o) => o.value))}
            >
              {data.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.title ? ` (${p.title})` : ''}
                </option>
              ))}
            </select>
          </Named>
          <Named label="Reason">
            <input className="input" aria-label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || reason.trim().length < 5}
            onClick={() =>
              act.run(
                () =>
                  api.setMandatoryLeave(
                    data.year,
                    days,
                    pick.map((userId) => ({ userId, post: '' })),
                    reason,
                  ),
                'Mandatory leave saved.',
              )
            }
          >
            Save
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

const KEY_TONE: Record<string, [Tone, string]> = {
  in_office: ['ok', 'In the office'],
  out: ['info', 'Out'],
  lost: ['crit', 'Lost'],
  retired: ['neutral', 'Off the register'],
};

/** 4. The keys register: who holds each site or office key. */
export function KeysPanel({ companyId }: { companyId: string }) {
  const { data } = useLoad(() => api.keysBoard(companyId), [companyId]);
  const act = useAction();
  const [label, setLabel] = useState('');
  const [siteId, setSiteId] = useState('');
  const [copies, setCopies] = useState(1);
  const [step, setStep] = useState<Record<string, { to: string; note: string }>>({});
  if (!data || !data.installed) return null;
  const s = (id: string) => step[id] ?? { to: '', note: '' };
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Keys register</h2>
        <span className="muted small">Keys out over {data.warnDays} days are marked</span>
      </div>
      <div className="list">
        {data.rows.length === 0 && <div className="empty">No keys on the register yet.</div>}
        {data.rows.map((r) => (
          <div key={r.key.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 600 }}>
                  {r.key.label} · {r.siteName}
                </div>
                <div className="muted small">
                  {r.key.copies} cop{r.key.copies === 1 ? 'y' : 'ies'}
                  {r.key.holder ? ` · with ${r.key.holder.name} since ${dateTimeLabel(r.key.holder.since)}` : ''}
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                {r.outLong && <Chip tone="warn">Out long</Chip>}
                <Chip tone={KEY_TONE[r.key.status][0]}>{KEY_TONE[r.key.status][1]}</Chip>
              </div>
            </div>
            {data.canKeep && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                {r.key.status === 'in_office' && (
                  <Named label="Hand to">
                    <input
                      className="input"
                      aria-label="Hand to"
                      value={s(r.key.id).to}
                      onChange={(e) => setStep({ ...step, [r.key.id]: { ...s(r.key.id), to: e.target.value } })}
                    />
                  </Named>
                )}
                <Named label="Note">
                  <input
                    className="input"
                    aria-label="Note"
                    value={s(r.key.id).note}
                    onChange={(e) => setStep({ ...step, [r.key.id]: { ...s(r.key.id), note: e.target.value } })}
                  />
                </Named>
                {r.key.status === 'in_office' && (
                  <button
                    className="btn btn-sm"
                    disabled={act.busy}
                    onClick={() => act.run(() => api.keyStep(r.key.id, 'hand_over', s(r.key.id).to, s(r.key.id).note), 'Key handed over.')}
                  >
                    Hand over
                  </button>
                )}
                {r.key.status === 'out' && (
                  <button
                    className="btn btn-sm"
                    disabled={act.busy}
                    onClick={() => act.run(() => api.keyStep(r.key.id, 'return', '', s(r.key.id).note), 'Key returned.')}
                  >
                    Returned
                  </button>
                )}
                {(r.key.status === 'out' || r.key.status === 'in_office') && (
                  <button
                    className="btn btn-sm btn-decide-no"
                    disabled={act.busy}
                    onClick={() => act.run(() => api.keyStep(r.key.id, 'lost', '', s(r.key.id).note), 'Key reported lost.')}
                  >
                    Lost
                  </button>
                )}
                {r.key.status === 'lost' && (
                  <button
                    className="btn btn-sm"
                    disabled={act.busy}
                    onClick={() => act.run(() => api.keyStep(r.key.id, 'found', '', s(r.key.id).note), 'Key found.')}
                  >
                    Found
                  </button>
                )}
                {(r.key.status === 'in_office' || r.key.status === 'lost') && (
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={act.busy}
                    onClick={() => act.run(() => api.keyStep(r.key.id, 'retire', '', s(r.key.id).note), 'Key taken off the register.')}
                  >
                    Take off
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      {data.canKeep && (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          <Named label="Where">
            <select className="input" aria-label="Where" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
              <option value="">Company office</option>
              {data.sites.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Named>
          <Named label="Which key">
            <input
              className="input"
              aria-label="Which key"
              placeholder="Main gate padlock"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </Named>
          <Named label="Copies">
            <input
              className="input"
              type="number"
              min={1}
              max={20}
              aria-label="Copies"
              value={copies}
              onChange={(e) => setCopies(Number(e.target.value))}
            />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || label.trim().length < 2}
            onClick={() => act.run(() => api.addKey(companyId, siteId || null, label, copies), 'Key added.')}
          >
            Add key
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}

const LOST_TONE: Record<string, [Tone, string]> = {
  held: ['warn', 'Held'],
  returned: ['ok', 'Returned'],
  to_police: ['info', 'To the police'],
  disposed: ['neutral', 'Disposed'],
};

/** 5. Lost and found: logged with a photo, handed back against the owner's signed slip. */
export function LostFoundPanel({ companyId }: { companyId: string }) {
  const { data } = useLoad(() => api.lostBoard(companyId), [companyId]);
  const act = useAction();
  const [f, setF] = useState({ siteId: '', what: '', where: '', foundOn: today(), foundBy: '', keptAt: '' });
  const [photo, setPhoto] = useState<ProofInput[]>([]);
  const [closing, setClosing] = useState<string | null>(null);
  const [c, setC] = useState({ action: 'returned', to: '', note: '' });
  const [slip, setSlip] = useState<ProofInput[]>([]);
  if (!data || !data.installed) return null;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Lost and found</h2>
        <span className="muted small">Kept at least {data.holdDays} days</span>
      </div>
      <div className="list">
        {data.rows.length === 0 && <div className="empty">Nothing logged yet.</div>}
        {data.rows.map((r) => (
          <div key={r.item.id} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 4 }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontWeight: 600 }}>
                  {r.item.ref} · {r.item.what}
                </div>
                <div className="muted small">
                  Found {r.item.foundOn} at {r.item.where} ({r.siteName}) by {r.item.foundBy}; kept at {r.item.keptAt}
                  {r.item.closed ? ` · ${r.item.closed.to || ''} ${r.item.closed.note}` : ''}
                </div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                {r.heldLong && <Chip tone="warn">Held long</Chip>}
                <Chip tone={LOST_TONE[r.item.status][0]}>{LOST_TONE[r.item.status][1]}</Chip>
              </div>
            </div>
            {data.canKeep && r.item.status === 'held' && (
              <button className="btn btn-sm" onClick={() => setClosing(closing === r.item.id ? null : r.item.id)}>
                {closing === r.item.id ? 'Close' : 'Hand back or close'}
              </button>
            )}
            {closing === r.item.id && (
              <div style={{ display: 'grid', gap: 6 }}>
                <Named label="What happened">
                  <select
                    className="input"
                    aria-label="What happened"
                    value={c.action}
                    onChange={(e) => setC({ ...c, action: e.target.value })}
                  >
                    <option value="returned">Handed back to the owner</option>
                    <option value="to_police">Handed to the police</option>
                    <option value="disposed">Disposed of (company head, after the hold)</option>
                  </select>
                </Named>
                <Named label={c.action === 'to_police' ? 'Police station' : 'Owner'}>
                  <input className="input" aria-label="To" value={c.to} onChange={(e) => setC({ ...c, to: e.target.value })} />
                </Named>
                <Named label={c.action === 'returned' ? 'How the owner proved it is theirs' : 'Note'}>
                  <input className="input" aria-label="Note" value={c.note} onChange={(e) => setC({ ...c, note: e.target.value })} />
                </Named>
                {c.action !== 'disposed' && <ProofPicker site={null} refText={r.item.ref} items={slip} onChange={setSlip} required />}
                <button
                  className="btn btn-primary btn-sm"
                  disabled={act.busy}
                  onClick={() =>
                    act.run(
                      () => api.closeLostItem(r.item.id, c.action, c.to, c.note, slip).then((x) => (setSlip([]), setClosing(null), x)),
                      'Saved.',
                    )
                  }
                >
                  Save
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      {data.canKeep && (
        <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
          <h3 className="small">Log a found item</h3>
          <Named label="Where">
            <select className="input" aria-label="Site" value={f.siteId} onChange={set('siteId')}>
              <option value="">Company office</option>
              {data.sites.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Named>
          <Named label="What">
            <input className="input" aria-label="What" placeholder="Black wallet with IC" value={f.what} onChange={set('what')} />
          </Named>
          <Named label="Found at">
            <input className="input" aria-label="Found at" value={f.where} onChange={set('where')} />
          </Named>
          <Named label="Found on">
            <input className="input" type="date" aria-label="Found on" value={f.foundOn} onChange={set('foundOn')} />
          </Named>
          <Named label="Found by">
            <input className="input" aria-label="Found by" value={f.foundBy} onChange={set('foundBy')} />
          </Named>
          <Named label="Kept at">
            <input className="input" aria-label="Kept at" value={f.keptAt} onChange={set('keptAt')} />
          </Named>
          <ProofPicker site={null} refText="Found item" items={photo} onChange={setPhoto} required />
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || !photo.length}
            onClick={() =>
              act.run(
                () => api.logLostItem(companyId, { ...f, siteId: f.siteId || null }, photo).then((x) => (setPhoto([]), x)),
                'Item logged.',
              )
            }
          >
            Log item
          </button>
        </div>
      )}
      <ErrorNotice error={act.error} />
    </section>
  );
}
