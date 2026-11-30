import { BackgroundTaskRunDAO as KitBackgroundTaskRunDAO } from '@rexezuge/d1';
import type { BackgroundTaskRunList, BackgroundTaskRunRow, ListTaskRunsOptions as KitListTaskRunsOptions } from '@rexezuge/d1';
import { CursorCodec } from '@rexezuge/shared';
import type { AccountIdentity } from '@mail-meow/shared/model';

interface ListTaskRunsOptions extends KitListTaskRunsOptions {
  latestPerType?: boolean;
}

/**
 * Cron task-run history, as an operator reads it through
 * `GET /user/processing/task-runs`.
 *
 * The kit's run history (`startRun` / `succeedRun` / `failRun` / `skipRun`,
 * `getById`, `deleteOlderThan`) plus the one query that is this app's: the
 * ownership-scoped listing, which joins through `connected_applications`.
 *
 * ## Ownership comes from the application, not the run
 *
 * A run has no owner of its own; it inherits one through
 * `INNER JOIN connected_applications`. That is the right shape — a run is a fact
 * about an application, and an application with no owner cannot be listed by
 * anyone — but it is why the `ca` alias is qualified everywhere. An unqualified
 * `user_id` in a two-table query is resolved by SQLite against the first table
 * in the `FROM`, which is `btr`, and `btr` has no such column.
 *
 * ## Retention, and why `running` is excluded from the prune
 *
 * The kit's `deleteOlderThan` never deletes a `running` row. A run that is old
 * *because it is stuck* is precisely the row an operator needs to see; deleting
 * it on age alone would erase the evidence and report the task as clean.
 *
 * The table keeps its `application_id REFERENCES connected_applications ON DELETE
 * CASCADE` clause from `0008_background_task_runs.sql`; the kit's schema omits the
 * clause but its columns and indexes are identical, so no migration is needed.
 */
class BackgroundTaskRunDAO extends KitBackgroundTaskRunDAO {
  /**
   * One page of a caller's task-run history.
   *
   * A run is visible to whoever owns its application. Matching on the
   * application owner's *id* is what keeps task-run history visible across an
   * address change; the address clause is the fallback for applications whose
   * `user_id` backfill could not resolve them, and must not be dropped.
   */
  public async listForUser(user: AccountIdentity, options: ListTaskRunsOptions = {}): Promise<BackgroundTaskRunList> {
    const limit = Math.min(Math.max(options.limit ?? 25, 1), 50);
    const conditions: string[] = [user.id ? '(ca.user_id = ? OR (ca.user_id IS NULL AND ca.user_email = ?))' : 'ca.user_email = ?'];
    const bindings: Array<string | number | null> = user.id ? [user.id, user.anchorEmail] : [user.anchorEmail];

    if (options.taskType) {
      conditions.push('btr.task_type = ?');
      bindings.push(options.taskType);
    }
    if (options.applicationId) {
      conditions.push('btr.application_id = ?');
      bindings.push(options.applicationId);
    }
    if (options.status) {
      conditions.push('btr.status = ?');
      bindings.push(options.status);
    }

    // The window function returns one row per task type, so it cannot be
    // paginated: there is no cursor to resume from, because there is no second
    // page. That is why `nextCursor` is left undefined on this branch rather
    // than derived — a cursor pointing at a page that does not exist is how a
    // client loops forever.
    if (options.latestPerType && !options.taskType) {
      const rows = await this.all<BackgroundTaskRunRow>(
        `SELECT run_id, task_type, application_id, status,
                items_processed, items_failed, summary, details,
                error_message, started_at, completed_at, created_at
         FROM (
           SELECT btr.run_id, btr.task_type, btr.application_id, btr.status,
                  btr.items_processed, btr.items_failed, btr.summary, btr.details,
                  btr.error_message, btr.started_at, btr.completed_at, btr.created_at,
                  ROW_NUMBER() OVER (
                    PARTITION BY btr.task_type
                    ORDER BY btr.started_at DESC, btr.run_id DESC
                  ) AS rn
           FROM background_task_runs btr
           INNER JOIN connected_applications ca ON ca.application_id = btr.application_id
           WHERE ${conditions.join(' AND ')}
         )
         WHERE rn = 1
         ORDER BY started_at DESC, run_id DESC`,
        bindings,
      );

      return {
        runs: rows.map((r) => BackgroundTaskRunDAO.toRun(r)),
        nextCursor: undefined,
      };
    }

    // Keyset pagination on `(started_at, run_id)` rather than an offset. An
    // offset would re-count rows that a concurrent prune deleted, so page 2
    // would silently skip a run; a keyset cannot. `run_id` is the tiebreak
    // because `started_at` is a whole second and two runs can share one.
    const cursor = BackgroundTaskRunDAO.parseListCursor(options.cursor);
    if (cursor) {
      conditions.push('(btr.started_at < ? OR (btr.started_at = ? AND btr.run_id < ?))');
      bindings.push(cursor.startedAt, cursor.startedAt, cursor.runId);
    }

    const rows = await this.all<BackgroundTaskRunRow>(
      `SELECT btr.run_id, btr.task_type, btr.application_id, btr.status,
              btr.items_processed, btr.items_failed, btr.summary, btr.details,
              btr.error_message, btr.started_at, btr.completed_at, btr.created_at
       FROM background_task_runs btr
       INNER JOIN connected_applications ca ON ca.application_id = btr.application_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY btr.started_at DESC, btr.run_id DESC
       LIMIT ?`,
      [...bindings, limit + 1],
    );

    const pageRows = rows.slice(0, limit);
    return {
      runs: pageRows.map((r) => BackgroundTaskRunDAO.toRun(r)),
      nextCursor:
        rows.length > limit ? BackgroundTaskRunDAO.encodeListCursor(pageRows.at(-1)!.started_at, pageRows.at(-1)!.run_id) : undefined,
    };
  }

  private static encodeListCursor(startedAt: number, runId: string): string {
    return CursorCodec.encode({ startedAt, runId });
  }

  /**
   * A malformed cursor is "start from the beginning", not an error.
   *
   * `CursorCodec.decode` already swallows the parse failure and returns
   * `undefined`; the shape check below is the second half. A cursor whose
   * `startedAt` is not a number would otherwise bind `undefined` into the
   * comparison and silently filter the result set to nothing.
   */
  private static parseListCursor(cursor: string | undefined): { startedAt: number; runId: string } | undefined {
    const parsed = CursorCodec.decode<{ startedAt?: unknown; runId?: unknown }>(cursor);
    if (!parsed || typeof parsed.startedAt !== 'number' || typeof parsed.runId !== 'string') return undefined;
    return { startedAt: parsed.startedAt, runId: parsed.runId };
  }
}

export { BackgroundTaskRunDAO };
export type { ListTaskRunsOptions };
