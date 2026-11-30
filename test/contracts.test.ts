import { describe, expect, it } from 'vitest';
import {
  APPLICATION_STATUSES,
  BACKGROUND_TASK_RUN_STATUSES,
  CONNECTION_METHODS,
  PROVIDER_CONNECTION_METHOD,
  PROVIDER_IDS,
  publicContract,
  userContract,
} from '@mail-meow/contracts';
import {
  CONNECTED_APPLICATION_STATUS_CONNECTED,
  CONNECTED_APPLICATION_STATUS_DRAFT,
  CONNECTION_METHOD_ACCESS_KEYS,
  CONNECTION_METHOD_OAUTH2,
  PROVIDER_AMAZON_SNS,
  PROVIDER_GOOGLE_GMAIL,
  PROVIDER_MICROSOFT_OUTLOOK,
  SUPPORTED_PROVIDER_CONNECTIONS,
} from '@mail-meow/shared/constants';
import {
  ConnectedApplicationBaseSchema,
  OAuth2CallbackQuerySchema,
  SendEmailBodySchema,
  SendSnsBodySchema,
  UpdateApplicationBodySchema,
} from '../packages/contracts/src/schemas';
import { MailMeowWorker } from '@/workers/MailMeowWorker';

/**
 * `@mail-meow/contracts` is zod and the contract kit only, so the SPA bundle never
 * reaches a backend package; its provider and status lists are therefore written
 * out. This is the guard that keeps them equal to the backend constants.
 */
describe('contracts stay in step with the shared constants', () => {
  it('lists the same providers, connection methods and statuses', () => {
    expect([...PROVIDER_IDS].sort()).toEqual([PROVIDER_GOOGLE_GMAIL, PROVIDER_MICROSOFT_OUTLOOK, PROVIDER_AMAZON_SNS].sort());
    expect([...CONNECTION_METHODS].sort()).toEqual([CONNECTION_METHOD_OAUTH2, CONNECTION_METHOD_ACCESS_KEYS].sort());
    expect([...APPLICATION_STATUSES].sort()).toEqual([CONNECTED_APPLICATION_STATUS_CONNECTED, CONNECTED_APPLICATION_STATUS_DRAFT].sort());
    expect([...BACKGROUND_TASK_RUN_STATUSES].sort()).toEqual(['error', 'partial_success', 'running', 'skipped', 'success']);
  });

  it('pairs each provider with the connection method the backend supports', () => {
    expect(PROVIDER_CONNECTION_METHOD).toEqual(SUPPORTED_PROVIDER_CONNECTIONS);
  });

  it('accepts exactly the provider and connection-method pairs the backend supports', () => {
    const base = {
      displayName: 'x',
      clientId: 'c',
      clientSecret: 's',
      accessKeyId: 'AKIA',
      secretAccessKey: 'secret',
      topicArn: 'arn:aws:sns:us-east-1:123456789012:topic',
    };
    for (const providerId of PROVIDER_IDS) {
      for (const connectionMethod of CONNECTION_METHODS) {
        expect(
          ConnectedApplicationBaseSchema.safeParse({ ...base, providerId, connectionMethod }).success,
          `${providerId} ${connectionMethod}`,
        ).toBe(SUPPORTED_PROVIDER_CONNECTIONS[providerId] === connectionMethod);
      }
    }
  });
});

describe('the contracts', () => {
  it('declare every authenticated endpoint under /user and every other call under /api', () => {
    for (const endpoint of Object.values(userContract)) {
      expect(endpoint.path.startsWith('/user/')).toBe(true);
      expect(endpoint.auth).toBe('access');
    }
    for (const endpoint of Object.values(publicContract)) {
      expect(endpoint.path.startsWith('/api/')).toBe(true);
      expect(endpoint.auth).toBe(endpoint.path.includes(':api_key') ? 'apiKey' : 'public');
    }
  });
});

