import type { ConnectionsClient, ConnectionRequestPreview, ConnectionRequestReceipt } from '../../api/connections';
type Receipt = ConnectionRequestReceipt;
type Marker = { get(): string | null; set(id: string): void; remove(): void; claim<T>(fn: () => Promise<T>): Promise<T> };
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
function receipt(v: unknown): v is Omit<Receipt, 'serviceId' | 'userId'> {
  if (!v || typeof v !== 'object') return false;
  const x = v as Receipt;
  return (
    uuid(x.requestId) &&
    text(x.id, 100) &&
    text(x.reference, 80) &&
    text(x.status, 40) &&
    text(x.at, 40) &&
    Number.isFinite(Date.parse(x.at))
  );
}
export class SharePointSetupSession {
  private s: {
    url: string;
    preview: ConnectionRequestPreview | null;
    receipt: Receipt | null;
    requests: Omit<Receipt, 'serviceId' | 'userId'>[];
    busy: boolean;
    uncertain: boolean;
    pending: string | null;
    message: string;
  } = { url: '', preview: null, receipt: null, requests: [], busy: false, uncertain: false, pending: null, message: '' };
  private generation = 0;
  private active = true;
  private controller: AbortController | null = null;
  private listeners = new Set<() => void>();
  constructor(
    private client: ConnectionsClient,
    readonly userId: string,
    private marker: Marker,
    private newId: () => string = () => crypto.randomUUID(),
  ) {
    try {
      const id = marker.get();
      if (id) {
        if (!uuid(id)) throw Error();
        this.s = {
          ...this.s,
          pending: id,
          uncertain: true,
          message: 'A previous setup request needs reconciliation. Check my requests before submitting another.',
        };
      }
    } catch {
      this.s.uncertain = true;
      this.s.message = 'Request recovery storage is unavailable. No setup request will be submitted until it works.';
    }
  }
  start() {
    this.active = true;
    try {
      const id = this.marker.get();
      if (id) {
        if (!uuid(id)) throw Error();
        this.patch({ pending: id, uncertain: true, message: 'A previous setup request needs reconciliation. Check my requests.' });
      }
    } catch {
      this.patch({ uncertain: true, message: 'Request recovery storage unavailable.' });
    }
  }
  getSnapshot = () => this.s;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private patch(s: Partial<typeof this.s>) {
    this.s = { ...this.s, ...s };
    this.listeners.forEach((f) => f());
  }
  private async run(fn: (signal: AbortSignal) => Promise<() => void | Promise<void>>, write = false) {
    if (!this.active || this.s.busy) return;
    const gen = ++this.generation,
      c = new AbortController();
    this.controller = c;
    this.patch({ busy: true, message: '' });
    try {
      const apply = await fn(c.signal);
      if (this.active && gen === this.generation && !c.signal.aborted) await apply();
    } catch {
      if (this.active && gen === this.generation)
        this.patch({
          uncertain: write || this.s.uncertain,
          message: write
            ? 'Request outcome unknown. Check my requests; do not blindly submit again. Access was not granted.'
            : 'The link or response could not be verified. Check your sign-in or ask IT.',
        });
    } finally {
      if (this.active && gen === this.generation) {
        this.controller = null;
        this.patch({ busy: false });
      }
    }
  }
  edit(url: string) {
    if (!this.active || this.s.busy || this.s.uncertain || this.s.receipt) return;
    this.patch({ url, preview: null, pending: null, message: '' });
  }
  async preview() {
    if (this.s.uncertain || this.s.receipt || !this.s.url.trim()) return;
    const url = this.s.url.trim();
    await this.run(async (signal) => {
      const r = await this.client.sharePointRequestPreview(url, signal);
      if (
        r.serviceId !== 'sharepoint' ||
        r.userId !== this.userId ||
        r.status !== 'RequestPreview' ||
        !['site', 'library'].includes(r.kind) ||
        !text(r.canonicalUrl, 750) ||
        !text(r.host, 100)
      )
        throw Error();
      const u = new URL(r.canonicalUrl);
      if (
        u.protocol !== 'https:' ||
        u.hostname !== r.host ||
        !/^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.sharepoint\.com\/(sites|teams)\//.test(r.canonicalUrl) ||
        u.search ||
        u.hash ||
        u.username ||
        u.password ||
        u.port
      )
        throw Error();
      return () => this.patch({ preview: r, pending: null });
    });
  }
  async submit() {
    if (!this.active || this.s.busy || this.s.uncertain || this.s.receipt || !this.s.preview) return;
    try {
      await this.marker.claim(async () => {
        if (!this.active || this.s.busy || this.s.uncertain || !this.s.preview) return;
        const old = this.marker.get();
        if (old) {
          if (!uuid(old)) throw Error();
          this.patch({ pending: old, uncertain: true, message: 'A pending request already exists. Check my requests.' });
          return;
        }
        const id = this.newId();
        if (!uuid(id)) throw Error();
        this.marker.set(id);
        if (this.marker.get() !== id) throw Error();
        const url = this.s.preview.canonicalUrl;
        this.patch({ pending: id });
        await this.run(async (signal) => {
          const r = await this.client.sharePointRequest(url, id, this.userId, signal);
          if (r.serviceId !== 'sharepoint' || r.userId !== this.userId || r.requestId !== id || !receipt(r)) throw Error();
          return () => this.confirm(r, true);
        }, true);
      });
    } catch {
      this.patch({ message: 'Recovery storage or another-tab claim is unavailable. No new request submitted.' });
    }
  }

