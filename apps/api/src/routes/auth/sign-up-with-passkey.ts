import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  SessionInfoSchema,
  SignUpWithPasskeyBodySchema,
} from '@citizenrun/shared';
import type { SignUpWithPasskeyBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { parseAdminEmails } from '../../middleware/gates.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { answerSignIn } from '../../services/auth/complete-sign-in.ts';
import { signUpWithPasskey } from '../../services/auth/passkeys.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/auth/passkey/sign-up`: creates an account with a passkey alone and signs it in. */
export const signUpWithPasskeyRoute = defineRoute({
  method: 'post',
  path: '/auth/passkey/sign-up',
  operationId: 'signUpWithPasskey',
  tags: ['auth'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: SignUpWithPasskeyBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Signed in; on the web the session cookie is set and the token is null.',
      content: { 'application/json': { schema: SessionInfoSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the sign-up is refused.',
      content: ERROR_RESPONSE,
    },
    422: {
      description: 'The challenge, the passkey or the sign-up details cannot be used.',
      content: ERROR_RESPONSE,
    },
    429: { description: 'Too many requests or sign-ups.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'auth.token', public: true, allowWhenSuspended: true },
  errors: [
    'invalid_request',
    'origin_rejected',
    'signups_closed',
    'unavailable_in_state',
    'age_signal_required',
    'identity_token_invalid',
    'nonce_invalid',
    'consent_version_outdated',
    'rate_limited',
    'signup_limit_reached',
  ],
});

type SignUpWithPasskeyInput = { in: { json: unknown }; out: { json: SignUpWithPasskeyBody } };

/** The handler of `signUpWithPasskey`. Never logged: the challenge and the passkey. */
export function signUpWithPasskeyHandler(
  deps: Deps,
): Handler<RouterEnv, string, SignUpWithPasskeyInput> {
  return async (c) => {
    const client = c.get('client');
    const addrHash = c.get('addrHash');
    if (client === null || addrHash === null) {
      throw new Error('The middleware chain set no client or address hash.');
    }
    const now = deps.clock.now();
    const { platform } = client.value;
    const session = c.get('session');
    const result = await signUpWithPasskey(deps, deps.env, {
      body: c.req.valid('json'),
      session: session === null ? null : { id: session.id },
      platform,
      addrHash,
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
