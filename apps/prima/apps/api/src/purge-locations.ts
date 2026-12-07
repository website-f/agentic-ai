// A12 (Fitri package, Fauzan 11 Nov 2026): location readings are kept for the set days (guard phones OPS-GUARD-PHONE
// keepPingsDays, staff clock HR-STAFF-KEEP), then deleted. Run once a day by the operator or a scheduled job with the
// administrator database login (the app role cannot delete):
//   node dist/src/purge-locations.js --by "<name or job>"            (counts what would go)
//   node dist/src/purge-locations.js --by "<name or job>" --apply    (deletes, one audit entry with the counts)
// Only the reading rows go; sessions, clock-ins, SOS alerts and cases keep their own records. Backups follow the
// server's own backup retention. D1 (Fauzan, 23 Nov 2026): --apply deletes only while the PDPA officer's weekly OK is
// valid (module pdpa-officer-v1); counting what would go needs no OK.
// Fauzan, 1 Dec 2026 (decision card "Keep 12 months, holds as proposed", rule LOCATION-HOLD): readings are kept 12
// months, and a reading under an open hold is never deleted: an open site case keeps the guard phone readings at that
// site, an open SOCSO claim or HR case keeps that person's readings around the event, and a location hold (module
// location-holds-v1, when installed) keeps one person's readings for its dates.
import { RULES, fromMs, locationCutoff, locationKeepWindows, locationReadingHeld, type LocationKeepWindow } from '@prima/core';
import { Pool, type PoolClient } from 'pg';
import { PgStore } from './pg-store';
import { notePurgeRun, requirePurgeOk } from './purge-ok';

export async function purgeLocations(client: PoolClient, by: string, apply: boolean, now = Date.now()) {
  if (!by.trim()) throw new Error('Say who is running this (--by).');
  const guardCut = locationCutoff(now, RULES.guardPhone.value.keepPingsDays);
  const staffCut = locationCutoff(now, RULES.staffTrackKeepDays.value);
  await client.query('BEGIN');
  try {
    const ok = apply ? await requirePurgeOk(client, fromMs(now).slice(0, 10)) : null;
    const windows = await keepWindows(client);
    // The person each staff account belongs to, so a person's hold also keeps their staff clock readings.
    const personOf = new Map<string, string>();
    for (const r of (await client.query(`SELECT id, data->>'personId' AS p FROM prima.users WHERE data->>'personId' IS NOT NULL`)).rows)
      personOf.set(r.id, r.p);
    let held = 0;
    const q = async (
      table: string,
      cut: string,
      reading: (d: Record<string, string | null>) => { capturedAt: string; personId: string | null; siteId: string | null },
    ) => {
      const old = (
        await client.query(`SELECT id, data FROM prima.${table} WHERE (data->>'receivedAt')::timestamptz < $1::timestamptz`, [cut])
      ).rows as { id: string; data: Record<string, string | null> }[];
      const go = old.filter((r) => !locationReadingHeld(reading(r.data), windows)).map((r) => r.id);
      held += old.length - go.length;
      if (apply && go.length) await client.query(`DELETE FROM prima.${table} WHERE id = ANY($1::text[])`, [go]);
      return go.length;
    };
    const guard = await q('guard_pings', guardCut, (d) => ({
      capturedAt: d.capturedAt ?? d.receivedAt ?? '',
      personId: d.personId ?? null,
      siteId: d.siteId ?? null,
    }));
    const staff = await q('location_pings', staffCut, (d) => ({
      capturedAt: d.capturedAt ?? d.receivedAt ?? '',
      personId: personOf.get(d.userId ?? '') ?? null,
      siteId: null,
    }));
    if (apply && guard + staff > 0)
      await new PgStore(client).audit({
        at: fromMs(now),
        actor: by.trim(),
        companyId: null,
        action: 'LOCATION_PURGE',
        entity: 'location',
        entityId: 'daily',
        summary: `Location readings deleted: ${guard} guard phone reading(s) before ${guardCut}, ${staff} staff reading(s) before ${staffCut}; ${held} kept under an open hold. Under the PDPA officer's OK ${ok!.id} (${ok!.by})`,
      });
    if (ok)
      await notePurgeRun(client, ok.id, {
        at: fromMs(now),
        by: by.trim(),
        what: `${guard} guard phone and ${staff} staff location reading(s)`,
      });
    await client.query(apply ? 'COMMIT' : 'ROLLBACK');
    return { guard, staff, held, guardCut, staffCut, applied: apply, okId: ok?.id ?? null };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}

/** The open records and holds that keep readings (location-holds.ts). A table not installed yet keeps nothing. */
async function keepWindows(client: PoolClient): Promise<LocationKeepWindow[]> {
  const rows = async <T>(table: string): Promise<T[]> =>
    (await client.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [`prima.${table}`])).rows[0].ok
      ? ((await client.query(`SELECT data FROM prima.${table}`)).rows.map((r) => r.data) as T[])
      : [];
  return locationKeepWindows({
    cases: await rows('cases'),
    socsoClaims: await rows('socso_claims'),
    hrCases: await rows('hr_cases'),
    holds: await rows('location_holds'),
  });
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const byAt = args.indexOf('--by');
  const by = byAt >= 0 ? (args[byAt + 1] ?? '') : '';
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  void (async () => {
    const client = await pool.connect();
    try {
      const r = await purgeLocations(client, by, args.includes('--apply'));
      console.log(
        `${r.applied ? 'Deleted' : 'Would delete'} ${r.guard} guard phone and ${r.staff} staff location reading(s); ${r.held} kept under an open hold.`,
      );
    } catch (e) {
      console.error(e instanceof Error ? e.message : e);
      process.exitCode = 1;
    } finally {
      client.release();
      await pool.end();
    }
  })();
}
