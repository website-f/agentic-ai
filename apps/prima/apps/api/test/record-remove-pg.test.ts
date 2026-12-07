// Padam / Remove (Fauzan, 29 Nov 2026; decision card "Take out of lists, keep on record") against a real local
// PostgreSQL: a record keyed in by mistake is left out of lists but still read by id and kept in the audit trail; a
// record another table points to is refused; someone who does not keep the record is refused. Synthetic data on the
// throwaway test database.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Db } from '../src/db';
import { resetDb } from '../src/reset-db';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;

describe('Padam / Remove on PostgreSQL', () => {
  let db: Db;
  before(async () => {
    await resetDb(URL);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('takes out an unused record with a reason, keeps it on record, and puts it back', async () => {
    // A phone extension (CMS settings, kept by Arms Control) keyed in by mistake for the Sasa company.
    await db.asUser('u-pwvsb-arms', (svc, u) =>
      svc.saveRecord(u, 'phoneExtension', null, 'co-sasa', { ext: '9999', label: 'PG wrong desk (mock)', forwardToCms: false }),
    );
    const id = await db.asUser('u-pwvsb-arms', async (svc, u) => {
      const p = await svc.removal.panel(u, 'cms');
      return p.groups.find((g) => g.kind === 'phoneExtension')!.rows.find((r) => r.label.includes('PG wrong desk'))!.id;
    });
    await assert.rejects(
      db.asUser('u-pwvsb-arms', (svc, u) => svc.removal.remove(u, 'phoneExtension', id, 'short')),
      /at least 10/,
    );
    await db.asUser('u-pwvsb-arms', (svc, u) => svc.removal.remove(u, 'phoneExtension', id, 'Keyed in twice by mistake (PG)'));
    await db.asUser('u-pwvsb-arms', async (svc, u) => {
      const s = (
        svc as unknown as {
          store: {
            list: (t: string, f: object) => Promise<{ id: string }[]>;
            get: (t: string, id: string) => Promise<{ label: string } | undefined>;
          };
        }
      ).store;
      assert.equal(
        (await s.list('phoneExtensions', {})).some((r) => r.id === id),
        false,
        'left out of the list',
      );
      assert.equal((await s.get('phoneExtensions', id))?.label, 'PG wrong desk (mock)', 'still read by id');
      const p = await svc.removal.panel(u, 'cms');
      assert.ok(p.groups.find((g) => g.kind === 'phoneExtension')!.removed.some((r) => r.id === id && /Keyed in twice/.test(r.reason)));
    });
    await db.asUser('u-pwvsb-arms', (svc, u) => svc.removal.restore(u, 'phoneExtension', id, 'It was right after all (PG)'));
    await db.asUser('u-pwvsb-arms', async (svc, u) => {
      const p = await svc.removal.panel(u, 'cms');
      assert.ok(
        p.groups.find((g) => g.kind === 'phoneExtension')!.rows.some((r) => r.id === id),
        'back in the list',
      );
    });
  });

  it('refuses a record another table uses, and a person who does not keep it', async () => {
    // Seeded vaults are active records (not keyed in through the form), so the panel does not offer them.
    const vault = await db.asUser('u-pwvsb-arms', async (svc) => {
      const s = (svc as unknown as { store: { list: (t: string, f: object) => Promise<{ id: string }[]> } }).store;
      return (await s.list('vaults', {})).map((v) => ({ id: v.id }));
    });
    assert.ok(vault.length > 0);
    let refused = 0;
    for (const v of vault.slice(0, 5)) {
      try {
        await db.asUser('u-pwvsb-arms', (svc, u) => svc.removal.remove(u, 'vault', v.id, 'Keyed in by mistake (PG)'));
        // An unused vault in the sample may be taken out; put it back so the data stays as it was.
        await db.asUser('u-pwvsb-arms', (svc, u) => svc.removal.restore(u, 'vault', v.id, 'Put back after the PG check'));
      } catch (e) {
        assert.match(String((e as Error).message), /active record|is used in .*cannot be taken out/);
        refused++;
      }
    }
    assert.ok(refused > 0, 'a vault holding firearms is refused');
    await assert.rejects(
      db.asUser('u-it-lead', (svc, u) => svc.removal.remove(u, 'vault', vault[0].id, 'Keyed in by mistake (PG)')),
      /keeps this|not allowed|denied|not found/i,
    ); // RLS hides it, or the keeper check refuses
  });
});
