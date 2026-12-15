import { HOME_AREA_LABEL, homeAreas, isGroupLeader, type HomeArea, type HomeItem, type HomeLink } from '@prima/core';
import { savedLang } from '../i18n';
import { GrowthPanel } from './Growth';
import { ApprovalLimitsPanel, StaffLeaveVcPanel } from './ApprovalLimits';
import { CashStandInPanel } from './CashStandIn';
import { ActingPanel, MandatoryLeavePanel } from './FiveGaps';
import { setFinTarget } from '../finTarget';
import { setScreenTarget } from '../screenTarget';
import type { FinTarget } from '../finTarget';
import { api } from '../api';
import { useApp } from '../App';
import { Chip, ErrorNotice, Kpi, Loading, useLoad } from '../ui';
import { Help } from '../help';
import { Kpis } from '../kpis';
import { SinceAwayLine } from '../SinceAway';
import type { ViewName } from '../App';
import { useState } from 'react';

/** The first screen for each job: only what that person must watch, each line opening where the work is done (Fauzan, 25 Oct 2026). */
export function HomeView() {
  const { me, companyId, setCompanyId, go } = useApp();
  const companyScoped = me.user.role === 'company_manager' || me.user.role === 'admin_exec';
  const { data, error } = useLoad(() => api.home(companyScoped ? companyId : undefined), [companyScoped ? companyId : '']);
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
  const rowsOf = (items: HomeItem[]) =>
    groupHome(items).map((r, i) =>
      r.kind === 'one' ? <HomeLine key={i} t={r.item} onOpen={open} /> : <HomeGroup key={`${r.key}-${i}`} group={r} onOpen={open} />,
    );
  const list = (title: string, items: HomeItem[], empty: string, byArea = false) => {
    const crit = items.filter((t) => t.tone === 'crit').length;
    return (
      <section className="panel">
        <div className="panel-head">
          <h2>{title}</h2>
          <Chip tone={crit ? 'crit' : items.length ? 'warn' : 'ok'}>{items.length}</Chip>
        </div>
        <div className="list">
          {items.length === 0 && <div className="empty">{empty}</div>}
          {/* Figma v2 (2 Dec 2026): a long Monitor list comes in six areas with counts, red ones first. */}
          {byArea && items.length > 8
            ? homeAreas(items).map((a) => (
                <HomeAreaRow key={a.area} area={a.area} crit={a.crit} tone={a.tone} count={a.items.length}>
                  {rowsOf(a.items)}
                </HomeAreaRow>
              ))
            : /* Staff ease recheck (29 Nov 2026): same-kind lines fold into one, and every line can be reached (no cut at 40). */ rowsOf(
                items,
              )}
        </div>
      </section>
    );
  };
  // When the to-do list already comes first (leaders' homes), the box would only repeat it.
  const urgent = data.watch ? [] : data.todo.filter((t) => t.tone === 'crit').slice(0, 3);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{data.title}</h1>
          {data.intro && <Help>{data.intro}</Help>}
        </div>
      </div>
      {/* Since you were away (idea 7, 12 Dec 2026): one line, hidden when nothing changed since the last sign-in. */}
      <SinceAwayLine userId={me.user.id} onOpen={(v) => go({ view: v as ViewName })} />
      {/* Phone review fix (28 Nov 2026): the few red items that need this person today come first, one tap to the job. */}
      {urgent.length > 0 && (
        <section className="today-strip" aria-label="Needs you today">
          <h2>Needs you today</h2>
          {urgent.map((t, i) => (
            <button key={i} className="today-item" onClick={() => open(t.go)}>
              <span>{t.title}</span>
              <Chip tone="crit">{t.tag}</Chip>
            </button>
          ))}
        </section>
      )}
      {data.watch && list(data.todoTitle ?? 'To do now', data.todo, 'Nothing needs your decision today.')}
      <Kpis>
        {data.tiles.map((t) => (
          <button key={t.label} className="kpi-link" onClick={() => (t.go.view === 'home' ? undefined : open(t.go))}>
            <Kpi label={t.label} value={t.value} tone={t.tone} note={t.note} />
          </button>
        ))}
      </Kpis>
      {/* Growth for group leadership (Fauzan, 3 Nov 2026): after the decisions and key numbers, before the monitor list. */}
      {/* Figma v2 (2 Dec 2026): growth and the rarely changed approval settings fold away, one tap to open. */}
      {isGroupLeader(me.user) && !companyScoped && (
        <Fold
          title={L('Pertumbuhan kumpulan', 'Group growth')}
          note={L('Nilai kontrak, syif, saluran pelanggan', 'Contract value, shifts, sales pipeline')}
        >
          <GrowthPanel />
        </Fold>
      )}
      {(me.user.opsTier === 'ceo' || me.user.leadership === 'finance_director') && !companyScoped && (
        <Fold
          title={L('Tetapan kelulusan', 'Approval settings')}
          note={
            me.user.opsTier === 'ceo'
              ? L('Had kelulusan, persetujuan NP untuk cuti, tunai FD', 'Approval limits, VC leave consent, FD cash stand-in')
              : L('Tunai: FD menggantikan', 'Cash: FD stands in')
          }
        >
          {me.user.opsTier === 'ceo' && <ApprovalLimitsPanel />}
          {me.user.opsTier === 'ceo' && <StaffLeaveVcPanel />}
          <CashStandInPanel />
        </Fold>
      )}
      <ActingPanel />
      <MandatoryLeavePanel />
      {data.watch
        ? list(data.watchTitle ?? 'Monitor', data.watch, 'Nothing to watch right now.', true)
        : list(data.todoTitle ?? 'To do now', data.todo, 'Nothing needs you right now.')}
    </div>
  );
}

