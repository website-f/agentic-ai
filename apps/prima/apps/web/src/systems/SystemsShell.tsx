import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  ArrowLeftIcon,
  ArrowsLeftRightIcon,
  CaretRightIcon,
  ChatCircleDotsIcon,
  HouseIcon,
  MagnifyingGlassIcon,
  SignOutIcon,
  SquaresFourIcon,
  TranslateIcon,
  UserCircleIcon,
  XIcon,
} from '@phosphor-icons/react';
import { hashOf, useApp, type Route, type ViewName } from '../App';
import { api, type Me } from '../api';
import { AlertBell } from '../AlertBell';
import { ArishaReviewQueue } from '../ArishaReviewQueue';
import { ConfidentialityGate } from '../Confidential';
import { DemoAdminBar, demoAdminOn } from '../DemoAdmin';
import { Launcher } from '../Launcher';
import { ScreenTools } from '../ScreenTools';
import { Select } from '../SearchSelect';
import { StaffViewAsBar } from '../StaffViewAs';
import { BorrowedRecordBanner } from '../views/office/BorrowedRecord';
import { useBackClose } from '../back-close';
import { watchFieldNames } from '../field-names';
import { LANGS, useLang } from '../i18n';
import { ViewIcon } from '../icons';
import { rememberView } from '../nav-catalog';
import { asTop, myName } from '../office-access';
import { isShown, onOfficeGo, onShown, tellOffice } from '../office-embed';
import { Loading } from '../ui';
import { CleanupReceiptRecovery } from '../views/ItCleanup';
import { ReportProblemButton } from '../views/ReportProblem';
import { StaffTracker } from '../views/StaffClock';
import { hashOfPlace, placeOfHash, systemOf, systemsFor, type Place, type PlacedSystem, type SystemId } from './catalog';
import { CommandSearch } from './CommandSearch';
import { SystemIcon, useAlerts, useL, useSay } from './shared';
import { SystemsHome } from './SystemsHome';
import { SystemOverview } from './SystemOverview';
import { switchDesign } from './boot';
import '../styles/systems.css';

const ClockBoard = lazy(() => import('./ClockBoard').then((m) => ({ default: m.ClockBoard })));
const ClockImport = lazy(() => import('./ClockImport').then((m) => ({ default: m.ClockImport })));

/**
 * P177n: the proposed Systems design, a second shell around the SAME screens. App.tsx's Shell works out the person's
 * menu (their role, staff post and office access), the open screen and the screen itself exactly as before, then hands
 * them here instead of drawing its side menu. Nothing here decides who may open what: the systems shown are built from
 * the person's own menu, and the server still checks every call.
 *
 * Places: Home (#sys or no address) shows the person's systems; a system's overview (#sys/hr) says what it is for, what
 * waits, quick actions and its workflows; a system's own pages (#sys/hr:today, #sys/hr:import); and every Prima screen
 * at its usual address (#attendance, #hr/leave) inside its system's header and tabs.
 */

export interface SystemsShellProps {
  view: ReactNode;
  /** Every screen this person may open (canOpen), with its label and icon. */
  nav: { view: ViewName; label: string; icon: string }[];
  companyScoped: boolean;
  agentic: boolean;
  openAgentic: () => void;
  openMyAi: () => void;
  onSignOut: () => void;
  onReset: () => void;
  onSwitch: (me: Me) => void;
}

type MenuItem = { view: ViewName; label: string; icon: string };

/** A screen's code could not be fetched: say so and offer a reload (the same guard as the current design). */
class LoadGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="sx-page">
        <div className="sx-state" role="alert" data-tone="warn">
          <strong>This screen could not open.</strong>
          <span>Check your signal, then reload Prima.</span>
          <button className="sx-btn" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}

