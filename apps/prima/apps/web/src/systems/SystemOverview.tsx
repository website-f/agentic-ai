import { useMemo, useState } from 'react';
import { ArrowRightIcon, BookOpenTextIcon, CheckCircleIcon, ClockUserIcon, LightningIcon, PlayIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { WORKFLOW_CATALOGUE, type AlertItem, type CatalogueWorkflow } from '@prima/core';
import { useApp, type ViewName } from '../App';
import { ViewIcon } from '../icons';
import { NAV_INFO } from '../nav-catalog';
import { SOPS } from '../sop/catalog';
import type { Sop } from '../sop/types';
import { useLang } from '../i18n';
import { systemOf, type PlacedSystem } from './catalog';
import { Skeleton, SystemIcon, TONE_RANK, useL, useSay } from './shared';

type MenuItem = { view: ViewName; label: string; icon: string };

/**
 * The workflows of the catalogue that pass through this system's screens and that the person can take part in (at least
 * one of its screens is in their menu). Those whose screens sit mostly in this system come first, then ready ones.
 */
export function workflowsOf(screens: string[], canOpen: (v: string) => boolean): CatalogueWorkflow[] {
  const here = new Set(screens);
  const rank = (w: CatalogueWorkflow) => w.screens.filter((s) => here.has(s)).length / Math.max(1, w.screens.length);
  return WORKFLOW_CATALOGUE.filter((w) => w.screens.some((s) => here.has(s)) && w.screens.some(canOpen) && w.status !== 'off').sort(
    (a, b) => rank(b) - rank(a) || (a.status === 'built' ? 0 : 1) - (b.status === 'built' ? 0 : 1),
  );
}

/** The SOP guide's "start" buttons whose form is on this system's screens and in the person's menu. */
export function quickStartsOf(screens: string[], canOpen: (v: string) => boolean): Sop[] {
  const here = new Set(screens);
  const seen = new Set<string>();
  return SOPS.filter((s) => {
    if (!s.start || !here.has(s.start.view) || !canOpen(s.start.view) || s.status === 'off') return false;
    // One button per place: several SOPs start on the same form.
    const k = `${s.start.view}/${s.start.tab ?? ''}/${s.start.label.en}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function SystemOverview({
  sys,
  alerts,
  onScreen,
  onPage,
}: {
  sys: PlacedSystem<MenuItem>;
  alerts: { items: AlertItem[] | null; error: boolean };
  onScreen: (v: ViewName, tab?: string) => void;
  onPage: (p: 'today' | 'import') => void;
}) {
  const { canOpen } = useApp();
  const { lang } = useLang();
  const L = useL();
  const sayW = useSay();
  const can = (v: string) => !!canOpen?.(v as ViewName);
  const screens = sys.items.map((i) => i.view);
  const flows = useMemo(() => workflowsOf(screens, can), [screens.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const starts = useMemo(() => quickStartsOf(screens, can), [screens.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [allFlows, setAllFlows] = useState(false);
  const [allStarts, setAllStarts] = useState(false);
  const waiting = (alerts.items ?? [])
    .filter((i) => i.tone !== 'ok' && systemOf(i.view)?.id === sys.def.id)
    .sort((a, b) => (TONE_RANK[a.tone] ?? 9) - (TONE_RANK[b.tone] ?? 9));
  const guide = can('sop');
  const shownFlows = allFlows ? flows : flows.slice(0, 6);
  const shownStarts = allStarts ? starts : starts.slice(0, 6);
  const t2 = (w: { en: string; ms: string }) => (lang === 'en' ? w.en : w.ms);

  return (
    <div className="sx-page sx-overview">
      <section className="sx-sys-hero">
        <SystemIcon icon={sys.def.icon} size="lg" />
        <div>
          <h1 className="sx-display sx-display-sm">{sayW(sys.def.title)}</h1>
          <p className="sx-lede">{sayW(sys.def.about)}</p>
        </div>
      </section>

      {(sys.extras.length > 0 || starts.length > 0) && (
        <section aria-labelledby="sx-actions-h">
          <header className="sx-section-head">
            <h2 id="sx-actions-h">
              <LightningIcon size={18} aria-hidden="true" /> {L('Quick actions', 'Tindakan pantas')}
            </h2>
          </header>
          {sys.extras.length > 0 && (
            <div className="sx-feature-row">
              {sys.extras.map((e) => (
                <button key={e.id} type="button" className="sx-feature" onClick={() => onPage(e.id)}>
                  <span className="sx-feature-icon" aria-hidden="true">
                    {e.id === 'today' ? <ClockUserIcon size={22} weight="duotone" /> : <UploadSimpleIcon size={22} weight="duotone" />}
                  </span>
                  <span className="sx-feature-text">
                    <strong>{sayW(e.title)}</strong>
                    <span>{sayW(e.blurb)}</span>
                  </span>
                  <ArrowRightIcon size={16} aria-hidden="true" className="sx-feature-go" />
                </button>
              ))}
            </div>
          )}
          {starts.length > 0 && (
            <>
              <ul className="sx-starts">
                {shownStarts.map((s) => (
                  <li key={s.id}>
                    <button type="button" className="sx-start" onClick={() => onScreen(s.start!.view, s.start!.tab)} title={t2(s.purpose)}>
                      <PlayIcon size={13} weight="fill" aria-hidden="true" />
                      <span>{t2(s.title)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {starts.length > 6 && (
                <button type="button" className="sx-link" onClick={() => setAllStarts((x) => !x)}>
                  {allStarts ? L('Show fewer', 'Tunjuk kurang') : L(`Show all ${starts.length}`, `Tunjuk semua ${starts.length}`)}
                </button>
              )}
            </>
          )}
        </section>
      )}

      <div className="sx-two">
        <div className="sx-col">
          <section className="sx-panel" aria-labelledby="sx-screens-h">
            <header className="sx-panel-head">
              <h2 id="sx-screens-h">{L('Screens', 'Skrin')}</h2>
              <span className="sx-muted sx-small">{L(`${sys.items.length} in your work`, `${sys.items.length} dalam kerja anda`)}</span>
            </header>
            {sys.groups.map((g, gi) => (
              <div key={gi} className="sx-group">
                {sys.groups.length > 1 && <h3 className="sx-group-title">{sayW(g.title)}</h3>}
                <ul className="sx-list">
                  {g.items.map((it) => (
                    <li key={it.view}>
                      <button type="button" className="sx-list-row" onClick={() => onScreen(it.view)}>
                        <span className="sx-row-icon" aria-hidden="true">
                          <ViewIcon view={it.view} fallback={it.icon} size={18} />
                        </span>
                        <span className="sx-list-main">
                          <span className="sx-list-title">{it.label}</span>
                          {NAV_INFO[it.view] && <span className="sx-list-sub">{NAV_INFO[it.view].blurb}</span>}
                        </span>
                        <ArrowRightIcon size={14} aria-hidden="true" className="sx-list-go" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>

          {flows.length > 0 && (
            <section className="sx-panel" aria-labelledby="sx-flows-h">
              <header className="sx-panel-head">
                <h2 id="sx-flows-h">{L('Workflows in this system', 'Aliran kerja dalam sistem ini')}</h2>
                <span className="sx-muted sx-small">{flows.length}</span>
              </header>
              <p className="sx-muted sx-small sx-panel-note">
                {L('Each workflow from start to finish. Start opens the screen where the first step you can do is done; Steps shows who does what.', 'Setiap aliran kerja dari mula hingga selesai. Mula membuka skrin langkah pertama yang anda boleh buat; Langkah menunjukkan siapa buat apa.')}
              </p>
              <ul className="sx-flows">
                {shownFlows.map((w) => {
                  const first = w.screens.find(can) as ViewName | undefined;
                  return (
                    <li key={w.code} className="sx-flow">
                      <div className="sx-flow-text">
                        <span className="sx-flow-code">{w.code}</span>
                        <strong>{w.name}</strong>
                        <span className="sx-muted sx-small">
                          {w.by}
                          {w.status === 'partial' ? ` · ${L('some steps outside Prima', 'sebahagian langkah di luar Prima')}` : ''}
                        </span>
                      </div>
                      <div className="sx-flow-actions">
                        {first && (
                          <button type="button" className="sx-btn sx-btn-sm sx-btn-primary" onClick={() => onScreen(first)}>
                            <PlayIcon size={12} weight="fill" aria-hidden="true" /> {L('Start', 'Mula')}
                          </button>
                        )}
                        {guide && (
                          <button type="button" className="sx-btn sx-btn-sm" onClick={() => onScreen('sop', `wf-${w.code}`)}>
                            <BookOpenTextIcon size={14} aria-hidden="true" /> {L('Steps', 'Langkah')}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {flows.length > 6 && (
                <button type="button" className="sx-link" onClick={() => setAllFlows((x) => !x)}>
                  {allFlows ? L('Show fewer', 'Tunjuk kurang') : L(`Show all ${flows.length} workflows`, `Tunjuk semua ${flows.length} aliran kerja`)}
                </button>
              )}
            </section>
          )}
        </div>

        <aside className="sx-col sx-col-side">
          <section className="sx-panel" aria-labelledby="sx-wait-h">
            <header className="sx-panel-head">
              <h2 id="sx-wait-h">{L('Waiting here', 'Menunggu di sini')}</h2>
              {waiting.length > 0 && <span className="sx-count">{waiting.length}</span>}
            </header>
            {alerts.items === null && !alerts.error ? (
              <Skeleton rows={2} />
            ) : waiting.length === 0 ? (
              <div className="sx-empty">
                <CheckCircleIcon size={20} weight="duotone" aria-hidden="true" />
                <span>{L('Nothing waits for you in this system.', 'Tiada apa yang menunggu anda dalam sistem ini.')}</span>
              </div>
            ) : (
              <ul className="sx-list">
                {waiting.slice(0, 8).map((i) => (
                  <li key={i.key}>
                    <button type="button" className="sx-list-row" disabled={!can(i.view)} onClick={() => onScreen(i.view as ViewName)}>
                      <span className="sx-dot" data-tone={i.tone} aria-hidden="true" />
                      <span className="sx-list-main">
                        <span className="sx-list-title">{i.title}</span>
                        <span className="sx-list-sub">{i.tag}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="sx-panel sx-todo" aria-labelledby="sx-todo-h">
            <header className="sx-panel-head">
              <h2 id="sx-todo-h">{L('What to do here', 'Apa yang dibuat di sini')}</h2>
            </header>
            <ol>
              {sys.def.todo.map((t, i) => (
                <li key={i}>{sayW(t)}</li>
              ))}
            </ol>
            {guide && (
              <button type="button" className="sx-link" onClick={() => onScreen('sop')}>
                {L('Every SOP and workflow, step by step', 'Setiap SOP dan aliran kerja, langkah demi langkah')} <ArrowRightIcon size={13} aria-hidden="true" />
              </button>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
