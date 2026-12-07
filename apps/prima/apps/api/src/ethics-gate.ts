import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { ethicsCompanies, needsEthicsDeclaration, type PrimaService, type User } from '@prima/core';
import { readOnlyRequest } from './view-as';

/**
 * P179r (Fitri, 8 Dec 2026: "By right they can't access Prima if they haven't signed the RBA; it must be within their
 * consent"). Until a person has signed their own ethics declaration (RBA readiness, rule RBA-READY), the API answers
 * only what is needed to sign it: who they are (/me, which carries what to sign), the confidentiality rule, signing
 * the declaration, and the clock-out of signing out. Every other route is refused here, in Db.asUser, whichever way
 * the person came in (Prima's own sign-in, the office's "Prima inside", an AI acting for them, a direct link).
 *
 * Not asked: system connections, guards and shared site devices (needsEthicsDeclaration), staging View as (read only,
 * the viewer's own seat is not the one viewed), and any database where RBA readiness (module rba-readiness-v1) is not
 * installed. PRIMA_ETHICS_GATE=off switches the refusal off (the screen still asks).
 */
export const ETHICS_REQUIRED = 'ethics_required';

interface Scope {
  method: string;
  path: string;
}
const scope = new AsyncLocalStorage<Scope>();

/** Express middleware: remember each request's method and path for the gate (main.ts). */
export function ethicsGateScope(req: Request, _res: Response, next: NextFunction): void {
  scope.run({ method: req.method.toUpperCase(), path: (req.originalUrl ?? req.url ?? '').split('?')[0] }, next);
}

/** The routes open before signing. */
const OPEN: readonly [string, RegExp][] = [
  ['GET', /^\/api\/me\/?$/],
  ['GET', /^\/api\/me\/confidentiality\/?$/],
  ['POST', /^\/api\/me\/confidentiality\/?$/],
  ['POST', /^\/api\/ethics\/?$/],
  ['POST', /^\/api\/me\/clock\/session-end\/?$/],
];

export function openBeforeSigning(method: string, path: string): boolean {
  return OPEN.some(([m, p]) => m === method.toUpperCase() && p.test(path));
}

/**
 * People seen to have signed, per filing company, for 10 minutes (a declaration is never deleted: no DELETE grant). Kept
 * short so a database where the module was not installed yet starts asking soon after it is.
 */
const signed = new Map<string, number>();
const KEEP_MS = 10 * 60_000;
const signedKey = (user: User) => `${user.id}|${ethicsCompanies(user)[0]}`;

/** Tests: forget what this process has seen. */
export function forgetEthicsSigners(): void {
  signed.clear();
}

export class EthicsRequired extends ForbiddenException {
  constructor() {
    super({ message: 'Sign your ethics declaration (RBA) first. Prima opens once you have signed it.', code: ETHICS_REQUIRED });
  }
}

/** Throws EthicsRequired when this request is not one of the open routes and the person has not signed yet. */
export async function ethicsGate(svc: Pick<PrimaService, 'ethicsDue'>, user: User, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const req = scope.getStore();
  // Outside a web request (scheduled jobs, tests that call the service directly) there is no one to ask.
  if (!req || env.PRIMA_ETHICS_GATE === 'off') return;
  if (!needsEthicsDeclaration(user) || readOnlyRequest() || openBeforeSigning(req.method, req.path)) return;
  const key = signedKey(user);
  if ((signed.get(key) ?? 0) > Date.now()) return;
  if (await svc.ethicsDue(user)) throw new EthicsRequired();
  signed.set(key, Date.now() + KEEP_MS);
}
