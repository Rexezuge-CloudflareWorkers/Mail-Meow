import { accessJwksFetch, createMemoryD1, forgeAccessJwt, resetRateLimitForTests } from '@rexezuge/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailMeowWorker } from '@/workers/MailMeowWorker';
import type { AccountIdentity } from '@mail-meow/shared/model';

/**
 * The deployed worker (`MailMeowWorker`) end to end through `createApiApp`, with
 * real RS256-signed Access tokens and the services behind the routes mocked.
 *
 * What this pins is the HTTP boundary: Access authentication, the CSRF and content
 * guards on `/user/*` (a mutation with no `Origin` is rejected), the body ceiling,
 * contract validation and error mapping, and that the delivery endpoints and the
 * OAuth2 callback, which are not browser calls, still work with no `Origin` and no
 * Access session.
 */

const hoisted = vi.hoisted(() => ({
  resolveApplication: vi.fn(),
  upsertUser: vi.fn(),
  getPreferredLanguage: vi.fn(),
  getCurrentUserSummary: vi.fn(),
  updatePreferredLanguage: vi.fn(),
  createApplication: vi.fn(),
  listApplications: vi.fn(),
  updateApplication: vi.fn(),
  deleteApplication: vi.fn(),
  listApiKeys: vi.fn(),
  createApiKey: vi.fn(),
  deleteApiKey: vi.fn(),
  createAuthorization: vi.fn(),
  completeCallback: vi.fn(),
  listTaskRuns: vi.fn(),
  triggerTask: vi.fn(),
  sendEmailForApplication: vi.fn(),
  publishForApplication: vi.fn(),
}));

/**
 * The composition root is replaced wholesale: route tests care about routing,
 * validation, and response shaping, not about DAO wiring (covered by the service
 * and DAO suites). Asserting that `ApiKeyService` is reached at all is the
 * interaction that matters here.
 *
 * The double is container-shaped — `get(token)` rather than properties — because
 * that is what the routes now call. Switching on the token keeps the values
 * distinct without reproducing the real graph, and `throw` on an unknown token is
 * the useful part: a route resolving something the double does not list fails
 * loudly instead of getting `undefined`.
 *
 * `Tokens` is passed through from `importOriginal` so the symbols the routes
 * import are the ones the real registry defines.
 */
vi.mock('@mail-meow/backend-services/composition', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@mail-meow/backend-services/composition')>();
  const { Tokens } = actual;

  const config = new Proxy(
    {},
    {
      get: (_target, property: string) => {
        const defaults: Record<string, number | boolean> = {
          maxApplicationsPerUser: 99,
          maxApiKeysPerApplication: 5,
          defaultApiKeyExpiryDays: 365,
          maxApiKeyExpiryDays: 365,
        };
        return defaults[property] ?? 1;
      },
    },
  );

  const services = new Map<unknown, unknown>([
    [Tokens.Config, config],
    [
      Tokens.ApiKeyService,
      {
        resolveApplication: hoisted.resolveApplication,
        listApiKeys: hoisted.listApiKeys,
        createApiKey: hoisted.createApiKey,
        deleteApiKey: hoisted.deleteApiKey,
      },
    ],
    [
      Tokens.ApplicationService,
      {
        createApplication: hoisted.createApplication,
        listApplications: hoisted.listApplications,
        updateApplication: hoisted.updateApplication,
        deleteApplication: hoisted.deleteApplication,
      },
    ],
    [
      Tokens.UserService,
      {
        upsertUser: hoisted.upsertUser,
        getPreferredLanguage: hoisted.getPreferredLanguage,
        getCurrentUserSummary: hoisted.getCurrentUserSummary,
        updatePreferredLanguage: hoisted.updatePreferredLanguage,
      },
    ],
    [Tokens.OAuth2AuthorizationService, { createAuthorization: hoisted.createAuthorization, completeCallback: hoisted.completeCallback }],
    [Tokens.ProcessingService, { listTaskRuns: hoisted.listTaskRuns, triggerTask: hoisted.triggerTask }],
    [Tokens.MailDeliveryService, { sendEmailForApplication: hoisted.sendEmailForApplication }],
    [Tokens.SnsDeliveryService, { publishForApplication: hoisted.publishForApplication }],
  ]);

  return {
    ...actual,
    createRequestScope: () => ({
      get: (token: unknown): unknown => {
        if (!services.has(token)) throw new Error(`Route resolved an unbound token: ${String(token)}`);
        return services.get(token);
      },
    }),
  };
});

