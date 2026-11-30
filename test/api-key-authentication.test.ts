import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UnauthorizedError } from '@rexezuge/errors';

const hoisted = vi.hoisted(() => ({ resolveKey: vi.fn() }));

vi.mock('@mail-meow/backend-services/composition', () => ({
  Tokens: { ApiKeyService: Symbol('ApiKeyService') },
  createRequestScope: () => ({ get: () => ({ resolveKey: hoisted.resolveKey }) }),
}));

import { apiKeyAuthentication } from '../apps/api/src/middleware/apiKeyAuthentication';

const APPLICATION = { applicationId: 'app-1', userEmail: 'owner@example.com' };

/** A minimal Hono context: the middleware only reads the path key and writes variables. */
function run(apiKey: string): { vars: Map<string, unknown>; next: ReturnType<typeof vi.fn>; result: Promise<unknown> } {
  const vars = new Map<string, unknown>();
  const next = vi.fn().mockResolvedValue(undefined);
  const context = { env: {}, req: { param: () => apiKey }, set: (key: string, value: unknown) => vars.set(key, value) };
  const middleware = apiKeyAuthentication() as unknown as (c: unknown, next: () => Promise<void>) => Promise<void>;
  const result = (async (): Promise<unknown> => {
    try {
      await middleware(context, next);
      return null;
    } catch (error: unknown) {
      return error;
    }
  })();
  return { vars, next, result };
}

describe('apiKeyAuthentication', () => {
  beforeEach(() => {
    hoisted.resolveKey.mockReset();
  });

  it('publishes the key id and application, and invents no user for the key', async () => {
    hoisted.resolveKey.mockResolvedValue({ application: APPLICATION, apiKeyId: 'key-1' });
    const { vars, next, result } = run('mm_good');
    await result;
    expect(hoisted.resolveKey).toHaveBeenCalledWith('mm_good');
    expect(Object.fromEntries(vars)).toEqual({
      ResolvedApplication: APPLICATION,
      AuthenticatedKeyId: 'key-1',
      AuthenticatedApplicationId: 'app-1',
    });
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('rejects, publishes nothing and never continues when the key does not resolve', async () => {
    hoisted.resolveKey.mockRejectedValue(new UnauthorizedError('The API key is invalid or expired.'));
    const { vars, next, result } = run('mm_bad');
    const failure = await result;
    expect(failure instanceof UnauthorizedError).toBe(true);
    expect((failure as Error).message).toBe('The API key is invalid or expired.');
    expect(vars.size).toBe(0);
    expect(next).not.toHaveBeenCalled();
  });
});
