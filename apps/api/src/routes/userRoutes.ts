import { BadRequestError } from '@rexezuge/errors';
import { registerContract } from '@rexezuge/http/hono';
import { LocaleUtil } from '@rexezuge/shared';
import { userContract } from '@mail-meow/contracts';
import { ApplicationResponseUtil } from '@mail-meow/backend-services/application';
import { Tokens, createRequestScope } from '@mail-meow/backend-services/composition';
import {
  CONNECTED_APPLICATION_STATUS_CONNECTED,
  CONNECTED_APPLICATION_STATUS_DRAFT,
  CONNECTION_METHOD_ACCESS_KEYS,
} from '@mail-meow/shared/constants';
import type { ConnectedApplicationCredentials } from '@mail-meow/shared/model';
import { accountOf } from '../types/ApiContext';
import type { ApiApp, ApiContext } from '../types/ApiContext';

/**
 * The account summary, with the tenant limits the SPA shows as validation hints.
 *
 * The address is the account's *current* sign-in address, which `userAuthentication`
 * resolved from `users.current_email` and published, and the language is keyed on
 * the account id, so a chosen language survives an address change.
 */
function currentUser(c: ApiContext, preferredLanguage: string | null) {
  const config = createRequestScope(c.env).get(Tokens.Config);
  return {
    id: c.get('AuthenticatedUserId'),
    email: c.get('AuthenticatedUserEmailAddress'),
    preferredLanguage,
    limits: {
      maxApplicationsPerUser: config.maxApplicationsPerUser,
      maxApiKeysPerApplication: config.maxApiKeysPerApplication,
      defaultApiKeyExpiryDays: config.defaultApiKeyExpiryDays,
      maxApiKeyExpiryDays: config.maxApiKeyExpiryDays,
    },
  };
}

/**
 * The `/user/*` endpoints, behind Cloudflare Access.
 *
 * The request is already validated by the contract (params, query and body), so
 * a handler reads `input` and never re-parses the URL.
 */
function registerUserRoutes(app: ApiApp): void {
  registerContract(app, userContract, {
    getCurrentUser: async (_input, c) =>
      currentUser(c, await createRequestScope(c.env).get(Tokens.UserService).getPreferredLanguage(accountOf(c))),

    updateCurrentUser: async ({ body }, c) => {
      if (!LocaleUtil.isSupported(body.preferredLanguage)) {
        throw new BadRequestError('Unsupported language.');
      }
      const normalized = await createRequestScope(c.env)
        .get(Tokens.UserService)
        .updatePreferredLanguage(accountOf(c), body.preferredLanguage);
      return currentUser(c, normalized);
    },

    listApplications: async (_input, c) => {
      const applications = await createRequestScope(c.env).get(Tokens.ApplicationService).listApplications(accountOf(c));
      return { applications: applications.map((application) => ApplicationResponseUtil.withRedirectUri(application, c.req.raw)) };
    },

    createApplication: async ({ body }, c) => ({
      application: await createRequestScope(c.env)
        .get(Tokens.ApplicationService)
        .createApplication({ user: accountOf(c), ...body, raw: c.req.raw }),
    }),

    updateApplication: async ({ body }, c) => {
      const credentials: ConnectedApplicationCredentials =
        body.connectionMethod === CONNECTION_METHOD_ACCESS_KEYS
          ? { accessKeyId: body.accessKeyId!, secretAccessKey: body.secretAccessKey!, topicArn: body.topicArn! }
          : { clientId: body.clientId!, clientSecret: body.clientSecret! };
      const status =
        body.connectionMethod === CONNECTION_METHOD_ACCESS_KEYS
          ? CONNECTED_APPLICATION_STATUS_CONNECTED
          : CONNECTED_APPLICATION_STATUS_DRAFT;
      return {
        application: await createRequestScope(c.env)
          .get(Tokens.ApplicationService)
          .updateApplication(
            body.applicationId,
            accountOf(c),
            body.displayName,
            body.providerId,
            body.connectionMethod,
            credentials,
            status,
            c.req.raw,
          ),
      };
    },

    deleteApplication: async ({ body }, c) => {
      await createRequestScope(c.env).get(Tokens.ApplicationService).deleteApplication(body.applicationId, accountOf(c));
      return { success: true };
    },

    createOAuth2Authorization: ({ body }, c) =>
      createRequestScope(c.env).get(Tokens.OAuth2AuthorizationService).createAuthorization(accountOf(c), body.applicationId, c.req.raw),

    listApiKeys: async ({ query }, c) => ({
      apiKeys: await createRequestScope(c.env).get(Tokens.ApiKeyService).listApiKeys(query.applicationId, accountOf(c)),
    }),

    createApiKey: async ({ body }, c) => {
      const { metadata, apiKey } = await createRequestScope(c.env)
        .get(Tokens.ApiKeyService)
        .createApiKey(body.applicationId, accountOf(c), body.name, body.expiresInDays);
      return { apiKey, metadata };
    },

    deleteApiKey: async ({ body }, c) => {
      await createRequestScope(c.env).get(Tokens.ApiKeyService).deleteApiKey(body.apiKeyId, body.applicationId, accountOf(c));
      return { success: true };
    },

    listTaskRuns: ({ query }, c) => createRequestScope(c.env).get(Tokens.ProcessingService).listTaskRuns(accountOf(c), query),

    runTask: async ({ body }, c) => {
      await createRequestScope(c.env).get(Tokens.ProcessingService).triggerTask(accountOf(c), body.taskType, body.applicationId);
      return { triggered: true };
    },
  });
}

export { registerUserRoutes };
