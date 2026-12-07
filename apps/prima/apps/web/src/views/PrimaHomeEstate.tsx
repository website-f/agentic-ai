import { useState } from 'react';
import {
  CHILD_OUTCOMES,
  CHILD_OUTCOME_LABEL,
  STEPS_OF_WHAT,
  TASK_STEP_LABEL,
  TASK_WHAT_LABEL,
  gateKit,
  type ChildOutcome,
  type HomeDuty,
  type TaskStep,
} from '@prima/core';
import type { HomeEstateInput, HomeEstateOpName, PhotoInput } from '../api';
import { Chip, ErrorNotice, hhmm, useAction } from '../ui';
import { deviceNow, newClientRef, submit, type HomeGateHeld } from '../duty/offline';
import { PinPad } from './DutyDevice';
import { EvidenceCamera } from './Camera';

/**
 * Prima Home's estate life on the site device (link additions 15 to 22, Build 2): facility check-in, courier returns,
 * food at the lobby, the fire roll call, wrongly parked cars and lost and found. Only the jobs the OM agreed for the
 * estate show (units.roll guardDuties); the roll call is always there. Every step is signed with staff number and PIN and
 * goes through the encrypted outbox, so it still counts when the signal drops. A courier return's code is checked here
 * against Prima Home's hash; the code itself is never sent or kept.
 */

export type EstateMode = 'booking' | 'returns' | 'food' | 'rollcall' | 'parking' | 'lost' | 'tasks' | 'children' | 'face';
type Estate = HomeGateHeld['estate'];
type Site = { code: string; lat: number; lng: number };

const MODE_DUTY: Record<EstateMode, HomeDuty | null> = {
  booking: 'facility_checkin',
  returns: 'returns',
  food: 'lobby_food',
  rollcall: null,
  parking: 'parking',
  lost: 'lost_found',
  tasks: null,
  children: 'child_alone',
  face: null,
};
const MODE_TITLE: Record<EstateMode, string> = {
  booking: 'Facility check-in',
  returns: 'Courier returns',
  food: 'Food at the lobby',
  rollcall: 'Fire roll call',
  parking: 'Wrongly parked car',
  lost: 'Lost and found',
  tasks: 'Tasks for residents',
  children: 'Children who may not leave alone',
  face: 'Face check',
};
/** Build 4: the jobs whose tasks Prima Home sends as guard.task (addition 25). */
const TASK_DUTIES: HomeDuty[] = ['holiday_watch', 'elderly_check', 'escort'];
const ANSWER_LABEL = { safe: 'Safe', need_help: 'Needs help', no_answer: 'No answer' } as const;

