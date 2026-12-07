// Prima to Microsoft Planner (plan step 7; Fauzan, 2 Dec 2026, card "Build now, switch on in January").
// Owner rule WORK-PLANNER (27 Oct 2026, P1): remote and branch work tasks live in both Prima and Planner. This sender
// creates each waiting Prima task in the one approved plan and keeps its title, due date and done state up to date.
//
// App-only permission Tasks.ReadWrite.All (application), consented once by a Microsoft admin. Nothing else is read or
// written: no mail, chats, files or people's details. Errors never carry Microsoft's reply bodies or the secret.
//
// Settings (all off until PLANNER_OUT_ENABLED=true, with the owner's go):
//   PLANNER_OUT_ENABLED=true     switch the sender on
//   ENTRA_TENANT_ID              the Microsoft tenant id
//   PLANNER_CLIENT_ID            the sender app's id
//   PLANNER_CLIENT_SECRET        the sender app's secret (typed straight into the server settings)
//   PLANNER_PLAN_ID              the approved plan's id (Planner's own id, not a GUID)
//   PLANNER_SYNC_MINUTES         how often the timer runs (default 15, at least 5)
import type { PlannerGateway } from '@prima/core';

export interface PlannerGraphConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  planId: string;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Planner ids are short base64url-like strings. */
const PLANNER_ID = /^[A-Za-z0-9_-]{10,64}$/;
const GRAPH = 'https://graph.microsoft.com/v1.0';
export const PLANNER_TIMEOUT_MS = 20_000;

type Fetch = typeof fetch;

/** The sender's settings, or null when it is off or any setting is missing or malformed. */
export function plannerGraphConfiguration(env: NodeJS.ProcessEnv = process.env): PlannerGraphConfig | null {
  if (env.PLANNER_OUT_ENABLED?.trim() !== 'true') return null;
  const tenantId = env.ENTRA_TENANT_ID?.trim().toLowerCase() ?? '';
  const clientId = env.PLANNER_CLIENT_ID?.trim().toLowerCase() ?? '';
  const clientSecret = env.PLANNER_CLIENT_SECRET ?? '';
  const planId = env.PLANNER_PLAN_ID?.trim() ?? '';
  if (!GUID.test(tenantId) || !GUID.test(clientId) || !clientSecret.trim() || clientSecret.length > 4096 || !PLANNER_ID.test(planId))
    return null;
  return { tenantId, clientId, clientSecret, planId };
}

export function plannerSyncMinutes(env: NodeJS.ProcessEnv = process.env) {
  const n = Number(env.PLANNER_SYNC_MINUTES);
  return Number.isFinite(n) && n >= 5 ? Math.min(Math.floor(n), 24 * 60) : 15;
}

/** Planner wants a full date-time; Prima's due day becomes 5.30 pm Malaysia time (the end of the office day). */
export function plannerDue(due: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) return `${due}T09:30:00Z`;
  const t = Date.parse(due);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export class GraphPlannerGateway implements PlannerGateway {
  readonly mode = 'graph' as const;
  private token: { value: string; until: number } | null = null;
  constructor(
    private readonly cfg: PlannerGraphConfig,
    private readonly http: Fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  private call(url: string, init: RequestInit = {}) {
    return this.http(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(PLANNER_TIMEOUT_MS) });
  }

  private async bearer(): Promise<string> {
    if (this.token && this.token.until > this.now()) return this.token.value;
    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.cfg.clientId,
      client_secret: this.cfg.clientSecret,
      scope: 'https://graph.microsoft.com/.default',
    });
    const r = await this.call(`https://login.microsoftonline.com/${this.cfg.tenantId}/oauth2/v2.0/token`, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    if (!r.ok) throw new Error('Planner sign-in failed.');
    const j = (await r.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof j.access_token !== 'string' || !j.access_token) throw new Error('Planner sign-in failed.');
    const life = typeof j.expires_in === 'number' ? j.expires_in : 600;
    this.token = { value: j.access_token, until: this.now() + Math.max(60, life - 120) * 1000 };
    return j.access_token;
  }

  async push(t: Parameters<PlannerGateway['push']>[0]): Promise<{ taskId: string }> {
    const auth = { authorization: `Bearer ${await this.bearer()}`, 'content-type': 'application/json' };
    const title = t.title.slice(0, 255);
    const dueDateTime = plannerDue(t.dueAt);
    const percentComplete = t.done ? 100 : 0;
    if (!t.taskId) {
      const assignments =
        t.assigneeOid && GUID.test(t.assigneeOid)
          ? { [t.assigneeOid]: { '@odata.type': '#microsoft.graph.plannerAssignment', orderHint: ' !' } }
          : {};
      const r = await this.call(`${GRAPH}/planner/tasks`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ planId: this.cfg.planId, title, dueDateTime, percentComplete, assignments }),
      });
      if (!r.ok) throw new Error(`Planner did not take the new task (${r.status}).`);
      const j = (await r.json()) as { id?: unknown };
      if (typeof j.id !== 'string' || !PLANNER_ID.test(j.id)) throw new Error('Planner gave back no task id.');
      return { taskId: j.id };
    }
    if (!PLANNER_ID.test(t.taskId)) throw new Error('The Planner task id on this task is not valid.');
    const url = `${GRAPH}/planner/tasks/${encodeURIComponent(t.taskId)}`;
    // Planner needs the task's current version (etag) for an update; a task deleted in Planner is made again.
    const g = await this.call(url, { headers: auth });
    if (g.status === 404) return this.push({ ...t, taskId: null });
    if (!g.ok) throw new Error(`Planner task could not be read (${g.status}).`);
    const etag = ((await g.json()) as { '@odata.etag'?: unknown })['@odata.etag'];
    if (typeof etag !== 'string' || !etag) throw new Error('Planner gave back no version for the task.');
    const p = await this.call(url, {
      method: 'PATCH',
      headers: { ...auth, 'if-match': etag },
      body: JSON.stringify({ title, dueDateTime, percentComplete }),
    });
    if (!p.ok) throw new Error(`Planner did not take the change (${p.status}).`);
    return { taskId: t.taskId };
  }
}