/**
 * The account the auth middleware resolves the asserted address to. Every
 * user-keyed call now receives this instead of a bare email string.
 */
const ACCOUNT: AccountIdentity = {
  id: 'usr_0123456789abcdef0123456789abcdef',
  email: 'me@example.com',
  anchorEmail: 'me@example.com',
};

const APP_ID = '11111111-1111-4111-8111-111111111111';
const KEY_ID = '22222222-2222-4222-8222-222222222222';

const APPLICATION = {
  applicationId: APP_ID,
  userEmail: 'me@example.com',
  displayName: 'My App',
  providerId: 'google-gmail',
  connectionMethod: 'oauth2',
  status: 'connected',
  createdAt: 1,
  updatedAt: 2,
};

const TEAM = 'https://team.example.com';
const AUD = 'aud-123';
const ORIGIN = 'https://app.example.com';

const db = createMemoryD1();
const ENV = {
  DB: Object.assign(db.asD1<D1Database>(), { withSession: () => Object.assign(db.asD1(), { getBookmark: () => 'bm-1' }) }),
  AES_ENCRYPTION_KEY_SECRET: { get: async () => 'k' },
  OAUTH2_TOKEN_CACHE: {},
  OAUTH2_TOKEN_REFRESHERS: {},
  TEAM_DOMAIN: TEAM,
  POLICY_AUD: AUD,
  MAX_APPLICATIONS_PER_USER: '99',
  MAX_API_KEYS_PER_APPLICATION: '5',
  DEFAULT_API_KEY_EXPIRY_DAYS: '365',
  MAX_API_KEY_EXPIRY_DAYS: '365',
  OAUTH2_STATE_EXPIRY_MINUTES: '15',
  OAUTH2_ACCESS_TOKEN_REFRESH_WINDOW_SECONDS: '900',
  OAUTH2_ACCESS_TOKEN_MIN_VALID_SECONDS: '60',
  OAUTH2_ACCESS_TOKEN_FALLBACK_TTL_SECONDS: '3600',
  OAUTH2_TOKEN_REFRESH_BATCH_SIZE: '25',
  BACKGROUND_TASK_RUN_RETENTION_DAYS: '30',
  CRON_TASKS: {},
} as unknown as Env;

const worker = new MailMeowWorker();

interface CallInit extends RequestInit {
  /** Whether to attach a real signed Access token. Default: yes, for `/user/*` only. */
  signedIn?: boolean;
}

async function call(path: string, init: CallInit = {}): Promise<Response> {
  const url = new URL(path, ORIGIN);
  const { signedIn = url.pathname.startsWith('/user'), ...rest } = init;
  const headers = new Headers(rest.headers);
  if (signedIn) {
    headers.set(
      'cf-access-jwt-assertion',
      await forgeAccessJwt({ email: 'me@example.com', aud: AUD, teamDomain: TEAM, emailVerified: true }),
    );
  }
  return worker.fetch(new Request(url, { ...rest, headers }), ENV, {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
  } as unknown as ExecutionContext);
}

/** A same-origin JSON mutation, which is what the SPA sends. `/api/*` callers send no Origin. */
function json(body: unknown, method = 'POST', origin: string | null = ORIGIN): RequestInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (origin) headers.Origin = origin;
  return { method, body: JSON.stringify(body), headers };
}

