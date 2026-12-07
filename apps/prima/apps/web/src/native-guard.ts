// The guard phone app (Fauzan, 28 Nov 2026: "We build. Publish can wait"): the same #guard-phone screen, wrapped as an
// Android and iPhone app with Capacitor (apps/guard-app). In the app a location watcher keeps running with the screen
// locked (an Android foreground service with a notification; iOS background location), so the heartbeat and the
// on-duty location keep reaching CMS. In a browser none of this runs and the screen works as before.
//
// Nothing here decides what is kept: the server still keeps a location only on duty, at most once a minute
// (OPS-GUARD-PHONE), and only with the person's signed consent when that gate is on.
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface NativeFix {
  lat: number;
  lng: number;
  accuracyM: number | null;
  atMs: number;
}

interface WatcherLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  time: number | null;
}
interface BackgroundGeolocationPlugin {
  addWatcher(
    options: {
      backgroundMessage?: string;
      backgroundTitle?: string;
      requestPermissions?: boolean;
      stale?: boolean;
      distanceFilter?: number;
    },
    callback: (position?: WatcherLocation, error?: { code?: string; message: string }) => void,
  ): Promise<string>;
  removeWatcher(options: { id: string }): Promise<void>;
  openSettings(): Promise<void>;
}

/** True only inside the Android or iPhone app, never in a browser. */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** A heartbeat is due when none was sent yet or the rule's interval has passed (5 s early is allowed for timer drift). */
export function beatDue(lastBeatMs: number | null, nowMs: number, heartbeatSec: number): boolean {
  return lastBeatMs === null || nowMs - lastBeatMs >= heartbeatSec * 1000 - 5_000;
}

/** The watcher's last fix, if it is recent enough to send instead of asking the GPS again (2 minutes). */
export function freshFix(fix: NativeFix | null, nowMs: number): NativeFix | null {
  return fix && nowMs - fix.atMs <= 120_000 ? fix : null;
}

/**
 * The link from the office, pasted or scanned: …#guard-phone?u=…&p=…&c=… Returns the three parts, or null when the
 * text is not such a link. Used in the app, where the office link cannot open the screen by itself.
 */
export function enrolLinkParts(text: string): { userId: string; phoneId: string; code: string } | null {
  const at = text.indexOf('#guard-phone?');
  if (at < 0) return null;
  const q = new URLSearchParams(text.slice(at + '#guard-phone?'.length).trim());
  const userId = q.get('u') ?? '';
  const phoneId = q.get('p') ?? '';
  const code = q.get('c') ?? '';
  return userId && phoneId && code ? { userId, phoneId, code } : null;
}

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

interface DutyBeatPlugin {
  start(options: { url: string; token: string; intervalSec: number; title: string; text: string }): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<{ running: boolean; last: string | null }>;
}
// The Android app's own on-duty service (apps/guard-app, DutyBeatService): it reads the location and sends the
// heartbeat itself, because Android pauses this screen's timers once the phone is locked (staging test, 2 Dec 2026).
const DutyBeat = registerPlugin<DutyBeatPlugin>('DutyBeat');

/** Android sends from its own service when the server address is known; iPhone and the browser do not. */
export function nativeSender(platform: string, target: { url: string; token: string } | null): boolean {
  return platform === 'android' && !!target && target.url.startsWith('https://');
}

function platform(): string {
  try {
    return Capacitor.getPlatform();
  } catch {
    return 'web';
  }
}

/**
 * Starts the locked-screen location watcher while the duty screen is signed in. Each fix goes to onFix; the caller
 * sends the heartbeat when one is due. Returns a stop function. Outside the app it does nothing.
 */
export async function watchOnDuty(
  onFix: (fix: NativeFix) => void,
  onError: (message: string) => void,
  beat?: { target: { url: string; token: string } | null; intervalSec: number },
): Promise<() => void> {
  if (!isNativeApp()) return () => {};
  if (beat && nativeSender(platform(), beat.target)) {
    // Android: the service sends the heartbeat and location itself and stops by itself when the server answers that
    // the shift has ended or the sign-in is over. The screen still sends its own beats while it is open.
    try {
      await DutyBeat.start({
        url: beat.target!.url,
        token: beat.target!.token,
        intervalSec: beat.intervalSec,
        title: 'Prima: on duty',
        text: 'Sending your duty heartbeat to CMS. Location is kept only during your shift.',
      });
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      onError(/not allowed|NOT_AUTHORIZED/i.test(m) ? 'Location is not allowed for Prima. Allow it in the phone settings.' : m);
      return () => {};
    }
    return () => void DutyBeat.stop().catch(() => {});
  }
  let id: string | null = null;
  try {
    id = await BackgroundGeolocation.addWatcher(
      {
        backgroundTitle: 'Prima: on duty',
        backgroundMessage: 'Sending your duty heartbeat to CMS. Location is kept only during your shift.',
        requestPermissions: true,
        stale: false,
        distanceFilter: 0,
      },
      (position, error) => {
        if (error)
          return onError(
            error.code === 'NOT_AUTHORIZED' ? 'Location is not allowed for Prima. Allow it in the phone settings.' : error.message,
          );
        if (position)
          onFix({
            lat: position.latitude,
            lng: position.longitude,
            accuracyM: Number.isFinite(position.accuracy) ? Math.round(position.accuracy) : null,
            atMs: position.time ?? Date.now(),
          });
      },
    );
  } catch (e) {
    onError(e instanceof Error ? e.message : String(e));
  }
  return () => {
    if (id) void BackgroundGeolocation.removeWatcher({ id }).catch(() => {});
  };
}

/** Opens the phone's settings for Prima, so the guard can allow location. */
export function openAppSettings(): void {
  if (isNativeApp()) void BackgroundGeolocation.openSettings().catch(() => {});
}
