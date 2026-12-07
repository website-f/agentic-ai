// Cameras and recorders that speak ONVIF, the open standard most CCTV brands support (Fauzan, 29 Nov 2026: "Ok" to
// building the camera alarms on the standard first; brand-only features wait for the brand list).
//
// The site gateway subscribes to each camera's ONVIF events (PullPoint) and forwards the notification XML it receives,
// as it is, to /ingest/onvif with the camera's directory id. CMS reads only the alarm topics:
//   - line crossing and intrusion areas (RuleEngine LineDetector / FieldDetector)  -> INTRUSION
//   - tamper: scene changed, view blocked, too dark, too bright, out of focus, video lost -> TAMPER, and back -> ALARM_RESTORED
// Plain motion is not an alarm (it fires all day at a busy site): it counts as a sign of life from the camera only.
// CMS never sends a command to the camera (plan section 7).
import { makeEvent, stableId, type CmsEvent, type EventKind } from '../event';
import type { DirectoryIndex } from '../directory';

export interface OnvifMessage {
  topic: string;
  utcTime: string | null;
  operation: string | null;
  source: Record<string, string>;
  data: Record<string, string>;
}

const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1] ?? null;
const unesc = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

function items(block: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!block) return out;
  for (const m of block.matchAll(/<(?:\w+:)?SimpleItem\b[^>]*>/gi)) {
    const name = attr(m[0], 'Name');
    const value = attr(m[0], 'Value');
    if (name) out[name] = unesc(value ?? '');
  }
  return out;
}

/** Reads every NotificationMessage in an ONVIF notification (namespace prefixes may be anything). */
export function parseOnvif(xml: string): OnvifMessage[] {
  const out: OnvifMessage[] = [];
  for (const nm of xml.matchAll(/<(?:\w+:)?NotificationMessage\b[\s\S]*?<\/(?:\w+:)?NotificationMessage>/gi)) {
    const block = nm[0];
    const topic = unesc(/<(?:\w+:)?Topic\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Topic>/i.exec(block)?.[1]?.trim() ?? '');
    const msgTag = /<(?:\w+:)?Message\b[^>]*\bUtcTime\s*=\s*"[^"]*"[^>]*>/i.exec(block)?.[0] ?? '';
    const source = /<(?:\w+:)?Source\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Source>/i.exec(block)?.[1];
    const data = /<(?:\w+:)?Data\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Data>/i.exec(block)?.[1];
    if (!topic) continue;
    out.push({
      topic,
      utcTime: attr(msgTag, 'UtcTime'),
      operation: attr(msgTag, 'PropertyOperation'),
      source: items(source),
      data: items(data),
    });
  }
  return out;
}

const truthy = (v: string | undefined) => v != null && /^(true|1)$/i.test(v.trim());

/** What an ONVIF topic means for CMS, from the last parts of the topic path (any namespace prefix). */
export function classify(m: OnvifMessage): { kind: EventKind; what: string } | { restore: string } | null {
  const t = m.topic.replace(/\b\w+:/g, '').toLowerCase();
  const on = Object.values(m.data).some(truthy);
  const values = Object.keys(m.data).length;
  if (/ruleengine\/linedetector\/crossed/.test(t)) return { kind: 'INTRUSION', what: 'line crossed' };
  if (/ruleengine\/fielddetector\/objectsinside/.test(t)) return on ? { kind: 'INTRUSION', what: 'someone in a watched area' } : null;
  const tamper: [RegExp, string][] = [
    [/globalscenechange/, 'camera view changed (moved or covered)'],
    [/imagetoodark/, 'picture too dark (covered or lights off)'],
    [/imagetoobright/, 'picture too bright (light shone at it)'],
    [/imagetooblurry/, 'picture out of focus'],
    [/signalloss/, 'video signal lost'],
    [/(^|\/)tamper(\/|$)|tamperdetector/, 'camera tampered'],
  ];
  for (const [re, what] of tamper) if (re.test(t)) return values === 0 || on ? { kind: 'TAMPER', what } : { restore: what };
  return null;
}

export interface OnvifResult {
  events: CmsEvent[];
  /** Motion or other messages CMS does not alarm on (still a sign of life). */
  ignored: number;
}

/** The events from one forwarded notification, for a camera or recorder in the directory. */
export function onvifEvents(
  cameraId: string,
  xml: string,
  dir: DirectoryIndex,
  receivedAt = new Date().toISOString(),
): OnvifResult | { refused: string } {
  const dev = dir.devices.get(cameraId);
  if (!dev || (dev.kind !== 'camera' && dev.kind !== 'recorder')) return { refused: `camera ${cameraId} not in the directory` };
  if (typeof xml !== 'string' || xml.length > 200_000) return { refused: 'notification missing or too large' };
  const site = dir.sites.get(dev.siteId)!;
  const msgs = parseOnvif(xml);
  if (!msgs.length) return { refused: 'no ONVIF notification message in the body' };
  const events: CmsEvent[] = [];
  let ignored = 0;
  for (const m of msgs) {
    // A camera re-sends the current state when a subscription starts ("Initialized"): not a new alarm.
    if (m.operation && /initialized/i.test(m.operation)) {
      ignored++;
      continue;
    }
    const c = classify(m);
    if (!c) {
      ignored++;
      continue;
    }
    const at = m.utcTime && !Number.isNaN(Date.parse(m.utcTime)) ? new Date(m.utcTime).toISOString() : receivedAt;
    const channel = m.source.VideoSourceConfigurationToken ?? m.source.VideoSourceToken ?? m.source.Source ?? m.source.Rule ?? '';
    const detail = {
      topic: m.topic.slice(0, 120),
      channel: channel.slice(0, 60) || null,
      rule: (m.source.Rule ?? '').slice(0, 60) || null,
    };
    const base = { companyId: site.companyId, siteId: site.id, deviceId: dev.id, source: 'onvif', occurredAt: at, receivedAt };
    if ('restore' in c)
      events.push(
        makeEvent({
          ...base,
          id: stableId('onvif', dev.id, m.topic, at, 'restore'),
          kind: 'ALARM_RESTORED',
          summary: `Camera ${dev.id} at ${site.name}: back to normal (${c.restore})`,
          detail,
        }),
      );
    else
      events.push(
        makeEvent({
          ...base,
          id: stableId('onvif', dev.id, m.topic, at, channel),
          kind: c.kind,
          summary: `Camera ${dev.id} at ${site.name}: ${c.what}`,
          detail,
        }),
      );
  }
  return { events, ignored };
}
