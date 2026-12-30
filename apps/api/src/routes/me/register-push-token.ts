import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, RegisterPushTokenBodySchema } from '@citizenrun/shared';
import type { RegisterPushTokenBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { clientVersionText } from '../../middleware/client-version.ts';
import { registerPushToken } from '../../services/me/push-tokens.ts';
import { signedInOf } from './get-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-ME-15 `POST /v1/me/push-tokens`: stores this phone's push token and zone for the session. */
export const registerPushTokenRoute = defineRoute({
  method: 'post',
  path: '/me/push-tokens',
  operationId: 'registerPushToken',
  tags: ['me'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RegisterPushTokenBodySchema } },
    },
  },
  responses: {
    204: { description: 'The token is stored for this session.' },
    400: { description: 'The token or the zone is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'The request-forgery check failed.', content: ERROR_RESPONSE },
    422: { description: 'A web session has no push.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'me.pushToken', allowWhenSuspended: true },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'push_not_supported',
    'rate_limited',
  ],
});

type RegisterPushTokenInput = {
  in: { json: unknown };
  out: { json: RegisterPushTokenBody };
};

/** The handler of E-ME-15. The token and the zone are never logged. */
export function registerPushTokenHandler(
  deps: Deps,
): Handler<RouterEnv, string, RegisterPushTokenInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const signedIn = signedInOf(c);
    // A web client, or a session made on the web, has no push; otherwise the session's own
    // platform is the device's.
    const sessionPlatform = c.get('viewer')?.platform ?? signedIn.platform;
    const platform = signedIn.platform === 'web' ? 'web' : sessionPlatform;
    await registerPushToken(
      deps.db,
      { userId: signedIn.userId, sessionId: signedIn.sessionId, platform },
      {
        token: body.token,
        timezone: body.timezone,
        clientVersion: clientVersionText(c.req.header('X-OS-Client')),
      },
      deps.clock.now(),
    );
    return c.body(null, 204);
  };
}
