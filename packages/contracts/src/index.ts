import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';
import {
  ApiKeyMetadataSchema,
  ApplicationIdBodySchema,
  ApplicationIdQuerySchema,
  ApplicationSchema,
  BackgroundTaskRunSchema,
  ConnectedApplicationBaseSchema,
  CreateApiKeyBodySchema,
  CurrentUserSchema,
  DeleteApiKeyBodySchema,
  ListTaskRunsQuerySchema,
  OAuth2CallbackQuerySchema,
  RunTaskBodySchema,
  SendEmailBodySchema,
  SendSnsBodySchema,
  UpdateApplicationBodySchema,
  UpdateCurrentUserBodySchema,
} from './schemas';

const SuccessSchema = z.object({ success: z.boolean() });

/**
 * The account, application, API-key and task-run endpoints, served behind
 * Cloudflare Access and called by the SPA through `createContractClient`.
 */
const userContract = defineContract({
  getCurrentUser: defineEndpoint({
    method: 'GET',
    path: '/user/me',
    summary: 'Get current user',
    description:
      'Returns the authenticated account: its stable id and the address it currently signs in with, along with the effective tenant limits. The id, not the address, is the account identity.',
    tags: ['User'],
    auth: 'access',
    response: CurrentUserSchema,
  }),
  updateCurrentUser: defineEndpoint({
    method: 'PUT',
    path: '/user/me',
    summary: 'Update current user preferences',
    description: 'Updates the authenticated user language preference used for SPA detection precedence.',
    tags: ['User'],
    auth: 'access',
    body: UpdateCurrentUserBodySchema,
    response: CurrentUserSchema,
  }),
  listApplications: defineEndpoint({
    method: 'GET',
    path: '/user/applications',
    summary: 'List connected applications',
    tags: ['Applications'],
    auth: 'access',
    response: z.object({ applications: z.array(ApplicationSchema) }),
  }),
  createApplication: defineEndpoint({
    method: 'POST',
    path: '/user/application',
    summary: 'Create connected application',
    tags: ['Applications'],
    auth: 'access',
    body: ConnectedApplicationBaseSchema,
    response: z.object({ application: ApplicationSchema }),
  }),
  updateApplication: defineEndpoint({
    method: 'PUT',
    path: '/user/application',
    summary: 'Update connected application',
    tags: ['Applications'],
    auth: 'access',
    body: UpdateApplicationBodySchema,
    response: z.object({ application: ApplicationSchema }),
    errors: { 404: 'No such application' },
  }),
  deleteApplication: defineEndpoint({
    method: 'DELETE',
    path: '/user/application',
    summary: 'Delete connected application',
    description: 'Deletes the application with its API keys, OAuth2 sessions and encrypted credentials.',
    tags: ['Applications'],
    auth: 'access',
    body: ApplicationIdBodySchema,
    response: SuccessSchema,
    errors: { 404: 'No such application' },
  }),
  createOAuth2Authorization: defineEndpoint({
    method: 'POST',
    path: '/user/application/oauth2/authorize',
    summary: 'Create OAuth2 authorization URL',
    tags: ['Applications'],
    auth: 'access',
    body: ApplicationIdBodySchema,
    response: z.object({ authorizationUrl: z.string(), redirectUri: z.string(), expiresAt: z.number() }),
    errors: { 404: 'No such application' },
  }),
  listApiKeys: defineEndpoint({
    method: 'GET',
    path: '/user/application/api-keys',
    summary: 'List API keys for an application',
    tags: ['API Keys'],
    auth: 'access',
    query: ApplicationIdQuerySchema,
    response: z.object({ apiKeys: z.array(ApiKeyMetadataSchema) }),
    errors: { 404: 'No such application' },
  }),
  createApiKey: defineEndpoint({
    method: 'POST',
    path: '/user/application/api-key',
    summary: 'Create an API key',
    description: 'The plaintext key is returned once and never stored.',
    tags: ['API Keys'],
    auth: 'access',
    body: CreateApiKeyBodySchema,
    response: z.object({ apiKey: z.string(), metadata: ApiKeyMetadataSchema }),
    errors: { 404: 'No such application' },
  }),
  deleteApiKey: defineEndpoint({
    method: 'DELETE',
    path: '/user/application/api-key',
    summary: 'Delete an API key',
    tags: ['API Keys'],
    auth: 'access',
    body: DeleteApiKeyBodySchema,
    response: SuccessSchema,
    errors: { 404: 'No such API key' },
  }),
  listTaskRuns: defineEndpoint({
    method: 'GET',
    path: '/user/processing/task-runs',
    summary: 'List background task runs',
    tags: ['Processing'],
    auth: 'access',
    query: ListTaskRunsQuerySchema,
    response: z.object({ runs: z.array(BackgroundTaskRunSchema), nextCursor: z.string().optional() }),
  }),
  runTask: defineEndpoint({
    method: 'POST',
    path: '/user/processing/run-task',
    summary: 'Run a background task now',
    tags: ['Processing'],
    auth: 'access',
    body: RunTaskBodySchema,
    response: z.object({ triggered: z.boolean() }),
    errors: { 404: 'No such application' },
  }),
});

