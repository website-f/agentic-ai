import { useState } from 'react';
import { ArrowRightIcon, CaretDownIcon } from '@phosphor-icons/react';
import { HOME_AREA_LABEL, homeAreas, isGroupLeader, screenImportKinds, type HomeArea, type HomeItem, type HomeLink } from '@prima/core';
import { savedLang } from '../i18n';
import { GrowthPanel, iconFor } from './Growth';
import { ApprovalLimitsPanel, StaffLeaveVcPanel } from './ApprovalLimits';
import { CashStandInPanel } from './CashStandIn';
import { ActingPanel, MandatoryLeavePanel } from './FiveGaps';
import { setFinTarget } from '../finTarget';
import { setScreenTarget } from '../screenTarget';
import type { FinTarget } from '../finTarget';
import { api } from '../api';
import { forMe, myName } from '../office-access';
import { useApp, viewLabel, type ViewName } from '../App';
import { openScreenToolOnArrival } from '../empty-start';
import { SinceAwayLine } from '../SinceAway';
import { Chip, ErrorNotice, Loading, n, useLoad, type Tone } from '../ui';
import { Card, Empty, PageHead, Stat, Stats } from '../kit';
import { FoldSection, useFoldMap } from '../fold';
import '../styles/home.css';
import { AllScreens } from './AllScreens';
import { HomeLaunchpad, HomeShortcuts, waitingBySpace } from '../Spaces';

const RANK: Record<string, number> = { crit: 0, warn: 1, info: 2, neutral: 3, unknown: 3, ok: 4 };
const worst = (items: HomeItem[]): Tone => items.reduce<Tone>((w, t) => ((RANK[t.tone] ?? 5) < (RANK[w] ?? 5) ? t.tone : w), 'ok');

/** P128: a section's count beside its folding heading. */
function CountChip({ items }: { items: HomeItem[] }) {
  const crit = items.filter((t) => t.tone === 'crit').length;
  return <Chip tone={crit ? 'crit' : items.length ? 'warn' : 'ok'}>{items.length}</Chip>;
}

/** P128: what a folded section holds, area by area ("Foreign workers 6 · Finance 1"); each name its own text for the translator. */
function TagSummary({ items }: { items: HomeItem[] }) {
  const by = new Map<string, number>();
  for (const t of items) by.set(homeKind(t), (by.get(homeKind(t)) ?? 0) + 1);
  return (
    <>
      {[...by].map(([tag, k], i) => (
        <span key={tag}>
          {i > 0 && <span aria-hidden="true"> · </span>}
          <span>{tag}</span> <span className="num">{k}</span>
        </span>
      ))}
    </>
  );
}

/** P128: the folded key numbers name the ones that need a look. */
function NumbersSummary({ tiles }: { tiles: { label: string; tone: string }[] }) {
  const look = tiles.filter((t) => t.tone === 'crit' || t.tone === 'warn');
  if (!look.length) return <span>All in order</span>;
  return (
    <>
      {look.slice(0, 4).map((t, i) => (
        <span key={t.label}>
          {i > 0 && <span aria-hidden="true"> · </span>}
          <span>{t.label}</span>
        </span>
      ))}
    </>
  );
}

const FIRST = 6;
/**
 * The decisions waiting for this person: one card each, the tag on top and where it opens at the bottom. P128: the first 6, then Show all.
 * Staff ease recheck (Fauzan, 29 Nov 2026): every line can be reached (no cut at 40).
 */
function ActionCards({ title, items, empty, open }: { title: string; items: HomeItem[]; empty: string; open: (l: HomeLink) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, FIRST);
  return (
    <FoldSection
      id="home.today"
      className="home-section"
      title={title}
      badge={<CountChip items={items} />}
      summary={items.length ? <TagSummary items={items} /> : empty}
    >
      {items.length === 0 ? (
        <Card>
          <Empty title={empty} />
        </Card>
      ) : (
        <div className="home-actions">
          {shown.map((t, i) => (
            <button key={i} type="button" className="home-action" data-tone={t.tone} onClick={() => open(t.go)}>
              <span className="home-action-top">
                <span className="home-icon" data-tone={t.tone} aria-hidden="true">
                  {iconFor(t.tag)}
                </span>
                <Chip tone={t.tone}>{t.tag}</Chip>
              </span>
              <span className="home-action-title">{t.title}</span>
              <span className="home-action-detail">{t.detail}</span>
              <span className="home-action-go">
                Open
                <ArrowRightIcon size={14} weight="bold" aria-hidden="true" />
              </span>
            </button>
          ))}
        </div>
      )}
      {items.length > FIRST && (
        <button type="button" className="btn home-more" aria-expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? 'Show fewer' : `Show all ${items.length}`}
          <CaretDownIcon size={14} aria-hidden="true" data-open={all} />
        </button>
      )}
    </FoldSection>
  );
}

