import { describe, expect, it, vi } from 'vitest';
import { createClient } from '~/lib/api';

/**
 * The SPA's client is the contract client over a fake transport: these pin the
 * requests it sends (path, method, JSON body, query) and how an error body reads.
 */
function transport(response: Response) {
  const fetchFn = vi.fn().mockResolvedValue(response);
  return { fetchFn, ...createClient(fetchFn) };
}

const json = (body: unknown, init: ResponseInit = {}): Response =>
  Response.json(body, { status: 200, headers: { 'content-type': 'application/json' }, ...init });

const APP_ID = '123e4567-e89b-42d3-a456-426614174000';

describe('SPA API client', () => {
  it('lists applications from /user/applications over a same-origin transport', async () => {
    const { api, fetchFn } = transport(json({ applications: [] }));
    await expect(api.listApplications()).resolves.toEqual({ applications: [] });
    expect(fetchFn.mock.calls[0][0]).toBe('/user/applications');
    expect(fetchFn.mock.calls[0][1]).toMatchObject({ method: 'GET', credentials: 'same-origin' });
  });

  it('sends a DELETE as a JSON body, the shape the worker validates', async () => {
    const { api, fetchFn } = transport(json({ success: true }));
    await api.deleteApplication({ body: { applicationId: APP_ID } });
    expect(fetchFn.mock.calls[0][0]).toBe('/user/application');
    expect(fetchFn.mock.calls[0][1]).toMatchObject({ method: 'DELETE', body: `{"applicationId":"${APP_ID}"}` });
  });

  it('sends a query as a query string', async () => {
    const { api, fetchFn } = transport(json({ apiKeys: [] }));
    await api.listApiKeys({ query: { applicationId: APP_ID } });
    expect(fetchFn.mock.calls[0][0]).toBe(`/user/application/api-keys?applicationId=${APP_ID}`);
  });

  it('surfaces the server envelope message on failure', async () => {
    const { api } = transport(json({ Exception: { Type: 'BadRequest', Message: 'bad input' } }, { status: 400 }));
    await expect(api.listApplications()).rejects.toThrow('bad input');
  });

  it('echoes the D1 bookmark the server sent on the next request, newest first', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce(json({ applications: [] }, { headers: { 'content-type': 'application/json', 'x-d1-bookmark': 'bm-1' } }))
      .mockResolvedValueOnce(json({ applications: [] }));
    const { api } = createClient(fetchFn);

    await api.listApplications();
    await api.listApplications();

    expect(new Headers(fetchFn.mock.calls[1][1].headers).get('x-d1-bookmark')).toBe('bm-1');
  });

  it('reads the current user through the shared transport', async () => {
    const { apiClient, fetchFn } = transport(json({ email: 'a@example.com' }));
    await expect(apiClient.get('/user/me')).resolves.toEqual({ email: 'a@example.com' });
    expect(fetchFn.mock.calls[0][0]).toBe('/user/me');
  });
});
