// Access-control doors (Fauzan, 29 Nov 2026: "Ok"). The door controller, or the site gateway in front of it, pushes each
// door event as JSON to /ingest/doors/{profile}. CMS alarms on a forced door and a door held open; a door closed again
// ends the alarm. Card reads (allowed or refused) are not alarms; CMS keeps no card or person detail from them.
// Only the generic profile is set now; a brand's profile is added from its API document once the brand list is in.
// CMS never opens or locks a door (plan section 7).
import { makeEvent, stableId, type CmsEvent } from '../event';
import type { DirectoryIndex } from '../directory';

export type DoorWord = 'forced' | 'held_open' | 'closed' | 'granted' | 'denied' | 'tamper';

export interface DoorRead {
  doorId: string;
  word: DoorWord;
  at: string;
  /** The controller's own id for the event, when it sends one (so a resend is the same event). */
  ref?: string;
}

export interface DoorProfile {
  doorId: string;
  event: string;
  at: string;
  ref?: string;
  /** The brand's words for each kind of door event (lower case). */
  words: Record<string, DoorWord>;
}

export const DOOR_PROFILES: Record<string, DoorProfile> = {
  generic: {
    doorId: 'doorId',
    event: 'event',
    at: 'time',
    ref: 'eventId',
    words: {
      forced: 'forced',
      forced_open: 'forced',
      held_open: 'held_open',
      door_held: 'held_open',
      closed: 'closed',
      restored: 'closed',
      granted: 'granted',
      denied: 'denied',
      tamper: 'tamper',
    },
  },
};

const pick = (o: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), o);

export function readDoor(body: unknown, p: DoorProfile): DoorRead | { refused: string } {
  const doorId = pick(body, p.doorId);
  const ev = pick(body, p.event);
  const at = pick(body, p.at);
  const ref = p.ref ? pick(body, p.ref) : undefined;
  if (typeof doorId !== 'string' || !doorId) return { refused: 'door missing' };
  const word = typeof ev === 'string' ? p.words[ev.trim().toLowerCase()] : undefined;
  if (!word) return { refused: `door event "${String(ev).slice(0, 40)}" not known for this profile` };
  if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return { refused: 'time missing' };
  return {
    doorId,
    word,
    at: new Date(at).toISOString(),
    ref: typeof ref === 'string' || typeof ref === 'number' ? String(ref).slice(0, 80) : undefined,
  };
}

/** The event for one door read, or null for a card read (not an alarm). */
export function doorEvent(r: DoorRead, dir: DirectoryIndex, receivedAt = new Date().toISOString()): CmsEvent | null | { refused: string } {
  const dev = dir.devices.get(r.doorId);
  if (!dev || (dev.kind !== 'door' && dev.kind !== 'vault_sensor')) return { refused: `door ${r.doorId} not in the directory` };
  if (r.word === 'granted' || r.word === 'denied') return null;
  const site = dir.sites.get(dev.siteId)!;
  const vault = dev.kind === 'vault_sensor';
  const base = {
    companyId: site.companyId,
    siteId: site.id,
    deviceId: dev.id,
    source: 'door',
    occurredAt: r.at,
    receivedAt,
    id: stableId('door', dev.id, r.word, r.ref ?? r.at),
    detail: { word: r.word, vault },
  };
  switch (r.word) {
    case 'forced':
      return makeEvent({
        ...base,
        kind: vault ? 'VAULT_DOOR_UNMATCHED' : 'DOOR_FORCED',
        summary: `${vault ? 'Vault door' : 'Door'} ${dev.id} at ${site.name} opened without a card or key`,
      });
    case 'held_open':
      return makeEvent({ ...base, kind: 'DOOR_HELD_OPEN', summary: `Door ${dev.id} at ${site.name} held open` });
    case 'tamper':
      return makeEvent({ ...base, kind: 'TAMPER', summary: `Door ${dev.id} at ${site.name}: reader or controller tampered` });
    case 'closed':
      return makeEvent({ ...base, kind: 'ALARM_RESTORED', summary: `Door ${dev.id} at ${site.name} closed again` });
  }
}
