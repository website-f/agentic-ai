/**
 * P81: camera and location permission for the check-in and the face check. What the browser says (Permissions API, and
 * the error a refused camera or location gives), and plain-language help to switch it back on in Chrome, Edge and
 * Safari, on Android, iPhone and computers. No React here, so it is tested on its own (scripts/checkin-permissions.test.mjs).
 */
export type PermKind = 'camera' | 'location';
/** 'unknown': this browser cannot say (Safari and Firefox often cannot for the camera); asking will tell. */
export type PermState = 'granted' | 'prompt' | 'denied' | 'unknown';

export interface Platform {
  os: 'android' | 'ios' | 'windows' | 'mac' | 'other';
  browser: 'chrome' | 'edge' | 'safari' | 'samsung' | 'firefox' | 'other';
  /** Opened inside another app (WhatsApp, Facebook, Teams ...): these often cannot use the camera or location. */
  inApp: boolean;
  /** P96: Prima's own Android or iPhone app (the wrapper adds "PrimaApp/" to the browser name): the phone asks for the
   * camera and location for the Prima app itself, and its settings are under the Prima app. */
  ownApp?: boolean;
}

export function detectPlatform(ua: string, maxTouchPoints = 0): Platform {
  const u = ua || '';
  // iPadOS reports itself as a Mac with a touch screen.
  const ios = /iPhone|iPad|iPod/i.test(u) || (/Macintosh/i.test(u) && maxTouchPoints > 1);
  const os: Platform['os'] = ios ? 'ios' : /Android/i.test(u) ? 'android' : /Windows/i.test(u) ? 'windows' : /Macintosh|Mac OS X/i.test(u) ? 'mac' : 'other';
  const browser: Platform['browser'] = /EdgiOS|EdgA|Edg\//i.test(u)
    ? 'edge'
    : /SamsungBrowser/i.test(u)
      ? 'samsung'
      : /FxiOS|Firefox\//i.test(u)
        ? 'firefox'
        : /CriOS|Chrome\//i.test(u)
          ? 'chrome'
          : /Safari\//i.test(u)
            ? 'safari'
            : 'other';
  const ownApp = /\bPrimaApp\//.test(u);
  const inApp = !ownApp && /FBAN|FBAV|Instagram|WhatsApp|Line\/|MicroMessenger|; wv\)|Teams\//i.test(u);
  return { os, browser, inApp, ownApp };
}

/** What the browser says about a permission now, without asking. Never throws. */
export async function queryPermission(kind: PermKind, nav: Pick<Navigator, 'permissions'> | undefined = typeof navigator === 'undefined' ? undefined : navigator): Promise<PermState> {
  try {
    if (!nav?.permissions?.query) return 'unknown';
    const s = await nav.permissions.query({ name: (kind === 'location' ? 'geolocation' : 'camera') as PermissionName });
    return s.state === 'granted' || s.state === 'prompt' || s.state === 'denied' ? s.state : 'unknown';
  } catch {
    return 'unknown';
  }
}

export type CameraProblem = 'denied' | 'missing' | 'busy' | 'insecure' | 'unsupported' | 'other';

