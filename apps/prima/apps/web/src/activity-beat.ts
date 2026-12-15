/**
 * P155 (Fitri, 1 Dec 2026: "their screen time"): while someone really uses Prima, tell the office once a minute
 * (POST /api/activity/beat {where: 'prima'}). Really uses: the page is visible and there was a key press, click, scroll
 * or touch in the last two minutes. The office counts at most one minute a minute per person, however many tabs or
 * apps send it (apps/api/agentic/usage/activity.py), for the office's Sign-in and usage page.
 * Only with the office (server mode, me.office); never throws and never shows anything.
 */
import { useEffect } from 'react';

const EVERY = 60_000;
const IDLE_AFTER = 120_000;
const INPUT = ['pointerdown', 'keydown', 'wheel', 'scroll', 'touchstart'] as const;

let running = 0;
let lastInput = 0;
let timer = 0;

function onInput(): void {
  lastInput = Date.now();
}

function tick(): void {
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
  if (Date.now() - lastInput > IDLE_AFTER) return;
  const csrf = /(?:^|;\s*)agentic_csrf=([^;]+)/.exec(document.cookie)?.[1] ?? '';
  void fetch('/api/activity/beat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': decodeURIComponent(csrf) },
    body: JSON.stringify({ where: 'prima' }),
  }).catch(() => undefined);
}

/** Start the heartbeat (once, however many times it is asked for); the returned function stops it. */
export function startActivityBeat(): () => void {
  running += 1;
  if (running === 1) {
    try {
      lastInput = Date.now(); // opening the app is using it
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

/** The heartbeat while `on` (Prima with the office). */
export function useActivityBeat(on: boolean): void {
  useEffect(() => (on ? startActivityBeat() : undefined), [on]);
}
