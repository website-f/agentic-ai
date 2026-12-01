/**
 * P155 (Fitri, 1 Dec 2026: "their screen time"): while someone really uses the office, tell the API
 * once a minute (POST /api/activity/beat {where: "office"}). Really uses: the page is visible and
 * there was a key press, click, scroll or touch in the last two minutes. The API counts at most one
 * minute a minute per person, however many tabs (or Prima beside it) send it
 * (apps/api/agentic/usage/activity.py), for Prima's Members and organization > Sign-in and usage.
 * Never throws and never shows anything.
 */
import { useEffect } from "react";

import { api } from "@/lib/api";

const EVERY = 60_000;
const IDLE_AFTER = 120_000;
const INPUT = ["pointerdown", "keydown", "wheel", "scroll", "touchstart"] as const;

let running = 0;
let lastInput = 0;
let timer = 0;

function onInput(): void {
  lastInput = Date.now();
}

function tick(): void {
  if (typeof document === "undefined" || document.visibilityState !== "visible") return;
  if (Date.now() - lastInput > IDLE_AFTER) return;
  void api("/api/activity/beat", "POST", { where: "office" }).catch(() => undefined);
}

function start(): () => void {
  running += 1;
  if (running === 1) {
    try {
      lastInput = Date.now(); // opening the office is using it
      for (const e of INPUT) window.addEventListener(e, onInput, { passive: true, capture: true });
      timer = window.setInterval(tick, EVERY);
    } catch {
      // never in the way
    }
  }
  return () => {
    running = Math.max(0, running - 1);
    if (running) return;
    window.clearInterval(timer);
    for (const e of INPUT) window.removeEventListener(e, onInput, { capture: true });
  };
}

/** The heartbeat for as long as the signed-in shell is shown. */
export function useActivityBeat(): void {
  useEffect(() => start(), []);
}
