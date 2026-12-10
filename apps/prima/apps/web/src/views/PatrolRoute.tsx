import { useState } from 'react';
import { api } from '../api';
import { ErrorNotice, Loading, hhmm, useLoad } from '../ui';

const COLOURS = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#0891b2'];

/**
 * A site's patrol routes for one day (Fauzan, 9 Dec 2026): each guard's shared-phone locations during patrol rounds as a
 * line and each tag read as a dot, drawn by Prima around the site's centre (no outside map service).
 */
export function PatrolRouteSection({ siteId, today }: { siteId: string; today: string }) {
  const [date, setDate] = useState(today);
  const { data, error } = useLoad(() => api.patrolRoute(siteId, date), [siteId, date]);
  return (
    <section>
      <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
        <h3>Patrol route</h3>
        <input
          type="date"
          className="input"
          style={{ width: 160 }}
          value={date}
          max={today}
          onChange={(e) => e.target.value && setDate(e.target.value)}
        />
      </div>
      {error ? <ErrorNotice error={error} /> : !data ? <Loading what="patrol route" /> : <RouteMap data={data} />}
    </section>
  );
}

type Data = Awaited<ReturnType<typeof api.patrolRoute>>;

function RouteMap({ data }: { data: Data }) {
  const { site } = data;
  if (!data.guards.length) return <div className="empty">No patrol on this day.</div>;
  // Metres east and north of the site's centre.
  const m = (lat: number, lng: number) => ({
    x: (lng - site.lng) * 111_320 * Math.cos((site.lat * Math.PI) / 180),
    y: (lat - site.lat) * 110_574,
  });
  const all = [
    ...data.guards.flatMap((g) => [...g.track, ...g.reads.filter((r) => r.lat != null)].map((p) => m(p.lat as number, p.lng as number))),
    ...data.points.filter((p) => p.lat != null).map((p) => m(p.lat as number, p.lng as number)),
  ];
  const reach = Math.max(site.geofenceM * 1.2, 60, ...all.map((p) => Math.hypot(p.x, p.y) * 1.1));
  const S = 300;
  const px = (p: { x: number; y: number }) => ({ cx: S / 2 + (p.x / reach) * (S / 2), cy: S / 2 - (p.y / reach) * (S / 2) });
  const r = (metres: number) => (metres / reach) * (S / 2);
  return (
    <div className="row" style={{ gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
      <svg
        viewBox={`0 0 ${S} ${S}`}
        width={S}
        height={S}
        role="img"
        aria-label={`Patrol routes at ${site.code}`}
        style={{ background: '#f8fafc', borderRadius: 12 }}
      >
        <circle cx={S / 2} cy={S / 2} r={r(site.geofenceM)} fill="#e2e8f0" stroke="#94a3b8" strokeDasharray="4 3" />
        {data.points
          .filter((p) => p.lat != null)
          .map((p) => {
            const c = px(m(p.lat as number, p.lng as number));
            return (
              <g key={p.id}>
                <circle {...c} r={Math.max(r(p.radiusM ?? 30), 3)} fill="none" stroke="#64748b" />
                <text x={c.cx + 4} y={c.cy - 4} fontSize="9" fill="#334155">
                  {p.name}
                </text>
              </g>
            );
          })}
        {data.guards.map((g, i) => (
          <g key={g.personId} stroke={COLOURS[i % COLOURS.length]} fill={COLOURS[i % COLOURS.length]}>
            <polyline
              fill="none"
              strokeWidth={2}
              points={g.track
                .map((t) => px(m(t.lat, t.lng)))
                .map((c) => `${c.cx.toFixed(1)},${c.cy.toFixed(1)}`)
                .join(' ')}
            />
            {g.reads
              .filter((x) => x.lat != null)
              .map((x) => (
                <circle key={x.at} {...px(m(x.lat as number, x.lng as number))} r={4} />
              ))}
          </g>
        ))}
      </svg>
      <div className="list" style={{ flex: 1, minWidth: 220 }}>
        {data.guards.map((g, i) => (
          <div key={g.personId} className="list-item" style={{ alignItems: 'flex-start' }}>
            <div>
              <div style={{ fontWeight: 600, color: COLOURS[i % COLOURS.length] }}>
                {g.name} {g.staffNo && <span className="muted small mono">{g.staffNo}</span>}
              </div>
              <div className="muted small">
                {g.track.length
                  ? `${g.track.length} locations, ${hhmm(g.track[0].at)}–${hhmm(g.track[g.track.length - 1].at)}`
                  : 'No location sent'}
              </div>
              <div className="small">{g.reads.map((x) => `${hhmm(x.at)} ${x.point} (${x.method})`).join(' · ') || 'No tag read'}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
