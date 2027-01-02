import type { Context, Handler } from 'hono';
import { ErrorEnvelopeSchema, WaitForWayInBodySchema } from '@citizenrun/shared';
import type { WaitForWayInBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { waitForWayIn } from '../../services/auth/wait-for-way-in.ts';
import { cancelWayIn } from '../../services/auth/waiting-way-in.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

function viewerOf(c: Context<RouterEnv>): Viewer {
  const viewer = c.get('viewer');
  if (viewer === null) {
    throw new Error('The middleware chain set no viewer.');
  }
  return viewer;
}

/** `POST /v1/me/waiting-way-in`: asks for a new way in where the only passkey is lost (D-1235). */
export const waitForWayInRoute = defineRoute({
  method: 'post',
  path: '/me/waiting-way-in',
  operationId: 'waitForWayIn',
  tags: ['me'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: WaitForWayInBodySchema } },
    },
  },
  responses: {
    204: { description: 'It signs the user in after seven days, unless something ends it before.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'The request-forgery check failed, the address is refused, or the account has another way in.',
      content: ERROR_RESPONSE,
    },
    409: {
      description: 'One waits already, or the address belongs to an account.',
      content: ERROR_RESPONSE,
    },
    422: {
      description: 'The challenge, the passkey or the code cannot be used.',
      content: ERROR_RESPONSE,
    },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'me.addWayIn' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'recent_sign_in_required',
    'account_suspended',
    'account_banned',
    'email_already_set',
    'email_in_use',
    'way_in_waiting',
    'identity_token_invalid',
    'nonce_invalid',
    'code_expired',
    'code_invalid',
    'code_attempts_exhausted',
    'rate_limited',
  ],
});

type WaitForWayInInput = { in: { json: unknown }; out: { json: WaitForWayInBody } };

/** The handler of `waitForWayIn`. Never logged: the challenge, the passkey, the token and the code. */
export function waitForWayInHandler(deps: Deps): Handler<RouterEnv, string, WaitForWayInInput> {
  return async (c) => {
    await waitForWayIn(deps, deps.env, {
      body: c.req.valid('json'),
      viewer: viewerOf(c),
      now: deps.clock.now(),
    });
    return c.body(null, 204);
  };
}

/**
 * `DELETE /v1/me/waiting-way-in`: takes the request back, from the device that made it or one that signed in
 * with a way that was old already (D-1257).
 */
export const cancelWayInRoute = defineRoute({
  method: 'delete',
  path: '/me/waiting-way-in',
  operationId: 'cancelWayIn',
  tags: ['me'],
  responses: {
    204: { description: 'Nothing waits any more.' },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or an older way in has to end it.',
      content: ERROR_RESPONSE,
    },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'me.removeWayIn', allowWhenSuspended: true },
  errors: [
    'unauthenticated',
    'origin_rejected',
    'recent_sign_in_required',
    'older_way_in_required',
    'rate_limited',
  ],
});

/** The handler of `cancelWayIn`. */
export function cancelWayInHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const { userId, sessionId } = viewerOf(c);
    await cancelWayIn(deps, { userId, sessionId, now: deps.clock.now() });
    return c.body(null, 204);
  };
}
