/**
 * Test version only (never in the API build): a made-up Prima Home estate tied to the first site device's site, so the
 * Prima Home gate (docs/prima-home/04) can be tried in the browser. Switched on by localStorage `prima-demo-primahome`
 * = '1'. Passes, keys and the unit roll arrive through the real inbox code; the QR is signed with a throwaway key made
 * in this browser. Synthetic data only.
 */
import { gateKit, type Dataset, type PrimaHomeSite, type PrimaService } from '@prima/core';

export const DEMO_PRIMAHOME_KEY = 'prima-demo-primahome';
const ESTATE = 'est-demo';
const KEY_ID = 'ph-demo-in';
const QR_KEY = 'qk-demo';
const SEED = gateKit.toBase64Url(gateKit.utf8('demo-rotation-seed-0001'));

export function demoPrimaHomeOn(): boolean {
  try {
    return localStorage.getItem(DEMO_PRIMAHOME_KEY) === '1';
  } catch {
    return false;
  }
}

/** Ties the site of `u-dev-sasa-001` to the made-up estate with its screens on. */
export function seedDemoPrimaHome(ds: Dataset, svc: PrimaService, now: string): void {
  const dev = ds.users.find((u) => u.id === 'u-dev-sasa-001');
  const site = dev && ds.sites.find((s) => s.id === dev.siteIds[0]);
  if (!site) return;
  svc.primaHomeLinkOn = true;
  svc.primaHomeInKeys = [
    {
      keyId: KEY_ID,
      secret: 'demo-only-'.repeat(4),
      companyId: site.companyId,
      sites: [{ siteId: site.id, estateId: ESTATE }],
      notAfter: null,
    },
  ];
  ds.grants.push({
    id: 'gr-ph-demo',
    userId: 'u-primahome-link',
    companyId: site.companyId,
    scope: 'monitor',
    basis: 'Test version only',
    validFrom: now.slice(0, 10),
    validTo: '2099-12-31',
  } as Dataset['grants'][number]);
  ds.primaHomeSites.push({
    id: 'phs-DEMOSITE',
    companyId: site.companyId,
    siteId: site.id,
    siteCode: site.code,
    siteName: site.name,
    estateId: ESTATE,
    from: now.slice(0, 10),
    until: null,
    status: 'active',
    reason: 'Test version only',
    requestedBy: 'Test OM',
    requestedById: 'u-om-klang',
    requestedAt: now,
    decidedBy: 'Test company manager',
    decidedById: 'u-cm',
    decidedAt: now,
    decisionNote: 'Test version only',
    screensOn: true,
    screensLog: [],
    endedAt: null,
    endedBy: null,
    endedById: null,
    endReason: null,
    keyScopeRemovedAt: null,
    keyScopeRemovedBy: null,
  } as PrimaHomeSite);
}

export type DemoPrimaHome = {
  qr: (passId: string) => Promise<string>;
  parcelCode: (intakeId: string, unitLabel: string) => Promise<unknown>;
  panic: (opts?: { silent?: boolean; test?: boolean }) => Promise<unknown>;
  report: () => Promise<unknown>;
};

/** Test version only: the made-up watch list (06). The ID is a driving licence number; the device gets only its hash. */
export const DEMO_WATCH = { plate: 'BAD6660', licence: 'D6660001', name: 'Test Banned Person' };

/** Test version only: the courier's code for the made-up courier return (the device gets only the hash). */
export const DEMO_RETURN_CODE = '975310';

/** Test version only: Prima Home's collection code for every parcel taken in (the device gets only the hash). */
export const DEMO_PARCEL_CODE = '246810';

