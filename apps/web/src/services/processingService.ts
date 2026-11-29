import { api } from '../lib/api';
import type { BackgroundTaskRun } from '../types';

export function listTaskRuns(
  query: { taskType?: string; applicationId?: string } = {},
  signal?: AbortSignal,
): Promise<{ runs: BackgroundTaskRun[]; nextCursor?: string }> {
  return api.listTaskRuns({ query }, { signal });
}

export function runTaskNow(taskType: string, applicationId: string): Promise<{ triggered: boolean }> {
  return api.runTask({ body: { taskType, applicationId } });
}
