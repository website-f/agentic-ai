/**
 * P204 (Fitri, 17 Dec 2026: "whatever we removed from prima like the library, members and org, put it back in agentic,
 * including the sign-in reports ... and the library analytics ... members and org just a display ... the library
 * access if prima have the permission just let it be"): the Agentic hub. The screens Prima drew for the office until
 * P200 (Library, Forms, AI reports, Library analytics, Members and organization, Sign-in and usage), at their last
 * version (a38b52ac), served by the office itself as /hub.html and shown inside the office's own pages
 * (apps/web/src/components/hub-frame.tsx), so Prima stays exactly as staging has it.
 *
 * - Addresses: #library/<tab>, #forms/<id>, #aireports/<id>, #libanalytics, #members/<tab or member/<id>>, #signins.
 * - Who sees what: the office's own rules. The Library, Forms and AI reports follow each person's access as it was given
 *   (GET /api/auth/me: docs, core/access.docs_given); Members and organization need members.manage, team.manage or
 *   org.manage; Sign-in and usage needs members.manage. The office checks every call again.
 * - Members and organization only show: people, posts, roles and companies are kept in Prima (views/office/shared.tsx
 *   Powers.edit is false, and api/office.ts refuses any change to them from here).
 * - Inside the office page, every address change is told to the page around it (the office keeps its own address in step)
 *   and a Prima screen (People, Staff posts, the org chart) is opened by the office's Prima page.
 */
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import './styles/base.css';
import './styles/ux.css';
import './styles/mobile.css';
import './styles/apple.css';
import './styles/shell-full.css';
import './styles/polish.css';
import './styles/ux-p185.css';
import './styles/ux-p194.css';
import './styles/agentic-ux.css';
import './styles/hub.css';
import './styles/office-select.css';
import { startOfficeSelects } from './office-select';

import { StrictMode, Suspense, lazy, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Ctx, hashOf, splitHash, type HubMe, type Route, type ViewName } from './App';
import { LangCtx, savedLang } from './i18n';
import { OfficeError, office, type OfficeMe } from './api/office';
import { ErrorNotice, Loading, RefreshContext, ToastHost } from './ui';
import { PowersCtx, powersOf } from './views/office/shared';

const OfficeLibraryView = lazy(() => import('./views/OfficeLibrary').then((m) => ({ default: m.OfficeLibraryView })));
const OfficeFormsView = lazy(() => import('./views/office/Forms').then((m) => ({ default: m.OfficeFormsView })));
const OfficeReportsView = lazy(() => import('./views/office/Reports').then((m) => ({ default: m.OfficeReportsView })));
const LibraryAnalyticsView = lazy(() => import('./views/office/library/Analytics').then((m) => ({ default: m.LibraryAnalyticsView })));
const OfficeMembersView = lazy(() => import('./views/OfficeMembers').then((m) => ({ default: m.OfficeMembersView })));
const SigninUsageTab = lazy(() => import('./views/office/SigninUsage').then((m) => ({ default: m.SigninUsageTab })));

/** The hub's own screens; any other screen a link asks for is Prima's (opened by the office's Prima page). */
const HUB_VIEWS = ['library', 'forms', 'aireports', 'libanalytics', 'members', 'signins'] as const;
type HubView = (typeof HUB_VIEWS)[number];
const isHubView = (v: string): v is HubView => (HUB_VIEWS as readonly string[]).includes(v);

/** The office page this hub address belongs to (apps/web/src/components/hub-frame.tsx, router.tsx). */
const OFFICE_PATH: Record<HubView, string> = {
  library: '/library',
  forms: '/forms',
  aireports: '/reports',
  libanalytics: '/library-analytics',
  members: '/members',
  signins: '/sign-ins',
};

const framed = window.parent !== window;

/** Tell the office page around the hub (same site only). */
function tellOffice(msg: Record<string, unknown>) {
  if (framed) window.parent.postMessage({ source: 'agentic-hub', ...msg }, window.location.origin);
}

function routeNow(): Route {
  const { view, tab } = splitHash(window.location.hash);
  return { view: (view || 'library') as ViewName, tab };
}

function hubMeOf(me: OfficeMe & { access?: string; docs?: string[] }): HubMe {
  const has = (p: string) => me.permissions.includes(p);
  const docs = new Set(me.docs ?? []);
  return {
    id: me.user.id,
    name: me.user.name,
    role: me.role,
    scope: me.scope ?? null,
    office: {
      docs: {
        library: docs.has('library'),
        forms: docs.has('forms') && (has('forms.view') || has('forms.manage')),
        formsManage: docs.has('forms') && has('forms.manage'),
        reports: docs.has('aireports'),
        ai: me.access !== 'prima_only' && has('work.write'),
      },
      people: has('members.manage') || has('team.manage') || has('org.manage'),
    },
  };
}

