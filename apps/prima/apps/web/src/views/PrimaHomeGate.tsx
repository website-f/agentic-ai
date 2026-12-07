import { useEffect, useRef, useState } from 'react';
import {
  GATE_REFUSAL_LABEL,
  GATE_REFUSAL_REASONS,
  VISITOR_ID_KINDS,
  VISITOR_ID_LABEL,
  gateKit,
  type GateHomeAnswer,
  type GateRefusalReason,
  type GateVisitKind,
  type VisitorIdKind,
} from '@prima/core';
import { api, type PhotoInput } from '../api';
import { Chip, ErrorNotice, hhmm, useAction } from '../ui';
import { deviceNow, loadHomeGate, newClientRef, submit, type HomeGateHeld } from '../duty/offline';
import { PinPad } from './DutyDevice';
import { HomeParcelPanel, type ParcelMode } from './PrimaHomeParcels';
import { HomeEstatePanel, type EstateMode } from './PrimaHomeEstate';
import { HomePanicPanel, type HomePanicLine } from './PrimaHomePanic';

/**
 * The Prima Home gate on the site device (docs/prima-home/04). Shown under the duty screen only when the site is tied to
 * a Prima Home estate with its screens switched on (02). It reuses the duty screen's ID, photo, PIN and encrypted
 * outbox; the passes, keys, unit roll and walk-in answers are kept encrypted on the device (duty/offline.ts).
 *
 * Nothing about residents is held beyond what the gate needs: no phone numbers (Prima Home's masked call places the
 * call), and no resident names except the guest name on a pass.
 */

type Site = { id: string; code: string };
type Inside = HomeGateHeld['stillInside'][number];

/** What the guard chose before the ID form: the kind of visit, the unit, and the pass check if there was one. */
export interface HomeDraft {
  visitKind: GateVisitKind;
  unitLabel: string;
  passId: string | null;
  qr: 'valid' | 'offline_checked' | 'typed_code' | 'none';
  guestName: string | null;
  plate: string;
  purpose: string;
  company: string;
  timeAllowedMin: number | null;
  peopleExpected: number | null;
  passFlags: string[];
  /** Rider with the unit's let_riders_in rule on: no ask needed. */
  standingRule: boolean;
  /** 4.5: offline too long or the clock is off; the guard checks with the household and the entry is flagged. */
  unsure: boolean;
  startedAt: number;
  held: HomeGateHeld;
}

const KIND_LABEL: Record<GateVisitKind, string> = {
  guest: 'Invited guest',
  regular: 'Regular visitor',
  party: 'Party guest',
  contractor: 'Contractor, utility or official',
  rider: 'Rider or e-hailing',
  official_emergency: 'Police, Bomba or ambulance',
  goods_out: 'Goods leaving',
};
const REASON_LABEL: Record<string, string> = {
  ok: 'Pass is good',
  not_a_pass: 'Not a Prima Home pass',
  bad_signature: 'Pass not signed by this estate (forged or another app)',
  wrong_estate: 'Pass for another estate',
  unknown_pass: 'Pass not on this device yet: treat as a walk-in',
  revoked: 'Pass cancelled',
  stale_revision: 'Older copy of a pass that was changed',
  not_yet_valid: 'Pass not valid yet',
  expired: 'Pass expired',
  outside_days_or_hours: 'Outside the pass days or hours',
  used_up: 'Pass already used',
  screenshot_or_old_code: 'Screenshot or old code: ask for the live QR',
  name_mismatch: 'Name differs from the ID',
  device_out_of_date: 'Device out of date: treat as a walk-in',
};
const codeLock = new gateKit.CodeLock(5, 60);
const toSec = (iso: string | null) => (iso ? Math.floor(Date.parse(iso) / 1000) : null);

/** The device cannot be sure a pass is still good (4.5): offline past the limit, or the clock is off the server's. */
export function homeUnsure(held: HomeGateHeld, offline: boolean): boolean {
  const r = held.rule.value;
  const skewMs = Math.abs(held.syncedAt - Date.parse(held.serverTime));
  return (offline && Date.now() - held.syncedAt > r.unsureAfterHours * 3_600_000) || skewMs > r.clockSkewMin * 60_000;
}

/** Re-reads the held gate picture every 10 seconds while the screen is open (W2.15: push within 10 seconds). */
export function useHomeGate(on = true) {
  const [state, setState] = useState<{ held: HomeGateHeld | null; off: boolean; offline: boolean } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [v, setV] = useState(0);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const go = () =>
      loadHomeGate()
        .then((x) => live && (setState(x), setError(null)))
        .catch((e) => live && setError(e));
    void go();
    const t = setInterval(go, (state?.held?.rule.value.pushWithinSec ?? 10) * 1000);
    return () => {
      live = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, v]);
  return { state, error, reload: () => setV((x) => x + 1) };
}

