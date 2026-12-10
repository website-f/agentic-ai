import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CameraIcon, CameraRotateIcon, XIcon } from '@phosphor-icons/react';
import { averageDescriptor, FACE_DESCRIPTOR_LEN, faceGuide } from '@prima/core';
import { PermissionHelp } from './PermissionHelp';
import { useBackClose } from '../back-close';
import { CAMERA_PROBLEM_TEXT, cameraProblem, type CameraProblem } from './checkin-permissions';
import { cameraDevice, fitSize, listCameras, openCamera, previewFit, stopStream, toScreen, whenIdle, type Fit } from './camera-stream';
import '../styles/camera.css';
import '../styles/checkin.css';

declare const __DEMO__: boolean;

/**
 * Face recognition on the phone (Fauzan, 2 Nov 2026: the free engine on the phone). The phone finds the face, makes
 * its descriptor (128 numbers) and sends it with the photo; the server compares it with the face HR approved. The
 * engine files are served by Prima itself (/face-models), never from another site.
 */
type FaceApi = typeof import('@vladmandic/face-api');
/** Under the site's base path (the Agentic Office serves Prima at /prima/); the build copies the files (vite.config.ts). */
const MODELS = `${import.meta.env.BASE_URL}face-models`;

/**
 * The engine, in two parts (upstream 9 Dec 2026, "much better and faster detecting faces"): the small face finder
 * (about 270 KB) loads and warms up first, so the live guide starts at once; the 6 MB recogniser follows for the face's
 * numbers. It runs on WebAssembly (no seconds of graphics warm-up, the same numbers as the server's engine), else WebGL,
 * else the plain CPU.
 *
 * P184 (Fitri, 9 Dec 2026: "the face check is loading unlimitedly" at clock-in) is kept: a time limit on every step, a
 * failed load is forgotten so the next try starts afresh, and a warm-up that finds a broken backend moves to the next.
 */
const FINDER_LIMIT_MS = 30_000;
const ENGINE_LIMIT_MS = 45_000;
/** A clock photo goes on without the engine after this long (the manager or HR checks the photo). */
const PATIENCE_MS = 10_000;
/** One look at the face (the photo's check); a phone that takes longer has a stuck engine. */
const DETECT_LIMIT_MS = 15_000;
let finding: Promise<FaceApi> | null = null;
let recognising: Promise<FaceApi> | null = null;

function withLimit<T>(p: PromiseLike<T>, ms: number, why: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = window.setTimeout(() => reject(new Error(why)), ms);
    Promise.resolve(p).then(
      (v) => (window.clearTimeout(t), resolve(v)),
      (e) => (window.clearTimeout(t), reject(e)),
    );
  });
}

/** tfjs inside face-api (its bundle has these; its type file does not list them). */
type Tf = { getBackend(): string; setBackend(name: string): Promise<boolean>; ready(): Promise<void>; setWasmPaths?(p: string): void };
const tfOf = (f: FaceApi): Tf => f.tf as unknown as Tf;

/** The plain CPU backend: slower, but it works on every phone. */
async function toCpu(faceapi: FaceApi): Promise<void> {
  if (tfOf(faceapi).getBackend() === 'cpu') return;
  await tfOf(faceapi).setBackend('cpu');
  await tfOf(faceapi).ready();
}

/** WebAssembly (its files sit next to the face models), else WebGL, else the CPU; each try has a time limit. */
async function pickBackend(faceapi: FaceApi): Promise<void> {
  const tf = tfOf(faceapi);
  for (const name of ['wasm', 'webgl']) {
    try {
      if (name === 'wasm') tf.setWasmPaths?.(`${MODELS}/`);
      if (await withLimit(tf.setBackend(name), 10_000, name)) {
        await withLimit(tf.ready(), 10_000, name);
        return;
      }
    } catch {
      /* the next one */
    }
  }
  await toCpu(faceapi);
}

/** A first look at a blank picture: the backend gets ready now, not while the person waits; a broken one shows here. */
async function warmUp(faceapi: FaceApi): Promise<void> {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 160;
  const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 160, scoreThreshold: 0.5 });
  try {
    await withLimit(faceapi.detectSingleFace(c, opts).withFaceLandmarks(true).run(), 12_000, 'warm-up');
  } catch {
    await toCpu(faceapi);
    await withLimit(faceapi.detectSingleFace(c, opts).withFaceLandmarks(true).run(), 12_000, 'The face check does not run on this phone.');
  }
}

