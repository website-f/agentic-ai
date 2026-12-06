import { useMemo, useState } from 'react';
import { ArrowLeftIcon, ArrowRightIcon, BellRingingIcon, CaretDownIcon, CheckCircleIcon, ImageIcon, MagnifyingGlassIcon, SealCheckIcon, XIcon } from '@phosphor-icons/react';
import { WORKFLOW_AREAS, WORKFLOW_CATALOGUE, WORKFLOW_CATALOGUE_CHECKED, type CatalogueWorkflow } from '@prima/core';
import { useApp, viewLabel, type ViewName } from '../App';
import { fold } from '../nav-catalog';
import { STEP_PLACES, type StepPlace } from './step-places';
import '../styles/sop.css';

/**
 * P176 (Fitri, 5 Dec 2026): "make sure all workflow is in our current prima ... in each page show what to do what to
 * click until the workflow is correct ... if approve does the approver got the notifications". Every workflow Prima runs
 * (core workflow-catalogue.ts, the 199 of the workflow audit) shown where the work is done:
 * - on every screen, through "? How to use" (ScreenTools): the workflows that pass through that screen, each step with
 *   who does it and a button to the screen where it is done, and a picture of that screen with the buttons to press
 *   marked (public/guide-shots/<view>.webp, taken from the test version's made-up data);
 * - in the SOP guide as #sop/wf (all, by area) and #sop/wf-<code> (one).
 * Read only: who may do a step is still decided by the server.
 */

const AREA_NAME = new Map(WORKFLOW_AREAS);

export const STATUS_WORDS: Record<CatalogueWorkflow['status'], { label: string; tone: string; note: string }> = {
  built: { label: 'Ready', tone: 'ok', note: 'Built and working in Prima.' },
  install: { label: 'Ready', tone: 'ok', note: 'Built; it uses its own database module, installed on this server.' },
  partial: { label: 'Partly ready', tone: 'info', note: 'Some steps still run outside Prima; see the note.' },
  off: { label: 'Switched off', tone: 'muted', note: 'Built, but switched off until its owner turns it on.' },
};

/** A step that approves, agrees, signs or refuses: the person whose turn it is is told (Home list and a message). */
const DECIDES = /\b(approv|agree|signs?\b(?! in)|decid|accept|refus|reject|endorse|verif|confirm|checks?\b|review|releas|authori)/i;

export const workflowsFor = (screen: string): CatalogueWorkflow[] => WORKFLOW_CATALOGUE.filter((w) => w.screens.includes(screen));

export const workflowByCode = (code: string): CatalogueWorkflow | undefined => WORKFLOW_CATALOGUE.find((w) => w.code.toLowerCase() === code.toLowerCase());

