import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowRightIcon, BookOpenTextIcon, MagnifyingGlassIcon, XIcon } from '@phosphor-icons/react';
import { WORKFLOW_CATALOGUE } from '@prima/core';
import { useApp, type ViewName } from '../App';
import { tr, useLang } from '../i18n';
import { ViewIcon } from '../icons';
import { NAV_INFO, fold, recentViews, searchNav } from '../nav-catalog';
import { say, systemOf, type PlacedSystem, type SystemId } from './catalog';
import { SystemIcon, useL } from './shared';

type MenuItem = { view: ViewName; label: string; icon: string };

type Hit =
  | { kind: 'system'; id: SystemId; title: string; sub: string; icon: string; page?: 'today' | 'import' }
  | { kind: 'screen'; view: ViewName; tab?: string; title: string; sub: string; icon: string }
  | { kind: 'flow'; code: string; title: string; sub: string };

/**
 * P177n: one search for the whole of Prima (Ctrl+K, or "/"): the person's systems, their screens (the same search words
 * as the current menu, English and Malay) and the workflows they take part in. Arrow keys move, Enter opens, Escape
 * closes. Only what is in the person's own menu is ever listed.
 */
export function CommandSearch({
  systems,
  menu,
  onClose,
  onScreen,
  onSystem,
}: {
  systems: PlacedSystem<MenuItem>[];
  menu: MenuItem[];
  onClose: () => void;
  onScreen: (v: ViewName, tab?: string) => void;
  onSystem: (id: SystemId, page?: 'today' | 'import') => void;
}) {
  const { me, canOpen } = useApp();
  const { lang } = useLang();
  const L = useL();
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const opener = useRef<Element | null>(typeof document !== 'undefined' ? document.activeElement : null);

  useEffect(() => {
    input.current?.focus();
    const back = opener.current;
    return () => {
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, []);

  const groups = useMemo(() => {
    const words = fold(q);
    const out: { title: string; hits: Hit[] }[] = [];
    if (!words) {
      const recent = recentViews(me.user.id)
        .map((v) => menu.find((m) => m.view === v))
        .filter((m): m is MenuItem => !!m)
        .slice(0, 5);
      if (recent.length)
        out.push({
          title: L('Opened lately', 'Dibuka baru-baru ini'),
          hits: recent.map((m) => ({ kind: 'screen', view: m.view, title: m.label, sub: say(systemOf(m.view)?.title ?? { en: '', ms: '' }, lang), icon: m.icon })),
        });
      out.push({
        title: L('Your systems', 'Sistem anda'),
        hits: systems.map((s) => ({ kind: 'system', id: s.def.id, title: say(s.def.title, lang), sub: say(s.def.blurb, lang), icon: s.def.icon })),
      });
      return out;
    }
    const has = (text: string) => {
      const f = fold(text);
      return words.split(' ').every((w) => ` ${f}`.includes(` ${w}`) || (w.length > 3 && f.includes(w)));
    };
    const sys: Hit[] = [];
    for (const s of systems) {
      if (has(`${s.def.title.en} ${s.def.title.ms} ${s.def.blurb.en} ${s.def.blurb.ms}`))
        sys.push({ kind: 'system', id: s.def.id, title: say(s.def.title, lang), sub: say(s.def.blurb, lang), icon: s.def.icon });
      for (const e of s.extras)
        if (has(`${e.title.en} ${e.title.ms} ${e.blurb.en} ${e.blurb.ms} clock jam kehadiran attendance import`))
          sys.push({ kind: 'system', id: s.def.id, page: e.id, title: say(e.title, lang), sub: `${say(s.def.title, lang)} · ${say(e.blurb, lang)}`, icon: s.def.icon });
    }
    if (sys.length) out.push({ title: L('Systems and pages', 'Sistem dan halaman'), hits: sys.slice(0, 6) });
    const screens = searchNav(menu, q)
      .slice(0, 8)
      .map(({ item }) => ({
        kind: 'screen' as const,
        view: item.view,
        title: item.label,
        sub: [say(systemOf(item.view)?.title ?? { en: '', ms: '' }, lang), NAV_INFO[item.view] ? tr(NAV_INFO[item.view].blurb, lang) : ''].filter(Boolean).join(' · '),
        icon: item.icon,
      }));
    if (screens.length) out.push({ title: L('Screens', 'Skrin'), hits: screens });
    const flows = WORKFLOW_CATALOGUE.filter((w) => w.screens.some((s) => canOpen?.(s as ViewName)) && has(`${w.code} ${w.name} ${w.trigger} ${w.output}`))
      .slice(0, 6)
      .map((w) => ({ kind: 'flow' as const, code: w.code, title: w.name, sub: `${w.code} · ${w.by}` }));
    if (flows.length) out.push({ title: L('Workflows', 'Aliran kerja'), hits: flows });
    return out;
  }, [q, systems, menu, me.user.id, lang, canOpen, L]);

  const flat = groups.flatMap((g) => g.hits);
  useEffect(() => setAt(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-at="${at}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const open = (h: Hit) => {
    if (h.kind === 'system') onSystem(h.id, h.page);
    else if (h.kind === 'screen') onScreen(h.view, h.tab);
    else if (canOpen?.('sop')) onScreen('sop', `wf-${h.code}`);
    else {
      const first = WORKFLOW_CATALOGUE.find((w) => w.code === h.code)?.screens.find((s) => canOpen?.(s as ViewName));
      if (first) onScreen(first as ViewName);
    }
  };
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAt((a) => Math.min(flat.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAt((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && flat[at]) {
      e.preventDefault();
      open(flat[at]);
    }
  };

  let n = -1;
  return (
    <>
      <div className="sx-scrim" onClick={onClose} />
      <div className="sx-cmd" role="dialog" aria-modal="true" aria-label={L('Search Prima', 'Cari dalam Prima')} onKeyDown={onKey}>
        <div className="sx-cmd-field">
          <MagnifyingGlassIcon size={18} weight="bold" aria-hidden="true" />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={L('Search screens, systems and workflows', 'Cari skrin, sistem dan aliran kerja')}
            aria-label={L('Search Prima', 'Cari dalam Prima')}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={flat.length ? `${listId}-${at}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="sx-icon-btn" onClick={onClose} aria-label={L('Close', 'Tutup')}>
            <XIcon size={16} weight="bold" aria-hidden="true" />
          </button>
        </div>
        <ul className="sx-cmd-list" id={listId} role="listbox" ref={list} aria-label={L('Results', 'Hasil')}>
          {groups.map((g) => (
            <li key={g.title} role="presentation">
              <div className="sx-cmd-group" role="presentation">
                {g.title}
              </div>
              <ul role="presentation">
                {g.hits.map((h) => {
                  n += 1;
                  const i = n;
                  return (
                    <li
                      key={`${h.kind}:${'view' in h ? h.view : 'id' in h ? `${h.id}${h.page ?? ''}` : h.code}`}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === at}
                      data-at={i}
                      className="sx-cmd-item"
                      onMouseMove={() => setAt(i)}
                      onClick={() => open(h)}
                    >
                      <span className="sx-cmd-icon" aria-hidden="true">
                        {h.kind === 'system' ? <SystemIcon icon={h.icon} size="sm" /> : h.kind === 'screen' ? <ViewIcon view={h.view} fallback={h.icon} size={16} /> : <BookOpenTextIcon size={16} />}
                      </span>
                      <span className="sx-cmd-text">
                        <strong>{h.title}</strong>
                        {h.sub && <span>{h.sub}</span>}
                      </span>
                      <ArrowRightIcon size={14} aria-hidden="true" className="sx-cmd-go" />
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
          {flat.length === 0 && (
            <li className="sx-cmd-none" role="presentation">
              {L('Nothing in your work matches this. Try another word, in English or Malay.', 'Tiada apa dalam kerja anda yang sepadan. Cuba perkataan lain, dalam Bahasa Melayu atau Inggeris.')}
            </li>
          )}
        </ul>
        <div className="sx-cmd-foot" aria-hidden="true">
          <span>
            <kbd className="sx-kbd">↑</kbd> <kbd className="sx-kbd">↓</kbd> {L('move', 'gerak')}
          </span>
          <span>
            <kbd className="sx-kbd">Enter</kbd> {L('open', 'buka')}
          </span>
          <span>
            <kbd className="sx-kbd">Esc</kbd> {L('close', 'tutup')}
          </span>
        </div>
      </div>
    </>
  );
}