/**
 * What mail systems and OAuth2 providers call.
 *
 * `auth: 'public'` means no Access session. The delivery endpoints are
 * `auth: 'apiKey'`: the API key embedded in the path is resolved by the api-key
 * middleware before the handler runs (documented as `ApiKeyInPath`), and the
 * callback is authenticated by its one-time `state` and PKCE verifier. These are
 * not browser calls, so the SPA never imports this contract.
 */
const publicContract = defineContract({
  oauth2Callback: defineEndpoint({
    method: 'GET',
    path: '/api/oauth2/callback/:applicationId',
    summary: 'OAuth2 provider callback',
    description:
      'Public callback hit by the OAuth2 provider after user consent. Validates the one-time state, exchanges the code for a refresh token, marks the application connected, and redirects to the management UI.',
    tags: ['OAuth2'],
    auth: 'public',
    params: z.object({ applicationId: z.string() }),
    query: OAuth2CallbackQuerySchema,
    response: z.object({}),
  }),
  sendEmail: defineEndpoint({
    method: 'POST',
    path: '/api/:api_key/email',
    summary: 'Send email',
    description:
      'Sends an email through the provider linked to the path API key. The key must belong to a connected oauth2 application (google-gmail or microsoft-outlook). At least one of text or html is required.',
    tags: ['Delivery'],
    auth: 'apiKey',
    params: z.object({ api_key: z.string() }),
    body: SendEmailBodySchema,
    response: z.object({ message: z.string() }),
    errors: { 401: 'The API key is invalid or expired.' },
  }),
  sendSns: defineEndpoint({
    method: 'POST',
    path: '/api/:api_key/sns',
    summary: 'Publish SNS message',
    description:
      'Publishes a message to the SNS topic stored on the application linked to the path API key. The key must belong to a connected amazon-sns application.',
    tags: ['Delivery'],
    auth: 'apiKey',
    params: z.object({ api_key: z.string() }),
    body: SendSnsBodySchema,
    response: z.object({ message: z.string(), messageId: z.string() }),
    errors: { 401: 'The API key is invalid or expired.' },
  }),
});

export { publicContract, userContract };
export {
  APPLICATION_STATUSES,
  BACKGROUND_TASK_RUN_STATUSES,
  CONNECTION_METHODS,
  PROVIDER_CONNECTION_METHOD,
  PROVIDER_IDS,
} from './schemas';
export type ApplicationDto = z.infer<typeof ApplicationSchema>;
export type ApiKeyMetadataDto = z.infer<typeof ApiKeyMetadataSchema>;
export type BackgroundTaskRunDto = z.infer<typeof BackgroundTaskRunSchema>;
export type CurrentUserDto = z.infer<typeof CurrentUserSchema>;
export type CreateApplicationInput = z.input<typeof ConnectedApplicationBaseSchema>;
export type UpdateApplicationInput = z.input<typeof UpdateApplicationBodySchema>;
