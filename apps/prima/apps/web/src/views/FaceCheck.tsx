import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import {
  averageDescriptor,
  FACE_DESCRIPTOR_LEN,
  FACE_PHONE_TURN_MARGIN,
  FACE_TURN_CENTRE_MAX,
  FACE_TURN_MIN,
  faceGuide,
  faceStepMet,
  turnOf,
} from '@prima/core';
import type { FaceGuideState, FaceStep } from '@prima/core';

declare const __DEMO__: boolean;

/**
 * Face recognition on the phone (Fauzan, 2 Nov 2026: the free engine on the phone). The phone finds the face, makes
 * its descriptor (128 numbers) and sends it with the photo; the server compares it with the face HR approved. The
 * engine files are served by Prima itself (/face-models), never from another site.
 *
 * Faster and steadier (9 Dec 2026, "much better and faster detecting faces"):
 * - The engine runs on WebAssembly, not the phone's graphics chip: no seconds of warm-up on the first check, and the
 *   same numbers on every phone as on the server's engine. It falls back to graphics where WebAssembly is missing.
 * - The small face finder (about 270 KB) loads and warms up as soon as the camera opens; the 6 MB recogniser only
 *   when the phone engine needs it.
 * - A live guide looks for the face a few times a second and says what to fix; pictures are taken only once the face
 *   is clear (and, in a challenge, once the turn is made), so fewer checks fail and nobody presses twice.
 */
type FaceApi = typeof import('@vladmandic/face-api');
const MODELS = `${import.meta.env.BASE_URL}face-models`;
let finder: Promise<FaceApi> | null = null;
let recogniser: Promise<FaceApi> | null = null;

/** The face finder and its 68 points, warmed up once. */
async function findEngine(): Promise<FaceApi> {
  if (__DEMO__) throw new Error('The test version has no face engine.');
  finder ??= (async () => {
    const faceapi = await import('@vladmandic/face-api');
    const tf = faceapi.tf as unknown as { setWasmPaths?(p: string): void; setBackend(b: string): Promise<boolean>; ready(): Promise<void> };
    try {
      tf.setWasmPaths?.(`${MODELS}/`);
      if (!(await tf.setBackend('wasm'))) await tf.setBackend('webgl');
    } catch {
      await tf.setBackend('webgl').catch(() => false);
    }
    await tf.ready();
    await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(MODELS), faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODELS)]);
    const warm = document.createElement('canvas');
    warm.width = warm.height = 96;
    await faceapi.detectAllFaces(warm, new faceapi.TinyFaceDetectorOptions({ inputSize: 224 })).withFaceLandmarks(true);
    return faceapi;
  })();
  finder.catch(() => (finder = null));
  return finder;
}

/** The finder plus the recogniser (128 numbers), for the phone engine only. */
async function engine(): Promise<FaceApi> {
  recogniser ??= findEngine().then(async (faceapi) => {
    await faceapi.nets.faceRecognitionNet.loadFromUri(MODELS);
    const warm = document.createElement('canvas');
    warm.width = warm.height = 150;
    await faceapi.computeFaceDescriptor(warm);
    return faceapi;
  });
  recogniser.catch(() => (recogniser = null));
  return recogniser;
}

/** What the live guide saw last. */
interface Seen {
  state: FaceGuideState;
  turn: number;
  points: { x: number; y: number }[];
  /** Agentic Office (P211): the very picture this was seen in, so what is sent is what the phone checked. */
  frame: HTMLCanvasElement;
}

const GUIDE_TEXT: Record<FaceGuideState | 'loading', { bm: string; en: string }> = {
  loading: { bm: 'Menyediakan kamera…', en: 'Getting the camera ready…' },
  none: { bm: 'Muka tidak kelihatan. Pandang kamera.', en: 'No face seen. Look at the camera.' },
  many: { bm: 'Seorang sahaja dalam gambar.', en: 'Only one person in the picture.' },
  far: { bm: 'Dekatkan telefon ke muka.', en: 'Bring the phone closer.' },
  dark: { bm: 'Terlalu gelap. Cari tempat lebih terang.', en: 'Too dark. Find more light.' },
  ok: { bm: 'Muka jelas ✓', en: 'Face clear ✓' },
};

