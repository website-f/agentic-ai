import type { Request } from 'express';
import type { User } from '@prima/core';
import { viewAsConfig } from './view-as';

/**
 * Staging post switch (Fauzan, 30 Nov 2026: "make her both"; decision card "Switch posts, staging only"). The HR Admin
 * who audits staging is also the ACT Director, so one Microsoft account may be linked to more than one Prima account,
 * one per post, and she picks which post this tab works as. Each post is a whole account of its own: its own rules,
 * its own records and its own audit name, so nothing is mixed between them.
 *
 * Staging only, and only for an account listed for View as (VIEW_AS=on, PRIMA_STAGE=staging, VIEW_AS_VIEWERS; the API
 * refuses to start with VIEW_AS=on anywhere else). For every other Microsoft account, more than one link is still
 * refused at sign-in. Production never has this: there, one person's two posts could approve each other's work.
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

/** Whether this Microsoft account may hold several posts (the staging View as list). */
export function manyPostsAllowed(oid: string): boolean {
  const cfg = viewAsConfig();
  return cfg.on && cfg.viewers.has(oid.toLowerCase());
}

/**
 * The account a request with several linked accounts runs as: the post named in x-prima-post, or the first by id when
 * none is named. Returns null when the account may not hold several posts, or names a post that is not its own.
 */
export function choosePost(req: Request | undefined, users: User[], oid: string): User | null {
  if (!req || !manyPostsAllowed(oid)) return null;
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
