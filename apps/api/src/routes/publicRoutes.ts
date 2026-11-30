import { registerContract } from '@rexezuge/http/hono';
import { publicContract } from '@mail-meow/contracts';
import { Tokens, createRequestScope } from '@mail-meow/backend-services/composition';
import type { ApiApp } from '../types/ApiContext';

function redirect(location: string): Response {
  return new Response(null, { status: 302, headers: { Location: location } });
}

/**
 * What mail systems and OAuth2 providers call.
 *
 * None of these is browser-originated with ambient credentials, which is why they
 * sit outside the `/user/*` origin guard (the guard's default scope); the
 * content-type and body-size guards still cover them. Authentication is the
 * auth middleware's job: the path API key for delivery (`apiKeyAuthentication`,
 * resolved before anything is sent), `state` and PKCE for the callback.
 */
function registerPublicRoutes(app: ApiApp): void {
  registerContract(app, publicContract, {
    oauth2Callback: async ({ params, query }, c) => {
      if (query.error) return redirect(`/user?oauth2=error&message=${encodeURIComponent(query.error)}`);
      // The contract's refinement guarantees `code` and `state` when there is no `error`.
      await createRequestScope(c.env)
        .get(Tokens.OAuth2AuthorizationService)
        .completeCallback({ applicationId: params.applicationId, code: query.code!, state: query.state! });
      return redirect(`/user?oauth2=connected&applicationId=${encodeURIComponent(params.applicationId)}`);
    },

    sendEmail: async ({ body }, c) => {
      await createRequestScope(c.env)
        .get(Tokens.MailDeliveryService)
        .sendEmailForApplication(c.get('ResolvedApplication'), body.to, body.subject, {
          text: body.text,
          html: body.html,
        });
      return { message: 'The email was sent successfully.' };
    },

    sendSns: async ({ body }, c) => {
      const messageId = await createRequestScope(c.env)
        .get(Tokens.SnsDeliveryService)
        .publishForApplication(c.get('ResolvedApplication'), body.message, body.subject);
      return { message: 'The message was published successfully.', messageId };
    },
  });
}

export { registerPublicRoutes };
