import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `CronTasksWorker` over the kit's `CronTasksDurableObject`: the `already_running`
 * guard and its expiry, and the failure verdict.
 *
 * The task registry is mocked down to controlled tasks, so "a run that never
 * settles" is literal: the first run's task returns a promise nothing resolves.
 * The clock is faked (Date only) so a run's age is set, not waited for.
 */
const { handle, phaseTwoHandle } = vi.hoisted(() => ({ handle: vi.fn(), phaseTwoHandle: vi.fn() }));

vi.mock('@mail-meow/background/scheduled/TaskRegistry', async () => {
  const { TaskRegistry } = await import('@rexezuge/runtime');
  return {
    // Phase 1 carries the one controlled task; phase 2 records whether it ran.
    createTaskRegistry: () => new TaskRegistry().register(1, { handle } as never).register(2, { handle: phaseTwoHandle } as never),
  };
});

import { DEFAULT_MAX_RUN_AGE_MS as MAX_RUN_AGE_MS } from '@rexezuge/runtime';
import { CronTasksWorker } from '@mail-meow/background/CronTasksWorker';

const START = 1_778_200_000_000;

function createWorker(): CronTasksWorker {
  return new CronTasksWorker({ waitUntil: vi.fn() } as unknown as DurableObjectState, {} as never);
}

function runRequest(): Request {
  return new Request('https://cron-tasks.invalid/run', {
    method: 'POST',
    body: JSON.stringify({ cron: '*/10 * * * *', scheduledTime: START }),
  });
}

/**
Starts a run whose task never settles, and lets it reach the task.
*/
async function startWedgedRun(worker: CronTasksWorker): Promise<void> {
  handle.mockReturnValueOnce(new Promise<void>(() => {}));
  void worker.fetch(runRequest());
  await vi.waitFor(() => expect(handle).toHaveBeenCalledOnce());
}

describe('CronTasksWorker run guard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START);
    handle.mockReset().mockResolvedValue(undefined);
    phaseTwoHandle.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('completes a run and releases the guard', async () => {
    const worker = createWorker();
    const first: Response = await worker.fetch(runRequest());
    const second: Response = await worker.fetch(runRequest());

    await expect(first.json()).resolves.toEqual({ status: 'completed' });
    await expect(second.json()).resolves.toEqual({ status: 'completed' });
    expect(handle).toHaveBeenCalledTimes(2);
  });

  it('answers already_running while a run younger than the maximum age is in flight', async () => {
    const worker = createWorker();
    await startWedgedRun(worker);

    vi.setSystemTime(START + MAX_RUN_AGE_MS - 1);
    const response: Response = await worker.fetch(runRequest());

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ status: 'already_running' });
    expect(handle).toHaveBeenCalledOnce();
  });

  it('expires a wedged run older than the maximum age and starts a new one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const worker = createWorker();
    await startWedgedRun(worker);

    vi.setSystemTime(START + MAX_RUN_AGE_MS);
    const response: Response = await worker.fetch(runRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: 'completed' });
    expect(handle).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith('[WARN] [CronTasks]', expect.stringContaining('Expiring a cron run'), {
      ageMs: MAX_RUN_AGE_MS,
      maxAgeMs: MAX_RUN_AGE_MS,
    });

    // The replacement released the guard on settle; the wedged run, which still
    // has not settled, does not hold it either.
    const next: Response = await worker.fetch(runRequest());
    await expect(next.json()).resolves.toEqual({ status: 'completed' });
  });

  it('keeps the later phase running behind a failed task, then reports the run as failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    handle.mockRejectedValueOnce(new Error('Authorization: Bearer super-secret-token'));
    const worker = createWorker();

    const response: Response = await worker.fetch(runRequest());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ status: 'failed' });
    expect(phaseTwoHandle).toHaveBeenCalledOnce();
    // The failure is reported by count, never by the caught value.
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('super-secret-token');
  });

  it('answers 404 off /run and 405 for a non-POST', async () => {
    const worker = createWorker();
    expect((await worker.fetch(new Request('https://cron-tasks.invalid/other', { method: 'POST' }))).status).toBe(404);
    const wrongMethod: Response = await worker.fetch(new Request('https://cron-tasks.invalid/run'));
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('Allow')).toBe('POST');
  });
});
