// P150: on a laptop the clock-in camera shows and keeps the webcam's whole natural frame (no zoom), phones unchanged, and
// one location reading takes the best of the quick Wi-Fi answer and the GPS (apps/web/src/views/camera-stream.ts,
// best-fix.ts, checkin-permissions.ts). Run: node --test scripts/camera-natural.test.mjs (from apps/prima). No browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.resolve(here, '../apps/web/src');
const read = (p) => fs.readFileSync(path.join(src, p), 'utf8');

function load(file, deps = {}, sandbox = {}) {
  const out = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  vm.runInNewContext(out, { exports, require: (m) => deps[m] ?? {}, setTimeout, clearTimeout, ...sandbox });
  return exports;
}
const plain = (o) => JSON.parse(JSON.stringify(o));

const P = load('views/checkin-permissions.ts');
const C = load('views/camera-stream.ts', { './checkin-permissions': P }, { window: { isSecureContext: true }, navigator: {} });
const B = load('views/best-fix.ts', { './checkin-permissions': P });

const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test('a laptop or PC is a computer, a phone or iPad is a phone', () => {
  assert.equal(C.cameraDevice({ userAgent: WIN, maxTouchPoints: 0 }), 'computer');
  assert.equal(C.cameraDevice({ userAgent: WIN, maxTouchPoints: 10 }), 'computer', 'a touch-screen laptop is still a computer');
  assert.equal(C.cameraDevice({ userAgent: MAC, maxTouchPoints: 0 }), 'computer');
  assert.equal(C.cameraDevice({ userAgent: MAC, maxTouchPoints: 5 }), 'phone', 'an iPad says Mac with touch');
  assert.equal(C.cameraDevice({ userAgent: ANDROID, maxTouchPoints: 5 }), 'phone');
  assert.equal(C.cameraDevice({ userAgent: IPHONE, maxTouchPoints: 5 }), 'phone');
});

test('a computer asks its webcam for the natural wide frame, uncut; a phone asks as before', () => {
  const pc = plain(C.cameraConstraints('user', null, 'computer'));
  assert.deepEqual(pc.video.width, { ideal: 1280 });
  assert.deepEqual(pc.video.height, { ideal: 720 });
  assert.deepEqual(pc.video.resizeMode, { ideal: 'none' }, 'no crop-and-scale to another shape');
  assert.deepEqual(pc.video.facingMode, { ideal: 'user' });
  for (const k of ['aspectRatio', 'zoom']) assert.equal(pc.video[k], undefined, `no ${k}`);
  assert.ok(!/"exact"/.test(JSON.stringify(pc)), 'nothing exact, so no webcam refuses');
  const chosen = plain(C.cameraConstraints('user', 'cam-2', 'computer'));
  assert.deepEqual(chosen.video.deviceId, { exact: 'cam-2' });
  assert.deepEqual(chosen.video.resizeMode, { ideal: 'none' });

  const phone = plain(C.cameraConstraints('user', null, 'phone'));
  assert.deepEqual(phone.video, { facingMode: { ideal: 'user' }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } }, 'phone unchanged');
  assert.deepEqual(plain(C.cameraConstraints('user')), phone, 'phone is the default');
  const back = plain(C.cameraConstraints('environment', null, 'phone'));
  assert.deepEqual(back.video.width, { ideal: 1280 });
  assert.equal(back.video.resizeMode, undefined);

  assert.deepEqual(plain(C.fallbackConstraints('user', 'phone')), { video: { facingMode: { ideal: 'user' } }, audio: false });
  assert.deepEqual(plain(C.fallbackConstraints('user', 'computer')).video.width, { ideal: 1280 });
});

test('openCamera uses the computer sizes, and the wide fallback when a webcam refuses them', async () => {
  const calls = [];
  const md = {
    getUserMedia: async (c) => {
      calls.push(plain(c));
      if (calls.length === 1) throw Object.assign(new Error('x'), { name: 'OverconstrainedError' });
      return { ok: true };
    },
  };
  assert.deepEqual(await C.openCamera('user', null, md, 'computer'), { ok: true });
  assert.deepEqual(calls[0].video.resizeMode, { ideal: 'none' });
  assert.deepEqual(calls[1].video, { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 720 } });
});

test('the preview shows the whole frame on a computer and fills the screen on a phone', () => {
  assert.equal(C.previewFit('computer'), 'contain');
  assert.equal(C.previewFit('phone'), 'cover');
});

