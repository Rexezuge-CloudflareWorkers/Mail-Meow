import { CronTasksDurableObject } from '@rexezuge/runtime';
import type { TaskRegistry as KitTaskRegistry } from '@rexezuge/runtime';
import { createTaskRegistry } from './scheduled/TaskRegistry';

/**
 * The cron Durable Object (`CRON_TASKS`, instance `global`).
 *
 * Single-flight, the `already_running` answer, the 15-minute run-age expiry (a
 * wedged run is abandoned, so the cron cannot stall forever) and the
 * phases-in-order, tasks-settled-together loop are the kit's
 * `CronTasksDurableObject`. This class only names the registry. The kit's
 * unhandled-error report is already redacted (the error's class name and code,
 * never the message or the value), which is the rule this Worker needs because
 * a cron task runs against sealed provider credentials.
 */
class CronTasksWorker extends CronTasksDurableObject<Env> {
  protected createRegistry(): KitTaskRegistry {
    return createTaskRegistry();
  }
}

export { CronTasksWorker };
