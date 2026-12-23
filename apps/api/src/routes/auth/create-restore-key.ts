import type { Handler } from 'hono';
import { CreateRestoreKeyBodySchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { CreateRestoreKeyBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { createRestoreKey } from '../../services/auth/restore.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-AUTH-12 `POST /v1/auth/restore-key`: stores this Android session's restore key. */
export const createRestoreKeyRoute = defineRoute({
  method: 'post',
  path: '/auth/restore-key',
  operationId: 'createRestoreKey',
  tags: ['auth'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateRestoreKeyBodySchema } },
    },
  },
  responses: {
    204: { description: 'The key is stored, in place of the one the session had.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'There is no session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the session is over 24 hours old.',
      content: ERROR_RESPONSE,
    },
    422: { description: 'The nonce or the key cannot be used.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
    503: { description: 'Restore keys are not configured.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'auth.restoreKey', allowWhenSuspended: true },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'recent_sign_in_required',
    'nonce_invalid',
    'identity_token_invalid',
    'rate_limited',
    'provider_not_configured',
  ],
});

type CreateRestoreKeyInput = {
  in: { json: unknown };
  out: { json: CreateRestoreKeyBody };
};

/** The handler of E-AUTH-12. Never logged: the nonce and the credential. */
export function createRestoreKeyHandler(
  deps: Deps,
): Handler<RouterEnv, string, CreateRestoreKeyInput> {
  return async (c) => {
    const client = c.get('client');
    const viewer = c.get('viewer');
    if (client === null || viewer === null) {
      throw new Error('The middleware chain set no client or viewer.');
    }
    await createRestoreKey(deps, deps.env, {
      body: c.req.valid('json'),
      viewer,
      platform: client.value.platform,
      now: deps.clock.now(),
    });
    return c.body(null, 204);
  };
}
