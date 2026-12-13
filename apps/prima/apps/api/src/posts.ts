import type { Request } from 'express';
import type { User } from '@prima/core';
import { viewAsConfig } from './view-as';

/**
 * Staging post switch (Fauzan, 30 Nov 2026: "make her both"; decision card "Switch posts, staging only"). The HR Admin
 * who audits staging is also the ACT Director, so one Microsoft account may be linked to more than one Prima account,
 * one per post, and she picks which post this tab works as. Each post is a whole account of its own: its own rules,
 * its own records and its own audit name, so nothing is mixed between them.
 *
 * On staging: an account listed for View as (VIEW_AS=on, PRIMA_STAGE=staging, VIEW_AS_VIEWERS).
 *
 * Live too (Fauzan, 12 Dec 2026: "Yes proceed. Because some job are done by one person for now"): a Microsoft account
 * the owner lists in SHARED_SIGN_IN_OIDS (object IDs, comma separated) may hold up to MAX_POSTS posts on any stage. The
 * list is set on the API by the CEO's Azure access, not from inside Prima. Each post is still its own account, so a
 * "nobody approves their own work" check sees two posts as two people: list only people whose posts do not approve
 * each other, and take them off once the job is shared out. For every other Microsoft account, more than one link is
 * still refused at sign-in.
 *
 * In the app (Fauzan, 12 Dec 2026: "Yes add. Make need ceo approval as a button that can turn on and off by ceo"): IT
 * or HR links the extra post in Accounts and access (module extra-posts-v1); sign-in then sees a linked extra post for
 * this Microsoft account and lets it choose, with no Azure setting. `extra` is that answer.
 */
export const POST_HEADER = 'x-prima-post';

export interface PostChoice {
  id: string;
  name: string;
  title: string;
}

const choices = new WeakMap<object, PostChoice[]>();

/** The posts this request's Microsoft account holds (only when it holds more than one). */
export function postsOf(req: object): PostChoice[] {
  return choices.get(req) ?? [];
}

/** The most posts one Microsoft account may hold. */
export const MAX_POSTS = 3;

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The Microsoft accounts the owner lets hold more than one post on any stage (SHARED_SIGN_IN_OIDS). */
export function sharedSignIns(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set(
    (env.SHARED_SIGN_IN_OIDS ?? '')
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter((v) => GUID.test(v)),
  );
}

/** Whether this Microsoft account may hold several posts (the staging View as list, or the owner's shared list). */
export function manyPostsAllowed(oid: string, extra = false): boolean {
  const cfg = viewAsConfig();
  const id = oid.toLowerCase();
  return extra || (cfg.on && cfg.viewers.has(id)) || sharedSignIns().has(id);
}

/**
 * The account a request with several linked accounts runs as: the post named in x-prima-post, or the first by id when
 * none is named. Returns null when the account may not hold several posts, or names a post that is not its own.
 */
export function choosePost(req: Request | undefined, users: User[], oid: string, extra = false): User | null {
  if (!req || !manyPostsAllowed(oid, extra) || users.length > MAX_POSTS) return null;
  const sorted = [...users].sort((a, b) => a.id.localeCompare(b.id));
  const v = req.headers[POST_HEADER];
  const asked = ((Array.isArray(v) ? v[0] : v) ?? '').trim();
  const user = asked ? sorted.find((u) => u.id === asked) : sorted[0];
  if (!user) return null;
  choices.set(
    req,
    sorted.map((u) => ({ id: u.id, name: u.name, title: u.title })),
  );
  return user;
}
