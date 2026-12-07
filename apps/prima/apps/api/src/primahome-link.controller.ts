/**
 * The signed link to Prima Home (docs/prima-home/01-link-contract.md; packages/core/src/primahome-link.ts).
 *
 * Inbound, signed with signature v2 (this feed only; the ten existing feeds keep v1):
 *   POST /api/integrations/primahome/v1/messages    { messages: [Envelope, ...] }   -> { results: [...] }
 *   POST /api/integrations/primahome/v1/heartbeat   { sentAt, estates }             -> { ok, serverTime }
 *   POST /api/integrations/primahome/v1/reconcile   { date, siteId }                -> counts and ids, both ways
 *   POST /api/integrations/primahome/v1/photo-link  { photoRef, estateId }           -> { url, expiresAt } (03)
 *   POST /api/integrations/primahome/v1/clip-link   { clipRef, estateId }            -> { url, expiresAt } (addition 28, 11)
 *   GET  /api/integrations/primahome/v1/clip/:id?k=&e=&x=&s=                         -> the camera clip, for 10 minutes (11)
 *   GET  /api/integrations/primahome/v1/photo/:id?k=&e=&x=&s=                        -> the face photo, for 10 minutes
 *   GET  /api/integrations/primahome/v1/report/:id?k=&e=&x=&s=                       -> the monthly report page, 7 days (07)
 * Each runs as the link's system sign-in (u-primahome-link), so the company walls still hold. With PRIMAHOME_LINK not
 * `on` every route answers 404. Any signature failure is 401 with no detail.
 *
 * Office (signed in): GET /api/primahome/sites/:siteId (the site's link and held list), POST .../held/:way/:id/retry
 * and .../close with a reason. IT and the OM covering the site only.
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { RULES, gateKit, usableInKey, type PrimaService, type User } from '@prima/core';
import type { Request, Response } from 'express';
import { AuthGuard, UserId } from './auth';
import { Db } from './db';
import { primaHomeConfig } from './primahome-link';
import { shareBase } from './share-links';

type RawRequest = Request & { rawBody?: Buffer };

/** The path exactly as received, without host or query string. */
function pathOf(req: RawRequest): string {
  return (req.originalUrl ?? req.url ?? '').split('?')[0];
}

/**
 * Checks the v2 signature and claims the nonce inside the same transaction as the work, so a refused call changes
 * nothing. Answers 401 with no detail on any failure.
 */
export async function verifyPrimaHomeCall(svc: PrimaService, req: RawRequest, nowMs = Date.now()): Promise<string> {
  const cfg = primaHomeConfig();
  const raw = req.rawBody;
  if (!raw) throw new UnauthorizedException();
  const r = await gateKit.verifyFeedRequest({
    method: req.method,
    path: pathOf(req),
    body: raw.toString('utf8'),
    headers: req.headers as Record<string, string | string[] | undefined>,
    now: new Date(nowMs),
    lookupSecret: async (keyId) => {
      const k = usableInKey(cfg.inKeys, keyId, nowMs);
      return k ? gateKit.utf8(k.secret) : null;
    },
    claimNonce: (keyId, nonce) => svc.primaHome.claimNonce(keyId, nonce),
  });
  if (!r.ok) throw new UnauthorizedException();
  return r.keyId;
}

@Controller('api/integrations/primahome/v1')
export class PrimaHomeFeedController {
  constructor(private db: Db) {}

  private run<R>(req: RawRequest, fn: (svc: PrimaService, u: User, keyId: string) => Promise<R>): Promise<R> {
    const cfg = primaHomeConfig();
    if (!cfg.on) throw new NotFoundException();
    return this.db.asUser(cfg.userId, async (svc, u) => {
      const keyId = await verifyPrimaHomeCall(svc, req);
      return fn(svc, u, keyId);
    });
  }

  @Post('messages')
  @HttpCode(200)
  messages(@Req() req: RawRequest, @Body() body: unknown) {
    return this.run(req, (svc, u, keyId) => svc.primaHome.receive(u, keyId, body));
  }

  @Post('heartbeat')
  @HttpCode(200)
  heartbeat(@Req() req: RawRequest, @Body() body: unknown) {
    return this.run(req, (svc, u, keyId) => svc.primaHome.heartbeatIn(u, keyId, body));
  }

  @Post('reconcile')
  @HttpCode(200)
  reconcile(@Req() req: RawRequest, @Body() body: unknown) {
    return this.run(req, (svc, u, keyId) => svc.primaHome.reconcile(u, keyId, body));
  }

