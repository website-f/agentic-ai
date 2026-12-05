'use strict';
// Staging test guard (Fauzan, 30 Nov 2026: "ok" to a test guard sign-in on staging that gets past the IT pilot).
// One-off Azure Container Apps job step, started only by infra/staging-test-guard.sh. Never imported by the API, its
// startup or db-setup. Staging only: the target is checked before any connection, exactly as the staging catch-up does.
//
//   plan                                          read only: companies, their usable sites, whether the test guard is there
//   plan <company id>                             read only: that company's sites with a location and a post
//   execute TEST_GUARD_STAGING <company id> <site id>
//   execute TEST_GUARD_STAGING <company id> new <lat> <lng>   also makes a synthetic test site and post there (Fauzan,
//                                                 30 Nov 2026: no staging company had a site with a location and a post)
// (Positional only: the az CLI takes any job argument starting with "--" as its own option.)
//
// execute, in one transaction as the restricted owner prima_owner (row walls apply, set to that one company only):
//  1. one synthetic guard person p-test-guard-<company>, staff number TEST-GUARD-1, name "Test Guard (synthetic)",
//     active, at the site's branch, no PIN and no face yet (the office sets the PIN in People, as for any guard);
//  2. their own-view guard sign-in, made by the same guardLoginFor the bulk guard sign-in script uses;
//  3. published duty shifts at that site's first post for today and the next 6 days, 09:00-18:00 Malaysia time,
//     written as +08:00 times like every other shift (Fauzan, 2 Dec 2026: the first run wrote UTC "Z" times, which
//     screens show as 01:00-10:00; a later run corrects this guard's existing shifts);
//  4. each of this guard's shifts excused for a no-show (Fauzan, 2 Dec 2026, "Yes"): the test guard signs in on the
//     phone but never clocks in, so without this the site's person in charge gets a no-show alert every 5 minutes;
//  5. one audit entry. Anything already right is left as it is, so a second run changes nothing.
// Output is one JSON line per step with fixed fields only: never a URL, password, server message or personal data.
const path = require('node:path');
const { parseTarget, Refusal, ADMIN, OWNER } = require('../staging-catch-up/catch-up.cjs');

const CONFIRM = 'TEST_GUARD_STAGING';
const ROOT = path.resolve(__dirname, '../..');
const STAFF_NO = 'TEST-GUARD-1';
const NAME = 'Test Guard (synthetic)';
const DAYS = 7;
const MYT_MS = 8 * 3600_000;
const need = (ok, code) => { if (!ok) throw new Refusal(code); };
const q = async (c, sql, args) => (await c.query(sql, args)).rows;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;

/** Today in Malaysia, and the next days. */
function days(nowMs, n = DAYS) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(new Date(nowMs + MYT_MS + i * 86_400_000).toISOString().slice(0, 10));
  return out;
}

/** Everything execute writes, from the chosen site and post; pure, so the plan and the tests see the same records. */
function records(core, { companyId, site, postId, nowMs }) {
  const today = days(nowMs, 1)[0];
  const person = {
    id: `p-test-guard-${companyId}`.slice(0, 120), companyId, branchId: site.branchId, staffNo: STAFF_NO, name: NAME,
    nationality: 'MY', idMasked: '', dob: '1990-01-01', phone: '', role: 'guard', status: 'active', hiredOn: today,
    pinHash: null, faceEnrolledOn: null,
  };
  const user = core.guardLoginFor(person);
  const shifts = days(nowMs).map((date) => {
    return {
      id: `sh-test-guard-${companyId}-${date}`.slice(0, 120), companyId, siteId: site.id, postId, personId: person.id, date,
      ...shiftTimes(core, date), status: 'published',
    };
  });
  return { person, user, shifts };
}

/** 09:00-18:00 Malaysia time on that date, in the +08:00 form every other shift uses. */
function shiftTimes(core, date) {
  return { start: core.myt(date, '09:00'), end: core.myt(date, '18:00') };
}

/** The no-show excuse for one of the test guard's shifts: it closes the alert, as a company's own Excused does. */
function excuse(core, shift) {
  return {
    id: `fu-test-guard-${shift.id}`.slice(0, 120), companyId: shift.companyId, siteId: shift.siteId, postId: shift.postId ?? null,
    shiftId: shift.id, attendanceId: null, personId: shift.personId, date: shift.date, issue: 'NO_SHOW', kind: 'EXCUSED',
    at: shift.start, by: 'Staging test guard job', byDesk: 'company',
    note: 'Synthetic test guard for the guard phone test: no clock-in is expected (staging only).',
    replacementShiftId: null, replacementPersonId: null, discipline: null,
  };
}

