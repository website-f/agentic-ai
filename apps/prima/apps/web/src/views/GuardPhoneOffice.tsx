import { Help } from '../help';
import { Named } from '../named';
import { useEffect, useState } from 'react';
import { api, type GuardPhoneBoard, type GuardPhoneCode } from '../api';
import { Chip, ErrorNotice, Kpi, Loading, dateLabel, hhmm, useAction, useLoad, type Tone } from '../ui';
import { Kpis } from '../kpis';
import { fixedMapHalfM, osmTiles } from '../osm-tiles';
import { qrSvg } from './ScanBox';

const STATE: Record<'live' | 'late' | 'offline', { label: string; tone: Tone }> = {
  live: { label: 'Live', tone: 'ok' },
  late: { label: 'Late heartbeat', tone: 'warn' },
  offline: { label: 'Offline', tone: 'crit' },
};

function switchedOff(e: unknown): boolean {
  return typeof e === 'string' ? /switched off/.test(e) : !!e && /switched off/.test((e as { message?: string }).message ?? '');
}

/**
 * On a guard's record, for the company office and HR (the people who set PINs): enrol the guard's own phone with a
 * one-time code, see whether it is signed in, and retire it (lost, changed, or the guard left).
 */
export function GuardPhoneCard({ personId, companyId }: { personId: string; companyId: string }) {
  const act = useAction();
  const { data, error, reload } = useLoad(() => api.guardPhones(companyId), [companyId]);
  const [code, setCode] = useState<GuardPhoneCode | null>(null);
  const [retiring, setRetiring] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  if (error && switchedOff(error)) return null;
  const mine = data?.filter((x) => x.personId === personId) ?? [];
  const active = mine.find((x) => x.status === 'active') ?? null;
  const link = code
    ? `${location.origin}${location.pathname}#guard-phone?u=${encodeURIComponent(code.userId)}&p=${encodeURIComponent(code.phoneId)}&c=${encodeURIComponent(code.code)}`
    : '';
  return (
    <div className="list-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div>
          <div>Own phone sign-in (face plus PIN)</div>
          <div className="muted small">
            The guard opens a one-time link on their own phone. Only one phone at a time; SOS works from it at any time.
          </div>
        </div>
        {active ? (
          <Chip tone={active.signedIn ? 'ok' : 'neutral'}>
            {active.signedIn
              ? `Signed in${active.state ? `, ${STATE[active.state].label.toLowerCase()}` : ''}`
              : `Enrolled ${dateLabel(active.enrolledAt)}`}
          </Chip>
        ) : (
          <Chip tone="neutral">No phone</Chip>
        )}
      </div>
      <ErrorNotice error={act.error ?? (error && !switchedOff(error) ? error : null)} />
      {code && (
        <div className="notice">
          <div>
            Code for {code.name}: <strong data-no-translate>{code.code}</strong>, valid until {hhmm(code.expiresAt)}{' '}
            {dateLabel(code.expiresAt)}. Shown once.
          </div>
          {/* Figma v2 (2 Dec 2026): the guard scans this with their phone; the link below stays for WhatsApp. */}
          <div className="enrol-qr" aria-label={`QR code for ${code.name}'s phone`} dangerouslySetInnerHTML={{ __html: qrSvg(link) }} />
          <div className="small" style={{ wordBreak: 'break-all', marginTop: 4 }} data-no-translate>
            {link}
          </div>
          <div className="row" style={{ gap: 6, marginTop: 6 }}>
            <button className="btn btn-sm" onClick={() => void navigator.clipboard?.writeText(link)}>
              Copy link
            </button>
            <span className="muted small">
              Send it to the guard's own phone only (WhatsApp to their number, or show it to scan in person).
            </span>
          </div>
        </div>
      )}
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
        {active && retiring !== active.phoneId && (
          <button className="btn btn-sm" onClick={() => setRetiring(active.phoneId)}>
            Retire phone
          </button>
        )}
        <button
          className="btn btn-primary btn-sm"
          disabled={act.busy}
          onClick={() =>
            act
              .run(
                () => api.guardPhoneCode(personId),
                active ? 'New code made. Enrolling the new phone retires the old one.' : 'Code made.',
              )
              .then((c) => {
                if (c) setCode(c);
                reload();
              })
          }
        >
          {active ? 'Code for a new phone' : 'Enrol phone'}
        </button>
      </div>
      {active && retiring === active.phoneId && (
        <div className="row" style={{ gap: 8 }}>
          <Named label="Reason">
            <input
              className="input"
              aria-label="Reason"
              placeholder="Reason, e.g. phone lost, changed phone, left"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Named>
          <button
            className="btn btn-primary btn-sm"
            disabled={act.busy || reason.trim().length < 3}
            onClick={() =>
              act
                .run(() => api.revokeGuardPhone(active.phoneId, reason), 'Phone retired. Its sign-in ended now.')
                .then((r) => {
                  if (r) {
                    setRetiring(null);
                    setReason('');
                    reload();
                  }
                })
            }
          >
            Retire
          </button>
        </div>
      )}
      {!data && !error && <Loading what="phones" />}
    </div>
  );
}

