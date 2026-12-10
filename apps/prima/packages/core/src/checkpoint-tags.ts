import { sha256Hex } from './audit';
import { distanceM } from './checks';
import { RULES } from './rules';
import type { PatrolCheckpoint, PatrolScan, Site } from './types';

/**
 * What the site's shared phone read from a checkpoint (Fauzan, 9 Dec 2026): the code on its NFC tag or in its QR code,
 * how it was read, the chip serial for NFC, and where the phone was.
 */
export interface CheckpointTagRead {
  tagCode: string;
  method: 'NFC' | 'QR' | 'GPS';
  tagSerial?: string | null;
  lat?: number | null;
  lng?: number | null;
  accuracyM?: number | null;
}

/**
 * The code a checkpoint is known by, from what is on its tag (Fauzan, 9 Dec 2026: "Can we just read any qr we already
 * print to put it as point?"). A short code (letters, numbers, dashes) is used as it is; any other QR content (a link,
 * a sentence) becomes Q- and 16 characters of its SHA-256, so the same printed QR always gives the same point and the
 * content itself is not stored. Null when there is nothing to read.
 */
export function tagKey(raw: string | null | undefined): string | null {
  const t = (raw ?? '').trim();
  if (!t || t.length > 500) return null;
  if (/^[A-Za-z0-9][A-Za-z0-9-]{2,39}$/.test(t)) return t.toUpperCase();
  return `Q-${sha256Hex(t).slice(0, 16).toUpperCase()}`;
}

const coord = (v: unknown, lim: number): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim;

/**
 * Where a tag was read, against the point's geotag area or, where the point has none, the site's area (Fauzan, 9 Dec
 * 2026: "only can be scan when in geotag location area"). `problem` says why a read is refused: no location from the
 * phone, or outside the area. The phone's own GPS error is allowed on top, up to the rule's slack.
 */
export function tagReadPlace(
  site: Pick<Site, 'lat' | 'lng' | 'geofenceM'>,
  cp: Pick<PatrolCheckpoint, 'name' | 'lat' | 'lng' | 'radiusM'>,
  read: Pick<CheckpointTagRead, 'lat' | 'lng' | 'accuracyM'>,
): { place: Pick<PatrolScan, 'lat' | 'lng' | 'accuracyM' | 'distanceM' | 'outsideSite'>; problem: string | null } {
  if (!coord(read.lat, 90) || !coord(read.lng, 180))
    return {
      place: { lat: null, lng: null, accuracyM: null, distanceM: null, outsideSite: false },
      problem: 'The phone gave no location. Turn on location for this app, then read the tag again.',
    };
  const acc =
    typeof read.accuracyM === 'number' && Number.isFinite(read.accuracyM) && read.accuracyM >= 0 ? Math.round(read.accuracyM) : null;
  const own = coord(cp.lat, 90) && coord(cp.lng, 180);
  const [cLat, cLng] = own ? [cp.lat as number, cp.lng as number] : [site.lat, site.lng];
  if (!coord(cLat, 90) || !coord(cLng, 180))
    return {
      place: { lat: read.lat, lng: read.lng, accuracyM: acc, distanceM: null, outsideSite: false },
      problem: 'This site has no location set, so no tag can be checked. Ask your Operations Manager to geotag the point.',
    };
  const r = RULES.checkpointTags.value;
  const radius = own ? (cp.radiusM ?? r.pointRadiusM.default) : site.geofenceM;
  const d = Math.round(distanceM(read.lat, read.lng, cLat, cLng));
  const outside = d > radius + Math.min(acc ?? 0, r.gpsSlackM);
  return {
    place: { lat: read.lat, lng: read.lng, accuracyM: acc, distanceM: d, outsideSite: outside },
    problem: outside
      ? `The phone is ${d} m from ${own ? cp.name : 'the site'}, outside its ${radius} m area. Go to the point and read the tag there.`
      : null,
  };
}
