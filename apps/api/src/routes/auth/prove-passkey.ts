import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, ProvePasskeyBodySchema } from '@citizenrun/shared';
import type { ProvePasskeyBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { provePasskey } from '../../services/auth/passkeys.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/auth/passkey/prove`: notes in the session that a passkey of the account was touched. */
export const provePasskeyRoute = defineRoute({
  method: 'post',
  path: '/auth/passkey/prove',
  operationId: 'provePasskey',
  tags: ['auth'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ProvePasskeyBodySchema } },
    },
  },
  responses: {
    204: { description: 'The touch is noted; the session stays as it is.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'The request-forgery check failed.', content: ERROR_RESPONSE },
    422: { description: 'The challenge or the passkey cannot be used.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'auth.passkeyProve', allowWhenSuspended: true },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'identity_token_invalid',
    'nonce_invalid',
    'passkey_unknown',
    'rate_limited',
  ],
});

type ProvePasskeyInput = { in: { json: unknown }; out: { json: ProvePasskeyBody } };

/** The handler of `provePasskey`. Never logged: the challenge and the passkey. */
export function provePasskeyHandler(deps: Deps): Handler<RouterEnv, string, ProvePasskeyInput> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await provePasskey(deps, deps.env, {
      body: c.req.valid('json'),
      viewer,
      now: deps.clock.now(),
    });
    return c.body(null, 204);
  };
}
