import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  RestoreSessionBodySchema,
  SessionInfoSchema,
} from '@citizenrun/shared';
import type { RestoreSessionBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { parseAdminEmails } from '../../middleware/gates.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { answerSignIn } from '../../services/auth/complete-sign-in.ts';
import { endUnansweredSession, restoreSession } from '../../services/auth/restore.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-AUTH-13 `POST /v1/auth/restore`: signs a user in again on a new Android phone with a restore key. */
export const restoreSessionRoute = defineRoute({
  method: 'post',
  path: '/auth/restore',
  operationId: 'restoreSession',
  tags: ['auth'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RestoreSessionBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Signed in with a new session, which does not count as a recent sign-in.',
      content: { 'application/json': { schema: SessionInfoSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is being deleted.',
      content: ERROR_RESPONSE,
    },
    422: { description: 'The nonce or the key cannot be used.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
    503: { description: 'Restore keys are not configured.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'none', rateLimit: 'auth.token', public: true },
  errors: [
    'invalid_request',
    'origin_rejected',
    'account_deleting',
    'nonce_invalid',
    'identity_token_invalid',
    'rate_limited',
    'provider_not_configured',
  ],
});

type RestoreSessionInput = {
  in: { json: unknown };
  out: { json: RestoreSessionBody };
};

/** The handler of E-AUTH-13. Never logged: the nonce, the credential and the session token. */
export function restoreSessionHandler(deps: Deps): Handler<RouterEnv, string, RestoreSessionInput> {
  return async (c) => {
    const client = c.get('client');
    if (client === null) {
      throw new Error('The middleware chain set no client.');
    }
    const { platform } = client.value;
    const now = deps.clock.now();
    const { userId, session } = await restoreSession(deps, deps.env, {
      body: c.req.valid('json'),
      platform,
      now,
    });
    try {
      return await answerSignIn(c, deps, {
        userId,
        session,
        keptSession: null,
        created: false,
        provedEmail: null,
        platform,
        now,
        adminEmails: parseAdminEmails(deps.env.ADMIN_EMAILS),
        publicUrl: deps.env.PUBLIC_URL,
      });
    } catch (error) {
      await endUnansweredSession(deps, session.sessionId);
      // The new session ended before it was answered (a logout everywhere at the same moment), and its
      // key with it. This route never answers 401, which a client reads as its own session ending.
      if (error instanceof ApiError && error.code === 'unauthenticated') {
        throw new ApiError('identity_token_invalid');
      }
      throw error;
    }
  };
}