function parseArgs(args) {
  const [mode, ...rest] = args;
  if (mode === 'plan') {
    need(rest.length <= 1 && (rest.length === 0 || ID.test(rest[0])), 'COMPANY_ID');
    return { mode, company: rest[0] };
  }
  need(mode === 'execute' && (rest.length === 3 || rest.length === 5) && rest[0] === CONFIRM, 'USE_EXECUTE_CONFIRM');
  need(ID.test(rest[1]), 'COMPANY_ID');
  if (rest.length === 5) {
    need(rest[2] === 'new', 'SITE_ID');
    const num = (v) => (/^-?\d{1,3}(\.\d{1,7})?$/.test(v) ? Number(v) : NaN);
    const lat = num(rest[3]), lng = num(rest[4]);
    // Malaysia only, so a typed-in-the-wrong-order pair is refused.
    need(lat >= 0.8 && lat <= 7.5 && lng >= 99.5 && lng <= 119.5, 'LOCATION_NOT_IN_MALAYSIA');
    return { mode, company: rest[1], site: 'new', lat, lng };
  }
  need(ID.test(rest[2]) && rest[2] !== 'new', 'SITE_ID');
  return { mode, company: rest[1], site: rest[2] };
}

/** As primaadmin: become the restricted owner for this transaction only, behind the given companies' walls. */
async function asOwner(c, companyIds, readOnly) {
  await c.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
  await c.query("SET LOCAL lock_timeout='10s'");
  await c.query("SET LOCAL statement_timeout='60s'");
  const [me] = await q(c, 'SELECT session_user=$1 AS admin_ok', [ADMIN]);
  need(me && me.admin_ok, 'ADMIN_IDENTITY');
  await c.query(`SET LOCAL ROLE ${OWNER}`);
  const [r] = await q(c, 'SELECT current_user=$1 AS owner_ok, NOT rolbypassrls AND NOT rolsuper AS walls_apply FROM pg_roles WHERE rolname=current_user', [OWNER]);
  need(r && r.owner_ok && r.walls_apply, 'OWNER_ROLE');
  await c.query("SELECT set_config('app.company_ids', $1, true)", [companyIds.join(',')]);
}

/** The companies the group's sign-ins name (prima.users and prima.grants sit outside the walls). */
async function knownCompanies(c) {
  const rows = await q(c, `SELECT DISTINCT x AS id FROM (
      SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(data->'companyIds')='array' THEN data->'companyIds' ELSE '[]'::jsonb END) AS x FROM prima.users
      UNION SELECT company_id FROM prima.grants) s WHERE x ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$' ORDER BY 1`);
  return rows.map((r) => r.id);
}

async function plan(c, company, log) {
  await asOwner(c, company ? [company] : [], true);
  try {
    // The owner reads the sign-ins (no wall there), then sets the wall to the companies they name.
    if (!company) await c.query("SELECT set_config('app.company_ids', $1, true)", [(await knownCompanies(c)).join(',')]);
    const companies = await q(c, `SELECT co.id, co.data->>'code' AS code, co.data->>'name' AS name, coalesce((co.data->>'isPilot')::boolean,false) AS pilot,
        (SELECT count(*)::int FROM prima.sites s WHERE s.company_id=co.id AND jsonb_typeof(s.data->'lat')='number' AND jsonb_typeof(s.data->'lng')='number'
          AND EXISTS (SELECT 1 FROM prima.posts p WHERE p.company_id=co.id AND p.data->>'siteId'=s.id)) AS usable_sites,
        (SELECT count(*)::int FROM prima.people p WHERE p.company_id=co.id AND p.data->>'role'='guard') AS guards,
        EXISTS (SELECT 1 FROM prima.people p WHERE p.id='p-test-guard-'||co.id) AS test_guard
      FROM prima.companies co WHERE co.id = ANY (prima.visible_companies()) ORDER BY co.id`);
    need(!company || companies.length === 1, 'COMPANY_NOT_FOUND');
    for (const co of companies) log({ step: 'plan', company: co.id, code: co.code, name: co.name, pilot: co.pilot, usableSites: co.usable_sites, guards: co.guards, testGuard: co.test_guard });
    if (company) {
      const sites = await q(c, `SELECT s.id, s.data->>'code' AS code, s.data->>'name' AS name, (s.data->>'geofenceM')::int AS geofence_m,
          (SELECT p.id FROM prima.posts p WHERE p.company_id=s.company_id AND p.data->>'siteId'=s.id ORDER BY p.id LIMIT 1) AS post
        FROM prima.sites s WHERE s.company_id=$1 AND jsonb_typeof(s.data->'lat')='number' AND jsonb_typeof(s.data->'lng')='number' ORDER BY s.id`, [company]);
      for (const s of sites) if (s.post) log({ step: 'plan', company, site: s.id, code: s.code, name: s.name, geofenceM: s.geofence_m, post: s.post });
    }
  } finally {
    await c.query('ROLLBACK');
  }
  return { status: 'plan_only' };
}

