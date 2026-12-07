/**
 * Routes for the shared site phone's Prima device code (site-device.ts; packages/core/src/site-device-links.ts).
 * The two open routes (set up with the code, open a session with the phone's key) answer "switched off" unless
 * SITE_DEVICE_SIGNIN=on. The staff routes (the OM asks, IT decides, the OM shows the code, cut off) work whenever the
 * module is installed, so phones can be prepared before the CEO switches site phones on.
 */
import {
  BadRequestException,
  Body,
  Controller,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { enrolSitePhone, fromMs, openSitePhoneSession } from '@prima/core';
import { AuthGuard, UserId, siteDeviceAdmits, type AuthedRequest } from './auth';
import { Db } from './db';
import { GuardPhoneLimiter } from './guard-phone';
import { issueSiteDeviceToken, siteDeviceConfig } from './site-device';

const limiter = new GuardPhoneLimiter(10);

function on() {
  const cfg = siteDeviceConfig();
  if (!cfg.on || !cfg.secret) throw new NotFoundException('Site phone sign-in is switched off on this server.');
  return cfg as { on: true; secret: string };
}

function limit(req: AuthedRequest, route: string) {
  if (!limiter.allow(`${req.ip ?? 'unknown'}:${route}`)) throw new HttpException('Too many tries. Wait a minute and try again.', 429);
}

const linkOf = (code: unknown): string => {
  if (typeof code !== 'string') return '';
  const s = code.toUpperCase().replace(/[\s-]/g, '');
  return `sdl-${s.slice(0, 6)}`;
};

/** Before the phone has a session. */
@Controller('api/site-device')
export class SiteDeviceOpenController {
  constructor(private db: Db) {}

  /** Set up this phone with the code the OM shows. The phone sends its own key; Prima keeps only its fingerprint. */
  @Post('enrol')
  async enrol(@Req() req: AuthedRequest, @Body() b: Record<string, unknown>) {
    on();
    limit(req, 'enrol');
    const linkId = linkOf(b?.code);
    if (!/^sdl-[2-9A-HJKMNP-Z]{6}$/.test(linkId))
      throw new BadRequestException('Type the code exactly as the OM shows it: 6 letters or digits, a dash, then 8.');
    const r = await this.db.asSiteDeviceLink(linkId, (store) =>
      enrolSitePhone(store, fromMs(Date.now()), { code: b.code, phoneKey: b.phoneKey, label: b.label }),
    );
    if (!r.ok) throw new BadRequestException(r.message);
    return r;
  }

  /** A set-up phone opens a session with its own key. */
  @Post('session')
  async session(@Req() req: AuthedRequest, @Body() b: Record<string, unknown>) {
    const cfg = on();
    limit(req, 'session');
    const linkId = typeof b?.linkId === 'string' ? b.linkId.slice(0, 20) : '';
    if (!/^sdl-[2-9A-HJKMNP-Z]{6}$/.test(linkId))
      throw new UnauthorizedException('This phone is not set up. Ask the OM for a new device code.');
    const r = await this.db.asSiteDeviceLink(linkId, (store) =>
      openSitePhoneSession(store, fromMs(Date.now()), { linkId, phoneKey: b.phoneKey }),
    );
    if (!r.ok) throw new UnauthorizedException(r.message);
    await siteDeviceAdmits(this.db, r.userId);
    return {
      token: issueSiteDeviceToken(cfg.secret, r.userId, r.linkId, Date.parse(r.expiresAt)),
      expiresAt: r.expiresAt,
      userId: r.userId,
    };
  }
}

/** Office screens: the OM asks and shows the code, IT decides, IT, the CEO or the OM cuts a phone off. */
@Controller('api/site-devices')
@UseGuards(AuthGuard)
export class SiteDeviceController {
  constructor(private db: Db) {}

  @Post(':op')
  act(@UserId() uid: string, @Param('op') op: string, @Body() b: Record<string, unknown>) {
    const input = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
    return this.db.asUser(uid, (svc, u) => svc.siteDeviceAct(u, op.slice(0, 20), input));
  }
}
