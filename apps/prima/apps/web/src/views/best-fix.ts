/**
 * P150 (Fitri, 29 Nov 2026: "most important the location must be detectable", clocking from a laptop): one location
 * reading, the best within a few seconds, for the screens that need one point (My clock readings, work-from-home place,
 * site photos, surveys, SOS). It was one precise-only request of 10 s: a laptop has no GPS, so a precise request often
 * gave nothing in time and the screen said "no location". Now, side by side:
 * - the quick answer the browser already has (Wi-Fi or network, up to 20 s old),
 * - a precise watch (GPS on a phone),
 * - a network watch (Wi-Fi on a laptop, cell towers on a phone).
 * The best (smallest accuracy circle) is taken: at once when within `goodM`, otherwise `settleMs` after the first
 * reading. Its real accuracy is always passed on (a rough Wi-Fi guess is never made to look precise); the screens and
 * the server judge it by their own rules. With no reading at all it says why (blocked, switched off, or no answer).
 * Never a made-up place: no reading, no point.
 * No React here, so it is tested on its own (scripts/camera-stream.test.mjs).
 */
import { blockedBy, locationProblem, type LocationProblem, type PermState } from './checkin-permissions';

export type GeoSource = Pick<Geolocation, 'watchPosition' | 'clearWatch' | 'getCurrentPosition'>;

export interface BestFix {
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  /** Why there is no point (null when there is one). */
  problem: LocationProblem | null;
}

export interface BestFixOptions {
  /** Give up after this long with no reading at all. */
  limitMs?: number;
  /** After the first reading, look this much longer for a better one. */
  settleMs?: number;
  /** Precise enough to stop looking at once. */
  goodM?: number;
  /** A reading the browser already has counts when at most this old. */
  freshMs?: number;
}

const NONE = (problem: LocationProblem): BestFix => ({ lat: null, lng: null, accuracyM: null, problem });

export function bestFix(geo: GeoSource | null | undefined, o: BestFixOptions = {}, permission?: () => Promise<PermState>): Promise<BestFix> {
  const limitMs = o.limitMs ?? 12_000;
  const settleMs = o.settleMs ?? 2_500;
  const goodM = o.goodM ?? 30;
  const freshMs = o.freshMs ?? 20_000;
  return new Promise((resolve) => {
    if (!geo) return resolve(NONE('unsupported'));
    let best: GeolocationPosition | null = null;
    let done = false;
    let settle: ReturnType<typeof setTimeout> | null = null;
    let lastError: GeolocationPositionError | null = null;
    const watches: number[] = [];
    const stop = () => {
      done = true;
      for (const w of watches) {
        try {
          geo.clearWatch(w);
        } catch {
          /* already gone */
        }
      }
      clearTimeout(limit);
      if (settle !== null) clearTimeout(settle);
    };
    const finish = () => {
      if (done) return;
      stop();
      if (!best) return resolve(NONE(lastError ? locationProblem(lastError) : 'timeout'));
      resolve({ lat: best.coords.latitude, lng: best.coords.longitude, accuracyM: Math.round(best.coords.accuracy), problem: null });
    };
    const take = (p: GeolocationPosition) => {
      if (done || !Number.isFinite(p.coords.latitude) || !Number.isFinite(p.coords.longitude)) return;
      if (!best || p.coords.accuracy < best.coords.accuracy) best = p;
      if (best.coords.accuracy <= goodM) return finish();
      if (settle === null) settle = setTimeout(finish, settleMs);
    };
    const fail = (e: GeolocationPositionError) => {
      if (done) return;
      lastError = e;
      if (e.code !== 1) return; // no answer yet, or not found: the other requests keep looking until the limit
      stop();
      // Refused although Prima is allowed: the device's own location setting is off (common on a laptop).
      if (!permission) return resolve(NONE('denied'));
      permission().then(
        (s) => resolve(NONE(blockedBy('denied', s))),
        () => resolve(NONE('denied')),
      );
    };
    const limit = setTimeout(finish, limitMs);
    try {
      geo.getCurrentPosition(take, fail, { enableHighAccuracy: false, maximumAge: freshMs, timeout: Math.min(limitMs, 8_000) });
    } catch {
      /* the watches still run */
    }
    try {
      watches.push(geo.watchPosition(take, fail, { enableHighAccuracy: true, maximumAge: 0, timeout: limitMs }));
      watches.push(geo.watchPosition(take, fail, { enableHighAccuracy: false, maximumAge: freshMs, timeout: limitMs }));
    } catch {
      /* the quick answer may still come */
    }
  });
}
