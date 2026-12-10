import { useEffect, useState } from 'react';
import type { PatrolCheckpoint } from '@prima/core';
import { api } from '../api';
import { Chip, ErrorNotice, hhmm, useAction } from '../ui';
import { RecordButton } from './RecordForm';
import { qrSvg } from './ScanBox';
import { QrCamera, hereNow, nfcSupported, readNfcTag, writeNfcTag } from './TagRead';
import { OSM_ATTRIBUTION, OSM_TILE_URL, fixedMapHalfM, osmTiles } from '../osm-tiles';

type SiteGeo = { lat: number; lng: number; geofenceM: number };

/** GPS from pasted text: "3.1390, 101.6869" or a Google Maps or OpenStreetMap link. Null when none is found. */
export function parseLatLng(text: string): { lat: number; lng: number } | null {
  const t = text.trim();
  const m =
    t.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/) ??
    t.match(/[@=/](-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) ??
    t.match(/mlat=(-?\d+(?:\.\d+)?)&mlon=(-?\d+(?:\.\d+)?)/) ??
    t.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/**
 * Tap the point's spot on the street map from the office (Fauzan, 9 Dec 2026: "Use osm free public server first").
 * The map is OpenStreetMap's public tiles (light use: an OM placing points now and then) unless the server names its
 * own tile service; the view is fixed to the site's area. The test version calls nothing outside: plain drawing.
 */
function GeoPicker({
  site,
  others,
  pin,
  radiusM,
  onPick,
}: {
  site: SiteGeo;
  others: PatrolCheckpoint[];
  pin: { lat: number; lng: number } | null;
  radiusM: number;
  onPick: (p: { lat: number; lng: number }) => void;
}) {
  const [tiles, setTiles] = useState<string | null>(null);
  useEffect(() => {
    if (api.mode === 'demo') return;
    let live = true;
    api
      .mapTiles()
      .then((t) => live && setTiles(t?.url ?? `${OSM_TILE_URL}/{z}/{x}/{y}.png`))
      .catch(() => live && setTiles(`${OSM_TILE_URL}/{z}/{x}/{y}.png`));
    return () => {
      live = false;
    };
  }, []);
  const half = fixedMapHalfM(site.geofenceM);
  const cos = Math.cos((site.lat * Math.PI) / 180);
  const toU = (p: { lat: number; lng: number }) => ({
    x: 120 + (((p.lng - site.lng) * 111_320 * cos) / half) * 110,
    y: 120 - (((p.lat - site.lat) * 110_574) / half) * 110,
  });
  const r = (m: number) => (m / half) * 110;
  const click = (e: React.MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const ux = ((e.clientX - box.left) / box.width) * 240;
    const uy = ((e.clientY - box.top) / box.height) * 240;
    const east = ((ux - 120) / 110) * half;
    const north = ((120 - uy) / 110) * half;
    onPick({ lat: +(site.lat + north / 110_574).toFixed(6), lng: +(site.lng + east / (111_320 * cos)).toFixed(6) });
  };
  return (
    <figure style={{ margin: 0, maxWidth: 360 }}>
      <div style={{ position: 'relative', overflow: 'hidden', borderRadius: 8, border: '1px solid var(--line)' }}>
        {tiles &&
          osmTiles(site, half, 110, 240, tiles).map((t) => (
            <img
              key={t.url}
              src={t.url}
              alt=""
              loading="lazy"
              referrerPolicy="strict-origin-when-cross-origin"
              style={{
                position: 'absolute',
                left: `${t.leftPct}%`,
                top: `${t.topPct}%`,
                width: `${t.sizePct}%`,
                height: `${t.sizePct}%`,
                maxWidth: 'none',
                pointerEvents: 'none',
              }}
            />
          ))}
        <svg
          viewBox="0 0 240 240"
          width="100%"
          role="img"
          aria-label="Tap the point's spot"
          onClick={click}
          style={{ position: 'relative', display: 'block', cursor: 'crosshair' }}
        >
          <circle cx={120} cy={120} r={r(site.geofenceM)} fill="rgba(37,99,235,0.08)" stroke="#2563eb" strokeDasharray="4 3" />
          {others
            .filter((o) => o.lat != null && o.lng != null)
            .map((o) => {
              const u = toU({ lat: o.lat as number, lng: o.lng as number });
              return <circle key={o.id} cx={u.x} cy={u.y} r={3} fill="#64748b" />;
            })}
          {pin && (
            <>
              <circle cx={toU(pin).x} cy={toU(pin).y} r={Math.max(r(radiusM), 3)} fill="rgba(220,38,38,0.15)" stroke="#dc2626" />
              <circle cx={toU(pin).x} cy={toU(pin).y} r={3} fill="#dc2626" />
            </>
          )}
        </svg>
      </div>
      <figcaption className="muted small">
        Tap the point's spot. Blue: site area; red: this point's area.{' '}
        {tiles ? (
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            {OSM_ATTRIBUTION}
          </a>
        ) : (
          'Street map not shown in the test version.'
        )}
      </figcaption>
    </figure>
  );
}

type Row = { checkpoint: PatrolCheckpoint; scansToday: number; lastScan: string | null };
const KIND_LABEL = { NFC: 'NFC tag', QR: 'QR code', BOTH: 'NFC or QR', GPS: 'Location only' } as const;

/** A printable page with the point's QR code: only the tag code is in it, no link (Fauzan, 9 Dec 2026). */
function printQr(siteCode: string, cp: PatrolCheckpoint) {
  const w = window.open('', '_blank', 'width=420,height=560');
  if (!w) return;
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
  w.document.write(
    `<!DOCTYPE html><title>${esc(cp.tagCode)}</title><body style="font-family:sans-serif;text-align:center;padding:24px">` +
      `<div style="width:260px;margin:0 auto">${qrSvg(cp.tagCode)}</div><h2>${esc(cp.name)}</h2><p>${esc(siteCode)} · ${esc(cp.tagCode)}</p>` +
      `<script>window.print()</script></body>`,
  );
  w.document.close();
}

/**
 * A site's patrol points (Fauzan, 9 Dec 2026): the covering OM, ROM, OGM or Operations Director sets each point's tag
 * (NFC, QR or either), the clock point, and its geotag area. The company office can still add a point by record form.
 */
export function SiteCheckpoints({
  siteId,
  siteCode,
  site,
  companyId,
  rows,
  canSet,
}: {
  siteId: string;
  site: SiteGeo;
  siteCode: string;
  companyId: string;
  rows: Row[];
  canSet: boolean;
}) {
  const [editing, setEditing] = useState<PatrolCheckpoint | 'new' | null>(null);
  const [wrote, setWrote] = useState<{ id: string; text: string; ok: boolean } | null>(null);
  // Write the point's code onto a blank NFC sticker with this phone (Android Chrome), so no other app is needed.
  const write = async (c: PatrolCheckpoint) => {
    setWrote({ id: c.id, text: 'Hold the phone on the blank tag…', ok: true });
    try {
      await writeNfcTag(c.tagCode);
      setWrote({ id: c.id, text: `Written. This tag is now ${c.name}.`, ok: true });
    } catch (e) {
      setWrote({ id: c.id, text: e instanceof Error ? e.message : 'Not written.', ok: false });
    }
  };
  return (
    <section>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
        <h3>Patrol checkpoints today</h3>
        {canSet ? (
          <button className="btn btn-sm" onClick={() => setEditing('new')}>
            Add checkpoint
          </button>
        ) : (
          <RecordButton kind="checkpoint" companyId={companyId} label="Add checkpoint" />
        )}
      </div>
      {editing && (
        <CheckpointForm
          siteId={siteId}
          site={site}
          others={rows.map((x) => x.checkpoint).filter((c) => editing === 'new' || c.id !== editing.id)}
          cp={editing === 'new' ? null : editing}
          onDone={() => setEditing(null)}
        />
      )}
      <div className="list">
        {rows.length === 0 && <div className="empty">No checkpoints yet.</div>}
        {rows.map(({ checkpoint: c, scansToday, lastScan }) => (
          <div key={c.id} className="list-item">
            <div>
              <div>
                {c.name} {c.clockPoint && <Chip tone="info">Clock point</Chip>}
              </div>
              <div className="muted small">
                <span className="mono">{c.tagCode}</span> · {KIND_LABEL[c.tagKind ?? 'NFC']} ·{' '}
                {c.lat != null ? `geotag ${c.radiusM} m` : 'site area'}
              </div>
            </div>
            <div className="row" style={{ gap: 6 }}>
              <div className="small num">
                {scansToday ? `${scansToday} scans, last ${hhmm(lastScan)}` : <Chip tone="warn">Not scanned</Chip>}
              </div>
              {(c.tagKind === 'QR' || c.tagKind === 'BOTH') && (
                <button className="btn btn-sm" onClick={() => printQr(siteCode, c)}>
                  Print QR
                </button>
              )}
              {canSet && c.tagKind !== 'QR' && c.tagKind !== 'GPS' && nfcSupported() && (
                <button className="btn btn-sm" onClick={() => void write(c)}>
                  Write NFC tag
                </button>
              )}
              {wrote?.id === c.id && (
                <span className="small" role="status" style={{ color: wrote.ok ? undefined : 'var(--crit)' }}>
                  {wrote.text}
                </span>
              )}
              {canSet && (
                <button className="btn btn-sm" onClick={() => setEditing(c)}>
                  Change
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function CheckpointForm({
  siteId,
  site,
  others,
  cp,
  onDone,
}: {
  siteId: string;
  site: SiteGeo;
  others: PatrolCheckpoint[];
  cp: PatrolCheckpoint | null;
  onDone: () => void;
}) {
  const [scan, setScan] = useState<'QR' | 'NFC' | null>(null);
  const [scanNote, setScanNote] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  // An existing printed QR or a tag already on the wall becomes the point's tag: scan it instead of typing a code.
  const readExistingNfc = async () => {
    setScan('NFC');
    setScanNote(null);
    try {
      const r = await readNfcTag();
      setTagCode(r.tagCode);
      setTagKind('NFC');
      setScanNote('NFC tag read. Its code is filled in.');
    } catch (e) {
      setScanNote(e instanceof Error ? e.message : 'The tag could not be read.');
    }
    setScan(null);
  };
  const [name, setName] = useState(cp?.name ?? '');
  const [tagCode, setTagCode] = useState(cp?.tagCode ?? '');
  const [tagKind, setTagKind] = useState<'NFC' | 'QR' | 'BOTH' | 'GPS'>(cp?.tagKind ?? 'BOTH');
  const [clockPoint, setClockPoint] = useState(!!cp?.clockPoint);
  const [geo, setGeo] = useState<{ lat: number; lng: number; accuracyM: number | null } | null>(
    cp?.lat != null && cp.lng != null ? { lat: cp.lat, lng: cp.lng, accuracyM: null } : null,
  );
  const [radiusM, setRadiusM] = useState(String(cp?.radiusM ?? 30));
  const [retire, setRetire] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const { run, busy, error } = useAction();
  const takeHere = async () => {
    setLocating(true);
    const h = await hereNow();
    setLocating(false);
    setGeo(h.lat != null && h.lng != null ? { lat: h.lat, lng: h.lng, accuracyM: h.accuracyM } : null);
  };
  const save = async () => {
    const body =
      retire !== null
        ? { id: cp?.id, retireReason: retire }
        : {
            id: cp?.id ?? null,
            name,
            tagCode,
            tagKind,
            clockPoint: tagKind !== 'GPS' && clockPoint,
            lat: geo?.lat ?? null,
            lng: geo?.lng ?? null,
            radiusM: geo ? Number(radiusM) : null,
          };
    if (await run(() => api.saveCheckpoint(siteId, body), retire !== null ? 'Checkpoint retired' : 'Checkpoint saved')) onDone();
  };
  return (
    <div className="list" style={{ gap: 10, margin: '10px 0' }}>
      <ErrorNotice error={error} />
      {retire !== null ? (
        <div className="field">
          <label htmlFor="cp-why">Why is {cp?.name} taken out of use?</label>
          <input id="cp-why" className="input" value={retire} onChange={(e) => setRetire(e.target.value)} />
        </div>
      ) : (
        <>
          <div className="field">
            <label htmlFor="cp-name">Point name</label>
            <input id="cp-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Back gate" />
          </div>
          {tagKind !== 'GPS' && (
            <div className="field">
              <label htmlFor="cp-tag">Tag code (written on the NFC tag and in the QR code)</label>
              <input id="cp-tag" className="input mono" value={tagCode} onChange={(e) => setTagCode(e.target.value)} />
              <div className="row" style={{ gap: 6 }}>
                <button className="btn btn-sm" onClick={() => setScan(scan === 'QR' ? null : 'QR')}>
                  {scan === 'QR' ? 'Stop camera' : 'Scan a QR already printed'}
                </button>
                {nfcSupported() && (
                  <button className="btn btn-sm" disabled={scan === 'NFC'} onClick={() => void readExistingNfc()}>
                    {scan === 'NFC' ? 'Hold the phone on the tag…' : 'Read an NFC tag already there'}
                  </button>
                )}
              </div>
              {scan === 'QR' && (
                <QrCamera
                  onRead={(text) => {
                    setTagCode(text);
                    setTagKind('QR');
                    setScan(null);
                    setScanNote('QR code read. Any QR works: Prima keeps a short code made from it, not its content.');
                  }}
                  onFail={(m) => {
                    setScan(null);
                    setScanNote(m);
                  }}
                />
              )}
              {scanNote && <span className="muted small">{scanNote}</span>}
            </div>
          )}
          <div className="field">
            <span className="label">Tag at this point</span>
            <div className="seg" style={{ alignSelf: 'flex-start' }}>
              {(['NFC', 'QR', 'BOTH', 'GPS'] as const).map((k) => (
                <button key={k} aria-pressed={tagKind === k} onClick={() => setTagKind(k)}>
                  {KIND_LABEL[k]}
                </button>
              ))}
            </div>
            <span className="muted small">
              {tagKind === 'GPS'
                ? 'No tag: the guard presses this point on the phone when standing inside its area. Set the geotag below. Easier to fake than a tag, so use it only where a tag cannot stay.'
                : 'iPhones cannot read NFC; give the point a QR code where the site phone is an iPhone.'}
            </span>
          </div>
          {tagKind !== 'GPS' && (
            <label className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={clockPoint} onChange={(e) => setClockPoint(e.target.checked)} />
              Clock point: guards read this tag to clock in and out
            </label>
          )}
          <div className="field">
            <span className="label">Geotag</span>
            {geo ? (
              <span className="small">
                {geo.lat.toFixed(5)}, {geo.lng.toFixed(5)}
                {geo.accuracyM != null && ` (phone GPS within ${Math.round(geo.accuracyM)} m)`}
              </span>
            ) : (
              <span className="muted small">None: reads are accepted anywhere in the site's area.</span>
            )}
            <GeoPicker
              site={site}
              others={others}
              pin={geo}
              radiusM={Number(radiusM) || 30}
              onPick={(p) => setGeo({ ...p, accuracyM: null })}
            />
            <div className="row" style={{ gap: 6 }}>
              <input
                className="input"
                style={{ flex: 1, minWidth: 180 }}
                placeholder="Or paste GPS (3.1390, 101.6869) or a map link"
                aria-label="GPS or map link"
                value={paste}
                onChange={(e) => {
                  setPaste(e.target.value);
                  const p = parseLatLng(e.target.value);
                  if (p) setGeo({ ...p, accuracyM: null });
                }}
              />
            </div>
            <div className="row" style={{ gap: 6 }}>
              <button className="btn btn-sm" disabled={locating} onClick={() => void takeHere()}>
                {locating ? 'Getting location…' : 'Stand at the point and use this phone’s location'}
              </button>
              {geo && (
                <button className="btn btn-sm btn-ghost" onClick={() => setGeo(null)}>
                  Use site area
                </button>
              )}
            </div>
            {geo && (
              <label className="row small" style={{ gap: 6 }}>
                Accept reads within
                <input
                  className="input"
                  style={{ width: 80 }}
                  inputMode="numeric"
                  value={radiusM}
                  onChange={(e) => setRadiusM(e.target.value)}
                />
                m
              </label>
            )}
          </div>
        </>
      )}
      <div className="row">
        <button className="btn btn-primary" disabled={busy} onClick={() => void save()}>
          {retire !== null ? 'Retire point' : 'Save'}
        </button>
        {cp && retire === null && (
          <button className="btn btn-ghost" onClick={() => setRetire('')}>
            Retire point
          </button>
        )}
        <button className="btn btn-ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </div>
  );
}
