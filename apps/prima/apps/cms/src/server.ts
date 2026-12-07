// HTTP server for the CMS app. Two kinds of caller:
// - Feeds (site gateways, cloud adaptors, Prima): every call signed (X-Api-Key, X-Timestamp, X-Signature), refused if not.
// - Operators: a personal key per operator (CMS_OPERATOR_KEYS), or, when CMS_ENTRA_SIGN_IN=true, Microsoft (Entra)
//   sign-in with MFA admitted only by Prima's desk roster (operator-sign-in.ts, E7). There is no command route: CMS
//   cannot open gates or arm panels.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createTcpServer, type Server as TcpServer } from 'node:net';
import { createHash, timingSafeEqual } from 'node:crypto';
import { problems, verify, type CmsEvent } from './event';
import { directoryProblems, type Directory } from './directory';
import { Hub, HubError } from './hub';
import { assess } from './assistant';
import { localModelConfig, shiftBriefing, type Briefing, type LocalModelConfig } from './local-model';
import { GateLists, PROFILES, plateEvent, readFromJson, type Vehicle, type Visitor } from './adaptors/anpr';
import { onvifEvents } from './adaptors/onvif';
import { DOOR_PROFILES, doorEvent, readDoor } from './adaptors/doors';
import { fixEvents, type Fix, type Route } from './adaptors/tracker';
import { handleFrame } from './adaptors/sia-dc09';
import { CSS, PAGE, SCRIPT } from './dashboard';
import { answerNoClip, exportClip, pullClipRequests, recorderConfig, type ExportAsk, type RecorderConfig } from './clips';
import { primaConfig, type PrimaLinkConfig } from './prima-link';
import {
  cmsEntraConfig,
  rosterAccess,
  SignInError,
  tenantKeys,
  verifyOperatorToken,
  type CmsEntraConfig,
  type KeySource,
} from './operator-sign-in';

export const MAX_BODY = 256 * 1024;
/** How long one shift briefing from the in-house model is reused before a new one is asked for. */
export const BRIEFING_REUSE_MS = 60_000;

export interface ServerConfig {
  /** Operator key -> operator name. With Microsoft sign-in on: empty, or the one sealed break-glass key. */
  operators: Map<string, string>;
  /** Operator Microsoft sign-in (E7). Absent or null: off, keys as before. */
  entra?: CmsEntraConfig | null;
  /** The tenant's signing keys (tests replace it). */
  entraKeys?: KeySource;
  /** With Microsoft sign-in on, the sealed key is accepted only while CMS_BREAK_GLASS=true. */
  breakGlass?: boolean;
  gateway: { key: string; secret: string };
  prima: { key: string; secret: string };
  /** The CMS's own in-house model for the shift briefing (local-model.ts). Absent or null: off. */
  localModel?: LocalModelConfig | null;
  /** Sending to the in-house model (tests replace it). */
  modelFetch?: Parameters<typeof shiftBriefing>[3];
  /**
   * The phone fallback (call sheet and calls written by phone). Off unless CMS_PHONE_FALLBACK=on: keep it off on shared
   * desks until the two-operator hand-over in an outage has passed on staging (review of PR #263, 2 Dec 2026).
   */
  phoneFallback?: boolean;
  /** The link to Prima Secure (prima-link.ts), for camera clips to Prima Home (clips.ts). Absent or null: clips off. */
  primaLink?: PrimaLinkConfig | null;
  /** Where clips are fetched from on the site recorders (clips.ts). */
  recorder?: RecorderConfig;
  /** Fetching from the recorder and sending to Prima Secure (tests replace them). */
  clipFetch?: Parameters<typeof exportClip>[4]['fetch'];
  clipSend?: Parameters<typeof exportClip>[4]['send'];
}

