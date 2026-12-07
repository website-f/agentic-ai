import { useEffect, useRef, useState } from 'react';
import { gateKit, PARCEL_COLLECTOR_ROLES, PARCEL_UNIT_NOT_KNOWN, type ParcelCollectorRole } from '@prima/core';
import type { HomeParcelInput, HomeParcelOp, PhotoInput } from '../api';
import { Chip, ErrorNotice, hhmm, useAction } from '../ui';
import { deviceNow, newClientRef, submit, type HomeGateHeld } from '../duty/offline';
import { PinPad } from './DutyDevice';
import { gps, type Fix } from './Camera';

/**
 * The parcel desk on the site device (docs/prima-home/05; W3.1 to W3.5). Prima Home is master for parcel custody: the
 * device records what the guard did and holds only the salt and hash of each collection code, so a hand-over works with
 * no internet. Every step goes through the encrypted outbox like the rest of the duty screen.
 *
 * The label photo is masked here before it is kept: the whole picture is blurred except one box the guard drags over
 * the unit and the name. The unmasked picture is never kept in the page state or sent.
 */

export type Parcel = HomeGateHeld['parcels'][number];
export type ParcelMode = 'in' | 'collect' | 'count' | 'return' | { fix: 'correct' | 'exception'; parcel: Parcel };

const ROLE_LABEL: Record<ParcelCollectorRole, string> = { resident: 'Resident', family: 'Family', helper: 'Helper', other: 'Other' };
const NOT_KNOWN_LABEL = 'Unit not known';
const unitText = (u: string) => (u === PARCEL_UNIT_NOT_KNOWN ? NOT_KNOWN_LABEL : u);

/** Wrong codes per unit on this device, and parcels this device handed over (so a second hand-over is refused offline). */
const OUT_KEY = 'prima-parcels-out';
const wrong = new Map<string, number>();
function readOut(): [string, number][] {
  try {
    const day = Date.now() - 86_400_000;
    return (JSON.parse(localStorage.getItem(OUT_KEY) ?? '[]') as [string, number][]).filter(([, at]) => at > day);
  } catch {
    return [];
  }
}
/** Marks newer than the last sync (plus a minute for the outbox to send): after that the server's list counts. */
function handedOut(syncedAt: number): Set<string> {
  return new Set(
    readOut()
      .filter(([, at]) => at + 60_000 > syncedAt)
      .map(([id]) => id),
  );
}
function unmark(ids: string[]) {
  try {
    localStorage.setItem(OUT_KEY, JSON.stringify(readOut().filter(([id]) => !ids.includes(id))));
  } catch {
    /* nothing to undo */
  }
}
function markHandedOut(ids: string[]) {
  try {
    localStorage.setItem(OUT_KEY, JSON.stringify([...readOut(), ...ids.map((id) => [id, Date.now()])]));
  } catch {
    /* storage full or blocked: the server still refuses a second hand-over */
  }
}
/** Parcels still on the shelf as this device knows it: the last sync less what it handed over since. */
export function onShelf(held: HomeGateHeld): Parcel[] {
  const out = handedOut(held.syncedAt);
  return held.parcels.filter((p) => p.status === 'on_shelf' && !out.has(p.id) && !out.has(p.intakeId));
}

