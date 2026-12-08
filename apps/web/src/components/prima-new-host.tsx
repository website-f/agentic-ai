/** P177n (Fitri, 7 Dec 2026: "do another prima-new ... people still remain use current prima one"):
 * the proposed Systems design of Prima, at the office's /prima-new. The same Prima app and screens,
 * opened with ?ui=new, in its own kept frame beside the current one (components/prima-host.tsx):
 *
 * - loaded only once /prima-new has been opened (pages/prima-new.tsx), then kept while the person
 *   moves around the office, as the current Prima is;
 * - shown only on /prima-new; /prima still shows the current design;
 * - the office's address follows the Systems design (/prima-new#sys/hr, /prima-new#hr/leave), and an
 *   address typed or linked from outside opens that place in it;
 * - "Back to the current design" in it moves to /prima on the same screen, and "Try the new design"
 *   in the current one moves here. While it is a proposal its frame runs only while /prima-new is on
 *   screen (PrimaNewHost), so one Prima runs at a time. */
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { useLang, useT } from "@/i18n";
import { setInOffice } from "@/lib/start-in-prima";
import { useMyAiSheet } from "@/components/my-ai-sheet";
import { PRIMA_NEW_PATH, usePrimaNew } from "@/lib/prima-new";
import { handPrimaLanguage, primaScreen } from "@/lib/prima-screen";
import { cn } from "@/lib/utils";

const APP = "/prima/?ui=new";

export function PrimaNewHost() {
  const mounted = usePrimaNew((s) => s.mounted);
  const pathname = useRouterState({ select: (st) => st.location.pathname });
  // While it is a proposal, the new design runs only while it is on screen: two Prima apps kept
  // loaded side by side would each poll the server and the clock (opening it again takes a moment).
  return mounted && pathname === PRIMA_NEW_PATH ? <PrimaNewFrame /> : null;
}

function PrimaNewFrame() {
  const t = useT();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (st) => st.location.pathname });
  const hash = useRouterState({ select: (st) => st.location.hash });
  const frame = useRef<HTMLIFrameElement>(null);
  // The screen the page opened on, read once: the frame starts there and it counts as reported.
  const [first] = useState(() => primaScreen(window.location.hash));
  const reported = useRef(first ? first.slice(1) : "");
  const shown = pathname === PRIMA_NEW_PATH;
  const shownRef = useRef(shown);
  useEffect(() => {
    shownRef.current = shown;
  }, [shown]);
  const [src] = useState(() => {
    handPrimaLanguage(useLang.getState().lang);
    return APP + (first || "#sys");
  });
  const post = (msg: Record<string, unknown>) => {
    try {
      frame.current?.contentWindow?.postMessage({ source: "office", ...msg }, window.location.origin);
    } catch {
      /* not loaded yet */
    }
  };
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const w = frame.current?.contentWindow;
      if (e.origin !== window.location.origin || !w || e.source !== w) return;
      const d = e.data as { source?: unknown; type?: unknown; hash?: unknown; ui?: unknown; systems?: unknown } | null;
      if (!d || d.source !== "prima") return;
      if (d.type === "open-my-ai") {
        useMyAiSheet.getState().setOpen(true);
      } else if (d.type === "open-office") {
        setInOffice(true);
        void navigate({ to: "/" });
      } else if (d.type === "switch-ui" && d.ui === "old") {
        const h = typeof d.hash === "string" ? primaScreen(d.hash) : "";
        void navigate({ to: "/prima", hash: h ? h.slice(1) : undefined });
      } else if (d.type === "route" && d.systems === true && typeof d.hash === "string" && primaScreen(d.hash)) {
        // Only the Systems shell's own reports (App.tsx's plain ones name the screen without its place).
        reported.current = d.hash.slice(1);
        if (shownRef.current) void navigate({ to: PRIMA_NEW_PATH, hash: d.hash.slice(1), replace: true } as never);
      }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [navigate]);
  // While shown, the site's start is Prima (as with the current design).
  useEffect(() => {
    if (shown) setInOffice(false);
  }, [shown]);
  // The address changed from outside (a link, Back in the browser): open that place in it.
  useEffect(() => {
    if (!shown || !hash || hash === reported.current || !primaScreen(`#${hash}`)) return;
    reported.current = hash;
    post({ type: "go", hash: `#${hash}` });
  }, [hash, shown]);
  return (
    <iframe
      ref={frame}
      src={src}
      title={t("Prima (new design)")}
      allow="camera; geolocation; clipboard-write"
      aria-hidden={!shown}
      tabIndex={shown ? undefined : -1}
      className={cn("fixed inset-0 z-[35] h-dvh w-full border-0 bg-bg", shown ? "block" : "hidden")}
    />
  );
}