test('photo sizes keep the shape: a laptop frame stays wide and whole, a phone photo is as before', () => {
  // FaceCheck snapshot: at most 854 long and 480 short.
  assert.deepEqual(plain(C.fitSize(1280, 720, 854, 480)), { w: 853, h: 480, scale: 480 / 720 });
  assert.deepEqual(plain(C.fitSize(480, 640, 854, 480)), { w: 480, h: 640, scale: 1 }, 'phone portrait unchanged');
  assert.deepEqual(plain(C.fitSize(640, 480, 854, 480)), { w: 640, h: 480, scale: 1 }, 'old 4:3 webcam unchanged');
  // Clock photo (ClockPhoto compressPhoto): at most 640 long and 360 short.
  const laptop = C.fitSize(853, 480, 640, 360);
  assert.equal(laptop.w, 640);
  assert.equal(laptop.h, 360);
  assert.deepEqual(plain(C.fitSize(480, 640, 640, 360)), { w: 360, h: 480, scale: 0.75 }, 'phone 360x480 as before (480 px long side)');
  // Ratio kept within a pixel.
  for (const [w, h] of [[1920, 1080], [1280, 720], [640, 480], [720, 1280], [1000, 1000]]) {
    const r = C.fitSize(w, h, 854, 480);
    assert.ok(Math.abs(r.w / r.h - w / h) < 0.01, `${w}x${h}`);
    assert.ok(Math.max(r.w, r.h) <= 854 && Math.min(r.w, r.h) <= 480);
  }
  assert.deepEqual(plain(C.fitSize(0, 0, 854, 480)), { w: 1, h: 1, scale: 1 });
});

test('the face box lands where it is drawn on screen, for cover and contain, mirrored or not', () => {
  const view = { left: 0, top: 0, width: 1920, height: 1080 };
  // A 1280x720 frame on a 1920x1080 screen: both fits scale by 1.5 (same shape).
  const box = { x: 540, y: 200, width: 200, height: 260 };
  const k = 1.5;
  const plainBox = C.toScreen(box, view, 1280, 720, 'contain', false);
  assert.ok(Math.abs(plainBox.x - 540 * k) < 1e-6 && Math.abs(plainBox.width - 200 * k) < 1e-6);
  const mir = C.toScreen(box, view, 1280, 720, 'contain', true);
  assert.ok(Math.abs(mir.x - (1920 - (540 + 200) * k)) < 1e-6, 'mirrored around the middle');
  // Browser window narrower than 16:9 (1366x620): contain letterboxes, cover crops; both still centred.
  const short = { left: 0, top: 50, width: 1366, height: 620 };
  const c1 = C.toScreen({ x: 540, y: 260, width: 200, height: 200 }, short, 1280, 720, 'contain', false);
  const s = 620 / 720;
  assert.ok(Math.abs(c1.width - 200 * s) < 1e-6);
  assert.ok(Math.abs(c1.x + c1.width / 2 - 683) < 1e-6, 'a face in the middle of the frame is in the middle of the screen');
  const c2 = C.toScreen({ x: 540, y: 260, width: 200, height: 200 }, short, 1280, 720, 'cover', false);
  assert.ok(Math.abs(c2.width - 200 * (1366 / 1280)) < 1e-6, 'cover scales up to fill (the old zoom)');
  // Phone (cover): a 480x640 frame on a 390x844 screen scales by the height.
  const ph = C.toScreen({ x: 140, y: 220, width: 200, height: 200 }, { left: 0, top: 0, width: 390, height: 844 }, 480, 640, 'cover', true);
  assert.ok(Math.abs(ph.width - 200 * (844 / 640)) < 1e-6);
  assert.ok(Math.abs(ph.x + ph.width / 2 - 195) < 1e-6);
});

