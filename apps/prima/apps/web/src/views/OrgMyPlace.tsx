import { useEffect, useMemo, type CSSProperties } from 'react';
import { ArrowUpIcon, TreeStructureIcon, UsersIcon } from '@phosphor-icons/react';
import type { api } from '../api';
import { structure, type MyPlace, type PlaceCard } from '../api/structure';
import { useLang } from '../i18n';
import { Avatar } from '../kit';
import { Chip, useLoad } from '../ui';

/**
 * P150 (owner, 29 Nov 2026: "And then for the user, we can see our own org chart to see who we are reporting to and so
 * on"): My place, for everyone signed in. Who I report to, up to the top of the group (my own manager nearest), the
 * people beside me (the same manager), who reports to me, my role and the units above it. Read only: changes are made
 * by heads and HR in the other views. The office answers (GET /api/org/structure/me: a person's manager is their
 * reporting line, else the holder of the role above theirs); when it cannot be reached, the lines Prima's chart shows.
 */
type Chart = Awaited<ReturnType<typeof api.orgChart>>;

/** The same place from Prima's own chart (only the people this person may see there). */
function fromChart(c: Chart): MyPlace | null {
  const by = new Map(c.people.map((p) => [p.id, p]));
  const me = by.get(c.meId);
  if (!me) return null;
  const card = (p: Chart['people'][number]): PlaceCard => ({
    user_id: p.id,
    name: p.name,
    job_title: p.title || null,
    position_title: null,
    branch_name: null,
    department_name: p.department ? p.department.replace(/_/g, ' ') : null,
    is_active: true,
    via: p.how === 'set' ? 'line' : 'role',
  });
  const chain: PlaceCard[] = [];
  const seen = new Set([me.id]);
  for (let at = me.managerId ? by.get(me.managerId) : undefined; at && !seen.has(at.id) && chain.length < 50; at = at.managerId ? by.get(at.managerId) : undefined) {
    seen.add(at.id);
    chain.push(card(at));
  }
  const byName = (a: PlaceCard, b: PlaceCard) => a.name.localeCompare(b.name);
  return {
    me: card(me),
    chain,
    peers: me.managerId ? c.people.filter((p) => p.id !== me.id && p.managerId === me.managerId).map(card).sort(byName) : [],
    reports: c.people.filter((p) => p.managerId === me.id).map(card).sort(byName),
    position: null,
    units: [],
  };
}

function hueOf(key: string | null): number {
  let h = 0;
  for (const ch of key ?? '') h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

function PlaceBox({ p, me, small }: { p: PlaceCard; me?: boolean; small?: boolean }) {
  const title = p.position_title ?? p.job_title;
  const place = [p.department_name, p.branch_name].filter(Boolean).join(' · ');
  return (
    <div className="oc-box mp-box" data-me={me || undefined} data-small={small || undefined} style={{ '--oc-h': hueOf(p.department_name ?? p.branch_name) } as CSSProperties}>
      <span className="oc-band" aria-hidden="true" />
      <div className="oc-box-main">
        <Avatar name={p.name} size={small ? 30 : 40} />
        <div className="oc-box-text">
          <strong className="oc-name" title={p.name}>
            {p.name}
            {me && <Chip tone="info">You</Chip>}
          </strong>
          {title && (
            <span className="oc-role" title={title}>
              {title}
            </span>
          )}
          {(place || p.via === 'role' || !p.is_active) && (
            <span className="oc-meta">
              {place && (
                <span className="oc-dept" title={place}>
                  {place}
                </span>
              )}
              {p.via === 'role' && (
                <span className="oc-how" title="No reporting line is set for this step: it comes from the roles (this role reports to that one)">
                  From the roles
                </span>
              )}
              {!p.is_active && <span className="oc-how">Account closed</span>}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function MyPlaceView({ chart, onShown }: { /** Prima's chart, used when the office cannot be reached. */ chart?: Chart | null; /** Once it is drawn (the canvas fits it to the screen). */ onShown?: () => void }) {
  const load = useLoad(() => structure.me(), []);
  const { lang } = useLang();
  const fallback = useMemo(() => (chart ? fromChart(chart) : null), [chart]);
  const d = load.data ?? (load.error ? fallback : null);
  const shown = !!d;
  useEffect(() => {
    if (shown) onShown?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);
  if (!d) return <p className="muted">{load.error ? load.error : 'Loading your place…'}</p>;
  const top = [...d.chain].reverse();
  const unitName = (u: MyPlace['units'][number]) => (lang !== 'en' && u.name_ms ? u.name_ms : u.name);
  return (
    <div className="mp">
      <div className="mp-where">
        <strong>My place</strong>
        <span className="muted small">Who you report to, who works beside you and who reports to you. To change a line, ask your head or HR.</span>
        {(d.position || d.units.length > 0) && (
          <span className="mp-units">
            <TreeStructureIcon size={13} aria-hidden="true" />
            {d.position && <strong>{lang !== 'en' && d.position.title_ms ? d.position.title_ms : d.position.title}</strong>}
            {d.units.map((u, i) => (
              <span key={u.id}>
                {i === 0 && d.position ? ' · ' : i > 0 ? ' › ' : ''}
                {unitName(u)}
              </span>
            ))}
          </span>
        )}
      </div>
      <div className="oc-node mp-tree">
        {top.length > 0 ? (
          top.map((p) => (
            <div key={p.user_id} className="oc-node">
              <PlaceBox p={p} />
              <span className="oc-stem mp-up" aria-hidden="true" />
            </div>
          ))
        ) : (
          <p className="muted small mp-none">
            <ArrowUpIcon size={13} aria-hidden="true" /> <span>Nobody is set above you yet.</span>
          </p>
        )}
        <div className="mp-row">
          <PlaceBox p={d.me} me />
          {d.peers.length > 0 && (
            <div className="mp-peers" aria-label="Beside you">
              <span className="mp-peers-head">
                <UsersIcon size={13} aria-hidden="true" />
                <span>Beside you</span> <span className="num">{d.peers.length}</span>
              </span>
              <ul>
                {d.peers.map((p) => (
                  <li key={p.user_id}>
                    <PlaceBox p={p} small />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        {d.reports.length > 0 ? (
          <>
            <span className="oc-stem" aria-hidden="true" />
            <ul className="oc-kids oc-wrap">
              {d.reports.map((p) => (
                <li key={p.user_id}>
                  <div className="oc-node">
                    <PlaceBox p={p} />
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted small mp-none">Nobody reports to you.</p>
        )}
      </div>
    </div>
  );
}
