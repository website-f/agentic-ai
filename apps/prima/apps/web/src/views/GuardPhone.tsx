import '../guard-phone.css';
import { savedLang } from '../lang-saved';
import { useCallback, useEffect, useRef, useState } from 'react';
import { demoPin } from '@prima/core';
import { ApiError, guardPhone } from '../api';
import type { GuardDuty, GuardMyDuties, GuardMyLeave, GuardPhoneMe, GuardPhoneStatus } from '../api/guard-phone';
import { LeaveForm } from './Leave';
import { hhmm } from '../ui';
import { gps } from './Camera';
import { FaceCapture, FaceChallengeCapture } from './FaceCheck';
import { beatDue, enrolLinkParts, freshFix, isNativeApp, openAppSettings, watchOnDuty, type NativeFix } from '../native-guard';

declare const __DEMO__: boolean;

/** One language at a time (phone review, 28 Nov 2026): Bahasa Melayu unless the person chose English. */
const L = (ms: string, en: string) => (savedLang() === 'en' ? en : ms);

/**
 * The guard's own phone (third audit item 2, Fauzan 5 Nov 2026): enrol with the office code, register the face, sign
 * in with face plus PIN, then the duty screen with a big SOS button. The phone sends a heartbeat every minute while
 * this screen is open; location goes only on duty. Opened at #guard-phone (the office link).
 */
export function GuardPhoneApp({ onLeave }: { onLeave: () => void }) {
  const [step, setStep] = useState<'enrol' | 'status' | 'duty'>(() =>
    guardPhone.device() ? (guardPhone.signedIn() ? 'duty' : 'status') : 'enrol',
  );
  // Figma v2 (Fauzan, 2 Dec 2026, "Use this"): iPhone style, one job per screen, the main button where the thumb is.
  return (
    <div className="gp">
      <div className="gp-screen">
        <div className="gp-top">
          <div className="gp-brand">
            <div className="gp-mark">P</div>
            <div>
              <div className="gp-brand-name">Prima Secure</div>
              <div className="gp-brand-sub">{L('Telefon pengawal', 'Guard phone')}</div>
            </div>
          </div>
        </div>
        {step === 'enrol' && <Enrol onDone={() => setStep('status')} />}
        {step === 'status' && <SignIn onSignedIn={() => setStep('duty')} onForget={() => setStep('enrol')} />}
        {step === 'duty' && <Duty onSignedOut={() => setStep(guardPhone.device() ? 'status' : 'enrol')} />}
        {/* Not on a guard's phone once it is enrolled (screen review, 1 Dec 2026). */}
        {!isNativeApp() && step === 'enrol' && (
          <button className="gp-link gp-foot" onClick={onLeave}>
            Office staff sign-in
          </button>
        )}
      </div>
    </div>
  );
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** The link from the office carries the guard, the phone and the code: #guard-phone?u=…&p=…&c=… */
function linkParams(): { userId: string; phoneId: string; code: string } {
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  return { userId: q.get('u') ?? '', phoneId: q.get('p') ?? '', code: q.get('c') ?? '' };
}

const ICON: Record<string, string> = {
  qr: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM21 14v.01M14 21h.01M17.5 21H21v-3.5',
  face: 'M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 16c1.5 1 3.5 1 5 0',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  del: 'M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1zM12 9l6 6M18 9l-6 6',
  loc: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  bat: 'M2 7h17v10H2zM22 11v2M5 10h9v4H5z',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4.4 3.6-8 8-8s8 3.6 8 8',
};
function Icon({ name, size = 22 }: { name: keyof typeof ICON; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICON[name]} />
    </svg>
  );
}

/** Step bar for the first-time path: 1 code, 2 name, 3 PIN, 4 face. */
function Steps({ at }: { at: 1 | 2 | 3 | 4 }) {
  return (
    <div className="gp-steps">
      <div className="gp-steps-label">{L(`Langkah ${at} daripada 4`, `Step ${at} of 4`)}</div>
      <div className="gp-steps-bars">
        {[1, 2, 3, 4].map((n) => (
          <span key={n} data-on={n <= at ? '' : undefined} />
        ))}
      </div>
    </div>
  );
}

