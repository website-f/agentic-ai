/**
 * P90 (Fitri, 9 Nov 2026: "when I open the camera sometimes the camera allowed is very slow"): one way to open the camera
 * for the item scanner and the face check. The camera is asked for at once, before anything else loads (the code reader
 * and the face engine load beside it, never in front of it), with sizes every phone camera has (no exact sizes that make
 * a phone hunt for a mode), and a plain fallback when a phone refuses the preferred settings. Every track is stopped
 * when the screen closes, so the camera light goes off at once.
 *
 * P150 (Fitri, 29 Nov 2026: "on desktop/laptop the camera looks zoomed in, not a natural camera angle"): a laptop webcam
 * is landscape (16:9). Asking it for 640x480 made the browser cut a 4:3 piece out of the middle (crop-and-scale), the
 * full-screen view then filled the wide screen with that piece (object-fit: cover) and the saved photo was shown in a
 * 3:4 box: three crops, so the face looked zoomed in. A computer now asks for its own 1280x720 frame, uncut
 * (resizeMode 'none'), shows the whole frame (contain), and the photo keeps the whole frame. Phones are unchanged.
 */
import { detectPlatform, deviceKind, type Device } from './checkin-permissions';

export type Facing = 'user' | 'environment';
export type { Device };

/** Phone or computer, for the camera's sizes and how its picture is shown. Never throws; a phone when unsure. */
export function cameraDevice(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined = typeof navigator === 'undefined' ? undefined : navigator): Device {
  try {
    if (!nav) return 'phone';
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    return deviceKind(detectPlatform(nav.userAgent ?? '', nav.maxTouchPoints ?? 0), coarse);
  } catch {
    return 'phone';
  }
}

/**
 * The sizes asked for: big enough to read a label or see a face, small enough to open fast on any phone. A computer's
 * webcam is asked for its natural landscape frame (1280x720, never cut down to another shape).
 */
export function cameraConstraints(facing: Facing, deviceId?: string | null, device: Device = 'phone'): MediaStreamConstraints {
  const size =
    device === 'computer' || facing === 'environment' ? { width: { ideal: 1280 }, height: { ideal: 720 } } : { width: { ideal: 640 }, height: { ideal: 480 } };
  // resizeMode 'none': the camera's own frame, not a piece cut out of it (Chrome and Edge; others ignore it).
  const natural = device === 'computer' ? ({ resizeMode: { ideal: 'none' } } as MediaTrackConstraints) : {};
  const video: MediaTrackConstraints = deviceId ? { deviceId: { exact: deviceId }, ...size, ...natural } : { facingMode: { ideal: facing }, ...size, ...natural };
  return { video: { ...video, frameRate: { ideal: 30, max: 30 } }, audio: false };
}

/** The plain second try: any camera of that side (a computer still asks for its wide frame, as an ideal only). */
export function fallbackConstraints(facing: Facing, device: Device = 'phone'): MediaStreamConstraints {
  if (device === 'computer') return { video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };
  return { video: { facingMode: { ideal: facing } }, audio: false };
}

/** How the live picture fills the camera screen: a phone fills it (cover); a computer shows the whole frame (contain). */
export type Fit = 'cover' | 'contain';
export function previewFit(device: Device): Fit {
  return device === 'computer' ? 'contain' : 'cover';
}

/** A size within the limits, the shape kept: the longest side at most `maxLong`, the shortest at most `maxShort`. */
export function fitSize(w: number, h: number, maxLong: number, maxShort: number): { w: number; h: number; scale: number } {
  if (!(w > 0) || !(h > 0)) return { w: Math.max(1, Math.round(w) || 1), h: Math.max(1, Math.round(h) || 1), scale: 1 };
  const scale = Math.min(1, maxLong / Math.max(w, h), maxShort / Math.min(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)), scale };
}

/**
 * Where a box on the camera frame (the face engine's box, in video pixels) is on the screen, for the video shown in
 * `view` with object-fit `fit`, mirrored or not (a selfie view).
 */
