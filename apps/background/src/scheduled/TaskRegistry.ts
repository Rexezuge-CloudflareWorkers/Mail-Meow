import { TaskRegistry } from '@rexezuge/runtime';
import { BackgroundTaskRunPruningTask } from './BackgroundTaskRunPruningTask';
import { OAuth2AccessTokenRefreshTask } from './OAuth2AccessTokenRefreshTask';

/**
 * Mail-Meow's cron table: keep OAuth2 access tokens fresh (phase 1), then prune
 * the task-run history (phase 2) so the prune never races a refresh's own record.
 *
 * A fresh registry per run, because `IScheduledTask` captures the invocation's
 * `env` on the instance so its run-recorder factory can reach the `DB` binding:
 * a module-level instance would carry one run's `env` into the next. The kit's
 * `TaskRegistry` keeps registration order within a phase and runs phases in
 * ascending order, so a third phase added here cannot be silently skipped.
 */
function createTaskRegistry(): TaskRegistry {
  return new TaskRegistry().register(1, new OAuth2AccessTokenRefreshTask()).register(2, new BackgroundTaskRunPruningTask());
}

export { createTaskRegistry };
