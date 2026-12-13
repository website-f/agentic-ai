// Ask a colleague on a record (idea 8, Fauzan 12 Dec 2026) on PostgreSQL with row-level security: nothing until the
// module is in; then a note names only colleagues who can open the record, reaches their bell, and its words never
// change. Synthetic data only; the test resets the database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { after, before, describe, it } from 'node:test';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const CASE = 'cs-sasa-c0001';

describe('record notes on PostgreSQL', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('works only once the module is in, names only people who can open the record, and keeps the words fixed', async () => {
    const empty = await db.asUser('u-cm-sasa', (svc, u) => svc.recordNotes(u, 'case', CASE));
    assert.equal(empty.installed, false);
    assert.equal(empty.notes.length, 0);
    await assert.rejects(
      db.asUser('u-cm-sasa', (svc, u) => svc.addRecordNote(u, 'case', CASE, { text: 'Check?' })),
      /not switched on/,
    );
    await db.asUser('u-gm-sasa', (svc, u) => svc.myAlerts(u));

    const c = new Client({ connectionString: URL });
    await c.connect();
    try {
      await c.query(readFileSync(resolve(__dirname, '../../../../db/modules/record-notes-v1.sql'), 'utf8'));
      await db.onModuleDestroy();
      db = new Db();

      await assert.rejects(
        db.asUser('u-cm-sasa', (svc, u) => svc.addRecordNote(u, 'case', CASE, { text: 'Check?', mentions: ['u-cm-arsh'] })),
        /cannot open this record/,
      );
      const note = await db.asUser('u-cm-sasa', (svc, u) =>
        svc.addRecordNote(u, 'case', CASE, { text: 'Did the client sign?', mentions: ['u-gm-sasa'] }),
      );
      const bell = await db.asUser('u-gm-sasa', (svc, u) => svc.alertItems(u));
      assert.equal(bell.filter((i) => i.tag === 'Colleague asked you').length, 1);
      const read = await db.asUser('u-gm-sasa', (svc, u) => svc.recordNotes(u, 'case', CASE));
      assert.deepEqual(
        read.notes.map((n) => n.text),
        ['Did the client sign?'],
      );
      const after = await db.asUser('u-gm-sasa', (svc, u) => svc.alertItems(u));
      assert.equal(after.filter((i) => i.tag === 'Colleague asked you').length, 0);
      await assert.rejects(db.asUser('u-cm-arsh', (svc, u) => svc.recordNotes(u, 'case', CASE)));

      // The database itself refuses a change to the words.
      await assert.rejects(
        c.query(`UPDATE prima.record_notes SET data = jsonb_set(data, '{text}', '"changed"') WHERE id = $1`, [note.id]),
        /never changed/,
      );
    } finally {
      await c.end();
    }
  });
});
