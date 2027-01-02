import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  LogoutAllBodySchema,
  LogoutAllResultSchema,
} from '@citizenrun/shared';
import type { LogoutAllBody, LogoutAllResult } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { clearSessionCookie } from '../../middleware/session-cookie.ts';
import { publicSessionOptions } from '../../middleware/session.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { logoutAll } from '../../services/auth/logout.ts';
import { signedInOf } from '../me/get-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/**
 * E-AUTH-10 `POST /v1/auth/logout-all`: ends every session of the user, and with them every push
 * token; on the web the cookie is cleared. `keepThis`: every one but that of the request. The other
 * browsers get no part of the key of their private chats until a device of the person gives it back. One
 * that came back into them less than an hour ago stays as it is, unless a passkey was touched for it.
 */
export const logoutAllRoute = defineRoute({
  method: 'post',
  path: '/auth/logout-all',
  operationId: 'logoutAll',
  tags: ['auth'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: LogoutAllBodySchema } },
    },
  },
  responses: {
    200: {
      description:
        'With keepThis: every other session ended but the one that came back into the private chats last.',
      content: { 'application/json': { schema: LogoutAllResultSchema } },
    },
    204: {
      description:
        'Every session ended, and on the web the session cookie is cleared; with keepThis every other one.',
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'The request-forgery check failed, or the sign-in was not made for it where a passkey is the only way in.',
      content: ERROR_RESPONSE,
    },
    426: {
      description: 'The page does not say which store of private chats is its own, of several.',
      content: ERROR_RESPONSE,
    },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'auth.logout', allowWhenSuspended: true },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'recent_sign_in_required',
    'way_in_too_new',
    'upgrade_required',
    'rate_limited',
  ],
});

type LogoutAllInput = {
  in: { json: unknown };
  out: { json: LogoutAllBody };
};

/** The handler of E-AUTH-10. No token is ever logged. */
export function logoutAllHandler(deps: Deps): Handler<RouterEnv, string, LogoutAllInput> {
  return async (c) => {
    const { userId, sessionId, platform } = signedInOf(c);
    const { keepThis, store } = c.req.valid('json');
    const now = deps.clock.now();
    // A phone has no such store, and an app that is installed already does not say so (D-1271).
    const keptStore = platform === 'web' ? store : (store ?? null);
    const input = { userId, sessionId, keepThis, keptStore, now };
    const kept = await logoutAll(deps, input);
    if (platform === 'web' && !keepThis) {
      clearSessionCookie(c, publicSessionOptions(deps.env.PUBLIC_URL));
    }
    if (kept !== null) {
      return c.json<LogoutAllResult>({ keptUntil: kept.keptUntil.toISOString() }, 200);
    }
    return c.body(null, 204);
  };
}