const label = (view: string) => viewLabel(view) ?? view.replace(/[-_]/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** The screens a step names ("Builds the week on Roster"), else none: the workflow's screen list is shown once below. */
function stepScreens(w: CatalogueWorkflow, what: string): string[] {
  const f = fold(what);
  return w.screens.filter((v) => {
    const l = viewLabel(v);
    return !!l && l.length > 3 && f.includes(fold(l));
  });
}

/** A tab's name from its link id: "checks-bank" -> "Checks bank". */
const tabLabel = (tab: string) => tab.replace(/[-_]/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());

function ScreenButton({ view, tab, primary }: { view: string; tab?: string; primary?: boolean }) {
  const { go, canOpen } = useApp();
  if (!canOpen?.(view as ViewName))
    return (
      <span className="sop-place-off">
        <span>Not in your menu:</span> <span>{label(view)}</span>
      </span>
    );
  return (
    <button type="button" className={primary ? 'btn btn-primary btn-sm sop-go' : 'btn btn-sm sop-go'} onClick={() => go({ view: view as ViewName, tab })}>
      <span>
        Open {label(view)}
        {tab ? ` › ${tabLabel(tab)}` : ''}
      </span>{' '}
      <ArrowRightIcon size={14} aria-hidden="true" />
    </button>
  );
}

/**
 * P177b: where one step is done (sop/step-places.ts): a button straight to the screen and tab, and the button or form to
 * press there; or that Prima does it by itself, or that it is done outside Prima, or what is still missing.
 */
function StepWhere({ place, fallback }: { place: StepPlace | undefined; fallback: string[] }) {
  if (!place) return <>{fallback.map((v) => <ScreenButton key={v} view={v} />)}</>;
  if (place === 'auto')
    return (
      <p className="sop-step-place" data-kind="auto">
        Prima does this by itself.
      </p>
    );
  if (place === 'outside')
    return (
      <p className="sop-step-place" data-kind="outside">
        Done outside Prima.
      </p>
    );
  return (
    <div className="sop-step-place">
      {place.view && <ScreenButton view={place.view} tab={place.tab} />}
      {place.press && (
        <span className="sop-press">
          <span className="muted">Press:</span> {place.press}
        </span>
      )}
      {place.gap && (
        <p className="sop-gap" data-kind="gap">
          <strong>Not in Prima yet.</strong> {place.gap}
        </p>
      )}
    </div>
  );
}

/** The picture of a screen with the buttons to press marked; hidden when there is none for that screen. */
export function ScreenShot({ view }: { view: string }) {
  const [gone, setGone] = useState(false);
  const [big, setBig] = useState(false);
  if (gone) return null;
  const src = `${import.meta.env.BASE_URL}guide-shots/${view}.webp`;
  return (
    <figure className="wf-shot" data-big={big || undefined}>
      <button type="button" className="wf-shot-btn" onClick={() => setBig((b) => !b)} aria-label={big ? `Make the picture of ${label(view)} smaller` : `Show the picture of ${label(view)} bigger`}>
        <img src={src} alt={`The ${label(view)} screen, with the buttons to press marked in orange`} loading="lazy" decoding="async" onError={() => setGone(true)} />
      </button>
      <figcaption>
        <ImageIcon size={14} aria-hidden="true" /> <span>{label(view)}</span> <span className="muted">· orange marks the buttons you press (made-up data)</span>
      </figcaption>
    </figure>
  );
}

/** One workflow: who starts it, each step (who, what, where), ways back, the proof and record, who is told. */
export function WorkflowBody({ w, here }: { w: CatalogueWorkflow; here?: string }) {
  const st = STATUS_WORDS[w.status];
  const decides = w.steps.some(([, what]) => DECIDES.test(what));
  const shots = here ? [here, ...w.screens.filter((v) => v !== here)] : w.screens;
  return (
    <div className="wf-body">
      <dl className="wf-facts">
        <div>
          <dt>Who starts it</dt>
          <dd>{w.by}</dd>
        </div>
        <div>
          <dt>When</dt>
          <dd>{w.trigger}</dd>
        </div>
      </dl>
      <ol className="sop-steps">
        {w.steps.map(([who, what], i) => {
          const where = stepScreens(w, what);
          const decision = DECIDES.test(what);
          return (
            <li key={i} className="sop-step" data-decision={decision || undefined}>
              <span className="sop-step-n num" aria-hidden="true">
                {i + 1}
              </span>
              <div className="sop-step-body">
                <div className="sop-step-who">
                  <span className="sop-role">{who}</span>
                  {decision && (
                    <span className="sop-tag" data-tone="decision">
                      <SealCheckIcon size={13} aria-hidden="true" /> Decides or checks
                    </span>
                  )}
                </div>
                <p className="sop-step-does">{what}</p>
                <StepWhere place={STEP_PLACES[w.code]?.[i]} fallback={where} />
              </div>
            </li>
          );
        })}
      </ol>
      {decides && (
        <p className="wf-told">
          <BellRingingIcon size={16} aria-hidden="true" />
          <span>
            Whoever must decide or check is told: it waits on their Prima Home, and the office sends them a message (in the app, and by Telegram, WhatsApp or
            email as they chose in My notifications) within about 10 minutes.
          </span>
        </p>
      )}
      {w.waysBack.length > 0 && (
        <div className="wf-back">
          <h4>If something is wrong</h4>
          <ul>
            {w.waysBack.map(([who, what], i) => (
              <li key={i}>
                <strong>{who}:</strong> {what}
              </li>
            ))}
          </ul>
        </div>
      )}
      <dl className="wf-facts">
        {w.proof && (
          <div>
            <dt>Proof kept</dt>
            <dd>{w.proof}</dd>
          </div>
        )}
        {w.output && (
          <div>
            <dt>What you end with</dt>
            <dd>{w.output}</dd>
          </div>
        )}
        <div>
          <dt>Status</dt>
          <dd>
            <span className="sop-status" data-tone={st.tone}>
              {st.label}
            </span>{' '}
            <span className="muted">{st.note}</span>
          </dd>
        </div>
      </dl>
      {w.note && <p className="wf-note">{w.note}</p>}
      {w.rules.length > 0 && (
        <p className="wf-rules muted small">
          <CheckCircleIcon size={14} weight="fill" aria-hidden="true" /> Rules: <span className="mono">{w.rules.join(', ')}</span>
        </p>
      )}
      {shots.length > 0 && (
        <div className="wf-screens">
          <h4>Where it is done</h4>
          <div className="wf-screen-buttons">
            {shots.map((v) => (
              <ScreenButton key={v} view={v} primary={v === shots[0] && v !== here} />
            ))}
          </div>
          <div className="wf-shots">
            {shots.map((v) => (
              <ScreenShot key={v} view={v} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A workflow folded to its name; open to see the steps. */
export function WorkflowFold({ w, here, open: startOpen }: { w: CatalogueWorkflow; here?: string; open?: boolean }) {
  const [open, setOpen] = useState(!!startOpen);
  const st = STATUS_WORDS[w.status];
  return (
    <section className="wf-fold" data-open={open || undefined}>
      <button type="button" className="wf-fold-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="wf-code mono">{w.code}</span>
        <span className="wf-name">{w.name}</span>
        <span className="sop-status" data-tone={st.tone}>
          {st.label}
        </span>
        <span className="wf-count muted small">
          <span className="num">{w.steps.length}</span> steps
        </span>
        <CaretDownIcon className="wf-caret" size={16} aria-hidden="true" />
      </button>
      {open && <WorkflowBody w={w} here={here} />}
    </section>
  );
}

/** "? How to use" on a screen: the workflows that pass through it. */
export function ScreenWorkflows({ screen }: { screen: string }) {
  const { go, canOpen } = useApp();
  const list = workflowsFor(screen);
  if (!list.length) return null;
  return (
    <div className="wf-here" data-screen-workflows="">
      <h3 className="small">
        Workflows on this screen (<span className="num">{list.length}</span>)
      </h3>
      <p className="small muted">Open one to see each step, who does it, where to click, and who is told.</p>
      {list.map((w, i) => (
        <WorkflowFold key={w.code} w={w} here={screen} open={list.length === 1 && i === 0} />
      ))}
      {canOpen?.('sop') && (
        <button type="button" className="btn btn-sm" onClick={() => go({ view: 'sop', tab: 'wf' })}>
          <span>Every workflow in Prima</span> <ArrowRightIcon size={14} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function matches(w: CatalogueWorkflow, q: string): boolean {
  const words = fold(q).split(' ').filter(Boolean);
  if (!words.length) return true;
  const hay = fold([w.code, w.name, w.by, w.trigger, w.output, w.note, AREA_NAME.get(w.area) ?? '', ...w.screens.map(label), ...w.steps.flat()].join(' '));
  return words.every((x) => hay.includes(x));
}

/** #sop/wf: every workflow, by area, with search; #sop/wf-<code>: one. */
export function WorkflowCatalogue({ code }: { code?: string }) {
  const { go, canOpen } = useApp();
  const [q, setQ] = useState('');
  const [area, setArea] = useState<string>('');
  const [mine, setMine] = useState(false);
  const one = code ? workflowByCode(code) : undefined;
  const shown = useMemo(
    () => WORKFLOW_CATALOGUE.filter((w) => (!area || w.area === area) && matches(w, q) && (!mine || w.screens.some((v) => canOpen?.(v as ViewName)))),
    [area, q, mine, canOpen],
  );
  if (one)
    return (
      <article className="sop-detail">
        <button type="button" className="sp-back-link" onClick={() => go({ view: 'sop', tab: 'wf' })}>
          <ArrowLeftIcon size={16} aria-hidden="true" /> <span>Every workflow</span>
        </button>
        <header className="sop-detail-head">
          <div>
            <p className="muted small">
              <span className="mono">{one.code}</span> · {AREA_NAME.get(one.area) ?? one.area}
            </p>
            <h1>{one.name}</h1>
          </div>
        </header>
        <WorkflowBody w={one} />
      </article>
    );
  const ready = WORKFLOW_CATALOGUE.filter((w) => w.status === 'built' || w.status === 'install').length;
  return (
    <>
      <button type="button" className="sp-back-link" onClick={() => go({ view: 'sop' })}>
        <ArrowLeftIcon size={16} aria-hidden="true" /> SOPs by app
      </button>
      <p className="muted small">
        <span className="num">{WORKFLOW_CATALOGUE.length}</span> workflows, <span className="num">{ready}</span> ready to use. Each shows who does every step, the
        screen where it is done, and a picture with the buttons to press. Checked against {WORKFLOW_CATALOGUE_CHECKED}.
      </p>
      <div className="sop-tools">
        <label className="sop-search">
          <MagnifyingGlassIcon size={18} aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search: leave, roster, purchase, uniform…" aria-label="Search the workflows" />
          {q && (
            <button type="button" className="sop-clear" aria-label="Clear" onClick={() => setQ('')}>
              <XIcon size={14} />
            </button>
          )}
        </label>
        <label className="sop-mine">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
          <span>Only on my screens</span>
        </label>
      </div>
      <div className="sop-chips" role="tablist" aria-label="Areas">
        <button type="button" role="tab" aria-selected={!area} className="sop-chip" onClick={() => setArea('')}>
          All <span className="num">{WORKFLOW_CATALOGUE.length}</span>
        </button>
        {WORKFLOW_AREAS.map(([id, name]) => (
          <button key={id} type="button" role="tab" aria-selected={area === id} className="sop-chip" onClick={() => setArea(id)}>
            {name} <span className="num">{WORKFLOW_CATALOGUE.filter((w) => w.area === id).length}</span>
          </button>
        ))}
      </div>
      {shown.length === 0 && (
        <div className="sop-empty">
          <p>No workflow matches that.</p>
        </div>
      )}
      {WORKFLOW_AREAS.map(([id, name]) => {
        const list = shown.filter((w) => w.area === id);
        if (!list.length) return null;
        return (
          <section key={id} className="sop-section" aria-label={name}>
            <div className="sop-section-head">
              <h2>{name}</h2>
              <span className="num muted">{list.length}</span>
            </div>
            {list.map((w) => (
              <WorkflowFold key={w.code} w={w} />
            ))}
          </section>
        );
      })}
    </>
  );
}