/** Reads the configuration from the environment. Refuses to start without operator keys and feed secrets. */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const entra = cmsEntraConfig(env);
  const breakGlass = env.CMS_BREAK_GLASS === 'true';
  const raw = env.CMS_OPERATOR_KEYS;
  if (!raw && !entra) throw new Error('CMS_OPERATOR_KEYS is not set (JSON: {"<key>":"<operator name>"}).');
  const obj = (raw ? JSON.parse(raw) : {}) as Record<string, string>;
  const operators = new Map(Object.entries(obj).filter(([k, v]) => k.length >= 24 && typeof v === 'string' && v.trim()));
  if (!entra && !operators.size) throw new Error('CMS_OPERATOR_KEYS has no usable key (each key at least 24 characters).');
  // Cut-over (plan section 3.7): with Microsoft sign-in on, personal keys are refused at start, except one sealed
  // break-glass key while CMS_BREAK_GLASS=true.
  if (entra && raw && !breakGlass)
    throw new Error('Microsoft sign-in is on: remove CMS_OPERATOR_KEYS, or set CMS_BREAK_GLASS=true with the one sealed key.');
  if (entra && breakGlass && operators.size !== 1)
    throw new Error('CMS_BREAK_GLASS=true needs exactly one sealed key in CMS_OPERATOR_KEYS.');
  const need = (n: string) => {
    const v = env[n];
    if (!v) throw new Error(`${n} is not set.`);
    return v;
  };
  return {
    operators,
    entra,
    breakGlass,
    gateway: { key: need('CMS_GATEWAY_KEY'), secret: need('CMS_GATEWAY_SECRET') },
    prima: { key: need('PRIMA_TO_CMS_KEY'), secret: need('PRIMA_TO_CMS_SECRET') },
    localModel: localModelConfig(env),
    phoneFallback: env.CMS_PHONE_FALLBACK === 'on',
    primaLink: primaConfig(env),
    recorder: recorderConfig(env),
  };
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'Body too large.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new HttpError(400, 'Body is not JSON.');
  }
}

