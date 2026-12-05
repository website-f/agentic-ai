// Prima to Microsoft Planner on a timer (plan step 7; Fauzan, 2 Dec 2026, card "Build now, switch on in January").
// Every PLANNER_SYNC_MINUTES (default 15) the Planner system sign-in (u-planner-sync, or PLANNER_FEED_USER_ID) sends
// the work tasks waiting for Planner, the same as IT pressing "Send to Planner". Off unless PLANNER_OUT_ENABLED=true
// with every setting in planner-graph.ts; with it off the timer does not start and nothing leaves Prima.
import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Db } from './db';
import { plannerGraphConfiguration, plannerSyncMinutes } from './planner-graph';

const userId = () => process.env.PLANNER_FEED_USER_ID?.trim() || 'u-planner-sync';

export async function runPlannerSync(db: Db, clock?: () => string) {
  return db.asUser(userId(), (svc, u) => svc.plannerSync(u), clock);
}

@Injectable()
export class PlannerSyncRunner implements OnModuleInit, OnModuleDestroy {
  private timers: NodeJS.Timeout[] = [];
  private busy = false;
  constructor(private db: Db) {}
  onModuleInit() {
    if (!plannerGraphConfiguration(process.env)) return;
    const tick = () => {
      if (this.busy) return;
      this.busy = true;
      void runPlannerSync(this.db)
        .catch((e: unknown) => console.error(`Planner sync: ${e instanceof Error ? e.message : 'failed'}`))
        .finally(() => (this.busy = false));
    };
    const first = setTimeout(tick, 2 * 60_000);
    const every = setInterval(tick, plannerSyncMinutes(process.env) * 60_000);
    first.unref();
    every.unref();
    this.timers.push(first, every);
  }
  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
  }
}
