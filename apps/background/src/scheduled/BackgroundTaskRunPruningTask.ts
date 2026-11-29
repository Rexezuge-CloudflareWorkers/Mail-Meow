import { AbstractPruningTask } from '@rexezuge/runtime';
import type { PruningTarget } from '@rexezuge/runtime';
import { BackgroundTaskRunDAO } from '@mail-meow/backend-data/dao';
import { createD1SessionEnv } from '@mail-meow/backend-runtime/base';
import { AppConfigReader } from '@mail-meow/backend-runtime/config';

/**
 * Prunes the task-run history once a finished run is older than the retention
 * window. The kit's `BackgroundTaskRunDAO.deleteOlderThan` never deletes a
 * `running` row, so a stuck run stays visible.
 */
class BackgroundTaskRunPruningTask extends AbstractPruningTask<BackgroundTaskRunPruningTaskEnv> {
  protected retentionDays(env: BackgroundTaskRunPruningTaskEnv): number {
    return AppConfigReader.fromEnv(env).backgroundTaskRunRetentionDays;
  }

  protected createTarget(env: BackgroundTaskRunPruningTaskEnv): PruningTarget {
    return new BackgroundTaskRunDAO(createD1SessionEnv(env).DB);
  }
}

interface BackgroundTaskRunPruningTaskEnv {
  DB: D1Database;
  BACKGROUND_TASK_RUN_RETENTION_DAYS?: string;
}

export { BackgroundTaskRunPruningTask };