/** Why the camera did not open, from getUserMedia's error. */
export function cameraProblem(e: unknown): CameraProblem {
  const name = (e as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'missing';
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy';
  if (name === 'SecurityError') return 'insecure';
  if (name === 'TypeError' || name === 'NotSupportedError') return 'unsupported';
  return 'other';
}

export const CAMERA_PROBLEM_TEXT: Record<CameraProblem, string> = {
  denied: 'The camera is blocked for Prima. Allow it with the steps below, then tap Try again.',
  missing: 'No camera was found on this device. Use a phone, or plug in a webcam, then tap Try again.',
  busy: 'Another app is using the camera (a video call, or the camera app). Close it, then tap Try again.',
  insecure: 'The camera only works on the secure Prima address (https). Open Prima from the Agentic Office.',
  unsupported: 'This browser cannot open the camera. Use Chrome, Edge or Safari.',
  other: 'The camera did not open. Tap Try again; if it still fails, restart the browser.',
};

export type LocationProblem = 'denied' | 'unavailable' | 'timeout' | 'unsupported';

/** Why the location did not come, from the GeolocationPositionError code (1 denied, 2 unavailable, 3 timeout). */
export function locationProblem(e: { code?: number } | null | undefined): LocationProblem {
  if (!e) return 'unsupported';
  return e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable';
}

/**
 * P150: the browser refused the location (code 1) although the site itself is allowed: then it is the device's own
 * location setting that is off (Windows Location services, Mac Location Services for the browser, phone Location), not
 * Prima's permission. Shown as 'unavailable' so the help points at the device setting instead of the site setting.
 */
export function blockedBy(problem: LocationProblem, siteState: PermState): LocationProblem {
  return problem === 'denied' && siteState === 'granted' ? 'unavailable' : problem;
}

export const LOCATION_PROBLEM_TEXT: Record<LocationProblem, string> = {
  denied: 'Location is blocked for Prima. Allow it with the steps below, then tap Try again.',
  unavailable: 'Your phone could not find its location. Turn on Location (GPS) in the phone settings, step near a window or outside, then try again.',
  timeout: 'Finding your location took too long. Step near a window or outside, then try again.',
  unsupported: 'This browser cannot give a location. Use Chrome, Edge or Safari.',
};

/**
 * P122 (owner, 21 Nov 2026, clocking in from the office computer): a phone finds itself by GPS; a computer has none and
 * guesses from Wi-Fi or the internet connection, and finds nothing at all when its location setting is off. So the help
 * differs: a computer is told where its location switch is, to turn on Wi-Fi, or to use the phone instead.
 */
export type Device = 'phone' | 'computer';

/** Phone or computer: by the system (Windows and Mac are computers; an iPad counts as a phone, it has the same
 * settings); otherwise a touch screen with a coarse pointer (finger) is a phone. */
export function deviceKind(p: Platform, coarsePointer = false): Device {
  if (p.ownApp || p.os === 'android' || p.os === 'ios') return 'phone';
  if (p.os === 'windows' || p.os === 'mac') return 'computer';
  return coarsePointer ? 'phone' : 'computer';
}

/** P150: this device's system and kind (phone or computer), from the browser; a phone when it cannot tell. */
export function thisDevice(): { os: Platform['os']; device: Device } {
  try {
    const p = detectPlatform(navigator.userAgent, navigator.maxTouchPoints ?? 0);
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    return { os: p.os, device: deviceKind(p, coarse) };
  } catch {
    return { os: 'other', device: 'phone' };
  }
}

/** Where a computer's location switch is. */
export function computerLocationSwitch(os: Platform['os']): string {
  if (os === 'windows') return 'Turn on Windows location: Settings > Privacy & security > Location, with Location services and "Let desktop apps access your location" on.';
  if (os === 'mac') return 'Turn on Location Services: System Settings > Privacy & Security > Location Services, on for your browser too.';
  return "Turn on location in the computer's settings.";
}

export const COMPUTER_WIFI = 'Turn on Wi-Fi, even without connecting: nearby networks let the computer find itself.';

/** What went wrong and how to fix it, for this kind of device. */
export function locationProblemText(problem: LocationProblem, device: Device, os: Platform['os']): string {
  if (device === 'phone' || problem === 'denied' || problem === 'unsupported') return LOCATION_PROBLEM_TEXT[problem];
  const first = problem === 'unavailable' ? 'This computer could not find its location; its location setting is probably off.' : 'This computer gave no location in time.';
  return `${first} ${computerLocationSwitch(os)} ${COMPUTER_WIFI} Then tap Try again.`;
}

/** What to do when the location came but is too rough to check in with. */
export function roughTips(device: Device, os: Platform['os']): string[] {
  if (device === 'computer')
    return ['This computer has no GPS: it guesses where it is from Wi-Fi or the internet connection, often kilometres off.', computerLocationSwitch(os), COMPUTER_WIFI];
  return [
    'Step near a window or outside, away from tall buildings.',
    'Turn on precise location (iPhone: Precise Location; Android: Location accuracy).',
    'Turn on Wi-Fi: it helps the phone find itself, even without connecting.',
  ];
}

export interface HelpGuide {
  id: string;
  title: string;
  steps: string[];
}

const CAMERA: HelpGuide[] = [
  {
    id: 'android-chrome',
    title: 'Chrome on Android',
    steps: [
      'Tap the icon on the left of the address bar (a lock or two sliders).',
      'Tap Permissions (or Site settings), then Camera, and choose Allow.',
      'Still blocked? Open the phone Settings > Apps > Chrome > Permissions > Camera > Allow.',
      'Come back to Prima and tap Try again.',
    ],
  },
  {
    id: 'android-edge',
    title: 'Edge on Android',
    steps: [
      'Tap the menu (···) at the bottom, then Settings > Privacy and security > Site permissions > Camera.',
      'Find this site and choose Allow.',
      'Still blocked? Phone Settings > Apps > Edge > Permissions > Camera > Allow.',
      'Come back to Prima and tap Try again.',
    ],
  },
  {
    id: 'android-samsung',
    title: 'Samsung Internet',
    steps: ['Tap the menu (three lines) > Settings > Sites and downloads > Site permissions > Camera.', 'Allow this site, come back and tap Try again.'],
  },
  {
    id: 'ios-safari',
    title: 'Safari on iPhone or iPad',
    steps: [
      'Tap aA (or the page icon) in the address bar, then Website Settings.',
      'Set Camera to Allow (or Ask).',
      'Still blocked? iPhone Settings > Apps > Safari > Camera > Allow.',
      'Come back to Prima and tap Try again.',
    ],
  },
  {
    id: 'ios-chrome',
    title: 'Chrome on iPhone or iPad',
    steps: ['Open iPhone Settings > Apps > Chrome and turn Camera on.', 'Come back to Prima, reload the page and tap Try again.'],
  },
  {
    id: 'ios-edge',
    title: 'Edge on iPhone or iPad',
    steps: ['Open iPhone Settings > Apps > Edge and turn Camera on.', 'Come back to Prima, reload the page and tap Try again.'],
  },
  {
    id: 'desktop-chrome',
    title: 'Chrome on a computer',
    steps: [
      'Click the icon on the left of the address bar (two sliders or a lock).',
      'Turn Camera on (or open Site settings and set Camera to Allow), then reload the page.',
      'On Windows, also check Settings > Privacy & security > Camera: camera access and "Let desktop apps access your camera" on.',
    ],
  },
  {
    id: 'desktop-edge',
    title: 'Edge on a computer',
    steps: [
      'Click the lock on the left of the address bar > Permissions for this site.',
      'Set Camera to Allow, then reload the page.',
      'On Windows, also check Settings > Privacy & security > Camera is on.',
    ],
  },
  {
    id: 'mac-safari',
    title: 'Safari on a Mac',
    steps: ['Safari menu > Settings > Websites > Camera.', 'Set this site to Allow, then reload the page.', 'Also check System Settings > Privacy & Security > Camera.'],
  },
];

const LOCATION: HelpGuide[] = [
  {
    id: 'android-chrome',
    title: 'Chrome on Android',
    steps: [
      'Make sure the phone Location is on: swipe down from the top and tap Location.',
      'Tap the icon on the left of the address bar > Permissions (or Site settings) > Location > Allow.',
      'Still blocked? Phone Settings > Apps > Chrome > Permissions > Location > Allow only while using the app, with "Use precise location" on.',
      'Come back to Prima and tap Try again.',
    ],
  },
  {
    id: 'android-edge',
    title: 'Edge on Android',
    steps: [
      'Make sure the phone Location is on.',
      'Tap the menu (···) > Settings > Privacy and security > Site permissions > Location, and allow this site.',
      'Still blocked? Phone Settings > Apps > Edge > Permissions > Location > Allow, precise location on.',
    ],
  },
  {
    id: 'android-samsung',
    title: 'Samsung Internet',
    steps: ['Make sure the phone Location is on.', 'Tap the menu (three lines) > Settings > Sites and downloads > Site permissions > Location, and allow this site.'],
  },
  {
    id: 'ios-safari',
    title: 'Safari on iPhone or iPad',
    steps: [
      'iPhone Settings > Privacy & Security > Location Services: on.',
      'In the same list, Safari Websites: While Using the App, with Precise Location on.',
      'In Safari, tap aA > Website Settings > Location > Allow.',
      'Come back to Prima and tap Try again.',
    ],
  },
  {
    id: 'ios-chrome',
    title: 'Chrome on iPhone or iPad',
    steps: ['iPhone Settings > Privacy & Security > Location Services > Chrome: While Using the App, with Precise Location on.', 'Come back to Prima, reload and tap Try again.'],
  },
  {
    id: 'ios-edge',
    title: 'Edge on iPhone or iPad',
    steps: ['iPhone Settings > Privacy & Security > Location Services > Edge: While Using the App, with Precise Location on.', 'Come back to Prima, reload and tap Try again.'],
  },
  {
    id: 'desktop-chrome',
    title: 'Chrome on a computer',
    steps: [
      'Click the icon on the left of the address bar and turn Location on (or Site settings > Location > Allow), then reload.',
      'On Windows, also check Settings > Privacy & security > Location: Location services on, and "Let desktop apps access your location" on.',
    ],
  },
  {
    id: 'desktop-edge',
    title: 'Edge on a computer',
    steps: ['Click the lock on the left of the address bar > Permissions for this site > Location > Allow, then reload.', 'On Windows, also check Settings > Privacy & security > Location is on.'],
  },
  {
    id: 'mac-safari',
    title: 'Safari on a Mac',
    steps: ['Safari menu > Settings > Websites > Location: set this site to Allow.', 'System Settings > Privacy & Security > Location Services: on for Safari.', 'Reload the page.'],
  },
];

/** P96: Prima's own app on a phone: its camera and location are switched on for the Prima app in the phone settings. */
const OWN_APP: Record<PermKind, HelpGuide[]> = {
  camera: [
    {
      id: 'app-android',
      title: 'Prima app on Android',
      steps: ['When the phone asks, choose Allow (or While using the app).', 'Blocked earlier? Phone Settings > Apps > Prima > Permissions > Camera > Allow.', 'Come back to Prima and tap Try again.'],
    },
    {
      id: 'app-ios',
      title: 'Prima app on iPhone or iPad',
      steps: ['When the iPhone asks, choose Allow.', 'Blocked earlier? iPhone Settings > Apps > Prima, turn Camera on.', 'Come back to Prima and tap Try again.'],
    },
  ],
  location: [
    {
      id: 'app-android',
      title: 'Prima app on Android',
      steps: [
        'Make sure the phone Location is on: swipe down from the top and tap Location.',
        'When the phone asks, choose While using the app, with Precise location on.',
        'Blocked earlier? Phone Settings > Apps > Prima > Permissions > Location > Allow only while using the app, precise location on.',
        'Come back to Prima and tap Try again.',
      ],
    },
    {
      id: 'app-ios',
      title: 'Prima app on iPhone or iPad',
      steps: ['iPhone Settings > Privacy & Security > Location Services: on.', 'In the same list, Prima: While Using the App, with Precise Location on.', 'Come back to Prima and tap Try again.'],
    },
  ],
};

/** The guide id for this device and browser. */
export function guideId(p: Platform): string {
  if (p.ownApp) return p.os === 'ios' ? 'app-ios' : 'app-android';
  if (p.os === 'ios') return p.browser === 'chrome' ? 'ios-chrome' : p.browser === 'edge' ? 'ios-edge' : 'ios-safari';
  if (p.os === 'android') return p.browser === 'edge' ? 'android-edge' : p.browser === 'samsung' ? 'android-samsung' : 'android-chrome';
  if (p.os === 'mac' && p.browser === 'safari') return 'mac-safari';
  return p.browser === 'edge' ? 'desktop-edge' : 'desktop-chrome';
}

/** Every guide for the kind, this device's first. */
export function permissionHelp(kind: PermKind, p: Platform): { mine: HelpGuide; others: HelpGuide[]; inAppNote: string | null } {
  const all = [...(p.ownApp ? OWN_APP[kind] : []), ...(kind === 'camera' ? CAMERA : LOCATION)];
  const id = guideId(p);
  const mine = all.find((g) => g.id === id) ?? all[0];
  return {
    mine,
    others: all.filter((g) => g !== mine),
    inAppNote: p.inApp ? 'You opened Prima inside another app (such as WhatsApp or Teams). Open it in Chrome, Edge or Safari instead: apps often block the camera and location.' : null,
  };
}