/** The parcel part of the Gate (Prima Home) section. */
export function HomeParcelPanel({ held, onParcel }: { held: HomeGateHeld; onParcel: (mode: ParcelMode) => void }) {
  const shelf = onShelf(held);
  const locked = held.parcels.filter((p) => p.status === 'locked');
  const reopen = held.parcels.filter((p) => p.status === 'collected');
  const missing = shelf.filter((p) => p.missing).length;
  return (
    <div data-anchor="primahome-parcels" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="panel-head" style={{ padding: 0 }}>
        <h4 style={{ margin: 0 }}>Parcels</h4>
        <span className="muted small">
          {shelf.length} on the shelf{locked.length ? ` · ${locked.length} locked` : ''}
        </span>
      </div>
      {missing > 0 && (
        <div className="notice" data-tone="warn">
          {missing} parcel(s) marked missing at the last shift count. The OM has been told.
        </div>
      )}
      {held.primary && (
        <div className="big-actions">
          <button className="btn btn-primary" data-parcel-open="in" onClick={() => onParcel('in')}>
            Parcel in
          </button>
          <button className="btn" disabled={!shelf.length} data-parcel-open="collect" onClick={() => onParcel('collect')}>
            Hand over by code
          </button>
          <button className="btn" data-parcel-open="count" onClick={() => onParcel('count')}>
            Shift count
          </button>
          <button className="btn" disabled={!shelf.length && !locked.length} data-parcel-open="return" onClick={() => onParcel('return')}>
            Back to courier
          </button>
        </div>
      )}
      <div className="list">
        {shelf.length === 0 && locked.length === 0 && <div className="empty">No parcels on the shelf.</div>}
        {[...shelf, ...locked].map((p) => (
          <div key={p.id} className="list-item" data-parcel={p.status}>
            <div>
              <div style={{ fontWeight: 600 }}>
                Unit {unitText(p.unitLabel)}
                {p.large ? ' · large' : ''}
                {p.cold ? ' · cold' : ''}
              </div>
              <div className="muted small">
                In {hhmm(p.receivedAt)}
                {p.code ? '' : ' · no code from Prima Home yet'}
              </div>
              {p.status === 'locked' && <Chip tone="crit">Locked for the office</Chip>}
              {p.missing && <Chip tone="warn">Missing at shift count</Chip>}
            </div>
            {held.primary && p.status === 'on_shelf' && (
              <button className="btn btn-sm" onClick={() => onParcel({ fix: 'exception', parcel: p })}>
                Problem
              </button>
            )}
          </div>
        ))}
        {held.primary &&
          reopen.map((p) => (
            <div key={p.id} className="list-item" data-parcel="collected">
              <div>
                <div style={{ fontWeight: 600 }}>Unit {unitText(p.unitLabel)} · handed over</div>
                <div className="muted small">Wrong hand-over? Reopen it this shift.</div>
              </div>
              <button className="btn btn-sm" data-parcel-open="correct" onClick={() => onParcel({ fix: 'correct', parcel: p })}>
                Reopen
              </button>
            </div>
          ))}
      </div>
    </div>
  );
}

/** Reads a camera picture into a canvas no larger than `max` pixels on its long side. */
async function toCanvas(file: File, max: number): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

type Box = { x: number; y: number; w: number; h: number };

/** Draws the masked picture: every pixel blurred (coarse blocks, then smoothed) except the box. */
export function maskInto(out: HTMLCanvasElement, src: HTMLCanvasElement, box: Box | null) {
  out.width = src.width;
  out.height = src.height;
  const ctx = out.getContext('2d')!;
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(src.width / 28));
  small.height = Math.max(1, Math.round(src.height / 28));
  small.getContext('2d')!.drawImage(src, 0, 0, small.width, small.height);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(small, 0, 0, out.width, out.height);
  if (box && box.w > 4 && box.h > 4) ctx.drawImage(src, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
}

/** Label photo, masked on the device. The guard drags one box over the unit and the name; the rest is blurred. */
function LabelPhoto({ onDone, caption }: { onDone: (p: PhotoInput | null) => void; caption: string }) {
  const src = useRef<HTMLCanvasElement | null>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const start = useRef<[number, number] | null>(null);
  const fix = useRef<Fix>({ lat: null, lng: null, accuracyM: null });
  const [box, setBox] = useState<Box | null>(null);
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (src.current && view.current) maskInto(view.current, src.current, box);
    onDone(
      src.current && box && box.w > 4 && box.h > 4 && view.current
        ? { image: view.current.toDataURL('image/jpeg', 0.75), ...fix.current, capturedAt: deviceNow(), caption, source: 'in_app_camera' }
        : null,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box, has]);
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) * e.currentTarget.width) / r.width, ((e.clientY - r.top) * e.currentTarget.height) / r.height] as [
      number,
      number,
    ];
  };
  return (
    <div className="field">
      <span className="label">Photo of the label</span>
      <label className="btn" style={{ alignSelf: 'flex-start' }}>
        {has ? 'Take again' : 'Take photo'}
        <input
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          data-label-photo
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            [src.current, fix.current] = await Promise.all([toCanvas(f, 1000), gps()]);
            setBox(null);
            setHas(true);
            if (view.current) maskInto(view.current, src.current, null);
          }}
        />
      </label>
      {has && (
        <span className="muted small">
          Drag a box over the unit number and the name. Everything else stays blurred and only this blurred picture is kept.
        </span>
      )}
      <canvas
        ref={view}
        data-label-mask
        width={10}
        height={10}
        style={{
          display: has ? 'block' : 'none',
          width: '100%',
          maxWidth: 420,
          touchAction: 'none',
          border: '1px solid var(--line, #ccc)',
          borderRadius: 6,
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = pos(e);
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          const [x0, y0] = start.current;
          const [x1, y1] = pos(e);
          setBox({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });
        }}
        onPointerUp={() => (start.current = null)}
      />
    </div>
  );
}

