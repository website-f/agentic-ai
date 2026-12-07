// Clocking files clean-up (Fauzan, 2 Dec 2026, plan "Finish the unfinished workflows" step 4; card "Build steps 2-5,
// library 7 years"; rule CLOCK-FILES keepMonths): 12 months after its month, what Prima read from a clocking file (the
// times, the checkpoint scans and the lines not read) is cleared inside its row. The row stays (site, month, who
// uploaded, counts), the attendance and patrol records filled from it stay (pay records), and the file in the library
// keeps the library's own 7-year period. A file is skipped while a case at its site is open or while a real (not
// trial) guard pay run for its company and month is unpaid. Run with the administrator database login (the app role
// cannot change what was read):
//   node dist/src/purge-clock-files.js --by "<name or job>"            (counts what would be cleared)
//   node dist/src/purge-clock-files.js --by "<name or job>" --apply    (clears, one audit entry with the counts)
// --apply runs only while the PDPA officer's weekly OK is valid, as for location readings.
import { RULES, clockFileClearable, clockFilesClearBefore, fromMs, type ClockFileBatch } from '@prima/core';
import { Pool, type PoolClient } from 'pg';
import { PgStore } from './pg-store';
import { notePurgeRun, requirePurgeOk } from './purge-ok';

const has = async (client: PoolClient, table: string) =>
  (await client.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [`prima.${table}`])).rows[0].ok as boolean;

export async function purgeClockFiles(client: PoolClient, by: string, apply: boolean, now = Date.now()) {
  if (!by.trim()) throw new Error('Say who is running this (--by).');
  const at = fromMs(now);
  const clearBefore = clockFilesClearBefore(at.slice(0, 10), RULES.clockFiles.value.keepMonths);
  await client.query('BEGIN');
  try {
    if (!(await has(client, 'clock_files'))) {
      await client.query('ROLLBACK');
      return { cleared: 0, held: 0, heldWhy: [] as string[], clearBefore, applied: false, okId: null as string | null, installed: false };
    }
    const ok = apply ? await requirePurgeOk(client, at.slice(0, 10)) : null;
    const openCaseSites = new Set<string>(
      (await has(client, 'cases'))
        ? (
            await client.query(
              `SELECT data->>'siteId' AS s FROM prima.cases WHERE data->>'status' <> 'closed' AND data->>'siteId' IS NOT NULL`,
            )
          ).rows.map((r) => r.s)
        : [],
    );
    const unpaidRuns = new Set<string>(
      (await has(client, 'guard_pay_runs'))
        ? (
            await client.query(
              `SELECT data->>'companyId' AS c, data->>'period' AS p FROM prima.guard_pay_runs WHERE coalesce((data->>'trial')::boolean, false) = false AND (data->'paid' IS NULL OR data->'paid' = 'null'::jsonb)`,
            )
          ).rows
            .filter((r) => r.c && r.p)
            .map((r) => `${r.c}:${r.p}`)
        : [],
    );
    const rows = (
      await client.query(`SELECT id, data FROM prima.clock_files WHERE data->>'month' < $1 AND data->'cleared' IS NULL FOR UPDATE`, [
        clearBefore,
      ])
    ).rows as {
      id: string;
      data: ClockFileBatch;
    }[];
    let cleared = 0;
    const heldWhy: string[] = [];
    let stints = 0;
    let scans = 0;
    let unread = 0;
    for (const r of rows) {
      const d = r.data;
      const v = clockFileClearable({ ...d, stints: d.stints ?? [], scans: d.scans ?? [] }, { clearBefore, openCaseSites, unpaidRuns });
      if (v.held) heldWhy.push(`${d.fileName} (${d.month}): ${v.held}`);
      if (!v.clear) continue;
      cleared++;
      stints += (d.stints ?? []).length;
      scans += (d.scans ?? []).length;
      unread += (d.unreadLines ?? []).length;
      if (apply)
        await client.query(
          `UPDATE prima.clock_files SET data = data || jsonb_build_object('stints', '[]'::jsonb, 'scans', '[]'::jsonb, 'unreadLines', '[]'::jsonb, 'cleared', $2::jsonb) WHERE id = $1`,
          [
            r.id,
            JSON.stringify({
              at,
              by: by.trim(),
              stints: (d.stints ?? []).length,
              scans: (d.scans ?? []).length,
              unread: (d.unreadLines ?? []).length,
            }),
          ],
        );
    }
    if (apply && cleared > 0) {
      await new PgStore(client).audit({
        at,
        actor: by.trim(),
        companyId: null,
        action: 'CLOCK_FILES_CLEARED',
        entity: 'clock_file',
        entityId: 'monthly',
        summary: `Clocking files for months before ${clearBefore} cleared: ${cleared} file(s) (${stints} time line(s), ${scans} scan(s), ${unread} unread line(s)); ${heldWhy.length} kept while a case or pay run is open. Attendance and the library files are kept. Under the PDPA officer's OK ${ok!.id} (${ok!.by})`,
      });
      await notePurgeRun(client, ok!.id, { at, by: by.trim(), what: `${cleared} clocking file(s) cleared of read lines` });
    }
    await client.query(apply ? 'COMMIT' : 'ROLLBACK');
    return { cleared, held: heldWhy.length, heldWhy, clearBefore, applied: apply, okId: ok?.id ?? null, installed: true };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const byAt = args.indexOf('--by');
  const by = byAt >= 0 ? (args[byAt + 1] ?? '') : '';
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  void (async () => {
    const client = await pool.connect();
    try {
      const r = await purgeClockFiles(client, by, args.includes('--apply'));
      if (!r.installed) console.log('Clocking files are not installed here (module clocking-files-v1). Nothing to clear.');
      else
        console.log(
          `${r.applied ? 'Cleared' : 'Would clear'} ${r.cleared} clocking file(s) from before ${r.clearBefore}; ${r.held} kept while a case or pay run is open.`,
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
