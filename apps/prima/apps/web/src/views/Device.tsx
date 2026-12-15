import { useEffect, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import { Chip, ErrorNotice, Loading, hhmm, useAction, useLoad } from '../ui';
import type { FaceCapture, ProofInput } from '@prima/core';
import { demoPin, jaOwns } from '@prima/core';
import { EvidenceCamera } from './Camera';
import { LeaveForm } from './Leave';
import { ProofPicker } from './Proof';
import { ScanBox } from './ScanBox';
import { TagStep, type TagPoint } from './TagRead';
import { PatrolRound } from './PatrolRound';
import type { CheckpointTagRead } from '@prima/core';
import type { ItemDevicePending } from '../api/types';
import { FLAG_LABEL, SHIFT_STATE } from './shared';
import { DeviceDispatch, DeviceInbox } from './SiteDispatch';
import { ShiftBrief } from './ShiftBrief';
import { DutyHome, GateInForm, GateOutForm, PaperLogForm, PostLogForm, TaskDoForm } from './DutyDevice';
import { HomeEmergencyForm, HomeGateStart, HomeInsideCheckForm, HomeRefuseForm, type HomeDraft } from './PrimaHomeGate';
import { HomeParcelDesk, type ParcelMode } from './PrimaHomeParcels';
import { HomeEstateDesk, type EstateMode } from './PrimaHomeEstate';
import { DuressPinForm, HomePanicSteps } from './PrimaHomePanic';
import type { HomeGateHeld } from '../duty/offline';
import type { GateRefusalReason, GateVisitKind } from '@prima/core';

type Mode = 'home' | 'in' | 'out' | 'scan' | 'report' | 'leave' | 'items';
type FaceTest = 'match' | 'nomatch' | 'photo';

/**
 * The face engine is not chosen yet (open item), so the test version simulates its answer.
 * Outside the test version no score is sent and the record is flagged for the supervisor.
 */
function captureFace(test: FaceTest): FaceCapture | null {
  if (api.mode !== 'demo') return null;
  if (test === 'nomatch') return { score: 0.42, live: true };
  if (test === 'photo') return { score: 0.91, live: false };
  return { score: 0.94, live: true };
}

function FaceScan({ value, onChange }: { value: FaceTest; onChange: (v: FaceTest) => void }) {
  return (
    <div className="field">
      <span className="label">Face</span>
      <div className="face-frame" aria-hidden="true">
        <svg viewBox="0 0 120 140">
          <ellipse cx="60" cy="68" rx="38" ry="50" />
          <path d="M8 26V8h18M94 8h18v18M112 114v18H94M26 132H8v-18" />
        </svg>
      </div>
      <span className="muted small" style={{ textAlign: 'center' }}>
        Look at the camera. The picture is checked against your enrolled face.
      </span>
      {api.mode === 'demo' ? (
        <>
          <span className="label">Test only: what the camera sees</span>
          <div className="seg" style={{ alignSelf: 'flex-start' }}>
            <button aria-pressed={value === 'match'} onClick={() => onChange('match')}>
              The right guard
            </button>
            <button aria-pressed={value === 'nomatch'} onClick={() => onChange('nomatch')}>
              Someone else
            </button>
            <button aria-pressed={value === 'photo'} onClick={() => onChange('photo')}>
              A photo held up
            </button>
          </div>
        </>
      ) : (
        <div className="notice" data-tone="warn">
          The face engine is not connected in this build yet, so every record is marked for the supervisor to confirm.
        </div>
      )}
    </div>
  );
}

/**
 * Shared phone or tablet kept at the guard post (W7). Guards and supervisors clock in and
 * out by face (Fauzan, 24 Oct 2026), reading the clock point's tag where the site has one. Patrols are recorded by
 * reading each checkpoint's NFC tag or QR code, with the staff number and PIN (Fauzan, 9 Dec 2026).
 */
export function Device() {
  const { me } = useApp();
  const siteId = me.user.siteIds[0];
  const site = useLoad(() => api.site(siteId), [siteId]);
  const [mode, setMode] = useState<Mode>('home');
  const [dispatchId, setDispatchId] = useState<string | null>(null);
  const [duty, setDuty] = useState<
    | { view: 'gate' | 'paper' }
    | { view: 'log'; preset?: string }
    | { view: 'out'; id: string; label: string; home?: { entry: HomeGateHeld['stillInside'][number]; held: HomeGateHeld } }
    | { view: 'task'; task: Parameters<typeof TaskDoForm>[0]['task'] }
    | { view: 'homeStart'; kind: GateVisitKind; held: HomeGateHeld; offline: boolean }
    | { view: 'homeIn'; draft: HomeDraft }
    | {
        view: 'homeRefuse';
        draft: HomeDraft;
        reason: GateRefusalReason;
        visitor?: Parameters<typeof HomeRefuseForm>[0]['visitor'];
        requestId?: string | null;
      }
    | { view: 'homeEmergency'; held: HomeGateHeld }
    | { view: 'homeCheck'; entry: HomeGateHeld['stillInside'][number] }
    | { view: 'homeParcel'; mode: ParcelMode; held: HomeGateHeld }
    | { view: 'homeEstate'; mode: EstateMode; held: HomeGateHeld }
    | { view: 'homePanic'; panic: HomeGateHeld['panics'][number] }
    | { view: 'homeDuress' }
    | null
  >(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(t);
  }, []);
  const myt = new Date(now.getTime() + 8 * 3_600_000);
  const clock = `${String(myt.getUTCHours()).padStart(2, '0')}:${String(myt.getUTCMinutes()).padStart(2, '0')}`;

  if (site.error)
    return (
      <div className="page">
        <ErrorNotice error={site.error} />
      </div>
    );
  if (!site.data)
    return (
      <div className="page">
        <Loading what="site" />
      </div>
    );
  const s = site.data.site;

  return (
    <div className="page">
      <div className="device">
        <div className="device-site">
          <div className="label">{s.code}</div>
          <h1>{s.name}</h1>
          <div className="device-clock">{clock}</div>
        </div>
        {/* Messages from CMS stay on top of every screen until taken (Fauzan, 6 Nov 2026). */}
        {!dispatchId && <DeviceInbox site={s} onOpen={(m) => setDispatchId(m.id)} />}
        {dispatchId && <DeviceDispatch id={dispatchId} site={s} onDone={() => setDispatchId(null)} />}
        {!dispatchId && duty?.view === 'gate' && <GateInForm site={s} onDone={() => setDuty(null)} />}
        {!dispatchId && duty?.view === 'log' && <PostLogForm site={s} preset={duty.preset} onDone={() => setDuty(null)} />}
        {!dispatchId && duty?.view === 'paper' && <PaperLogForm site={s} onDone={() => setDuty(null)} />}
        {!dispatchId && duty?.view === 'task' && <TaskDoForm site={s} task={duty.task} onDone={() => setDuty(null)} />}
        {!dispatchId && duty?.view === 'out' && (
          <GateOutForm id={duty.id} label={duty.label} home={duty.home} onDone={() => setDuty(null)} />
        )}
        {!dispatchId && duty?.view === 'homeStart' && (
          <HomeGateStart
            kind={duty.kind}
            held={duty.held}
            offline={duty.offline}
            onGo={(draft) => setDuty({ view: 'homeIn', draft })}
            onRefuse={(draft, reason) => setDuty({ view: 'homeRefuse', draft, reason })}
            onBack={() => setDuty(null)}
          />
        )}
        {!dispatchId && duty?.view === 'homeIn' && (
          <GateInForm
            site={s}
            home={duty.draft}
            onRefuse={(reason, visitor, requestId) => setDuty({ view: 'homeRefuse', draft: duty.draft, reason, visitor, requestId })}
            onDone={() => setDuty(null)}
          />
        )}
        {!dispatchId && duty?.view === 'homeRefuse' && (
          <HomeRefuseForm
            draft={duty.draft}
            reason={duty.reason}
            visitor={duty.visitor}
            requestId={duty.requestId}
            onDone={() => setDuty(null)}
          />
        )}
        {!dispatchId && duty?.view === 'homeEmergency' && <HomeEmergencyForm held={duty.held} onDone={() => setDuty(null)} />}
        {!dispatchId && duty?.view === 'homeCheck' && <HomeInsideCheckForm entry={duty.entry} onDone={() => setDuty(null)} />}
        {!dispatchId && duty?.view === 'homeParcel' && <HomeParcelDesk mode={duty.mode} held={duty.held} onDone={() => setDuty(null)} />}
        {!dispatchId && duty?.view === 'homeEstate' && (
          <HomeEstateDesk mode={duty.mode} held={duty.held} site={s} onDone={() => setDuty(null)} />
        )}
        {!dispatchId && duty?.view === 'homePanic' && <HomePanicSteps panic={duty.panic} site={s} onDone={() => setDuty(null)} />}
        {!dispatchId && duty?.view === 'homeDuress' && <DuressPinForm onDone={() => setDuty(null)} />}
        {!dispatchId && !duty && mode === 'home' && (
          <>
            {/* Shift start brief (idea 5, 12 Dec 2026): read only; Dibaca only after a recent change. */}
            <ShiftBrief onRead={(text) => setDuty({ view: 'log', preset: text })} />
            {/* One-stop guard duty device (Fauzan, 6 Nov 2026): gate and post log first. */}
            <DutyHome
              site={s}
              onGate={() => setDuty({ view: 'gate' })}
              onLog={() => setDuty({ view: 'log' })}
              onPaper={() => setDuty({ view: 'paper' })}
              onTask={(task) => setDuty({ view: 'task', task })}
              onOut={(id, label) => setDuty({ view: 'out', id, label })}
              onHome={{
                start: (kind, held, offline) => setDuty({ view: 'homeStart', kind, held, offline }),
                emergency: (held) => setDuty({ view: 'homeEmergency', held }),
                out: (entry, held) =>
                  setDuty({ view: 'out', id: entry.id, label: entry.visitorName ?? entry.plate ?? entry.ref, home: { entry, held } }),
                check: (entry) => setDuty({ view: 'homeCheck', entry }),
                parcel: (mode, held) => setDuty({ view: 'homeParcel', mode, held }),
                estate: (mode, held) => setDuty({ view: 'homeEstate', mode, held }),
                panic: (panic) => setDuty({ view: 'homePanic', panic }),
                duress: () => setDuty({ view: 'homeDuress' }),
              }}
            />
            <div className="big-actions">
              <button className="btn btn-primary" onClick={() => setMode('in')}>
                Clock in
              </button>
              <button className="btn" onClick={() => setMode('out')}>
                Clock out
              </button>
              <button className="btn" onClick={() => setMode('scan')}>
                Patrol round
              </button>
              {/* Incidents are reported in the JA Group app while it owns them (rule SYS-JA-OWNS). */}
              {!jaOwns('incidents') && (
                <button className="btn" onClick={() => setMode('report')}>
                  Report incident
                </button>
              )}
              <button className="btn" onClick={() => setMode('leave')}>
                Leave or absence reason
              </button>
              <button className="btn" onClick={() => setMode('items')}>
                Confirm items I received
              </button>
            </div>
            <Sos siteId={s.id} companyId={s.companyId} />
            <section className="panel">
              <div className="panel-head">
                <h3>Today at this post</h3>
                {api.mode === 'demo' && <span className="muted small">Patrol PINs shown in the test version only</span>}
              </div>
              <div className="list">
                {site.data.shifts.map((sh) => (
                  <div key={sh.id} className="list-item">
                    <div>
                      <div style={{ fontWeight: 600 }}>{sh.personName ?? 'Unfilled'}</div>
                      <div className="muted small mono">
                        {sh.staffNo ?? ''} · {hhmm(sh.start)}–{hhmm(sh.end)}
                        {api.mode === 'demo' && sh.staffNo ? ` · patrol PIN ${demoPin(sh.staffNo)}` : ''}
                      </div>
                    </div>
                    <Chip tone={SHIFT_STATE[sh.state].tone}>{SHIFT_STATE[sh.state].label}</Chip>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
        {!dispatchId && !duty && mode === 'leave' && <DeviceLeave onDone={() => setMode('home')} />}
        {!dispatchId && !duty && mode === 'items' && <DeviceItems onDone={() => setMode('home')} />}
        {!dispatchId && !duty && mode === 'scan' && (
          <PatrolRound site={s} points={site.data.checkpoints.map((c) => c.checkpoint)} onDone={() => setMode('home')} />
        )}
        {!dispatchId && !duty && mode !== 'home' && mode !== 'leave' && mode !== 'items' && mode !== 'scan' && (
          <Flow mode={mode} site={s} checkpoints={site.data.checkpoints.map((c) => c.checkpoint)} onDone={() => setMode('home')} />
        )}
      </div>
    </div>
  );
}

function Sos({ siteId, companyId }: { siteId: string; companyId: string }) {
  const [confirm, setConfirm] = useState(false);
  const act = useAction();
  if (!confirm) {
    return (
      <button className="sos" onClick={() => setConfirm(true)}>
        SOS
      </button>
    );
  }
  return (
    <div className="notice" data-tone="crit">
      <p style={{ marginBottom: 8 }}>
        Send an SOS? A P1 case opens at once on the supervisor's and the company's screens. Phone your supervisor as well.
      </p>
      <div className="row">
        <button
          className="btn btn-danger"
          disabled={act.busy}
          onClick={async () => {
            const r = await act.run(
              () =>
                api.raiseCase({
                  companyId,
                  siteId,
                  type: 'SOS',
                  severity: 'P1',
                  title: 'SOS from site device',
                  description: 'SOS pressed on the shared site device.',
                }),
              (c) => `SOS case ${c.ref} opened as P1. Phone your supervisor now.`,
            );
            if (r) setConfirm(false);
          }}
        >
          Send SOS
        </button>
        <button className="btn" onClick={() => setConfirm(false)}>
          Close
        </button>
      </div>
      <ErrorNotice error={act.error} />
    </div>
  );
}

function Flow({
  mode,
  site,
  checkpoints,
  onDone,
}: {
  mode: Exclude<Mode, 'home' | 'leave' | 'items' | 'scan'>;
  site: {
    id: string;
    code: string;
    companyId: string;
    lat: number;
    lng: number;
    geofenceM: number;
  };
  checkpoints: TagPoint[];
  onDone: () => void;
}) {
  const clockPoints = checkpoints.filter((c) => c.clockPoint);
  const [tagRead, setTagRead] = useState<CheckpointTagRead | null>(null);
  const [staffNo, setStaffNo] = useState('');
  const [faceTest, setFaceTest] = useState<FaceTest>('match');
  const [where, setWhere] = useState<'site' | 'away' | 'gps'>(api.mode === 'demo' ? 'site' : 'gps');
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [proof, setProof] = useState<ProofInput[]>([]);
  const [reported, setReported] = useState<{ id: string; ref: string; photos: number } | null>(null);
  const [result, setResult] = useState<{
    tone: 'ok' | 'warn';
    text: string;
  } | null>(null);
  const act = useAction();

  const locate = (): Promise<{ lat: number | null; lng: number | null }> => {
    if (where === 'site')
      return Promise.resolve({
        lat: site.lat + 0.0002,
        lng: site.lng - 0.0001,
      });
    if (where === 'away') return Promise.resolve({ lat: site.lat + 0.012, lng: site.lng + 0.004 });
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve({ lat: null, lng: null });
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        () => resolve({ lat: null, lng: null }),
        { enableHighAccuracy: true, timeout: 8000 },
      );
    });
  };

  const submit = async () => {
    if (mode === 'in') {
      const loc = await locate();
      const r = await act.run(() => api.clockIn({ staffNo, face: captureFace(faceTest), ...loc, tag: tagRead }));
      if (r) {
        const flags = r.attendance.flags;
        setResult({
          tone: flags.length || r.caseRef || r.identityCaseRef ? 'warn' : 'ok',
          text: `${r.person.name} clocked in at ${hhmm(r.attendance.clockIn)}.${flags.length ? ` Noted: ${flags.map((f) => FLAG_LABEL[f]).join(', ')}.` : ''}${r.identityCaseRef ? ` Your supervisor will confirm it is you (${r.identityCaseRef}).` : ''}${r.caseRef ? ` The supervisor has been asked to check your papers (${r.caseRef}).` : ''}`,
        });
      }
    } else if (mode === 'out') {
      const r = await act.run(() => api.clockOut({ staffNo, face: captureFace(faceTest), tag: tagRead }));
      if (r) {
        const flags = r.outFlags;
        setResult({
          tone: flags.length || r.identityCaseRef ? 'warn' : 'ok',
          text: `${r.person.name} clocked out at ${hhmm(r.attendance.clockOut)}.${flags.length ? ` Noted: ${flags.map((f) => FLAG_LABEL[f]).join(', ')}.` : ''}${r.identityCaseRef ? ` Your supervisor will confirm it is you (${r.identityCaseRef}).` : ''}`,
        });
      }
    } else {
      const r = await act.run(() =>
        api.raiseCase({
          companyId: site.companyId,
          siteId: site.id,
          type: 'INCIDENT',
          severity: 'P3',
          title,
          description: desc,
          reporter: { staffNo, face: captureFace(faceTest) },
          proof,
        }),
      );
      if (r) setReported({ id: r.id, ref: r.ref, photos: proof.length });
    }
  };

  // The report goes with its proof; afterwards the guard may add more photos of the scene (Fauzan, 25 Oct 2026).
  if (reported) {
    return (
      <section className="panel">
        <div className="panel-head">
          <h2>Photos for {reported.ref}</h2>
        </div>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="notice" data-tone="ok">
            Report {reported.ref} sent to your supervisor with its proof. Add more photos of the scene if needed. Each photo is stamped with
            the time and this phone's location.
          </div>
          {reported.photos > 0 && (
            <Chip tone="ok">
              {reported.photos} photo{reported.photos === 1 ? '' : 's'} sent
            </Chip>
          )}
          <EvidenceCamera
            site={site}
            refText={reported.ref}
            onSend={async (p) => {
              const r = await api.addCasePhoto(reported.id, { ...p, caption: p.caption || title });
              setReported((x) => (x ? { ...x, photos: x.photos + 1 } : x));
              return r;
            }}
          />
          <div>
            <button className="btn btn-primary" onClick={onDone}>
              Done
            </button>
          </div>
        </div>
      </section>
    );
  }

  const titleText = {
    in: 'Clock in',
    out: 'Clock out',
    report: 'Report incident',
  }[mode];

  if (result) {
    return (
      <div className="device">
        <div className="notice" data-tone={result.tone}>
          {result.text}
        </div>
        <button className="btn btn-primary" onClick={onDone}>
          Done
        </button>
      </div>
    );
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{titleText}</h2>
        <button className="btn btn-ghost" onClick={onDone}>
          Back
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="field">
          <label className="label" htmlFor="dev-staff">
            Staff number
          </label>
          <input
            id="dev-staff"
            className="input mono"
            value={staffNo}
            onChange={(e) => setStaffNo(e.target.value.toUpperCase())}
            placeholder="e.g. SASA0002"
            autoComplete="off"
          />
        </div>
        {(mode === 'in' || mode === 'out' || mode === 'report') && <FaceScan value={faceTest} onChange={setFaceTest} />}
        {mode === 'in' && (
          <>
            <div className="field">
              <span className="label">Location</span>
              {api.mode === 'demo' ? (
                <div className="seg">
                  <button aria-pressed={where === 'site'} onClick={() => setWhere('site')}>
                    At the site (test)
                  </button>
                  <button aria-pressed={where === 'away'} onClick={() => setWhere('away')}>
                    1 km away (test)
                  </button>
                </div>
              ) : (
                <span className="muted small">Taken from the device GPS when you press Clock in. Allowed within {site.geofenceM} m.</span>
              )}
            </div>
          </>
        )}
        {(mode === 'in' || mode === 'out') &&
          clockPoints.length > 0 &&
          (tagRead ? (
            <div className="notice" data-tone="ok">
              Tag read ({tagRead.method}).{' '}
              <button className="btn btn-sm btn-ghost" onClick={() => setTagRead(null)}>
                Read again
              </button>
            </div>
          ) : (
            <TagStep points={clockPoints} purpose="clock" site={site} onRead={setTagRead} />
          ))}
        {mode === 'report' && (
          <>
            <div className="field">
              <label className="label" htmlFor="dev-title">
                What happened
              </label>
              <input
                id="dev-title"
                className="input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Gate barrier broken"
              />
            </div>
            <div className="field">
              <label className="label" htmlFor="dev-desc">
                Details
              </label>
              <textarea id="dev-desc" className="textarea" value={desc} onChange={(e) => setDesc(e.target.value)} />
            </div>
            <ProofPicker site={site} refText={`${site.code} report`} items={proof} onChange={setProof} required />
          </>
        )}
        <ErrorNotice error={act.error} />
        <button
          className="btn btn-primary"
          disabled={
            act.busy ||
            !staffNo ||
            ((mode === 'in' || mode === 'out') && clockPoints.length > 0 && !tagRead) ||
            (mode === 'report' && (!title.trim() || !proof.length))
          }
          onClick={submit}
        >
          {mode === 'in' || mode === 'out' ? `Scan face and ${titleText.toLowerCase()}` : titleText}
        </button>
        {(mode === 'in' || mode === 'out') && (
          <span className="muted small">
            Late, away from site and a face that does not match are recorded for the supervisor to confirm. The app never refuses a guard
            who is at the post.
          </span>
        )}
      </div>
    </section>
  );
}

/** A guard asks for leave or gives the reason for an absence on the site device, with staff number and face scan. */
function DeviceLeave({ onDone }: { onDone: () => void }) {
  const [staffNo, setStaffNo] = useState('');
  const [faceTest, setFaceTest] = useState<FaceTest>('match');
  return (
    <section className="panel" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="panel-head" style={{ padding: 0 }}>
        <h2>Leave or absence reason</h2>
        <button className="btn btn-sm" onClick={onDone}>
          Back
        </button>
      </div>
      <label className="field">
        <span className="label">Staff number</span>
        <input
          className="input mono"
          value={staffNo}
          onChange={(e) => setStaffNo(e.target.value.toUpperCase())}
          aria-label="Staff number"
        />
      </label>
      <FaceScan value={faceTest} onChange={setFaceTest} />
      <LeaveForm key={staffNo} staffNo={staffNo || undefined} face={() => captureFace(faceTest)} onDone={onDone} />
    </section>
  );
}

/**
 * Confirm items on the post's shared device (Fauzan, 6 Nov 2026): the guard types their staff number and looks at the
 * camera; only after the face check passes are their waiting items shown, and each one is confirmed by scanning its
 * label or tag. Nobody can confirm an item handed to another guard.
 */
function DeviceItems({ onDone }: { onDone: () => void }) {
  const a = useAction();
  const [staffNo, setStaffNo] = useState('');
  const [faceTest, setFaceTest] = useState<FaceTest>('match');
  const [face, setFace] = useState<FaceCapture | null>(null);
  const [list, setList] = useState<ItemDevicePending | null>(null);
  const check = async () => {
    const f = captureFace(faceTest);
    const r = await a.run(() => api.itemDevicePending(staffNo, f));
    if (r) {
      setFace(f);
      setList(r);
    }
  };
  const confirm = async (label: string) => {
    const r = await a.run(
      () =>
        api.itemAct(`dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`, {
          kind: 'device.confirm',
          staffNo,
          face,
          label,
        }),
      'Confirmed. Thank you.',
    );
    if (r) setList(await api.itemDevicePending(staffNo, face).catch(() => list));
  };
  return (
    <section className="panel" style={{ display: 'grid', gap: 10 }}>
      <div className="panel-head">
        <h3>Confirm items I received</h3>
        <button
          className="btn btn-sm"
          onClick={() => {
            setList(null);
            setFace(null);
            onDone();
          }}
        >
          Done
        </button>
      </div>
      {!list ? (
        <>
          <label className="field">
            <span className="label">Staff number</span>
            <input
              className="input mono"
              value={staffNo}
              onChange={(e) => setStaffNo(e.target.value.toUpperCase())}
              autoComplete="off"
              maxLength={30}
            />
          </label>
          <FaceScan value={faceTest} onChange={setFaceTest} />
          <button className="btn btn-primary" disabled={a.busy || !staffNo.trim()} onClick={check}>
            Check my face
          </button>
        </>
      ) : (
        <>
          <div>
            Hello {list.firstName} ({list.staffNo}). {list.waiting.length ? 'Scan each item you received:' : 'Nothing is waiting for you.'}
          </div>
          <div className="list">
            {list.waiting.map((w) => (
              <div key={w.label} className="list-item">
                <div>
                  <strong>{w.sku}</strong>
                  <div className="muted small mono">{w.label}</div>
                </div>
                <Chip tone="warn">Waiting</Chip>
              </div>
            ))}
          </div>
          {list.waiting.length > 0 && <ScanBox label="Scan the item" button="Confirm" busy={a.busy} onScan={confirm} autoFocus />}
          <span className="muted small">If something is wrong or missing, do not confirm it. Tell your supervisor.</span>
        </>
      )}
      <ErrorNotice error={a.error} />
    </section>
  );
}
