import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, LogoutBodySchema } from '@citizenrun/shared';
import type { LogoutBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { clearSessionCookie } from '../../middleware/session-cookie.ts';
import { publicSessionOptions } from '../../middleware/session.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { logout } from '../../services/auth/logout.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/**
 * E-AUTH-09 `POST /v1/auth/logout`: ends this session and deletes this device's push token; on the
 * web the cookie is cleared. With `signedInAt` it ends only the session signed in at that moment:
 * another one belongs to whoever came since, and nothing of it changes. An answer to a later try
 * (`again`) sets no cookie, because the browser may have a new one by the time it arrives.
 */
export const logoutRoute = defineRoute({
  method: 'post',
  path: '/auth/logout',
  operationId: 'logout',
  tags: ['auth'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: LogoutBodySchema } },
    },
  },
  responses: {
    204: { description: 'Signed out; on the web the session cookie is cleared.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'The bearer token does not resolve.', content: ERROR_RESPONSE },
    403: { description: 'The request-forgery check failed.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: {
    auth: 'optional',
    rateLimit: 'auth.logout',
    public: true,
    allowWhenSuspended: true,
  },
  errors: ['invalid_request', 'unauthenticated', 'origin_rejected', 'rate_limited'],
});

type LogoutInput = {
  in: { json: unknown };
  out: { json: LogoutBody };
};

/** The handler of E-AUTH-09. Neither the session token nor the push token is ever logged. */
export function logoutHandler(deps: Deps): Handler<RouterEnv, string, LogoutInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const session = c.get('session');
    const viewer = c.get('viewer');
    const isAnother =
      viewer !== null &&
      body.signedInAt !== undefined &&
      viewer.authenticatedAt.getTime() !== Date.parse(body.signedInAt);
    if (!isAnother) {
      await logout(
        deps.db,
        session === null || viewer === null
          ? null
          : { sessionId: session.id, userId: viewer.userId },
        body.pushToken ?? null,
      );
    }
    if (body.again === true) {
      // The session middleware may have set one: the cleared cookie of a session that is over.
      c.header('Set-Cookie', undefined);
    } else if (!isAnother && c.get('client')?.value.platform === 'web') {
      clearSessionCookie(c, publicSessionOptions(deps.env.PUBLIC_URL));
    }
    return c.body(null, 204);
  };
}
