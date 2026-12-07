// Job posts sent by Prima to the company's own Facebook and LinkedIn pages (Fauzan, 2 Dec 2026, audit answer 7:
// "Switch on"). An approved post goes out by itself right after the approval (service.ts sendJobAds); a failure can
// be sent again from the vacancy. Instagram (needs a picture), TikTok and JobStreet have no posting service open to
// Prima, so they stay "Post on" buttons with the link recorded by hand.
//
// Settings (off unless JOB_ADS_PUBLISH=true):
//   JOB_ADS_PUBLISH=true          switch it on
//   JOB_ADS_PAGES_JSON            secret: each company's page keys, typed straight into the server settings:
//       {"<company-id>": {"facebook": {"pageId": "<page-id>", "token": "<page-access-token>"},
//                          "linkedin": {"organizationId": "<organization-id>", "token": "<access-token>"}}}
//     A company with no entry, or a channel left out, is not connected: its posts wait for Post on.
//   JOB_ADS_GRAPH_VERSION         Facebook Graph version (default v21.0)
//   JOB_ADS_LINKEDIN_VERSION      LinkedIn API version, YYYYMM (default 202605)
//
// Only the post's text is sent. Errors never carry the channel's reply body or a key.
import type { AdvertChannel, JobAdPublisher } from '@prima/core';

interface PageKeys {
  facebook?: { pageId: string; token: string };
  linkedin?: { organizationId: string; token: string };
}
export interface JobAdsConfig {
  pages: Map<string, PageKeys>;
  graphVersion: string;
  linkedinVersion: string;
}

const NUMERIC_ID = /^\d{5,25}$/;
const COMPANY_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const JOB_ADS_TIMEOUT_MS = 20_000;
type Fetch = typeof fetch;

const token = (t: unknown) =>
  typeof t === 'string' && t.trim().length >= 20 && t.length <= 4096 && !/\s/.test(t.trim()) ? t.trim() : null;

/** The settings, or null when it is off or the page keys are missing or malformed. Bad entries are left out. */
export function jobAdsConfiguration(env: NodeJS.ProcessEnv = process.env): JobAdsConfig | null {
  if (env.JOB_ADS_PUBLISH?.trim() !== 'true') return null;
  let raw: unknown;
  try {
    raw = JSON.parse(env.JOB_ADS_PAGES_JSON ?? '');
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const pages = new Map<string, PageKeys>();
  for (const [companyId, v] of Object.entries(raw as Record<string, unknown>).slice(0, 200)) {
    if (!COMPANY_ID.test(companyId) || !v || typeof v !== 'object') continue;
    const e = v as Record<string, Record<string, unknown> | undefined>;
    const keys: PageKeys = {};
    const fb = e.facebook;
    if (fb && typeof fb.pageId === 'string' && NUMERIC_ID.test(fb.pageId) && token(fb.token))
      keys.facebook = { pageId: fb.pageId, token: token(fb.token)! };
    const li = e.linkedin;
    if (li && typeof li.organizationId === 'string' && NUMERIC_ID.test(li.organizationId) && token(li.token))
      keys.linkedin = { organizationId: li.organizationId, token: token(li.token)! };
    if (keys.facebook || keys.linkedin) pages.set(companyId, keys);
  }
  if (pages.size === 0) return null;
  const graphVersion = /^v\d{1,2}\.\d$/.test(env.JOB_ADS_GRAPH_VERSION?.trim() ?? '') ? env.JOB_ADS_GRAPH_VERSION!.trim() : 'v21.0';
  const linkedinVersion = /^20\d{4}$/.test(env.JOB_ADS_LINKEDIN_VERSION?.trim() ?? '') ? env.JOB_ADS_LINKEDIN_VERSION!.trim() : '202605';
  return { pages, graphVersion, linkedinVersion };
}

/** A 4xx answer is a clear refusal (nothing was posted); any other failure may have gone out, so a person checks the page. */
function refusal(message: string, status: number): Error {
  return Object.assign(new Error(message), { refused: status >= 400 && status < 500 });
}

export class LiveJobAdPublisher implements JobAdPublisher {
  readonly mode = 'live' as const;
  constructor(
    private readonly cfg: JobAdsConfig,
    private readonly http: Fetch = fetch,
  ) {}

  connected(channel: AdvertChannel, companyId: string): boolean {
    const k = this.cfg.pages.get(companyId);
    return channel === 'facebook' ? !!k?.facebook : channel === 'linkedin' ? !!k?.linkedin : false;
  }

  private call(url: string, init: RequestInit) {
    return this.http(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(JOB_ADS_TIMEOUT_MS) });
  }

  async publish(channel: AdvertChannel, companyId: string, text: string): Promise<{ link: string }> {
    const k = this.cfg.pages.get(companyId);
    if (channel === 'facebook' && k?.facebook) {
      const { pageId, token: t } = k.facebook;
      const body = new URLSearchParams({ message: text, access_token: t });
      const r = await this.call(`https://graph.facebook.com/${this.cfg.graphVersion}/${pageId}/feed`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (!r.ok) throw refusal(`Facebook did not take the post (${r.status}).`, r.status);
      const j = (await r.json().catch(() => ({}))) as { id?: unknown };
      if (typeof j.id !== 'string' || !/^\d+_\d+$/.test(j.id)) throw new Error('Facebook gave back no post id.');
      const [page, post] = j.id.split('_');
      return { link: `https://www.facebook.com/${page}/posts/${post}` };
    }
    if (channel === 'linkedin' && k?.linkedin) {
      const { organizationId, token: t } = k.linkedin;
      const r = await this.call('https://api.linkedin.com/rest/posts', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${t}`,
          'content-type': 'application/json',
          'linkedin-version': this.cfg.linkedinVersion,
          'x-restli-protocol-version': '2.0.0',
        },
        body: JSON.stringify({
          author: `urn:li:organization:${organizationId}`,
          commentary: text.replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`),
          visibility: 'PUBLIC',
          distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
          lifecycleState: 'PUBLISHED',
          isReshareDisabledByAuthor: false,
        }),
      });
      if (r.status !== 201) throw refusal(`LinkedIn did not take the post (${r.status}).`, r.status);
      const urn = r.headers.get('x-restli-id') ?? '';
      if (!/^urn:li:(share|ugcPost):\d+$/.test(urn)) throw new Error('LinkedIn gave back no post id.');
      return { link: `https://www.linkedin.com/feed/update/${urn}/` };
    }
    throw new Error(`${channel} is not connected for this company.`);
  }
}
