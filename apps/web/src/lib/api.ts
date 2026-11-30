import { createApiClient, createContractClient } from '@rexezuge/web';
import type { ApiClient, FetchFn } from '@rexezuge/web';
import { userContract } from '@mail-meow/contracts';

/**
 * Same-origin API, typed by the contract. Every endpoint the SPA calls lives under
 * `/user`, so relative paths keep the Access session and the browser sends the
 * `Origin` header the worker's CSRF guard requires on a mutation. The kit client
 * also round-trips the `x-d1-bookmark` header, which is what gives the SPA
 * read-your-writes.
 *
 * The client is built over a `fetch` passed in, so a test drives it with a fake
 * transport. The arrow in `appClient` defers the global lookup to call time, so a
 * test that stubs `globalThis.fetch` after import still intercepts every request.
 */
export function createClient(fetchFn: FetchFn): {
  apiClient: ApiClient;
  api: ReturnType<typeof createContractClient<typeof userContract>>;
} {
  const apiClient = createApiClient(fetchFn, { credentials: 'same-origin' });
  return { apiClient, api: createContractClient(userContract, { apiClient }) };
}

export const { apiClient, api } = createClient((input, init) => fetch(input, init));
