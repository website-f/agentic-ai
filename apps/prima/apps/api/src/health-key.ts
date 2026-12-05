// Health detail key (security checklist item 3, 1 Dec 2026). GET /api/health stays open: Azure's probes and the
// go-live check only need "the API answers and reads its database". The detail pages (release, schema, files, company
// office, org links) show module names and versions only, never data, but are still a map of what is installed. When
// HEALTH_DETAIL_KEY is set (16+ characters), they answer only a request carrying the same value in the
// x-prima-health-key header; the deploy job and infra scripts send it from their own secret. Unset, they stay open as
// before, so nothing changes until the key is set on the API and in the deploy job together.
import { CanActivate, ExecutionContext, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';

export const HEALTH_KEY_HEADER = 'x-prima-health-key';

/** The configured key, or null when the detail pages are open (unset, blank or too short to be a real key). */
export function healthDetailKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const k = (env.HEALTH_DETAIL_KEY ?? '').trim();
  return k.length >= 16 ? k : null;
}

/** Whether a request's header value opens the detail pages. Compares fixed-length digests, so timing says nothing. */
export function healthDetailAllowed(given: unknown, env: NodeJS.ProcessEnv = process.env): boolean {
  const key = healthDetailKey(env);
  if (!key) return true;
  if (typeof given !== 'string' || !given) return false;
  const a = createHash('sha256').update(given.trim()).digest();
  const b = createHash('sha256').update(key).digest();
  return timingSafeEqual(a, b);
}

@Injectable()
export class HealthDetailGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const raw = req.headers[HEALTH_KEY_HEADER];
    // Answer as if the page were not there, so a caller without the key learns nothing about what is installed.
    if (!healthDetailAllowed(Array.isArray(raw) ? raw[0] : raw)) throw new NotFoundException();
    return true;
  }
}
