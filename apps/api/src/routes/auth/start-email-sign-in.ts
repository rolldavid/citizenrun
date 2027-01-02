import type { Handler } from 'hono';
import {
  EmailStartResultSchema,
  ErrorEnvelopeSchema,
  StartEmailSignInBodySchema,
} from '@citizenrun/shared';
import type { StartEmailSignInBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { readMarks } from '../../middleware/device-marks.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { startEmailSignIn } from '../../services/auth/email-codes.ts';
import { readPressedLink } from '../../web/not-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-AUTH-01 `POST /v1/auth/email/start`: sends a sign-in code, or resends one. */
export const startEmailSignInRoute = defineRoute({
  method: 'post',
  path: '/auth/email/start',
  operationId: 'startEmailSignIn',
  tags: ['auth'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: StartEmailSignInBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The challenge, its expiry and the earliest resend.',
      content: { 'application/json': { schema: EmailStartResultSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'The session named in the request is over.', content: ERROR_RESPONSE },
    403: { description: 'The request-forgery check failed.', content: ERROR_RESPONSE },
    422: { description: 'Email to this address is not deliverable.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
    503: {
      description: 'Email sign-in is paused, or the mail provider failed.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'optional', rateLimit: 'auth.emailStart', public: true, allowWhenSuspended: true },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'origin_rejected',
    'email_undeliverable',
    'rate_limited',
    'email_signin_paused',
    'unavailable',
  ],
});

type StartEmailSignInInput = {
  in: { json: unknown };
  out: { json: StartEmailSignInBody };
};

/** The handler of E-AUTH-01. Neither the body nor a mark is ever logged. */
export function startEmailSignInHandler(
  deps: Deps,
): Handler<RouterEnv, string, StartEmailSignInInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const result = await startEmailSignIn(deps, deps.env, {
      email: body.email,
      pendingToken: body.pendingToken ?? null,
      viewer: c.get('viewer'),
      pressed: readPressedLink(c, deps.env.PUBLIC_URL),
      marks: readMarks(c, deps.env.PUBLIC_URL),
      now: deps.clock.now(),
    });
    return respond(c, EmailStartResultSchema, result);
  };
}