export function toScreen(
  box: { x: number; y: number; width: number; height: number },
  view: { left: number; top: number; width: number; height: number },
  videoW: number,
  videoH: number,
  fit: Fit,
  mirrored: boolean,
): { x: number; y: number; width: number; height: number } {
  const vw = videoW || 1;
  const vh = videoH || 1;
  const scale = fit === 'contain' ? Math.min(view.width / vw, view.height / vh) : Math.max(view.width / vw, view.height / vh);
  const dx = view.left + (view.width - vw * scale) / 2;
  const dy = view.top + (view.height - vh * scale) / 2;
  const width = box.width * scale;
  const x = mirrored ? view.left + view.width - (dx - view.left + (box.x + box.width) * scale) : dx + box.x * scale;
  return { x, y: dy + box.y * scale, width, height: box.height * scale };
}

/**
 * Opens the camera. A phone that refuses the preferred settings (OverconstrainedError, or a chosen camera that is gone)
 * is asked once more for any camera of that side; a refusal of permission is passed on as it is.
 */
export async function openCamera(
  facing: Facing,
  deviceId?: string | null,
  md: Pick<MediaDevices, 'getUserMedia'> | undefined = navigator.mediaDevices,
  device: Device = cameraDevice(),
): Promise<MediaStream> {
  if (!md?.getUserMedia) throw Object.assign(new Error('No camera API'), { name: window.isSecureContext === false ? 'SecurityError' : 'NotSupportedError' });
  try {
    return await md.getUserMedia(cameraConstraints(facing, deviceId, device));
  } catch (e) {
    const name = (e as { name?: string } | null)?.name ?? '';
    if (name !== 'OverconstrainedError' && name !== 'ConstraintNotSatisfiedError' && !(deviceId && name === 'NotFoundError')) throw e;
    return md.getUserMedia(fallbackConstraints(facing, device));
  }
}

/** Stops every track, so the camera light goes off. */
export function stopStream(s: MediaStream | null | undefined): void {
  s?.getTracks().forEach((t) => t.stop());
}

/** The cameras of this device (names show only after permission was given). */
export async function listCameras(): Promise<MediaDeviceInfo[]> {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  } catch {
    return [];
  }
}

/** Keeps a label sharp where the phone allows it (continuous focus); quietly does nothing elsewhere. */
export function keepFocus(track: MediaStreamTrack | undefined): void {
  try {
    const caps = (track?.getCapabilities?.() ?? {}) as { focusMode?: string[] };
    if (caps.focusMode?.includes('continuous')) void track!.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined);
  } catch {
    /* not supported */
  }
}

/** Whether the camera has a torch that the page may switch on. */
export function hasTorch(track: MediaStreamTrack | undefined): boolean {
  try {
    return !!(track?.getCapabilities?.() as { torch?: boolean } | undefined)?.torch;
  } catch {
    return false;
  }
}

/** Runs a job when the browser is idle (or soon), so a heavy file loads before it is needed without slowing the page. */
export function whenIdle(job: () => void, timeoutMs = 1500): () => void {
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
  if (w.requestIdleCallback) {
    const id = w.requestIdleCallback(job, { timeout: timeoutMs });
    return () => w.cancelIdleCallback?.(id);
  }
  const t = window.setTimeout(job, 600);
  return () => window.clearTimeout(t);
}

/** A short buzz and beep: high for a good read, low for anything else. Skipped quietly where the phone does not allow it. */
export function scanFeedback(ok: boolean): void {
  try {
    navigator.vibrate?.(ok ? 60 : [80, 60, 80]);
  } catch {
    /* no vibration */
  }
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = ok ? 1320 : 330;
    g.gain.value = 0.08;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (ok ? 0.08 : 0.25));
    o.onended = () => void ctx.close();
  } catch {
    /* no sound */
  }
}
