/**
 * P204: the part of Prima's API client these screens use, for the Agentic hub. Prima is reached through the office
 * (/api/prima/api/..., signed for the person: routers/prima.py), so it answers with the person's own Prima rights.
 * The hub only reads from Prima: posts, roles and people are changed in Prima.
 */
export class ApiError extends Error {
  findings: { level: 'block' | 'warn'; code: string; message: string }[];
  status: number;
  constructor(message: string, status = 0, findings: ApiError['findings'] = []) {
    super(message);
    this.status = status;
    this.findings = findings;
  }
}

async function prima<T>(path: string): Promise<T> {
  const res = await fetch(`/api/prima/api${path}`, { credentials: 'same-origin', headers: { accept: 'application/json' } });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const b = (body ?? {}) as { message?: string; error?: { message?: string } };
    throw new ApiError(b.error?.message || b.message || `Prima could not answer (${res.status}).`, res.status);
  }
  return body as T;
}

export const api = {
  mode: 'server' as const,
  /** Prima's staff posts and who holds each (read only here). */
  orgPosts: () => prima<unknown>('/org/posts'),
};

export type Me = { id: string; name: string };
