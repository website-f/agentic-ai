import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ArgumentsHost } from '@nestjs/common';
import { DomainErrors } from '../src/errors';
function run(error: unknown, req?: unknown) {
  const logged: unknown[] = [];
  let status = 0,
    body: unknown;
  const filter = new DomainErrors();
  (filter as unknown as { log: { error: (x: unknown) => void } }).log = { error: (x) => logged.push(x) };
  const response = {
    status(n: number) {
      status = n;
      return this;
    },
    json(v: unknown) {
      body = v;
    },
  };
  filter.catch(error, { switchToHttp: () => ({ getResponse: () => response, getRequest: () => req }) } as unknown as ArgumentsHost);
  return { logged, status, body };
}
test('unknown PG errors never log private row details, messages, stack, cause or tokens', () => {
  const sentinel = 'PRIVATE_EMAIL_BODY_ADDRESS_AND_TOKEN_CANARY';
  const error = Object.assign(new Error(sentinel), { code: '23514', detail: sentinel, where: sentinel, query: sentinel, cause: sentinel });
  const r = run(error);
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, { message: 'Something went wrong on the server. It has been logged.' });
  assert.equal(r.logged.length, 1);
  assert.match(String(r.logged[0]), /^server_error reference=[0-9a-f-]{36} category=database_constraint$/);
  assert.ok(!JSON.stringify(r).includes(sentinel));
});
test('logging only uses fixed classifications and never invokes arbitrary code accessors', () => {
  let read = false;
  const error = Object.defineProperty({ detail: 'PRIVATE' }, 'code', {
    get() {
      read = true;
      throw Error('PRIVATE');
    },
  });
  const a = run(error),
    b = run({
      code: 'PRIVATE',
      toString() {
        throw Error('PRIVATE');
      },
    });
  assert.equal(read, false);
  assert.equal(a.status, 500);
  assert.equal(b.status, 500);
  assert.match(String(a.logged[0]), /category=unexpected$/);
  assert.match(String(b.logged[0]), /category=unexpected$/);
  assert.notEqual(a.logged[0], b.logged[0]);
  assert.ok(!JSON.stringify([a, b]).includes('PRIVATE'));
});
test('a busy connection pool answers 503 "try again", logs a fixed category and leaks nothing', () => {
  const r = run(new Error('timeout exceeded when trying to connect'));
  assert.equal(r.status, 503);
  assert.match(String((r.body as { message: string }).message), /busy/);
  assert.match(String(r.logged[0]), /^server_busy reference=[0-9a-f-]{36} category=database_busy$/);
  // Anything else, even with similar words, stays a plain 500.
  assert.equal(run(new Error('timeout exceeded when trying to connect PRIVATE')).status, 500);
  assert.equal(run({ message: 'timeout exceeded when trying to connect' }).status, 500);
});
test('a body the reader refused answers 413 or 400, never a server error (penetration test, 29 Nov 2026)', () => {
  const big = run(Object.assign(new Error('request entity too large PRIVATE'), { type: 'entity.too.large', status: 413 }));
  assert.equal(big.status, 413);
  assert.match(String((big.body as { message: string }).message), /too large/);
  assert.equal(big.logged.length, 0);
  assert.equal(run(Object.assign(new Error('Unexpected token PRIVATE'), { type: 'entity.parse.failed', status: 400 })).status, 400);
  // A plain object with the same field is not the body reader's error.
  assert.equal(run({ type: 'entity.too.large' }).status, 500);
  assert.ok(!JSON.stringify(big).includes('PRIVATE'));
});
test('a database setup error names the object and the route, never row values (guard phone sign-in, 1 Dec 2026)', () => {
  const wall = Object.assign(new Error('new row violates row-level security policy for table "guard_phone_sessions"'), {
    code: '42501',
    routine: 'ExecWithCheckOptions',
    detail: 'PRIVATE',
    where: 'PRIVATE',
  });
  const r = run(wall, { method: 'POST', route: { path: '/api/guard-phone/sign-in' }, body: { pin: 'PRIVATE' }, url: '/api/x?PRIVATE' });
  assert.equal(r.status, 500);
  assert.deepEqual(r.body, { message: 'Something went wrong on the server. It has been logged.' });
  assert.match(
    String(r.logged[0]),
    /^server_error reference=[0-9a-f-]{36} category=database_configuration sqlstate=42501 objects=table:guard_phone_sessions wall=row_level_security routine=ExecWithCheckOptions route=POST:\/api\/guard-phone\/sign-in$/,
  );
  const missing = run(Object.assign(new Error('column "PRIVATE value" does not exist'), { code: '42703' }));
  assert.match(String(missing.logged[0]), /category=database_configuration sqlstate=42703$/);
  const table = run(Object.assign(new Error('relation "prima.consent_gates" does not exist'), { code: '42P01', table: 'bad name;' }));
  assert.match(String(table.logged[0]), /sqlstate=42P01 objects=relation:prima\.consent_gates$/);
  // Other categories keep the fixed line only, and an accessor on the request never runs.
  let read = false;
  const other = run(
    Object.assign(new Error('PRIVATE'), { code: '23505', table: 'people' }),
    Object.defineProperty({}, 'route', {
      get() {
        read = true;
        return { path: '/x' };
      },
    }),
  );
  assert.match(String(other.logged[0]), /category=database_constraint$/);
  assert.equal(read, false);
  assert.ok(!JSON.stringify([r, missing, table, other]).includes('PRIVATE'));
});