  /**
   * A 10-minute link to a gate face photo (docs/prima-home/03): only for an estate the calling key serves, and only a
   * photo of a gate entry or refused entry at a site tied to that estate. 404 for anything else, with no detail.
   */
  @Post('photo-link')
  @HttpCode(200)
  photoLink(@Req() req: RawRequest, @Body() body: unknown) {
    return this.run(req, async (svc, u, keyId) => {
      const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
      const m = /^ps-photo:([A-Za-z0-9._:-]{1,160})$/.exec(String(b.photoRef ?? ''));
      const estateId = String(b.estateId ?? '');
      const key = usableInKey(primaHomeConfig().inKeys, keyId, Date.now());
      if (!m || !key || !key.sites.some((x) => x.estateId === estateId)) throw new NotFoundException();
      if (!(await svc.primaHomePhoto(u, estateId, m[1]))) throw new NotFoundException();
      const exp = Math.floor(Date.now() / 1000) + RULES.primaHomeGate.value.photoLinkMinutes * 60;
      const q = new URLSearchParams({ k: keyId, e: estateId, x: String(exp), s: photoSig(key.secret, keyId, estateId, m[1], exp) });
      return {
        url: `/api/integrations/primahome/v1/photo/${encodeURIComponent(m[1])}?${q.toString()}`,
        expiresAt: new Date(exp * 1000).toISOString(),
      };
    });
  }

  /**
   * Addition 28, built in piece 11 (Fauzan, 5 Dec 2026: "Yes. Store for 6 month"): a link to a camera clip CMS exported
   * for this estate (gate.clip or cms.clip). Prima Secure only relays it: once Prima Home answers clip.stored, or after
   * CMS-CLIPS relayDays, the bytes are gone here and the answer is 404 ("no longer kept": Prima Home has its own copy).
   */
  @Post('clip-link')
  @HttpCode(200)
  clipLink(@Req() req: RawRequest, @Body() body: unknown) {
    return this.run(req, async (svc, u, keyId) => {
      const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
      const m = /^cms-clip:([A-Za-z0-9_-]{8,80})$/.exec(String(b.clipRef ?? ''));
      const estateId = String(b.estateId ?? '');
      const key = usableInKey(primaHomeConfig().inKeys, keyId, Date.now());
      if (!m || !key || !key.sites.some((x) => x.estateId === estateId)) throw new NotFoundException();
      if (!(await svc.primaHomeClip(u, estateId, m[1]))) throw new NotFoundException();
      const exp = Math.floor(Date.now() / 1000) + RULES.cmsClips.value.linkMinutes * 60;
      const q = new URLSearchParams({ k: keyId, e: estateId, x: String(exp), s: clipSig(key.secret, keyId, estateId, m[1], exp) });
      return {
        url: `/api/integrations/primahome/v1/clip/${encodeURIComponent(m[1])}?${q.toString()}`,
        expiresAt: new Date(exp * 1000).toISOString(),
      };
    });
  }

  /** 11: the clip behind the signed 10-minute link (`ps-clip-v1`). 404 with no detail when expired, changed or gone. */
  @Get('clip/:id')
  async clip(@Param('id') id: string, @Query() q: Record<string, string>, @Res() res: Response) {
    const cfg = primaHomeConfig();
    if (!cfg.on) throw new NotFoundException();
    const exp = Number(q.x);
    const now = Math.floor(Date.now() / 1000);
    const key = typeof q.k === 'string' ? usableInKey(cfg.inKeys, q.k, Date.now()) : null;
    const max = RULES.cmsClips.value.linkMinutes * 60;
    if (
      !key ||
      !Number.isInteger(exp) ||
      exp < now ||
      exp > now + max ||
      typeof q.e !== 'string' ||
      !key.sites.some((x) => x.estateId === q.e) ||
      typeof q.s !== 'string'
    )
      throw new NotFoundException();
    const want = Buffer.from(clipSig(key.secret, key.keyId, q.e, id, exp), 'hex');
    const got = Buffer.from(/^[0-9a-f]{64}$/.test(q.s) ? q.s : '', 'hex');
    if (got.length !== want.length || !timingSafeEqual(got, want)) throw new NotFoundException();
    const clip = await this.db.asUser(cfg.userId, (svc, u) => svc.primaHomeClip(u, q.e, id));
    if (!clip) throw new NotFoundException();
    res.setHeader('Content-Type', clip.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(clip.bytes));
  }

  /** 07: the monthly security report page behind the signed 7-day link. No guard names; 404 with no detail otherwise. */
  @Get('report/:id')
  async report(@Param('id') id: string, @Query() q: Record<string, string>, @Res() res: Response) {
    const cfg = primaHomeConfig();
    if (!cfg.on) throw new NotFoundException();
    const exp = Number(q.x);
    const now = Math.floor(Date.now() / 1000);
    const key = typeof q.k === 'string' ? usableInKey(cfg.inKeys, q.k, Date.now()) : null;
    const max = RULES.homeFigures.value.reportLinkDays * 86_400;
    if (
      !key ||
      !Number.isInteger(exp) ||
      exp < now ||
      exp > now + max ||
      typeof q.e !== 'string' ||
      !key.sites.some((x) => x.estateId === q.e) ||
      typeof q.s !== 'string'
    )
      throw new NotFoundException();
    const want = Buffer.from(reportSig(key.secret, key.keyId, q.e, id, exp), 'hex');
    const got = Buffer.from(/^[0-9a-f]{64}$/.test(q.s) ? q.s : '', 'hex');
    if (got.length !== want.length || !timingSafeEqual(got, want)) throw new NotFoundException();
    const r = await this.db.asUser(cfg.userId, (svc, u) => svc.homeReportPage(u, q.e, id));
    if (!r) throw new NotFoundException();
    const body = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Security report ${esc(r.month)}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:720px;margin:24px auto;padding:0 16px;color:#111}li{margin:4px 0}.m{color:#555;font-size:14px}</style></head><body><h1>Monthly security report, ${esc(r.month)}</h1><p class="m">Checked by the operations manager on ${esc((r.checked?.at ?? '').slice(0, 10))}. Figures not recorded show as Unknown in Prima Home.</p><ul>${r.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul></body></html>`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.send(body);
  }

