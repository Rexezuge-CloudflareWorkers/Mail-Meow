import { accessAuth } from '@rexezuge/http/hono';
import type { FamilyMiddleware } from '@rexezuge/http/hono';
import { createRequestScope, Tokens } from '@mail-meow/backend-services/composition';
import type { ApiVariables } from '../types/ApiContext';

/**
 * Cloudflare Access for `/user/*`.
 *
 * The kit's `accessAuth` verifies the JWT (`email_verified` is always enforced,
 * every failure collapses to one 401 message) and publishes the account; this
 * file supplies the two repo-specific parts.
 *
 * **Resolve-then-create.** An address that already belongs to an account signs
 * into that account rather than forking a second one, which is what makes an
 * address change safe. The frozen anchor is published alongside as
 * `AuthenticatedUserAnchorEmail`. An address that resolves to no account (the
 * account could not be created) is refused with a 401: the kit rejects an empty
 * id.
 *
 * **The dev bypass is derived from the var.** `DEV_AUTH_EMAIL` allows the bypass
 * for local development only; the decision is one named line here rather than a
 * side effect inside the resolver. The kit validates and lowercases the address.
 */
function userAuthentication(): FamilyMiddleware<Env, ApiVariables> {
  return accessAuth<Env, ApiVariables>({
    teamDomain: (env) => env.TEAM_DOMAIN,
    policyAud: (env) => env.POLICY_AUD,
    devBypass: (env) => ({ allowed: Boolean(env.DEV_AUTH_EMAIL), email: env.DEV_AUTH_EMAIL }),
    resolveUserId: async (email, c) => {
      const account = await createRequestScope(c.env).get(Tokens.UserService).upsertUser(email);
      c.set('AuthenticatedUserAnchorEmail', account?.anchorEmail ?? email);
      return { id: account?.id ?? '', email: account?.email ?? email };
    },
  });
}

export { userAuthentication };