/** The estate part of the Gate (Prima Home) section. */
export function HomeEstatePanel({ held, onEstate }: { held: HomeGateHeld; onEstate: (mode: EstateMode) => void }) {
  const e = held.estate;
  if (!e) return null;
  const modes = (Object.keys(MODE_DUTY) as EstateMode[]).filter(
    (m) => m !== 'rollcall' && m !== 'tasks' && m !== 'face' && e.guardDuties.includes(MODE_DUTY[m]!),
  );
  const tasksOn = TASK_DUTIES.some((d) => e.guardDuties.includes(d));
  const openTasks = e.tasks.filter((t) => !t.closed);
  const waitingReturns = e.returns.filter((r) => r.status === 'dropped').length;
  const today = e.bookings.filter((b) => b.status === 'booked').length;
  return (
    <div data-anchor="primahome-estate" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="panel-head" style={{ padding: 0 }}>
        <h4 style={{ margin: 0 }}>Estate</h4>
        <span className="muted small">
          {today ? `${today} booking(s)` : ''}
          {waitingReturns ? ` · ${waitingReturns} return(s) at the guardhouse` : ''}
        </span>
      </div>
      {e.rollCall && (
        <div className="notice" data-tone="crit" data-rollcall-banner={e.rollCall.waiting ? 'waiting' : 'running'}>
          {e.rollCall.waiting
            ? 'Roll call asked: waiting for Prima Home to start it.'
            : `${e.rollCall.drill ? 'Drill: ' : ''}fire roll call running for ${e.rollCall.blocks.join(', ')}.`}{' '}
          <button className="btn btn-sm btn-danger" onClick={() => onEstate('rollcall')}>
            Open roll call
          </button>
        </div>
      )}
      {e.landed && <div className="notice">Landed estate on public roads: entry is never refused here.</div>}
      {!e.access.gateCheckIn && (
        <div className="notice" data-own-gate>
          This estate's own gate system checks the passes. Use this device for walk-ins, parcels and the estate jobs.
        </div>
      )}
      {openTasks.length > 0 && (
        <div className="notice" data-tone="warn" data-tasks-banner>
          {openTasks.length} task(s) for residents:{' '}
          {openTasks
            .slice(0, 3)
            .map((t) => `${TASK_WHAT_LABEL[t.what]} ${t.unitLabel}`)
            .join(', ')}
          .{' '}
          <button className="btn btn-sm" onClick={() => onEstate('tasks')}>
            Open tasks
          </button>
        </div>
      )}
      {held.primary && (
        <div className="big-actions">
          {!e.rollCall && (
            <button className="btn btn-danger" data-estate-open="rollcall" onClick={() => onEstate('rollcall')}>
              Fire roll call
            </button>
          )}
          {tasksOn && (
            <button className="btn" data-estate-open="tasks" onClick={() => onEstate('tasks')}>
              {MODE_TITLE.tasks}
              {openTasks.length ? ` (${openTasks.length})` : ''}
            </button>
          )}
          {modes.map((m) => (
            <button key={m} className="btn" data-estate-open={m} onClick={() => onEstate(m)}>
              {MODE_TITLE[m]}
              {m === 'children' && e.children.length ? ` (${e.children.length})` : ''}
            </button>
          ))}
        </div>
      )}
      {e.events.length > 0 && (
        <div className="list">
          {e.events.slice(0, 5).map((v) => (
            <div key={v.eventId} className="list-item">
              <div>
                <div style={{ fontWeight: 600 }}>{v.title}</div>
                <div className="muted small">
                  {v.place ?? ''} · {hhmm(v.startsAt)} to {hhmm(v.endsAt)}
                  {v.expectedHeads != null ? ` · about ${v.expectedHeads} people` : ''}
                  {v.outsideGuests ? `, ${v.outsideGuests} from outside` : ''}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const sent = (x: { sent: boolean }) => (x.sent ? 'Saved' : 'No internet: saved on this device and sent later');
type Go = (op: HomeEstateOpName, body: Record<string, unknown>, done?: string) => Promise<unknown>;
type Shared = {
  estate: Estate;
  units: string[];
  pinOk: boolean;
  busy: boolean;
  go: Go;
  site: Site;
  onDone: () => void;
  held: HomeGateHeld;
};

/** One estate step, with the guard's PIN. */
export function HomeEstateDesk({ mode, held, site, onDone }: { mode: EstateMode; held: HomeGateHeld; site: Site; onDone: () => void }) {
  const [staffNo, setStaffNo] = useState('');
  const [pin, setPin] = useState('');
  const act = useAction();
  const pinOk = !!staffNo && pin.length === 4;
  const go: Go = (op, body, done) =>
    act.run(
      () =>
        submit({
          kind: 'estate',
          op,
          body: { staffNo, pin, clientRef: newClientRef(), recordedAt: deviceNow(), ...body } as HomeEstateInput,
        }),
      done ?? sent,
    );
  const shared: Shared = { estate: held.estate, units: held.units.map((u) => u.unitLabel), pinOk, busy: act.busy, go, site, onDone, held };
  return (
    <section className="panel" data-estate-desk={mode}>
      <div className="panel-head">
        <h2>{MODE_TITLE[mode]}</h2>
        <button className="btn btn-ghost" data-estate-back onClick={onDone}>
          Back
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <PinPad staffNo={staffNo} setStaffNo={setStaffNo} pin={pin} setPin={setPin} />
        <ErrorNotice error={act.error} />
        {mode === 'booking' && <Bookings {...shared} />}
        {mode === 'returns' && <Returns {...shared} />}
        {mode === 'food' && <Food {...shared} />}
        {mode === 'rollcall' && <RollCall {...shared} />}
        {mode === 'parking' && <Parking {...shared} />}
        {mode === 'lost' && <Lost {...shared} />}
        {mode === 'tasks' && <Tasks {...shared} />}
        {mode === 'children' && <Children {...shared} />}
        {mode === 'face' && <FaceCheck {...shared} />}
      </div>
    </section>
  );
}

function UnitField({ units, value, set, id }: { units: string[]; value: string; set: (v: string) => void; id: string }) {
  return (
    <label className="field">
      <span className="label">Unit</span>
      <input className="input" list={id} value={value} onChange={(e) => set(e.target.value.toUpperCase().trim())} data-estate-unit />
      <datalist id={id}>
        {units.map((u) => (
          <option key={u} value={u} />
        ))}
      </datalist>
    </label>
  );
}

function PhotoStep({
  site,
  refText,
  photo,
  setPhoto,
  label,
}: {
  site: Site;
  refText: string;
  photo: PhotoInput | null;
  setPhoto: (p: PhotoInput | null) => void;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  if (photo)
    return (
      <div className="row" style={{ gap: 8 }}>
        <Chip tone="ok">Photo taken</Chip>
        <button className="btn btn-sm" onClick={() => setPhoto(null)}>
          Take again
        </button>
      </div>
    );
  return open ? (
    <EvidenceCamera site={site} refText={refText} collect onSend={async (p) => setPhoto(p)} onDone={() => setOpen(false)} />
  ) : (
    <button className="btn" data-estate-photo onClick={() => setOpen(true)}>
      {label}
    </button>
  );
}

function Bookings({ estate, pinOk, busy, go, onDone }: Shared) {
  const list = estate.bookings.filter((b) => b.status !== 'cancelled');
  return (
    <div className="list">
      {list.length === 0 && <div className="empty">No bookings today or tomorrow.</div>}
      {list.map((b) => (
        <div key={b.bookingId} className="list-item">
          <div>
            <div style={{ fontWeight: 600 }}>
              {b.facility} · {b.unitLabel}
            </div>
            <div className="muted small">
              {hhmm(b.startsAt)} to {hhmm(b.endsAt)} · {b.guests} guest(s)
            </div>
          </div>
          {b.status === 'checked_in' ? (
            <Chip tone="ok">Checked in {b.checkedInAt ? hhmm(b.checkedInAt) : ''}</Chip>
          ) : (
            <button
              className="btn btn-sm btn-primary"
              disabled={busy || !pinOk}
              data-estate-act="booking_checkin"
              onClick={async () => {
                if (await go('booking_checkin', { bookingId: b.bookingId }, 'Checked in')) onDone();
              }}
            >
              Check in
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function Returns({ estate, pinOk, busy, go, onDone }: Shared) {
  const [codeFor, setCodeFor] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const list = estate.returns.filter((r) => r.status !== 'collected');
  return (
    <div className="list">
      {list.length === 0 && <div className="empty">No courier returns booked.</div>}
      {list.map((r) => (
        <div key={r.returnId} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div>
            <div style={{ fontWeight: 600 }}>
              {r.unitLabel} · {r.courier}
            </div>
            <div className="muted small">
              {r.trackingNo ? `${r.trackingNo} · ` : ''}
              {r.status === 'dropped' ? `left at the guardhouse ${r.droppedAt ? hhmm(r.droppedAt) : ''}` : 'not left yet'}
            </div>
          </div>
          {r.status === 'expected' && (
            <button
              className="btn btn-sm"
              disabled={busy || !pinOk}
              data-estate-act="return_dropped"
              onClick={async () => {
                if (await go('return_dropped', { returnId: r.returnId, unitLabel: r.unitLabel }, 'Return kept at the guardhouse')) onDone();
              }}
            >
              Resident left it here
            </button>
          )}
          {r.status === 'dropped' &&
            (codeFor === r.returnId ? (
              <div className="row" style={{ gap: 6 }}>
                <input
                  className="input mono"
                  inputMode="numeric"
                  value={code}
                  onChange={(e) => setCode(e.target.value.trim())}
                  placeholder="Courier's code"
                  data-estate-code
                />
                <button
                  className="btn btn-sm btn-primary"
                  disabled={busy || !pinOk || code.length < 4}
                  data-estate-act="return_collected"
                  onClick={async () => {
                    setMsg(null);
                    if ((await gateKit.hashPassCode(r.codeSalt, code)) !== r.codeHash) {
                      setCode('');
                      return setMsg('Wrong code. Do not hand the parcel over.');
                    }
                    if (
                      await go(
                        'return_collected',
                        { returnId: r.returnId, unitLabel: r.unitLabel, codeChecked: true },
                        'Handed to the courier',
                      )
                    )
                      onDone();
                  }}
                >
                  Check and hand over
                </button>
              </div>
            ) : (
              <button className="btn btn-sm" onClick={() => setCodeFor(r.returnId)}>
                Courier is here
              </button>
            ))}
        </div>
      ))}
      {msg && (
        <div className="notice" data-tone="warn">
          {msg}
        </div>
      )}
    </div>
  );
}

function Food({ estate, units, pinOk, busy, go, site, onDone }: Shared) {
  const [unit, setUnit] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<PhotoInput | null>(null);
  return (
    <>
      <UnitField units={units} value={unit} set={setUnit} id="ph-food-units" />
      <label className="field">
        <span className="label">Note (rider, shop, what it is)</span>
        <input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      </label>
      <PhotoStep site={site} refText={`${site.code} food ${unit}`} photo={photo} setPhoto={setPhoto} label="Photo of the food (optional)" />
      <button
        className="btn btn-primary"
        disabled={busy || !pinOk || !units.includes(unit)}
        data-estate-act="lobby_food"
        onClick={async () => {
          if (await go('lobby_food', { unitLabel: unit, note, photo }, 'Household told')) onDone();
        }}
      >
        Tell the household
      </button>
      {estate.food.length > 0 && (
        <span className="muted small">Today: {estate.food.map((f) => `${f.unitLabel} ${hhmm(f.at)}`).join(', ')}</span>
      )}
    </>
  );
}

function RollCall({ estate, units, pinOk, busy, go, onDone }: Shared) {
  const rc = estate.rollCall;
  const [blocks, setBlocks] = useState('');
  const [reason, setReason] = useState('');
  const [drill, setDrill] = useState<boolean | null>(null);
  const [unit, setUnit] = useState('');
  const [people, setPeople] = useState('');
  if (!rc)
    return (
      <>
        <div className="notice">
          Ask Prima Home to start a roll call. It starts only if the estate has its Bomba-approved procedure on record. Never go into smoke
          or an unsafe area.
        </div>
        <label className="field">
          <span className="label">Blocks (comma between)</span>
          <input className="input" value={blocks} onChange={(e) => setBlocks(e.target.value)} data-rollcall-blocks />
        </label>
        <label className="field">
          <span className="label">Why</span>
          <input
            className="input"
            value={reason}
            maxLength={200}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Fire alarm, smoke, drill"
            data-rollcall-reason
          />
        </label>
        <div className="seg">
          <button aria-pressed={drill === false} onClick={() => setDrill(false)} data-rollcall-drill="no">
            Real
          </button>
          <button aria-pressed={drill === true} onClick={() => setDrill(true)} data-rollcall-drill="yes">
            Drill
          </button>
        </div>
        <button
          className="btn btn-danger"
          disabled={busy || !pinOk || !blocks.trim() || reason.trim().length < 3 || drill === null}
          data-estate-act="rollcall_start"
          onClick={async () => {
            if (
              await go(
                'rollcall_start',
                {
                  blocks: blocks
                    .split(',')
                    .map((b) => b.trim())
                    .filter(Boolean),
                  reason,
                  drill,
                },
                'Asked: Prima Home starts the roll call',
              )
            )
              onDone();
          }}
        >
          Ask Prima Home to start the roll call
        </button>
      </>
    );
  if (rc.waiting)
    return (
      <div className="notice" data-tone="warn">
        Asked at {hhmm(rc.startedAt)}. Waiting for Prima Home to start it. Direct people to the assembly point meanwhile.
      </div>
    );
  const marked = new Map(rc.marked.map((m) => [m.unitLabel, m.answer]));
  const help = rc.units.filter((u) => u.answer === 'need_help' || u.mayNeedHelp);
  return (
    <>
      <div className="notice" data-tone="crit">
        {rc.drill ? 'Drill. ' : ''}Roll call for {rc.blocks.join(', ')} since {hhmm(rc.startedAt)}. Guards direct and report; never go into
        an unsafe area.
      </div>
      {help.length > 0 && (
        <div className="notice" data-tone="warn" data-rollcall-help>
          May need help: {help.map((u) => `${u.unitLabel}${u.floor ? ` (floor ${u.floor})` : ''}`).join(', ')}. Tell Bomba when they arrive.
        </div>
      )}
      <span className="muted small">
        {rc.units.filter((u) => u.answer === 'safe').length} safe · {rc.units.filter((u) => u.answer === 'no_answer').length} no answer in
        the app
      </span>
      <UnitField units={units} value={unit} set={setUnit} id="ph-rollcall-units" />
      <label className="field">
        <span className="label">People from the unit at the assembly point</span>
        <input
          className="input"
          inputMode="numeric"
          value={people}
          onChange={(e) => setPeople(e.target.value.replace(/\D/g, '').slice(0, 2))}
        />
      </label>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {(['safe', 'need_help', 'no_answer'] as const).map((a) => (
          <button
            key={a}
            className={a === 'need_help' ? 'btn btn-danger' : 'btn'}
            disabled={busy || !pinOk || !units.includes(unit)}
            data-estate-act="rollcall_mark"
            data-rollcall-answer={a}
            onClick={async () => {
              if (
                await go(
                  'rollcall_mark',
                  { rollCallId: rc.rollCallId, unitLabel: unit, answer: a, peopleCount: people ? Number(people) : null },
                  `${unit}: ${ANSWER_LABEL[a]}`,
                )
              ) {
                setUnit('');
                setPeople('');
              }
            }}
          >
            {ANSWER_LABEL[a]}
          </button>
        ))}
      </div>
      {marked.size > 0 && (
        <span className="muted small">Marked here: {[...marked].map(([u, a]) => `${u} ${ANSWER_LABEL[a]}`).join(', ')}</span>
      )}
    </>
  );
}

function Parking({ pinOk, busy, go, site, onDone }: Shared) {
  const [plate, setPlate] = useState('');
  const [place, setPlace] = useState('');
  const [photo, setPhoto] = useState<PhotoInput | null>(null);
  return (
    <>
      <div className="notice">Record and photograph only. Clamping or towing is the estate office's, under the by-laws.</div>
      <label className="field">
        <span className="label">Plate</span>
        <input className="input mono" value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} data-estate-plate />
      </label>
      <label className="field">
        <span className="label">Where</span>
        <input
          className="input"
          value={place}
          maxLength={120}
          onChange={(e) => setPlace(e.target.value)}
          placeholder="Fire lane, bay V12"
          data-estate-place
        />
      </label>
      <PhotoStep site={site} refText={`${site.code} parked ${plate}`} photo={photo} setPhoto={setPhoto} label="Photo of the car" />
      <button
        className="btn btn-primary"
        disabled={busy || !pinOk || plate.length < 2 || place.trim().length < 2 || !photo}
        data-estate-act="parking_offence"
        onClick={async () => {
          if (await go('parking_offence', { plate, place, photo }, 'Sent to Prima Home: the household is told')) onDone();
        }}
      >
        Record the car
      </button>
    </>
  );
}

function Lost({ estate, pinOk, busy, go, site, onDone }: Shared) {
  const [step, setStep] = useState<'posted' | 'received' | 'returned'>('posted');
  const [title, setTitle] = useState('');
  const [place, setPlace] = useState('');
  const [itemId, setItemId] = useState('');
  const [signedName, setSignedName] = useState('');
  const [photo, setPhoto] = useState<PhotoInput | null>(null);
  return (
    <>
      <div className="seg">
        {(['posted', 'received', 'returned'] as const).map((s) => (
          <button key={s} aria-pressed={step === s} onClick={() => setStep(s)} data-lost-step={s}>
            {{ posted: 'Found an item', received: 'Item handed in', returned: 'Handed back' }[s]}
          </button>
        ))}
      </div>
      {step === 'posted' ? (
        <>
          <label className="field">
            <span className="label">What</span>
            <input className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} data-lost-title />
          </label>
          <label className="field">
            <span className="label">Where found</span>
            <input className="input" value={place} maxLength={120} onChange={(e) => setPlace(e.target.value)} data-lost-place />
          </label>
          <PhotoStep site={site} refText={`${site.code} found item`} photo={photo} setPhoto={setPhoto} label="Photo of the item" />
        </>
      ) : (
        <>
          <label className="field">
            <span className="label">Item</span>
            <select className="input" value={itemId} onChange={(e) => setItemId(e.target.value)} data-lost-item>
              <option value="">Choose</option>
              {estate.lost.map((l) => (
                <option key={l.itemId} value={l.itemId}>
                  {l.title}
                  {l.place ? ` (${l.place})` : ''}
                  {l.claimantUnit ? ` · claimed by ${l.claimantUnit}` : ''}
                </option>
              ))}
            </select>
          </label>
          {step === 'returned' && (
            <label className="field">
              <span className="label">Name of the person who took it, as signed</span>
              <input
                className="input"
                value={signedName}
                maxLength={120}
                onChange={(e) => setSignedName(e.target.value)}
                data-lost-signed
              />
            </label>
          )}
        </>
      )}
      <button
        className="btn btn-primary"
        disabled={
          busy ||
          !pinOk ||
          (step === 'posted'
            ? title.trim().length < 2 || place.trim().length < 2 || !photo
            : !itemId || (step === 'returned' && signedName.trim().length < 2))
        }
        data-estate-act="lost_item"
        onClick={async () => {
          if (
            await go(
              'lost_item',
              step === 'posted'
                ? { step, title, place, photo }
                : { step, itemId, signedName: step === 'returned' ? signedName : undefined },
              'Saved and sent to Prima Home',
            )
          )
            onDone();
        }}
      >
        Save
      </button>
    </>
  );
}

/** Addition 25: holiday watch passes, elderly check-ins and knocks, walk me home. Roles only go back to Prima Home. */
function Tasks({ estate, pinOk, busy, go, site, onDone }: Shared) {
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<PhotoInput | null>(null);
  const list = estate.tasks;
  return (
    <div className="list">
      {list.length === 0 && <div className="empty">No tasks from residents.</div>}
      {list.map((t) => {
        const sentSteps = new Set(t.steps.map((x) => x.step));
        const left = STEPS_OF_WHAT[t.what].filter((st) => !sentSteps.has(st));
        const isOpen = open === t.taskId;
        return (
          <div key={t.taskId} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch' }} data-task={t.taskId}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontWeight: 600 }}>
                  {TASK_WHAT_LABEL[t.what]} · {t.unitLabel}
                  {t.where && t.where !== t.unitLabel ? ` · ${t.where}` : ''}
                </div>
                <div className="muted small">
                  {t.by ? `by ${hhmm(t.by)}` : t.dailyBy ? `daily by ${t.dailyBy}` : ''}
                  {t.from ? ` · ${t.from}${t.to && t.to !== t.from ? ` to ${t.to}` : ''}` : ''}
                  {t.how ? ` · ${t.how === 'cctv' ? 'watch on CCTV' : 'walk with them'}` : ''}
                </div>
                {t.text && <div className="small">{t.text}</div>}
                {t.steps.length > 0 && (
                  <div className="muted small" data-task-sent={t.steps.map((x) => x.step).join(' ')}>
                    Sent: {t.steps.map((x) => `${TASK_STEP_LABEL[x.step]} ${hhmm(x.at)}`).join(', ')}
                  </div>
                )}
              </div>
              {t.closed ? (
                <Chip tone="ok">Finished</Chip>
              ) : (
                <button
                  className="btn btn-sm"
                  data-task-open={t.taskId}
                  onClick={() => (setOpen(isOpen ? null : t.taskId), setText(''), setPhoto(null))}
                >
                  {isOpen ? 'Close' : 'Act'}
                </button>
              )}
            </div>
            {isOpen && !t.closed && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                <label className="field">
                  <span className="label">Note (what you saw; needed for something found or no answer)</span>
                  <input className="input" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} data-task-text />
                </label>
                {t.what === 'holiday_watch' && (
                  <PhotoStep
                    site={site}
                    refText={`${site.code} watch ${t.unitLabel}`}
                    photo={photo}
                    setPhoto={setPhoto}
                    label="Photo of the door"
                  />
                )}
                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {left.map((st: TaskStep) => {
                    const needText = st === 'finding' || st === 'no_answer';
                    const needPhoto = t.what === 'holiday_watch' && (st === 'done' || st === 'finding');
                    return (
                      <button
                        key={st}
                        className={`btn btn-sm ${st === 'finding' || st === 'no_answer' ? 'btn-danger' : st === 'seen' || st === 'met' ? '' : 'btn-primary'}`}
                        disabled={busy || !pinOk || (needText && text.trim().length < 3) || (needPhoto && !photo)}
                        data-task-step={st}
                        onClick={async () => {
                          if (
                            await go(
                              'task_step',
                              { taskId: t.taskId, step: st, text: text.trim() || undefined, photo: needPhoto ? photo : null },
                              'Sent to Prima Home',
                            )
                          ) {
                            setOpen(null);
                            onDone();
                          }
                        }}
                      >
                        {TASK_STEP_LABEL[st]}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Addition 26: a child on the list at the gate alone is kept at the guardhouse; the household is told at once. */
function Children({ estate, pinOk, busy, go, onDone }: Shared) {
  const [find, setFind] = useState('');
  const [childId, setChildId] = useState<string | null>(null);
  const [gate, setGate] = useState(estate.gates[0]?.name ?? '');
  const q = find.trim().toUpperCase();
  const list = estate.children.filter((c) => !q || c.unitLabel.toUpperCase().includes(q) || c.firstName.toUpperCase().includes(q));
  const stopsToday = estate.childStops;
  return (
    <>
      <div className="notice">
        Keep the child at the guardhouse, kindly, and press what happened. Never hold a child by force; if they go, press Left at once.
      </div>
      <label className="field">
        <span className="label">Find by unit or first name</span>
        <input className="input" value={find} onChange={(e) => setFind(e.target.value)} data-child-find />
      </label>
      {estate.gates.length > 1 && (
        <label className="field">
          <span className="label">Gate</span>
          <select className="select" value={gate} onChange={(e) => setGate(e.target.value)}>
            {estate.gates.map((g) => (
              <option key={g.name} value={g.name}>
                {g.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="list">
        {list.length === 0 && <div className="empty">No child on the list{q ? ' for that search' : ''}.</div>}
        {list.slice(0, 50).map((c) => (
          <div key={c.childId} className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch' }} data-child={c.childId}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontWeight: 600 }}>
                  {c.firstName} · {c.unitLabel}
                </div>
                <div className="muted small">
                  On the list until {c.until}
                  {stopsToday
                    .filter((x) => x.childId === c.childId)
                    .map((x) => (
                      <span key={x.at} data-child-stopped={x.outcome}>
                        {' '}
                        · {CHILD_OUTCOME_LABEL[x.outcome]} {hhmm(x.at)}
                      </span>
                    ))}
                </div>
              </div>
              <button
                className="btn btn-sm"
                data-child-open={c.childId}
                onClick={() => setChildId(childId === c.childId ? null : c.childId)}
              >
                At the gate
              </button>
            </div>
            {childId === c.childId && (
              <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                {CHILD_OUTCOMES.map((o: ChildOutcome) => (
                  <button
                    key={o}
                    className={`btn btn-sm ${o === 'left' ? 'btn-danger' : o === 'held_at_gate' ? 'btn-primary' : ''}`}
                    disabled={busy || !pinOk}
                    data-child-outcome={o}
                    onClick={async () => {
                      if (
                        await go(
                          'child_stop',
                          { childId: c.childId, outcome: o, gate: gate || null },
                          'Sent to Prima Home: the household is told',
                        )
                      ) {
                        setChildId(null);
                        onDone();
                      }
                    }}
                  >
                    {CHILD_OUTCOME_LABEL[o]}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

/** Addition 29: the guard compares the visitor's face with the ID photo. Only the result goes to Prima Home. */
function FaceCheck({ estate, held, pinOk, busy, go }: Shared) {
  const nowMs = Date.now();
  const list = held.stillInside.filter((g) => nowMs - Date.parse(g.inAt) <= 60 * 60_000);
  return (
    <>
      <div className="notice">
        Look at the visitor's face and the photo on their ID. You decide at the gate; this only tells the office and the household.
      </div>
      <div className="list">
        {list.length === 0 && <div className="empty">No visitor came in during the last hour.</div>}
        {list.map((g) => (
          <div key={g.id} className="list-item" data-face={g.ref}>
            <div>
              <div style={{ fontWeight: 600 }}>
                {g.visitorName ?? g.plate ?? g.ref} · {g.unitLabel}
              </div>
              <div className="muted small">
                {g.ref} · in {hhmm(g.inAt)}
              </div>
            </div>
            {estate.faceChecked.includes(g.ref) ? (
              <Chip tone="ok">Checked</Chip>
            ) : (
              <div className="row" style={{ gap: 4 }}>
                {(['match', 'no_match', 'unsure'] as const).map((r) => (
                  <button
                    key={r}
                    className={`btn btn-sm ${r === 'no_match' ? 'btn-danger' : ''}`}
                    disabled={busy || !pinOk}
                    data-face-result={r}
                    onClick={() => void go('face_check', { gateRef: g.ref, result: r }, 'Sent to Prima Home')}
                  >
                    {{ match: 'Same person', no_match: 'Not the same', unsure: 'Not sure' }[r]}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
