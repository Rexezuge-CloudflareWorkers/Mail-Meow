import { apiKeyAuth } from '@rexezuge/http/hono';
import type { FamilyMiddleware } from '@rexezuge/http/hono';
import { createRequestScope, Tokens } from '@mail-meow/backend-services/composition';
import type { ApiVariables } from '../types/ApiContext';

/**
 * The path API key of the delivery endpoints (`/api/:api_key/email`, `/api/:api_key/sns`).
 *
 * `ApiKeyService.resolveApplication` is the verifier: an unknown, expired or orphaned key throws its
 * `UnauthorizedError`, whose message stays distinct per failure mode. The resolved application is published as
 * `ResolvedApplication`, so the handler does not resolve (and stamp `last_used`) a second time.
 *
 * The kit's principal needs an id and an address: a key authenticates an application, so the principal id is the
 * application id and the address is its owner's current one. Nothing on the delivery path reads either, and no
 * identity-keyed rate limit applies to it.
 */
function apiKeyAuthentication(): FamilyMiddleware<Env, ApiVariables> {
  return apiKeyAuth<Env, ApiVariables>({
    verify: async (c) => {
      const application = await createRequestScope(c.env).get(Tokens.ApiKeyService).resolveApplication(c.req.param('api_key'));
      c.set('ResolvedApplication', application);
      return { userId: application.applicationId, email: application.userEmail };
    },
  });
}

export { apiKeyAuthentication };
