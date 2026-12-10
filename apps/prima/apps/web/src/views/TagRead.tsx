import { useEffect, useRef, useState } from 'react';
import type { CheckpointTagRead } from '@prima/core';
import { api } from '../api';

/**
 * Reading a checkpoint tag on the site's shared phone (Fauzan, 9 Dec 2026): an NFC tap where the phone can (Android
 * Chrome), else the point's QR code with the back camera (every phone, iPhone included). The phone's location goes with
 * the read so a QR code photographed and read away from the site is marked.
 */
export type TagPoint = {
  id: string;
  name: string;
  tagCode: string;
  tagKind?: 'NFC' | 'QR' | 'BOTH' | 'GPS';
  clockPoint?: boolean;
  lat?: number | null;
  lng?: number | null;
};

// Web NFC is in Chrome on Android only; the type is not in TypeScript's DOM library yet.
interface NdefReading {
  serialNumber: string;
  message: { records: { recordType: string; data?: DataView; encoding?: string }[] };
}
interface NdefReaderLike {
  scan(opts?: { signal?: AbortSignal }): Promise<void>;
  write(message: { records: { recordType: 'text'; data: string }[] }, opts?: { overwrite?: boolean; signal?: AbortSignal }): Promise<void>;
  onreading: ((e: NdefReading) => void) | null;
  onreadingerror: (() => void) | null;
}

export function nfcSupported(): boolean {
  return 'NDEFReader' in window;
}

/**
 * Reads the checkpoint code written on the tag as a text record. A tag with no text (an old or blank tag already on the
 * wall) is known by its chip serial instead, as NFC- and the serial.
 */
export async function readNfcTag(): Promise<{ tagCode: string; tagSerial: string | null }> {
  if (!nfcSupported()) throw new Error('This phone cannot read NFC tags. Scan the QR code instead, if the point has one.');
  const Reader = (window as unknown as { NDEFReader: new () => NdefReaderLike }).NDEFReader;
  const reader = new Reader();
  const stop = new AbortController();
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('No tag read in 20 seconds. Try again, holding the phone still on the tag.')),
        20_000,
      );
      reader.onreading = (e) => {
        clearTimeout(timer);
        const text = e.message.records.find((r) => r.recordType === 'text' && r.data);
        const serial = (e.serialNumber || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
        if (!text && serial) return resolve({ tagCode: `NFC-${serial}`.slice(0, 40), tagSerial: e.serialNumber });
        if (!text) return reject(new Error('This tag has no checkpoint code. Ask your supervisor to check the tag.'));
        resolve({ tagCode: new TextDecoder(text.encoding ?? 'utf-8').decode(text.data), tagSerial: e.serialNumber || null });
      };
      reader.onreadingerror = () => {
        clearTimeout(timer);
        reject(new Error('The tag could not be read. Try again.'));
      };
      reader.scan({ signal: stop.signal }).catch((err: unknown) => {
        clearTimeout(timer);
        reject(
          new Error(
            err instanceof Error && err.name === 'NotAllowedError'
              ? 'Allow NFC for this app, then try again.'
              : 'NFC is off or not available. Turn on NFC in the phone settings.',
          ),
        );
      });
    });
  } finally {
    stop.abort();
  }
}

/** Writes a checkpoint's code onto a blank or reused NFC tag as a text record (Android Chrome; Fauzan, 9 Dec 2026). */
export async function writeNfcTag(code: string): Promise<void> {
  if (!nfcSupported()) throw new Error('This phone cannot write NFC tags. Use an Android phone with Chrome and NFC turned on.');
  const Reader = (window as unknown as { NDEFReader: new () => NdefReaderLike }).NDEFReader;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 20_000);
  try {
    await new Reader().write({ records: [{ recordType: 'text', data: code }] }, { overwrite: true, signal: stop.signal });
  } catch (e) {
    throw new Error(
      e instanceof Error && e.name === 'NotAllowedError'
        ? 'Allow NFC for this app, then try again.'
        : stop.signal.aborted
          ? 'No tag found in 20 seconds. Hold the phone on the tag and try again.'
          : 'The tag could not be written. It may be locked or full.',
    );
  } finally {
    clearTimeout(timer);
  }
}

