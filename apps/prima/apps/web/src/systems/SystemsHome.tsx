import { useMemo } from 'react';
import { ArrowRightIcon, CheckCircleIcon, ClockCounterClockwiseIcon, MagnifyingGlassIcon } from '@phosphor-icons/react';
import type { AlertItem } from '@prima/core';
import { useApp, type ViewName } from '../App';
import { ViewIcon } from '../icons';
import { NAV_INFO, recentViews } from '../nav-catalog';
import { myName } from '../office-access';
import { systemOf, type PlacedSystem, type SystemId } from './catalog';
import { Skeleton, SystemIcon, TONE_RANK, useL, useSay } from './shared';

type MenuItem = { view: ViewName; label: string; icon: string };

const TONE_WORD: Record<string, [string, string]> = {
  crit: ['Urgent', 'Segera'],
  warn: ['Needs action', 'Perlu tindakan'],
  info: ['For you', 'Untuk anda'],
  neutral: ['For you', 'Untuk anda'],
  ok: ['Done', 'Selesai'],
};

/** Waiting items per system, from the alert list (each item names the screen where the work is done). */
export function waitingBySystem(items: AlertItem[] | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const i of items ?? []) {
    if (i.tone === 'ok') continue;
    const s = systemOf(i.view)?.id ?? 'my';
    out.set(s, (out.get(s) ?? 0) + 1);
  }
  return out;
}