function send(res: ServerResponse, status: number, body: unknown, type = 'application/json'): void {
  const text = type === 'application/json' ? JSON.stringify(body) : String(body);
  res.writeHead(status, {
    'content-type': `${type}; charset=utf-8`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  res.end(text);
}

function sameText(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

export interface AppState {
  hub: Hub;
  lists: GateLists;
  routes: Map<string, Route>;
  /** Saves the hub (persist.ts). Called before any change is answered 2xx; a failed save answers 503 instead. */
  persist?: () => void;
  /** The last shift briefing and the one being made (kept with the app state so every request shares it). */
  briefing?: { pending: Promise<Briefing> | null; last: Briefing | null; at: number };
  /** Every use of the break-glass key while Microsoft sign-in is on (reported to the CEO). */
  breakGlassUses?: { at: string; operator: string; path: string }[];
}

export function handler(cfg: ServerConfig, state: AppState, clock: () => number = Date.now) {
  const { hub, lists, routes } = state;
  const save = () => {
    if (!state.persist) return;
    try {
      state.persist();
    } catch {
      throw new HttpError(503, 'CMS could not save this change; send it again.');
    }
  };
  /** A change is acknowledged only once it is saved. */
  const saved = (res: ServerResponse, body: unknown) => {
    save();
    return send(res, 200, body);
  };

  const keys = cfg.entra ? (cfg.entraKeys ?? tenantKeys(cfg.entra.tenantId)) : null;
  /** The operator's name. A change (any POST) needs a current seat when Microsoft sign-in is on. */
  const operator = async (req: IncomingMessage): Promise<string> => {
    const h = String(req.headers.authorization ?? '');
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    const path = new URL(req.url ?? '/', 'http://cms.local').pathname;
    if (cfg.entra && keys && token.split('.').length === 3) {
      try {
        const oid = await verifyOperatorToken(token, cfg.entra, keys, clock());
        const who = rosterAccess(oid, hub.directory.d.desk, clock(), cfg.entra.graceMin);
        if (req.method !== 'GET' && !who.canAct) throw new SignInError(403, 'You are not on a CMS seat now: you may look, not act.');
        return who.name;
      } catch (e) {
        if (e instanceof SignInError) throw new HttpError(e.status, e.message);
        throw e;
      }
    }
    if (token && (!cfg.entra || cfg.breakGlass))
      for (const [k, name] of cfg.operators)
        if (sameText(k, token)) {
          if (cfg.entra) (state.breakGlassUses ??= []).push({ at: new Date(clock()).toISOString(), operator: name, path });
          return name;
        }
    throw new HttpError(401, cfg.entra ? 'Sign in with Microsoft.' : 'Operator key not accepted.');
  };

  const signedBy = (req: IncomingMessage, body: string, who: { key: string; secret: string }) => {
    if (!verify(req.headers as Record<string, unknown>, body, who.key, who.secret, clock()))
      throw new HttpError(401, 'Feed key or signature not valid.');
  };

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', 'http://cms.local');
      const path = url.pathname;
      if (req.method === 'GET' && path === '/') return send(res, 200, PAGE, 'text/html');
      if (req.method === 'GET' && path === '/app.js') return send(res, 200, SCRIPT, 'text/javascript');
      if (req.method === 'GET' && path === '/app.css') return send(res, 200, CSS, 'text/css');
      if (req.method === 'GET' && path === '/healthz') return send(res, 200, { ok: true });

      if (req.method === 'GET' && path === '/api/state') {
        await operator(req);
        return send(res, 200, {
          queue: hub.queue(),
          notifications: hub.notifications.slice(-50).reverse(),
          health: hub.deviceHealth(),
          gaps: hub.gaps.slice(-50).reverse(),
          refused: hub.refused.slice(-50).reverse(),
          primaRejected: hub.primaLink.parked.slice(-50).reverse(),
          breakGlassUses: (state.breakGlassUses ?? []).slice(-50).reverse(),
          phoneFallback: !!cfg.phoneFallback,
        });
      }

      if (req.method === 'GET' && path === '/api/kpis') {
        await operator(req);
        try {
          return send(res, 200, hub.kpis({ from: url.searchParams.get('from') ?? undefined, to: url.searchParams.get('to') ?? undefined }));
        } catch (e) {
          if (e instanceof HubError) throw new HttpError(400, e.message);
          throw e;
        }
      }

      // Shift handover at the desk: who is handing over to whom (roster from Prima), and the two steps.
      if (req.method === 'GET' && path === '/api/handover') {
        const who = await operator(req);
        return send(res, 200, { operator: who, ...hub.deskHandover() });
      }
      if (req.method === 'POST' && (path === '/api/handover/give' || path === '/api/handover/take')) {
        const who = await operator(req);
        const body = json((await readBody(req)) || '{}') as Record<string, unknown>;
        try {
          if (path === '/api/handover/give') return saved(res, hub.giveHandover(who, String(body.note ?? '')));
          if (typeof body.agree !== 'boolean') throw new HttpError(400, 'Say whether you agree (true or false).');
          return saved(res, hub.takeHandover(who, body.agree, String(body.note ?? '')));
        } catch (e) {
          if (e instanceof HubError) throw new HttpError(400, e.message);
          throw e;
        }
      }

      // Phone fallback (Fauzan, 2 Dec 2026): the call sheet the desk browser keeps, and the calls written while cut off.
      if (req.method === 'GET' && path === '/api/callsheet') {
        await operator(req);
        if (!cfg.phoneFallback) throw new HttpError(404, 'The phone fallback is off on this CMS (CMS_PHONE_FALLBACK).');
        return send(res, 200, hub.callSheet());
      }
      if (req.method === 'POST' && path === '/api/phone-calls') {
        const who = await operator(req);
        if (!cfg.phoneFallback) throw new HttpError(404, 'The phone fallback is off on this CMS (CMS_PHONE_FALLBACK).');
        const body = json((await readBody(req)) || '{}') as Record<string, unknown>;
        try {
          return saved(res, hub.addPhoneCalls(who, body.calls as unknown[]));
        } catch (e) {
          if (e instanceof HubError) throw new HttpError(400, e.message);
          throw e;
        }
      }
      if (req.method === 'GET' && path === '/api/phone-calls') {
        await operator(req);
        if (!cfg.phoneFallback) throw new HttpError(404, 'The phone fallback is off on this CMS (CMS_PHONE_FALLBACK).');
        return send(res, 200, { calls: hub.phoneCalls.slice(-100).reverse() });
      }

      if (req.method === 'GET' && path === '/api/assistant') {
        await operator(req);
        return send(res, 200, assess(hub, clock()));
      }

      if (req.method === 'GET' && path === '/api/assistant/briefing') {
        await operator(req);
        // One request to the in-house model at a time, and a briefing is reused for a minute, so several operators
        // pressing the button do not queue up work on the model server.
        const t = clock();
        const briefing = (state.briefing ??= { pending: null, last: null, at: 0 });
        if (!briefing.pending && (!briefing.last || t - briefing.at > BRIEFING_REUSE_MS))
          briefing.pending = shiftBriefing(assess(hub, t), cfg.localModel ?? null, t, cfg.modelFetch)
            .then((b) => {
              briefing.last = b;
              briefing.at = t;
              return b;
            })
            .finally(() => {
              briefing.pending = null;
            });
        return send(res, 200, briefing.pending ? await briefing.pending : briefing.last);
      }

      if (req.method === 'POST' && path === '/api/assistant/feedback') {
        const who = await operator(req);
        const body = json((await readBody(req)) || '{}') as Record<string, unknown>;
        if (typeof body.useful !== 'boolean') throw new HttpError(400, 'Say whether the finding was useful (true or false).');
        try {
          return saved(
            res,
            hub.assistantFeedback(who, String(body.key ?? ''), body.useful, typeof body.note === 'string' ? body.note : ''),
          );
        } catch (e) {
          if (e instanceof HubError) throw new HttpError(400, e.message);
          throw e;
        }
      }

      // Camera clips for Prima Home (clips.ts): requests to answer, an export, a "no clip" answer. Off without the link.
      if (path.startsWith('/api/clips/')) {
        const who = await operator(req);
        const link = cfg.primaLink ?? null;
        if (!link) throw new HttpError(404, 'Clips for Prima Home are off: the Prima link is not set on this CMS server.');
        const sendFn = (cfg.clipSend ?? fetch) as Parameters<typeof exportClip>[4]['send'];
        if (req.method === 'GET' && path === '/api/clips/requests') {
          const r = await pullClipRequests(link, sendFn, clock());
          if (r.error) throw new HttpError(502, `Prima Secure: ${r.error}`);
          return send(res, 200, { requests: r.requests });
        }
        const body = json((await readBody(req)) || '{}') as Record<string, unknown>;
        const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
        if (req.method === 'POST' && path === '/api/clips/export') {
          const ev = str(body.eventId) ? [...hub.allEvents()].find((e) => e.id === body.eventId) : undefined;
          if (str(body.eventId) && !ev) throw new HttpError(400, 'CMS has no event with that id.');
          const ask: ExportAsk = {
            siteId: str(body.siteId) ?? ev?.siteId ?? '',
            deviceId: str(body.deviceId) ?? ev?.deviceId ?? '',
            from: String(body.from ?? ''),
            to: String(body.to ?? ''),
            reason: String(body.reason ?? ''),
            requestId: str(body.requestId),
            gateRef: str(body.gateRef),
            eventId: ev?.id ?? null,
            clipUrl: ev && ev.deviceId === (str(body.deviceId) ?? ev.deviceId) ? (ev.clipUrl ?? null) : null,
          };
          if (ev && ask.siteId !== ev.siteId) throw new HttpError(400, 'That event is at another site.');
          const r = await exportClip(ask, who, link, cfg.recorder ?? { template: null, auth: null }, {
            fetch: (cfg.clipFetch ?? fetch) as Parameters<typeof exportClip>[4]['fetch'],
            send: sendFn,
            now: clock,
          });
          return send(
            res,
            r.status === 'sent' ? 200 : r.status === 'refused' ? 400 : 502,
            r.status === 'sent' ? r : { ...r, error: r.reason },
          );
        }
        if (req.method === 'POST' && path === '/api/clips/none') {
          const r = await answerNoClip(
            {
              siteId: String(body.siteId ?? ''),
              requestId: String(body.requestId ?? ''),
              reason: String(body.reason ?? ''),
              note: String(body.note ?? ''),
            },
            who,
            link,
            sendFn,
            clock(),
          );
          if (!r.ok) throw new HttpError(400, r.error ?? 'Not sent');
          return send(res, 200, { ok: true });
        }
        throw new HttpError(404, 'Not found');
      }

      const alarmAction = /^\/api\/alarms\/([^/]+)\/(acknowledge|actioned|close|escalate)$/.exec(path);
      if (req.method === 'POST' && alarmAction) {
        const who = await operator(req);
        const body = json((await readBody(req)) || '{}') as Record<string, string>;
        const id = decodeURIComponent(alarmAction[1]);
        try {
          switch (alarmAction[2]) {
            case 'acknowledge':
              return saved(res, hub.acknowledge(id, who));
            case 'actioned':
              return saved(res, hub.actioned(id, who, String(body.by ?? '')));
            case 'close':
              return saved(res, hub.close(id, who, body.outcome as 'real' | 'false', String(body.note ?? '')));
            default:
              return saved(res, { escalatedTo: hub.escalate(id, who, String(body.reason ?? '')) });
          }
        } catch (e) {
          if (e instanceof HubError) throw new HttpError(400, e.message);
          throw e;
        }
      }

      if (req.method === 'POST' && path.startsWith('/ingest/')) {
        const body = await readBody(req);
        if (path === '/ingest/directory') {
          signedBy(req, body, cfg.prima);
          const d = json(body);
          const bad = directoryProblems(d);
          if (bad.length) throw new HttpError(400, bad.slice(0, 10).join('; '));
          hub.replaceDirectory(d as Directory);
          return saved(res, { ok: true });
        }
        signedBy(req, body, cfg.gateway);
        const data = json(body) as Record<string, unknown>;
        switch (path) {
          case '/ingest/events': {
            const list = Array.isArray(data.events) ? (data.events as CmsEvent[]) : [];
            let stored = 0;
            const refused: string[] = [];
            for (const e of list) {
              const bad = problems(e);
              if (bad.length) {
                hub.refuse(String((e as Partial<CmsEvent>)?.source ?? 'gateway'), bad.join('; '));
                refused.push(bad.join('; '));
                continue;
              }
              const r = hub.ingest(e);
              if (r.stored) stored++;
              else if (r.refused) refused.push(r.refused.join('; '));
            }
            return saved(res, { stored, refused });
          }
          case '/ingest/heartbeat':
            for (const id of Array.isArray(data.deviceIds) ? data.deviceIds : [])
              if (typeof id === 'string') hub.heartbeat(id, new Date(clock()));
            return saved(res, { ok: true });
          case '/ingest/lists/vehicles':
            lists.setVehicles(Array.isArray(data.vehicles) ? (data.vehicles as Vehicle[]).filter((v) => typeof v?.plate === 'string') : []);
            return saved(res, { ok: true });
          case '/ingest/lists/visitors':
            lists.setVisitors(
              Array.isArray(data.visitors) ? (data.visitors as Visitor[]).filter((v) => typeof v?.siteId === 'string') : [],
            );
            return saved(res, { ok: true });
          case '/ingest/routes':
            for (const r of Array.isArray(data.routes) ? (data.routes as Route[]) : [])
              if (typeof r?.trackerId === 'string' && Array.isArray(r.points)) routes.set(r.trackerId, r);
            return saved(res, { ok: true });
          case '/ingest/tracker': {
            const out = fixEvents(
              data as unknown as Fix,
              hub.directory,
              routes.get(String(data.trackerId)),
              new Date(clock()).toISOString(),
            );
            if ('refused' in out) {
              hub.refuse('tracker', out.refused);
              throw new HttpError(400, out.refused);
            }
            hub.heartbeat(String(data.trackerId), new Date(clock()));
            for (const e of out) hub.ingest(e);
            return saved(res, { events: out.length });
          }
          case '/ingest/onvif': {
            const out = onvifEvents(String(data.cameraId ?? ''), String(data.xml ?? ''), hub.directory, new Date(clock()).toISOString());
            if ('refused' in out) {
              hub.refuse('onvif', out.refused);
              throw new HttpError(400, out.refused);
            }
            hub.heartbeat(String(data.cameraId), new Date(clock()));
            for (const e of out.events) hub.ingest(e);
            return saved(res, { events: out.events.length, ignored: out.ignored });
          }
          case '/ingest/ja/clock-in':
            if (!hub.clockIn(String(data.shiftId), String(data.at)))
              throw new HttpError(400, 'Shift not in the directory, or time not valid.');
            return saved(res, { ok: true });
          case '/ingest/ja/checkpoint':
            if (!hub.checkpoint(String(data.roundId), String(data.at)))
              throw new HttpError(400, 'Patrol round not in the directory, or time not valid.');
            return saved(res, { ok: true });
          default: {
            const door = /^\/ingest\/doors\/([a-z0-9-]+)$/.exec(path);
            if (door) {
              const profile = DOOR_PROFILES[door[1]];
              if (!profile) throw new HttpError(404, `No door profile ${door[1]}.`);
              const read = readDoor(data, profile);
              if ('refused' in read) {
                hub.refuse(`door-${door[1]}`, read.refused);
                throw new HttpError(400, read.refused);
              }
              const e = doorEvent(read, hub.directory, new Date(clock()).toISOString());
              if (e && 'refused' in e) {
                hub.refuse(`door-${door[1]}`, e.refused);
                throw new HttpError(400, e.refused);
              }
              hub.heartbeat(read.doorId, new Date(clock()));
              if (e) hub.ingest(e);
              return saved(res, { kind: e ? e.kind : null });
            }
            const anpr = /^\/ingest\/anpr\/([a-z0-9-]+)$/.exec(path);
            if (anpr) {
              const profile = PROFILES[anpr[1]];
              if (!profile) throw new HttpError(404, `No ANPR profile ${anpr[1]}.`);
              const read = readFromJson(data, profile);
              if ('refused' in read) {
                hub.refuse(`anpr-${anpr[1]}`, read.refused);
                throw new HttpError(400, read.refused);
              }
              const e = plateEvent(read, hub.directory, lists, new Date(clock()).toISOString());
              if ('refused' in e) {
                hub.refuse(`anpr-${anpr[1]}`, e.refused);
                throw new HttpError(400, e.refused);
              }
              hub.heartbeat(read.cameraId, new Date(clock()));
              hub.ingest(e);
              return saved(res, { verdict: e.detail.verdict, kind: e.kind });
            }
          }
        }
      }
      throw new HttpError(404, 'Not found.');
    } catch (e) {
      if (e instanceof HttpError) {
        // Refused feed calls are security evidence: keep them too, but a failed save never changes the answer.
        if (e.status === 400 && req.method === 'POST') {
          try {
            state.persist?.();
          } catch {
            /* the next save keeps it */
          }
        }
        return send(res, e.status, { error: e.message });
      }
      return send(res, 500, { error: 'Something went wrong.' });
    }
  };
}

export function startHttp(cfg: ServerConfig, state: AppState, port: number): Server {
  const s = createServer((req, res) => void handler(cfg, state)(req, res));
  s.listen(port);
  return s;
}

/** SIA DC-09 receiver for alarm panels on TCP. Each frame ends with CR; every readable frame gets an ACK, others a NAK. */
export function startDc09(hub: Hub, port: number, persist?: () => void): TcpServer {
  const s = createTcpServer((sock) => {
    let buf = '';
    sock.setEncoding('latin1');
    sock.on('data', (chunk: string) => {
      buf += chunk;
      if (buf.length > 64 * 1024) return sock.destroy();
      let end: number;
      while ((end = buf.indexOf('\r')) >= 0) {
        const raw = buf.slice(0, end + 1);
        buf = buf.slice(end + 1);
        const start = raw.indexOf('\n');
        const out = handleFrame(start >= 0 ? raw.slice(start) : raw, hub.directory);
        if (out.deviceId) hub.heartbeat(out.deviceId);
        if (out.refused) hub.refuse('sia-dc09', out.refused);
        if (out.event) hub.ingest(out.event);
        // The panel is told ACK only once the event is saved; without the save it gets no answer and sends again.
        try {
          persist?.();
        } catch {
          return sock.destroy();
        }
        sock.write(out.reply, 'latin1');
      }
    });
    sock.on('error', () => sock.destroy());
  });
  s.listen(port);
  return s;
}
