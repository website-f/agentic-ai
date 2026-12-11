import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { accessClosed, dateOf, fromMs, type User } from '@prima/core';
import type { AuthedRequest } from './auth';
import type { Db } from './db';

/**
 * Staging View as (Fauzan, 30 Nov 2026: "create global admin for <staff-account> so it can view as all staff to see
 * all workflow"; decision card "Build View as on real staging").
 *
 * A named Microsoft account may look at Prima as any other staff member, to see every workflow from that person's
 * seat. It is a reading tool only:
 * - Staging only: on only when VIEW_AS=on AND PRIMA_STAGE=staging; the API refuses to start with VIEW_AS=on anywhere
 *   else. Production never sets PRIMA_STAGE=staging.
 * - Only the Microsoft object IDs listed in VIEW_AS_VIEWERS, signed in with Microsoft (never a test token).
 * - Read only, twice over: any request other than GET or HEAD is refused before it reaches a route, and every
 *   database transaction of the request is opened READ ONLY, so even a GET route that writes cannot change anything.
 * - The chosen person's own rules decide what is shown (the request runs as them). No Microsoft call is made as
 *   them: the request carries no Microsoft assertion, so Outlook, Teams and SharePoint routes refuse.
 * - Every start of viewing a person goes on the audit chain under the viewer (at most once per person every 30
 *   minutes per server), with action VIEW_AS.
 * Never a system feed or a closed account.
 */