function NotGiven({ what }: { what: string }) {
  return (
    <div className="page">
      <div className="notice" data-tone="info" role="status">
        {`${what} is not given to you. Ask whoever runs your access in Prima if you need it.`}
      </div>
    </div>
  );
}

function Screen({ route, me, officeMe }: { route: Route; me: HubMe; officeMe: OfficeMe }) {
  const view = route.view;
  const powers = useMemo(() => powersOf(officeMe), [officeMe]);
  switch (view) {
    case 'library':
      return me.office.docs.library ? <OfficeLibraryView /> : <NotGiven what="The Library" />;
    case 'libanalytics':
      return me.office.docs.library ? <LibraryAnalyticsView /> : <NotGiven what="Library analytics" />;
    case 'forms':
      return me.office.docs.forms ? <OfficeFormsView formId={route.tab} /> : <NotGiven what="Forms" />;
    case 'aireports':
      return me.office.docs.reports ? <OfficeReportsView reportId={route.tab} /> : <NotGiven what="AI reports" />;
    case 'members':
      return me.office.people ? <OfficeMembersView /> : <NotGiven what="Members and organization" />;
    case 'signins':
      return powers.members ? (
        <div className="page oa-page">
          <div className="k-head">
            <h1>Sign-in and usage</h1>
            <p className="muted">Who signed in and who has not, who uses the system, their screen time and log, and who has trouble signing in.</p>
          </div>
          <PowersCtx.Provider value={powers}>
            <SigninUsageTab />
          </PowersCtx.Provider>
        </div>
      ) : (
        <NotGiven what="Sign-in and usage" />
      );
    default:
      return <NotGiven what="This screen" />;
  }
}

function Hub() {
  const [officeMe, setOfficeMe] = useState<(OfficeMe & { access?: string; docs?: string[] }) | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>(routeNow);
  const [version, setVersion] = useState(0);
  const lang = savedLang();

  useEffect(() => {
    office.me().then(
      (m) => setOfficeMe(m as OfficeMe & { access?: string; docs?: string[] }),
      (e: unknown) => {
        if (e instanceof OfficeError && e.status === 401) {
          // Signed out: the office's own sign-in, then back here.
          const next = framed ? window.parent.location.pathname + window.parent.location.search : `/hub.html${window.location.hash}`;
          (framed ? window.top! : window).location.href = `/login?next=${encodeURIComponent(next)}`;
          return;
        }
        setFailed(e instanceof Error ? e.message : String(e));
      },
    );
  }, []);

  useEffect(() => {
    const onHash = () => setRoute(routeNow());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // The office page around the hub keeps its own address in step (Back and Forward, a copied link).
  useEffect(() => {
    if (isHubView(route.view)) tellOffice({ type: 'route', path: OFFICE_PATH[route.view], hash: hashOf(route) });
  }, [route]);

  const go = useCallback((r: Route) => {
    if (isHubView(r.view)) {
      const h = hashOf(r);
      if (window.location.hash !== h) window.location.hash = h;
      else setRoute(routeNow());
      window.scrollTo(0, 0);
      return;
    }
    // A Prima screen (People, Staff posts, the org chart, Home): Prima opens it, in the office's Prima page.
    const target = r.view === 'home' ? '' : hashOf(r);
    if (framed) tellOffice({ type: 'prima', hash: target });
    else window.location.href = `/prima${target}`;
  }, []);

  const me = useMemo(() => (officeMe ? hubMeOf(officeMe) : null), [officeMe]);
  const refresh = useMemo(() => ({ version, bump: () => setVersion((v) => v + 1) }), [version]);
  const ctx = useMemo(() => (me ? { me, go, route, apps: false } : null), [me, go, route]);

  let body: ReactNode;
  if (failed) body = <ErrorNotice error={`The office could not say who you are: ${failed}`} />;
  else if (!ctx || !officeMe) body = <Loading what="your access" />;
  else
    body = (
      <Suspense fallback={<Loading what="the screen" />}>
        <Screen route={route} me={ctx.me} officeMe={officeMe} />
      </Suspense>
    );

  const full = route.view === 'library';
  return (
    <LangCtx.Provider value={{ lang, setLang: () => undefined }}>
      <RefreshContext.Provider value={refresh}>
        <ToastHost>
          {ctx ? (
            <Ctx.Provider value={ctx}>
              <div className={full ? 'shell embedded shell-full hub-shell' : 'shell embedded hub-shell'}>
                <main className="main" id="main-content">
                  <div className="view-host" data-screen-content="">
                    {body}
                  </div>
                </main>
              </div>
            </Ctx.Provider>
          ) : (
            <div className="shell embedded hub-shell">
              <main className="main" id="main-content">
                <div className="view-host">{body}</div>
              </main>
            </div>
          )}
        </ToastHost>
      </RefreshContext.Provider>
    </LangCtx.Provider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Hub />
  </StrictMode>,
);

// P205: every single-choice select becomes a searchable picker, as in Prima (office-select.ts).
startOfficeSelects();