/** Mean light (0 to 255) inside the face box, read from a small copy of the frame. */
function lightIn(v: HTMLCanvasElement, box: { x: number; y: number; width: number; height: number }, probe: HTMLCanvasElement): number {
  const w = (probe.width = 80);
  const h = (probe.height = 60);
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx || !v.width) return 255;
  ctx.drawImage(v, 0, 0, w, h);
  const sx = w / v.width;
  const sy = h / v.height;
  const x = Math.max(0, Math.floor(box.x * sx));
  const y = Math.max(0, Math.floor(box.y * sy));
  const bw = Math.max(1, Math.min(w - x, Math.ceil(box.width * sx)));
  const bh = Math.max(1, Math.min(h - y, Math.ceil(box.height * sy)));
  const d = ctx.getImageData(x, y, bw, bh).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) n += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return n / (d.length / 4);
}

/**
 * The live guide: looks for the face about five times a second while the camera is open and the engine loaded.
 * `wait` resolves with the first sighting that passes a test (or null after the time limit).
 */
function useFaceGuide(video: RefObject<HTMLVideoElement>, on: boolean) {
  const [state, setState] = useState<FaceGuideState | 'loading' | null>(on && !__DEMO__ ? 'loading' : null);
  const seen = useRef<Seen | null>(null);
  const paused = useRef(false);

  useEffect(() => {
    if (!on || __DEMO__) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const probe = document.createElement('canvas');
    // Agentic Office (P211): two frames in turn: one is being looked at while `seen` still holds the other.
    const frames = [document.createElement('canvas'), document.createElement('canvas')];
    let n = 0;
    findEngine()
      .then((faceapi) => {
        const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 });
        const tick = async () => {
          if (stop) return;
          const v = video.current;
          if (v && v.videoWidth && !paused.current) {
            const f = frames[n++ % 2];
            f.width = Math.min(640, v.videoWidth);
            f.height = Math.round((v.videoHeight * f.width) / v.videoWidth);
            f.getContext('2d')!.drawImage(v, 0, 0, f.width, f.height);
            const all = await faceapi.detectAllFaces(f, opts).withFaceLandmarks(true);
            const one = all.length === 1 ? all[0] : null;
            const box = one?.detection.box;
            const next: Seen = {
              state: faceGuide({
                faces: all.length,
                widthShare: box ? box.width / f.width : 0,
                light: box ? lightIn(f, box, probe) : 255,
              }),
              turn: one ? turnOf(one.landmarks.positions) : 0,
              points: one ? one.landmarks.positions.map((p) => ({ x: p.x, y: p.y })) : [],
              frame: f,
            };
            seen.current = next;
            if (!stop) setState(next.state);
          }
          timer = setTimeout(() => void tick().catch(() => undefined), 180);
        };
        void tick();
      })
      .catch(() => !stop && setState(null));
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [on]);

  const wait = useCallback(
    (test: (s: Seen) => boolean, ms: number, times = 1): Promise<Seen | null> =>
      new Promise((done) => {
        const until = Date.now() + ms;
        let last: Seen | null = null;
        let run = 0;
        const look = () => {
          const s = seen.current;
          if (s && s !== last) {
            last = s;
            run = test(s) ? run + 1 : 0;
            if (run >= times) return done(s);
          }
          if (Date.now() > until) return done(null);
          setTimeout(look, 60);
        };
        look();
      }),
    [],
  );

  /** null when the guide is off or could not load: the screen then works as before. */
  // Agentic Office (P210): `seen` is read by the head-turn meter (FaceChallengeCapture).
  return { state, wait, paused, seen, live: state !== null && state !== 'loading' };
}

function GuideLine({ state }: { state: FaceGuideState | 'loading' | null }) {
  if (!state) return null;
  const t = GUIDE_TEXT[state];
  return (
    <div className="small" data-tone={state === 'ok' ? 'ok' : 'warn'} aria-live="polite" data-face-guide={state}>
      <strong>{t.bm}</strong> · {t.en}
    </div>
  );
}

export interface FaceResult {
  photo: string;
  descriptor: number[];
  /** Basic movement check: the face moved a little between two frames, so it is less likely a still photo. */
  live: boolean;
}

/** The test version stands in for the engine: the same face every time. */
function testDescriptor(): number[] {
  return Array.from({ length: FACE_DESCRIPTOR_LEN }, (_, i) => Math.round(Math.sin(i + 1) * 1000) / 10000);
}

