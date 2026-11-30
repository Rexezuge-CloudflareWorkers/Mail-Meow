import type { ApiApp as KitApiApp, FamilyContext } from '@rexezuge/http/hono';
import type { AccountIdentity, ConnectedApplication } from '@mail-meow/shared/model';

/**
 * What the auth middleware adds to the kit's context variables: the frozen
 * anchor address that the legacy `*_email` columns still hold. The account id
 * and current address are the kit's `AuthenticatedUserId` /
 * `AuthenticatedUserEmailAddress`.
 */
interface ApiVariables {
  AuthenticatedUserAnchorEmail: string;
  /**
  The application a delivery request's path API key resolved to (`apiKeyAuthentication`).
  */
  ResolvedApplication: ConnectedApplication;
}

type ApiContext = FamilyContext<Env, ApiVariables>;
type ApiApp = KitApiApp<Env, ApiVariables>;

/**
 * The authenticated account.
 *
 * Pass this to any service that authorizes against a user-owned resource:
 * ownership matches on `id`, so an account keeps its applications after changing
 * address. `anchorEmail` is the frozen value the legacy `*_email` columns hold
 * (the fallback for rows written before `users.id` existed), never the current
 * address.
 */
function accountOf(c: ApiContext): AccountIdentity {
  return {
    id: c.get('AuthenticatedUserId'),
    email: c.get('AuthenticatedUserEmailAddress'),
    anchorEmail: c.get('AuthenticatedUserAnchorEmail'),
  };
}

export { accountOf };
export type { ApiApp, ApiContext, ApiVariables };