test('the face camera and the clock photo use the natural frame', () => {
  const f = read('views/FaceCheck.tsx');
  assert.ok(/data-fit=\{fit\}/.test(f), 'preview and review follow the fit');
  assert.ok(/previewFit\(cameraDevice\(\)\)/.test(f));
  assert.ok(/fitSize\(v\.videoWidth, v\.videoHeight, SNAP_LONG, SNAP_SHORT\)/.test(f), 'the photo is the whole frame');
  assert.ok(!/drawImage\(v, [^0]/.test(f), 'never drawn from a cut-out part of the frame');
  const css = read('styles/camera.css');
  assert.ok(/\.cam-video\[data-fit='contain'\][\s\S]*?object-fit: contain/.test(css));
  const ck = read('styles/checkin.css');
  const photo = ck.slice(ck.indexOf('.cph-photo {'), ck.indexOf('}', ck.indexOf('.cph-photo {')));
  assert.ok(!/aspect-ratio/.test(photo) && /object-fit: contain/.test(photo), 'the saved photo is shown in its own shape');
  const cp = read('views/ClockPhoto.tsx');
  assert.ok(/fitSize\(img\.naturalWidth \|\| 480, img\.naturalHeight \|\| 360, 640, 360\)/.test(cp));
});

// A pretend geolocation: the given events at the given times (ms). Synthetic positions only.
function fakeGeo(events) {
  const timers = [];
  let watching = 0;
  const pos = (lat, lng, accuracy) => ({ coords: { latitude: lat, longitude: lng, accuracy }, timestamp: Date.now() });
  const run = (kind, ok, fail) => {
    for (const e of events.filter((x) => x.to === kind)) timers.push(setTimeout(() => (e.code ? fail?.({ code: e.code }) : ok(pos(e.lat, e.lng, e.acc))), e.at));
  };
  return {
    cleared: () => watching,
    getCurrentPosition: (ok, fail) => run('quick', ok, fail),
    watchPosition: (ok, fail, o) => {
      run(o.enableHighAccuracy ? 'precise' : 'network', ok, fail);
      return ++watching;
    },
    clearWatch: () => undefined,
    stopAll: () => timers.forEach(clearTimeout),
  };
}

test('a laptop with only a Wi-Fi answer gets its point, with the real accuracy', async () => {
  const g = fakeGeo([
    { to: 'quick', at: 20, lat: 3.1, lng: 101.6, acc: 180 },
    { to: 'precise', at: 30, code: 3 },
  ]);
  const t0 = Date.now();
  const f = await B.bestFix(g, { settleMs: 60, limitMs: 2000 });
  assert.deepEqual(plain(f), { lat: 3.1, lng: 101.6, accuracyM: 180, problem: null });
  assert.ok(Date.now() - t0 < 1000, 'taken after the short settle, not the full limit');
  g.stopAll();
});

test('the best reading wins, and a precise one is taken at once', async () => {
  const g = fakeGeo([
    { to: 'quick', at: 10, lat: 3.1, lng: 101.6, acc: 900 },
    { to: 'network', at: 20, lat: 3.11, lng: 101.61, acc: 120 },
    { to: 'precise', at: 40, lat: 3.12, lng: 101.62, acc: 8 },
  ]);
  const f = await B.bestFix(g, { settleMs: 500, limitMs: 2000 });
  assert.equal(f.accuracyM, 8);
  assert.equal(f.lat, 3.12);
  g.stopAll();
});

test('no reading: no point, with the reason; never a made-up place', async () => {
  const none = await B.bestFix(fakeGeo([]), { limitMs: 80 });
  assert.deepEqual(plain(none), { lat: null, lng: null, accuracyM: null, problem: 'timeout' });
  const off = await B.bestFix(fakeGeo([{ to: 'precise', at: 5, code: 2 }]), { limitMs: 80 });
  assert.equal(off.problem, 'unavailable');
  assert.equal((await B.bestFix(undefined)).problem, 'unsupported');
  // Refused: blocked for the site, or the device's own location switch off while the site is allowed.
  const denied = await B.bestFix(fakeGeo([{ to: 'quick', at: 5, code: 1 }]), { limitMs: 500 }, async () => 'denied');
  assert.equal(denied.problem, 'denied');
  const systemOff = await B.bestFix(fakeGeo([{ to: 'quick', at: 5, code: 1 }]), { limitMs: 500 }, async () => 'granted');
  assert.equal(systemOff.problem, 'unavailable');
  assert.equal(P.blockedBy('denied', 'prompt'), 'denied');
  assert.equal(P.blockedBy('timeout', 'granted'), 'timeout');
  assert.match(P.locationProblemText('unavailable', 'computer', 'windows'), /Privacy & security > Location/);
});

test('check-in keeps its accuracy rules and tells a switched-off computer apart from a blocked site', () => {
  const c = read('views/CheckIn.tsx');
  assert.ok(/blockedBy\(problem, s\)/.test(c));
  assert.ok(/fix\.accuracyM > me\.maxAccuracyM/.test(c), 'the server limit still decides');
  assert.ok(/watchPosition\(\(p\) => take\(p, true\)/.test(c), 'a watch answer counts as new (a laptop Wi-Fi stamp can be old)');
  const cam = read('views/Camera.tsx');
  assert.ok(/bestFix\(/.test(cam) && !/enableHighAccuracy: true, timeout: 10000/.test(cam));
});