async function callJson(path: string, body: unknown, method = 'POST'): Promise<{ status: number; body: unknown }> {
  const response = await call(path, json(body, method, path.startsWith('/user') ? ORIGIN : null));
  return { status: response.status, body: await response.json() };
}

beforeEach(() => {
  // resetAllMocks, not clearAllMocks: the latter keeps implementations, so a
  // mockRejectedValue from one test would leak into the next.
  vi.resetAllMocks();
  vi.stubGlobal('fetch', accessJwksFetch(TEAM));
  resetRateLimitForTests();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
  // Restated here because resetAllMocks also clears the implementations of the
  // mocks declared inside vi.mock factories.
  hoisted.resolveApplication.mockResolvedValue(APPLICATION);
  hoisted.listApplications.mockResolvedValue([APPLICATION]);
  hoisted.getPreferredLanguage.mockResolvedValue('en');
  hoisted.upsertUser.mockResolvedValue(ACCOUNT);
  hoisted.listApiKeys.mockResolvedValue([]);
  hoisted.listTaskRuns.mockResolvedValue({ runs: [] });
  hoisted.publishForApplication.mockResolvedValue('message-1');
  hoisted.sendEmailForApplication.mockResolvedValue(undefined);
  hoisted.triggerTask.mockResolvedValue(undefined);
  hoisted.completeCallback.mockResolvedValue(undefined);
  hoisted.deleteApplication.mockResolvedValue(undefined);
  hoisted.deleteApiKey.mockResolvedValue(undefined);
  hoisted.updatePreferredLanguage.mockResolvedValue('de');
  hoisted.updateApplication.mockResolvedValue({ ...APPLICATION, oauth2RedirectUri: 'https://example.com/cb' });
  hoisted.createApplication.mockResolvedValue({ ...APPLICATION, oauth2RedirectUri: 'https://example.com/cb' });
  hoisted.createApiKey.mockResolvedValue({ metadata: { apiKeyId: KEY_ID }, apiKey: 'mm_plaintext' });
  hoisted.createAuthorization.mockResolvedValue({
    authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    redirectUri: 'https://example.com/cb',
    expiresAt: 1,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('redirects and SPA fallback', () => {
  it('redirects the root to the user console', async () => {
    const response = await call('/');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/user/');
  });

  it('preserves the query string when redirecting the bare user path', async () => {
    const response = await call('/user?oauth2=connected');
    expect(response.headers.get('location')).toBe('/user/?oauth2=connected');
  });

  it('returns 404 for an unknown non-user path', async () => {
    const response = await call('/nope');
    expect(response.status).toBe(404);
  });

  it('serves the shell only behind Access, and 404s elsewhere', async () => {
    expect((await call('/user/anything', { signedIn: false })).status).toBe(401);
    expect((await call('/user/anything')).status).toBe(200);
  });

  it('no longer approves a cross-origin preflight', async () => {
    const preflight = await call('/user/me', { method: 'OPTIONS', headers: { origin: 'https://evil.example' }, signedIn: false });
    expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('answers a method outside the allow-list with 405', async () => {
    expect((await call('/user/me', { method: 'PROPFIND' })).status).toBe(405);
  });
});

describe('GET /user/me', () => {
  it('returns the authenticated user with the effective limits', async () => {
    const response = await call('/user/me');
    const body = (await response.json()) as { id: string; email: string; preferredLanguage: string; limits: Record<string, number> };

    expect(response.status).toBe(200);
    // The id is the identity; the email is the current sign-in address.
    expect(body.id).toBe(ACCOUNT.id);
    expect(body.email).toBe('me@example.com');
    expect(body.preferredLanguage).toBe('en');
    expect(body.limits).toEqual({
      maxApplicationsPerUser: 99,
      maxApiKeysPerApplication: 5,
      defaultApiKeyExpiryDays: 365,
      maxApiKeyExpiryDays: 365,
    });
  });

  it('records the user on every authenticated request, no-store, with the D1 bookmark round-tripped', async () => {
    const response = await call('/user/me');
    expect(hoisted.upsertUser).toHaveBeenCalledWith('me@example.com');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('x-d1-bookmark')).toBe('bm-1');
    expect(response.headers.get('x-request-id')).toBeTruthy();
  });

  it('rejects a request with no Access token', async () => {
    const response = await call('/user/me', { signedIn: false });
    expect(response.status).toBe(401);
    expect(hoisted.upsertUser).not.toHaveBeenCalled();
  });

  it('rejects a token whose email is unverified', async () => {
    const token = await forgeAccessJwt({ email: 'me@example.com', aud: AUD, teamDomain: TEAM, emailVerified: false });
    const response = await worker.fetch(new Request(`${ORIGIN}/user/me`, { headers: { 'cf-access-jwt-assertion': token } }), ENV, {
      waitUntil: vi.fn(),
    } as unknown as ExecutionContext);
    expect(response.status).toBe(401);
  });

  it('passes the resolved account, not the bare address, to the services', async () => {
    // This is the seam the whole change rests on: a route must hand the DAOs an
    // id, or an address change would lock the user out of their own rows.
    await call('/user/applications');
    expect(hoisted.listApplications).toHaveBeenCalledWith(ACCOUNT);
  });

  it('fails closed when the account cannot be resolved', async () => {
    // The kit refuses an empty id: a request that resolves to no account is not
    // served with an address-only identity.
    hoisted.upsertUser.mockResolvedValue(null);
    const response = await call('/user/applications');

    expect(response.status).toBe(401);
    expect(hoisted.listApplications).not.toHaveBeenCalled();
  });

  it('publishes the frozen anchor, not the current address, as the legacy owner key', async () => {
    hoisted.upsertUser.mockResolvedValue({ id: ACCOUNT.id, email: 'new@example.com', anchorEmail: 'old@example.com' });
    await call('/user/applications');

    expect(hoisted.listApplications).toHaveBeenCalledWith({ id: ACCOUNT.id, email: 'new@example.com', anchorEmail: 'old@example.com' });
  });
});

describe('PUT /user/me', () => {
  it('rejects an unsupported language', async () => {
    const { status, body } = await callJson('/user/me', { preferredLanguage: 'xx' }, 'PUT');
    expect(status).toBe(400);
    expect(body).toMatchObject({ Exception: { Type: 'BadRequest' } });
  });

  it('accepts a supported language and returns the normalized form', async () => {
    hoisted.updatePreferredLanguage.mockResolvedValue('de');
    const { status, body } = await callJson('/user/me', { preferredLanguage: 'de' }, 'PUT');

    expect(status).toBe(200);
    expect(body).toMatchObject({ preferredLanguage: 'de' });
  });
});

describe('GET /user/applications', () => {
  it('returns the user applications with redirect URIs', async () => {
    const response = await call('/user/applications');
    const body = (await response.json()) as { applications: Array<{ oauth2RedirectUri: string }> };

    expect(response.status).toBe(200);
    expect(body.applications[0].oauth2RedirectUri).toContain('/api/oauth2/callback/');
  });
});

describe('POST /user/application', () => {
  it('rejects a body that violates the schema', async () => {
    const { status, body } = await callJson('/user/application', { displayName: 'x' });
    expect(status).toBe(400);
    expect(body).toMatchObject({ Exception: { Type: 'BadRequest' } });
  });

  it('creates an application and returns it', async () => {
    hoisted.createApplication.mockResolvedValue({ ...APPLICATION, oauth2RedirectUri: 'https://example.com/cb' });
    const { status, body } = await callJson('/user/application', {
      displayName: 'My App',
      providerId: 'google-gmail',
      connectionMethod: 'oauth2',
      clientId: 'a',
      clientSecret: 'b',
    });

    expect(status).toBe(200);
    expect(body).toMatchObject({ application: { applicationId: APP_ID } });
  });

  it('surfaces a service error with its own status', async () => {
    hoisted.createApplication.mockRejectedValue(new (await import('@rexezuge/errors')).BadRequestError('Too many applications'));
    const { status, body } = await callJson('/user/application', {
      displayName: 'My App',
      providerId: 'google-gmail',
      connectionMethod: 'oauth2',
      clientId: 'a',
      clientSecret: 'b',
    });

    expect(status).toBe(400);
    expect(body).toMatchObject({ Exception: { Type: 'BadRequest', Message: 'Too many applications' } });
  });

  it('masks an untyped error as a generic 500', async () => {
    hoisted.createApplication.mockRejectedValue(new TypeError('undefined is not a function'));
    const { status, body } = await callJson('/user/application', {
      displayName: 'My App',
      providerId: 'google-gmail',
      connectionMethod: 'oauth2',
      clientId: 'a',
      clientSecret: 'b',
    });

    expect(status).toBe(500);
    expect(body).toMatchObject({ Exception: { Message: expect.not.stringContaining('undefined is not a function') } });
  });
});

describe('DELETE /user/application', () => {
  it('deletes an owned application', async () => {
    const { status } = await callJson('/user/application', { applicationId: APP_ID }, 'DELETE');
    expect(status).toBe(200);
    expect(hoisted.deleteApplication).toHaveBeenCalledWith(APP_ID, ACCOUNT);
  });
});

describe('API key routes', () => {
  it('lists keys for an application the caller owns', async () => {
    hoisted.listApiKeys.mockResolvedValue([]);
    const { status } = await call(`/user/application/api-keys?applicationId=${APP_ID}`);
    expect(status).toBe(200);
  });

  it('rejects a list request with no application id', async () => {
    const response = await call('/user/application/api-keys');
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ Exception: { Type: 'BadRequest' } });
  });

  it('returns the plaintext key exactly once on create', async () => {
    hoisted.createApiKey.mockResolvedValue({ metadata: { apiKeyId: KEY_ID }, apiKey: 'mm_plaintext' });
    const { status, body } = await callJson('/user/application/api-key', { applicationId: APP_ID, name: 'CI' });

    expect(status).toBe(200);
    expect(body).toMatchObject({ apiKey: 'mm_plaintext', metadata: { apiKeyId: KEY_ID } });
  });

  it('revokes a key', async () => {
    const { status } = await callJson('/user/application/api-key', { apiKeyId: KEY_ID, applicationId: APP_ID }, 'DELETE');
    expect(status).toBe(200);
    expect(hoisted.deleteApiKey).toHaveBeenCalledWith(KEY_ID, APP_ID, ACCOUNT);
  });
});

describe('OAuth2 routes', () => {
  it('starts an authorization and returns the provider URL', async () => {
    hoisted.createAuthorization.mockResolvedValue({
      authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      redirectUri: 'https://x/cb',
      expiresAt: 1,
    });
    const { status, body } = await callJson('/user/application/oauth2/authorize', { applicationId: APP_ID });

    expect(status).toBe(200);
    expect(body).toMatchObject({ authorizationUrl: expect.stringContaining('google.com') });
  });

  it('completes a callback and redirects on success', async () => {
    const response = await call(`/api/oauth2/callback/${APP_ID}?code=abc&state=xyz`);
    expect(response.status).toBe(302);
    // The applicationId is echoed so the SPA can reload the right list.
    expect(response.headers.get('location')).toContain('oauth2=connected');
    expect(response.headers.get('location')).toContain(`applicationId=${APP_ID}`);
  });

  it('redirects with an error marker when the provider reports one', async () => {
    const response = await call(`/api/oauth2/callback/${APP_ID}?error=access_denied`);
    expect(response.headers.get('location')).toContain('oauth2=error');
    expect(hoisted.completeCallback).not.toHaveBeenCalled();
  });

  it('responds with a client error when the exchange fails', async () => {
    // Only a provider-reported `error` redirects. A failed exchange is reported
    // as a normal 4xx so the caller sees why, rather than a bare redirect that
    // discards the reason.
    hoisted.completeCallback.mockRejectedValue(new (await import('@rexezuge/errors')).BadRequestError('Session is invalid or expired.'));
    const response = await call(`/api/oauth2/callback/${APP_ID}?code=abc&state=xyz`);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ Exception: { Type: 'BadRequest' } });
  });

  it('rejects a callback with neither code nor state', async () => {
    const response = await call(`/api/oauth2/callback/${APP_ID}`);
    expect(response.status).toBe(400);
  });
});

describe('processing routes', () => {
  it('lists task runs for the authenticated user', async () => {
    hoisted.listTaskRuns.mockResolvedValue({ runs: [] });
    const { status } = await call('/user/processing/task-runs');
    expect(status).toBe(200);
  });

  it('delegates the task-type whitelist to the service', async () => {
    // The whitelist is the service's concern (see the ProcessingService tests);
    // the route's job is to validate and delegate.
    await callJson('/user/processing/run-task', { taskType: 'delete_everything', applicationId: APP_ID });
    expect(hoisted.triggerTask).toHaveBeenCalledWith(ACCOUNT, 'delete_everything', APP_ID);
  });

  it('surfaces a service rejection as a client error', async () => {
    hoisted.triggerTask.mockRejectedValue(new (await import('@rexezuge/errors')).BadRequestError('cannot be triggered manually'));
    const { status, body } = await callJson('/user/processing/run-task', { taskType: 'delete_everything', applicationId: APP_ID });

    expect(status).toBe(400);
    expect(body).toMatchObject({ Exception: { Type: 'BadRequest' } });
  });

  it('rejects a body that violates the schema', async () => {
    const { status } = await callJson('/user/processing/run-task', { taskType: 'oauth2_refresh' });
    expect(status).toBe(400);
  });

  it('accepts the whitelisted task type', async () => {
    const { status, body } = await callJson('/user/processing/run-task', { taskType: 'oauth2_refresh', applicationId: APP_ID });
    expect(status).toBe(200);
    expect(body).toEqual({ triggered: true });
  });
});

describe('public delivery routes', () => {
  it('rejects an unresolvable API key', async () => {
    hoisted.resolveApplication.mockRejectedValue(new (await import('@rexezuge/errors')).UnauthorizedError('API key is required.'));
    const response = await call('/api/mm_good/email', json({ to: 'recipient@example.com', subject: 'Hi', text: 'x' }));
    expect(response.status).toBe(401);
  });

  it('authenticates the key before validating the body', async () => {
    hoisted.resolveApplication.mockRejectedValue(
      new (await import('@rexezuge/errors')).UnauthorizedError('The API key is invalid or expired.'),
    );
    expect((await call('/api/mm_bad/email', json({ to: 'nope' }))).status).toBe(401);
    expect(hoisted.sendEmailForApplication).not.toHaveBeenCalled();
  });

  it('rejects a malformed body behind a valid key', async () => {
    const response = await call('/api/mm_good/email', json({ to: 'nope' }));
    expect(response.status).toBe(400);
    expect(hoisted.sendEmailForApplication).not.toHaveBeenCalled();
  });

  it('resolves the key once per delivery', async () => {
    await call('/api/mm_good/email', json({ to: 'recipient@example.com', subject: 'Hi', text: 'x' }));
    expect(hoisted.resolveApplication).toHaveBeenCalledTimes(1);
  });

  it('leaves the OAuth2 callback outside the API-key gate', async () => {
    await call(`/api/oauth2/callback/${APP_ID}?error=access_denied`);
    expect(hoisted.resolveApplication).not.toHaveBeenCalled();
  });

  it('rejects an invalid API key', async () => {
    hoisted.resolveApplication.mockRejectedValue(
      new (await import('@rexezuge/errors')).UnauthorizedError('The API key is invalid or expired.'),
    );
    const response = await call('/api/mm_bad/email', json({ to: 'recipient@example.com', subject: 'Hi', text: 'x' }));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ Exception: { Type: 'Unauthorized' } });
  });

  it('resolves the application behind the key and sends', async () => {
    const response = await call('/api/mm_good/email', json({ to: 'recipient@example.com', subject: 'Hi', text: 'x' }));

    expect(response.status).toBe(200);
    expect(hoisted.resolveApplication).toHaveBeenCalledWith('mm_good');
    expect(hoisted.sendEmailForApplication).toHaveBeenCalledWith(APPLICATION, 'recipient@example.com', 'Hi', { text: 'x' });
  });

  it('rejects an email body that violates the schema', async () => {
    const response = await call('/api/mm_good/email', json({ to: 'not-an-email', subject: 'Hi', text: 'x' }));
    expect(response.status).toBe(400);
  });

  it('publishes to SNS', async () => {
    hoisted.publishForApplication.mockResolvedValue('message-1');
    const { status, body } = await callJson('/api/mm_good/sns', { message: 'hello' });

    expect(status).toBe(200);
    expect(body).toMatchObject({ messageId: 'message-1' });
  });
});

