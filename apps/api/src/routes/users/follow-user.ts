import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  FollowUserParamsSchema,
  FollowUserResponseSchema,
} from '@citizenrun/shared';
import type { FollowUserParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { followUser } from '../../services/users/follows.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-USR-05 `POST /v1/users/:id/follow`: follows a user; a repeat answers the same. */
export const followUserRoute = defineRoute({
  method: 'post',
  path: '/users/{id}/follow',
  operationId: 'followUser',
  tags: ['users'],
  request: { params: FollowUserParamsSchema },
  responses: {
    200: {
      description: 'The viewer follows the user; the answer carries their follower count.',
      content: { 'application/json': { schema: FollowUserResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No user with that id can be shown.', content: ERROR_RESPONSE },
    422: { description: 'Users cannot follow themselves.', content: ERROR_RESPONSE },
    429: {
      description: 'The daily follow limit is reached, or too many requests.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'follow.write' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'cannot_follow_self',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type FollowUserInput = {
  in: { param: Record<string, string> };
  out: { param: FollowUserParams };
};

/** The handler of E-USR-05. */
export function followUserHandler(deps: Deps): Handler<RouterEnv, string, FollowUserInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    return respond(c, FollowUserResponseSchema, await followUser(deps, viewer, id, now));
  };
}
