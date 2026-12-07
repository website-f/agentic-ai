// Prima Home go-live check for one site (docs/prima-home/08; Fauzan, 5 Dec 2026 "Proceed"). Pure: the service gathers
// the facts and infra/check-golive.sh --site prints the answer. Every item is pass, fail or unknown; the check fails on
// anything but pass. Nothing here switches anything on.
import { toMs } from './time';
import type { IsoDateTime } from './types';

export type GoLiveState = 'pass' | 'fail' | 'unknown';
export interface GoLiveItem {
  key: string;
  label: string;
  state: GoLiveState;
  detail: string;
}

/** The drills the OM records for a site before go-live (W2.13, M6). */
export const GATE_DRILL_KINDS = ['offline_1h', 'offline_24h', 'spare_swap'] as const;
export type GateDrillKind = (typeof GATE_DRILL_KINDS)[number];
export const GATE_DRILL_LABEL: Record<GateDrillKind, string> = {
  offline_1h: 'Offline drill, 1 hour',
  offline_24h: 'Offline drill, 24 hours',
  spare_swap: 'Spare phone swapped in',
};
export interface GateDrill {
  at: IsoDateTime;
  by: string;
  byId: string;
  passed: boolean;
  note: string;
}

export interface GoLiveFacts {
  now: IsoDateTime;
  linkOn: boolean;
  /** null when the module is not installed. */
  tie: { active: boolean; screensOn: boolean; estateId: string | null } | null;
  keysIn: boolean;
  keysOut: boolean;
  state: { lastInAt: IsoDateTime | null; lastInEstates: string[]; lastOutAt: IsoDateTime | null; lastOutOk: boolean | null } | null;
  /** Enrolled phones of the site (null when site phone sign-in is not installed). */
  phones: { lastSeenAt: IsoDateTime | null }[] | null;
  /** null when gate settings are not installed. */
  drills: Partial<Record<GateDrillKind, GateDrill>> | null;
  cms: boolean | null;
}

/** How fresh a heartbeat or a phone's last check-in must be. */
export const GOLIVE_FRESH_MIN = 10;

export function goLiveItems(f: GoLiveFacts): GoLiveItem[] {
  const fresh = (t: IsoDateTime | null) => !!t && toMs(f.now) - toMs(t) <= GOLIVE_FRESH_MIN * 60_000;
  const items: GoLiveItem[] = [];
  const add = (key: string, label: string, state: GoLiveState, detail: string) => items.push({ key, label, state, detail });
  add('link', 'Prima Home link switched on (PRIMAHOME_LINK)', f.linkOn ? 'pass' : 'fail', f.linkOn ? 'on' : 'off on this server');
  if (!f.tie) add('tie', 'Site tied to an estate, screens on (02)', 'unknown', 'module primahome-link-v1 not installed');
  else
    add(
      'tie',
      'Site tied to an estate, screens on (02)',
      f.tie.active && f.tie.screensOn ? 'pass' : 'fail',
      !f.tie.active ? 'no active tie' : f.tie.screensOn ? `estate ${f.tie.estateId}` : 'tie active but screens off',
    );
  add(
    'keys_in',
    'Prima Home key loaded for this estate (in)',
    f.keysIn ? 'pass' : 'fail',
    f.keysIn ? 'loaded' : 'no in-key serves this estate',
  );
  add('keys_out', 'Prima Secure key loaded (out)', f.keysOut ? 'pass' : 'fail', f.keysOut ? 'loaded' : 'no out-key or Prima Home address');
  const estate = f.tie?.estateId ?? null;
  if (!f.state) {
    add('heartbeat_in', `Heartbeat from Prima Home in the last ${GOLIVE_FRESH_MIN} minutes`, 'unknown', 'no link record yet');
    add('heartbeat_out', `Heartbeat to Prima Home in the last ${GOLIVE_FRESH_MIN} minutes`, 'unknown', 'no link record yet');
  } else {
    const inOk = fresh(f.state.lastInAt) && !!estate && f.state.lastInEstates.includes(estate);
    add(
      'heartbeat_in',
      `Heartbeat from Prima Home in the last ${GOLIVE_FRESH_MIN} minutes`,
      inOk ? 'pass' : 'fail',
      f.state.lastInAt ? `last ${f.state.lastInAt}` : 'never',
    );
    const outOk = fresh(f.state.lastOutAt) && f.state.lastOutOk === true;
    add(
      'heartbeat_out',
      `Heartbeat to Prima Home in the last ${GOLIVE_FRESH_MIN} minutes`,
      outOk ? 'pass' : 'fail',
      f.state.lastOutAt ? `last ${f.state.lastOutAt}${f.state.lastOutOk === false ? ' (failed)' : ''}` : 'never',
    );
  }
  if (!f.phones) {
    add('device', 'Site phone signed in with its own key', 'unknown', 'module site-device-links-v1 not installed');
    add('spare', 'Spare phone enrolled (M6)', 'unknown', 'module site-device-links-v1 not installed');
  } else {
    const live = f.phones.filter((p) => fresh(p.lastSeenAt)).length;
    add(
      'device',
      'Site phone signed in with its own key',
      live >= 1 ? 'pass' : 'fail',
      f.phones.length ? `${f.phones.length} enrolled, ${live} seen in the last ${GOLIVE_FRESH_MIN} minutes` : 'no phone enrolled',
    );
    add('spare', 'Spare phone enrolled (M6)', f.phones.length >= 2 ? 'pass' : 'fail', `${f.phones.length} enrolled; 2 or more needed`);
  }
  for (const k of GATE_DRILL_KINDS) {
    const d = f.drills?.[k];
    if (!f.drills) add(`drill_${k}`, GATE_DRILL_LABEL[k], 'unknown', 'module gate-home-v1 not installed');
    else if (!d) add(`drill_${k}`, GATE_DRILL_LABEL[k], 'unknown', 'not recorded');
    else
      add(
        `drill_${k}`,
        GATE_DRILL_LABEL[k],
        d.passed ? 'pass' : 'fail',
        `${d.passed ? 'passed' : 'failed'} ${d.at.slice(0, 10)}: ${d.note}`.slice(0, 200),
      );
  }
  // Shown, never assumed: on or off are both a pass; not knowing is unknown.
  add(
    'cms',
    'CMS switch for panics (06) shown',
    f.cms === null ? 'unknown' : 'pass',
    f.cms === null ? 'gate settings not readable' : f.cms ? 'on' : 'off',
  );
  return items;
}
