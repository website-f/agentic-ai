import type { Site, SiteService } from './types';

/**
 * What the company provides at a site (Fauzan, 12 Dec 2026: "Om usually monitor both in its area. Some is security
 * sites, some is cleaner services sites."). Guard screens (roster, monthly roster builder, guard duty plans) list the
 * sites with security; the cleaning planner starts only on sites with cleaning. A site set before this date has no
 * list and stays security only, as every site was until then.
 */
export const SITE_SERVICE_LABEL: Record<SiteService, string> = { security: 'Security', cleaning: 'Cleaning' };

export function siteServices(site: Pick<Site, 'services'>): SiteService[] {
  const s = (site.services ?? []).filter((x): x is SiteService => x === 'security' || x === 'cleaning');
  return s.length ? [...new Set(s)].sort((a, b) => (a === 'security' ? -1 : b === 'security' ? 1 : 0)) : ['security'];
}

/** Whether guards work at the site. */
export function siteHasGuards(site: Pick<Site, 'services'>): boolean {
  return siteServices(site).includes('security');
}

/** Whether the company cleans the site. */
export function siteHasCleaning(site: Pick<Site, 'services'>): boolean {
  return siteServices(site).includes('cleaning');
}

/** "Security", "Cleaning" or "Security and cleaning". */
export function siteServicesLabel(site: Pick<Site, 'services'>): string {
  const s = siteServices(site);
  return s.length === 2 ? 'Security and cleaning' : SITE_SERVICE_LABEL[s[0]];
}

/** One site on the OM's area board (PrimaService.areaToday). */
export interface AreaSiteRow {
  siteId: string;
  code: string;
  siteName: string;
  companyId: string;
  companyName: string;
  services: SiteService[];
  access: 'manage' | 'view';
  /** Today's guard shifts and the guard duty plan; null on a cleaning-only site. */
  security: {
    shifts: number;
    onDuty: number;
    noShow: number;
    late: number;
    unfilled: number;
    duty: { done: number; late: number; notDone: number; missed: number; total: number } | null;
  } | null;
  /** The day's cleaning plan; null on a site without cleaning. */
  cleaning: {
    setUp: boolean;
    working: boolean;
    status: string | null;
    done: number;
    total: number;
    missed: number;
    redo: number;
    uncovered: number;
    stockFlags: number;
    slipsOutstanding: number;
  } | null;
  /** How many things on this site need the OM today (0 = nothing). */
  attention: number;
}
