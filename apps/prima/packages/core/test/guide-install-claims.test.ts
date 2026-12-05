import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Plan step 5 (Fauzan, 2 Dec 2026): guide text names the module a part needs; it never claims where it is installed,
// because staging and production differ and change.
describe('guide text and install state', () => {
  it('no guide card says a module is "not installed in any database"', () => {
    const dir = join(__dirname, '../src');
    const bad = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => /not installed in any database|belum dipasang di mana-mana pangkalan data/.test(readFileSync(join(dir, f), 'utf8')));
    expect(bad).toEqual([]);
  });

  // Workflow recheck S2 (2 Dec 2026): the other wordings that claimed an install state, or a built part as not built.
  it('no guide card claims a module is not installed yet, or names staging or production install state', () => {
    const dir = join(__dirname, '../src');
    const words =
      /not installed (yet|in staging|in production|on staging)|installed (in|on) (staging|production)|(?<!jika ia )belum dipasang( di staging| di produksi|\.|',)|Prima side not built/;
    const bad = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .flatMap((f) =>
        readFileSync(join(dir, f), 'utf8')
          .split('\n')
          .map((line, i) => ({ f, i: i + 1, line }))
          .filter((x) => !/^\s*(\/\/|\*)/.test(x.line) && words.test(x.line)),
      )
      .map((x) => `${x.f}:${x.i}`);
    expect(bad).toEqual([]);
  });
});
