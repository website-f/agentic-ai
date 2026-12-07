import type { JobEmailClient, MailSetupReason } from './job-emails-client';
import { requestMailboxSetup, type SetupMarker } from './setup-request';
export type MailSetupState = {
  owner: string;
  phase: 'idle' | 'loading' | 'requesting';
  configured: boolean | null;
  pending: boolean;
  failure: boolean;
  storageBlocked: boolean;
  ticketRef: string | null;
  setupReason?: MailSetupReason;
};
/** Setup reads are not provider verification. Selected-message access stays inside an authorized job. */
export class MailConnectionSession {
  private state: MailSetupState;
  private generation = 0;
  private disposed = false;
  private controller: AbortController | null = null;
  private listeners = new Set<() => void>();
  constructor(
    private owner: string,
    private client: JobEmailClient,
    private marker: SetupMarker,
  ) {
    this.state = { owner, phase: 'idle', configured: null, pending: false, failure: false, storageBlocked: false, ticketRef: null };
  }
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  snapshot = () => this.state;
  private set(p: Partial<MailSetupState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...p };
    for (const f of this.listeners) f();
  }
  start = () => {
    this.disposed = false;
    this.readMarker();
    void this.refresh();
  };
  private readMarker() {
    try {
      const id = this.marker.get();
      if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw Error('Invalid pending marker');
      this.set({ pending: !!id, storageBlocked: false });
    } catch {
      this.set({ storageBlocked: true });
    }
  }
  refresh = async () => {
    if (this.disposed || this.state.phase === 'requesting') return;
    const g = ++this.generation;
    this.controller?.abort();
    const c = (this.controller = new AbortController());
    this.set({ phase: 'loading', configured: null, setupReason: undefined, failure: false });
    try {
      const r = await this.client.status(this.owner, c.signal);
      if (!this.disposed && g === this.generation)
        this.set({
          phase: 'idle',
          configured: r.configured,
          setupReason: r.setupReason,
          ticketRef: r.setupRequest === undefined ? this.state.ticketRef : (r.setupRequest?.ticketRef ?? null),
        });
    } catch {
      if (!this.disposed && g === this.generation) this.set({ phase: 'idle', configured: null, failure: true });
    }
  };
  cancelRead = () => {
    if (this.state.phase !== 'loading') return;
    this.generation++;
    this.controller?.abort();
    this.set({ phase: 'idle', configured: null });
  };
  request = async () => {
    if (
      this.disposed ||
      this.state.phase !== 'idle' ||
      this.state.storageBlocked ||
      (this.state.ticketRef && !this.state.pending) ||
      this.state.configured === null ||
      (this.state.configured && !this.state.pending)
    )
      return;
    const g = ++this.generation;
    this.set({ phase: 'requesting', failure: false });
    try {
      const guarded = {
        ...this.client,
        setup: async (...a: Parameters<JobEmailClient['setup']>) => {
          if (this.disposed || g !== this.generation) throw Error('Screen changed before submission');
          return this.client.setup(...a);
        },
      };
      const r = await requestMailboxSetup(guarded, this.owner, this.marker);
      if (!this.disposed && g === this.generation) {
        this.set({ phase: 'idle', ticketRef: r.ticketRef });
        this.readMarker();
      }
    } catch {
      if (!this.disposed && g === this.generation) {
        this.set({ phase: 'idle', failure: true });
        this.readMarker();
      }
    }
  };
  dispose = () => {
    this.disposed = true;
    this.generation++;
    this.controller?.abort();
    this.listeners.clear();
  };
}