function Hero({ icon, title, sub }: { icon: keyof typeof ICON; title: string; sub?: string }) {
  return (
    <div className="gp-hero">
      <div className="gp-orb">
        <Icon name={icon} size={40} />
      </div>
      <h1>{title}</h1>
      {sub && <p>{sub}</p>}
    </div>
  );
}

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;
function qrDetector(): DetectorCtor | null {
  return (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector ?? null;
}

/** Reads the office QR code with the phone's back camera, where the browser can read codes (Android Chrome, the app). */
function QrReader({ onRead, onFail }: { onRead: (text: string) => void; onFail: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const cb = useRef({ onRead, onFail });
  cb.current = { onRead, onFail };
  useEffect(() => {
    const Ctor = qrDetector();
    if (!Ctor) return cb.current.onFail();
    let stream: MediaStream | null = null;
    let stop = false;
    const det = new Ctor({ formats: ['qr_code'] });
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (stop || !video.current) return stream.getTracks().forEach((t) => t.stop());
        video.current.srcObject = stream;
        await video.current.play();
        while (!stop) {
          const found = await det.detect(video.current).catch(() => []);
          const hit = found.map((f) => f.rawValue).find((v) => enrolLinkParts(v));
          if (hit) return cb.current.onRead(hit);
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        if (!stop) cb.current.onFail();
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return (
    <div className="gp-qr">
      <video ref={video} muted playsInline />
      <div className="gp-qr-frame" />
    </div>
  );
}

function Enrol({ onDone }: { onDone: () => void }) {
  const [link, setLink] = useState(linkParams);
  const [code, setCode] = useState(link.code);
  const [staffNo, setStaffNo] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [demoName, setDemoName] = useState<string | null>(null);
  const [scan, setScan] = useState(false);
  const [noCamera, setNoCamera] = useState(false);
  const [paste, setPaste] = useState(false);
  const ready = !!link.userId && !!link.phoneId;
  const take = (text: string) => {
    const parts = enrolLinkParts(text);
    if (parts) {
      setLink(parts);
      setCode(parts.code);
      setErr(null);
      setScan(false);
    } else setErr(text.trim() ? L('Ini bukan kod pendaftaran daripada pejabat.', 'That is not the enrolment code from the office.') : null);
  };
  if (!ready)
    return (
      <div className="gp-body">
        <Steps at={1} />
        <Hero
          icon="qr"
          title={L('Daftar telefon ini', 'Enrol this phone')}
          sub={L(
            'Imbas kod QR yang ditunjuk oleh pejabat syarikat. Sekali sahaja.',
            'Scan the QR code the company office shows you. Once only.',
          )}
        />
        {scan && (
          <QrReader
            onRead={take}
            onFail={() => {
              setScan(false);
              setNoCamera(true);
            }}
          />
        )}
        {noCamera && (
          <div className="gp-note">
            {L(
              'Telefon ini tidak boleh membaca kod di sini. Buka kamera telefon dan halakan ke kod QR: pautan akan membuka skrin ini. Atau tampal pautan di bawah.',
              'This phone cannot read the code here. Open the phone camera and point it at the QR code: the link opens this screen. Or paste the link below.',
            )}
          </div>
        )}
        {paste && (
          <input
            id="gp-link"
            className="gp-input"
            aria-label={L('Pautan daripada pejabat', 'Link from the office')}
            autoComplete="off"
            placeholder={L('Tampal pautan daripada pejabat', 'Paste the link from the office')}
            onChange={(e) => take(e.target.value)}
          />
        )}
        {demoName && <div className="gp-note">Test version: code issued by the company office for {demoName}.</div>}
        {err && <div className="gp-error">{err}</div>}
        <div className="gp-actions">
          {guardPhone.demoCode && (
            <button
              className="gp-link"
              onClick={() =>
                guardPhone.demoCode!().then(
                  (c) => {
                    setLink({ userId: c.userId, phoneId: c.phoneId, code: c.code });
                    setCode(c.code);
                    setStaffNo(c.staffNo);
                    setDemoName(c.name);
                  },
                  (e) => setErr(errText(e)),
                )
              }
            >
              Test version: get a code from the company office
            </button>
          )}
          <button className="gp-btn gp-primary" onClick={() => (qrDetector() ? setScan((v) => !v) : setNoCamera(true))}>
            <Icon name="qr" /> {scan ? L('Tutup kamera', 'Close camera') : L('Imbas kod QR', 'Scan QR code')}
          </button>
          {!paste && (
            <button className="gp-link" onClick={() => setPaste(true)}>
              {L('Tampal pautan sendiri', 'Paste the link myself')}
            </button>
          )}
        </div>
      </div>
    );
  return (
    <div className="gp-body">
      <Steps at={1} />
      <Hero
        icon="user"
        title={L('Siapa anda?', 'Who are you?')}
        sub={L('Kod daripada pejabat sudah diisi. Taip nombor pekerja anda.', 'The office code is filled in. Type your staff number.')}
      />
      {demoName && <div className="gp-note">Test version: code issued by the company office for {demoName}.</div>}
      <div className="gp-card gp-form">
        <label className="gp-label" htmlFor="gp-staff">
          {L('No. pekerja anda', 'Your staff number')}
        </label>
        <input
          id="gp-staff"
          className="gp-input"
          value={staffNo}
          onChange={(e) => setStaffNo(e.target.value.toUpperCase())}
          maxLength={20}
          autoFocus
        />
        <label className="gp-label" htmlFor="gp-code">
          {L('Kod daripada pejabat', 'Code from the office')}
        </label>
        <input
          id="gp-code"
          className="gp-input"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          maxLength={12}
        />
      </div>
      {err && <div className="gp-error">{err}</div>}
      <div className="gp-actions">
        <button
          className="gp-btn gp-primary"
          disabled={busy || code.length < 8 || !staffNo}
          onClick={() => {
            setBusy(true);
            setErr(null);
            guardPhone
              .enrol({ ...link, code, staffNo })
              .then(() => {
                history.replaceState(null, '', '#guard-phone');
                onDone();
              })
              .catch((e) => setErr(errText(e)))
              .finally(() => setBusy(false));
          }}
        >
          {L('Daftar', 'Enrol')}
        </button>
      </div>
    </div>
  );
}

/** iPhone-style PIN entry: dots and a big keypad. A hardware keyboard works too. */
function PinPad({ value, onChange, onDone }: { value: string; onChange: (v: string) => void; onDone: () => void }) {
  const ref = useRef({ value, onChange, onDone });
  ref.current = { value, onChange, onDone };
  const press = (k: string) => {
    const { value: v, onChange: set } = ref.current;
    if (k === 'del') set(v.slice(0, -1));
    else if (v.length < 6) set(v + k);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
      else if (e.key === 'Enter' && ref.current.value.length >= 4) ref.current.onDone();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const n = Math.max(4, value.length);
  return (
    <div className="gp-pin">
      <div className="gp-dots" role="status" aria-label={L(`${value.length} angka dimasukkan`, `${value.length} digits entered`)}>
        {Array.from({ length: n }, (_, i) => (
          <span key={i} data-on={i < value.length ? '' : undefined} />
        ))}
      </div>
      <div className="gp-keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map((k, i) =>
          k === '' ? (
            <span key={i} />
          ) : (
            <button
              key={i}
              type="button"
              className={k === 'del' ? 'gp-key gp-key-del' : 'gp-key'}
              aria-label={k === 'del' ? L('Padam', 'Delete') : k}
              onClick={() => press(k)}
            >
              {k === 'del' ? <Icon name="del" size={26} /> : k}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

function SignIn({ onSignedIn, onForget }: { onSignedIn: () => void; onForget: () => void }) {
  const [st, setSt] = useState<GuardPhoneStatus | null>(null);
  const [pin, setPin] = useState('');
  // First time: confirm the name, then PIN, then face. Every day after: PIN, then face.
  const [stage, setStage] = useState<'confirm' | 'pin' | 'face'>('pin');
  // Before the first face photo the guard reads what it is for and agrees (whole-system review action 4, 13 Dec 2026).
  const [faceNoticeOk, setFaceNoticeOk] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    guardPhone.status().then(
      (s) => {
        setSt((old) => {
          if (!old && (s.face === 'none' || s.face === 'refused')) setStage('confirm');
          return s;
        });
      },
      (e) => {
        if (e instanceof ApiError && e.status === 403 && !guardPhone.device()) onForget();
        setErr(errText(e));
      },
    );
  }, [onForget]);
  useEffect(load, [load]);
  // While HR has the face to approve, look again every 30 seconds, so the guard need not close and reopen the app.
  const waiting = st?.face === 'pending';
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(load, 30_000);
    return () => window.clearInterval(t);
  }, [waiting, load]);

  const done = (p: Promise<unknown>, then: () => void) => {
    setBusy(true);
    setErr(null);
    p.then(then, (e) => setErr(errText(e))).finally(() => setBusy(false));
  };
  const firstTime = !!st && (st.face === 'none' || st.face === 'refused');
  const demo = __DEMO__ && st && (
    <div className="gp-note">Test version: this sample guard's PIN is {demoPin(st.staffNo)}. Faces always match.</div>
  );
  const errBox = err && <div className="gp-error">{err}</div>;

  if (!st)
    return (
      <div className="gp-body">
        {errBox ?? <div className="gp-muted">{L('Memuatkan…', 'Loading…')}</div>}
        <SosButton compact />
      </div>
    );

  if (st.lockedUntil)
    return (
      <div className="gp-body">
        <Hero
          icon="lock"
          title={L('Telefon dikunci', 'Phone locked')}
          sub={L(
            `Terlalu banyak cubaan salah. Cuba lagi selepas ${hhmm(st.lockedUntil)}.`,
            `Too many wrong tries. Try again after ${hhmm(st.lockedUntil)}.`,
          )}
        />
        {errBox}
        <SosButton />
      </div>
    );

  if (firstTime && stage === 'confirm')
    return (
      <div className="gp-body">
        <Steps at={2} />
        <Hero
          icon="user"
          title={L('Adakah ini anda?', 'Is this you?')}
          sub={L('Pastikan nama anda betul sebelum teruskan.', 'Make sure your name is right before you go on.')}
        />
        <div className="gp-card gp-rows">
          <div>
            <span>{L('Nama', 'Name')}</span>
            <strong>{st.name}</strong>
          </div>
          <div>
            <span>{L('No. pekerja', 'Staff number')}</span>
            <strong>{st.staffNo}</strong>
          </div>
        </div>
        {errBox}
        <div className="gp-actions">
          <button className="gp-btn gp-primary" onClick={() => setStage('pin')}>
            {L('Ya, ini saya', 'Yes, this is me')}
          </button>
          <button
            className="gp-link gp-link-crit"
            onClick={() => {
              guardPhone.forget();
              onForget();
            }}
          >
            {L('Bukan saya: daftar semula dengan pejabat', 'Not me: enrol again with the office')}
          </button>
        </div>
      </div>
    );

  if (stage === 'pin' || st.face === 'pending')
    return (
      <div className="gp-body">
        {firstTime ? <Steps at={3} /> : null}
        <div className="gp-hero gp-hero-sm">
          <div className="gp-orb gp-orb-sm">
            <Icon name="lock" size={26} />
          </div>
          <h1>
            {firstTime ? L('Masukkan PIN anda', 'Enter your PIN') : L(`Hai, ${st.name.split(' ')[0]}`, `Hi, ${st.name.split(' ')[0]}`)}
          </h1>
          <p>
            {firstTime
              ? L('PIN daripada pejabat syarikat', 'The PIN from the company office')
              : L('Masukkan PIN untuk log masuk', 'Enter your PIN to sign in')}
          </p>
        </div>
        {demo}
        {st.face === 'pending' && (
          <div className="gp-note">
            {L(
              'Muka anda menunggu kelulusan HR. Skrin ini akan dikemas kini sendiri.',
              'Your face is waiting for HR to approve it. This screen updates by itself.',
            )}
          </div>
        )}
        {errBox}
        {st.face !== 'pending' && <PinPad value={pin} onChange={setPin} onDone={() => setStage('face')} />}
        {st.face !== 'pending' && (
          <div className="gp-actions">
            <button className="gp-btn gp-primary" disabled={pin.length < 4} onClick={() => setStage('face')}>
              {L('Teruskan', 'Continue')}
            </button>
          </div>
        )}
        <SosButton compact />
      </div>
    );

  if (firstTime && !faceNoticeOk) return <FaceNotice onAgree={() => setFaceNoticeOk(true)} onBack={() => setStage('pin')} />;

  return (
    <div className="gp-body">
      {firstTime ? <Steps at={4} /> : null}
      <div className="gp-hero gp-hero-sm">
        <h1>{firstTime ? L('Daftar muka anda', 'Register your face') : L('Imbas muka', 'Face check')}</h1>
        <p>{L('Letakkan muka dalam bulatan dan pandang skrin.', 'Put your face in the circle and look at the screen.')}</p>
      </div>
      {demo}
      <div className="gp-face">
        {firstTime ? (
          <FaceCapture
            label={L('Ambil gambar muka', 'Take my face photo')}
            busy={busy || pin.length < 4}
            photoOnly={st.engine === 'server'}
            onCapture={(r) => done(guardPhone.registerFace(pin, r.photo, st.engine === 'server' ? null : r.descriptor), load)}
          />
        ) : st.engine === 'server' ? (
          <FaceChallengeCapture
            label={L('Imbas muka dan log masuk', 'Check face and sign in')}
            auto
            busy={busy || pin.length < 4}
            start={async () => {
              const c = await guardPhone.challenge();
              if (c.engine !== 'server') throw new Error('The face check uses the phone engine here.');
              return c;
            }}
            onFrames={({ token, frames }) => done(guardPhone.signIn({ pin, token, frames }), onSignedIn)}
          />
        ) : (
          <FaceCapture
            label={L('Imbas muka dan log masuk', 'Check face and sign in')}
            auto
            busy={busy || pin.length < 4}
            onCapture={(r) => done(guardPhone.signIn({ pin, descriptor: r.descriptor, live: r.live, photo: r.photo }), onSignedIn)}
          />
        )}
      </div>
      <div className="gp-note gp-note-tip">
        {firstTime
          ? L('HR akan semak gambar ini sekali.', 'HR checks this photo once.')
          : L('Tempat gelap? Naikkan kecerahan skrin.', 'Dark post? Turn the screen brightness up.')}
      </div>
      {errBox}
      <button className="gp-link" onClick={() => setStage('pin')}>
        {L('Tukar PIN yang ditaip', 'Change the PIN I typed')}
      </button>
      <SosButton compact />
    </div>
  );
}

/**
 * What the face photo is for, shown once before the first face photo (whole-system review action 4, Fauzan 13 Dec 2026;
 * Apple and Google treat a face photo as sensitive data). The legal consent stays the paper one the PDPA officer
 * collects (paper-consent.ts); this screen only tells the guard, in plain words, before the camera opens.
 */
function FaceNotice({ onAgree, onBack }: { onAgree: () => void; onBack: () => void }) {
  return (
    <div className="gp-body">
      <Steps at={4} />
      <Hero
        icon="user"
        title={L('Sebelum gambar muka anda', 'Before your face photo')}
        sub={L('Baca dahulu, kemudian tekan Setuju.', 'Read this first, then press I agree.')}
      />
      <div className="gp-card gp-rows" id="gp-face-notice">
        <div>
          <span>{L('Untuk apa', 'What it is for')}</span>
          <strong>
            {L('Hanya untuk memastikan anda yang log masuk untuk bertugas.', 'Only to check that it is you who signs in for duty.')}
          </strong>
        </div>
        <div>
          <span>{L('Siapa melihatnya', 'Who sees it')}</span>
          <strong>
            {L(
              'HR syarikat menyemak gambar ini sekali. Ia tidak dikongsi di luar syarikat.',
              'Company HR checks this photo once. It is not shared outside the company.',
            )}
          </strong>
        </div>
        <div>
          <span>{L('Berapa lama disimpan', 'How long it is kept')}</span>
          <strong>
            {L(
              'Mengikut notis privasi yang anda tandatangani dengan pegawai PDPA.',
              'As set out in the privacy notice you signed with the PDPA officer.',
            )}
          </strong>
        </div>
        <div>
          <span>{L('Ada soalan?', 'Questions?')}</span>
          <strong>
            {L(
              'Tanya pegawai PDPA atau pejabat syarikat. SOS tetap berfungsi walaupun anda belum setuju.',
              'Ask the PDPA officer or the company office. SOS still works even before you agree.',
            )}
          </strong>
        </div>
      </div>
      <div className="gp-actions">
        <button className="gp-btn gp-primary" onClick={onAgree}>
          {L('Saya setuju, ambil gambar muka', 'I agree, take my face photo')}
        </button>
        <button className="gp-link" onClick={onBack}>
          {L('Belum lagi', 'Not now')}
        </button>
      </div>
      <SosButton compact />
    </div>
  );
}

/** One press sends SOS to CMS with the location. It works without the PIN or face: the enrolled phone is enough. */
function SosButton({ onSent, compact = false }: { onSent?: () => void; compact?: boolean } = {}) {
  const [arming, setArming] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const send = async () => {
    setErr(null);
    try {
      const fix = await gps();
      const r = await guardPhone.sos(fix);
      onSent?.();
      setSent(
        r.repeated
          ? 'SOS sudah dihantar; lokasi dikemas kini. SOS already sent; location updated.'
          : 'SOS dihantar ke CMS. SOS sent to CMS. Stay safe; CMS will call you.',
      );
    } catch (e) {
      setErr(`${errText(e)} Call CMS or 999 now.`);
    }
  };
  const cancel = () => {
    setArming(false);
    if (timer.current) clearTimeout(timer.current);
  };
  return (
    <div className="gp-sos-wrap">
      <button
        className={compact ? 'gp-sos gp-sos-sm' : 'gp-sos'}
        data-arming={arming ? '' : undefined}
        aria-label="SOS: hold to send an emergency alert to CMS"
        onPointerDown={() => {
          setArming(true);
          timer.current = window.setTimeout(() => {
            setArming(false);
            void send();
          }, 1500);
        }}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onKeyDown={(e) => e.key === 'Enter' && void send()}
      >
        <span className="gp-sos-word">{arming ? L('Tahan…', 'Hold…') : 'SOS'}</span>
        <span className="gp-sos-hint">{L('Tekan dan tahan 1.5 saat', 'Press and hold for 1.5 seconds')}</span>
      </button>
      {sent && <div className="gp-ok">{sent}</div>}
      {err && <div className="gp-error">{err}</div>}
    </div>
  );
}

const LOCATION_TEXT: Record<string, string> = {
  kept: L('Lokasi dihantar', 'Location sent'),
  none: L('Tiada GPS', 'No GPS fix from the phone'),
  off_duty: L('Luar waktu tugas: lokasi tidak dihantar', 'Off duty: location not sent'),
  too_soon: L('Lokasi dihantar', 'Location sent'),
};

function Duty({ onSignedOut }: { onSignedOut: () => void }) {
  const [me, setMe] = useState<GuardPhoneMe | null>(null);
  const [beat, setBeat] = useState<{ at: string; location: string; onDuty: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [battery, setBattery] = useState<number | null>(null);
  const [confirmOut, setConfirmOut] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const load = useCallback(() => {
    guardPhone.me().then(setMe, (e) => {
      if (e instanceof ApiError && e.status === 401) onSignedOut();
      else setErr(errText(e));
    });
  }, [onSignedOut]);
  useEffect(load, [load]);

  // Heartbeat while this screen is open: every rule interval, with the location only when the phone has a fix.
  // In the Android or iPhone app a location watcher also runs with the screen locked; each of its fixes sends the
  // heartbeat when one is due, so CMS keeps seeing the guard when the phone is in a pocket.
  const lastFix = useRef<NativeFix | null>(null);
  const lastBeat = useRef<number | null>(null);
  const native = isNativeApp();
  // On duty by the last heartbeat's answer, or by the shift the server listed before the first heartbeat.
  const onDuty = beat ? beat.onDuty : !!me?.duty;
  const onDutyRef = useRef(onDuty);
  onDutyRef.current = onDuty;
  const tickRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (!me) return;
    let stop = false;
    let sending = false;
    const tick = async () => {
      if (sending) return;
      sending = true;
      lastBeat.current = Date.now();
      const recent = freshFix(lastFix.current, Date.now());
      // Off duty the phone does not read its location at all; the server would not keep it anyway.
      const fix = !onDutyRef.current
        ? { lat: null, lng: null, accuracyM: null }
        : recent
          ? { lat: recent.lat, lng: recent.lng, accuracyM: recent.accuracyM }
          : await gps();
      const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> };
      const battery = nav.getBattery ? Math.round((await nav.getBattery().catch(() => ({ level: NaN }))).level * 100) : null;
      try {
        const r = await guardPhone.heartbeat(fix, Number.isFinite(battery) ? battery : null);
        if (!stop) {
          if (Number.isFinite(battery)) setBattery(battery);
          setBeat({ at: r.session.lastSeenAt, location: r.location, onDuty: r.onDuty });
          setErr(null);
        }
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return onSignedOut();
        if (!stop) setErr(errText(e));
      } finally {
        sending = false;
      }
    };
    tickRef.current = tick;
    void tick();
    // The timer skips a beat the watcher already sent, so the two never send twice within one interval.
    const t = window.setInterval(() => {
      if (beatDue(lastBeat.current, Date.now(), me.rule.heartbeatSec)) void tick();
    }, me.rule.heartbeatSec * 1000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [me, onSignedOut]);

  // The locked-screen watcher (app only) runs only while on duty: it starts when a heartbeat says the shift has begun
  // and stops, with its notification, when a heartbeat says the shift has ended or the guard signs out. On Android the
  // app's own service sends the heartbeat itself, since the phone pauses this screen once it is locked.
  useEffect(() => {
    if (!me || !native || !onDuty) return;
    let stop = false;
    let unwatch: () => void = () => {};
    void watchOnDuty(
      (fix) => {
        lastFix.current = fix;
        if (!stop && beatDue(lastBeat.current, Date.now(), me.rule.heartbeatSec)) void tickRef.current();
      },
      (m) => !stop && setErr(m),
      { target: guardPhone.beatTarget(), intervalSec: me.rule.heartbeatSec },
    ).then((u) => (stop ? u() : (unwatch = u)));
    return () => {
      stop = true;
      lastFix.current = null;
      unwatch();
    };
  }, [me, native, onDuty]);

  if (!me)
    return (
      <div className="gp-body">
        {err ? <div className="gp-error">{err}</div> : <div className="gp-muted">{L('Memuatkan…', 'Loading…')}</div>}
        <SosButton />
      </div>
    );
  const left = me.duty ? shiftLeft(me.duty.start, me.duty.end, Date.now()) : null;
  const locBad = beat && onDuty && beat.location === 'none';
  // Leave on the guard's own phone (Fauzan, 2 Dec 2026): the heartbeat keeps running; SOS stays on the screen.
  if (leaveOpen)
    return (
      <div className="gp-body">
        <GuardLeave onClose={() => setLeaveOpen(false)} />
        <SosButton compact onSent={load} />
      </div>
    );
  return (
    <div className="gp-body">
      <div className="gp-duty-top">
        <span className="gp-chip" data-tone={onDuty ? 'ok' : 'neutral'}>
          <i />
          {onDuty ? L('Bertugas', 'On duty') : L('Luar tugas', 'Off duty')}
        </span>
        <span className="gp-muted gp-small">
          {L('Log masuk', 'Signed in')} {hhmm(me.session.startedAt)}
        </span>
      </div>
      <div className="gp-shift">
        <div className="gp-muted">{me.duty ? me.duty.siteName : me.name}</div>
        {left ? (
          <>
            <div className="gp-big">{left.text}</div>
            <div className="gp-muted">
              {L('lagi · syif tamat', 'left · shift ends')} {hhmm(me.duty!.end)}
            </div>
            <div className="gp-bar">
              <span style={{ width: `${left.donePct}%` }} />
            </div>
          </>
        ) : (
          <div className="gp-big gp-big-sm">{L('Tiada syif sekarang', 'No shift on now')}</div>
        )}
      </div>
      <div className="gp-card gp-list">
        <div data-tone={locBad ? 'warn' : undefined}>
          <span className="gp-tile" data-tone={locBad ? 'warn' : 'ok'}>
            <Icon name="loc" size={18} />
          </span>
          <span className="gp-grow">
            {beat ? (LOCATION_TEXT[beat.location] ?? beat.location) : L('Menghantar lokasi…', 'Sending location…')}
          </span>
          <span className="gp-muted">{beat ? hhmm(beat.at) : ''}</span>
        </div>
        {battery !== null && (
          <div>
            <span className="gp-tile" data-tone={battery < 20 ? 'warn' : 'neutral'}>
              <Icon name="bat" size={18} />
            </span>
            <span className="gp-grow">{L('Bateri telefon', 'Phone battery')}</span>
            <span className="gp-muted">{battery}%</span>
          </div>
        )}
      </div>
      <GuardDuties />
      {locBad && (
        <div className="gp-error">
          {L(
            'Lokasi tidak dihantar. Hidupkan GPS dan biarkan skrin ini terbuka.',
            'Location is not being sent. Turn GPS on and keep this screen open.',
          )}
        </div>
      )}
      {me.sos.length > 0 && (
        <div className="gp-note gp-note-warn">
          SOS {hhmm(me.sos[0].at)}:{' '}
          {me.sos[0].status === 'new'
            ? L('menunggu CMS', 'waiting for CMS')
            : `CMS ${me.sos[0].ackBy ?? ''} ${L('sedang membantu', 'is on it')}`}
        </div>
      )}
      {err && (
        <div className="gp-error">
          {err}
          {native && /not allowed/.test(err) && (
            <button className="gp-link" onClick={openAppSettings}>
              {L('Tetapan', 'Settings')}
            </button>
          )}
        </div>
      )}
      <MyDuty />
      <div className="gp-muted gp-small gp-center">
        {native
          ? L(
              'Aplikasi terus menghantar walaupun skrin dikunci semasa anda log masuk.',
              'The app keeps sending with the screen locked while you are signed in.',
            )
          : L('Biarkan skrin ini terbuka semasa bertugas.', 'Keep this screen open while on duty.')}
      </div>
      <button className="gp-link gp-center" onClick={() => setLeaveOpen(true)}>
        {L('Mohon cuti', 'Ask for leave')}
      </button>
      <div className="gp-push" />
      <SosButton onSent={load} />
      {/* Away from SOS and asks first, so a guard does not sign out by mistake (Figma v2, 2 Dec 2026). */}
      {confirmOut ? (
        <div className="gp-confirm">
          <span>{L('Pasti log keluar?', 'Sign out now?')}</span>
          <button className="gp-link gp-link-crit" onClick={() => guardPhone.signOut().then(onSignedOut)}>
            {L('Ya, log keluar', 'Yes, sign out')}
          </button>
          <button className="gp-link" onClick={() => setConfirmOut(false)}>
            {L('Batal', 'Cancel')}
          </button>
        </div>
      ) : (
        <button className="gp-link gp-center" onClick={() => setConfirmOut(true)}>
          {L('Log keluar', 'Sign out')}
        </button>
      )}
    </div>
  );
}

/**
 * P93 (Fitri, 9 Nov 2026: foreign workers "might get their own login just for guard kind of things"): the guard's own
 * duty on the phone, view only: reminders (papers running out, the next shift), the next shifts and the last clock-ins.
 * Clocking in itself stays on the site device. Short lines in Malay and English, for guards whose first language is
 * neither.
 */
const H2 = { fontSize: '1rem', margin: '6px 0 0' } as const;
const UL = { margin: 0, paddingLeft: 18, display: 'grid', gap: 4, fontSize: '0.9rem' } as const;

function MyDuty() {
  const [duty, setDuty] = useState<GuardDuty | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    guardPhone.duty().then(setDuty, (e) => setErr(errText(e)));
  }, []);
  if (err) return <div className="muted small">{err}</div>;
  if (!duty) return null;
  const day = (d: string) =>
    new Date(`${d}T00:00:00+08:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <div className="list" style={{ gap: 8 }}>
      {duty.reminders.length > 0 && (
        <>
          <h2 style={H2}>Peringatan · Reminders</h2>
          {duty.reminders.map((r, i) => (
            <div key={i} className="notice small" data-tone={r.tone === 'info' ? undefined : r.tone}>
              {r.text}
            </div>
          ))}
        </>
      )}
      <h2 style={H2}>Syif saya · My shifts</h2>
      {duty.roster.length === 0 ? (
        <p className="muted small">Tiada syif dalam 14 hari · No shift in the next 14 days.</p>
      ) : (
        <ul style={UL}>
          {duty.roster.slice(0, 7).map((r) => (
            <li key={r.id}>
              <b>{day(r.date)}</b> {hhmm(r.start)} to {hhmm(r.end)} · {r.siteName}
            </li>
          ))}
        </ul>
      )}
      <h2 style={H2}>Rekod masuk kerja · My clock-ins</h2>
      {duty.clockRecord.length === 0 ? (
        <p className="muted small">Tiada rekod · Nothing yet.</p>
      ) : (
        <ul style={UL}>
          {duty.clockRecord.slice(0, 5).map((c) => (
            <li key={c.shiftId}>
              <b>{day(c.date)}</b> {c.siteName} ·{' '}
              {c.clockIn ? `in ${hhmm(c.clockIn)}${c.clockOut ? `, out ${hhmm(c.clockOut)}` : ''}` : 'tiada · none'}
              {c.status === 'late' ? ' · lewat · late' : c.status === 'no_show' ? ' · tidak hadir · not attended' : ''}
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">Masuk dan keluar kerja di peranti tapak · Clock in and out on the site device.</p>
    </div>
  );
}

/**
 * The guard's duty plan on their own phone (Fauzan, 3 Dec 2026: "Work run in prima need to be ready"; "Make it at all
 * sites not just pilot"). Each duty due now is marked done, or not done with a reason; a mark is never changed.
 */
function GuardDuties() {
  const [data, setData] = useState<GuardMyDuties | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [why, setWhy] = useState<{ taskId: string; text: string } | null>(null);
  const load = useCallback(() => {
    guardPhone.myDuties().then(
      (d) => {
        setData(d);
        setErr(null);
      },
      (e) => setErr(errText(e)),
    );
  }, []);
  useEffect(() => {
    load();
    const t = window.setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  if (err) return <div className="gp-error">{err}</div>;
  if (!data || !data.duties.length) return null;
  const mark = (d: GuardMyDuties['duties'][number], result: 'done' | 'not_done', note?: string) => {
    setBusy(d.taskId);
    guardPhone
      .markDuty({ planId: d.planId, taskId: d.taskId, result, note })
      .then(
        () => {
          setWhy(null);
          load();
        },
        (e) => setErr(errText(e)),
      )
      .finally(() => setBusy(null));
  };
  const STATE: Record<string, string> = {
    done: L('Selesai', 'Done'),
    late: L('Selesai lewat', 'Done late'),
    not_done: L('Tidak dibuat', 'Not done'),
    missed: L('Terlepas', 'Missed'),
    now: L('Sekarang', 'Now'),
    to_come: L('Akan datang', 'To come'),
  };
  const now = data.duties.filter((d) => d.state === 'now');
  const next = data.duties.filter((d) => d.state === 'to_come').slice(0, 4);
  const doneCount = data.duties.filter((d) => d.state === 'done' || d.state === 'late').length;
  const missed = data.duties.filter((d) => d.state === 'missed').length;
  return (
    <div className="gp-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-testid="guard-duties">
      <strong>{L('Tugas saya', 'My duties')}</strong>
      <div className="gp-muted gp-small">
        {doneCount} {L('selesai', 'done')}
        {missed ? ` · ${missed} ${L('terlepas', 'missed')}` : ''}
      </div>
      <div className="gp-list">
        {[...now, ...next].map((d) => (
          <div key={d.taskId} style={{ flexWrap: 'wrap' }}>
            <span className="gp-grow">
              {hhmm(d.start)}–{hhmm(d.end)} {d.title}
            </span>
            {d.canMark ? (
              why?.taskId === d.taskId ? (
                <span style={{ display: 'flex', gap: 6, width: '100%' }}>
                  <input
                    className="gp-input"
                    aria-label={L('Sebab', 'Reason')}
                    placeholder={L('Sebab tidak dibuat', 'Why not done')}
                    value={why.text}
                    onChange={(e) => setWhy({ taskId: d.taskId, text: e.target.value })}
                  />
                  <button
                    className="gp-link gp-link-crit"
                    disabled={busy === d.taskId || why.text.trim().length < data.rule.noteMinChars}
                    onClick={() => mark(d, 'not_done', why.text)}
                  >
                    {L('Hantar', 'Send')}
                  </button>
                  <button className="gp-link" onClick={() => setWhy(null)}>
                    {L('Batal', 'Cancel')}
                  </button>
                </span>
              ) : (
                <span style={{ display: 'flex', gap: 6 }}>
                  <button className="gp-btn" disabled={busy === d.taskId} onClick={() => mark(d, 'done')}>
                    {L('Selesai', 'Done')}
                  </button>
                  <button className="gp-link" onClick={() => setWhy({ taskId: d.taskId, text: '' })}>
                    {L('Tidak dibuat', 'Not done')}
                  </button>
                </span>
              )
            ) : (
              <span className="gp-muted">{STATE[d.state] ?? d.state}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Time left on the shift ("6j 15m") and how much of it is done, for the duty screen. */
/**
 * The guard asks for their own leave on their own phone (Fauzan, 2 Dec 2026: "Yes"). Signed in with face and PIN, so no
 * second face check; the OM decides as usual and guard leave stops at the company head.
 */
function GuardLeave({ onClose }: { onClose: () => void }) {
  const [data, setData] = useState<GuardMyLeave | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const load = useCallback(() => {
    guardPhone.myLeave().then(setData, (e) => setErr(errText(e)));
  }, []);
  useEffect(load, [load]);
  const STATUS: Record<string, string> = {
    pending: L('menunggu', 'waiting'),
    approved: L('lulus', 'approved'),
    rejected: L('ditolak', 'refused'),
    cancelled: L('dibatalkan', 'cancelled'),
  };
  return (
    <div className="gp-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong>{L('Cuti saya', 'My leave')}</strong>
        <button className="gp-link" onClick={onClose}>
          {L('Kembali', 'Back')}
        </button>
      </div>
      {err && <div className="gp-error">{err}</div>}
      {!data && !err && <div className="gp-muted">{L('Memuatkan…', 'Loading…')}</div>}
      {data && (
        <>
          <div>
            {L('Cuti tahunan baki', 'Annual leave left')}: <strong>{data.annual.left}</strong> {L('daripada', 'of')} {data.annual.entitled}
            {data.annual.pending ? ` (${data.annual.pending} ${L('dimohon', 'asked')})` : ''} · {L('Cuti sakit baki', 'Sick days left')}:{' '}
            {data.sick.left}
          </div>
          {asking ? (
            <LeaveForm
              onDone={() => {
                setAsking(false);
                load();
              }}
              submit={(input) => guardPhone.requestLeave(input)}
            />
          ) : (
            <button className="gp-btn" onClick={() => setAsking(true)}>
              {L('Mohon cuti', 'Ask for leave')}
            </button>
          )}
          {data.requests.length > 0 && (
            <div className="gp-list">
              {data.requests.map((q) => (
                <div key={q.id}>
                  <span className="gp-grow">
                    {q.label} · {q.from}
                    {q.to !== q.from ? ` – ${q.to}` : ''} ({q.days} {L('hari', 'day(s)')})
                  </span>
                  <span className="gp-muted">{STATUS[q.status] ?? q.status}</span>
                </div>
              ))}
            </div>
          )}
          <div className="gp-muted gp-small">
            {L('OM membuat keputusan. Sijil cuti sakit (MC) perlu gambar.', 'Your OM decides. Sick leave needs a photo of the MC.')}
          </div>
        </>
      )}
    </div>
  );
}

export function shiftLeft(start: string, end: string, nowMs: number): { text: string; donePct: number } | null {
  const s = Date.parse(start);
  const e = Date.parse(end);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return null;
  const leftMin = Math.max(0, Math.round((e - nowMs) / 60_000));
  const h = Math.floor(leftMin / 60);
  const m = leftMin % 60;
  const text = h ? `${h}${L('j', 'h')} ${m}m` : `${m}m`;
  return { text, donePct: Math.min(100, Math.max(0, Math.round(((nowMs - s) / (e - s)) * 100))) };
}