/** Sends the made-up estate's key, unit roll and three passes through the inbox. Returns the QR signer. */
export async function feedDemoPrimaHome(svc: PrimaService, ds: Dataset): Promise<DemoPrimaHome | null> {
  const tie = ds.primaHomeSites.find((t) => t.id === 'phs-DEMOSITE');
  if (!tie) return null;
  const pair = await gateKit.generateSigningKeyPair();
  const nowMs = Date.now();
  const at = new Date(nowMs).toISOString();
  const link = await svc.user('u-primahome-link');
  let n = 0;
  const send = (kind: string, subjectId: string, payload: Record<string, unknown>) =>
    svc.primaHome.receive(link, KEY_ID, {
      messages: [
        {
          messageId: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
          kind,
          version: 1,
          estateId: ESTATE,
          companyId: tie.companyId,
          siteId: tie.siteId,
          source: 'prima-home',
          subjectId,
          revision: 1,
          correlationId: null,
          occurredAt: at,
          sentAt: at,
          keyId: KEY_ID,
          payload,
        },
      ],
    });
  await send('passkeys.update', 'keys', {
    keys: [{ qrKeyId: QR_KEY, alg: 'Ed25519', publicKey: pair.publicRaw, validFrom: new Date(nowMs - 86_400_000).toISOString() }],
  });
  await send('units.roll', 'roll', {
    units: [
      { unitLabel: 'A-1-1', noApp: false, empty: false, plates: ['VDM1111'] },
      { unitLabel: 'A-2-3', noApp: true, empty: false, plates: [] },
      { unitLabel: 'B-5-2', noApp: false, empty: true, plates: [] },
    ],
    serviceVehicles: [{ name: 'Test Water Co', plate: 'WTR100' }],
    services: ['gate'],
    // Link addition 21: gates, bays and the extra jobs the OM agreed (all five in the test version).
    gates: [
      { name: 'Main gate', kind: 'gate', secondCheck: false },
      { name: 'Lobby A', kind: 'lobby', secondCheck: true },
    ],
    visitorBays: 12,
    guardDuties: [
      'returns',
      'lobby_food',
      'lost_found',
      'parking',
      'facility_checkin',
      'holiday_watch',
      'elderly_check',
      'escort',
      'child_alone',
    ],
    landed: null,
    // Link additions 26 and 27 (Build 4): one made-up child, and face check and phone keys switched on.
    children: [
      {
        childId: 'child-demo-1',
        unitLabel: 'A-1-1',
        firstName: 'Test Child',
        until: new Date(nowMs + 30 * 86_400_000).toISOString().slice(0, 10),
      },
    ],
    access: { plateEntry: true, phoneKey: true, faceDoor: false, faceMatch: true, gateCheckIn: true },
    autoPlates: ['VDM1111'],
  });
  // Link addition 25: a holiday watch pass and a knock (the knock rings the device).
  const today = new Date(nowMs + 8 * 3_600_000).toISOString().slice(0, 10);
  await send('guard.task', 'task:demo-watch', {
    taskId: 'task-demo-watch',
    requestRef: 'HW-0001',
    what: 'holiday_watch',
    where: 'B-5-2',
    unitLabel: 'B-5-2',
    by: new Date(nowMs + 6 * 3_600_000).toISOString(),
    from: today,
    to: today,
    dailyBy: null,
    how: null,
    text: 'Unit empty. Pass the door once and send a photo.',
    cancelled: false,
  });
  await send('guard.task', 'task:demo-knock', {
    taskId: 'task-demo-knock',
    requestRef: 'EC-0001',
    what: 'knock',
    where: 'A-2-3',
    unitLabel: 'A-2-3',
    by: new Date(nowMs + 3_600_000).toISOString(),
    from: today,
    to: today,
    dailyBy: '10:00',
    how: null,
    text: 'The resident did not check in by 10:00.',
    cancelled: false,
  });
  // Link additions 15, 17, 22: a booking, a courier return, an estate event and a lost item.
  await send('booking.upserted', 'booking:demo-1', {
    bookingId: 'bk-demo-1',
    facility: 'BBQ pit 1',
    unitLabel: 'A-1-1',
    startsAt: new Date(nowMs - 1_800_000).toISOString(),
    endsAt: new Date(nowMs + 3 * 3_600_000).toISOString(),
    guests: 8,
    qrToken: 'demo-booking',
  });
  await send('return.upserted', 'return:demo-1', {
    returnId: 'ret-demo-1',
    unitLabel: 'A-1-1',
    courier: 'Test Courier',
    trackingNo: 'TC000111',
    codeSalt: 'demo-ret-salt',
    codeHash: await gateKit.hashPassCode('demo-ret-salt', DEMO_RETURN_CODE),
  });
  await send('event.upserted', 'event:demo-1', {
    eventId: 'ev-demo-1',
    title: 'Test residents meeting',
    place: 'Multipurpose hall',
    startsAt: new Date(nowMs + 2 * 3_600_000).toISOString(),
    endsAt: new Date(nowMs + 4 * 3_600_000).toISOString(),
    expectedHeads: 40,
    outsideGuests: 0,
    cancelled: false,
  });
  await send('lost.upserted', 'lost:demo-1', {
    itemId: 'lost-demo-1',
    title: 'Test blue umbrella',
    place: 'Lobby A',
    photoRef: null,
    status: 'claimed',
    claimantName: 'Test Resident',
    claimantUnit: 'A-1-1',
  });
  await send('unit.rule', 'A-1-1-riders', { unitLabel: 'A-1-1', rule: 'let_riders_in', on: true });
  await send('unit.rule', 'A-2-3-parcels', { unitLabel: 'A-2-3', rule: 'no_parcels', on: true });
  const salt = 'demo-salt';
  const pass = async (passId: string, guestName: string, code: string, over: Record<string, unknown> = {}) =>
    send('pass.upserted', passId, {
      passId,
      unitLabel: 'A-1-1',
      guestName,
      plate: null,
      purpose: 'Family visit',
      kind: 'guest',
      validFrom: new Date(nowMs - 3_600_000).toISOString(),
      validTo: new Date(nowMs + 12 * 3_600_000).toISOString(),
      entriesAllowed: 1,
      qrKeyId: QR_KEY,
      rotationSeed: SEED,
      codeSalt: salt,
      codeHash: await gateKit.hashPassCode(salt, code),
      flags: [],
      ...over,
    });
  await send('watchlist.upserted', 'watch-demo-1', {
    entryId: 'watch-demo-1',
    plate: DEMO_WATCH.plate,
    name: null,
    reasonCode: 'banned_by_mc',
    until: null,
    idKind: null,
    idLast4: null,
    idSalt: null,
    idHash: null,
  });
  await send('watchlist.upserted', 'watch-demo-2', {
    entryId: 'watch-demo-2',
    plate: null,
    name: DEMO_WATCH.name,
    reasonCode: 'police_report',
    until: null,
    idKind: 'licence',
    idLast4: DEMO_WATCH.licence.slice(-4),
    idSalt: 'demo-watch-salt',
    idHash: await gateKit.watchIdHash('demo-watch-salt', 'licence', DEMO_WATCH.licence),
  });
  await pass('pass-demo-1', 'Test Guest One', '123456', { peopleExpected: 2, timeAllowedMin: 120 });
  await pass('pass-demo-2', 'Test Guest Two', '654321');
  return {
    qr: async (passId: string) => {
      const claims = {
        v: 1 as const,
        passId,
        estateId: ESTATE,
        revision: 1,
        qrKeyId: QR_KEY,
        validFrom: Math.floor((nowMs - 3_600_000) / 1000),
        validTo: Math.floor((nowMs + 12 * 3_600_000) / 1000),
      };
      const signed = await gateKit.signPass(claims, pair.privatePkcs8);
      return gateKit.qrText(signed, await gateKit.rotatingCode(gateKit.fromBase64Url(SEED), Date.now()));
    },
    // Acts as Prima Home after a parcel is taken in: the resident's code goes to the app, the device gets the hash.
    // Acts as a resident pressing panic in Prima Home (06); the site device rings.
    panic: async (opts = {}) => {
      const panicId = `pnc-demo-${Date.now().toString(36)}`;
      const t = new Date().toISOString();
      return send('panic.raised', panicId, {
        panicId,
        unitLabel: 'A-1-1',
        residentName: 'Test Resident',
        phoneMasked: '01X-XXX 1234',
        callRef: null,
        place: { kind: 'unit', label: 'Block A, level 1, unit 1', lat: null, lng: null },
        silent: !!opts.silent,
        medicalNote: null,
        safeContact: opts.silent ? 'do_not_call' : 'call',
        pressedAt: t,
        test: !!opts.test,
      });
    },
    report: async () => {
      const reportId = `rpt-demo-${Date.now().toString(36)}`;
      return send('resident.report', reportId, {
        reportId,
        unitLabel: 'A-1-1',
        kind: 'suspicious',
        place: 'Car park B, near the bins',
        text: 'Test: someone trying car doors.',
        photoRef: null,
        at: new Date().toISOString(),
      });
    },
    parcelCode: async (intakeId: string, unitLabel: string) =>
      send('parcel.code', `home-${intakeId}`, {
        parcelId: `home-${intakeId}`.slice(0, 80),
        intakeId,
        unitLabel,
        salt: `ps-${intakeId}`.slice(0, 64),
        codeHash: await gateKit.hashPassCode(`ps-${intakeId}`.slice(0, 64), DEMO_PARCEL_CODE),
        attemptsLeft: null,
      }),
  };
}