const L = (ms: string, en: string) => (savedLang() === 'en' ? en : ms);

/** A closed section on Home: one line with a short note; the panels inside load only when opened. */
function Fold({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="home-fold">
      <button className="home-fold-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <strong>{title}</strong>
          <span className="muted small">{note}</span>
        </span>
        <span className="home-chev" aria-hidden="true">
          ›
        </span>
      </button>
      {open && <div className="home-fold-body">{children}</div>}
    </div>
  );
}

const AREA_ICON: Record<HomeArea, string> = {
  money: 'RM',
  ops: '⛨',
  company: '▦',
  people: '☺',
  it: '⌘',
  meetings: '✎',
};

function HomeAreaRow({
  area,
  crit,
  tone,
  count,
  children,
}: {
  area: HomeArea;
  crit: number;
  tone: HomeItem['tone'];
  count: number;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const label = HOME_AREA_LABEL[area];
  return (
    <div className="home-area" data-area={area}>
      <button className="list-item home-area-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="home-area-tile" data-area={area} aria-hidden="true">
          {AREA_ICON[area]}
        </span>
        <span className="home-area-name">{savedLang() === 'en' ? label.en : label.ms}</span>
        {crit > 0 ? (
          <Chip tone="crit">{L(`${crit} segera`, `${crit} urgent`)}</Chip>
        ) : (
          <Chip tone={tone === 'warn' ? 'warn' : 'neutral'}>{count}</Chip>
        )}
        <span className="home-chev" data-open={open ? '' : undefined} aria-hidden="true">
          ›
        </span>
      </button>
      {open && <div className="home-area-items">{children}</div>}
    </div>
  );
}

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

const RANK: Record<string, number> = { crit: 0, warn: 1, info: 2, unknown: 3, ok: 4 };

/** Three or more lines of one kind become one line with a count, where the first of them stood. */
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

function HomeLine({ t, onOpen }: { t: HomeItem; onOpen: (l: HomeLink) => void }) {
  return (
    <button className="list-item" onClick={() => onOpen(t.go)}>
      <div>
        <div style={{ fontWeight: 600 }}>{t.title}</div>
        <div className="muted small">{t.detail}</div>
      </div>
      <Chip tone={t.tone}>{t.tag}</Chip>
    </button>
  );
}

function HomeGroup({ group, onOpen }: { group: Extract<HomeRow, { kind: 'group' }>; onOpen: (l: HomeLink) => void }) {
  const [openList, setOpen] = useState(false);
  const names = group.items.slice(0, 3).map((t) => t.title);
  return (
    <div className="home-group">
      <button className="list-item" aria-expanded={openList} onClick={() => setOpen(!openList)}>
        <div>
          <div style={{ fontWeight: 600 }}>{groupTitle(group.key, group.items.length)}</div>
          <div className="muted small">
            {names.join(' · ')}
            {group.items.length > 3 ? ' …' : ''}
          </div>
        </div>
        <Chip tone={group.tone}>{openList ? 'Hide' : 'Show all'}</Chip>
      </button>
      {openList && (
        <div className="home-group-items">
          {group.items.map((t, i) => (
            <HomeLine key={i} t={t} onOpen={onOpen} />
          ))}
        </div>
      )}
    </div>
  );
}
