import type { Handler } from 'hono';
import {
  BlockUserParamsSchema,
  BlockUserResponseSchema,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { BlockUserParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { blockUser } from '../../services/users/blocks.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-USR-07 `POST /v1/users/:id/block`: blocks a user and removes what the pair shared. */
export const blockUserRoute = defineRoute({
  method: 'post',
  path: '/users/{id}/block',
  operationId: 'blockUser',
  tags: ['users'],
  request: { params: BlockUserParamsSchema },
  responses: {
    200: {
      description: 'The viewer blocks the user.',
      content: { 'application/json': { schema: BlockUserResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No user with that id can be blocked.', content: ERROR_RESPONSE },
    422: { description: 'Users cannot block themselves.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'block.write' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'cannot_block_self',
    'rate_limited',
  ],
});

type BlockUserInput = {
  in: { param: Record<string, string> };
  out: { param: BlockUserParams };
};

/** The handler of E-USR-07. */
export function blockUserHandler(deps: Deps): Handler<RouterEnv, string, BlockUserInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    return respond(c, BlockUserResponseSchema, await blockUser(deps, viewer, id, now));
  };
}