/** Once at a time, with a limit; a failed or slow load is forgotten so the next camera (or Try again) loads it afresh. */
function once(get: () => Promise<FaceApi> | null, set: (p: Promise<FaceApi> | null) => void, load: () => Promise<FaceApi>, ms: number, why: string) {
  const had = get();
  if (had) return had;
  const p = withLimit(load(), ms, why);
  set(p);
  p.catch(() => {
    if (get() === p) set(null);
  });
  return p;
}

/** The face finder and its 68 points, warmed up: enough for the live guide. */
function findEngine(): Promise<FaceApi> {
  if (__DEMO__) return Promise.reject(new Error('The test version has no face engine.'));
  return once(
    () => finding,
    (p) => (finding = p),
    async () => {
      const faceapi = await import('@vladmandic/face-api');
      await pickBackend(faceapi);
      await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(MODELS), faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODELS)]);
      await warmUp(faceapi);
      return faceapi;
    },
    FINDER_LIMIT_MS,
    'The face check took too long to load.',
  );
}

/** The finder plus the recogniser (the face's 128 numbers). */
function engine(): Promise<FaceApi> {
  if (__DEMO__) return Promise.reject(new Error('The test version has no face engine.'));
  return once(
    () => recognising,
    (p) => (recognising = p),
    async () => {
      const faceapi = await findEngine();
      await faceapi.nets.faceRecognitionNet.loadFromUri(MODELS);
      const warm = document.createElement('canvas');
      warm.width = warm.height = 150;
      await faceapi.computeFaceDescriptor(warm);
      return faceapi;
    },
    ENGINE_LIMIT_MS,
    'The face check took too long to load.',
  );
}

/** P184: start loading the face engine early (the check-in's location step), so the camera is ready when it opens. */
export function warmFaceEngine(): void {
  if (__DEMO__) return;
  void engine().catch(() => undefined);
}

/** Mean light (0 to 255) inside the face box, read from a small copy of the frame (upstream 9 Dec 2026). */
function lightIn(v: HTMLVideoElement, box: { x: number; y: number; width: number; height: number }, probe: HTMLCanvasElement): number {
  const w = (probe.width = 80);
  const h = (probe.height = 60);
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  if (!ctx || !v.videoWidth) return 255;
  ctx.drawImage(v, 0, 0, w, h);
  const sx = w / v.videoWidth;
  const sy = h / v.videoHeight;
  const x = Math.max(0, Math.floor(box.x * sx));
  const y = Math.max(0, Math.floor(box.y * sy));
  const bw = Math.max(1, Math.min(w - x, Math.ceil(box.width * sx)));
  const bh = Math.max(1, Math.min(h - y, Math.ceil(box.height * sy)));
  const d = ctx.getImageData(x, y, bw, bh).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) n += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return n / (d.length / 4);
}

export interface FaceResult {
  photo: string;
  descriptor: number[];
  /** Basic movement check: the face moved a little between two frames, so it is less likely a still photo. */
  live: boolean;
  /** P184: false when the phone's face check could not run and the photo went on alone (the manager or HR checks it). */
  checked?: boolean;
}

/** The test version stands in for the engine: the same face every time. */
function testDescriptor(): number[] {
  return Array.from({ length: FACE_DESCRIPTOR_LEN }, (_, i) => Math.round(Math.sin(i + 1) * 1000) / 10000);
}

/**
 * The photo: the whole camera frame, as the camera took it (not mirrored). P150: a laptop's wide frame is kept wide
 * (854x480 at most), so the face is as large in the photo as before and nothing is cut off; a phone's 480x640 is as before.
 */
