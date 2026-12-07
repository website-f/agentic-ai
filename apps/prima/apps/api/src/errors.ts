import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { AccessDenied, BadRequest, NotFound, ReviewConflict, RuleBlocked, SurveyStorageMissing } from '@prima/core';
import type { Response } from 'express';
import { UnknownUser } from './db';
import { randomUUID } from 'node:crypto';

/** Only fixed categories enter logs: PG details/rows, messages, stack/cause and arbitrary object fields may contain private data. */
function safeErrorCategory(err: unknown): string {
  try {
    const code = err && typeof err === 'object' ? Object.getOwnPropertyDescriptor(err, 'code')?.value : undefined;
    if (['23502', '23503', '23505', '23514'].includes(code)) return 'database_constraint';
    if (['40001', '40P01'].includes(code)) return 'database_concurrency';
    if (['08001', '08006', '57P01', '53300'].includes(code)) return 'database_unavailable';
    if (['42P01', '42703', '42501'].includes(code)) return 'database_configuration';
  } catch {
    /* Untrusted object/proxy access must not prevent the generic error response. */
  }
  return 'unexpected';
}

/** Read one own data property of an untrusted error without running any accessor; strings only. */
function ownString(err: unknown, key: string): string | undefined {
  try {
    if (!err || typeof err !== 'object') return undefined;
    const v = Object.getOwnPropertyDescriptor(err, key)?.value;
    return typeof v === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
}

const NAME = /^[A-Za-z0-9_.]{1,80}$/;
// A name in double quotes must close right after it, and a bare name must end at a space or the end, so a part of a
// longer quoted value is never taken.
const CONFIG_OBJECT =
  /\b(relation|column|table|function|schema|sequence|view)\s+(?:"([A-Za-z0-9_.]{1,80})"|([A-Za-z0-9_.]{1,80})(?=[\s(]|$))/g;

/**
 * Which database object a setup error names (guard phone sign-in, 1 Dec 2026: the log said only "database_configuration",
 * and staging keeps no PostgreSQL log). Only for a missing table or column or a refused permission or row wall (42P01,
 * 42703, 42501), whose messages name schema objects and never row values. Nothing else from the message is kept: only
 * the SQLSTATE, the kind and name of each object that matches a plain identifier, the PostgreSQL routine (for example
 * ExecWithCheckOptions for a row wall), and the request's route pattern (no ids).
 */
function configurationDetail(err: unknown, req: unknown): string {
  const code = ownString(err, 'code');
  if (!code || !['42P01', '42703', '42501'].includes(code)) return '';
  const parts = [`sqlstate=${code}`];
  const message = ownString(err, 'message') ?? '';
  const objects = [...message.slice(0, 300).matchAll(CONFIG_OBJECT)].slice(0, 3).map((m) => `${m[1]}:${m[2] ?? m[3]}`);
  if (objects.length) parts.push(`objects=${objects.join(',')}`);
  if (/row-level security/.test(message)) parts.push('wall=row_level_security');
  for (const key of ['table', 'column', 'constraint', 'routine']) {
    const v = ownString(err, key);
    if (v && NAME.test(v)) parts.push(`${key}=${v}`);
  }
  try {
    const method = ownString(req, 'method');
    const route = req && typeof req === 'object' ? Object.getOwnPropertyDescriptor(req, 'route')?.value : undefined;
    const path = ownString(route, 'path');
    if (method && /^[A-Z]{3,7}$/.test(method) && path && /^[A-Za-z0-9_/:.-]{1,120}$/.test(path)) parts.push(`route=${method}:${path}`);
  } catch {
    /* no route */
  }
  return ' ' + parts.join(' ');
}

/**
 * Every database connection was busy for the whole wait (pg-pool's own fixed message). Read through the property
 * descriptor so no accessor on an untrusted object runs. Review G2, 3 Nov 2026: shown as "busy, try again", not a crash.
 */
function isPoolBusy(err: unknown): boolean {
  try {
    if (!(err instanceof Error)) return false;
    return Object.getOwnPropertyDescriptor(err, 'message')?.value === 'timeout exceeded when trying to connect';
  } catch {
    return false;
  }
}

/**
 * A request the body reader refused before Prima saw it (penetration test, 29 Nov 2026): too large, or not readable as
 * JSON. Read through the property descriptor so no accessor on an untrusted object runs.
 */
function bodyRefusal(err: unknown): 413 | 400 | 415 | null {
  try {
    if (!(err instanceof Error)) return null;
    const type = Object.getOwnPropertyDescriptor(err, 'type')?.value;
    if (type === 'entity.too.large') return 413;
    if (type === 'entity.parse.failed' || type === 'entity.verify.failed' || type === 'request.size.invalid') return 400;
    if (type === 'charset.unsupported' || type === 'encoding.unsupported') return 415;
  } catch {
    /* fall through to the generic answer */
  }
  return null;
}

/** Maps domain errors to HTTP. Rule blocks return the findings so the screen can show why. */
@Catch()
export class DomainErrors implements ExceptionFilter {
  private log = new Logger('DomainErrors');

  catch(err: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (err instanceof HttpException) {
      // A locked or remotely signed-out tab (rule WEB-IDLE-LOCK) tells the screen so with a fixed code.
      const body = err.getResponse();
      // P179r: the ethics declaration still to sign (ethics-gate.ts) has its own code too.
      const said = body && typeof body === 'object' ? (body as { code?: unknown }).code : undefined;
      const code = said === 'session_locked' || said === 'ethics_required' ? said : undefined;
      res.status(err.getStatus()).json(code ? { message: err.message, code } : { message: err.message });
    } else if (err instanceof RuleBlocked) {
      res.status(422).json({ message: err.message, findings: err.findings });
    } else if (err instanceof AccessDenied) {
      res.status(403).json({ message: err.message });
    } else if (err instanceof NotFound) {
      res.status(404).json({ message: err.message });
    } else if (err instanceof ReviewConflict) {
      // A stale screen: the record changed after it was shown; the screen loads it again.
      // P85: a scanned receipt names the lines that changed, so the phone can offer "scan again" or "leave out".
      const details = (err as { details?: unknown }).details;
      res.status(409).json(details && typeof details === 'object' ? { message: err.message, details } : { message: err.message });
    } else if (err instanceof BadRequest) {
      res.status(400).json({ message: err.message });
    } else if (err instanceof SurveyStorageMissing) {
      res.status(503).json({ message: err.message });
    } else if (err instanceof UnknownUser) {
      res.status(401).json({ message: 'Sign in again.' });
    } else if (bodyRefusal(err)) {
      const status = bodyRefusal(err)!;
      res.status(status).json({
        message:
          status === 413
            ? 'This is too large to send. Make the photo or file smaller (each photo up to 700 KB) and try again.'
            : status === 415
              ? 'Prima could not read what was sent. Send it as plain JSON.'
              : 'Prima could not read what was sent. Reload the page and try again.',
      });
    } else if (isPoolBusy(err)) {
      this.log.error(`server_busy reference=${randomUUID()} category=database_busy`);
      res.setHeader?.('Retry-After', '5');
      res.status(503).json({ message: 'Prima is busy right now. Please try again in a few seconds; nothing was changed.' });
    } else {
      let req: unknown;
      try {
        req = host.switchToHttp().getRequest?.();
      } catch {
        req = undefined;
      }
      this.log.error(`server_error reference=${randomUUID()} category=${safeErrorCategory(err)}${configurationDetail(err, req)}`);
      res.status(500).json({ message: 'Something went wrong on the server. It has been logged.' });
    }
  }
}
