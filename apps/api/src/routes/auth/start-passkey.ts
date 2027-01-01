import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  PasskeyChallengeSchema,
  StartPasskeyBodySchema,
} from '@citizenrun/shared';
import type { StartPasskeyBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { startPasskey } from '../../services/auth/passkeys.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/auth/passkey/challenge`: what a browser is asked with before a passkey is touched. */
export const startPasskeyRoute = defineRoute({
  method: 'post',
  path: '/auth/passkey/challenge',
  operationId: 'startPasskey',
  tags: ['auth'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: StartPasskeyBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'A challenge that is good once, for this purpose.',
      content: { 'application/json': { schema: PasskeyChallengeSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'The purpose needs a session.', content: ERROR_RESPONSE },
    403: {
      description:
        'The request-forgery check failed, or the way that signed in is too new to add another.',
      content: ERROR_RESPONSE,
    },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: {
    auth: 'optional',
    rateLimit: 'auth.passkeyChallenge',
    public: true,
    allowWhenSuspended: true,
  },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'recent_sign_in_required',
    'older_way_in_required',
    'rate_limited',
  ],
});

type StartPasskeyInput = { in: { json: unknown }; out: { json: StartPasskeyBody } };

/** The handler of `startPasskey`. Never logged: the challenge. */
export function startPasskeyHandler(deps: Deps): Handler<RouterEnv, string, StartPasskeyInput> {
  return async (c) => {
    const client = c.get('client');
    if (client === null) {
      throw new Error('The middleware chain set no client.');
    }
    const challenge = await startPasskey(deps, deps.env, {
      purpose: c.req.valid('json').purpose,
      viewer: c.get('viewer'),
      platform: client.value.platform,
      now: deps.clock.now(),
    });
    return respond(c, PasskeyChallengeSchema, challenge);
  };
}