/** A slip photo (return to courier): kept as taken, shrunk. */
function SlipPhoto({ onDone }: { onDone: (p: PhotoInput | null) => void }) {
  const [has, setHas] = useState(false);
  return (
    <label className="btn" style={{ alignSelf: 'flex-start' }}>
      {has ? 'Slip photo taken · take again' : 'Photo of the hand-over slip'}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-slip-photo
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return onDone(null);
          const [c, at] = await Promise.all([toCanvas(f, 1200), gps()]);
          setHas(true);
          onDone({
            image: c.toDataURL('image/jpeg', 0.7),
            ...at,
            capturedAt: deviceNow(),
            caption: 'Courier return slip',
            source: 'in_app_camera',
          });
        }}
      />
    </label>
  );
}

const sent = (x: { sent: boolean }) => (x.sent ? 'Saved' : 'No internet: saved on this device and sent later');

/** One parcel step, with the guard's PIN. */
export function HomeParcelDesk({ mode, held, onDone }: { mode: ParcelMode; held: HomeGateHeld; onDone: () => void }) {
  const [staffNo, setStaffNo] = useState('');
  const [pin, setPin] = useState('');
  const act = useAction();
  const pinOk = !!staffNo && pin.length === 4;
  const title =
    typeof mode === 'string'
      ? { in: 'Parcel in', collect: 'Hand over by code', count: 'Shift count', return: 'Back to courier' }[mode]
      : mode.fix === 'correct'
        ? 'Reopen a hand-over'
        : 'Problem with a parcel';
  const go: Go = (op, body, done = sent) =>
    act.run(
      () =>
        submit({
          kind: 'parcel',
          op,
          body: { staffNo, pin, clientRef: newClientRef(), recordedAt: deviceNow(), ...body } as HomeParcelInput,
        }),
      done,
    );
  const shared = { held, pinOk, busy: act.busy, go, onDone };
  return (
    <section className="panel" data-parcel-desk={typeof mode === 'string' ? mode : mode.fix}>
      <div className="panel-head">
        <h2>{title}</h2>
        <button className="btn btn-ghost" onClick={onDone}>
          Back
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <PinPad staffNo={staffNo} setStaffNo={setStaffNo} pin={pin} setPin={setPin} />
        <ErrorNotice error={act.error} />
        {mode === 'in' && <ParcelIn {...shared} />}
        {mode === 'collect' && <ParcelCollect {...shared} />}
        {mode === 'count' && <ParcelCount {...shared} />}
        {mode === 'return' && <ParcelReturn {...shared} />}
        {typeof mode !== 'string' && <ParcelFix {...shared} fix={mode.fix} parcel={mode.parcel} />}
      </div>
    </section>
  );
}

type Go = (op: HomeParcelOp, body: Record<string, unknown>, done?: string | ((x: { sent: boolean }) => string)) => Promise<unknown>;
type Shared = { held: HomeGateHeld; pinOk: boolean; busy: boolean; go: Go; onDone: () => void };