  @Get('photo/:id')
  async photo(@Param('id') id: string, @Query() q: Record<string, string>, @Res() res: Response) {
    const cfg = primaHomeConfig();
    if (!cfg.on) throw new NotFoundException();
    const exp = Number(q.x);
    const now = Math.floor(Date.now() / 1000);
    const key = typeof q.k === 'string' ? usableInKey(cfg.inKeys, q.k, Date.now()) : null;
    const max = RULES.primaHomeGate.value.photoLinkMinutes * 60;
    if (
      !key ||
      !Number.isInteger(exp) ||
      exp < now ||
      exp > now + max ||
      typeof q.e !== 'string' ||
      !key.sites.some((x) => x.estateId === q.e) ||
      typeof q.s !== 'string'
    )
      throw new NotFoundException();
    const want = Buffer.from(photoSig(key.secret, key.keyId, q.e, id, exp), 'hex');
    const got = Buffer.from(/^[0-9a-f]{64}$/.test(q.s) ? q.s : '', 'hex');
    if (got.length !== want.length || !timingSafeEqual(got, want)) throw new NotFoundException();
    const pic = await this.db.asUser(cfg.userId, (svc, u) => svc.primaHomePhoto(u, q.e, id));
    if (!pic) throw new NotFoundException();
    res.setHeader('Content-Type', pic.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(pic.bytes));
  }
}

/**
 * 07: the monthly report's link for Prima Home's office, good for 7 days (rule HOME-FIGURES), signed with the secret of
 * the in-key that serves the estate. Absolute, from SHARE_LINK_BASE; null when report links are off (the summary lines
 * still go).
 */
export function primaHomeReportLink(estateId: string, reportId: string, nowMs = Date.now()): string | null {
  const cfg = primaHomeConfig();
  const base = shareBase();
  if (!cfg.on || !base) return null;
  const key = cfg.inKeys.find((k) => k.sites.some((s) => s.estateId === estateId) && usableInKey(cfg.inKeys, k.keyId, nowMs));
  if (!key) return null;
  const exp = Math.floor(nowMs / 1000) + RULES.homeFigures.value.reportLinkDays * 86_400;
  const q = new URLSearchParams({
    k: key.keyId,
    e: estateId,
    x: String(exp),
    s: reportSig(key.secret, key.keyId, estateId, reportId, exp),
  });
  return `${base}/api/integrations/primahome/v1/report/${encodeURIComponent(reportId)}?${q.toString()}`;
}

function reportSig(secret: string, keyId: string, estateId: string, reportId: string, exp: number): string {
  return createHmac('sha256', secret).update(`ps-report-v1\n${keyId}\n${estateId}\n${reportId}\n${exp}`).digest('hex');
}

const esc = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** The photo link's signature: the calling key's own secret over the key, estate, photo and expiry. */
function clipSig(secret: string, keyId: string, estateId: string, clipId: string, exp: number): string {
  return createHmac('sha256', secret).update(`ps-clip-v1\n${keyId}\n${estateId}\n${clipId}\n${exp}`).digest('hex');
}

function photoSig(secret: string, keyId: string, estateId: string, photoId: string, exp: number): string {
  return createHmac('sha256', secret).update(`ps-photo-v1\n${keyId}\n${estateId}\n${photoId}\n${exp}`).digest('hex');
}

/** Sites > site > Prima Home: the tie, the screens switch, the link and the held list (02). */
@Controller('api/primahome')
@UseGuards(AuthGuard)
export class PrimaHomeOfficeController {
  constructor(private db: Db) {}

  @Get('sites/:siteId')
  site(@UserId() uid: string, @Param('siteId') siteId: string) {
    return this.db.asUser(uid, (svc, u) => svc.primaHomeSiteBoard(u, siteId.slice(0, 80)));
  }

  /** ask, decide, screens, end, keyRemoved; retry and close for a held message ({ way, id, reason }). */
  @Post('sites/:siteId/:op')
  act(@UserId() uid: string, @Param('siteId') siteId: string, @Param('op') op: string, @Body() b: Record<string, unknown>) {
    if (!['ask', 'decide', 'screens', 'end', 'keyRemoved', 'retry', 'close'].includes(op)) throw new NotFoundException();
    const input = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
    return this.db.asUser(uid, (svc, u) => svc.primaHomeSiteAct(u, siteId.slice(0, 80), op, input));
  }
}

export const PRIMAHOME_CONTROLLERS = [PrimaHomeFeedController, PrimaHomeOfficeController];
