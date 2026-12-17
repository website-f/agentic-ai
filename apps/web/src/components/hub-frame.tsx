/**
 * P204 (Fitri, 17 Dec 2026: "whatever we removed from prima like the library, members and org, put it back in
 * agentic"): the office page of one Agentic hub screen (src/hub, served as /hub.html): the Library, Forms, AI reports,
 * Library analytics, Members and organization, and Sign-in and usage, as Prima drew them for the office until P200.
 * The hub is shown under the office's own header and sidebar, on this same site (the office sign-in goes with it).
 *
 * - The office address carries the hub's: /library#library/f:<id>, /members#members/member/<id>. A copied link opens
 *   the same place; the office's Back and Forward follow the hub's own steps.
 * - The hub says where it is ({ source: "agentic-hub", type: "route" }): the office keeps its address in step without a
 *   new history entry (the frame's own step already made one). A Prima screen the hub links to (People, Staff posts,
 *   the org chart) opens in the office's Prima page ({ type: "prima" }).
 */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { HubTabs } from "@/components/hub-tabs";
import { useT } from "@/i18n";

export type HubView = "library" | "forms" | "aireports" | "libanalytics" | "members" | "signins";

/** The hub address for this page: the office's own hash when it belongs to the screen, else the screen. */
function hubHash(view: HubView, hash: string): string {
  const h = hash.replace(/^#/, "");
  return h === view || h.startsWith(`${view}/`) ? h : view;
}

const OFFICE_PATHS = new Set(["/library", "/forms", "/reports", "/library-analytics", "/members", "/sign-ins"]);

/** `tabs`: the office hub tabs of this page (nav.ts HUBS) above the screen (P205b: Members and organization is the first
 * tab of Organization & people). */
export function HubFrame({ view, title, tabs = false }: { view: HubView; title: string; tabs?: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const hash = useRouterState({ select: (s) => s.location.hash });
  const frame = useRef<HTMLIFrameElement>(null);
  // The first address only: later moves are made inside the frame (no reload).
  const [src] = useState(() => `/hub.html#${hubHash(view, hash)}`);

  // The office's address changed by itself (the sidebar, Back to a step of the office): the hub follows.
  useEffect(() => {
    const w = frame.current?.contentWindow;
    if (!w) return;
    const want = `#${hubHash(view, hash)}`;
    try {
      if (w.location.hash !== want) w.location.hash = want;
    } catch {
      /* not loaded yet: it starts on `src` */
    }
  }, [hash, view]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== frame.current?.contentWindow) return;
      const d = e.data as { source?: unknown; type?: unknown; path?: unknown; hash?: unknown } | null;
      if (!d || d.source !== "agentic-hub" || typeof d.hash !== "string") return;
      const h = d.hash.replace(/^#/, "");
      if (d.type === "route" && typeof d.path === "string" && OFFICE_PATHS.has(d.path)) {
        void navigate({ to: d.path, hash: h, replace: true });
      } else if (d.type === "prima") {
        void navigate({ to: "/prima", hash: h });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [navigate]);

  return (
    <div className="flex h-[calc(100dvh-4rem-1px-env(safe-area-inset-top)-4.5rem-env(safe-area-inset-bottom))] flex-col md:h-[calc(100dvh-4rem-1px-env(safe-area-inset-top))]">
      {tabs && (
        <div className="shrink-0 px-4 pt-3 md:px-8">
          <HubTabs />
        </div>
      )}
      <iframe ref={frame} src={src} allow="clipboard-write" title={t(title)} className="block min-h-0 w-full flex-1 border-0 bg-bg" />
    </div>
  );
}
