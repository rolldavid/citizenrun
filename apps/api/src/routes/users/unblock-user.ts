import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  UnblockUserParamsSchema,
  UnblockUserResponseSchema,
} from '@citizenrun/shared';
import type { UnblockUserParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { unblockUser } from '../../services/users/blocks.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-USR-08 `DELETE /v1/users/:id/block`: removes the viewer's block; nothing it removed comes back. */
export const unblockUserRoute = defineRoute({
  method: 'delete',
  path: '/users/{id}/block',
  operationId: 'unblockUser',
  tags: ['users'],
  request: { params: UnblockUserParamsSchema },
  responses: {
    200: {
      description: 'The viewer does not block the user.',
      content: { 'application/json': { schema: UnblockUserResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No user has that id.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'block.write' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'rate_limited',
  ],
});

type UnblockUserInput = {
  in: { param: Record<string, string> };
  out: { param: UnblockUserParams };
};

/** The handler of E-USR-08. */
export function unblockUserHandler(deps: Deps): Handler<RouterEnv, string, UnblockUserInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    return respond(c, UnblockUserResponseSchema, await unblockUser(deps, viewer, id));
  };
}
