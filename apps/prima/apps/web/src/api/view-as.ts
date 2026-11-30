/**
 * Staging View as (Fauzan, 30 Nov 2026; apps/api/src/view-as.ts): the person this tab is looking at Prima as, kept in
 * this tab only. Every request then carries it in x-prima-view-as; the server decides whether the signed-in
 * Microsoft account may, and serves the request read only.
 */
const KEY = 'prima-view-as';

export function viewAsTarget(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Look at Prima as this person (null: back to yourself), then open the page again so every screen reloads. */
export function setViewAsTarget(userId: string | null, reload = true): void {
  try {
    if (userId) sessionStorage.setItem(KEY, userId);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private window: nothing kept */
  }
  if (reload && typeof location !== 'undefined') location.reload();
}

/**
 * Staging post switch (Fauzan, 30 Nov 2026, decision card "Switch posts, staging only"; apps/api/src/posts.ts): the
 * post this tab works as, when one Microsoft account holds more than one. Kept in this tab only.
 */
const POST_KEY = 'prima-post';

export function postChoice(): string | null {
  try {
    return sessionStorage.getItem(POST_KEY);
  } catch {
    return null;
  }
}

/** Work as this post (null: the first), back to yourself in it, then open the page again. */
export function setPostChoice(userId: string | null, reload = true): void {
  try {
    if (userId) sessionStorage.setItem(POST_KEY, userId);
    else sessionStorage.removeItem(POST_KEY);
    sessionStorage.removeItem(KEY);
  } catch {
    /* private window: nothing kept */
  }
  if (reload && typeof location !== 'undefined') location.reload();
}

export function viewAsHeaders(): Record<string, string> {
  const t = viewAsTarget();
  const p = postChoice();
  return { ...(t ? { 'x-prima-view-as': t } : {}), ...(p ? { 'x-prima-post': p } : {}) };
}
