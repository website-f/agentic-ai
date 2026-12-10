import type { HomeItem, HomeView } from './service';

/**
 * The leaders' Monitor list in six areas (Figma v2, Fauzan 2 Dec 2026, "Use this"): 62 lines become six rows with
 * counts, red ones first, each opening to its own lines. The area comes from the screen the line opens.
 */
export type HomeArea = 'money' | 'ops' | 'company' | 'people' | 'it' | 'meetings';

export const HOME_AREA_LABEL: Record<HomeArea, { ms: string; en: string }> = {
  money: { ms: 'Kewangan', en: 'Money' },
  ops: { ms: 'Operasi dan senjata', en: 'Operations and arms' },
  company: { ms: 'Syarikat dan undang-undang', en: 'Companies and legal' },
  people: { ms: 'Pekerja dan HR', en: 'People and HR' },
  it: { ms: 'IT dan sistem', en: 'IT and systems' },
  meetings: { ms: 'Mesyuarat, memo dan laporan', en: 'Meetings, memos and reports' },
};

/** Every screen a Home line can open belongs to one area (the type makes a new screen pick one). */
const AREA_OF: Record<HomeView, HomeArea> = {
  home: 'company',
  training: 'people',
  orgchart: 'people',
  accounts: 'people',
  reports: 'meetings',
  archive: 'it',
  'data-cleanup': 'it',
  payreq: 'money',
  act: 'company',
  integrity: 'company',
  staffclock: 'people',
  clock: 'people',
  assets: 'money',
  overview: 'company',
  company: 'company',
  sites: 'ops',
  roster: 'ops',
  people: 'people',
  cases: 'ops',
  compliance: 'company',
  commercial: 'company',
  ops: 'ops',
  hr: 'people',
  arms: 'ops',
  insurance: 'company',
  attendance: 'ops',
  fwm: 'people',
  doa: 'company',
  hostels: 'ops',
  claims: 'money',
  pdpa: 'company',
  fleet: 'ops',
  clients: 'company',
  requests: 'people',
  ja: 'ops',
  staffpay: 'money',
  finance: 'money',
  contracts: 'company',
  branches: 'money',
  it: 'it',
  websites: 'it',
  corporate: 'company',
  credit: 'money',
  purchasing: 'money',
  governance: 'company',
  grc: 'company',
  continuity: 'ops',
  payformulas: 'money',
  sitehours: 'ops',
  guardpay: 'money',
  advances: 'money',
  loans: 'money',
  guardroster: 'ops',
  renewals: 'company',
  work: 'people',
  memos: 'meetings',
  mine: 'people',
  office: 'people',
  registers: 'company',
  meetings: 'meetings',
  quality: 'meetings',
  selfaudit: 'company',
  rba: 'ops',
  handovers: 'people',
  marketing: 'company',
  'shared-logins': 'it',
  postings: 'people',
  sitestock: 'ops',
  cleaning: 'ops',
};

export function homeArea(view: HomeView): HomeArea {
  return AREA_OF[view] ?? 'company';
}

const RANK: Record<string, number> = { crit: 0, warn: 1, info: 2, unknown: 3, ok: 4 };

/** The lines by area, keeping each area's own order; areas with red lines first, then by size. Empty areas are left out. */
export function homeAreas(items: HomeItem[]): { area: HomeArea; items: HomeItem[]; crit: number; tone: HomeItem['tone'] }[] {
  const by = new Map<HomeArea, HomeItem[]>();
  for (const t of items) {
    const a = homeArea(t.go.view);
    by.set(a, [...(by.get(a) ?? []), t]);
  }
  return [...by.entries()]
    .map(([area, list]) => ({
      area,
      items: list,
      crit: list.filter((t) => t.tone === 'crit').length,
      tone: list.reduce<HomeItem['tone']>((a, b) => ((RANK[b.tone] ?? 9) < (RANK[a] ?? 9) ? b.tone : a), list[0].tone),
    }))
    .sort((a, b) => b.crit - a.crit || b.items.length - a.items.length);
}