export interface ViewAsConfig {
  on: boolean;
  viewers: ReadonlySet<string>;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const VIEW_AS_HEADER = 'x-prima-view-as';
const USER_ID = /^[A-Za-z0-9_.:-]{1,100}$/;

export function viewAsConfig(env: NodeJS.ProcessEnv = process.env): ViewAsConfig {
  const asked = env.VIEW_AS === 'on';
  if (asked && env.PRIMA_STAGE !== 'staging') throw new Error('VIEW_AS=on is for staging only (PRIMA_STAGE=staging).');
  const viewers = new Set(
    (env.VIEW_AS_VIEWERS ?? '')
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter((v) => GUID.test(v)),
  );
  return { on: asked && viewers.size > 0, viewers };
}

/** Request-local scope, so the database layer can open this request's transactions READ ONLY. */
interface Scope {
  readOnly: boolean;
}
const scope = new AsyncLocalStorage<Scope>();

/** Express middleware: give each request its own scope (registered first in main.ts). */
export function viewAsScope(_req: Request, _res: Response, next: NextFunction): void {
  scope.run({ readOnly: false }, next);
}

/** True when this request is a View as request: Db.asUser then begins READ ONLY. */
export function readOnlyRequest(): boolean {
  return scope.getStore()?.readOnly === true;
}

/** Run fn with the scope marked read only (tests, and the guard when it has no middleware scope). */
function markReadOnly(): boolean {
  const s = scope.getStore();
  if (!s) return false;
  s.readOnly = true;
  return true;
}

/**
 * The audit line of each viewer>person pair, kept per server. `saved` settles only once the line is committed, and
 * every View as request of that pair waits for it, including requests that arrive while the first save is still
 * running (review, 30 Nov 2026: a view must never be served before its audit line is saved). A failed save refuses
 * every waiting request and is forgotten, so the next request tries again.
 */
const seen = new Map<string, { at: number; saved: Promise<void> }>();
const AUDIT_EVERY_MS = 30 * 60_000;
export function resetViewAsAudit(): void {
  seen.clear();
}

export interface ViewAsMark {
  viewerId: string;
  targetId: string;
}
const marks = new WeakMap<object, ViewAsMark>();
export function viewAsOf(req: object): ViewAsMark | null {
  return marks.get(req) ?? null;
}

const header1 = (req: Request, name: string): string => {
  const v = req.headers[name];
  return (Array.isArray(v) ? v[0] : v) ?? '';
};

/** Whether the request asks to view as someone. */
export function viewAsAsked(req: Request): string {
  return header1(req, VIEW_AS_HEADER).trim();
}

/**
 * Called by AuthGuard after a Microsoft sign-in was verified and linked to `viewer`. Returns the user id the request
 * runs as: the viewer when no View as is asked, otherwise the checked target. Throws when View as is asked and not
 * allowed. `cfg` is read per call so tests can change the environment.
 */
export async function applyViewAs(db: Db, req: AuthedRequest, viewer: User, oid: string, now = Date.now()): Promise<string> {
  marks.delete(req);
  const targetId = viewAsAsked(req);
  if (!targetId) return viewer.id;
  const cfg = viewAsConfig();
  if (!cfg.on || !cfg.viewers.has(oid.toLowerCase())) throw new ForbiddenException('View as is not allowed for this account.');
  return runViewAs(db, req, viewer, targetId, now);
}

/**
 * P187 (Fitri, 11 Dec 2026: "me as a system developer should not have boundaries, i can see all, and in all roles"):
 * the office's system developer (User.developer on their own u-off- account, set by the office's accounts call) may
 * View as through the office, on this server too. The same rules as above: read only twice over, never a system feed
 * or a closed account, every start audited. The office forwards the choice only for its developer and only on GET.
 */
export function officeViewer(u: User): boolean {
  return u.developer === true && u.id.startsWith('u-off-') && u.role === 'director' && !u.integration;
}

/** For a verified office call: the user id the request runs as (the viewer, or the checked View as target). */
export async function applyOfficeViewAs(db: Db, req: AuthedRequest, viewer: User, now = Date.now()): Promise<string> {
  marks.delete(req);
  const targetId = viewAsAsked(req);
  if (!targetId) return viewer.id;
  if (!officeViewer(viewer)) throw new ForbiddenException('View as is for the system developer only.');
  return runViewAs(db, req, viewer, targetId, now);
}

async function runViewAs(db: Db, req: AuthedRequest, viewer: User, targetId: string, now: number): Promise<string> {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD')
    throw new ForbiddenException('View as is read only. Choose yourself in the View as bar to make changes.');
  if (!USER_ID.test(targetId)) throw new ForbiddenException('Choose a person from the View as list.');
  if (targetId === viewer.id) return viewer.id;
  const res = await db.pool.query('SELECT data FROM prima.users WHERE id = $1', [targetId]);
  const target = res.rows[0]?.data as User | undefined;
  if (!target) throw new ForbiddenException('That person is not in Prima.');
  if (target.integration) throw new ForbiddenException('A system feed cannot be viewed as a person.');
  if (accessClosed(target, dateOf(fromMs(now)))) throw new ForbiddenException(`${target.name}'s account is closed.`);
  // Read only from here on, for every transaction this request opens. Without a scope there is no way to enforce it,
  // so refuse rather than run unguarded.
  if (!markReadOnly()) throw new ForbiddenException('View as is not available on this server.');
  const key = `${viewer.id}>${target.id}`;
  let line = seen.get(key);
  if (!line || now - line.at >= AUDIT_EVERY_MS) {
    const saved = (async () => {
      // Written before any read-only transaction exists: its own short transaction as the viewer, committed here.
      const was = scope.getStore()!;
      was.readOnly = false;
      try {
        await db.asUser(viewer.id, async (_svc, _u, store) => {
          await store.audit({
            at: fromMs(now),
            actor: viewer.name,
            companyId: null,
            action: 'VIEW_AS',
            entity: 'user',
            entityId: target.id,
            summary: `${viewer.name} viewed Prima as ${target.name} (${target.title}), read only`,
          });
        });
      } finally {
        was.readOnly = true;
      }
    })();
    line = { at: now, saved };
    seen.set(key, line);
  }
  try {
    await line.saved;
  } catch {
    if (seen.get(key) === line) seen.delete(key);
    marks.delete(req);
    throw new ServiceUnavailableException('The View as record could not be saved, so nothing is shown. Try again in a minute.');
  }
  marks.set(req, { viewerId: viewer.id, targetId: target.id });
  return target.id;
}