describe('request schemas', () => {
  const oauth2 = {
    displayName: 'Gmail sender',
    providerId: 'google-gmail',
    connectionMethod: 'oauth2',
    clientId: 'client-id',
    clientSecret: 'client-secret',
  };

  it('strips fields it does not know from a valid application', () => {
    expect(ConnectedApplicationBaseSchema.parse({ ...oauth2, ignored: true })).toEqual(oauth2);
  });

  it('rejects a mismatched provider and connection method', () => {
    expect(ConnectedApplicationBaseSchema.safeParse({ ...oauth2, providerId: 'amazon-sns' }).success).toBe(false);
  });

  it('requires the access-key fields for an SNS application, and a valid topic ARN', () => {
    const sns = { displayName: 'SNS', providerId: 'amazon-sns', connectionMethod: 'access-keys' };
    expect(ConnectedApplicationBaseSchema.safeParse(sns).success).toBe(false);
    expect(
      ConnectedApplicationBaseSchema.safeParse({ ...sns, accessKeyId: 'a', secretAccessKey: 'b', topicArn: 'not-an-arn' }).success,
    ).toBe(false);
    expect(
      ConnectedApplicationBaseSchema.safeParse({
        ...sns,
        accessKeyId: 'a',
        secretAccessKey: 'b',
        topicArn: 'arn:aws:sns:us-east-1:123456789012:topic',
      }).success,
    ).toBe(true);
  });

  it('requires an application id on update', () => {
    expect(UpdateApplicationBodySchema.safeParse(oauth2).success).toBe(false);
    expect(UpdateApplicationBodySchema.safeParse({ ...oauth2, applicationId: '11111111-1111-4111-8111-111111111111' }).success).toBe(true);
  });

  it('requires a recipient and a subject for email', () => {
    expect(SendEmailBodySchema.safeParse({ subject: 'Hello', text: 'Body' }).success).toBe(false);
    expect(SendEmailBodySchema.safeParse({ to: 'recipient@example.com', text: 'Body' }).success).toBe(false);
  });

  it.each([
    ['text only', { text: 'Body' }],
    ['html only', { html: '<p>Body</p>' }],
    ['text and html', { text: 'Body', html: '<p>Body</p>' }],
  ])('accepts an email with %s', (_name, body) => {
    expect(SendEmailBodySchema.safeParse({ to: 'recipient@example.com', subject: 'Hello', ...body }).success).toBe(true);
  });

  it.each([
    ['neither text nor html', {}],
    ['blank text and html', { text: ' '.repeat(3), html: ' '.repeat(2) }],
    ['oversized html', { html: `<p>${'a'.repeat(20_000)}</p>` }],
  ])('rejects an email with %s', (_name, body) => {
    expect(SendEmailBodySchema.safeParse({ to: 'recipient@example.com', subject: 'Hello', ...body }).success).toBe(false);
  });

  it('requires a message for SNS', () => {
    expect(SendSnsBodySchema.safeParse({ subject: 'Hi' }).success).toBe(false);
    expect(SendSnsBodySchema.safeParse({ message: 'hello' }).success).toBe(true);
  });

  it('accepts an OAuth2 callback with either an error or both code and state', () => {
    expect(OAuth2CallbackQuerySchema.safeParse({ error: 'access_denied' }).success).toBe(true);
    expect(OAuth2CallbackQuerySchema.safeParse({ code: 'c', state: 's' }).success).toBe(true);
    expect(OAuth2CallbackQuerySchema.safeParse({ code: 'c' }).success).toBe(false);
    expect(OAuth2CallbackQuerySchema.safeParse({}).success).toBe(false);
  });
});

describe('the served OpenAPI document', () => {
  it('documents every registered route under the repo title', async () => {
    const worker = new MailMeowWorker() as unknown as { app: { fetch(r: Request, e: unknown, c: unknown): Promise<Response> } };
    const response = await worker.app.fetch(new Request('https://mail.example.com/openapi.json'), { DB: {} }, { waitUntil: () => {} });
    const document = (await response.json()) as { info: { title: string }; paths: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(document.info.title).toBe('Mail-Meow API');
    expect(Object.keys(document.paths).sort()).toEqual(
      [
        '/user/me',
        '/user/applications',
        '/user/application',
        '/user/application/oauth2/authorize',
        '/user/application/api-keys',
        '/user/application/api-key',
        '/user/processing/task-runs',
        '/user/processing/run-task',
        '/api/oauth2/callback/{applicationId}',
        '/api/{api_key}/email',
        '/api/{api_key}/sns',
      ].sort(),
    );
  });

  it('declares the Access and path-key security schemes on the endpoints that need them', async () => {
    const worker = new MailMeowWorker() as unknown as { app: { fetch(r: Request, e: unknown, c: unknown): Promise<Response> } };
    const response = await worker.app.fetch(new Request('https://mail.example.com/openapi.json'), { DB: {} }, { waitUntil: () => {} });
    const document = (await response.json()) as {
      components: { securitySchemes: Record<string, { type: string; in?: string; name?: string; description?: string }> };
      paths: Record<string, Record<string, { security?: Array<Record<string, string[]>> }>>;
    };

    expect(document.components.securitySchemes.CloudflareAccess).toMatchObject({
      type: 'apiKey',
      in: 'header',
      name: 'Cf-Access-Jwt-Assertion',
    });
    expect(document.components.securitySchemes.ApiKeyInPath?.description).toContain('api_key');
    expect(document.paths['/user/me']?.get?.security).toEqual([{ CloudflareAccess: [] }]);
    expect(document.paths['/api/{api_key}/email']?.post?.security).toEqual([{ ApiKeyInPath: [] }]);
    expect(document.paths['/api/{api_key}/sns']?.post?.security).toEqual([{ ApiKeyInPath: [] }]);
    expect(document.paths['/api/oauth2/callback/{applicationId}']?.get?.security).toBeUndefined();
  });
});
