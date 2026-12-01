import { apiKeyAuth } from '@rexezuge/http/hono';
import type { FamilyMiddleware } from '@rexezuge/http/hono';
import { createRequestScope, Tokens } from '@mail-meow/backend-services/composition';
import type { ApiVariables } from '../types/ApiContext';

/**
 * The path API key of the delivery endpoints (`/api/:api_key/email`, `/api/:api_key/sns`).
 *
 * `ApiKeyService.resolveKey` is the verifier: an unknown, expired or orphaned key throws its
 * `UnauthorizedError`, whose message stays distinct per failure mode. The resolved application is published as
 * `ResolvedApplication`, so the handler does not resolve (and stamp `last_used`) a second time.
 *
 * A key authenticates an application, not a person, so the kit's principal-less mode applies: it publishes
 * `AuthenticatedKeyId` (the key's id, never the key) and `AuthenticatedApplicationId`, and no user id or address.
 * Nothing on the delivery path reads a user, and no identity-keyed rate limit applies to it.
 */
function apiKeyAuthentication(): FamilyMiddleware<Env, ApiVariables> {
  return apiKeyAuth<Env, ApiVariables>({
    verify: async (c) => {
      const { application, apiKeyId } = await createRequestScope(c.env).get(Tokens.ApiKeyService).resolveKey(c.req.param('api_key'));
      c.set('ResolvedApplication', application);
      return { keyId: apiKeyId, applicationId: application.applicationId };
    },
  });
}

export { apiKeyAuthentication };
