import { describe, expect, it } from 'vitest';
import { actJobOf, actRole, heldActDirector } from '../src/access';
import type { User } from '../src/types';

// P193 (14 Dec 2026): the office account that holds the ACT Director post works ACT as its Director (Team work tab).
const base = { name: 'X', companyIds: [], role: 'director', opsTier: 'ceo' } as unknown as User;

describe('office ACT Director account', () => {
  it('is ACT with the Director job when it holds the post', () => {
    const u = { ...base, id: 'u-off-us_1', heldPost: 'act_director' } as User;
    expect(heldActDirector(u)).toBe(true);
    expect(actRole(u)).toBe('act');
    expect(actJobOf(u)).toBe('director');
  });
  it('is not, without the post, for a Prima account, or for an integration', () => {
    expect(heldActDirector({ ...base, id: 'u-off-us_2' } as User)).toBe(false);
    expect(heldActDirector({ ...base, id: 'u-ceo', heldPost: 'act_director' } as User)).toBe(false);
    expect(heldActDirector({ ...base, id: 'u-off-us_3', heldPost: 'act_director', integration: true } as unknown as User)).toBe(false);
  });
});