  private async confirm(r: Receipt, held = false) {
    const finish = async () => {
      if (!this.active) return;
      const current = this.marker.get();
      if (current && current !== r.requestId) {
        if (!uuid(current)) throw Error();
        this.patch({
          pending: current,
          receipt: null,
          uncertain: true,
          preview: null,
          message: 'A newer request needs reconciliation. Its recovery identity was preserved.',
        });
        return;
      }
      if (current === r.requestId) this.marker.remove();
      this.patch({ receipt: r, uncertain: false, preview: null, message: 'Saved as an IT request, not a connected site.' });
    };
    if (held) await finish();
    else await this.marker.claim(finish);
  }

  async refresh() {
    await this.run(async (signal) => {
      const saved = this.marker.get();
      if (saved && !uuid(saved)) throw Error();
      const r = await this.client.sharePointRequests(signal);
      if (
        r.serviceId !== 'sharepoint' ||
        r.userId !== this.userId ||
        !Array.isArray(r.requests) ||
        r.requests.length > 50 ||
        !r.requests.every(receipt)
      )
        throw Error();
      return async () => {
        this.patch({
          requests: r.requests,
          ...(saved ? { pending: saved } : {}),
          ...(!saved && !this.s.pending ? { uncertain: false } : {}),
        });
        const found = r.requests.find((x) => x.requestId === this.s.pending);
        if (found) await this.confirm({ ...found, serviceId: 'sharepoint', userId: this.userId });
        else if (this.s.pending)
          this.patch({
            uncertain: true,
            message: 'No matching receipt is visible yet. Preserve the request identity and ask IT; do not submit another.',
          });
      };
    });
  }
  another() {
    if (this.s.busy || this.s.uncertain || !this.s.receipt) return;
    this.patch({ url: '', preview: null, receipt: null, pending: null, message: '' });
  }
  dispose() {
    this.active = false;
    this.generation++;
    this.controller?.abort();
    this.s = { url: '', preview: null, receipt: null, requests: [], busy: false, uncertain: false, pending: null, message: '' };
  }
}
/** Non-sensitive recovery identity only. No URL, token or resource metadata is persisted. */
export function setupMarker(userId: string): Marker {
  const key = 'prima:sharepoint-setup:' + encodeURIComponent(userId);
  return {
    get: () => localStorage.getItem(key),
    set: (id) => localStorage.setItem(key, id),
    remove: () => localStorage.removeItem(key),
    claim: (fn) => {
      if (!navigator.locks) throw Error('Safe cross-tab claim unavailable');
      return navigator.locks.request(key, { ifAvailable: true }, (lock) => {
        if (!lock) throw Error('Request in another tab');
        return fn();
      });
    },
  };
}
