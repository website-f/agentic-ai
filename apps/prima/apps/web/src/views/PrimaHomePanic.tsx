import { useEffect, useState } from 'react';
import { PANIC_STEP_LABEL, gateKit, watchPlate, type VisitorIdKind } from '@prima/core';
import { api, type PhotoInput } from '../api';
import { Chip, ErrorNotice, hhmm, useAction } from '../ui';
import { deviceNow, submit, type HomeGateHeld } from '../duty/offline';
import { PinPad } from './DutyDevice';
import { EvidenceCamera } from './Camera';

/**
 * Resident panic on the site device (docs/prima-home/06, W4.2). The panic itself rings the device as an urgent CMS-style
 * message (Take stops the ring); this panel then carries the guard's steps: on the way, arrived, help given, resolved
 * with real or false, a note and a photo. Steps go through the encrypted outbox, with the guard's own time, so they still
 * count when the signal drops. The duress PIN form (B40) is here too: only its hash is kept on the server.
 */

export type HomePanicLine = HomeGateHeld['panics'][number];
type Site = { id: string; code: string; lat: number; lng: number };

const PLACE_KIND: Record<string, string> = { unit: 'At the unit', common_area: 'Common area', gps: 'Phone location' };

/** The open panics, above everything else in the Gate section. */
export function HomePanicPanel({ panics, onOpen }: { panics: HomePanicLine[]; onOpen: (p: HomePanicLine) => void }) {
  if (panics.length === 0) return null;
  return (
    <div className="notice" data-tone="crit" data-anchor="primahome-panics">
      <strong>Panic from a resident</strong>
      <div className="list" style={{ marginTop: 6 }}>
        {panics.map((p) => (
          <div key={p.id} className="list-item" data-panic={p.id}>
            <div>
              <div style={{ fontWeight: 600 }}>
                Unit {p.unitLabel}
                {p.test ? ' · TEST press' : ''}
                {p.silent ? ' · SILENT: do not call the phone' : ''}
              </div>
              <div className="small">
                {PLACE_KIND[p.place.kind] ?? p.place.kind}: {p.place.label}
                {p.place.lat != null && p.place.lng != null ? ` (${p.place.lat.toFixed(5)}, ${p.place.lng.toFixed(5)})` : ''} · received{' '}
                {hhmm(p.receivedAt)}
              </div>
              {p.medicalNote && <div className="small">Medical: {p.medicalNote}</div>}
              {p.steps.filter((s) => s !== 'received').length > 0 && (
                <div className="small muted">
                  Done:{' '}
                  {p.steps
                    .filter((s) => s !== 'received')
                    .map((s) => PANIC_STEP_LABEL[s as keyof typeof PANIC_STEP_LABEL] ?? s)
                    .join(', ')}
                </div>
              )}
            </div>
            <div className="row" style={{ gap: 4 }}>
              <Chip tone={p.status === 'ringing' ? 'crit' : 'warn'}>{p.status === 'ringing' ? 'Not taken' : 'Taken'}</Chip>
              <button className="btn btn-sm btn-danger" data-panic-open={p.id} onClick={() => onOpen(p)}>
                Steps
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The guard's steps on one panic. Each step needs the guard's own PIN (no shared sign-in on the site device). */
export function HomePanicSteps({ panic, site, onDone }: { panic: HomePanicLine; site: Site; onDone: () => void }) {
  const [staffNo, setStaffNo] = useState('');
  const [pin, setPin] = useState('');
  const [outcome, setOutcome] = useState<'real' | 'false' | null>(null);
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<PhotoInput | null>(null);
  const [camera, setCamera] = useState(false);
  const [done, setDone] = useState<string[]>(panic.steps);
  const act = useAction();
  const pinOk = !!staffNo && pin.length === 4;
  const step = async (s: 'on_the_way' | 'arrived' | 'help_given' | 'resolved') => {
    const body = {
      staffNo,
      pin,
      recordedAt: deviceNow(),
      ...(s === 'resolved' ? { outcome: panic.test ? undefined : (outcome ?? undefined), note, photo } : {}),
    };
    const r = await act.run(
      () => submit({ kind: 'panic', id: panic.id, step: s, unitLabel: panic.unitLabel, body }),
      (x) => (x.sent ? `${PANIC_STEP_LABEL[s]}: sent to the resident and the office` : 'No internet: saved on this device and sent later'),
    );
    if (r) {
      setDone((d) => [...d, s]);
      if (s === 'resolved') onDone();
    }
  };
  return (
    <section className="panel" data-panic-steps={panic.id}>
      <div className="panel-head">
        <h2>Panic · unit {panic.unitLabel}</h2>
        <button className="btn btn-ghost" onClick={onDone}>
          Back
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {panic.silent && (
          <div className="notice" data-tone="crit">
            Silent panic: do not call or ring the resident. Go quietly.
          </div>
        )}
        {panic.test && (
          <div className="notice" data-tone="warn">
            This is a test press. Go through the steps as for a real one; it is recorded as a test.
          </div>
        )}
        <div className="small">
          {PLACE_KIND[panic.place.kind] ?? panic.place.kind}: <strong>{panic.place.label}</strong>
          {panic.residentName ? ` · ${panic.residentName}` : ''}
          {panic.phoneMasked ? ` · phone ${panic.phoneMasked}` : ''}
        </div>
        {panic.medicalNote && <div className="small">Medical note from the household: {panic.medicalNote}</div>}
        {panic.safeContact && <div className="small">Safe contact: {panic.safeContact}</div>}
        <PinPad staffNo={staffNo} setStaffNo={setStaffNo} pin={pin} setPin={setPin} />
        <div className="big-actions">
          {(['on_the_way', 'arrived', 'help_given'] as const).map((s) => (
            <button key={s} className="btn" data-panic-step={s} disabled={act.busy || !pinOk || done.includes(s)} onClick={() => step(s)}>
              {done.includes(s) ? `✓ ${PANIC_STEP_LABEL[s]}` : PANIC_STEP_LABEL[s]}
            </button>
          ))}
        </div>
        <h4 style={{ margin: 0 }}>Resolve</h4>
        {!panic.test && (
          <div className="seg" style={{ alignSelf: 'flex-start' }}>
            <button aria-pressed={outcome === 'real'} data-panic-outcome="real" onClick={() => setOutcome('real')}>
              Real
            </button>
            <button aria-pressed={outcome === 'false'} data-panic-outcome="false" onClick={() => setOutcome('false')}>
              False alarm
            </button>
          </div>
        )}
        <label className="field">
          <span className="label">What you found (needed)</span>
          <input className="input" data-panic-note value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {photo ? (
          <div className="row">
            <Chip tone="ok">Photo ready</Chip>
            <button className="btn btn-sm btn-ghost" onClick={() => setPhoto(null)}>
              Retake
            </button>
          </div>
        ) : camera ? (
          <EvidenceCamera
            site={site}
            refText={`${site.code} panic ${panic.unitLabel}`}
            collect
            onSend={async (p) => setPhoto(p)}
            onDone={() => setCamera(false)}
          />
        ) : (
          <button className="btn" data-panic-photo onClick={() => setCamera(true)}>
            Take a photo of what you found
          </button>
        )}
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-danger"
          data-panic-step="resolved"
          disabled={act.busy || !pinOk || (!panic.test && !outcome) || note.trim().length < 5 || !photo}
          onClick={() => step('resolved')}
        >
          Resolve panic
        </button>
      </div>
    </section>
  );
}

/** B40: a guard sets their own duress PIN. Typing it instead of the PIN at any step looks normal but alerts the OM (and CMS where on). */
export function DuressPinForm({ onDone }: { onDone: () => void }) {
  const [staffNo, setStaffNo] = useState('');
  const [pin, setPin] = useState('');
  const [duress, setDuress] = useState('');
  const [again, setAgain] = useState('');
  const act = useAction();
  const ok = /^\d{4}$/.test(duress) && duress === again && duress !== pin;
  return (
    <section className="panel" data-duress-form>
      <div className="panel-head">
        <h2>My duress PIN</h2>
        <button className="btn btn-ghost" onClick={onDone}>
          Back
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <span className="muted small">
          If someone forces you to let them in, type this PIN instead of your own. The screen carries on as normal, and the OM is alerted at
          once. Pick 4 digits that are not your PIN. Only you know it; Prima keeps a hash only.
        </span>
        <PinPad staffNo={staffNo} setStaffNo={setStaffNo} pin={pin} setPin={setPin} />
        <label className="field">
          <span className="label">Duress PIN (4 digits)</span>
          <input
            className="input mono"
            inputMode="numeric"
            type="password"
            maxLength={4}
            data-duress-pin
            value={duress}
            onChange={(e) => setDuress(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        <label className="field">
          <span className="label">Duress PIN again</span>
          <input
            className="input mono"
            inputMode="numeric"
            type="password"
            maxLength={4}
            data-duress-again
            value={again}
            onChange={(e) => setAgain(e.target.value.replace(/\D/g, ''))}
          />
        </label>
        {duress.length === 4 && duress === pin && (
          <div className="notice" data-tone="warn">
            The duress PIN must differ from your own PIN.
          </div>
        )}
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-primary"
          data-duress-save
          disabled={act.busy || !staffNo || pin.length !== 4 || !ok}
          onClick={async () => {
            const r = await act.run(
              () => api.setDuressPin({ staffNo, pin, duressPin: duress }),
              () => 'Duress PIN saved',
            );
            if (r) onDone();
          }}
        >
          Save my duress PIN
        </button>
      </div>
    </section>
  );
}

type WatchLine = HomeGateHeld['watch'][number];
const KIT_ID: Record<VisitorIdKind, gateKit.IdKind> = {
  mykad: 'mykad',
  mykas: 'other',
  driving_licence: 'licence',
  passport: 'passport',
  other: 'other',
};
const nameKey = (v: string) => v.toUpperCase().replace(/[^A-Z]/g, '');

/**
 * The estate's watch list (06, W2.12) checked on the device as the guard types, with no internet: the ID by its salted
 * hash (the full number never leaves the device for this), the plate, and the name (a name alone only warns).
 */
export function useHomeWatch(held: HomeGateHeld | undefined, idKind: VisitorIdKind, idNumber: string, plate: string, name: string) {
  const [idHit, setIdHit] = useState<WatchLine | null>(null);
  const list = held?.watch ?? [];
  useEffect(() => {
    let live = true;
    const n = idNumber.replace(/[^0-9A-Za-z]/g, '');
    if (n.length < 5 || list.length === 0) {
      setIdHit(null);
      return;
    }
    void (async () => {
      for (const w of list) {
        if (!w.idSalt || !w.idHash) continue;
        if (w.idKind && w.idKind !== KIT_ID[idKind]) continue;
        if ((await gateKit.watchIdHash(w.idSalt, KIT_ID[idKind], n)) === w.idHash) {
          if (live) setIdHit(w);
          return;
        }
      }
      if (live) setIdHit(null);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idKind, idNumber, list.length]);
  const p = watchPlate(plate);
  const plateHit = p ? (list.find((w) => w.plate && watchPlate(w.plate) === p) ?? null) : null;
  const nk = nameKey(name);
  const nameHit = nk.length >= 4 && !idHit ? (list.find((w) => w.name && nameKey(w.name) === nk) ?? null) : null;
  return { idHit, plateHit, nameHit };
}

export function HomeWatchNotice({ idHit, plateHit, nameHit }: ReturnType<typeof useHomeWatch>) {
  if (!idHit && !plateHit && !nameHit) return null;
  const hit = idHit ?? plateHit;
  if (hit)
    return (
      <div className="notice" data-tone="crit" data-watch-hit={idHit ? 'id' : 'plate'}>
        On the estate's watch list{idHit ? ' (ID matches)' : ' (plate matches)'}: {hit.reasonCode.replace(/_/g, ' ')}. Do not let them in.
        CMS is told when you record it; phone the OM now.
      </div>
    );
  return (
    <div className="notice" data-tone="warn" data-watch-hit="name">
      The name matches the estate's watch list ({nameHit!.reasonCode.replace(/_/g, ' ')}). Check the ID carefully; a name alone is not a
      match.
    </div>
  );
}