/** Agentic Office (P211): from the live camera, or from a frame the guide looked at. */
function snapshot(v: HTMLVideoElement | HTMLCanvasElement): string {
  const [vw, vh] = v instanceof HTMLCanvasElement ? [v.width, v.height] : [v.videoWidth, v.videoHeight];
  const w = Math.min(640, vw || 640);
  const h = vw ? Math.round((vh * w) / vw) : 480;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  if (vw) ctx.drawImage(v, 0, 0, w, h);
  else {
    ctx.fillStyle = '#5b6b75';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.fillStyle = 'rgba(0,0,0,.55)';
  ctx.fillRect(0, h - 26, w, 26);
  ctx.fillStyle = '#fff';
  ctx.font = '14px sans-serif';
  ctx.fillText(new Date().toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur' }), 8, h - 8);
  return c.toDataURL('image/jpeg', 0.8);
}

/** Opens the front camera into the video element; returns an error to show, if any. */
function useFrontCamera(video: RefObject<HTMLVideoElement>, quietInDemo: boolean): [string | null, (e: string | null) => void] {
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let s: MediaStream | null = null;
    let live = true;
    if (!navigator.mediaDevices?.getUserMedia) {
      if (!(quietInDemo && __DEMO__)) setErr('This browser cannot open the camera.');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 } }, audio: false })
      .then((m) => {
        if (!live) return m.getTracks().forEach((t) => t.stop());
        s = m;
        if (video.current) {
          video.current.srcObject = m;
          void video.current.play().catch(() => undefined);
        }
      })
      .catch(() => !(quietInDemo && __DEMO__) && setErr('The camera is blocked. Allow the camera for this app in the phone settings.'));
    return () => {
      live = false;
      s?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return [err, setErr];
}

const GUIDE_WAIT_MS = 10000;
const notClear = (s: FaceGuideState | 'loading' | null) =>
  s && s !== 'ok' && s !== 'loading'
    ? `${GUIDE_TEXT[s].en} Then try again.`
    : 'No clear face. Face the camera in good light and try again.';

/**
 * Front camera, one button: takes the photo and, with the phone engine, makes the face descriptor on the phone.
 * With `auto`, the check starts by itself the first time the face is clear (a face check, never a registration).
 */
export function FaceCapture({
  label,
  busy,
  onCapture,
  photoOnly = false,
  auto = false,
}: {
  label: string;
  busy?: boolean;
  onCapture: (r: FaceResult) => void;
  /** Prima's own engine reads the photo on the server (FACE_ENGINE=server): take the photo only, load no recogniser. */
  photoOnly?: boolean;
  auto?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useFrontCamera(video, true);
  const [working, setWorking] = useState(false);
  const guide = useFaceGuide(video, !__DEMO__);
  const autoDone = useRef(false);

  useEffect(() => {
    if (!__DEMO__ && !photoOnly) void engine().catch(() => setErr('The face engine did not load. Check the connection and try again.'));
  }, []);

  const take = async () => {
    const v = video.current!;
    setErr(null);
    setWorking(true);
    try {
      if (__DEMO__) return onCapture({ photo: snapshot(v), descriptor: testDescriptor(), live: true });
      // A registration photo faces the camera; a check only needs a clear face.
      const clear = await (guide.live
        ? guide.wait(
            (s) => s.state === 'ok' && (!photoOnly || Math.abs(s.turn) <= FACE_TURN_CENTRE_MAX - FACE_PHONE_TURN_MARGIN),
            GUIDE_WAIT_MS,
            2,
          )
        : Promise.resolve(null));
      if (guide.live && !clear) throw new Error(notClear(guide.state));
      if (photoOnly) return onCapture({ photo: snapshot(clear?.frame ?? v), descriptor: [], live: false });
      const faceapi = await engine();
      const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });
      guide.paused.current = true;
      const photo = snapshot(v);
      const found: { descriptor: number[]; points: { x: number; y: number }[] }[] = [];
      // Up to three clear pictures about a quarter of a second apart: steadier numbers, and the movement check.
      for (let i = 0; i < 3; i++) {
        if (i) await new Promise((r) => setTimeout(r, 250));
        const f = await faceapi.detectSingleFace(v, opts).withFaceLandmarks(true).withFaceDescriptor();
        if (f) found.push({ descriptor: Array.from(f.descriptor), points: f.landmarks.positions.map((p) => ({ x: p.x, y: p.y })) });
      }
      if (!found.length) throw new Error('No face found. Face the camera in good light and try again.');
      const a = found[0].points;
      const b = found.length > 1 ? found[found.length - 1].points : [];
      const moved = b.length === a.length ? a.reduce((n, p, i) => n + Math.hypot(p.x - b[i].x, p.y - b[i].y), 0) / a.length : 0;
      onCapture({ photo, descriptor: averageDescriptor(found.map((f) => f.descriptor)), live: moved > 0.8 && moved < 40 });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      guide.paused.current = false;
      setWorking(false);
    }
  };

  useEffect(() => {
    if (auto && !autoDone.current && !busy && !working && guide.state === 'ok') {
      autoDone.current = true;
      void take();
    }
  }, [auto, busy, working, guide.state]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
      <video
        ref={video}
        playsInline
        muted
        style={{ width: '100%', maxWidth: 320, borderRadius: 8, background: '#222', transform: 'scaleX(-1)' }}
      />
      {__DEMO__ && <div className="muted small">Test version: the face check always matches.</div>}
      <GuideLine state={guide.state} />
      {err && (
        <div className="notice small" data-tone="warn">
          {err}
        </div>
      )}
      <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} disabled={busy || working} onClick={() => void take()}>
        {working ? 'Checking your face…' : label}
      </button>
    </div>
  );
}

