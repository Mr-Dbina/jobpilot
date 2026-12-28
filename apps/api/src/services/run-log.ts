import { EventEmitter } from 'node:events';
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import type { agentRuns } from '../db/schema.ts';
import { runSteps } from '../db/schema.ts';

export type Run = typeof agentRuns.$inferSelect;
export type RunEvent =
  | { event: 'step'; data: typeof runSteps.$inferSelect }
  | { event: 'run_status' | 'action_needed' | 'done'; data: Run };
export type StepLog = Pick<
  typeof runSteps.$inferInsert,
  'actionType' | 'detailText'
> &
  Partial<typeof runSteps.$inferInsert>;

/** Saves the steps of runs and tells the live feeds about them. */
export class RunLog {
  #db: Db;
  /** Emits a RunEvent under the run's id. */
  events = new EventEmitter().setMaxListeners(0);

  constructor(db: Db) {
    this.#db = db;
  }

  /** Also takes steps after a run has ended, such as an approval. */
  add(runId: string, entry: StepLog) {
    const last = this.#db
      .select({ number: sql<number>`coalesce(max(${runSteps.stepNumber}), 0)` })
      .from(runSteps)
      .where(eq(runSteps.runId, runId))
      .get()!;
    const data = this.#db
      .insert(runSteps)
      .values({ ...entry, runId, stepNumber: last.number + 1 })
      .returning()
      .get();
    this.emit(runId, { event: 'step', data });
    return data;
  }

  emit(runId: string, event: RunEvent) {
    this.events.emit(runId, event);
  }
}