/** The Gate section on the duty home screen: visit buttons and the still-inside list. */
export function HomeGatePanel({
  onStart,
  onEmergency,
  onOut,
  onCheck,
  onHeld,
  onParcel,
  onEstate,
  onPanic,
  onDuress,
}: {
  onHeld?: (h: HomeGateHeld) => void;
  onPanic?: (p: HomePanicLine) => void;
  onDuress?: () => void;
  onParcel?: (mode: ParcelMode, held: HomeGateHeld) => void;
  onEstate?: (mode: EstateMode, held: HomeGateHeld) => void;
  onStart: (kind: GateVisitKind, held: HomeGateHeld, offline: boolean) => void;
  onEmergency: (held: HomeGateHeld) => void;
  onOut: (g: Inside) => void;
  onCheck: (g: Inside) => void;
}) {
  const { state, error } = useHomeGate();
  if (error) return <ErrorNotice error={error instanceof Error ? error.message : 'Cannot read the Prima Home gate.'} />;
  if (!state || state.off || !state.held) {
    if (state?.offline && !state.held)
      return (
        <div className="notice" data-tone="warn">
          Prima Home gate: no internet and nothing held on this device yet. Use the paper book and phone the unit.
        </div>
      );
    return null;
  }
  const h = state.held;
  onHeld?.(h);
  const nowMs = Date.now();
  return (
    <section className="panel" data-anchor="primahome-gate">
      <div className="panel-head">
        <h3>Gate (Prima Home)</h3>
        <span className="muted small">
          {state.offline
            ? `No internet · held from ${hhmm(new Date(h.syncedAt).toISOString())}`
            : `${h.passes.length} passes today and tomorrow`}
        </span>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {onPanic && <HomePanicPanel panics={h.panics} onOpen={onPanic} />}
        {!h.primary && (
          <div className="notice" data-tone="warn">
            This is not the main gate device. It shows the gate read-only; use the main gate device for Prima Home visitors.
          </div>
        )}
        {homeUnsure(h, state.offline) && (
          <div className="notice" data-tone="warn">
            This device cannot be sure passes are still good (offline too long or the clock is off). Check each visitor with the household;
            entries are flagged.
          </div>
        )}
        {h.primary && (
          <div className="big-actions">
            <button className="btn btn-primary" onClick={() => onStart('guest', h, state.offline)}>
              Invited guest
            </button>
            <button className="btn" onClick={() => onStart('party', h, state.offline)}>
              Walk-in
            </button>
            <button className="btn" onClick={() => onStart('rider', h, state.offline)}>
              Rider or e-hailing
            </button>
            <button className="btn" onClick={() => onStart('contractor', h, state.offline)}>
              Contractor or utility
            </button>
            <button className="btn btn-danger" onClick={() => onEmergency(h)}>
              Police, Bomba or ambulance
            </button>
          </div>
        )}
        <div className="panel-head" style={{ padding: 0 }}>
          <h4 style={{ margin: 0 }}>Still inside</h4>
          <span className="muted small">{h.stillInside.length}</span>
        </div>
        {h.cutOffDue && h.stillInside.length > 0 && (
          <div className="notice" data-tone="warn">
            Past the {h.settings.cutOffHour}:00 cut-off: the patrol checks each line below.
          </div>
        )}
        <div className="list">
          {h.stillInside.length === 0 && <div className="empty">No Prima Home visitors inside.</div>}
          {h.stillInside.map((g) => {
            const over = g.overstay || (g.timeAllowedMin != null && nowMs - Date.parse(g.inAt) > g.timeAllowedMin * 60_000);
            return (
              <div key={g.id} className="list-item" data-overstay={over ? 'yes' : undefined}>
                <div>
                  <div style={{ fontWeight: 600, color: over ? 'var(--crit, #b00020)' : undefined }}>
                    {g.visitorName ?? 'Vehicle'}
                    {g.plate ? ` · ${g.plate}` : ''} · {g.unitLabel}
                  </div>
                  <div className="muted small">
                    {g.ref} · {KIND_LABEL[g.visitKind]} · in {hhmm(g.inAt)}
                    {g.timeAllowedMin ? ` · allowed ${g.timeAllowedMin} min` : ''} · {g.peopleCount} in
                  </div>
                  {over && <Chip tone="crit">Over the time allowed</Chip>}
                </div>
                <div className="row" style={{ gap: 4 }}>
                  {onEstate &&
                    h.primary &&
                    h.estate?.access.faceMatch &&
                    nowMs - Date.parse(g.inAt) <= 60 * 60_000 &&
                    !h.estate.faceChecked.includes(g.ref) && (
                      <button className="btn btn-sm" data-face-open={g.ref} onClick={() => onEstate('face', h)}>
                        Face check
                      </button>
                    )}
                  {h.cutOffDue && (
                    <button className="btn btn-sm" onClick={() => onCheck(g)}>
                      Patrol check
                    </button>
                  )}
                  <button className="btn btn-sm" disabled={!h.primary} onClick={() => onOut(g)}>
                    Out
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {onParcel && <HomeParcelPanel held={h} onParcel={(m) => onParcel(m, h)} />}
        {onEstate && <HomeEstatePanel held={h} onEstate={(m) => onEstate(m, h)} />}
        {onDuress && (
          <button className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} data-duress-open onClick={onDuress}>
            Set my duress PIN
          </button>
        )}
        {api.mode === 'demo' && 'primaHomeTestPanic' in api && (
          <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
            <span className="muted">Test only, as the resident in Prima Home:</span>
            <button
              className="btn btn-sm"
              data-test-panic
              onClick={() => void (api as unknown as { primaHomeTestPanic: () => Promise<boolean> }).primaHomeTestPanic()}
            >
              Press panic
            </button>
            <button
              className="btn btn-sm"
              data-test-report
              onClick={() => void (api as unknown as { primaHomeTestReport: () => Promise<boolean> }).primaHomeTestReport()}
            >
              Send a report
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** Reads a QR from a photo with the browser's own reader (Chrome on Android); a handheld scanner types into the box. */
async function readQr(file: File): Promise<string | null> {
  const BD = (
    globalThis as unknown as {
      BarcodeDetector?: new (o: { formats: string[] }) => { detect: (b: ImageBitmap) => Promise<{ rawValue: string }[]> };
    }
  ).BarcodeDetector;
  if (!BD) return null;
  const found = await new BD({ formats: ['qr_code'] }).detect(await createImageBitmap(file));
  return found[0]?.rawValue ?? null;
}

/** Step 1 of every Prima Home visit: what kind, which unit, and for an invited guest, the pass check. */
export function HomeGateStart({
  kind: first,
  held,
  offline,
  onGo,
  onRefuse,
  onBack,
}: {
  kind: GateVisitKind;
  held: HomeGateHeld;
  offline: boolean;
  onGo: (d: HomeDraft) => void;
  onRefuse: (d: HomeDraft, reason: GateRefusalReason) => void;
  onBack: () => void;
}) {
  const [startedAt] = useState(() => Date.now());
  const [kind, setKind] = useState<GateVisitKind>(first);
  const [qrText, setQrText] = useState('');
  const [code, setCode] = useState('');
  const [find, setFind] = useState('');
  const [unitLabel, setUnitLabel] = useState('');
  const [purpose, setPurpose] = useState('');
  const [plate, setPlate] = useState('');
  const [company, setCompany] = useState('');
  const [check, setCheck] = useState<{
    colour: 'green' | 'amber' | 'red';
    reasons: string[];
    passId: string | null;
    via: HomeDraft['qr'];
  } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const unsure = homeUnsure(held, offline);
  const pass = check?.passId ? held.passes.find((p) => p.passId === check.passId) : undefined;
  const unit = held.units.find((u) => u.unitLabel === (pass?.unitLabel ?? unitLabel));
  const isGuest = kind === 'guest' || kind === 'regular';

  const expected = () => {
    const m = new Map<string, gateKit.ExpectedPass>();
    for (const p of held.passes)
      m.set(p.passId, {
        passId: p.passId,
        estateId: held.estateId,
        revision: p.revision,
        status: p.status,
        guestName: p.guestName,
        unitLabel: p.unitLabel,
        plate: p.plate,
        validFrom: toSec(p.validFrom)!,
        validTo: toSec(p.validTo)!,
        entriesAllowed: p.entriesAllowed,
        entriesUsed: held.passUses[p.passId] ?? 0,
        days: p.days,
        dailyFrom: p.dailyFrom,
        dailyTo: p.dailyTo,
        rotationSeed: p.rotationSeed,
      });
    return m;
  };
  const checkQr = async (text: string) => {
    setMsg(null);
    const r = await gateKit.checkPassAtGate({
      qr: text,
      estateId: held.estateId,
      keys: held.keys.map((k) => ({
        qrKeyId: k.qrKeyId,
        publicKey: k.publicKey,
        validFrom: toSec(k.validFrom)!,
        validTo: toSec(k.validTo),
      })),
      expected: expected(),
      nowMs: Date.now(),
      secondsSinceSync: Math.floor((Date.now() - held.syncedAt) / 1000),
      offlineLimitSeconds: held.rule.value.unsureAfterHours * 3600,
    });
    // B30, addition 27: a resident's one-minute phone key is signed like a pass but is not a visitor; no entry is made.
    if (r.claims?.passId.startsWith('rk-') && r.reasons.includes('unknown_pass')) {
      const nowSec = Math.floor(Date.now() / 1000);
      setCheck(null);
      if (!held.estate?.access.phoneKey)
        return setMsg('This is a resident phone key, but phone keys are not switched on for this estate. Check the resident as usual.');
      return setMsg(
        r.claims.validFrom <= nowSec && nowSec <= r.claims.validTo
          ? 'Resident phone key: good. Let the resident in; no visitor record is needed.'
          : 'Resident phone key: expired. Ask the resident to open a new key.',
      );
    }
    setCheck({
      colour: unsure && r.colour === 'green' ? 'amber' : r.colour,
      reasons: r.reasons,
      passId: r.claims?.passId ?? null,
      via: offline ? 'offline_checked' : 'valid',
    });
  };
  const checkCode = async () => {
    setMsg(null);
    const now = Date.now();
    if (codeLock.isLocked(now))
      return setMsg(`Too many wrong codes. Wait until ${hhmm(new Date(codeLock.lockedUntilMs()).toISOString())}, or treat as a walk-in.`);
    if (!gateKit.isSixDigitCode(code)) return setMsg('Type the 6-digit code.');
    for (const p of held.passes) {
      if ((await gateKit.hashPassCode(p.codeSalt, code)) === p.codeHash) {
        codeLock.succeed();
        const used = (held.passUses[p.passId] ?? 0) >= p.entriesAllowed;
        const live = Date.parse(p.validFrom) <= now && now <= Date.parse(p.validTo) && gateKit.withinDaysAndHours(p, now, 480);
        const reasons = [p.status !== 'active' ? 'revoked' : '', used ? 'used_up' : '', live ? '' : 'expired'].filter(Boolean);
        setCheck({
          colour: p.status !== 'active' || used ? 'red' : !live || unsure ? 'amber' : 'green',
          reasons: reasons.length ? reasons : ['ok'],
          passId: p.passId,
          via: 'typed_code',
        });
        return;
      }
    }
    setMsg(codeLock.fail(now) ? 'Too many wrong codes: the code box is locked for a minute.' : 'No pass has this code.');
  };
  const matches =
    find.trim().length >= 2
      ? held.passes.filter(
          (p) =>
            p.status === 'active' &&
            (p.unitLabel.toUpperCase().includes(find.toUpperCase()) || (p.plate ?? '').includes(find.toUpperCase().replace(/\s/g, ''))),
        )
      : [];

  const draft = (asWalkin: boolean): HomeDraft => ({
    visitKind: asWalkin && isGuest ? 'party' : kind,
    unitLabel: pass?.unitLabel ?? unitLabel.trim(),
    passId: asWalkin ? null : (pass?.passId ?? null),
    qr: asWalkin || !check ? 'none' : check.via,
    guestName: asWalkin ? null : (pass?.guestName ?? null),
    plate: plate || pass?.plate || '',
    purpose: purpose || pass?.purpose || KIND_LABEL[kind],
    company,
    timeAllowedMin: pass?.timeAllowedMin ?? (kind === 'rider' ? held.settings.riderMinutes : null),
    peopleExpected: pass?.peopleExpected ?? null,
    passFlags: pass?.flags ?? [],
    standingRule: kind === 'rider' && held.rules.some((x) => x.unitLabel === unitLabel.trim() && x.rule === 'let_riders_in' && x.on),
    unsure,
    startedAt,
    held,
  });
  const refuseReason: GateRefusalReason | null =
    check?.colour === 'red'
      ? check.reasons.includes('revoked')
        ? 'pass_cancelled'
        : check.reasons.includes('used_up')
          ? 'pass_used_up'
          : 'other'
      : null;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{kind === 'party' ? 'Walk-in' : KIND_LABEL[kind]}</h2>
        <button className="btn btn-ghost" onClick={onBack}>
          Back
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {offline && (
          <div className="notice" data-tone="warn">
            No internet: passes are checked on this device. A walk-in falls back to phoning the unit.
          </div>
        )}
        <label className="field">
          <span className="label">Kind of visit</span>
          <select className="select" value={kind} onChange={(e) => (setKind(e.target.value as GateVisitKind), setCheck(null))}>
            {(['guest', 'regular', 'party', 'rider', 'contractor'] as GateVisitKind[]).map((k) => (
              <option key={k} value={k}>
                {k === 'party' ? 'Walk-in (no pass)' : KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        {isGuest && (
          <>
            <div className="field">
              <span className="label">Scan the QR</span>
              <label className="btn" style={{ alignSelf: 'flex-start' }}>
                Scan with camera
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const t = await readQr(f).catch(() => null);
                    if (!t) return setMsg('No QR read. Hold the phone steady, or type the 6-digit code.');
                    setQrText(t);
                    await checkQr(t);
                  }}
                />
              </label>
              <input
                className="input mono"
                placeholder="Or a handheld scanner types here"
                value={qrText}
                onChange={(e) => setQrText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void checkQr(qrText)}
                aria-label="QR text"
              />
              {qrText && (
                <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => void checkQr(qrText)}>
                  Check QR
                </button>
              )}
            </div>
            {api.mode === 'demo' && 'primaHomeTestQr' in api && (
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <span className="muted small">Test only: the guest shows a sample pass</span>
                {['pass-demo-1', 'pass-demo-2'].map((id, i) => (
                  <button
                    key={id}
                    className="btn btn-sm"
                    onClick={async () => {
                      const t = await (api as unknown as { primaHomeTestQr: (p: string) => Promise<string | null> }).primaHomeTestQr(id);
                      if (!t) return setMsg('The test pass is not set up in this browser.');
                      setQrText(t);
                      await checkQr(t);
                    }}
                  >
                    Sample pass {i + 1}
                  </button>
                ))}
              </div>
            )}
            <div className="field">
              <span className="label">Or the 6-digit code</span>
              <div className="row">
                <input
                  className="input mono"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  aria-label="Pass code"
                  style={{ maxWidth: 140 }}
                />
                <button className="btn btn-sm" onClick={() => void checkCode()}>
                  Check code
                </button>
              </div>
            </div>
            <label className="field">
              <span className="label">Or find by unit or plate</span>
              <input className="input" value={find} onChange={(e) => setFind(e.target.value)} />
            </label>
            {matches.slice(0, 8).map((p) => (
              <div key={p.passId} className="list-item">
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {p.guestName} · {p.unitLabel}
                  </div>
                  <div className="muted small">
                    {p.plate ?? 'No plate'} · until {hhmm(p.validTo)}
                  </div>
                </div>
                <span className="muted small">Ask for the QR or code</span>
              </div>
            ))}
            <ErrorNotice error={msg} />
            {check && (
              <div
                className="notice"
                data-tone={check.colour === 'green' ? 'ok' : check.colour === 'amber' ? 'warn' : 'crit'}
                data-pass-check={check.colour}
              >
                <div style={{ fontWeight: 600 }}>
                  {check.colour === 'green'
                    ? 'Pass good: check the ID'
                    : check.colour === 'amber'
                      ? 'Not sure: treat as a walk-in'
                      : 'Do not let in on this pass'}
                </div>
                <div className="small">{check.reasons.map((r) => REASON_LABEL[r] ?? r).join(' · ')}</div>
                {pass && (
                  <div className="small">
                    {pass.guestName} for {pass.unitLabel}
                    {pass.plate ? ` · ${pass.plate}` : ''}
                    {pass.peopleExpected ? ` · ${pass.peopleExpected} expected` : ''}
                  </div>
                )}
                {pass && pass.flags.length > 0 && (
                  <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                    {pass.flags.map((f) => (
                      <Chip key={f} tone="warn">
                        {f}
                      </Chip>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <button className="btn btn-primary" disabled={!check || check.colour !== 'green' || !pass} onClick={() => onGo(draft(false))}>
                Check the ID
              </button>
              {check && check.colour !== 'green' && pass && (
                <button className="btn" onClick={() => onGo(draft(true))}>
                  Ask the household (walk-in)
                </button>
              )}
              {refuseReason && (
                <button className="btn btn-ghost" onClick={() => onRefuse(draft(false), refuseReason)}>
                  Refuse entry
                </button>
              )}
            </div>
          </>
        )}
        {!isGuest && (
          <>
            <label className="field">
              <span className="label">Unit</span>
              <input className="input" list="ph-units" value={unitLabel} onChange={(e) => setUnitLabel(e.target.value.toUpperCase())} />
              <datalist id="ph-units">
                {held.units.map((u) => (
                  <option key={u.unitLabel} value={u.unitLabel} />
                ))}
              </datalist>
            </label>
            {kind === 'rider' && (
              <label className="field">
                <span className="label">Company (Grab, Foodpanda, Lalamove…)</span>
                <input className="input" value={company} onChange={(e) => setCompany(e.target.value)} />
              </label>
            )}
            <label className="field">
              <span className="label">Purpose</span>
              <input className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)} />
            </label>
            <label className="field">
              <span className="label">Plate (if they drive in)</span>
              <input className="input mono" value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} />
            </label>
            {plate && held.estate?.autoPlates.includes(plate.replace(/\s+/g, '')) && (
              <div className="notice" data-auto-plate>
                A resident's car with plate entry agreed. It is not a visitor: let it through.
              </div>
            )}
            <button
              className="btn btn-primary"
              disabled={!unitLabel.trim() || !held.units.some((u) => u.unitLabel === unitLabel.trim())}
              onClick={() => onGo(draft(false))}
            >
              Next: record the ID
            </button>
            {unitLabel && !held.units.some((u) => u.unitLabel === unitLabel.trim()) && (
              <span className="muted small">Not on the unit list.</span>
            )}
          </>
        )}
        {unit && (unit.noApp || unit.empty || unit.away) && (
          <div className="notice" data-tone="warn">
            Unit {unit.unitLabel}:{' '}
            {[unit.noApp && 'no app (call the unit)', unit.empty && 'marked empty', unit.away && 'household away']
              .filter(Boolean)
              .join(', ')}
          </div>
        )}
      </div>
    </section>
  );
}

/** A signature pad: the resident signs on the device for a visitor with no ID (DEC-041). */
function SignaturePad({ onDone }: { onDone: (p: PhotoInput | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [inked, setInked] = useState(false);
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) * e.currentTarget.width) / r.width, ((e.clientY - r.top) * e.currentTarget.height) / r.height] as const;
  };
  return (
    <div className="field">
      <canvas
        ref={ref}
        width={480}
        height={160}
        aria-label="Resident signs here"
        style={{
          width: '100%',
          maxWidth: 480,
          height: 160,
          border: '1px solid var(--line)',
          borderRadius: 6,
          background: '#fff',
          touchAction: 'none',
        }}
        onPointerDown={(e) => {
          drawing.current = true;
          const c = e.currentTarget.getContext('2d')!;
          const [x, y] = pos(e);
          c.beginPath();
          c.moveTo(x, y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const c = e.currentTarget.getContext('2d')!;
          const [x, y] = pos(e);
          c.lineWidth = 2;
          c.lineTo(x, y);
          c.stroke();
          setInked(true);
        }}
        onPointerUp={() => (drawing.current = false)}
      />
      <div className="row">
        <button
          className="btn btn-sm"
          disabled={!inked}
          onClick={() => {
            const c = ref.current!;
            const bg = document.createElement('canvas');
            bg.width = c.width;
            bg.height = c.height;
            const g = bg.getContext('2d')!;
            g.fillStyle = '#fff';
            g.fillRect(0, 0, bg.width, bg.height);
            g.drawImage(c, 0, 0);
            onDone({
              image: bg.toDataURL('image/jpeg', 0.8),
              lat: null,
              lng: null,
              accuracyM: null,
              capturedAt: deviceNow(),
              caption: 'Resident signature',
              source: 'in_app_camera',
            });
          }}
        >
          Signed
        </button>
        <button
          className="btn btn-sm btn-ghost"
          onClick={() => {
            ref.current!.getContext('2d')!.clearRect(0, 0, 480, 160);
            setInked(false);
            onDone(null);
          }}
        >
          Clear
        </button>
      </div>
    </div>
  );
}

export interface HomeParts {
  peopleCount: number;
  companions: { name: string; idKind: VisitorIdKind | 'child_under_adult'; idLast4: string }[];
  residentAtGate: boolean;
  signature: PhotoInput | null;
  requestId: string | null;
  expiresAt: string | null;
  askedAt: number | null;
  answer: GateHomeAnswer | null;
  callback: { contactId: string; answer: string } | null;
}
export const emptyHomeParts = (d: HomeDraft): HomeParts => ({
  peopleCount: d.peopleExpected && d.peopleExpected > 0 ? d.peopleExpected : 1,
  companions: [],
  residentAtGate: false,
  signature: null,
  requestId: null,
  expiresAt: null,
  askedAt: null,
  answer: d.standingRule ? 'standing_rule' : null,
  callback: null,
});

/** Whether the guard may press In, and if not, why. */
export function homeReady(d: HomeDraft, p: HomeParts, idOk: boolean, offline: boolean): string | null {
  const needsAsk = !d.passId && d.visitKind !== 'official_emergency';
  if (!idOk && !(p.residentAtGate && p.signature) && !(d.held.settings.noIdRule === 'household_answer' && p.answer === 'yes'))
    return 'Record the ID, or the resident comes to the gate and signs.';
  if (p.residentAtGate && !p.signature) return 'The resident signs on the device.';
  if (p.peopleCount < 1 + p.companions.length) return 'The count is less than the people named.';
  if (
    p.companions.some(
      (c) => c.name.trim().length < 2 || (c.idKind !== 'child_under_adult' && c.idLast4.replace(/[^A-Za-z0-9]/g, '').length < 4),
    )
  )
    return "Record each adult's name and ID.";
  if (needsAsk && !p.residentAtGate) {
    if (d.visitKind === 'contractor' && p.callback) return null;
    if (p.answer === 'yes' || p.answer === 'standing_rule') return null;
    if (p.answer === 'no') return 'The household said no: refuse entry.';
    if (p.answer === 'no_answer')
      return d.held.settings.noAnswerRule === 'turn_back' ? 'Nobody answered and the estate rule is to turn back: refuse entry.' : null;
    return offline ? 'No internet: phone the unit, then record the answer.' : 'Ask the household first.';
  }
  return null;
}

/** The Prima Home part of the ID form: people, companions, no ID, the household's answer and the call-back list. */
export function HomeGateParts({
  draft,
  parts,
  setParts,
  offline,
  ask,
  onRefuse,
}: {
  draft: HomeDraft;
  parts: HomeParts;
  setParts: (f: (p: HomeParts) => HomeParts) => void;
  offline: boolean;
  /** Sends walkin.request with the visitor recorded so far. */
  ask: () => Promise<{ requestId: string; expiresAt: string } | null>;
  onRefuse: (reason: GateRefusalReason) => void;
}) {
  const act = useAction();
  const [now, setNow] = useState(Date.now());
  const [phones, setPhones] = useState(false);
  const h = draft.held;
  const needsAsk = !draft.passId && !draft.standingRule;
  // While waiting for the household, re-read the answers every 3 seconds.
  useEffect(() => {
    if (!parts.requestId || parts.answer) return;
    const t = setInterval(() => {
      setNow(Date.now());
      void loadHomeGate()
        .then((x) => {
          const a = x.held?.walkinAnswers.find((w) => w.requestId === parts.requestId);
          if (!a) return;
          // The first answer stands; one after the request ran out is ignored (V3 change to W2.2).
          if (parts.expiresAt && Date.parse(a.receivedAt) > Date.parse(parts.expiresAt)) return;
          setParts((p) => ({ ...p, answer: a.answer }));
        })
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(t);
  }, [parts.requestId, parts.answer, parts.expiresAt, setParts]);
  const waited = parts.askedAt ? Math.floor((now - parts.askedAt) / 1000) : 0;
  const left = parts.expiresAt ? Math.max(0, Math.floor((Date.parse(parts.expiresAt) - now) / 1000)) : 0;
  const unit = h.units.find((u) => u.unitLabel === draft.unitLabel);
  const answer = parts.requestId ? h.walkinAnswers.find((w) => w.requestId === parts.requestId) : undefined;
  const call = parts.requestId ? h.calls.find((c) => c.requestId === parts.requestId) : undefined;

  return (
    <div
      className="field"
      style={{ display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--line)', paddingTop: 10 }}
      data-anchor="primahome-parts"
    >
      <span className="label">
        Prima Home · {KIND_LABEL[draft.visitKind]} · unit {draft.unitLabel}
        {draft.passId ? ` · pass for ${draft.guestName}` : ''}
      </span>
      {draft.passFlags.length > 0 && <Chip tone="warn">{draft.passFlags.join(', ')}</Chip>}
      <label className="field">
        <span className="label">Number of people coming in (children too)</span>
        <input
          className="input"
          type="number"
          min={1}
          max={60}
          value={parts.peopleCount}
          onChange={(e) => setParts((p) => ({ ...p, peopleCount: Math.max(1, Number(e.target.value) || 1) }))}
          style={{ maxWidth: 100 }}
        />
      </label>
      {parts.companions.map((c, i) => (
        <div key={i} className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          <input
            className="input"
            placeholder="Name as on the ID"
            value={c.name}
            onChange={(e) =>
              setParts((p) => ({ ...p, companions: p.companions.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) }))
            }
          />
          <select
            className="select"
            value={c.idKind}
            onChange={(e) =>
              setParts((p) => ({
                ...p,
                companions: p.companions.map((x, j) =>
                  j === i ? { ...x, idKind: e.target.value as VisitorIdKind | 'child_under_adult' } : x,
                ),
              }))
            }
          >
            {VISITOR_ID_KINDS.map((k) => (
              <option key={k} value={k}>
                {VISITOR_ID_LABEL[k]}
              </option>
            ))}
            <option value="child_under_adult">Child (under the adult)</option>
          </select>
          {c.idKind !== 'child_under_adult' && (
            <input
              className="input mono"
              placeholder="Last 4 of the ID"
              maxLength={4}
              value={c.idLast4}
              onChange={(e) =>
                setParts((p) => ({
                  ...p,
                  companions: p.companions.map((x, j) => (j === i ? { ...x, idLast4: e.target.value.toUpperCase() } : x)),
                }))
              }
              style={{ maxWidth: 110 }}
            />
          )}
          <button
            className="btn btn-sm btn-ghost"
            onClick={() => setParts((p) => ({ ...p, companions: p.companions.filter((_, j) => j !== i) }))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        className="btn btn-sm"
        style={{ alignSelf: 'flex-start' }}
        onClick={() =>
          setParts((p) => ({
            ...p,
            companions: [...p.companions, { name: '', idKind: 'mykad', idLast4: '' }],
            peopleCount: Math.max(p.peopleCount, p.companions.length + 2),
          }))
        }
      >
        Add a person in the vehicle
      </button>
      <label className="row small" style={{ gap: 6 }}>
        <input
          type="checkbox"
          checked={parts.residentAtGate}
          onChange={(e) =>
            setParts((p) => ({
              ...p,
              residentAtGate: e.target.checked,
              signature: null,
              answer: e.target.checked ? 'resident_at_gate' : null,
            }))
          }
        />
        No ID: the resident came to the gate to receive the visitor
      </label>
      {parts.residentAtGate &&
        (parts.signature ? (
          <Chip tone="ok">Resident signed</Chip>
        ) : (
          <SignaturePad onDone={(s) => setParts((p) => ({ ...p, signature: s }))} />
        ))}
      {needsAsk && !parts.residentAtGate && draft.visitKind !== 'contractor' && (
        <div className="field" data-anchor="primahome-ask">
          {!parts.requestId && !offline && (
            <button
              className="btn"
              disabled={act.busy}
              style={{ alignSelf: 'flex-start' }}
              onClick={() =>
                act.run(async () => {
                  const r = await ask();
                  if (r) setParts((p) => ({ ...p, requestId: r.requestId, expiresAt: r.expiresAt, askedAt: Date.now() }));
                })
              }
            >
              Ask unit {draft.unitLabel}
            </button>
          )}
          {parts.requestId && !parts.answer && (
            <div className="notice" data-tone="warn">
              Waiting for unit {draft.unitLabel} · {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} left
            </div>
          )}
          {parts.requestId && !parts.answer && (waited >= h.rule.value.askCallAfterSec || unit?.noApp) && (
            <button
              className="btn btn-sm"
              disabled={act.busy || !!call}
              style={{ alignSelf: 'flex-start' }}
              onClick={() =>
                act.run(
                  () => api.gateCallRequest({ requestId: parts.requestId!, unitLabel: draft.unitLabel }),
                  'Prima Home is calling the unit',
                )
              }
            >
              {call ? `Call: ${call.outcome}` : 'Call the unit'}
            </button>
          )}
          {offline && (
            <div className="notice" data-tone="warn">
              No internet: phone the unit from the guard house phone. A call the visitor makes on their own phone is never accepted.
            </div>
          )}
          {(offline || (parts.requestId && !parts.answer && left === 0)) && (
            <button
              className="btn btn-sm"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => setParts((p) => ({ ...p, answer: 'no_answer' }))}
            >
              Nobody answered (estate rule: {h.settings.noAnswerRule.replace('_', ' ')})
            </button>
          )}
          {parts.answer && (
            <Chip tone={parts.answer === 'yes' ? 'ok' : parts.answer === 'no' ? 'crit' : 'warn'}>
              Household: {parts.answer === 'no_answer' ? 'no answer' : parts.answer}
              {answer?.answeredByRole ? ` (${answer.answeredByRole})` : ''}
            </Chip>
          )}
          {answer && answer.later.length > 0 && (
            <span className="muted small">Later answers shown, not used: {answer.later.map((l) => l.answer).join(', ')}</span>
          )}
          {(parts.answer === 'no' || (parts.answer === 'no_answer' && h.settings.noAnswerRule === 'turn_back')) && (
            <button
              className="btn btn-sm btn-danger"
              style={{ alignSelf: 'flex-start' }}
              onClick={() => onRefuse(parts.answer === 'no' ? 'household_no' : 'no_answer_estate_rule')}
            >
              Record refused entry
            </button>
          )}
        </div>
      )}
      {draft.visitKind === 'contractor' && !parts.residentAtGate && (
        <div className="field">
          <span className="label">Call-back list (B37): whom you called and the answer</span>
          {h.settings.callbacks.length === 0 && (
            <span className="muted small">The OM has not set a call-back list for this site. Ask the household instead.</span>
          )}
          {h.settings.callbacks.map((c) => (
            <label key={c.id} className="row small" style={{ gap: 6 }}>
              <input
                type="radio"
                name="callback"
                checked={parts.callback?.contactId === c.id}
                onChange={() => setParts((p) => ({ ...p, callback: { contactId: c.id, answer: p.callback?.answer ?? '' } }))}
              />
              {c.name} · {c.org}
              {phones && <span className="mono">{h.callbackPhones.find((x) => x.id === c.id)?.phone}</span>}
            </label>
          ))}
          {h.callbackPhones.length > 0 && (
            <button className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setPhones((x) => !x)}>
              {phones ? 'Hide numbers' : 'Show numbers'}
            </button>
          )}
          {parts.callback && (
            <input
              className="input"
              placeholder="What they said"
              value={parts.callback.answer}
              onChange={(e) => setParts((p) => ({ ...p, callback: { ...p.callback!, answer: e.target.value } }))}
            />
          )}
        </div>
      )}
      <ErrorNotice error={act.error} />
      <button className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => onRefuse('other')}>
        Refuse entry
      </button>
    </div>
  );
}

/** Police, Bomba or ambulance on duty (B37): one button, never delayed for ID; the OM is told. */
export function HomeEmergencyForm({ held, onDone }: { held: HomeGateHeld; onDone: () => void }) {
  const [service, setService] = useState('Police');
  const [plate, setPlate] = useState('');
  const [unitLabel, setUnitLabel] = useState('');
  const [staffNo, setStaffNo] = useState('');
  const [pin, setPin] = useState('');
  const [startedAt] = useState(() => Date.now());
  const act = useAction();
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Police, Bomba or ambulance</h2>
        <button className="btn btn-ghost" onClick={onDone}>
          Back
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div className="notice" data-tone="warn">
          Let them through first. Record as they pass; no ID is asked.
        </div>
        <div className="seg" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
          {['Police', 'Bomba', 'Ambulance', 'Civil defence'].map((s) => (
            <button key={s} aria-pressed={service === s} onClick={() => setService(s)}>
              {s}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="label">Plate</span>
          <input className="input mono" value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} />
        </label>
        <label className="field">
          <span className="label">Going to (unit, if known)</span>
          <input
            className="input"
            list="ph-units-em"
            value={unitLabel}
            onChange={(e) => setUnitLabel(e.target.value.toUpperCase())}
            placeholder="ESTATE"
          />
          <datalist id="ph-units-em">
            {held.units.map((u) => (
              <option key={u.unitLabel} value={u.unitLabel} />
            ))}
          </datalist>
        </label>
        <PinPad staffNo={staffNo} setStaffNo={setStaffNo} pin={pin} setPin={setPin} />
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-primary"
          disabled={act.busy || !plate || !staffNo || pin.length !== 4}
          onClick={async () => {
            const r = await act.run(
              () =>
                submit({
                  kind: 'gateIn',
                  body: {
                    staffNo,
                    pin,
                    kind: 'vehicle',
                    vehicle: { plate, plateRead: 'typed' },
                    photo: null,
                    home: {
                      unitLabel: unitLabel.trim() || 'ESTATE',
                      peopleCount: 1,
                      visitKind: 'official_emergency',
                      qr: 'none',
                      handlingMs: Date.now() - startedAt,
                      companions: [],
                    },
                  },
                }),
              (x) => (x.sent ? `${service} recorded; the OM is told` : 'No internet: saved on this device and sent later'),
            );
            if (r) onDone();
          }}
        >
          Record {service} in
        </button>
      </div>
    </section>
  );
}

/** Refused entry (03, W2.17): kept as its own record and sent to Prima Home as gate.refused (no guard details). */
export function HomeRefuseForm({
  draft,
  reason: first,
  visitor,
  requestId,
  onDone,
}: {
  draft: HomeDraft;
  reason: GateRefusalReason;
  visitor?: { name?: string; idKind?: VisitorIdKind | null; idLast4?: string | null } | null;
  requestId?: string | null;
  onDone: () => void;
}) {
  const [reason, setReason] = useState<GateRefusalReason>(first);
  const [note, setNote] = useState('');
  const [staffNo, setStaffNo] = useState('');
  const [pin, setPin] = useState('');
  const act = useAction();
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Refuse entry · unit {draft.unitLabel || '?'}</h2>
        <button className="btn btn-ghost" onClick={onDone}>
          Back
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <span className="muted small">Tell the visitor politely. The reason is recorded for the company and sent to Prima Home.</span>
        <label className="field">
          <span className="label">Why</span>
          <select className="select" value={reason} onChange={(e) => setReason(e.target.value as GateRefusalReason)}>
            {GATE_REFUSAL_REASONS.map((r) => (
              <option key={r} value={r}>
                {GATE_REFUSAL_LABEL[r]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Note{reason === 'other' ? ' (needed)' : ''}</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <PinPad staffNo={staffNo} setStaffNo={setStaffNo} pin={pin} setPin={setPin} />
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-danger"
          disabled={act.busy || !staffNo || pin.length !== 4 || (reason === 'other' && note.trim().length < 5)}
          onClick={async () => {
            const r = await act.run(
              () =>
                submit({
                  kind: 'gateRefuse',
                  body: {
                    staffNo,
                    pin,
                    clientRef: newClientRef(),
                    reason,
                    note,
                    visitor: visitor ?? null,
                    plate: draft.plate || null,
                    unitLabel: draft.unitLabel || null,
                    passId: draft.passId,
                    requestId: requestId ?? null,
                  },
                }),
              (x) => (x.sent ? 'Refusal recorded' : 'No internet: saved on this device and sent later'),
            );
            if (r) onDone();
          }}
        >
          Record refused entry
        </button>
      </div>
    </section>
  );
}

/** The patrol clears a still-inside line after the cut-off (W2.16): gate.inside_checked goes to Prima Home. */
export function HomeInsideCheckForm({ entry, onDone }: { entry: Inside; onDone: () => void }) {
  const [outcome, setOutcome] = useState<'left_unseen' | 'staying' | 'not_found' | 'unknown'>('staying');
  const [note, setNote] = useState('');
  const [staffNo, setStaffNo] = useState('');
  const [pin, setPin] = useState('');
  const act = useAction();
  const needNote = outcome === 'not_found' || outcome === 'unknown';
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Patrol check · {entry.visitorName ?? entry.plate ?? entry.ref}</h2>
        <button className="btn btn-ghost" onClick={onDone}>
          Back
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <span className="muted small">
          Unit {entry.unitLabel} · in {hhmm(entry.inAt)}
        </span>
        <div className="seg" style={{ alignSelf: 'flex-start', flexWrap: 'wrap' }}>
          {(
            [
              ['staying', 'Staying (household confirms)'],
              ['left_unseen', 'Left without signing out'],
              ['not_found', 'Not found'],
              ['unknown', 'Could not check'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} aria-pressed={outcome === k} onClick={() => setOutcome(k)}>
              {l}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="label">What the patrol did{needNote ? ' (needed)' : ''}</span>
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <PinPad staffNo={staffNo} setStaffNo={setStaffNo} pin={pin} setPin={setPin} />
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-primary"
          disabled={act.busy || !staffNo || pin.length !== 4 || (needNote && note.trim().length < 3)}
          onClick={async () => {
            const r = await act.run(
              () => submit({ kind: 'insideCheck', id: entry.id, body: { staffNo, pin, clientRef: newClientRef(), outcome, note } }),
              (x) => (x.sent ? 'Check recorded' : 'No internet: saved on this device and sent later'),
            );
            if (r) onDone();
          }}
        >
          Record the check
        </button>
      </div>
    </section>
  );
}

/** Out for a Prima Home visitor (D): people out for a vehicle, and goods leaving need a pass or a call (W2.20). */
export function HomeOutParts({
  entry,
  held,
  value,
  setValue,
}: {
  entry: Inside;
  held: HomeGateHeld;
  value: { peopleCountOut: number; goods: boolean; passId: string; calledWho: string; what: string };
  setValue: (v: { peopleCountOut: number; goods: boolean; passId: string; calledWho: string; what: string }) => void;
}) {
  const goodsPasses = held.passes.filter((p) => p.kind === 'goods_out' && p.unitLabel === entry.unitLabel && p.status === 'active');
  return (
    <div className="field" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span className="muted small">
        Unit {entry.unitLabel} · {entry.peopleCount} came in at {hhmm(entry.inAt)}
      </span>
      <label className="field">
        <span className="label">People going out</span>
        <input
          className="input"
          type="number"
          min={0}
          max={60}
          value={value.peopleCountOut}
          onChange={(e) => setValue({ ...value, peopleCountOut: Math.max(0, Number(e.target.value) || 0) })}
          style={{ maxWidth: 100 }}
        />
      </label>
      {value.peopleCountOut !== entry.peopleCount && (
        <Chip tone="warn">Differs from the {entry.peopleCount} who came in: it is flagged</Chip>
      )}
      <label className="row small" style={{ gap: 6 }}>
        <input type="checkbox" checked={value.goods} onChange={(e) => setValue({ ...value, goods: e.target.checked })} />
        Taking goods out (lorry, mover, large item)
      </label>
      {value.goods && (
        <>
          <label className="field">
            <span className="label">Goods-out pass</span>
            <select className="select" value={value.passId} onChange={(e) => setValue({ ...value, passId: e.target.value })}>
              <option value="">No pass: I called the office or resident</option>
              {goodsPasses.map((p) => (
                <option key={p.passId} value={p.passId}>
                  {p.guestName} · until {hhmm(p.validTo)}
                </option>
              ))}
            </select>
          </label>
          {!value.passId && (
            <input
              className="input"
              placeholder="Whom you called and what they said"
              value={value.calledWho}
              onChange={(e) => setValue({ ...value, calledWho: e.target.value })}
            />
          )}
          <input
            className="input"
            placeholder="What is going out"
            value={value.what}
            onChange={(e) => setValue({ ...value, what: e.target.value })}
          />
        </>
      )}
    </div>
  );
}

export const homeOutBody = (v: { peopleCountOut: number; goods: boolean; passId: string; calledWho: string; what: string }) => ({
  peopleCountOut: v.peopleCountOut,
  goodsOut: v.goods ? { passId: v.passId || null, calledWho: v.passId ? null : v.calledWho.trim() || null, what: v.what.trim() } : null,
});

/** Builds the gate entry's home part from the draft and the parts (03 GateHomeInput). */
export function homeInput(d: HomeDraft, p: HomeParts, idName: string) {
  return {
    unitLabel: d.unitLabel,
    passId: d.passId,
    requestId: p.requestId,
    answer: p.residentAtGate ? ('resident_at_gate' as const) : d.passId ? null : p.answer,
    receivedByResident: p.residentAtGate,
    peopleCount: p.peopleCount,
    companions: p.companions.map((c) => ({
      name: c.name.trim(),
      idKind: c.idKind,
      idLast4: c.idKind === 'child_under_adult' ? null : c.idLast4.replace(/[^A-Za-z0-9]/g, '').slice(-4),
    })),
    timeAllowedMin: d.timeAllowedMin,
    visitKind: d.visitKind,
    qr: d.qr,
    passNameMatches: d.guestName && idName ? gateKit.namesMatch(d.guestName, idName) : null,
    handlingMs: Date.now() - d.startedAt,
    callback: d.visitKind === 'contractor' && p.callback && p.callback.answer.trim().length >= 2 ? p.callback : null,
    unsure: d.unsure,
  };
}