/** The synthetic test site and its post, at the company's first branch (a synthetic branch only when it has none). */
function testSite(companyId, branchId, lat, lng) {
  const site = {
    id: `s-test-guard-${companyId}`.slice(0, 120), companyId, branchId, code: 'TEST-SITE', name: 'Test site (synthetic)',
    client: 'Synthetic test, staging only', address: '', lat, lng, risk: 'low', armed: false, geofenceM: 200,
  };
  const post = { id: `po-test-guard-${companyId}`.slice(0, 120), companyId, siteId: site.id, name: 'Test post (synthetic)', shiftStructure: 'A', guardsPerShift: 1 };
  return { site, post };
}

async function execute(c, core, PgStore, { company, site: siteArg, lat, lng }, nowMs, log) {
  await asOwner(c, [company], false);
  try {
    await c.query('SELECT pg_advisory_xact_lock(4177002)');
    const [co] = await q(c, 'SELECT id FROM prima.companies WHERE id = $1 AND id = ANY (prima.visible_companies())', [company]);
    need(co, 'COMPANY_NOT_FOUND');
    const made = { branch: 0, site: 0, post: 0, person: 0, signIn: 0, shifts: 0, shiftTimes: 0, excused: 0 };
    let siteId = siteArg;
    if (siteArg === 'new') {
      let [b] = await q(c, 'SELECT id FROM prima.branches WHERE company_id=$1 ORDER BY id LIMIT 1', [company]);
      if (!b) {
        b = { id: `b-test-guard-${company}`.slice(0, 120) };
        await c.query('INSERT INTO prima.branches (id, company_id, data) VALUES ($1, $2, $3)', [b.id, company,
          { id: b.id, companyId: company, name: 'Test branch (synthetic)', model: 'B', state: 'Selangor', status: 'active' }]);
        made.branch = 1;
      }
      const t = testSite(company, b.id, lat, lng);
      siteId = t.site.id;
      if (!(await q(c, 'SELECT 1 FROM prima.sites WHERE id=$1', [t.site.id])).length) {
        await c.query('INSERT INTO prima.sites (id, company_id, data) VALUES ($1, $2, $3)', [t.site.id, company, t.site]);
        made.site = 1;
      }
      if (!(await q(c, 'SELECT 1 FROM prima.posts WHERE id=$1', [t.post.id])).length) {
        await c.query('INSERT INTO prima.posts (id, company_id, data) VALUES ($1, $2, $3)', [t.post.id, company, t.post]);
        made.post = 1;
      }
    }
    const [s] = await q(c, 'SELECT data FROM prima.sites WHERE id=$1 AND company_id=$2', [siteId, company]);
    need(s, 'SITE_NOT_FOUND');
    const site = s.data;
    need(typeof site.lat === 'number' && typeof site.lng === 'number' && typeof site.branchId === 'string', 'SITE_HAS_NO_LOCATION');
    const [br] = await q(c, 'SELECT 1 FROM prima.branches WHERE id=$1 AND company_id=$2', [site.branchId, company]);
    need(br, 'SITE_BRANCH_NOT_FOUND');
    const [post] = await q(c, "SELECT id FROM prima.posts WHERE company_id=$1 AND data->>'siteId'=$2 ORDER BY id LIMIT 1", [company, siteId]);
    need(post, 'SITE_HAS_NO_POST');
    const r = records(core, { companyId: company, site, postId: post.id, nowMs });

    // The staff number must be free in the company, unless it is this test guard already.
    const taken = await q(c, "SELECT id FROM prima.people WHERE company_id=$1 AND upper(trim(data->>'staffNo'))=$2 AND id<>$3", [company, STAFF_NO, r.person.id]);
    need(taken.length === 0, 'STAFF_NUMBER_TAKEN');
    if (!(await q(c, 'SELECT 1 FROM prima.people WHERE id=$1', [r.person.id])).length) {
      await c.query('INSERT INTO prima.people (id, company_id, data) VALUES ($1, $2, $3)', [r.person.id, company, r.person]);
      made.person = 1;
    }
    const [u] = await q(c, 'SELECT data FROM prima.users WHERE id=$1', [r.user.id]);
    if (u) need(u.data.personId === r.person.id && u.data.role === 'guard' && !u.data.integration, 'SIGN_IN_ID_TAKEN');
    else {
      await c.query('INSERT INTO prima.users (id, data) VALUES ($1, $2)', [r.user.id, r.user]);
      made.signIn = 1;
    }
    for (const sh of r.shifts) {
      if ((await q(c, 'SELECT 1 FROM prima.shifts WHERE id=$1', [sh.id])).length) continue;
      await c.query('INSERT INTO prima.shifts (id, company_id, data) VALUES ($1, $2, $3)', [sh.id, company, sh]);
      made.shifts++;
    }
    // Every shift of this test guard, also from an earlier run: correct the times, then excuse the no-show.
    const mine = await q(c, "SELECT id, data FROM prima.shifts WHERE company_id=$1 AND data->>'personId'=$2 AND id LIKE 'sh-test-guard-%' ORDER BY id", [company, r.person.id]);
    for (const row of mine) {
      const t = shiftTimes(core, row.data.date);
      if (row.data.start !== t.start || row.data.end !== t.end) {
        await c.query('UPDATE prima.shifts SET data = data || $2::jsonb WHERE id=$1', [row.id, JSON.stringify(t)]);
        made.shiftTimes++;
      }
      const fu = excuse(core, { ...row.data, ...t });
      if (!(await q(c, 'SELECT 1 FROM prima.attendance_followups WHERE id=$1', [fu.id])).length) {
        await c.query('INSERT INTO prima.attendance_followups (id, company_id, data) VALUES ($1, $2, $3)', [fu.id, company, fu]);
        made.excused++;
      }
    }
    if (Object.values(made).some((n) => n > 0)) {
      await new PgStore(c).audit({
        at: core.fromMs(nowMs), actor: 'Staging test guard job', companyId: company, action: 'STAGING_TEST_GUARD', entity: 'person', entityId: r.person.id,
        summary: `Synthetic test guard ${STAFF_NO} at site ${siteId}: ${made.branch} branch, ${made.site} site, ${made.post} post, ${made.person} person, ${made.signIn} sign-in, ${made.shifts} duty shift(s) 09:00-18:00, ${made.shiftTimes} shift time(s) corrected, ${made.excused} no-show(s) excused (staging only)`,
      });
    }
    await c.query('COMMIT');
    log({ step: 'execute', status: 'done', company, site: siteId, post: post.id, person: r.person.id, signIn: r.user.id, made, shiftDays: r.shifts.map((x) => x.date) });
    return { status: 'done', ...r, made };
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  }
}

