import { useEffect, useRef, useState } from 'react';
import type { CheckpointTagRead } from '@prima/core';
import { api } from '../api';
import { ErrorNotice, hhmm, useAction } from '../ui';
import { TagStep, hereNow, type TagPoint } from './TagRead';

/**
 * A patrol round on the site's shared phone (Fauzan, 9 Dec 2026): the guard signs in once with staff number and PIN,
 * reads each checkpoint's NFC tag or QR code, and while the round is open the phone sends its location every minute
 * so the OM sees the route. Location is kept only while the guard is clocked in at the site; it stops at End patrol.
 */
export function PatrolRound({ site, points, onDone }: { site: { lat: number; lng: number }; points: TagPoint[]; onDone: () => void }) {
  const [staffNo, setStaffNo] = useState('');
  const [pin, setPin] = useState('');
  const [on, setOn] = useState(false);
  const [reads, setReads] = useState<{ name: string; at: string }[]>([]);
  const [sent, setSent] = useState<{ at: string; ok: boolean; why?: string } | null>(null);
  const [n, setN] = useState(0);
  const act = useAction();
  const who = useRef({ staffNo, pin });
  who.current = { staffNo, pin };

  // Every minute while the round is open. The test version stands the phone at the site.
  useEffect(() => {
    if (!on) return;
    let stop = false;
    const send = async () => {
      const h = api.mode === 'demo' ? { lat: site.lat + 0.0003, lng: site.lng, accuracyM: 6 } : await hereNow();
      if (stop) return;
      if (h.lat == null || h.lng == null) return setSent({ at: new Date().toISOString(), ok: false, why: 'no location from the phone' });
      try {
        const r = await api.patrolPing({
          ...who.current,
          lat: h.lat,
          lng: h.lng,
          accuracyM: h.accuracyM,
          capturedAt: new Date().toISOString(),
        });
        if (!stop && r.kept) setSent({ at: new Date().toISOString(), ok: true });
      } catch (e) {
        if (!stop) setSent({ at: new Date().toISOString(), ok: false, why: e instanceof Error ? e.message : 'not sent' });
      }
    };
    void send();
    const t = setInterval(() => void send(), 60_000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [on, site.lat, site.lng]);

  const read = async (r: CheckpointTagRead) => {
    const res = await act.run(() => api.scan({ staffNo, pin, ...r }));
    if (res) setReads((x) => [{ name: res.checkpoint.name, at: res.scan.at }, ...x]);
    setN((k) => k + 1);
  };
  // Ending the round tells the server, so the not-moving alert stops (rule OPS-PATROL-IDLE); leaving works even if it fails.
  const end = async () => {
    if (on) {
      const h = api.mode === 'demo' ? { lat: site.lat + 0.0003, lng: site.lng, accuracyM: 6 } : await hereNow();
      await api
        .patrolPing({ ...who.current, lat: h.lat, lng: h.lng, accuracyM: h.accuracyM, capturedAt: new Date().toISOString(), end: true })
        .catch(() => null);
    }
    onDone();
  };
  const press = (k: string) => setPin((p) => (k === '⌫' ? p.slice(0, -1) : p.length < 4 ? p + k : p));

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Patrol round</h2>
        <button className="btn btn-ghost" data-no-confirm onClick={() => void end()}>
          {on ? 'End patrol' : 'Back'}
        </button>
      </div>
      <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!on ? (
          <>
            <div className="field">
              <label className="label" htmlFor="pr-staff">
                Staff number
              </label>
              <input
                id="pr-staff"
                className="input mono"
                value={staffNo}
                onChange={(e) => setStaffNo(e.target.value.toUpperCase())}
                autoComplete="off"
              />
            </div>
            <div className="field">
              <span className="label">PIN</span>
              <div className="pin-dots" aria-label={`${pin.length} of 4 digits entered`}>
                {[0, 1, 2, 3].map((i) => (
                  <span key={i} data-on={i < pin.length} />
                ))}
              </div>
              <div className="keypad">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((k, i) =>
                  k ? (
                    <button key={i} onClick={() => press(k)} aria-label={k === '⌫' ? 'Delete' : k}>
                      {k}
                    </button>
                  ) : (
                    <span key={i} />
                  ),
                )}
              </div>
            </div>
            <button className="btn btn-primary" disabled={!staffNo || pin.length !== 4} onClick={() => setOn(true)}>
              Start patrol
            </button>
            <span className="muted small">
              While the patrol is open this phone sends its location every minute, only while you are clocked in here. It stops when you
              press End patrol. If it stays still or sends nothing for long, your officer and OM are alerted.
            </span>
          </>
        ) : (
          <>
            <div className="notice" data-tone={sent && !sent.ok ? 'warn' : 'info'} role="status">
              {staffNo} on patrol.{' '}
              {sent ? (sent.ok ? `Location sent ${hhmm(sent.at)}.` : `Location not kept: ${sent.why}.`) : 'Sending location…'}
            </div>
            <ErrorNotice error={act.error} />
            <TagStep key={n} points={points} purpose="patrol" site={site} onRead={(r) => void read(r)} />
            {reads.length > 0 && (
              <div className="list">
                {reads.map((r) => (
                  <div key={r.at} className="list-item">
                    <span>{r.name}</span>
                    <span className="small num">{hhmm(r.at)}</span>
                  </div>
                ))}
              </div>
            )}
            <button className="btn" data-no-confirm onClick={() => void end()}>
              End patrol
            </button>
          </>
        )}
      </div>
    </section>
  );
}
