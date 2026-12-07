import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Fauzan, 1 Dec 2026: "When it came out to my to do list at main page. Link it directly to pages for me to do." Every
 * Home line that names a tab or a part of a screen must name one the screen really has, so the line opens where the work
 * is done and not on the screen's first tab.
 */
const src = resolve(__dirname, '../src');
const web = resolve(__dirname, '../../../apps/web/src');
const read = (dir: string, ext: RegExp): { file: string; text: string }[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? read(resolve(dir, e.name), ext)
      : ext.test(e.name)
        ? [{ file: e.name, text: readFileSync(resolve(dir, e.name), 'utf8') }]
        : [],
  );
const core = read(src, /\.ts$/);
const screens = read(web, /\.tsx?$/);

const links = core.flatMap(({ file, text }) =>
  [...text.matchAll(/view: ['"]([a-z-]+)['"](?: as const)?, (tab|anchor): ['"]([a-z0-9_-]+)['"]/g)].map((m) => ({
    file,
    view: m[1],
    kind: m[2],
    value: m[3],
  })),
);

describe('Home lines open the place where the work is done', () => {
  it('finds the linked lines (the ethics declaration among them)', () => {
    expect(links.length).toBeGreaterThan(100);
    expect(links).toContainEqual(expect.objectContaining({ view: 'rba', kind: 'tab', value: 'ethics' }));
  });

  it('every tab is one the screen opens on, and the screen reads it', () => {
    const bad: string[] = [];
    for (const l of links.filter((x) => x.kind === 'tab')) {
      const reader =
        l.view === 'finance'
          ? screens.find((s) => s.file === 'Finance.tsx')
          : screens.find((s) => new RegExp(`takeScreenTab(<[^>]*>)?\\(['"]${l.view}['"]\\)`).test(s.text));
      if (!reader) bad.push(`${l.file}: ${l.view} has no screen that reads its tab`);
      else if (!new RegExp(`['"]${l.value}['"]`).test(reader.text)) bad.push(`${l.file}: ${l.view} has no tab ${l.value}`);
    }
    expect(bad).toEqual([]);
  });

  it('every part named is marked on a screen', () => {
    const marks = new Set(screens.flatMap((s) => [...s.text.matchAll(/data-anchor="([a-z0-9_-]+)"/g)].map((m) => m[1])));
    const bad = links.filter((l) => l.kind === 'anchor' && !marks.has(l.value)).map((l) => `${l.file}: ${l.view} ${l.value}`);
    expect(bad).toEqual([]);
  });
});
