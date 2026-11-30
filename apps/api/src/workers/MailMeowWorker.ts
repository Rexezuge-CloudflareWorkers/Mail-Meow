import { isD1DailyLimitError, openSession, readBookmark, withBookmark } from '@rexezuge/d1';
import { createApiApp } from '@rexezuge/http/hono';
import { AbstractEntrypointWorker, createLogger } from '@rexezuge/runtime';
import { AppConfigReader } from '@mail-meow/backend-runtime/config';
import { logError } from '@mail-meow/shared/utils';
import { apiKeyAuthentication, userAuthentication } from '../middleware';
import { registerPublicRoutes } from '../routes/publicRoutes';
import { registerSpaShell } from '../routes/spaShell';
import { registerUserRoutes } from '../routes/userRoutes';
import type { ApiApp, ApiVariables } from '../types/ApiContext';

/**
 * Log every configuration warning, once per isolate.
 *
 * `AppConfigReader.validate()` reports the things a request can still succeed
 * through but an operator should know about: a misspelled setting that silently
 * took a default, a `DEV_AUTH_EMAIL` left set in production, an API-key default
 * above its maximum.
 *
 * Per-isolate rather than per-request on purpose: `fromEnv` re-parses every
 * setting, so calling it per request would re-emit these on every call. Keyed on
 * `env` identity because a warm isolate can outlive a deployment, and a new
 * deployment gets a new `env` object.
 */
let warnedEnv: unknown;

function reportConfigurationWarnings(env: Env): void {
  if (warnedEnv === env) return;
  warnedEnv = env;
  const logger = createLogger('api', 'Rexezuge-CloudflareWorkers/Mail-Meow', env);
  for (const warning of AppConfigReader.fromEnv(env).validate()) {
    logger.warn(warning);
  }
}

/**
The deployed Worker: HTTP API + SPA shell; the cron entry forwards to the cron Durable Object.
*/
class MailMeowWorker extends AbstractEntrypointWorker {
  protected readonly app: ApiApp;

  constructor() {
    super();
    this.app = createApiApp<Env, ApiVariables>({
      logger: (env) => createLogger('api', 'Rexezuge-CloudflareWorkers/Mail-Meow', env),
      docs: {
        info: {
          title: 'Mail-Meow API',
          version: '3.0.0',
          description:
            'Cloudflare Worker API for managing connected email/SNS applications and delivering messages. Routes under /user/* are protected by Cloudflare Access. Public delivery endpoints under /api/:api_key/* use a per-application API key embedded in the path. The OAuth2 callback under /api/oauth2/callback/:applicationId is public and secured by short-lived one-time state plus PKCE.',
        },
        // `/user/*` is documented as the kit's default `CloudflareAccess`. OpenAPI cannot put an apiKey in a path
        // segment, so the delivery scheme documents the `api_key` path parameter itself and says so.
        security: {
          apiKey: {
            ApiKeyInPath: {
              type: 'apiKey',
              in: 'header',
              name: 'X-Api-Key',
              description: 'The key is the `api_key` path segment of the URL, not a header.',
            },
          },
        },
      },
      // `/user/*` is account data and `/api/*` carries provider credentials: both are `no-store` (the default).
      d1: { binding: 'DB', bookmarks: { openSession, readBookmark, withBookmark }, paths: ['/user/*', '/api/*'] },
      errors: {
        dailyLimit: isD1DailyLimitError,
        // The raw error of a 5xx goes through the sanitizing logger, never as a bare value.
        reportUnhandled: (error, context) => logError('error', `Responding with a ${String(context.status)} (${context.route})`, error),
      },
      // Guards: the kit's defaults, with no excludes. A `/user/*` mutation needs a same-origin `Origin` (or
      // `Referer`) and a JSON body; `/api/*` delivery and the OAuth2 callback are not browser calls with ambient
      // credentials, so the origin guard (scoped to `/user/*`) never sees them, and they take JSON or no body.
      auth: {
        '/user/*': userAuthentication(),
        // The delivery endpoints only: the OAuth2 callback under `/api/oauth2/callback/*` is public.
        '/api/:api_key/email': apiKeyAuthentication(),
        '/api/:api_key/sns': apiKeyAuthentication(),
      },
      rateLimits: [
        // Before auth, per address: the callback is public and `state` / PKCE brute-force is the threat.
        { path: '/api/oauth2/callback/*', keyPrefix: 'public-callback', windowMs: 60_000, max: 30, key: 'ip' },
        // After auth, per account: a runaway client, not an attacker. Delivery is deliberately not limited: it is
        // authenticated by the path key, and a ceiling low enough to matter would bounce real mail the sender retries
        // into a second bounce. A per-key limit belongs in `ApiKeyService`, where the operator set the number.
        { path: '/user/*', keyPrefix: 'user-api', windowMs: 60_000, max: 300 },
      ],
      routes: (app, { hono }) => {
        registerUserRoutes(app);
        registerPublicRoutes(app);
        registerSpaShell(hono);
      },
    });
  }

  protected onRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    reportConfigurationWarnings(env);
    return Promise.resolve(this.app.fetch(request, env, ctx));
  }

  /**
   * The kit's default `onScheduled` forwards each tick to `CRON_TASKS`'s `global` instance.
   */
  protected override cronTasksNamespace(env: Env): DurableObjectNamespace {
    return env.CRON_TASKS;
  }
}

export { MailMeowWorker };
