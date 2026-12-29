// Agentic Office (P219). HR's staff clock list on PostgreSQL: the lighter reads give what the plain list gives, behind the
// same database walls; a photo is made small. Synthetic data only.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { myt } from '@prima/core';
import { Db } from '../src/db';
import { OfficeController } from '../src/office.controller';
import { resetDb } from '../src/reset-db';
import { smallFace, smallFaces } from '../src/staff-faces';

const URL = process.env.DATABASE_URL ?? 'postgres://postgres:localdev@localhost:5432/prima_test';
process.env.DATABASE_URL = URL;
const TODAY = '2026-12-25';
const NOW = myt(TODAY, '10:00');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const jpeg = require('jpeg-js') as typeof import('jpeg-js');
/** A wide picture, red on the left third, green in the middle, blue on the right. */
function picture(width = 300, height = 100): string {
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) data[(y * width + x) * 4 + c] = Math.floor((x * 3) / width) === c ? 220 : 20;
  return `data:image/jpeg;base64,${jpeg.encode({ data, width, height }, 90).data.toString('base64')}`;
}

describe('HR staff clock list (PostgreSQL)', () => {
  let db: Db;
  const as = <T>(uid: string, fn: (svc: any, u: any, store: any) => Promise<T>) => db.asUser(uid, fn as never, () => NOW) as Promise<T>;
  before(async () => {
    await resetDb(URL, NOW);
    db = new Db();
  });
  after(async () => {
    await db.onModuleDestroy();
  });

  it('a day without photos is the same day as the plain list', async () => {
    const id = await as('u-it-ex1', async (svc, u, store) => {
      const c = await svc.staffSessionStart(u);
      await store.update('staffClocks', c.id, { faceCheck: { ...c.in, image: picture() } });
      return c.id as string;
    });
    const [all, light, ever, photos] = await as('u-pwvsb-hr', async (_svc, _u, store) => [
      await store.list('staffClocks'),
      await store.staffClocksLight({ from: TODAY, before: '2026-12-26' }),
      await store.staffClockEver(),
      await store.staffClockPhotos(['u-it-ex1', 'u-it-ex2']),
    ]);
    const plain = all.filter((c: any) => c.in.receivedAt.startsWith(TODAY));
    assert.deepEqual(light.map((c: any) => c.id).sort(), plain.map((c: any) => c.id).sort());
    const mine = light.find((c: any) => c.id === id);
    assert.equal(mine.faceCheck.image, '');
    assert.equal(mine.in.receivedAt, plain.find((c: any) => c.id === id).in.receivedAt);
    assert.equal(ever.find((x: any) => x.userId === 'u-it-ex1').last, mine.in.receivedAt);
    assert.equal(ever.length, new Set(all.map((c: any) => c.userId)).size);
    assert.deepEqual(
      photos.map((x: any) => x.userId),
      ['u-it-ex1'],
    );
    const board = await as('u-pwvsb-hr', (svc, u) => svc.staffClockBoard(u));
    assert.equal(JSON.stringify(board).includes('data:image'), false);
    assert.equal((board as any).rows.find((r: any) => r.userId === 'u-it-ex1').status, 'in');
  });

  it('a flagged photo is not shown as the face, and the walls hold for a company manager', async () => {
    await as('u-it-ex1', async (_svc, _u, store) => {
      const c = (await store.list('staffClocks', { userId: 'u-it-ex1' })).find((x: any) => x.faceCheck?.image);
      await store.update('staffClocks', c.id, { flags: ['FACE_NOT_MATCHED'] });
    });
    assert.deepEqual(await as('u-pwvsb-hr', (_s, _u, store) => store.staffClockPhotos(['u-it-ex1'])), []);
    const sasa = await as('u-cm-sasa', async (_svc, _u, store) => [
      await store.staffClocksLight({}),
      await store.list('staffClocks'),
      await store.staffClockEver(),
    ]);
    assert.equal(sasa[0].length, sasa[1].length);
    assert.equal(
      sasa[2].some((x: any) => x.userId === 'u-it-ex1'),
      false,
    );
    await assert.rejects(as('u-cm-sasa', (svc, u) => svc.staffClockPerson(u, 'u-it-ex1')));
  });

  it("the office's status feed says who clocks, who did, and which staff records have no account", async () => {
    const got = await new OfficeController(db).clockStatus();
    const one = got.accounts.find((a) => a.id === 'u-it-ex1')!;
    assert.equal(one.clocks, true);
    assert.equal(one.days >= 1, true);
    assert.equal(got.accounts.find((a) => a.id === 'u-fauzan')!.clocks, false); // the CEO has no staff clock
    assert.equal(
      got.accounts.some((a) => a.closed),
      false,
    );
    const text = JSON.stringify(got);
    for (const never of ['image', 'lat', 'nric', 'salary']) assert.equal(text.includes(`"${never}`), false, never);
    for (const p of got.noAccount) assert.ok(p.name && p.company);
  });

  it('a face photo is made small: the middle square, and nothing for what is not a photo', async () => {
    const big = picture(900, 300);
    const small = smallFace(big)!;
    const raw = jpeg.decode(Buffer.from(small.split(',')[1], 'base64'), { useTArray: true });
    assert.deepEqual([raw.width, raw.height], [104, 104]);
    const mid = (52 * 104 + 52) * 4;
    assert.ok(raw.data[mid + 1] > 150 && raw.data[mid] < 90 && raw.data[mid + 2] < 90); // green: the middle third
    assert.ok(small.length < big.length);
    assert.equal(smallFace('data:image/png;base64,AAAA'), null);
    assert.equal(smallFace('data:image/jpeg;base64,AAAA'), null);
    assert.deepEqual(
      Object.keys(
        await smallFaces([
          { userId: 'a', image: big },
          { userId: 'b', image: 'x' },
        ]),
      ),
      ['a'],
    );
  });
});