/**
 * CMS: guards signed in on their own phones, live, late or offline from the heartbeat, with the last on-duty location,
 * and SOS from phones still open. Acting on an SOS stays on the Emergencies tab, as for every alarm.
 */
export function GuardPhonesBoard() {
  const { data, error, reload } = useLoad(() => api.cmsGuardPhones(), []);
  useEffect(() => {
    const t = window.setInterval(reload, 30_000);
    return () => clearInterval(t);
  }, [reload]);
  if (error && switchedOff(error))
    return (
      <section className="panel">
        <div className="notice">
          Guards' own phone sign-in is switched off on this server. Guards stay on the JA app and the site device.
        </div>
      </section>
    );
  if (error) return <ErrorNotice error={error} />;
  if (!data) return <Loading what="guard phones" />;
  const c = data.counts;
  return (
    <>
      <Kpis>
        <Kpi label="Signed in" value={c.signedIn} note={`${c.onDuty} on duty`} />
        <Kpi label="Live" value={c.live} tone="ok" />
        <Kpi
          label="Late or offline"
          value={c.late + c.offline}
          tone={c.offline ? 'crit' : c.late ? 'warn' : 'ok'}
          note={`offline after ${data.rule.offlineAfterMin} min`}
        />
        <Kpi label="SOS open" value={c.sos} tone={c.sos ? 'crit' : 'ok'} />
      </Kpis>
      {data.sos.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h2>SOS from phones</h2>
            <span className="muted small">Acknowledge and close them on the Emergencies tab.</span>
          </div>
          <div className="list">
            {data.sos.map((a) => (
              <div key={a.id} className="list-item">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div>
                    {a.source} · {a.companyName}
                  </div>
                  <div className="muted small">
                    {hhmm(a.at)} ·{' '}
                    {a.location
                      ? `${a.location.lat.toFixed(5)}, ${a.location.lng.toFixed(5)}${a.location.accuracyM ? ` (±${a.location.accuracyM} m)` : ''}`
                      : 'no location from the phone'}
                    {a.siteUnknown ? ' · site not known from the roster' : ''}
                  </div>
                </div>
                <Chip tone={a.status === 'new' ? 'crit' : 'warn'}>{a.status === 'new' ? 'New' : 'Acknowledged'}</Chip>
              </div>
            ))}
          </div>
        </section>
      )}
      <GuardPhoneMap data={data} />
      <section className="panel">
        <div className="panel-head">
          <h2>Guards on their own phones</h2>
          <span className="muted small">
            Heartbeat every {data.rule.heartbeatSec} s; offline after {data.rule.offlineAfterMin} min. Location shows only on duty.
          </span>
        </div>
        <div className="list">
          {data.phones.length === 0 && <div className="empty">No guard is signed in on a phone.</div>}
          {data.phones.map((p) => (
            <div key={p.sessionId} className="list-item">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div>
                  {p.name} <span className="muted small">{p.staffNo}</span>
                </div>
                <div className="muted small">
                  {p.companyName}
                  {p.siteName ? ` · ${p.siteName}` : ' · off duty'} · last heartbeat {hhmm(p.lastSeenAt)}
                  {p.battery != null ? ` · battery ${p.battery}%` : ''}
                  {p.location ? ` · ${p.location.lat.toFixed(5)}, ${p.location.lng.toFixed(5)}` : ''}
                  {p.distanceM != null ? ` · ${p.distanceM} m from the site centre` : ''}
                </div>
              </div>
              <div className="row" style={{ gap: 4, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {p.sos && <Chip tone="crit">SOS</Chip>}
                {p.outsideSite && <Chip tone="warn">Outside the site area</Chip>}
                <Chip tone={STATE[p.state].tone}>{STATE[p.state].label}</Chip>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

type BoardPhone = GuardPhoneBoard['phones'][number];
type BoardSos = GuardPhoneBoard['sos'][number];
type MapSite = NonNullable<BoardPhone['site']>;
const DOT: Record<'live' | 'late' | 'offline', string> = { live: 'var(--ok)', late: 'var(--warn)', offline: 'var(--crit)' };

/** Metres east and north of the site centre (flat-earth is exact enough inside a site's few hundred metres). */
export function offsetM(site: { lat: number; lng: number }, at: { lat: number; lng: number }): { x: number; y: number } {
  return { x: (at.lng - site.lng) * 111_320 * Math.cos((site.lat * Math.PI) / 180), y: (at.lat - site.lat) * 110_540 };
}

/**
 * CMS map (Fauzan, 28 Nov 2026: "Ok"): one small map per site, drawn by Prima from the board's numbers, with the
 * site's clock-in area as a circle, each on-duty phone as a dot (green live, amber late, red offline) and SOS as a
 * red ring. Guards off duty have no location and are not drawn. Street map (Fauzan, 2 Dec 2026: "Can we use open
 * map?"): OpenStreetMap pictures of each site's area sit under the drawing; only those pictures are fetched, the
 * readings stay in Prima. "Plain drawing" turns them off on this browser.
 */
export function GuardPhoneMap({ data }: { data: GuardPhoneBoard }) {
  const bySite = new Map<string, { site: MapSite; phones: BoardPhone[]; sos: BoardSos[] }>();
  for (const p of data.phones)
    if (p.site && p.location) {
      const g = bySite.get(p.site.id) ?? { site: p.site, phones: [], sos: [] };
      g.phones.push(p);
      bySite.set(p.site.id, g);
    }
  for (const a of data.sos)
    if (a.site && a.location) {
      const g = bySite.get(a.site.id) ?? { site: a.site, phones: [], sos: [] };
      g.sos.push(a);
      bySite.set(a.site.id, g);
    }
  const [all, setAll] = useState(false);
  // Plain drawing by default; the street map only with the server's approved tile service, and only when this browser
  // chose it (Fauzan's review, 2 Dec 2026).
  const tiles = data.mapTiles ?? null;
  const [streetChosen, setStreet] = useState(() => {
    try {
      return localStorage.getItem('prima-cms-street-map') === 'on';
    } catch {
      return false;
    }
  });
  const street = !!tiles && streetChosen;
  const toggleStreet = () => {
    const next = !street;
    setStreet(next);
    try {
      localStorage.setItem('prima-cms-street-map', next ? 'on' : 'off');
    } catch {
      /* private window: the choice lasts until the page is closed */
    }
  };
  const needs = (g: { phones: BoardPhone[]; sos: BoardSos[] }) =>
    g.sos.length > 0 || g.phones.some((p) => p.outsideSite || p.state !== 'live');
  const sorted = [...bySite.values()].sort(
    (a, b) => b.sos.length - a.sos.length || Number(needs(b)) - Number(needs(a)) || a.site.name.localeCompare(b.site.name),
  );
  // At group scale (about 2,000 sites) only the sites needing attention are drawn first; the rest on request, 60 at a time.
  const attention = sorted.filter(needs);
  const groups = all ? sorted.slice(0, Math.max(60, attention.length)) : attention;
  const quiet = sorted.length - attention.length;
  const unplaced = data.phones.filter((p) => p.location && !p.site).length + data.sos.filter((a) => a.location && !a.site).length;
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Map by site</h2>
        <span className="muted small">
          {street
            ? "Street map from the approved map service, fixed to each site's area; the readings are drawn by Prima on top. "
            : 'Drawn by Prima from on-duty readings; no outside map service. '}
          Circle: the site's clock-in area. Dots: green live, amber late, red offline; dashed dark edge outside the area (a reading beyond
          the drawing sits on its edge). Red ring: SOS.
        </span>
        {tiles ? (
          <button className="btn btn-sm" onClick={toggleStreet}>
            {street ? 'Plain drawing' : 'Street map'}
          </button>
        ) : (
          <span className="muted small">Street map: off until IT sets an approved map service.</span>
        )}
      </div>
      {sorted.length === 0 && <div className="empty">No on-duty phone has sent a location yet.</div>}
      {sorted.length > 0 && (
        <div className="row small" style={{ gap: 8, padding: '8px 12px 0', flexWrap: 'wrap' }}>
          <span>
            {attention.length} site(s) need attention (SOS, outside the area, late or offline)
            {quiet ? `; ${quiet} site(s) all live and inside` : ''}.
          </span>
          {quiet > 0 && (
            <button className="btn btn-sm" onClick={() => setAll(!all)}>
              {all ? 'Show only sites needing attention' : 'Show all sites'}
            </button>
          )}
          {all && sorted.length > groups.length && (
            <span className="muted">
              Showing the first {groups.length} of {sorted.length}.
            </span>
          )}
        </div>
      )}
      {unplaced > 0 && (
        <div className="notice small">{unplaced} reading(s) have no site with a set location, so they are listed below but not drawn.</div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, padding: 12 }}>
        {groups.map((g) => (
          <SiteMap key={g.site.id} {...g} street={street ? tiles : null} />
        ))}
      </div>
    </section>
  );
}

function SiteMap({
  site,
  phones,
  sos,
  street,
}: {
  site: MapSite;
  phones: BoardPhone[];
  sos: BoardSos[];
  street: { url: string; credit: string } | null;
}) {
  const R = 110; // drawing radius in the 240 x 240 box
  const pts = [...phones.map((p) => offsetM(site, p.location!)), ...sos.map((a) => offsetM(site, a.location!))];
  // The scale reaches at most 6 times the site's area, so the area stays visible; a reading further out is drawn on
  // the edge in its direction (its real distance is in the list and on hover).
  // With the street map the view is fixed to the site's area, so the map pictures asked for never follow the readings.
  const far = street
    ? fixedMapHalfM(site.geofenceM)
    : Math.max(site.geofenceM * 1.4, 100, Math.min(site.geofenceM * 6, Math.max(0, ...pts.map((q) => Math.hypot(q.x, q.y) * 1.15))));
  const k = R / far;
  const at = (q: { x: number; y: number }) => {
    const d = Math.hypot(q.x, q.y) * k;
    const f = d > R ? R / d : 1;
    return { cx: 120 + q.x * k * f, cy: 120 - q.y * k * f };
  };
  const outside = phones.filter((p) => p.outsideSite).length;
  return (
    <figure style={{ margin: 0, border: '1px solid var(--line)', borderRadius: 8, padding: 8 }}>
      <div style={{ position: 'relative', overflow: 'hidden', borderRadius: 4 }}>
        {street &&
          osmTiles(site, far, 110, 240, street.url).map((t) => (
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
          aria-label={`Map of ${site.name}: ${phones.length} phone(s), ${sos.length} SOS`}
          style={{ position: 'relative', display: 'block' }}
        >
          <line x1="120" y1="8" x2="120" y2="232" stroke="var(--line)" strokeDasharray="2 4" />
          <line x1="8" y1="120" x2="232" y2="120" stroke="var(--line)" strokeDasharray="2 4" />
          <text x="120" y="18" textAnchor="middle" fontSize="10" fill="var(--muted)">
            N
          </text>
          <circle
            cx="120"
            cy="120"
            r={Math.max(2, site.geofenceM * k)}
            fill="var(--ok-soft)"
            fillOpacity={street ? 0.45 : 1}
            stroke="var(--ok)"
            strokeOpacity="0.6"
            strokeWidth={street ? 2 : 1}
          />
          <circle cx="120" cy="120" r="3" fill="var(--muted)" />
          {sos.map((a, i) => {
            const c = at(offsetM(site, a.location!));
            return (
              <circle key={`s${i}`} {...c} r="10" fill="none" stroke="var(--crit)" strokeWidth="3">
                <title>SOS {hhmm(a.at)}</title>
              </circle>
            );
          })}
          {phones.map((p) => {
            const c = at(offsetM(site, p.location!));
            return (
              <circle
                key={p.sessionId}
                {...c}
                r="6"
                fill={DOT[p.state]}
                stroke={p.outsideSite ? 'var(--ink)' : 'var(--bg)'}
                strokeWidth={p.outsideSite ? 2.5 : 1.5}
                strokeDasharray={p.outsideSite ? '3 2' : undefined}
              >
                <title>{`${p.name} ${p.staffNo} · ${STATE[p.state].label} · ${p.distanceM ?? '?'} m from centre`}</title>
              </circle>
            );
          })}
          <text x="232" y="232" textAnchor="end" fontSize="9" fill={street ? '#333' : 'var(--muted)'}>
            {Math.round(far)} m to edge
          </text>
          {street && (
            <text x="8" y="232" fontSize="8" fill="#333">
              {street.credit}
            </text>
          )}
        </svg>
      </div>
      <figcaption className="small">
        <strong>{site.name}</strong>
        <div className="muted">
          {phones.length} phone(s) · area {site.geofenceM} m{outside ? ` · ${outside} outside` : ''}
          {sos.length ? ` · ${sos.length} SOS` : ''}
        </div>
      </figcaption>
    </figure>
  );
}

/** A12: codes for every guard of the company with no phone yet, for a printed enrolment sheet. Shown once. */
export function GuardPhoneBulkCodes({ companyId }: { companyId: string }) {
  const [out, setOut] = useState<Awaited<ReturnType<typeof api.guardPhoneCodes>> | null>(null);
  const act = useAction();
  return (
    <details className="panel">
      <summary>Phone codes for all guards without a phone</summary>
      <Help className="muted small">
        Each code works once, for {24} hours, and is shown only here. Print or copy the sheet, then hand each guard their own code.
      </Help>
      <button
        className="btn btn-sm"
        disabled={act.busy}
        onClick={() => act.run(() => api.guardPhoneCodes(companyId), 'Codes made.').then((r) => r && setOut(r))}
      >
        Make codes
      </button>
      {out && (
        <table className="table small" style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th>Staff no</th>
              <th>Name</th>
              <th>Code</th>
              <th>Valid until</th>
            </tr>
          </thead>
          <tbody>
            {out.codes.map((c) => (
              <tr key={c.phoneId}>
                <td>{c.staffNo}</td>
                <td>{c.name}</td>
                <td>
                  <code>{c.code}</code>
                </td>
                <td>{c.expiresAt}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {out && out.skipped.length > 0 && (
        <ul className="small">
          {out.skipped.map((x) => (
            <li key={x.personId}>
              {x.name}: {x.why}
            </li>
          ))}
        </ul>
      )}
      <ErrorNotice error={act.error} />
    </details>
  );
}
