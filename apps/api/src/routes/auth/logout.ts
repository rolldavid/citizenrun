import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, LogoutBodySchema, LogoutResultSchema } from '@citizenrun/shared';
import type { LogoutBody, LogoutResult } from '@citizenrun/shared';
import { enqueueOf } from '../../deps.ts';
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
 * nothing of another one changes, and the 200 says that nothing ended and whose session is here. An
 * answer to a later try (`again`) sets no cookie, because the browser may have a new one by the time
 * it arrives, and takes no push token away, because the person may be signed in again with it.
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
    200: {
      description: 'Nothing ended: the request came with another session than the one it names.',
      content: { 'application/json': { schema: LogoutResultSchema } },
    },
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
    const isAgain = body.again === true;
    let other: LogoutResult | null = null;
    if (viewer !== null && body.signedInAt !== undefined) {
      const isNamed = viewer.authenticatedAt.getTime() === Date.parse(body.signedInAt);
      if (!isNamed) {
        const signedInAt = viewer.authenticatedAt.toISOString();
        other = { ended: false, personId: viewer.userId, signedInAt };
      }
    }
    if (other === null) {
      await logout(
        deps.db,
        session === null || viewer === null
          ? null
          : { sessionId: session.id, userId: viewer.userId },
        isAgain ? null : (body.pushToken ?? null),
        enqueueOf(deps),
      );
    }
    if (isAgain) {
      // The session middleware may have set one: the cleared cookie of a session that is over.
      c.header('Set-Cookie', undefined);
    } else if (other === null && c.get('client')?.value.platform === 'web') {
      clearSessionCookie(c, publicSessionOptions(deps.env.PUBLIC_URL));
    }
    return other === null ? c.body(null, 204) : c.json(other, 200);
  };
}