const SNAP_LONG = 854;
const SNAP_SHORT = 480;
function snapshot(v: HTMLVideoElement): string {
  const { w, h } = v.videoWidth && v.videoHeight ? fitSize(v.videoWidth, v.videoHeight, SNAP_LONG, SNAP_SHORT) : { w: 640, h: 480 };
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  if (v.videoWidth) ctx.drawImage(v, 0, 0, w, h);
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

/**
 * The button that opens the camera. The camera itself is a full-screen view (P78): the front camera fills the screen,
 * an oval shows where the face goes, and live words say what to do. The photo and the face descriptor it makes are the
 * same as before; only the way it looks changed.
 */
export function FaceCapture({
  label,
  busy,
  onCapture,
  title,
  photoOnly = false,
  allowPhotoOnly = false,
  autoOpen = false,
  auto = false,
}: {
  label: string;
  busy?: boolean;
  onCapture: (r: FaceResult) => void;
  /** The heading on the camera screen; the button's label when not given. */
  title?: string;
  /** Prima's own engine reads the photo on the server (FACE_ENGINE=server): take the photo only, load no phone engine. */
  photoOnly?: boolean;
  /**
   * P184: a clock photo may go on without the phone's face check when the engine is slow or cannot run (the server keeps
   * the face check open for the manager or HR). Never for a face registration, which needs the face's numbers.
   */
  allowPhotoOnly?: boolean;
  /** P184: open the camera at once (the check-in's face step), instead of waiting for a tap. */
  autoOpen?: boolean;
  /** Upstream (9 Dec 2026): a face check starts by itself. Here the camera opens at once and takes the photo once the face is in place. */
  auto?: boolean;
}) {
  const [open, setOpen] = useState(autoOpen || auto);
  // P90: the face engine loads while the button waits, so the camera screen is ready as soon as it opens.
  useEffect(() => (__DEMO__ || photoOnly ? undefined : whenIdle(() => void engine().catch(() => undefined), 2500)), [photoOnly]);
  return (
    <div className="cam-launch-wrap">
      <button type="button" className="btn btn-primary cam-launch" disabled={busy} onClick={() => setOpen(true)}>
        <CameraIcon size={18} aria-hidden="true" />
        {busy ? 'Sending…' : label}
      </button>
      {__DEMO__ && <div className="muted small">Test version: the face check always matches.</div>}
      {open && (
        <FaceCamera
          title={title ?? label}
          photoOnly={photoOnly}
          allowPhotoOnly={allowPhotoOnly}
          onClose={() => setOpen(false)}
          onCapture={(r) => {
            setOpen(false);
            onCapture(r);
          }}
        />
      )}
    </div>
  );
}

/** A landscape frame (a laptop webcam). */
const wide = (v: HTMLVideoElement) => v.videoWidth > v.videoHeight * 1.2;

type Tone = 'idle' | 'adjust' | 'ok';
interface Status {
  text: string;
  sub?: string;
  tone: Tone;
}

const READY: Status = { text: 'Face found', sub: 'Tap the button to take the photo', tone: 'ok' };
const MANY: Status = { text: 'Only one person in the picture', sub: 'Make sure nobody else is in view', tone: 'adjust' };
const DARK: Status = { text: 'Too dark', sub: 'Find more light on your face', tone: 'adjust' };

/**
 * Where the face sits against the oval. On a phone the video fills the screen (object-fit: cover); on a computer the
 * whole frame is shown (contain, P150). The engine's box is scaled the same way and, for the front camera, mirrored
 * before it is compared with the oval on screen.
 */
function judge(
  box: { x: number; y: number; width: number; height: number } | null,
  v: HTMLVideoElement,
  oval: DOMRect,
  mirrored: boolean,
  fit: Fit,
): Status {
  if (!box) return { text: 'Show your face', sub: 'Look at the screen in good light', tone: 'adjust' };
  const s = toScreen(box, v.getBoundingClientRect(), v.videoWidth, v.videoHeight, fit, mirrored);
  const w = s.width;
  const cx = s.x + w / 2;
  const cy = s.y + s.height / 2;
  const ox = oval.left + oval.width / 2;
  const oy = oval.top + oval.height / 2;
  const size = w / oval.width;
  if (size < 0.45) return { text: 'Move closer', sub: 'Fill the oval with your face', tone: 'adjust' };
  if (size > 1.05) return { text: 'Move back a little', sub: 'Keep your whole face inside the oval', tone: 'adjust' };
  if (Math.abs(cx - ox) > oval.width * 0.2 || Math.abs(cy - oy) > oval.height * 0.2)
    return { text: 'Centre your face', sub: 'Line your face up with the oval', tone: 'adjust' };
  return { text: 'Hold still', sub: 'Checking the light and position', tone: 'idle' };
}

function FaceCamera({
  title,
  photoOnly: serverOnly,
  allowPhotoOnly,
  onClose,
  onCapture,
}: {
  title: string;
  photoOnly: boolean;
  allowPhotoOnly: boolean;
  onClose: () => void;
  onCapture: (r: FaceResult) => void;
}) {
  // P184: the engine is slow (past PATIENCE_MS) or could not run here; a clock photo then goes on without it.
  const [slow, setSlow] = useState(false);
  const [failed, setFailed] = useState(false);
  const [engineTry, setEngineTry] = useState(0);
  const misses = useRef(0);
  const video = useRef<HTMLVideoElement>(null);
  const oval = useRef<HTMLDivElement>(null);
  const shutter = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const alive = useRef(true);
  const working = useRef(false);
  const reviewing = useRef(false);
  const steady = useRef(0);
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  // P81: why the camera did not open (NotAllowedError, NotFoundError ...), to show the right help.
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [engineOk, setEngineOk] = useState(__DEMO__ || serverOnly);
  // The small face finder is ready: the live guide runs while the recogniser is still loading.
  const [finderOk, setFinderOk] = useState(__DEMO__ || serverOnly);
  // The photo alone: the server's engine reads it, or (P184) a clock photo whose phone check is slow or cannot run.
  const photoOnly = serverOnly || (allowPhotoOnly && !engineOk && (failed || (slow && !finderOk)));
  const [busy, setBusy] = useState(false);
  const [mirrored, setMirrored] = useState(true);
  // P150: a computer shows the webcam's whole wide frame; a phone fills the screen as before.
  const fit = useMemo(() => previewFit(cameraDevice()), []);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({ text: 'Opening the camera', tone: 'idle' });
  // P90: a countdown once the face is in place, a flash when the photo is taken, and the photo shown to keep or retake.
  const [count, setCount] = useState<number | null>(null);
  const [flash, setFlash] = useState(0);
  const [review, setReview] = useState<FaceResult | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // P96: the phone's Back closes the camera.
  useBackClose(true, () => close.current());

  const stop = () => {
    stopStream(stream.current);
    stream.current = null;
  };

  /** Front camera first (facingMode 'user'); a chosen camera after the switch button. */
  const start = useCallback(async (id: string | null) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      if (__DEMO__) setReady(true);
      else {
        // No camera API at all: an insecure address (http) or an old browser.
        const p: CameraProblem = window.isSecureContext === false ? 'insecure' : 'unsupported';
        setProblem(p);
        setBlocked(CAMERA_PROBLEM_TEXT[p]);
      }
      return;
    }
    stop();
    setReady(false);
    try {
      const m = await openCamera('user', id);
      // Closed while the camera was opening: let it go at once.
      if (!alive.current) return m.getTracks().forEach((t) => t.stop());
      stream.current = m;
      const settings = m.getVideoTracks()[0]?.getSettings() ?? {};
      // Mirror the front camera, as a phone does; a desktop webcam says nothing and is a front camera too.
      setMirrored(settings.facingMode !== 'environment');
      setDeviceId(settings.deviceId ?? id);
      if (video.current) {
        video.current.srcObject = m;
        await video.current.play().catch(() => undefined);
      }
      setReady(true);
      setBlocked(null);
      setProblem(null);
      setCameras(await listCameras());
    } catch (e) {
      if (__DEMO__) setReady(true);
      else {
        const p = cameraProblem(e);
        setProblem(p);
        setBlocked(CAMERA_PROBLEM_TEXT[p]);
      }
    }
  }, []);

  // Open the camera once; stop the camera when the screen closes.
  useEffect(() => {
    alive.current = true;
    void start(null);
    return () => {
      alive.current = false;
      stop();
    };
  }, [start]);

  // Load the engine (again after Try again). P184: never waits without end: a clock photo goes on without it after
  // PATIENCE_MS or when it fails; anything else (a face registration) says it failed and offers Try again.
  useEffect(() => {
    if (__DEMO__ || serverOnly) return;
    let live = true;
    setFailed(false);
    setSlow(false);
    const patience = window.setTimeout(() => live && setSlow(true), PATIENCE_MS);
    findEngine().then(
      () => live && setFinderOk(true),
      () => undefined,
    );
    engine().then(
      () => live && setEngineOk(true),
      () => {
        if (!live) return;
        setFailed(true);
        if (!allowPhotoOnly) setBlocked('The face check did not load on this phone. Check the connection and tap Try again.');
      },
    );
    return () => {
      live = false;
      window.clearTimeout(patience);
    };
  }, [engineTry, serverOnly, allowPhotoOnly]);

  // A full-screen view: no page scroll behind it, Escape closes it, and focus starts on the shutter.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusFrom = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    // Escape closes the camera only, not a drawer it was opened from (the drawer skips a handled Escape).
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', key, true);
      focusFrom?.focus?.();
    };
  }, []);

  // Live guidance: a light face search a few times a second, paused while the photo is being checked.
  useEffect(() => {
    if (!ready) return;
    if (__DEMO__ || photoOnly) {
      setStatus(
        serverOnly || __DEMO__
          ? { text: 'Centre your face', sub: 'Then tap the button', tone: 'idle' }
          : { text: 'Centre your face, then tap the button', sub: 'The face check is slow on this phone, so your manager or HR checks the photo.', tone: 'idle' },
      );
      return;
    }
    if (!finderOk) {
      setStatus({ text: 'Getting ready', sub: 'Loading the face check (the first time on a phone takes a little longer)', tone: 'idle' });
      return;
    }
    setStatus({ text: 'Show your face', sub: 'Look at the screen in good light', tone: 'adjust' });
    let off = false;
    let timer = 0;
    // P184: looks that keep failing (a phone's WebGL breaking mid-way) move the engine to the CPU, then give up on it.
    let errors = 0;
    const probe = document.createElement('canvas');
    const tick = async () => {
      if (off) return;
      const v = video.current;
      const o = oval.current;
      if (v && o && v.readyState >= 2 && !working.current && !reviewing.current) {
        try {
          const faceapi = await findEngine();
          // P150: a wide laptop frame is squeezed into the engine's square; a larger square keeps the face as large.
          const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: fit === 'contain' && wide(v) ? 320 : 224, scoreThreshold: 0.5 });
          const all = await withLimit(faceapi.detectAllFaces(v, opts).run(), DETECT_LIMIT_MS, 'slow');
          errors = 0;
          if (!off && !working.current) {
            // Upstream's guide (9 Dec 2026): one person only, and enough light on the face; then the oval's own checks.
            const one = all.length === 1 ? all[0] : null;
            const look = faceGuide({
              faces: all.length,
              widthShare: one ? one.box.width / (v.videoWidth || 1) : 0,
              light: one ? lightIn(v, one.box, probe) : 255,
            });
            const s =
              look === 'many'
                ? MANY
                : look === 'dark'
                  ? DARK
                  : judge(one?.box ?? (all[0]?.box ?? null), v, o.getBoundingClientRect(), mirrored, fit);
            steady.current = s.tone === 'idle' ? steady.current + 1 : 0;
            setStatus(steady.current >= 2 ? READY : s);
          }
        } catch {
          // A missed frame is fine; the next one tries again. Many in a row: the CPU, then the photo alone.
          errors += 1;
          if (errors === 3) await findEngine().then(toCpu).catch(() => undefined);
          if (errors >= 6 && !off) {
            off = true;
            if (allowPhotoOnly) {
              setEngineOk(false);
              setFinderOk(false);
              setFailed(true);
            } else setBlocked('The face check does not run on this phone. Tap Try again, or use another phone.');
            return;
          }
        }
      }
      timer = window.setTimeout(() => void tick(), 300);
    };
    void tick();
    return () => {
      off = true;
      window.clearTimeout(timer);
    };
  }, [ready, finderOk, photoOnly, serverOnly, allowPhotoOnly, mirrored, fit]);

  // The capture: the photo, then up to three looks for the face's numbers (averaged) and the movement check.
  const take = async () => {
    const v = video.current!;
    working.current = true;
    setBusy(true);
    setStatus({ text: 'Hold still', sub: 'Checking your face', tone: 'idle' });
    setCount(null);
    // P184: the photo alone, for the manager or HR to check (a clock photo whose phone check is slow or cannot run).
    const alone = () => {
      setFlash((n) => n + 1);
      setReview({ photo: snapshot(v), descriptor: [], live: false, checked: false });
    };
    try {
      if (__DEMO__ || photoOnly) {
        setFlash((n) => n + 1);
        return setReview({ photo: snapshot(v), descriptor: __DEMO__ ? testDescriptor() : [], live: __DEMO__, checked: __DEMO__ || serverOnly });
      }
      const faceapi = await engine();
      const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: fit === 'contain' && wide(v) ? 416 : 320, scoreThreshold: 0.5 });
      const photo = snapshot(v);
      // Upstream (9 Dec 2026): up to three clear pictures about a quarter of a second apart; their numbers are averaged
      // (steadier matching) and the first and last give the movement check.
      const found: { descriptor: number[]; points: { x: number; y: number }[] }[] = [];
      for (let i = 0; i < 3; i++) {
        if (i) await new Promise((r) => setTimeout(r, 250));
        const one = await withLimit(
          faceapi.detectSingleFace(v, opts).withFaceLandmarks(true).withFaceDescriptor().run(),
          DETECT_LIMIT_MS,
          'The face check took too long on this phone.',
        );
        if (one) found.push({ descriptor: Array.from(one.descriptor), points: one.landmarks.positions.map((p) => ({ x: p.x, y: p.y })) });
      }
      if (!found.length) throw new Error('No face found. Face the camera in good light and try again.');
      const a = found[0].points;
      const b = found.length > 1 ? found[found.length - 1].points : [];
      // P150: measured at the photo's size, so a laptop's larger frame needs no more movement than a phone's.
      const per = fitSize(v.videoWidth || 640, v.videoHeight || 480, SNAP_LONG, SNAP_SHORT).scale;
      const moved = b.length === a.length ? (a.reduce((n, p, i) => n + Math.hypot(p.x - b[i].x, p.y - b[i].y), 0) / a.length) * per : 0;
      misses.current = 0;
      setStatus({ text: 'Face found', sub: 'Photo taken', tone: 'ok' });
      setFlash((n) => n + 1);
      setReview({ photo, descriptor: averageDescriptor(found.map((x) => x.descriptor)), live: moved > 0.8 && moved < 40, checked: true });
    } catch (e) {
      steady.current = 0;
      misses.current += 1;
      const noFace = e instanceof Error && e.message.startsWith('No face found');
      // P184: a clock photo is never held up: the engine failing, or a second miss, keeps the photo for a person to check.
      if (allowPhotoOnly && (!noFace || misses.current >= 2)) return alone();
      setStatus({ text: 'Try again', sub: e instanceof Error ? e.message : String(e), tone: 'adjust' });
    } finally {
      working.current = false;
      setBusy(false);
    }
  };

  const flip = () => {
    if (cameras.length < 2) return;
    const at = cameras.findIndex((c) => c.deviceId === deviceId);
    const next = cameras[(at + 1) % cameras.length];
    steady.current = 0;
    void start(next.deviceId || null);
  };

  // P90: while the photo is shown for review, the face search rests.
  useEffect(() => {
    reviewing.current = !!review;
  }, [review]);
  // Face in place and steady: count 3, 2, 1 and take the photo (the button still takes it at once).
  const auto = status === READY && !review && !busy && !blocked;
  useEffect(() => {
    if (!auto) return setCount(null);
    let n = 3;
    setCount(n);
    const t = window.setInterval(() => {
      n -= 1;
      if (n > 0) return setCount(n);
      window.clearInterval(t);
      setCount(null);
      void take();
    }, 700);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);
  const retake = () => {
    steady.current = 0;
    setReview(null);
    setStatus({
      text: 'Centre your face',
      sub: __DEMO__ || photoOnly ? 'Then tap the button' : 'Look at the screen in good light',
      tone: 'idle',
    });
  };
  const waiting = !blocked && !review && (!ready || (!__DEMO__ && !photoOnly && !finderOk));

  return createPortal(
    <div
      ref={dialog}
      className="cam"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-tone={review ? 'ok' : status.tone}
      tabIndex={-1}
    >
      <video ref={video} className="cam-video" data-mirror={mirrored ? 'yes' : undefined} data-fit={fit} playsInline muted autoPlay />
      {review && <img className="cam-review" data-fit={fit} src={review.photo} alt="The photo you took" />}
      <div className="cam-frame" aria-hidden="true">
        <div ref={oval} className="cam-oval">
          {waiting && <span className="cam-spinner" />}
          {count !== null && (
            <span key={count} className="cam-count">
              {count}
            </span>
          )}
        </div>
      </div>
      {flash > 0 && <div key={flash} className="cam-flash" aria-hidden="true" />}

      <div className="cam-top">
        <button type="button" className="cam-icon" onClick={onClose} aria-label="Close the camera">
          <XIcon size={24} weight="bold" />
        </button>
        <span className="cam-title">{title}</span>
        {cameras.length > 1 ? (
          <button type="button" className="cam-icon" onClick={flip} disabled={busy} aria-label="Switch camera">
            <CameraRotateIcon size={24} weight="bold" />
          </button>
        ) : (
          <span className="cam-icon-gap" aria-hidden="true" />
        )}
      </div>

      <div className="cam-status" role="status" aria-live="polite">
        {blocked ? (
          <>
            <p className="cam-status-text">Camera not available</p>
            <p className="cam-status-sub">{blocked}</p>
          </>
        ) : review ? (
          <>
            <p className="cam-status-text">Keep this photo?</p>
            <p className="cam-status-sub">Use it, or take it again.</p>
          </>
        ) : (
          <>
            <p className="cam-status-text">{count !== null ? 'Hold still' : status.text}</p>
            {(count !== null || status.sub) && (
              <p className="cam-status-sub">{count !== null ? 'The photo is taken on its own' : status.sub}</p>
            )}
          </>
        )}
      </div>

      <div className="cam-bottom">
        {review ? (
          <div className="cam-review-actions">
            <button type="button" className="btn" onClick={retake}>
              Retake
            </button>
            <button type="button" className="btn btn-primary" onClick={() => onCapture(review)}>
              Use photo
            </button>
          </div>
        ) : blocked ? (
          <div className="cam-sheet">
            {problem === 'denied' && (
              <div className="cam-help">
                <PermissionHelp kind="camera" compact />
              </div>
            )}
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setBlocked(null);
                // P184: a face check that did not load is loaded afresh (a failed load is forgotten).
                if (failed) setEngineTry((n) => n + 1);
                void start(deviceId);
              }}
            >
              Try again
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          </div>
        ) : (
          <button
            ref={shutter}
            type="button"
            className="cam-shutter"
            data-ready={status === READY ? 'yes' : undefined}
            disabled={busy || !ready || (!__DEMO__ && !photoOnly && !finderOk)}
            onClick={() => void take()}
            aria-label={busy ? 'Checking your face' : 'Take the photo'}
          >
            <span className="cam-shutter-dot" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

type Step = 'centre' | 'left' | 'right';
const STEP_TEXT: Record<Step, { bm: string; en: string }> = {
  centre: { bm: 'Pandang terus ke kamera', en: 'Look straight at the camera' },
  left: { bm: 'Pusing kepala ke KIRI anda', en: 'Turn your head to YOUR LEFT' },
  right: { bm: 'Pusing kepala ke KANAN anda', en: 'Turn your head to YOUR RIGHT' },
};
/** Time to follow each step before the picture is taken. */
const STEP_MS = 1600;

/**
 * Face check with Prima's own engine (FACE_ENGINE=server, 5 Nov 2026). The server sends a random set of steps (look,
 * turn, look, turn); the phone shows each one, takes a picture and sends the pictures only. The server finds the faces,
 * checks the steps were followed and compares the face. The phone makes no face numbers and no score. The camera is the
 * same full-screen view as FaceCapture.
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
  start: () => Promise<{ token: string; steps: Step[] }>;
  onFrames: (r: { token: string; frames: string[] }) => void;
  /** Upstream (9 Dec 2026): start by itself; here the camera opens at once and the steps begin once it shows the face. */
  auto?: boolean;
}) {
  const [open, setOpen] = useState(auto);
  return (
    <div className="cam-launch-wrap">
      <button type="button" className="btn btn-primary cam-launch" disabled={busy} onClick={() => setOpen(true)}>
        <CameraIcon size={18} aria-hidden="true" />
        {busy ? 'Sending…' : label}
      </button>
      {open && (
        <ChallengeCamera
          title={label}
          start={start}
          auto={auto}
          onClose={() => setOpen(false)}
          onFrames={(r) => {
            setOpen(false);
            onFrames(r);
          }}
        />
      )}
    </div>
  );
}