const STEP_TEXT: Record<FaceStep, { bm: string; en: string }> = {
  centre: { bm: 'Pandang terus ke kamera', en: 'Look straight at the camera' },
  left: { bm: 'Pusing kepala ke KIRI anda', en: 'Turn your head to YOUR LEFT' },
  right: { bm: 'Pusing kepala ke KANAN anda', en: 'Turn your head to YOUR RIGHT' },
};
/** Without the live guide (engine missing): time to follow each step before the picture is taken. */
// Agentic Office (P210): 1.6 s was too short to read the step and turn; 3 s.
const STEP_MS = 3000;
/** With the live guide: the picture is taken as soon as the step is made, or after this long (the server judges it). */
// Agentic Office (P210): 5 s -> 12 s. On live (16-18 Dec 2026) most checks were flagged "not live" because the phone
// took the turn picture after 5 s although it had not seen the turn, and the server then refused it.
const STEP_MAX_MS = 12000;
/**
 * Agentic Office (P210): tries in which a step the phone did not see stops the check before anything is sent, so the
 * person turns further and tries again instead of being flagged. The try after these sends as before (HR checks it).
 */
const SEEN_TRIES = 2;

/** Agentic Office (P210): how far the head is towards the step, 0 to 1 (1 = the phone takes the picture). */
function stepProgress(kind: FaceStep, turn: number): number {
  const need = FACE_TURN_MIN + FACE_PHONE_TURN_MARGIN;
  if (kind === 'centre')
    return Math.abs(turn) <= FACE_TURN_CENTRE_MAX - FACE_PHONE_TURN_MARGIN ? 1 : Math.max(0, 1 - (Math.abs(turn) - 0.07) / need);
  const toward = kind === 'left' ? turn : -turn;
  return Math.max(0, Math.min(1, toward / need));
}

/** Agentic Office (P210): live hint while a step is showing: a meter for the turn and what to fix. */
function StepMeter({ kind, seen }: { kind: FaceStep; seen: RefObject<Seen | null> }) {
  const [now, setNow] = useState<Seen | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(seen.current), 150);
    return () => clearInterval(t);
  }, [seen]);
  if (!now) return null;
  if (now.state !== 'ok') return <GuideLine state={now.state} />;
  const p = stepProgress(kind, now.turn);
  const done = p >= 1;
  // The preview is a mirror, so the person's own left is on the left of the screen.
  const wrongWay = kind !== 'centre' && (kind === 'left' ? now.turn : -now.turn) < -0.06;
  const hint = done
    ? { bm: 'Bagus, tahan sekejap', en: 'Good, hold still' }
    : wrongWay
      ? {
          bm: kind === 'left' ? 'Arah lain: ke KIRI anda' : 'Arah lain: ke KANAN anda',
          en: kind === 'left' ? 'Other way: to YOUR LEFT' : 'Other way: to YOUR RIGHT',
        }
      : kind === 'centre'
        ? { bm: 'Pandang terus ke skrin', en: 'Face the screen' }
        : { bm: 'Pusing lagi sedikit', en: 'Turn a little more' };
  return (
    <div className="small" data-face-meter={done ? 'ok' : 'more'} aria-live="polite">
      <div
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(p * 100)}
        aria-label="Head turn"
        style={{ height: 8, borderRadius: 4, background: 'var(--line, #d0d5dd)', overflow: 'hidden', margin: '2px 0 4px' }}
      >
        <div
          style={{
            height: '100%',
            width: `${Math.round(p * 100)}%`,
            background: done ? 'var(--ok, #16a34a)' : 'var(--accent, #2563eb)',
            transition: 'width 150ms linear',
            marginLeft: kind === 'right' ? 'auto' : undefined,
          }}
        />
      </div>
      <strong>{hint.bm}</strong> · {hint.en}
    </div>
  );
}