function defaults() {
  return {
    core: () => require(path.join(ROOT, 'packages/core/dist/index.js')),
    PgStore: () => require(path.join(ROOT, 'apps/api/dist/src/pg-store.js')).PgStore,
    makeClient: (cfg) => new (require('pg').Client)(cfg),
    now: () => Date.now(),
  };
}

async function run(args = process.argv.slice(2), env = process.env, deps = defaults(), log = (o) => process.stdout.write(JSON.stringify(o) + '\n')) {
  let c;
  try {
    const a = parseArgs(args);
    const { admin } = parseTarget(env);
    c = deps.makeClient({ ...admin, application_name: 'prima-staging-test-guard' });
    c.on('error', () => undefined); // never print raw server errors
    await c.connect();
    const tls = c.connection && c.connection.stream;
    need(tls && tls.encrypted && tls.authorized, 'TLS_NOT_VERIFIED');
    if (a.mode === 'plan') return await plan(c, a.company, log);
    return await execute(c, deps.core(), deps.PgStore(), a, deps.now(), log);
  } catch (e) {
    const code = e instanceof Refusal ? e.code : 'FAILED';
    log({ step: 'test-guard', status: 'stopped', code, ...(code === 'FAILED' && e && e.code && /^[0-9A-Z]{5}$/.test(e.code) ? { sqlstate: e.code } : {}) });
    return { status: 'stopped', code };
  } finally {
    if (c) await c.end().catch(() => {});
  }
}

module.exports = { run, records, days, parseArgs, testSite, shiftTimes, excuse, CONFIRM, STAFF_NO };
if (require.main === module) run().then((r) => { if (r.status !== 'done' && r.status !== 'plan_only') process.exitCode = 1; });
