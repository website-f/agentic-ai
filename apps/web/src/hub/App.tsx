import { createContext, useContext, useEffect, useState } from 'react';

/**
 * P204 (Fitri, 17 Dec 2026: "whatever we removed from prima like the library, members and org, put it back in
 * agentic"): the Agentic hub's small frame for the screens Prima used to draw for the office (its App.tsx was the whole of
 * Prima). The screens read the same names: the open screen and its part as `#view/tab`, go() to open another, and
 * useRouteTab for a tab a link can choose. Screens that are Prima's own (People, Staff posts, the org chart) open in Prima,
 * in the office's Prima page (hub-main.tsx asks the office page around it).
 */
export type ViewName = 'library' | 'forms' | 'aireports' | 'libanalytics' | 'members' | 'signins' | 'home' | (string & {});

export interface Route {
  view: ViewName;
  tab?: string;
  personId?: string;
  siteId?: string;
  space?: string;
}

/** What the office gives this person here (GET /api/auth/me: docs, access, permissions). */
export interface HubMe {
  id: string;
  name: string;
  role: string;
  scope?: { kind: string } | null;
  office: {
    docs: { library: boolean; forms: boolean; formsManage: boolean; reports: boolean; ai: boolean };
    people: boolean;
  };
}

interface AppCtx {
  me: HubMe;
  go: (r: Route) => void;
  route?: Route;
  canOpen?: (view: ViewName) => boolean;
  apps?: boolean;
}

export const Ctx = createContext<AppCtx>(null as unknown as AppCtx);
export const useApp = () => useContext(Ctx);

/** '#view/tab' split into the screen and the part of it. */
export function splitHash(raw: string): { view: string; tab?: string } {
  const h = raw.replace(/^#/, '');
  const at = h.indexOf('/');
  if (at < 0) return { view: h };
  let tab = h.slice(at + 1);
  try {
    tab = decodeURIComponent(tab);
  } catch {
    /* keep it as typed */
  }
  return { view: h.slice(0, at), tab: tab || undefined };
}

/** The address of a screen (and a part of it). */
export function hashOf(r: Route): string {
  return r.tab ? `#${r.view}/${encodeURIComponent(r.tab)}` : `#${r.view}`;
}

/** A screen's tab that a link can choose; a link to a tab not in `valid` is ignored. */
export function useRouteTab<T extends string>(initial: T, valid: readonly T[]): [T, (t: T) => void] {
  const route = useContext(Ctx)?.route;
  const asked = route?.tab as T | undefined;
  const [tab, setTab] = useState<T>(asked && valid.includes(asked) ? asked : initial);
  useEffect(() => {
    if (asked && valid.includes(asked)) setTab(asked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);
  return [tab, setTab];
}
