// Agentic Office (P203): View as through the office's signed calls (view-as.ts OFFICE_VIEW_AS_USERS). No database: the
// checks that refuse before any read, and the list parsing.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { User } from '@prima/core';
import type { AuthedRequest } from '../src/auth';
import type { Db } from '../src/db';
import { applyViewAs, OFFICE_VIEWER, officeViewAsUsers } from '../src/view-as';

const noDb = {
  pool: {
    query: async () => {
      throw new Error('no database in this test');
    },
  },
} as unknown as Db;
const viewer = { id: 'u-off-dev', name: 'System Developer', title: 'System Developer', role: 'director' } as User;
const req = (target: string, method = 'GET') => ({ method, headers: { 'x-prima-view-as': target } }) as unknown as AuthedRequest;

describe('office View as', () => {
  it('reads the list of Prima account ids, dropping anything that is not an id', () => {
    const s = officeViewAsUsers({ OFFICE_VIEW_AS_USERS: ' u-off-dev , bad id!, u-fauzan' } as NodeJS.ProcessEnv);
    assert.deepEqual([...s].sort(), ['u-fauzan', 'u-off-dev']);
    assert.equal(officeViewAsUsers({} as NodeJS.ProcessEnv).size, 0);
  });

  it('refuses an office account that is not listed', async () => {
    process.env.OFFICE_VIEW_AS_USERS = 'u-someone-else';
    await assert.rejects(applyViewAs(noDb, req('u-target'), viewer, OFFICE_VIEWER), /not allowed/);
  });

  it('lets a listed office account through, read only: a save while viewing is refused', async () => {
    process.env.OFFICE_VIEW_AS_USERS = 'u-off-dev';
    await assert.rejects(applyViewAs(noDb, req('u-target', 'POST'), viewer, OFFICE_VIEWER), /read only/);
    assert.equal(await applyViewAs(noDb, req('u-off-dev'), viewer, OFFICE_VIEWER), 'u-off-dev');
  });

  it('a Microsoft object ID never matches the office list (staging rules apply to it)', async () => {
    process.env.OFFICE_VIEW_AS_USERS = 'u-off-dev';
    delete process.env.VIEW_AS;
    await assert.rejects(applyViewAs(noDb, req('u-target'), viewer, '00000000-0000-0000-0000-000000000000'), /not allowed/);
    delete process.env.OFFICE_VIEW_AS_USERS;
  });
});
