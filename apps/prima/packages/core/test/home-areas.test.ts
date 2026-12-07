import { describe, expect, it } from 'vitest';
import { homeArea, homeAreas, type HomeItem } from '../src';

const item = (view: HomeItem['go']['view'], tone: HomeItem['tone'], title = view): HomeItem =>
  ({ tone, tag: 'x', title, detail: '', go: { view } }) as HomeItem;

describe('Home monitor in six areas (Figma v2, 2 Dec 2026)', () => {
  it('puts each screen in its area', () => {
    expect(homeArea('finance')).toBe('money');
    expect(homeArea('arms')).toBe('ops');
    expect(homeArea('corporate')).toBe('company');
    expect(homeArea('fwm')).toBe('people');
    expect(homeArea('websites')).toBe('it');
    expect(homeArea('memos')).toBe('meetings');
  });
  it('keeps every line, red areas first, each area in its own order', () => {
    const items = [
      item('memos', 'warn', 'm1'),
      item('finance', 'warn', 'f1'),
      item('arms', 'crit', 'a1'),
      item('finance', 'crit', 'f2'),
      item('memos', 'info', 'm2'),
      item('memos', 'warn', 'm3'),
    ];
    const areas = homeAreas(items);
    expect(areas.reduce((n, a) => n + a.items.length, 0)).toBe(items.length);
    expect(areas.map((a) => a.area)).toEqual(['money', 'ops', 'meetings']);
    expect(areas[0].items.map((t) => t.title)).toEqual(['f1', 'f2']);
    expect(areas[0].crit).toBe(1);
    expect(areas[2].tone).toBe('warn');
  });
});