/** The phone's location for a read; none when the phone will not give it in 8 seconds. */
export function hereNow(): Promise<{ lat: number | null; lng: number | null; accuracyM: number | null }> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ lat: null, lng: null, accuracyM: null });
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracyM: p.coords.accuracy }),
      () => resolve({ lat: null, lng: null, accuracyM: null }),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  });
}

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;

/** The back camera reading a QR code: the browser's own reader where it has one, else jsQR (iPhone). */
export function QrCamera({ onRead, onFail }: { onRead: (text: string) => void; onFail: (msg: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const cb = useRef({ onRead, onFail });
  cb.current = { onRead, onFail };
  useEffect(() => {
    let stream: MediaStream | null = null;
    let stop = false;
    (async () => {
      try {
        const Ctor = (window as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
        const det = Ctor ? new Ctor({ formats: ['qr_code'] }) : null;
        const jsQR = det ? null : (await import('jsqr')).default;
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        const v = video.current;
        if (stop || !v) return stream.getTracks().forEach((t) => t.stop());
        v.srcObject = stream;
        await v.play();
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        while (!stop) {
          let text: string | null = null;
          if (det) text = (await det.detect(v).catch(() => []))[0]?.rawValue ?? null;
          else if (jsQR && ctx && v.videoWidth) {
            const w = Math.min(v.videoWidth, 640);
            const h = Math.round((v.videoHeight * w) / v.videoWidth);
            canvas.width = w;
            canvas.height = h;
            ctx.drawImage(v, 0, 0, w, h);
            text = jsQR(ctx.getImageData(0, 0, w, h).data, w, h)?.data ?? null;
          }
          if (text?.trim()) return cb.current.onRead(text.trim());
          await new Promise((r) => setTimeout(r, 250));
        }
      } catch {
        if (!stop) cb.current.onFail('The camera could not be opened. Allow the camera for this app, then try again.');
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return (
    <div style={{ position: 'relative', borderRadius: 16, overflow: 'hidden', background: '#111', aspectRatio: '1', maxWidth: 360 }}>
      <video ref={video} muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      <div style={{ position: 'absolute', inset: '18%', border: '3px solid rgba(255,255,255,0.9)', borderRadius: 14 }} />
    </div>
  );
}

/**
 * The tag step of a clock in, clock out or patrol on the shared phone. It shows the ways this phone can read the
 * site's points and hands back the read with the phone's location. The test version picks the point on screen.
 */
export function TagStep({
  points,
  purpose,
  site,
  onRead,
}: {
  points: TagPoint[];
  purpose: 'clock' | 'patrol';
  site: { lat: number; lng: number };
  onRead: (read: CheckpointTagRead) => void;
}) {
  const [busy, setBusy] = useState<'NFC' | 'QR' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [testTag, setTestTag] = useState(points[0]?.tagCode ?? '');
  const [testAway, setTestAway] = useState(false);
  // Test version: the phone stands at the point (its geotag, else the site), or 500 m away.
  const testRead = (method: 'NFC' | 'QR') => {
    const p = points.find((x) => x.tagCode === testTag);
    const lat = (p?.lat ?? site.lat) + (testAway ? 0.0045 : 0.00005);
    onRead({
      tagCode: testTag,
      method,
      tagSerial: method === 'NFC' ? `TEST:${testTag}` : null,
      lat,
      lng: p?.lng ?? site.lng,
      accuracyM: 8,
    });
  };
  const kinds = new Set(points.map((p) => p.tagKind ?? 'NFC'));
  // Points with no tag (location only, rule OPS-PATROL-IDLE): the guard presses the point when there.
  const gpsPoints = points.filter((p) => p.tagKind === 'GPS');
  const atGps = async (p: TagPoint) => {
    setErr(null);
    const at =
      api.mode === 'demo'
        ? { lat: (p.lat ?? site.lat) + (testAway ? 0.0045 : 0.00005), lng: p.lng ?? site.lng, accuracyM: 8 }
        : await hereNow();
    onRead({ tagCode: p.tagCode, method: 'GPS', tagSerial: null, ...at });
  };
  const gpsButtons = gpsPoints.length > 0 && (
    <div className="row" style={{ gap: 6 }}>
      {gpsPoints.map((p) => (
        <button key={p.id} className="btn" onClick={() => void atGps(p)}>
          I am at {p.name}
          {api.mode === 'demo' ? ' (test)' : ''}
        </button>
      ))}
    </div>
  );
  const nfcUsed = kinds.has('NFC') || kinds.has('BOTH');
  const qrUsed = kinds.has('QR') || kinds.has('BOTH');
  const done = async (method: 'NFC' | 'QR', tagCode: string, tagSerial: string | null) => {
    const at = await hereNow();
    setBusy(null);
    onRead({ tagCode, method, tagSerial, ...at });
  };
  const nfc = async () => {
    setErr(null);
    setBusy('NFC');
    try {
      const r = await readNfcTag();
      await done('NFC', r.tagCode, r.tagSerial);
    } catch (e) {
      setBusy(null);
      setErr(e instanceof Error ? e.message : 'The tag could not be read.');
    }
  };
  const what = purpose === 'clock' ? 'the clock-in point' : 'the checkpoint';
  if (api.mode === 'demo')
    return (
      <div className="field">
        <label className="label" htmlFor="dev-tag">
          Test only: which tag the phone reads at {what}
        </label>
        <select id="dev-tag" className="select" value={testTag} onChange={(e) => setTestTag(e.target.value)}>
          {points.map((c) => (
            <option key={c.id} value={c.tagCode}>
              {c.name} ({c.tagCode}, {c.tagKind === 'BOTH' ? 'NFC or QR' : (c.tagKind ?? 'NFC')})
            </option>
          ))}
        </select>
        <div className="seg" style={{ alignSelf: 'flex-start' }}>
          <button aria-pressed={!testAway} onClick={() => setTestAway(false)}>
            At the point (test)
          </button>
          <button aria-pressed={testAway} onClick={() => setTestAway(true)}>
            500 m away (test)
          </button>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {nfcUsed && (
            <button className="btn" onClick={() => testRead('NFC')}>
              Tap NFC tag (test)
            </button>
          )}
          {qrUsed && (
            <button className="btn" onClick={() => testRead('QR')}>
              Scan QR code (test)
            </button>
          )}
        </div>
        {gpsButtons}
      </div>
    );
  return (
    <div className="field">
      <span className="label">Read the tag at {what}</span>
      {busy === 'QR' ? (
        <>
          <QrCamera
            onRead={(text) => void done('QR', text, null)}
            onFail={(m) => {
              setBusy(null);
              setErr(m);
            }}
          />
          <button className="btn btn-ghost" onClick={() => setBusy(null)}>
            Stop camera
          </button>
        </>
      ) : busy === 'NFC' ? (
        <div className="notice" data-tone="info" role="status">
          Hold the back of the phone against the tag…
        </div>
      ) : (
        <div className="row" style={{ gap: 6 }}>
          {nfcUsed && nfcSupported() && (
            <button className="btn btn-primary" onClick={() => void nfc()}>
              Tap NFC tag
            </button>
          )}
          {qrUsed && (
            <button className="btn btn-primary" onClick={() => setBusy('QR')}>
              Scan QR code
            </button>
          )}
        </div>
      )}
      {nfcUsed && !qrUsed && !nfcSupported() && (
        <div className="notice" data-tone="crit">
          This phone cannot read NFC tags and this site's points have no QR code. Ask your Operations Manager to set QR codes.
        </div>
      )}
      {gpsButtons}
      <span className="muted small">The phone's location is checked with each read. A tag is accepted only at its point.</span>
      {err && (
        <div className="notice" data-tone="crit" role="alert">
          {err}
        </div>
      )}
    </div>
  );
}
