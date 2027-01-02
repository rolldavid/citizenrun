import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  SessionInfoSchema,
  SignInWithPasskeyBodySchema,
} from '@citizenrun/shared';
import type { SignInWithPasskeyBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { parseAdminEmails } from '../../middleware/gates.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { answerSignIn } from '../../services/auth/complete-sign-in.ts';
import { signInWithPasskey } from '../../services/auth/passkeys.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/auth/passkey/sign-in`: signs in with a passkey, or confirms with one who is there. */
export const signInWithPasskeyRoute = defineRoute({
  method: 'post',
  path: '/auth/passkey/sign-in',
  operationId: 'signInWithPasskey',
  tags: ['auth'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: SignInWithPasskeyBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Signed in; on the web the session cookie is set and the token is null.',
      content: { 'application/json': { schema: SessionInfoSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'The intent needs a session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is being deleted.',
      content: ERROR_RESPONSE,
    },
    409: {
      description: 'The passkey is of another account, or does not work yet.',
      content: ERROR_RESPONSE,
    },
    422: { description: 'The challenge or the passkey cannot be used.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'auth.token', public: true, allowWhenSuspended: true },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_deleting',
    'reauth_mismatch',
    'identity_token_invalid',
    'nonce_invalid',
    'passkey_unknown',
    'passkey_removed',
    'way_in_waiting',
    'rate_limited',
  ],
});

type SignInWithPasskeyInput = { in: { json: unknown }; out: { json: SignInWithPasskeyBody } };

/** The handler of `signInWithPasskey`. Never logged: the challenge and the passkey. */
export function signInWithPasskeyHandler(
  deps: Deps,
): Handler<RouterEnv, string, SignInWithPasskeyInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (body.intent === 'reauth' && viewer === null) {
      throw new ApiError('unauthenticated');
    }
    const client = c.get('client');
    if (client === null) {
      throw new Error('The middleware chain set no client.');
    }
    const now = deps.clock.now();
    const { platform } = client.value;
    const session = c.get('session');
    const result = await signInWithPasskey(deps, deps.env, {
      body,
      viewer,
      session: session === null ? null : { id: session.id },
      platform,
      now,
    });
    return answerSignIn(c, deps, {
      userId: result.userId,
      session: result.session,
      keptSession: null,
      created: result.created,
      provedEmail: null,
      platform,
      now,
      adminEmails: parseAdminEmails(deps.env.ADMIN_EMAILS),
      publicUrl: deps.env.PUBLIC_URL,
    });
  };
}