const FOLD = 4;
/**
 * A long list grouped by its tag: one card per area with its count. P128: each area folds to its heading and one line
 * (its first item); what the person opened or closed is remembered on this device. Long areas still show 4 until opened.
 * Staff ease recheck (Fauzan, 29 Nov 2026): lines of one kind share an area even when their tags carry a running count
 * ("Alert ×22" and "Alert ×3"), and the areas that come in numbers carry a plain name ("Guard alerts nobody has acted on").
 */
function GroupedList({
  id,
  title,
  items,
  empty,
  open,
  groupsOpen,
  byArea = false,
}: {
  id: string;
  title: string;
  items: HomeItem[];
  empty: string;
  open: (l: HomeLink) => void;
  groupsOpen: boolean;
  /** Upstream Figma v2 (2 Dec 2026): a long Monitor list (more than 8) comes in six areas with counts, red ones first. */
  byArea?: boolean;
}) {
  const [unfolded, setUnfolded] = useState<Record<string, boolean>>({});
  const folds = useFoldMap(`${id}.areas`, groupsOpen);
  const groups = new Map<string, HomeItem[]>();
  if (byArea && items.length > 8) for (const a of homeAreas(items)) groups.set(areaName(a.area), a.items);
  else for (const t of items) groups.set(homeKind(t), [...(groups.get(homeKind(t)) ?? []), t]);
  const tags = [...groups.keys()];
  const anyOpen = tags.some((t) => folds.isOpen(t));
  return (
    <FoldSection
      id={id}
      className="home-section"
      title={title}
      badge={<CountChip items={items} />}
      summary={items.length ? <TagSummary items={items} /> : empty}
      actions={
        tags.length > 1 ? (
          <button type="button" className="btn btn-sm" onClick={() => folds.setAll(tags, !anyOpen)}>
            {anyOpen ? 'Close all' : 'Open all'}
          </button>
        ) : undefined
      }
    >
      {items.length === 0 ? (
        <Card>
          <Empty title={empty} />
        </Card>
      ) : (
        <div className="home-groups">
          {[...groups].map(([tag, list]) => {
            const long = list.length > FOLD + 1;
            const all = !long || unfolded[tag];
            const tone = worst(list);
            const isOpen = folds.isOpen(tag);
            return (
              <section key={tag} className="home-group" data-open={isOpen || undefined} aria-label={`${tag}, ${list.length}`}>
                <button type="button" className="home-group-head" aria-expanded={isOpen} onClick={() => folds.toggle(tag)}>
                  <span className="home-icon" data-tone={tone} aria-hidden="true">
                    {iconFor(tag)}
                  </span>
                  <span className="home-group-name">
                    <span className="home-group-title">{GROUP_TITLE[tag] ?? tag}</span>
                    {!isOpen && <span className="home-group-peek">{list[0].title}</span>}
                  </span>
                  <Chip tone={tone}>{list.length}</Chip>
                  <CaretDownIcon className="home-group-caret" size={14} weight="bold" aria-hidden="true" />
                </button>
                {isOpen && (
                  <>
                    <ul className="home-group-list">
                      {(all ? list : list.slice(0, FOLD)).map((t, i) => (
                        <li key={i}>
                          <button type="button" className="home-item" onClick={() => open(t.go)}>
                            <span className="home-dot" data-tone={t.tone} aria-hidden="true" />
                            <span className="home-item-text">
                              <span className="home-item-title">{t.title}</span>
                              <span className="home-item-detail">{t.detail}</span>
                            </span>
                            <ArrowRightIcon className="home-item-go" size={14} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                    {long && (
                      <button
                        type="button"
                        className="home-group-more"
                        aria-expanded={!!unfolded[tag]}
                        onClick={() => setUnfolded((u) => ({ ...u, [tag]: !u[tag] }))}
                      >
                        {unfolded[tag] ? 'Show fewer' : `Show all ${list.length}`}
                        <CaretDownIcon size={14} aria-hidden="true" data-open={!!unfolded[tag]} />
                      </button>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}
    </FoldSection>
  );
}

type HomeData = Awaited<ReturnType<typeof api.home>>;
/**
 * P148d (speed): the last home this tab showed, by person and company. Opening Home (or an app's home) again shows it at
 * once while the fresh one loads, and the fresh one replaces it as soon as it arrives (a group home takes about a second
 * to build). Only in this tab's memory: nothing is stored.
 */
const lastHome = new Map<string, HomeData>();

export function useHome(userId: string, companyId: string | undefined, on = true): { data: HomeData | null; error: string | null } {
  const key = `${userId}|${companyId ?? ''}`;
  const { data, error } = useLoad(
    () =>
      on
        ? api.home(companyId).then((h) => {
            lastHome.set(key, h);
            return h;
          })
        : Promise.resolve(null),
    [on, key],
  );
  return { data: data ?? (on && !error ? (lastHome.get(key) ?? null) : null), error };
}

/** The first screen for each job: only what that person must watch, each line opening where the work is done (Fauzan, 25 Oct 2026). */
export function HomeView() {
  const { me, companyId, setCompanyId, go, apps, menu, mainMenu, openSpace } = useApp();
  const companyScoped = me.user.role === 'company_manager' || me.user.role === 'admin_exec';
  const { data, error } = useHome(me.user.id, companyScoped ? companyId : undefined);
  if (error)
    return (
      <div className="page">
        <ErrorNotice error={error} />
      </div>
    );
  if (!data)
    return (
      <div className="page">
        <Loading what="your dashboard" />
      </div>
    );
  const open = (l: HomeLink) => {
    setScreenTarget(l.tab || l.anchor ? { view: l.view, tab: l.tab, anchor: l.anchor } : null);
    if (l.view === 'finance' && l.tab) setFinTarget({ tab: l.tab as FinTarget['tab'], section: l.section, companyId: l.companyId });
    else if (l.companyId) setCompanyId(l.companyId);
    go({ view: l.view, siteId: l.siteId, personId: l.personId, caseId: l.caseId, tenderId: l.tenderId });
  };
  // When the to-do list already comes first (leaders' homes), the box would only repeat it.
  const urgent = data.watch ? [] : data.todo.filter((t) => t.tone === 'crit').slice(0, 3);
  return (
    <div className="page home">
      {/* P91 (Fitri, 9 Nov 2026): a long menu becomes apps: a greeting, one search, the app cards and the person's own
          screens on top; the decisions and key numbers follow. A short menu keeps the plain page title. */}
      {apps && openSpace ? (
        <HomeLaunchpad
          name={myName(me)}
          intro={forMe(me, data.intro)}
          menu={menu ?? []}
          userId={me.user.id}
          waiting={waitingBySpace(data.todo)}
          onView={(v) => go({ view: v })}
          onSpace={openSpace}
        />
      ) : (menu ?? []).length > 8 ? (
        // P129: a greeting, one search and shortcut tiles; the side menu holds every screen in Prima's sections.
        <HomeShortcuts
          name={myName(me)}
          intro={forMe(me, data.intro)}
          menu={menu ?? []}
          main={mainMenu ?? []}
          userId={me.user.id}
          onView={(v) => go({ view: v })}
        />
      ) : (
        <PageHead title={data.title} sub={forMe(me, data.intro)} />
      )}
      {/* Since you were away (idea 7, 12 Dec 2026): one line, hidden when nothing changed since the last sign-in. */}
      <SinceAwayLine userId={me.user.id} onOpen={(v) => go({ view: v as ViewName })} />
      {/* Phone review fix (Fauzan, 28 Nov 2026): the few red items that need this person today come first, one tap to the job. */}
      {urgent.length > 0 && (
        <section className="today-strip" aria-label="Needs you today">
          <h2>Needs you today</h2>
          {urgent.map((t, i) => (
            <button key={i} type="button" className="today-item" onClick={() => open(t.go)}>
              <span>{t.title}</span>
              <Chip tone="crit">{t.tag}</Chip>
            </button>
          ))}
        </section>
      )}
      {/* P177b (Fitri, 7 Dec 2026: "let the user know what to do in prima"): the next few things waiting for this person,
          near the top; the full list stays further down. */}
      {!data.watch && <NextForYou items={data.todo} skip={urgent} open={open} />}
      {/* P176 (Fitri, 5 Dec 2026: "user also know what to do in prima"): how Prima works, in four lines; folds away once read. */}
      {me.user.role !== 'guard' && me.user.role !== 'site_device' && <MyOwnShortcuts />}
      {me.user.role !== 'guard' && me.user.role !== 'site_device' && <HowPrimaWorks />}
      {data.watch && (
        <ActionCards title={data.todoTitle ?? 'To do now'} items={data.todo} empty="Nothing needs your decision today." open={open} />
      )}
      <FoldSection
        id="home.numbers"
        className="home-section"
        title="Key numbers"
        badge={<span className="home-cat-count num">{data.tiles.length}</span>}
        summary={<NumbersSummary tiles={data.tiles} />}
      >
        <Stats>
          {data.tiles.map((t) => (
            <Stat
              key={t.label}
              label={t.label}
              value={n(t.value)}
              tone={t.value === 'UNKNOWN' ? 'unknown' : t.tone}
              note={t.note}
              icon={iconFor(t.label)}
              onClick={t.go.view === 'home' ? undefined : () => open(t.go)}
            />
          ))}
        </Stats>
      </FoldSection>
      {/* P90 (Fitri, 9 Nov 2026): every screen this person may open, by category, after the decisions and key numbers. */}
      {/* P129: every screen is in the side menu's sections; Home keeps the shortcuts only. */}
      {!apps && (menu ?? []).length <= 8 && <AllScreens />}
      {/* Growth for group leadership (Fauzan, 3 Nov 2026): after the decisions and key numbers, before the monitor list. */}
      {/* Upstream Figma v2 (2 Dec 2026): growth folds away, one tap to open (closed until opened). */}
      {isGroupLeader(me.user) && !companyScoped && (
        <FoldSection
          id="home.growth"
          className="home-section"
          title={L('Pertumbuhan kumpulan', 'Group growth')}
          defaultOpen={false}
          summary={L('Nilai kontrak, syif, saluran pelanggan', 'Contract value, shifts, sales pipeline')}
        >
          <GrowthPanel />
        </FoldSection>
      )}
      {/* P128: the leadership switches fold under one heading (closed until opened), so the dashboard stays short. */}
      {!companyScoped && (me.user.opsTier === 'ceo' || me.user.leadership === 'finance_director') && (
        <FoldSection
          id="home.lead"
          className="home-section"
          title={L('Tetapan kelulusan', 'Approval settings')}
          defaultOpen={false}
          summary={
            <>
              {me.user.opsTier === 'ceo' && (
                <>
                  <span>Approval limits</span>
                  <span aria-hidden="true"> · </span>
                  <span>Office staff leave consent</span>
                  <span aria-hidden="true"> · </span>
                </>
              )}
              <span>Finance Director stands in</span>
            </>
          }
        >
          {me.user.opsTier === 'ceo' && <ApprovalLimitsPanel />}
          {me.user.opsTier === 'ceo' && <StaffLeaveVcPanel />}
          <CashStandInPanel />
        </FoldSection>
      )}
      {/* Flow gaps batch 5 (Fauzan): acting head and mandatory leave; each hides itself when it has nothing for this person. */}
      <ActingPanel />
      <MandatoryLeavePanel />
      {data.watch ? (
        <GroupedList
          id="home.watch"
          title={data.watchTitle ?? 'Monitor'}
          items={data.watch}
          empty="Nothing to watch right now."
          open={open}
          groupsOpen={false}
          byArea
        />
      ) : (
        <GroupedList
          id="home.todo"
          title={data.todoTitle ?? 'To do now'}
          items={data.todo}
          empty="Nothing needs you right now."
          open={open}
          groupsOpen
        />
      )}
    </div>
  );
}

const L = (ms: string, en: string) => (savedLang() === 'en' ? en : ms);

/** An upstream Home area's name in the chosen language (Figma v2 six areas). */
const areaName = (area: HomeArea) => (savedLang() === 'en' ? HOME_AREA_LABEL[area].en : HOME_AREA_LABEL[area].ms);

type HomeRow = { kind: 'one'; item: HomeItem } | { kind: 'group'; key: string; tone: HomeItem['tone']; items: HomeItem[] };

/** The kind of a line: its tag without a running count ("Alert ×22" and "Alert ×3" are one kind). */
export function homeKind(t: HomeItem): string {
  return t.tag.replace(/\s*×\s*\d+$/, '').trim();
}

/** Plain names for the kinds that come in numbers. */
const GROUP_TITLE: Record<string, string> = {
  Rostered: 'Guards rostered who cannot work',
  Alert: 'Guard alerts nobody has acted on',
  'Guard papers': 'Guard papers to chase',
  'No-show': 'Guards not clocked in',
  Licence: 'Licences and registrations',
  Insurance: 'Insurance to sort out',
  Audit: 'Audits to follow up',
  Branch: 'Branch actions to review',
  P2: 'P2 cases open',
  P1: 'P1 cases open',
};

export function groupTitle(key: string, n: number): string {
  return `${GROUP_TITLE[key] ?? key} (${n})`;
}

/**
 * Three or more lines of one kind become one line with a count, where the first of them stood (Fauzan's folding, kept
 * for his test; the office Home shows the same folding as the per-area cards of GroupedList above).
 */
export function groupHome(items: HomeItem[], min = 3): HomeRow[] {
  const byKind = new Map<string, HomeItem[]>();
  for (const t of items) {
    const k = homeKind(t);
    byKind.set(k, [...(byKind.get(k) ?? []), t]);
  }
  const out: HomeRow[] = [];
  const done = new Set<string>();
  for (const t of items) {
    const k = homeKind(t);
    const all = byKind.get(k)!;
    if (all.length < min) {
      out.push({ kind: 'one', item: t });
      continue;
    }
    if (done.has(k)) continue;
    done.add(k);
    const tone = all.reduce((a, b) => ((RANK[b.tone] ?? 9) < (RANK[a] ?? 9) ? b.tone : a), all[0].tone);
    out.push({ kind: 'group', key: k, tone, items: all });
  }
  return out;
}

/** P176: where the work waits, the bar on every screen, every workflow and the staff posts; closed for good once folded. */
/** The person's screens that keep records they can bring in from an old list, in the order teams usually start. */
const START_LISTS: ViewName[] = [
  'sites',
  'people',
  'clients',
  'contracts',
  'hostels',
  'fleet',
  'items',
  'purchasing',
  'fwm',
  'insurance',
  'renewals',
  'branches',
];

/** P177b: what waits for this person next, three at most, one tap each. */
function NextForYou({ items, skip, open }: { items: HomeItem[]; skip: HomeItem[]; open: (l: HomeLink) => void }) {
  const next = items.filter((t) => !skip.includes(t)).slice(0, 3);
  return (
    <section className="home-section home-next" aria-label={L('Seterusnya untuk anda', 'Next for you')}>
      <h2 className="home-next-title">
        {L('Seterusnya untuk anda', 'Next for you')} {items.length > 0 && <span className="home-cat-count num">{items.length}</span>}
      </h2>
      {next.length === 0 ? (
        <p className="muted small">
          {items.length
            ? L('Yang penting ada di atas.', 'The urgent ones are above.')
            : L('Tiada apa menunggu anda sekarang.', 'Nothing waits for you right now.')}
        </p>
      ) : (
        next.map((t, i) => (
          <button key={i} type="button" className="today-item" onClick={() => open(t.go)}>
            <span>{t.title}</span>
            <Chip tone={t.tone}>{t.tag}</Chip>
          </button>
        ))
      )}
      {items.length > next.length + skip.length && (
        <p className="muted small home-next-more">
          {L('Senarai penuh ada di bawah, dalam Untuk dibuat.', 'The full list is further down, under To do now.')}
        </p>
      )}
    </section>
  );
}

function HowPrimaWorks() {
  const { go, canOpen } = useApp();
  const lists = START_LISTS.filter((v) => canOpen?.(v) && screenImportKinds(v).length > 0).slice(0, 4);
  return (
    <FoldSection
      id="home.howto"
      className="home-section home-howto"
      title={L('Cara Prima berfungsi', 'How Prima works')}
      summary={L('Perkara untuk bermula', 'Things to start with')}
    >
      <ol className="howto-list">
        <li>
          <strong>{L('Kerja anda menunggu di sini.', 'Your work waits here.')}</strong>{' '}
          {L(
            'Apa-apa yang perlu anda lulus, semak atau buat muncul dalam senarai Home ini. Anda juga diberitahu melalui aplikasi, Telegram, WhatsApp atau e-mel (pilih dalam My notifications di pejabat).',
            'Anything you must approve, check or do shows in this Home list. You are also told by the app, Telegram, WhatsApp or email (choose in My notifications in the office).',
          )}
        </li>
        <li>
          <strong>{L('Bar di atas setiap skrin.', 'The bar above every screen.')}</strong>{' '}
          {L(
            '? Cara guna menunjukkan langkah kerja di skrin itu, siapa buat apa, dan gambar butang yang perlu ditekan. Muat naik data sedia ada membawa masuk senarai Excel atau CSV anda. + Tambah rekod membuka borang.',
            '? How to use shows the workflows on that screen, who does each step, and a picture of the buttons to press. Upload existing data brings in your Excel or CSV list. + Add a record opens the forms.',
          )}
        </li>
        <li>
          <strong>{L('Setiap aliran kerja.', 'Every workflow.')}</strong>{' '}
          {L('Semua 199 aliran kerja Prima, langkah demi langkah.', "All of Prima's 199 workflows, step by step.")}{' '}
          {canOpen?.('sop') && (
            <button type="button" className="btn btn-sm" onClick={() => go({ view: 'sop', tab: 'wf' })}>
              {L('Buka aliran kerja', 'Open the workflows')}
            </button>
          )}
        </li>
        <li>
          <strong>{L('Jawatan staf.', 'Staff posts.')}</strong>{' '}
          {L(
            'Jawatan anda menentukan kepada siapa anda melapor; carta organisasi dilukis daripada jawatan.',
            'Your post decides who you report to; the org chart is drawn from the posts.',
          )}{' '}
          {canOpen?.('posts') && (
            <button type="button" className="btn btn-sm" onClick={() => go({ view: 'posts' })}>
              {L('Buka Jawatan staf', 'Open Staff posts')}
            </button>
          )}
        </li>
        {lists.length > 0 && (
          <li>
            <strong>{L('Bawa masuk senarai sedia ada.', 'Bring in your existing lists.')}</strong>{' '}
            {L(
              'Skrin yang kosong boleh diisi dari senarai Excel atau CSV anda: Prima menyemak setiap baris dahulu.',
              'An empty screen can be filled from your Excel or CSV list: Prima checks every row first.',
            )}{' '}
            <span className="howto-buttons">
              {lists.map((v) => (
                <button
                  key={v}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    openScreenToolOnArrival('upload');
                    go({ view: v });
                  }}
                >
                  {viewLabel(v) ?? v}
                </button>
              ))}
            </span>
          </li>
        )}
      </ol>
    </FoldSection>
  );
}

/** P176 (Fitri, 5 Dec 2026: "add shortcut like apply leave or payslips view"): the person's own things, one tap each. */
function MyOwnShortcuts() {
  const { me, go, canOpen } = useApp();
  if (!canOpen?.('mine')) return null;
  // P181i: My details first, for everyone; with no staff record linked yet it says why and what to do.
  const linked = !!me.user.personId;
  const items: { label: string; run: () => void; primary?: boolean }[] = [
    { label: L('Butiran saya', 'My details'), run: () => go({ view: 'mine' }), primary: !linked },
    ...(linked
      ? [
          { label: L('Mohon cuti', 'Apply for leave'), run: () => go({ view: 'mine', tab: 'apply-leave' }), primary: true },
          { label: L('Slip gaji saya', 'My payslips'), run: () => go({ view: 'mine', tab: 'payslips' }) },
          { label: L('Rekod masuk kerja', 'Clock-in records'), run: () => go({ view: 'mine', tab: 'clockins' }) },
          { label: L('Organisasi saya', 'My organisation'), run: () => go({ view: 'mine', tab: 'org' }) },
          { label: L('Permohonan saya', 'My requests'), run: () => go({ view: 'mine', tab: 'requests' }) },
        ]
      : []),
    ...(canOpen?.('claims') ? [{ label: L('Tuntutan', 'Claims'), run: () => go({ view: 'claims' }) }] : []),
  ];
  return (
    <section className="home-section my-own" aria-label={L('Untuk anda', 'For you')}>
      <h2 className="my-own-title">{L('Untuk anda', 'For you')}</h2>
      <div className="my-own-row">
        {items.map((i) => (
          <button key={i.label} type="button" className={i.primary ? 'btn btn-primary' : 'btn'} onClick={i.run}>
            {i.label}
          </button>
        ))}
      </div>
    </section>
  );
}