export function SystemsHome({
  systems,
  alerts,
  menu,
  onSystem,
  onScreen,
  onSearch,
}: {
  systems: PlacedSystem<MenuItem>[];
  alerts: { items: AlertItem[] | null; error: boolean };
  menu: MenuItem[];
  onSystem: (id: SystemId, page?: 'today' | 'import') => void;
  onScreen: (v: ViewName) => void;
  onSearch: () => void;
}) {
  const { me, canOpen } = useApp();
  const L = useL();
  const sayW = useSay();
  const waiting = useMemo(() => waitingBySystem(alerts.items), [alerts.items]);
  const mine = systems.find((s) => s.def.id === 'my');
  const others = systems.filter((s) => s.def.id !== 'my');
  const hour = Number(new Date(me.now).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Asia/Kuala_Lumpur' }));
  const greet = hour < 12 ? L('Good morning', 'Selamat pagi') : hour < 18 ? L('Good afternoon', 'Selamat petang') : L('Good evening', 'Selamat malam');
  const today = new Date(me.now).toLocaleDateString(L('en-GB', 'ms-MY'), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kuala_Lumpur' });
  const first = myName(me).split(/\s+/)[0] ?? '';
  const top = (alerts.items ?? [])
    .filter((i) => i.tone !== 'ok')
    .sort((a, b) => (TONE_RANK[a.tone] ?? 9) - (TONE_RANK[b.tone] ?? 9))
    .slice(0, 5);
  const total = (alerts.items ?? []).filter((i) => i.tone !== 'ok').length;
  const recent = recentViews(me.user.id)
    .filter((v) => canOpen?.(v) && menu.some((m) => m.view === v))
    .slice(0, 6)
    .map((v) => menu.find((m) => m.view === v)!);
  const hr = systems.find((s) => s.def.id === 'hr');

  return (
    <div className="sx-page sx-home">
      <section className="sx-hero" aria-labelledby="sx-hello">
        <div>
          <p className="sx-eyebrow">{today}</p>
          <h1 id="sx-hello" className="sx-display">
            {greet}, <span data-no-translate>{first}</span>
          </h1>
          <p className="sx-lede">
            {systems.length > 1
              ? L(
                  `You work in ${others.length} system${others.length === 1 ? '' : 's'}. Open one to see what it is for, what waits and where to start.`,
                  `Anda bekerja dalam ${others.length} sistem. Buka satu untuk melihat tujuannya, apa yang menunggu dan di mana untuk bermula.`,
                )
              : L('Everything you need for your own work is below.', 'Semua yang anda perlukan untuk kerja anda ada di bawah.')}
          </p>
        </div>
        <button type="button" className="sx-hero-search" onClick={onSearch}>
          <MagnifyingGlassIcon size={18} weight="bold" aria-hidden="true" />
          <span>{L('Find a screen, a task or a workflow', 'Cari skrin, tugasan atau aliran kerja')}</span>
          <kbd className="sx-kbd">Ctrl K</kbd>
        </button>
      </section>

      <div className="sx-home-grid">
        <section className="sx-panel sx-waiting" aria-labelledby="sx-waiting-h">
          <header className="sx-panel-head">
            <h2 id="sx-waiting-h">{L('Waiting for you', 'Menunggu anda')}</h2>
            {total > 0 && <span className="sx-count">{total}</span>}
          </header>
          {alerts.items === null && !alerts.error ? (
            <Skeleton rows={3} />
          ) : alerts.error && !alerts.items ? (
            <p className="sx-muted">{L('Your waiting list could not be read just now. It is tried again in two minutes.', 'Senarai menunggu tidak dapat dibaca sekarang. Ia dicuba semula dalam dua minit.')}</p>
          ) : top.length === 0 ? (
            <div className="sx-empty">
              <CheckCircleIcon size={22} weight="duotone" aria-hidden="true" />
              <span>{L('Nothing is waiting for you. New work shows here first.', 'Tiada apa yang menunggu anda. Kerja baharu dipaparkan di sini dahulu.')}</span>
            </div>
          ) : (
            <ul className="sx-list">
              {top.map((i) => {
                const sys = systemOf(i.view);
                const open = canOpen?.(i.view as ViewName);
                return (
                  <li key={i.key}>
                    <button type="button" className="sx-list-row" disabled={!open} onClick={() => onScreen(i.view as ViewName)}>
                      <span className="sx-dot" data-tone={i.tone} aria-hidden="true" />
                      <span className="sx-list-main">
                        <span className="sx-list-title">
                          <span className="sx-sr">{L(TONE_WORD[i.tone]?.[0] ?? '', TONE_WORD[i.tone]?.[1] ?? '')}: </span>
                          {i.title}
                        </span>
                        <span className="sx-list-sub">
                          {i.tag}
                          {sys && sayW(sys.title) !== i.tag ? ` · ${sayW(sys.title)}` : ''}
                        </span>
                      </span>
                      {open && <ArrowRightIcon size={14} aria-hidden="true" className="sx-list-go" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {total > top.length && <p className="sx-muted sx-small">{L(`And ${total - top.length} more under the bell.`, `Dan ${total - top.length} lagi di bawah loceng.`)}</p>}
        </section>

        {mine && (
          <section className="sx-panel sx-mine" aria-labelledby="sx-mine-h">
            <header className="sx-panel-head">
              <h2 id="sx-mine-h">{sayW(mine.def.title)}</h2>
              <button type="button" className="sx-link" onClick={() => onSystem('my')}>
                {L('Open', 'Buka')} <ArrowRightIcon size={13} aria-hidden="true" />
              </button>
            </header>
            <div className="sx-quick">
              {mine.items.slice(0, 6).map((it) => (
                <button key={it.view} type="button" className="sx-quick-item" onClick={() => onScreen(it.view)}>
                  <span className="sx-quick-icon" aria-hidden="true">
                    <ViewIcon view={it.view} fallback={it.icon} size={18} />
                  </span>
                  <span className="sx-quick-label">{it.label}</span>
                </button>
              ))}
              {hr?.extras.some((e) => e.id === 'today') && (
                <button type="button" className="sx-quick-item" onClick={() => onSystem('hr', 'today')}>
                  <span className="sx-quick-icon" aria-hidden="true">
                    <ViewIcon view="staffclock" size={18} />
                  </span>
                  <span className="sx-quick-label">{L('Who is in today', 'Siapa hadir hari ini')}</span>
                </button>
              )}
            </div>
          </section>
        )}
      </div>

      {others.length > 0 && (
        <section aria-labelledby="sx-systems-h" className="sx-systems">
          <header className="sx-section-head">
            <h2 id="sx-systems-h">{L('Your systems', 'Sistem anda')}</h2>
            <p className="sx-muted">{L('Only the systems your post works in. Each one holds its screens, its workflows and its waiting work.', 'Hanya sistem yang digunakan oleh jawatan anda. Setiap satu memuatkan skrin, aliran kerja dan kerja yang menunggu.')}</p>
          </header>
          <ul className="sx-tiles">
            {others.map((s, i) => {
              const n = waiting.get(s.def.id) ?? 0;
              return (
                <li key={s.def.id} style={{ ['--i' as string]: i }}>
                  <button type="button" className="sx-tile" onClick={() => onSystem(s.def.id)}>
                    <span className="sx-tile-top">
                      <SystemIcon icon={s.def.icon} size="lg" />
                      {n > 0 && (
                        <span className="sx-badge" title={L(`${n} waiting`, `${n} menunggu`)}>
                          {n} <span className="sx-badge-word">{L('waiting', 'menunggu')}</span>
                        </span>
                      )}
                    </span>
                    <span className="sx-tile-name">{sayW(s.def.title)}</span>
                    <span className="sx-tile-blurb">{sayW(s.def.blurb)}</span>
                    <span className="sx-tile-foot">
                      {L(`${s.items.length} screen${s.items.length === 1 ? '' : 's'}`, `${s.items.length} skrin`)}
                      {s.extras.length > 0 && ` · ${s.extras.map((e) => sayW(e.title)).join(' · ')}`}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {recent.length > 0 && (
        <section aria-labelledby="sx-recent-h" className="sx-recent">
          <header className="sx-section-head">
            <h2 id="sx-recent-h">
              <ClockCounterClockwiseIcon size={18} aria-hidden="true" /> {L('Opened lately', 'Dibuka baru-baru ini')}
            </h2>
          </header>
          <div className="sx-chips">
            {recent.map((it) => (
              <button key={it.view} type="button" className="sx-chip" onClick={() => onScreen(it.view)} title={NAV_INFO[it.view]?.blurb}>
                <ViewIcon view={it.view} fallback={it.icon} size={15} />
                <span>{it.label}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
