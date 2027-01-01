import type { Context, Handler } from 'hono';
import { z } from '@hono/zod-openapi';
import {
  AddPasskeyBodySchema,
  ErrorEnvelopeSchema,
  PasskeyIdSchema,
  PasskeyListSchema,
  RemovableSignInMethodSchema,
} from '@citizenrun/shared';
import type { AddPasskeyBody, RemovableSignInMethod } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import {
  addPasskey,
  listPasskeys,
  removePasskey,
  removeSignInMethod,
} from '../../services/auth/passkeys.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

function viewerOf(c: Context<RouterEnv>): Viewer {
  const viewer = c.get('viewer');
  if (viewer === null) {
    throw new Error('The middleware chain set no viewer.');
  }
  return viewer;
}

/** `GET /v1/me/passkeys`: the passkeys that sign the user in. */
export const listPasskeysRoute = defineRoute({
  method: 'get',
  path: '/me/passkeys',
  operationId: 'listPasskeys',
  tags: ['me'],
  responses: {
    200: {
      description: "The user's passkeys, oldest first.",
      content: { 'application/json': { schema: PasskeyListSchema } },
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'me.read' },
  errors: ['unauthenticated', 'rate_limited'],
});

/** The handler of `listPasskeys`. */
export function listPasskeysHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) =>
    respond(c, PasskeyListSchema, await listPasskeys(deps.db, viewerOf(c).userId));
}

/** `POST /v1/me/passkeys`: adds a passkey to the account. */
export const addPasskeyRoute = defineRoute({
  method: 'post',
  path: '/me/passkeys',
  operationId: 'addPasskey',
  tags: ['me'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: AddPasskeyBodySchema } },
    },
  },
  responses: {
    204: { description: 'The passkey signs the user in from now on.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'The request-forgery check failed, or the sign-in is not recent enough or used a way that is too new.',
      content: ERROR_RESPONSE,
    },
    409: { description: 'The account has the most it may have.', content: ERROR_RESPONSE },
    422: { description: 'The challenge or the passkey cannot be used.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'me.addWayIn', recentSignIn: '15m' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'recent_sign_in_required',
    'older_way_in_required',
    'account_suspended',
    'identity_token_invalid',
    'nonce_invalid',
    'passkey_limit_reached',
    'rate_limited',
  ],
});

type AddPasskeyInput = { in: { json: unknown }; out: { json: AddPasskeyBody } };

/** The handler of `addPasskey`. Never logged: the challenge and the passkey. */
export function addPasskeyHandler(deps: Deps): Handler<RouterEnv, string, AddPasskeyInput> {
  return async (c) => {
    await addPasskey(deps, deps.env, {
      body: c.req.valid('json'),
      viewer: viewerOf(c),
      now: deps.clock.now(),
    });
    return c.body(null, 204);
  };
}

/** `DELETE /v1/me/passkeys/{id}`: takes a passkey off the account, after a sign-in made for it. */
export const removePasskeyRoute = defineRoute({
  method: 'delete',
  path: '/me/passkeys/{id}',
  operationId: 'removePasskey',
  tags: ['me'],
  request: { params: z.object({ id: PasskeyIdSchema }) },
  responses: {
    204: { description: 'The passkey signs in no more.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'The request-forgery check failed, or the sign-in was not made for this or with a way that is too new.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'The account has no such passkey.', content: ERROR_RESPONSE },
    409: { description: 'It is the last way to sign in.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'me.removeWayIn' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'recent_sign_in_required',
    'way_in_too_new',
    'not_found',
    'last_sign_in_method',
    'rate_limited',
  ],
});

type RemovePasskeyInput = { in: { param: { id: string } }; out: { param: { id: string } } };

/** The handler of `removePasskey`. */
export function removePasskeyHandler(deps: Deps): Handler<RouterEnv, string, RemovePasskeyInput> {
  return async (c) => {
    await removePasskey(deps, {
      viewer: viewerOf(c),
      credentialId: c.req.valid('param').id,
      now: deps.clock.now(),
    });
    return c.body(null, 204);
  };
}

/** `DELETE /v1/me/sign-in-methods/{method}`: takes the address or Google off the account. */
export const removeSignInMethodRoute = defineRoute({
  method: 'delete',
  path: '/me/sign-in-methods/{method}',
  operationId: 'removeSignInMethod',
  tags: ['me'],
  request: { params: z.object({ method: RemovableSignInMethodSchema }) },
  responses: {
    204: { description: 'It signs in no more.' },
    400: {
      description: 'The request is not valid, or the address belongs to a connected provider.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'The request-forgery check failed, or the sign-in was not made for this or with a way that is too new.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'The account does not have it.', content: ERROR_RESPONSE },
    409: { description: 'It is the last way to sign in.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
    503: {
      description: 'The address could not be told, and stays.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'user', rateLimit: 'me.removeWayIn', recentSignIn: '15m' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'recent_sign_in_required',
    'way_in_too_new',
    'account_suspended',
    'not_found',
    'last_sign_in_method',
    'rate_limited',
    'unavailable',
  ],
});

type RemoveSignInMethodInput = {
  in: { param: { method: string } };
  out: { param: { method: RemovableSignInMethod } };
};

/** The handler of `removeSignInMethod`. */
export function removeSignInMethodHandler(
  deps: Deps,
): Handler<RouterEnv, string, RemoveSignInMethodInput> {
  return async (c) => {
    await removeSignInMethod(deps, {
      viewer: viewerOf(c),
      method: c.req.valid('param').method,
    });
    return c.body(null, 204);
  };
}
