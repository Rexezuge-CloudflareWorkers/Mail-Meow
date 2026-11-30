import { createMemoryD1 } from '@rexezuge/testing';
import { DEFAULT_PRUNE_BATCH_SIZE, DEFAULT_PRUNE_MAX_BATCHES } from '@rexezuge/runtime';
import type { ExecutionContextLike, ScheduledControllerLike } from '@rexezuge/runtime';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BackgroundTaskRunPruningTask } from '@mail-meow/background/scheduled';

/**
 * The retention task over the kit's `AbstractPruningTask` and a recording D1: the
 * SQL each batch prepares, the cutoff it binds and where the run stops.
 */
const event: ScheduledControllerLike = { cron: '*/10 * * * *', scheduledTime: 0, noRetry: () => {} };
const ctx: ExecutionContextLike = { waitUntil: () => {}, passThroughOnException: () => {} };

function sessionDb(): { DB: D1Database; db: ReturnType<typeof createMemoryD1> } {
  const db = createMemoryD1();
  return { DB: Object.assign(db.asD1<D1Database>(), { withSession: () => db.asD1() }), db };
}

describe('BackgroundTaskRunPruningTask', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_800_000_000_000);
  });

  it('deletes only finished runs older than the retention window, in one bounded batch', async () => {
    const { DB, db } = sessionDb();
    db.when('DELETE FROM background_task_runs', { changes: 3 });

    await new BackgroundTaskRunPruningTask().handle(event, { DB, BACKGROUND_TASK_RUN_RETENTION_DAYS: '7' }, ctx);

    const calls = db.callsMatching('DELETE FROM background_task_runs');
    expect(calls).toHaveLength(1);
    expect(calls[0].params).toEqual([1_800_000_000 - 7 * 86_400, DEFAULT_PRUNE_BATCH_SIZE]);
    // A stuck run is the evidence an operator needs: it is never pruned on age alone.
    expect(calls[0].sql).toContain("status != 'running'");
  });

  it('stops at the batch cap when the backlog never drains', async () => {
    const { DB, db } = sessionDb();
    db.when('DELETE FROM background_task_runs', { changes: DEFAULT_PRUNE_BATCH_SIZE });

    await new BackgroundTaskRunPruningTask().handle(event, { DB }, ctx);

    expect(db.callsMatching('DELETE FROM background_task_runs')).toHaveLength(DEFAULT_PRUNE_MAX_BATCHES);
  });

  it('defaults to a 30-day window', async () => {
    const { DB, db } = sessionDb();
    db.when('DELETE FROM background_task_runs', { changes: 0 });

    await new BackgroundTaskRunPruningTask().handle(event, { DB }, ctx);

    expect(db.callsMatching('DELETE FROM background_task_runs')[0].params[0]).toBe(1_800_000_000 - 30 * 86_400);
  });
});