function ParcelIn({ held, pinOk, busy, go, onDone }: Shared) {
  const [unit, setUnit] = useState('');
  const [shelf, setShelf] = useState('');
  const [large, setLarge] = useState(false);
  const [cold, setCold] = useState(false);
  const [photo, setPhoto] = useState<PhotoInput | null>(null);
  const known = unit === PARCEL_UNIT_NOT_KNOWN || held.units.some((u) => u.unitLabel === unit);
  const noParcels = held.rules.some((x) => x.unitLabel === unit && x.rule === 'no_parcels' && x.on);
  const shelves = Array.from({ length: held.parcelRule.value.shelfMax }, (_, i) => `S${i + 1}`);
  return (
    <>
      <label className="field">
        <span className="label">Unit on the label</span>
        <input
          className="input"
          list="ph-parcel-units"
          value={unit === PARCEL_UNIT_NOT_KNOWN ? '' : unit}
          onChange={(e) => setUnit(e.target.value.toUpperCase().trim())}
          data-parcel-unit
        />
        <datalist id="ph-parcel-units">
          {held.units.map((u) => (
            <option key={u.unitLabel} value={u.unitLabel} />
          ))}
        </datalist>
      </label>
      <button
        className="btn btn-sm"
        style={{ alignSelf: 'flex-start' }}
        aria-pressed={unit === PARCEL_UNIT_NOT_KNOWN}
        onClick={() => setUnit(PARCEL_UNIT_NOT_KNOWN)}
      >
        {NOT_KNOWN_LABEL}
      </button>
      {unit && !known && <span className="muted small">Not on the unit list. Check the label, or choose "{NOT_KNOWN_LABEL}".</span>}
      {noParcels ? (
        <>
          <div className="notice" data-tone="warn">
            Unit {unit} does not take parcels at the gate. Turn the courier back and record it.
          </div>
          <button
            className="btn btn-primary"
            disabled={busy || !pinOk}
            data-parcel-act="refuse"
            onClick={async () => {
              if (await go('in', { unitLabel: unit, refusedByRule: true }, 'Courier turned back and recorded')) onDone();
            }}
          >
            Record: courier turned back
          </button>
        </>
      ) : (
        known && (
          <>
            <div className="field">
              <span className="label">Shelf</span>
              <div className="seg" style={{ flexWrap: 'wrap' }}>
                {shelves.map((s) => (
                  <button key={s} aria-pressed={shelf === s} onClick={() => setShelf(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <div className="row" style={{ gap: 12 }}>
              <label className="check">
                <input type="checkbox" checked={large} onChange={(e) => setLarge(e.target.checked)} /> Large
              </label>
              <label className="check">
                <input type="checkbox" checked={cold} onChange={(e) => setCold(e.target.checked)} /> Cold
              </label>
            </div>
            <LabelPhoto caption="Parcel label (masked on the device)" onDone={setPhoto} />
            <button
              className="btn btn-primary"
              disabled={busy || !pinOk || !shelf || !photo}
              data-parcel-act="shelf"
              onClick={async () => {
                if (
                  await go('in', { unitLabel: unit, shelf, large, cold, photo }, (x) =>
                    x.sent
                      ? `On shelf ${shelf}. Prima Home sends the resident a code.`
                      : `On shelf ${shelf}. No internet: saved on this device and sent later.`,
                  )
                )
                  onDone();
              }}
            >
              Put on the shelf
            </button>
            {!photo && <span className="muted small">Take the label photo and drag the box before saving.</span>}
          </>
        )
      )}
    </>
  );
}

/** Hand-over (W3.2): the resident's 6-digit code is checked on the device against each parcel's hash. */
function ParcelCollect({ held, pinOk, busy, go, onDone }: Shared) {
  const [unit, setUnit] = useState('');
  const [code, setCode] = useState('');
  const [found, setFound] = useState<Parcel | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [role, setRole] = useState<ParcelCollectorRole>('resident');
  const [name, setName] = useState('');
  const tries = held.parcelRule.value.wrongTries;
  const shelf = onShelf(held);
  const mine = shelf.filter((p) => p.unitLabel === unit);
  const left = tries - (wrong.get(unit) ?? 0);
  const check = async () => {
    setMsg(null);
    const withCode = mine.filter((p) => p.code);
    if (!withCode.length)
      return setMsg('No code for this unit yet. Ask the resident to wait for the Prima Home message, or call the office.');
    for (const p of withCode) {
      if ((await gateKit.hashPassCode(p.code!.salt, code)) === p.code!.codeHash) {
        wrong.delete(unit);
        setFound(p);
        return;
      }
    }
    const n = (wrong.get(unit) ?? 0) + 1;
    wrong.set(unit, n);
    setCode('');
    if (n < tries) return setMsg(`Wrong code. ${tries - n} tries left.`);
    // Fifth wrong code: every coded parcel of the unit is locked for the office.
    for (const p of withCode) await go('lock', { parcelId: p.id, unitLabel: unit, note: `${tries} wrong codes` }, 'Locked for the office');
    markHandedOut(withCode.map((p) => p.id));
    setMsg(`Wrong code ${tries} times. The parcels for unit ${unit} are locked for the office.`);
  };
  if (found)
    return (
      <>
        <div className="notice" data-tone="ok" data-parcel-shelf={found.shelf ?? ''}>
          Code is right. Take the parcel from shelf <b>{found.shelf}</b> for unit {found.unitLabel}
          {found.large ? ' (large)' : ''}
          {found.cold ? ' (cold)' : ''}.
        </div>
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          {PARCEL_COLLECTOR_ROLES.map((r) => (
            <button key={r} aria-pressed={role === r} onClick={() => setRole(r)}>
              {ROLE_LABEL[r]}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="label">Name they gave</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} data-parcel-collector />
        </label>
        <button
          className="btn btn-primary"
          disabled={busy || !pinOk || name.trim().length < 2}
          data-parcel-act="handover"
          onClick={async () => {
            if (
              await go(
                'collect',
                { parcelId: found.id, unitLabel: found.unitLabel, collectedByRole: role, collectedByName: name.trim() },
                'Handed over',
              )
            ) {
              markHandedOut([found.id, found.intakeId]);
              onDone();
            }
          }}
        >
          Handed over
        </button>
      </>
    );
  return (
    <>
      <label className="field">
        <span className="label">Unit</span>
        <input
          className="input"
          list="ph-parcel-collect"
          value={unit}
          onChange={(e) => (setUnit(e.target.value.toUpperCase().trim()), setMsg(null))}
          data-parcel-unit
        />
        <datalist id="ph-parcel-collect">
          {[...new Set(shelf.map((p) => p.unitLabel))].map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
      </label>
      {unit && (
        <span className="muted small">
          {mine.length ? `${mine.length} parcel(s) for unit ${unit}` : `No parcel on the shelf for unit ${unit}.`}
        </span>
      )}
      {mine.length > 0 && left > 0 && (
        <>
          <label className="field">
            <span className="label">Resident's 6-digit code</span>
            <input
              className="input"
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              data-parcel-code
            />
          </label>
          <button
            className="btn btn-primary"
            data-parcel-act="check"
            disabled={busy || !pinOk || code.length !== 6}
            onClick={() => void check()}
          >
            Check code
          </button>
        </>
      )}
      {msg && (
        <div className="notice" data-tone="warn" data-parcel-msg>
          {msg}
        </div>
      )}
    </>
  );
}

/** Shift count (W3.3): the incoming guard confirms each parcel on the shelf or marks it missing. */
function ParcelCount({ held, pinOk, busy, go, onDone }: Shared) {
  const shelf = onShelf(held);
  const [mark, setMark] = useState<Record<string, 'here' | 'missing'>>({});
  const all = shelf.every((p) => mark[p.id]);
  const missing = shelf.filter((p) => mark[p.id] === 'missing');
  return (
    <>
      <span className="muted small">Check every parcel on the shelf. A missing one goes to the OM at once.</span>
      <div className="list">
        {shelf.length === 0 && <div className="empty">The shelf should be empty.</div>}
        {shelf.map((p) => (
          <div key={p.id} className="list-item" data-count-row={p.id}>
            <div>
              <div style={{ fontWeight: 600 }}>
                {p.shelf} · unit {unitText(p.unitLabel)}
              </div>
              <div className="muted small">
                In {hhmm(p.receivedAt)}
                {p.large ? ' · large' : ''}
                {p.cold ? ' · cold' : ''}
              </div>
            </div>
            <div className="seg">
              <button aria-pressed={mark[p.id] === 'here'} onClick={() => setMark({ ...mark, [p.id]: 'here' })}>
                Here
              </button>
              <button data-mark="missing" aria-pressed={mark[p.id] === 'missing'} onClick={() => setMark({ ...mark, [p.id]: 'missing' })}>
                Missing
              </button>
            </div>
          </div>
        ))}
      </div>
      <button
        className="btn btn-primary"
        disabled={busy || !pinOk || !all}
        data-parcel-act="count"
        onClick={async () => {
          const r = await go(
            'count',
            { confirmed: shelf.filter((p) => mark[p.id] === 'here').map((p) => p.id), missing: missing.map((p) => p.id) },
            missing.length ? `Count saved: ${missing.length} missing, the OM is told` : 'Count saved: all here',
          );
          if (r) onDone();
        }}
      >
        Save the count{missing.length ? ` (${missing.length} missing)` : ''}
      </button>
    </>
  );
}

/** Back to courier (W3.5): pick parcels, the courier's name and a photo of the hand-over slip. */
function ParcelReturn({ held, pinOk, busy, go, onDone }: Shared) {
  const list = [...onShelf(held), ...held.parcels.filter((p) => p.status === 'locked')];
  const [pick, setPick] = useState<string[]>([]);
  const [courier, setCourier] = useState('');
  const [photo, setPhoto] = useState<PhotoInput | null>(null);
  return (
    <>
      <div className="list">
        {list.map((p) => (
          <label key={p.id} className="list-item check">
            <input
              type="checkbox"
              checked={pick.includes(p.id)}
              onChange={(e) => setPick(e.target.checked ? [...pick, p.id] : pick.filter((x) => x !== p.id))}
            />
            <span>
              {p.shelf} · unit {unitText(p.unitLabel)} · in {hhmm(p.receivedAt)}
              {p.status === 'locked' ? ' · locked' : ''}
            </span>
          </label>
        ))}
      </div>
      <label className="field">
        <span className="label">Courier's name</span>
        <input className="input" value={courier} onChange={(e) => setCourier(e.target.value)} data-parcel-courier />
      </label>
      <SlipPhoto onDone={setPhoto} />
      <button
        className="btn btn-primary"
        disabled={busy || !pinOk || !pick.length || courier.trim().length < 2 || !photo}
        data-parcel-act="return"
        onClick={async () => {
          if (await go('return', { parcelIds: pick, courierName: courier.trim(), photo }, `${pick.length} parcel(s) back to the courier`)) {
            markHandedOut(pick);
            onDone();
          }
        }}
      >
        Give back {pick.length || ''}
      </button>
    </>
  );
}

/** Reopen a wrong hand-over this shift (a new event; history is kept), or report a problem with a parcel (W3.4). */
function ParcelFix({ pinOk, busy, go, onDone, fix, parcel }: Shared & { fix: 'correct' | 'exception'; parcel: Parcel }) {
  const [note, setNote] = useState('');
  return (
    <>
      <span className="muted small">
        Unit {unitText(parcel.unitLabel)} · shelf {parcel.shelf} · in {hhmm(parcel.receivedAt)}
      </span>
      <label className="field">
        <span className="label">
          {fix === 'correct' ? 'What went wrong with the hand-over' : 'What is wrong (damaged, wrong unit, opened...)'}
        </span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} data-parcel-note />
      </label>
      <button
        className="btn btn-primary"
        disabled={busy || !pinOk || note.trim().length < 5}
        data-parcel-act="fix"
        onClick={async () => {
          if (
            await go(
              fix,
              { parcelId: parcel.id, unitLabel: parcel.unitLabel, note: note.trim() },
              fix === 'correct' ? 'Hand-over reopened: the parcel is back on the shelf' : 'Problem recorded for the OM',
            )
          ) {
            if (fix === 'correct') unmark([parcel.id, parcel.intakeId]);
            onDone();
          }
        }}
      >
        {fix === 'correct' ? 'Reopen' : 'Record the problem'}
      </button>
    </>
  );
}