describe('request guards', () => {
  const createBody = { displayName: 'My App', providerId: 'google-gmail', connectionMethod: 'oauth2', clientId: 'a', clientSecret: 'b' };

  it('rejects a /user mutation that carries neither Origin nor Referer', async () => {
    const response = await call('/user/application', json(createBody, 'POST', null));
    expect(response.status).toBe(403);
    expect(hoisted.createApplication).not.toHaveBeenCalled();
  });

  it('rejects a /user mutation from another origin', async () => {
    const response = await call('/user/application', json(createBody, 'POST', 'https://evil.example'));
    expect(response.status).toBe(403);
    expect(hoisted.createApplication).not.toHaveBeenCalled();
  });

  it('rejects a DELETE without an Origin too', async () => {
    const response = await call('/user/application', json({ applicationId: APP_ID }, 'DELETE', null));
    expect(response.status).toBe(403);
    expect(hoisted.deleteApplication).not.toHaveBeenCalled();
  });

  it('accepts a Referer from the same origin in place of Origin', async () => {
    const init = json(createBody, 'POST', null);
    const response = await call('/user/application', {
      ...init,
      headers: { ...(init.headers as Record<string, string>), Referer: `${ORIGIN}/user/` },
    });
    expect(response.status).toBe(200);
  });

  it('rejects a /user mutation that is not JSON', async () => {
    const response = await call('/user/application', {
      method: 'POST',
      body: 'x=1',
      headers: { 'Content-Type': 'text/plain', Origin: ORIGIN },
    });
    expect(response.status).toBe(415);
  });

  it('rejects a body over the 1 MiB ceiling', async () => {
    const response = await call('/user/application', json({ ...createBody, displayName: 'x'.repeat(1_100_000) }));
    expect(response.status).toBe(413);
  });

  describe('delivery and callback (not browser calls)', () => {
    const email = { to: 'recipient@example.com', subject: 'Hi', text: 'x' };

    it('delivers with no Origin and no Access session', async () => {
      const response = await call('/api/mm_good/email', json(email, 'POST', null));
      expect(response.status).toBe(200);
      expect(hoisted.sendEmailForApplication).toHaveBeenCalled();
    });

    it('still refuses a non-JSON delivery body', async () => {
      const response = await call('/api/mm_good/email', {
        method: 'POST',
        body: JSON.stringify(email),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      expect(response.status).toBe(415);
      expect(hoisted.sendEmailForApplication).not.toHaveBeenCalled();
    });

    it('throttles the public OAuth2 callback per address, and never the delivery endpoints', async () => {
      let throttled = 0;
      for (let i = 0; i < 31; i++) {
        const response = await call(`/api/oauth2/callback/${APP_ID}?error=access_denied`);
        if (response.status === 429) throttled++;
      }
      expect(throttled).toBe(1);

      for (let i = 0; i < 40; i++) {
        expect((await call('/api/mm_good/email', json(email, 'POST', null))).status).toBe(200);
      }
    });
  });
});
