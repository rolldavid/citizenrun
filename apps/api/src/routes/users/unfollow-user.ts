import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  UnfollowUserParamsSchema,
  UnfollowUserResponseSchema,
} from '@citizenrun/shared';
import type { UnfollowUserParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { unfollowUser } from '../../services/users/follows.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-USR-06 `DELETE /v1/users/:id/follow`: ends the follow of the user and of the person they own. */
export const unfollowUserRoute = defineRoute({
  method: 'delete',
  path: '/users/{id}/follow',
  operationId: 'unfollowUser',
  tags: ['users'],
  request: { params: UnfollowUserParamsSchema },
  responses: {
    200: {
      description: 'The viewer does not follow the user; the answer carries their follower count.',
      content: { 'application/json': { schema: UnfollowUserResponseSchema } },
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
  meta: { auth: 'user', rateLimit: 'follow.write' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'rate_limited',
  ],
});

type UnfollowUserInput = {
  in: { param: Record<string, string> };
  out: { param: UnfollowUserParams };
};

/** The handler of E-USR-06. */
export function unfollowUserHandler(deps: Deps): Handler<RouterEnv, string, UnfollowUserInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    return respond(
      c,
      UnfollowUserResponseSchema,
      await unfollowUser(deps, viewer, id, deps.clock.now()),
    );
  };
}