function ChallengeCamera({
  title,
  start,
  auto = false,
  onClose,
  onFrames,
}: {
  title: string;
  start: () => Promise<{ token: string; steps: Step[] }>;
  auto?: boolean;
  onClose: () => void;
  onFrames: (r: { token: string; frames: string[] }) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const alive = useRef(true);
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [step, setStep] = useState<{ n: number; of: number; kind: Step } | null>(null);
  const [shots, setShots] = useState(0);
  const fit = useMemo(() => previewFit(cameraDevice()), []);
  const close = useRef(onClose);
  close.current = onClose;
  useBackClose(true, () => close.current());

  // The front camera, opened once and stopped when the screen closes.
  useEffect(() => {
    let s: MediaStream | null = null;
    alive.current = true;
    if (!navigator.mediaDevices?.getUserMedia) {
      const p: CameraProblem = window.isSecureContext === false ? 'insecure' : 'unsupported';
      setProblem(p);
      setBlocked(CAMERA_PROBLEM_TEXT[p]);
      return;
    }
    openCamera('user')
      .then(async (m) => {
        if (!alive.current) return m.getTracks().forEach((t) => t.stop());
        s = m;
        if (video.current) {
          video.current.srcObject = m;
          await video.current.play().catch(() => undefined);
        }
        setReady(true);
      })
      .catch((e) => {
        const p = cameraProblem(e);
        setProblem(p);
        setBlocked(CAMERA_PROBLEM_TEXT[p]);
      });
    return () => {
      alive.current = false;
      s?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // A full-screen view: no page scroll behind it, and Escape closes it.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusFrom = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', key, true);
      focusFrom?.focus?.();
    };
  }, []);

  const run = async () => {
    setErr(null);
    try {
      const c = await start();
      const frames: string[] = [];
      for (let i = 0; i < c.steps.length; i++) {
        if (!alive.current) return;
        setStep({ n: i + 1, of: c.steps.length, kind: c.steps[i] });
        await new Promise((r) => setTimeout(r, STEP_MS));
        // The picture as the camera took it (the preview is mirrored, the picture is not).
        frames.push(snapshot(video.current!));
        setShots((n) => n + 1);
      }
      setStep(null);
      if (alive.current) onFrames({ token: c.token, frames });
    } catch (e) {
      setStep(null);
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  // Upstream's auto start (9 Dec 2026): once the camera is showing, the steps begin by themselves, once.
  const autoDone = useRef(false);
  useEffect(() => {
    if (!auto || !ready || autoDone.current) return;
    const t = window.setTimeout(() => {
      autoDone.current = true;
      void run();
    }, 600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, ready]);

  return createPortal(
    <div
      ref={dialog}
      className="cam"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-tone={step ? 'ok' : err ? 'adjust' : 'idle'}
      tabIndex={-1}
    >
      <video ref={video} className="cam-video" data-mirror="yes" data-fit={fit} playsInline muted autoPlay />
      <div className="cam-frame" aria-hidden="true">
        <div className="cam-oval">{!ready && !blocked && <span className="cam-spinner" />}</div>
      </div>
      {shots > 0 && <div key={shots} className="cam-flash" aria-hidden="true" />}

      <div className="cam-top">
        <button type="button" className="cam-icon" onClick={onClose} aria-label="Close the camera">
          <XIcon size={24} weight="bold" />
        </button>
        <span className="cam-title">{title}</span>
        <span className="cam-icon-gap" aria-hidden="true" />
      </div>

      <div className="cam-status" role="status" aria-live="assertive">
        {blocked ? (
          <>
            <p className="cam-status-text">Camera not available</p>
            <p className="cam-status-sub">{blocked}</p>
          </>
        ) : step ? (
          <>
            <p className="cam-status-text">{STEP_TEXT[step.kind].bm}</p>
            <p className="cam-status-sub">
              {STEP_TEXT[step.kind].en} · {step.n}/{step.of}
            </p>
            <div className="cam-steps" aria-hidden="true">
              {Array.from({ length: step.of }, (_, i) => (
                <span key={i} data-done={i < step.n - 1 ? 'yes' : undefined} />
              ))}
            </div>
          </>
        ) : err ? (
          <>
            <p className="cam-status-text">Try again</p>
            <p className="cam-status-sub">{err}</p>
          </>
        ) : (
          <>
            <p className="cam-status-text">{ready ? 'Centre your face' : 'Opening the camera'}</p>
            <p className="cam-status-sub">Tap the button, then follow each step on the screen</p>
          </>
        )}
      </div>

      <div className="cam-bottom">
        {blocked ? (
          <div className="cam-sheet">
            {problem === 'denied' && (
              <div className="cam-help">
                <PermissionHelp kind="camera" compact />
              </div>
            )}
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="cam-shutter"
            data-ready={ready && !step ? 'yes' : undefined}
            disabled={!ready || !!step}
            onClick={() => void run()}
            aria-label={step ? 'Follow the steps' : 'Start the face check'}
          >
            <span className="cam-shutter-dot" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