export function SystemsShell(props: SystemsShellProps) {
  const { view, nav, companyScoped, agentic, openAgentic, openMyAi, onSignOut, onReset, onSwitch } = props;
  const { me, route, go, canOpen, menu: shownMenu, companyId, setCompanyId, isGroup } = useApp();
  const L = useL();
  const sayW = useSay();
  const menu = (shownMenu ?? nav) as MenuItem[];
  const systems = useMemo(() => systemsFor(menu), [menu]);
  const shown = useSyncExternalStore(onShown, isShown);
  const alerts = useAlerts();

  // ---------------------------------------------------------------- where the person is
  const routeNow = route as Route;
  const [place, setPlace] = useState<Place>(() => {
    const p = placeOfHash(window.location.hash);
    if (p.kind !== 'screen') return p;
    // An address that names a screen this person has opens it; anything else starts at Home.
    return canOpen?.(routeNow.view) && window.location.hash.slice(1).split('/')[0] === routeNow.view ? p : { kind: 'home' };
  });
  const firstRoute = useRef(true);
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false;
      return;
    }
    // A screen was opened (a link inside a screen, the bell, the office's sidebar): show it, unless the address says a
    // Systems page (Back to #sys while Prima moved its own route).
    if (placeOfHash(window.location.hash).kind === 'screen') setPlace({ kind: 'screen' });
  }, [route]);
  useEffect(() => {
    const onPop = () => {
      const p = placeOfHash(window.location.hash);
      setPlace(p);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // The office page's address names a Systems page (/prima-new#sys/hr, its Back button): open it here. A screen address
  // is opened by App.tsx's own listener.
  useEffect(
    () =>
      onOfficeGo((h) => {
        if (!/^#sys(\/|$)/.test(h)) return;
        const p = placeOfHash(h);
        try {
          if (window.location.hash !== h) history.replaceState(null, '', h);
        } catch {
          /* ignore */
        }
        setPlace(p);
      }),
    [],
  );
  useEffect(() => {
    if (place.kind === 'screen') rememberView(me.user.id, routeNow.view);
  }, [place.kind, routeNow.view, me.user.id]);

  const step = useCallback((hash: string) => {
    try {
      if (window.location.hash !== hash) history.pushState(null, '', hash || window.location.pathname + window.location.search);
    } catch {
      /* ignore */
    }
  }, []);
  const openHome = useCallback(() => {
    step('#sys');
    setPlace({ kind: 'home' });
    window.scrollTo(0, 0);
  }, [step]);
  const openSystem = useCallback(
    (id: SystemId, page?: 'today' | 'import') => {
      const p: Place = page ? { kind: 'system', id, page } : { kind: 'system', id };
      step(hashOfPlace(p));
      setPlace(p);
      window.scrollTo(0, 0);
    },
    [step],
  );
  const openScreen = useCallback(
    (v: ViewName, tab?: string) => {
      const r: Route = tab ? { view: v, tab } : { view: v };
      step(hashOf(r));
      go(r);
      setPlace({ kind: 'screen' });
    },
    [go, step],
  );
  // Inside the office page: the office's address follows every place, Systems pages included (/prima-new#sys/hr,
  // /prima-new#hr/leave). Marked as this shell's, so the office's /prima-new reads these and not App.tsx's own.
  useEffect(() => {
    tellOfficeRoute(place.kind === 'screen' ? hashOf(routeNow) : hashOfPlace(place));
  }, [place, routeNow]);

  // The system around the open place.
  const current: PlacedSystem<MenuItem> | undefined = useMemo(() => {
    if (place.kind === 'system') return systems.find((s) => s.def.id === place.id);
    if (place.kind === 'screen') {
      const sys = systemOf(routeNow.view);
      return systems.find((s) => s.def.id === (sys?.id ?? 'more')) ?? (sys ? { def: sys, groups: [], items: [], extras: [] } : undefined);
    }
    return undefined;
  }, [place, systems, routeNow.view]);

  // ---------------------------------------------------------------- search, account, phone sheets
  const [searchOpen, setSearchOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  useBackClose(accountOpen, () => setAccountOpen(false));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === '/' && !searchOpen && !isTyping(e.target)) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [searchOpen]);

  const contentRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  // Accessibility safety net (as in the current design): a field a screen left without a name borrows the words near it.
  useEffect(() => (mainRef.current ? watchFieldNames(mainRef.current) : undefined), []);

  const labelOf = (v: string) => nav.find((n) => n.view === v)?.label ?? v;
  const screenLabel = labelOf(routeNow.view);
  const clockItem = menu.find((n) => n.view === 'clock');
  const pilots = me.companies.filter((c) => c.isPilot);
  const showCompany = place.kind === 'screen' && companyScoped && isGroup && me.companies.length > 0;

  let content: ReactNode;
  if (place.kind === 'home')
    content = <SystemsHome systems={systems} alerts={alerts} menu={menu} onSystem={openSystem} onScreen={openScreen} onSearch={() => setSearchOpen(true)} />;
  else if (place.kind === 'system' && current && place.page === 'today')
    content = (
      <Suspense fallback={<Loading what="the clock board" />}>
        <ClockBoard onScreen={openScreen} onImport={() => openSystem('hr', 'import')} />
      </Suspense>
    );
  else if (place.kind === 'system' && current && place.page === 'import')
    content = (
      <Suspense fallback={<Loading what="the clock import" />}>
        <ClockImport onScreen={openScreen} onBoard={() => openSystem('hr', 'today')} />
      </Suspense>
    );
  else if (place.kind === 'system' && current)
    content = <SystemOverview sys={current} alerts={alerts} onScreen={openScreen} onPage={(p) => openSystem(current.def.id, p)} />;
  else if (place.kind === 'system')
    content = (
      <div className="sx-page">
        <div className="sx-state">
          <strong>{L('This system is not in your work.', 'Sistem ini bukan sebahagian kerja anda.')}</strong>
          <span>{L('Your post does not use it. Pick one of your systems on Home.', 'Jawatan anda tidak menggunakannya. Pilih sistem anda di Laman utama.')}</span>
          <button className="sx-btn" onClick={openHome}>
            {L('Go to Home', 'Ke Laman utama')}
          </button>
        </div>
      </div>
    );
  else
    content = (
      <>
        {/* Upload, Key in and Download on every screen and tab, and "? How to use" (as in the current design). */}
        <ScreenTools key={`tools:${me.user.id}:${routeNow.view}`} screen={routeNow.view} label={screenLabel} contentRef={contentRef} />
        <div className="view-host" ref={contentRef} data-screen-content="">
          <LoadGuard key={routeNow.view}>
            <Suspense fallback={<Loading what="the screen" />}>{view}</Suspense>
          </LoadGuard>
        </div>
      </>
    );

  const crumbs: { label: string; onClick?: () => void }[] = [];
  if (place.kind !== 'home') crumbs.push({ label: L('Home', 'Laman utama'), onClick: openHome });
  if (current && place.kind !== 'home') {
    const isOverview = place.kind === 'system' && !place.page;
    crumbs.push({ label: sayW(current.def.title), onClick: isOverview ? undefined : () => openSystem(current.def.id) });
    if (place.kind === 'system' && place.page) crumbs.push({ label: sayW(current.extras.find((e) => e.id === place.page)?.title ?? current.def.title) });
    if (place.kind === 'screen') crumbs.push({ label: screenLabel });
  }

  return (
    <>
      {shown && nav.some((n) => n.view === 'clock') && <StaffTracker />}
      <ConfidentialityGate userId={me.user.id} />
      {!me.user.integration && (
        <Launcher key={me.user.id} user={asTop(me) ? { ...me.user, name: myName(me) } : me.user} view={routeNow.view} viewLabel={screenLabel} menu={nav.map((n) => n.label)} />
      )}
      <div className="sx" data-place={place.kind}>
        <a className="sx-skip" href="#main-content" onClick={(e) => (e.preventDefault(), mainRef.current?.focus())}>
          {L('Skip to content', 'Langkau ke kandungan')}
        </a>
        <header className="sx-top">
          <button type="button" className="sx-brand" onClick={openHome} aria-label={L('Prima home', 'Laman utama Prima')}>
            <span className="sx-brand-mark" aria-hidden="true">
              P
            </span>
            <span className="sx-brand-name">Prima</span>
          </button>
          <nav className="sx-crumbs" aria-label={L('You are here', 'Anda di sini')}>
            {crumbs.length === 0 ? (
              <span className="sx-crumb-now">{L('Your systems', 'Sistem anda')}</span>
            ) : (
              crumbs.map((c, i) => (
                <span key={i} className="sx-crumb">
                  {i > 0 && <CaretRightIcon size={12} weight="bold" aria-hidden="true" className="sx-crumb-sep" />}
                  {c.onClick ? (
                    <button type="button" onClick={c.onClick}>
                      {c.label}
                    </button>
                  ) : (
                    <span className="sx-crumb-now" aria-current="page">
                      {c.label}
                    </span>
                  )}
                </span>
              ))
            )}
          </nav>
          <button type="button" className="sx-search-btn" onClick={() => setSearchOpen(true)} aria-keyshortcuts="Control+K">
            <MagnifyingGlassIcon size={16} weight="bold" aria-hidden="true" />
            <span className="sx-search-text">{L('Search screens and workflows', 'Cari skrin dan aliran kerja')}</span>
            <kbd className="sx-kbd">Ctrl K</kbd>
          </button>
          <div className="sx-top-tools">
            {!me.user.integration && me.user.role !== 'site_device' && me.user.role !== 'guard' && (
              <AlertBell
                key={me.user.id}
                userId={me.user.id}
                canOpen={(v) => !!canOpen?.(v as ViewName)}
                onOpen={(v) => {
                  if (canOpen?.(v as ViewName)) openScreen(v as ViewName);
                }}
              />
            )}
            {!me.user.integration && me.user.role !== 'site_device' && <ReportProblemButton screen={routeNow.view} />}
            {!me.user.integration && <ArishaReviewQueue key={`review-${me.user.id}`} user={me.user} companies={me.companies} />}
            <AccountButton me={me} open={accountOpen} onToggle={() => setAccountOpen((o) => !o)} />
          </div>
        </header>

        {current && place.kind !== 'home' && (
          <SystemBar
            sys={current}
            place={place}
            current={routeNow.view}
            labelOf={labelOf}
            onOverview={() => openSystem(current.def.id)}
            onPage={(p) => openSystem(current.def.id, p)}
            onScreen={(v) => openScreen(v)}
            company={
              showCompany ? (
                <label className="sx-company">
                  <span>{L('Company', 'Syarikat')}</span>
                  <Select id="sx-company-select" className="select" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
                    <optgroup label="Pilot companies">
                      {pilots.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Other companies (no detailed data yet)">
                      {me.companies
                        .filter((c) => !c.isPilot)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </optgroup>
                  </Select>
                </label>
              ) : null
            }
          />
        )}

        <main className="main sx-main" id="main-content" ref={mainRef} tabIndex={-1}>
          {!me.user.integration && <CleanupReceiptRecovery key={`crr:${me.user.id}:${routeNow.view}`} owner={me.user.id} />}
          {api.mode === 'demo' && demoAdminOn() && <DemoAdminBar me={me} onSwitch={onSwitch} />}
          {api.mode === 'server' && !(api as { office?: boolean }).office && <StaffViewAsBar me={me} />}
          {(api as { office?: boolean }).office && <BorrowedRecordBanner me={me} />}
          {api.mode === 'demo' && (
            <div className="sx-demo">
              <strong>{L('Test version.', 'Versi ujian.')}</strong>
              <span>{L('All people, sites and clients are made up. Changes stay in this browser only.', 'Semua orang, tapak dan pelanggan adalah rekaan. Perubahan kekal dalam pelayar ini sahaja.')}</span>
            </div>
          )}
          {content}
        </main>

        <nav className="sx-phonebar" aria-label={L('Main', 'Utama')}>
          <button type="button" aria-current={place.kind === 'home' ? 'page' : undefined} onClick={openHome}>
            <HouseIcon size={22} weight={place.kind === 'home' ? 'fill' : 'regular'} aria-hidden="true" />
            <span>{L('Home', 'Utama')}</span>
          </button>
          <button type="button" aria-current={place.kind !== 'home' && current ? 'page' : undefined} onClick={() => (current ? openSystem(current.def.id) : openHome())}>
            <SquaresFourIcon size={22} weight={place.kind !== 'home' ? 'fill' : 'regular'} aria-hidden="true" />
            <span>{current ? sayW(current.def.title) : L('Systems', 'Sistem')}</span>
          </button>
          <button type="button" aria-expanded={searchOpen} onClick={() => setSearchOpen(true)}>
            <MagnifyingGlassIcon size={22} aria-hidden="true" />
            <span>{L('Search', 'Cari')}</span>
          </button>
          {clockItem && (
            <button type="button" aria-current={place.kind === 'screen' && routeNow.view === 'clock' ? 'page' : undefined} onClick={() => openScreen('clock')}>
              <ViewIcon view="clock" size={22} />
              <span>{L('Clock', 'Jam')}</span>
            </button>
          )}
          <button type="button" aria-expanded={accountOpen} onClick={() => setAccountOpen(true)}>
            <UserCircleIcon size={22} aria-hidden="true" />
            <span>{L('Me', 'Saya')}</span>
          </button>
        </nav>
      </div>

      {searchOpen && (
        <CommandSearch
          systems={systems}
          menu={menu}
          onClose={() => setSearchOpen(false)}
          onScreen={(v, tab) => (setSearchOpen(false), openScreen(v, tab))}
          onSystem={(id, page) => (setSearchOpen(false), openSystem(id, page))}
        />
      )}
      {accountOpen && (
        <AccountPanel
          me={me}
          agentic={agentic}
          onClose={() => setAccountOpen(false)}
          openAgentic={openAgentic}
          openMyAi={openMyAi}
          onSignOut={onSignOut}
          onReset={onReset}
          openMine={menu.some((n) => n.view === 'mine') ? () => openScreen('mine') : undefined}
        />
      )}
    </>
  );
}

function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

/** Inside the office page, the office's address follows where the person is (/prima-new#sys/hr); `systems` marks it. */
function tellOfficeRoute(hash: string): void {
  if (!hash) return;
  tellOffice({ type: 'route', hash, view: '', space: null, label: '', systems: true });
}

/* ---------------------------------------------------------------- the system's header: its name and sections */

function SystemBar({
  sys,
  place,
  current,
  labelOf,
  onOverview,
  onPage,
  onScreen,
  company,
}: {
  sys: PlacedSystem<MenuItem>;
  place: Place;
  current: ViewName;
  labelOf: (v: string) => string;
  onOverview: () => void;
  onPage: (p: 'today' | 'import') => void;
  onScreen: (v: ViewName) => void;
  company: ReactNode;
}) {
  const sayW = useSay();
  const L = useL();
  const strip = useRef<HTMLDivElement>(null);
  const onOverviewNow = place.kind === 'system' && !place.page;
  // Keep the open tab in view on a phone's narrow strip.
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [place, current]);
  const screenOpen = place.kind === 'screen' && !sys.items.some((i) => i.view === current);
  return (
    <div className="sx-sysbar">
      <div className="sx-sysbar-head">
        <button type="button" className="sx-sys-name" onClick={onOverview}>
          <SystemIcon icon={sys.def.icon} size="sm" />
          <span>{sayW(sys.def.title)}</span>
        </button>
        {company}
      </div>
      <div className="sx-tabs" ref={strip} role="navigation" aria-label={L(`${sys.def.title.en} sections`, `Bahagian ${sys.def.title.ms}`)}>
        <button type="button" className="sx-tab" aria-current={onOverviewNow ? 'page' : undefined} onClick={onOverview}>
          {L('Overview', 'Ringkasan')}
        </button>
        {sys.extras.map((e) => (
          <button key={e.id} type="button" className="sx-tab" data-extra="" aria-current={place.kind === 'system' && place.page === e.id ? 'page' : undefined} onClick={() => onPage(e.id)}>
            {sayW(e.title)}
          </button>
        ))}
        {sys.groups.map((g, gi) => (
          <span key={gi} className="sx-tab-group" role="group" aria-label={sayW(g.title)}>
            {g.items.map((it) => (
              <button key={it.view} type="button" className="sx-tab" aria-current={place.kind === 'screen' && current === it.view ? 'page' : undefined} onClick={() => onScreen(it.view)}>
                {it.label}
              </button>
            ))}
          </span>
        ))}
        {screenOpen && (
          <button type="button" className="sx-tab" aria-current="page">
            {labelOf(current)}
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the person: language, the office, the other design */

function AccountButton({ me, open, onToggle }: { me: Me; open: boolean; onToggle: () => void }) {
  const name = myName(me);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <button type="button" className="sx-account-btn" aria-haspopup="dialog" aria-expanded={open} onClick={onToggle} title={name}>
      <span className="sx-avatar" aria-hidden="true" data-no-translate>
        {initials || 'P'}
      </span>
      <span className="sx-account-name" data-no-translate>
        {name}
      </span>
    </button>
  );
}

function AccountPanel({
  me,
  agentic,
  onClose,
  openAgentic,
  openMyAi,
  onSignOut,
  onReset,
  openMine,
}: {
  me: Me;
  agentic: boolean;
  onClose: () => void;
  openAgentic: () => void;
  openMyAi: () => void;
  onSignOut: () => void;
  onReset: () => void;
  /** P181i: My details (my organisation, leave, payslips, requests), when it is in their menu. */
  openMine?: () => void;
}) {
  const L = useL();
  const { lang, setLang } = useLang();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('button, select')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="sx-scrim" onClick={onClose} />
      <div className="sx-account" role="dialog" aria-label={L('You and Prima', 'Anda dan Prima')} ref={box}>
        <div className="sx-account-head">
          <div>
            <strong data-no-translate>{myName(me)}</strong>
            <span className="sx-muted" data-no-translate>
              {asTop(me) ? `${L('Opens Prima as', 'Membuka Prima sebagai')} ${me.user.title || me.user.name}` : me.user.title}
            </span>
          </div>
          <button type="button" className="sx-icon-btn" onClick={onClose} aria-label={L('Close', 'Tutup')}>
            <XIcon size={18} weight="bold" aria-hidden="true" />
          </button>
        </div>
        {openMine && (
          <div className="sx-account-section sx-account-list">
            <button type="button" className="sx-row-btn" onClick={() => (onClose(), openMine())}>
              <span className="sx-row-mark" aria-hidden="true">
                <UserCircleIcon size={16} weight="fill" />
              </span>
              <span>
                <strong>{L('My details', 'Butiran saya')}</strong>
                <small>{L('My organisation, leave, payslips, requests', 'Organisasi, cuti, slip gaji, permohonan saya')}</small>
              </span>
              <CaretRightIcon size={14} aria-hidden="true" />
            </button>
          </div>
        )}
        <div className="sx-account-section">
          <span className="sx-label">
            <TranslateIcon size={16} aria-hidden="true" /> {L('Language', 'Bahasa')}
          </span>
          <div className="sx-seg" role="radiogroup" aria-label={L('Language', 'Bahasa')}>
            {LANGS.map((l) => (
              <button key={l.id} type="button" role="radio" aria-checked={lang === l.id} onClick={() => setLang(l.id)} data-no-translate>
                {l.short}
              </button>
            ))}
          </div>
        </div>
        {agentic && (
          <div className="sx-account-section sx-account-list">
            <button type="button" className="sx-row-btn" onClick={() => (onClose(), openAgentic())}>
              <span className="sx-row-mark" aria-hidden="true">
                A
              </span>
              <span>
                <strong>Agentic Office</strong>
                <small>{L('AI team, tasks, Microsoft 365', 'Pasukan AI, tugasan, Microsoft 365')}</small>
              </span>
              <CaretRightIcon size={14} aria-hidden="true" />
            </button>
            <button type="button" className="sx-row-btn" onClick={() => (onClose(), openMyAi())}>
              <span className="sx-row-mark" aria-hidden="true">
                <ChatCircleDotsIcon size={16} weight="fill" />
              </span>
              <span>
                <strong>My AI</strong>
                <small>{L('Give a task, chat with your AI', 'Beri tugasan, berbual dengan AI anda')}</small>
              </span>
              <CaretRightIcon size={14} aria-hidden="true" />
            </button>
          </div>
        )}
        <div className="sx-account-section sx-account-list">
          <button type="button" className="sx-row-btn" onClick={() => switchDesign('old')}>
            <span className="sx-row-mark" aria-hidden="true">
              <ArrowsLeftRightIcon size={16} weight="bold" />
            </span>
            <span>
              <strong>{L('Back to the current design', 'Kembali ke reka bentuk semasa')}</strong>
              <small>{L('The side menu you use today. Same screens and data.', 'Menu sisi yang anda guna hari ini. Skrin dan data sama.')}</small>
            </span>
            <ArrowLeftIcon size={14} aria-hidden="true" />
          </button>
        </div>
        <div className="sx-account-foot">
          {api.mode === 'demo' && (
            <button type="button" className="sx-btn sx-btn-quiet" onClick={() => (onClose(), onReset())}>
              {L('Reset test data', 'Set semula data ujian')}
            </button>
          )}
          <button type="button" className="sx-btn" onClick={() => (onClose(), onSignOut())}>
            <SignOutIcon size={16} aria-hidden="true" /> {api.mode === 'demo' ? L('Switch person', 'Tukar orang') : L('Sign out', 'Log keluar')}
          </button>
        </div>
      </div>
    </>
  );
}