/**
 * Face check with Prima's own engine (FACE_ENGINE=server, 5 Nov 2026). The server sends a random set of steps (look,
 * turn, look, turn); the phone shows each one, takes a picture and sends the pictures only. The server finds the faces,
 * checks the steps were followed and compares the face. The phone makes no face numbers and no score; its small face
 * finder only decides when to take each picture (9 Dec 2026).
 */
export function FaceChallengeCapture({
  label,
  busy,
  start,
  onFrames,
  auto = false,
}: {
  label: string;
  busy?: boolean;
  start: () => Promise<{ token: string; steps: FaceStep[] }>;
  onFrames: (r: { token: string; frames: string[] }) => void;
  /** Start by itself the first time the face is clear. */
  auto?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useFrontCamera(video, false);
  const [step, setStep] = useState<{ n: number; of: number; kind: FaceStep } | null>(null);
  const guide = useFaceGuide(video, true);
  const autoDone = useRef(false);
  const running = useRef(false);
  // Agentic Office (P210): tries where a step was not seen (see SEEN_TRIES).
  const missed = useRef(0);

  const run = async () => {
    if (running.current) return;
    running.current = true;
    setErr(null);
    try {
      if (guide.live && !(await guide.wait((s) => s.state === 'ok', GUIDE_WAIT_MS))) throw new Error(notClear(guide.state));
      const c = await start();
      const frames: string[] = [];
      for (let i = 0; i < c.steps.length; i++) {
        const kind = c.steps[i];
        setStep({ n: i + 1, of: c.steps.length, kind });
        let seen: Seen | null = null;
        if (guide.live) {
          seen = await guide.wait((s) => s.state === 'ok' && faceStepMet(kind, s.turn, FACE_PHONE_TURN_MARGIN), STEP_MAX_MS, 2);
          // Agentic Office (P210): the phone did not see the step: stop here, send nothing, and let the person try again.
          if (!seen && missed.current < SEEN_TRIES) {
            missed.current += 1;
            throw new Error(
              kind === 'centre'
                ? 'Muka tidak memandang kamera. Tekan butang untuk cuba lagi. · Your face was not facing the camera. Press the button to try again.'
                : `Pusingan kepala tidak jelas. Pusing lebih jauh ke ${kind === 'left' ? 'KIRI' : 'KANAN'} anda, kemudian tekan butang. · ` +
                    `The head turn was not clear. Turn further to YOUR ${kind === 'left' ? 'LEFT' : 'RIGHT'}, then press the button again.`,
            );
          }
        } else await new Promise((r) => setTimeout(r, STEP_MS));
        // The picture as the camera took it (the preview is mirrored, the picture is not).
        // Agentic Office (P211): the frame the step was seen in; the head may already have moved on in the live picture.
        frames.push(snapshot(seen?.frame ?? video.current!));
      }
      setStep(null);
      missed.current = 0;
      onFrames({ token: c.token, frames });
    } catch (e) {
      setStep(null);
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      running.current = false;
    }
  };

  useEffect(() => {
    if (auto && !autoDone.current && !busy && !step && guide.state === 'ok') {
      autoDone.current = true;
      void run();
    }
  }, [auto, busy, step, guide.state]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
      <video
        ref={video}
        playsInline
        muted
        style={{ width: '100%', maxWidth: 320, borderRadius: 8, background: '#222', transform: 'scaleX(-1)' }}
      />
      {step && (
        <div className="notice" data-tone="info" aria-live="assertive">
          <div style={{ fontSize: 20, fontWeight: 700 }}>
            {/* Agentic Office (P210): an arrow the way to turn (the preview is a mirror: your left is on the left). */}
            {step.kind === 'left' ? '← ' : ''}
            {STEP_TEXT[step.kind].bm}
            {step.kind === 'right' ? ' →' : ''}
          </div>
          <div className="small">
            {STEP_TEXT[step.kind].en} · {step.n}/{step.of}
          </div>
          {guide.live && <StepMeter kind={step.kind} seen={guide.seen} />}
        </div>
      )}
      {!step && <GuideLine state={guide.state} />}
      {err && (
        <div className="notice small" data-tone="warn">
          {err}
        </div>
      )}
      <button
        className="btn btn-primary"
        style={{ alignSelf: 'flex-start', minHeight: 44 }}
        disabled={busy || !!step}
        onClick={() => void run()}
      >
        {step ? 'Follow the steps…' : label}
      </button>
    </div>
  );
}
