import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  FollowListItemPageSchema,
  ListUserFollowingParamsSchema,
  ListUserFollowingQuerySchema,
} from '@citizenrun/shared';
import type { ListUserFollowingParams, ListUserFollowingQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listUserFollowing } from '../../services/users/follow-lists.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-USR-04 `GET /v1/users/:handle/following`: the users, people and offices the user follows. */
export const listUserFollowingRoute = defineRoute({
  method: 'get',
  path: '/users/{handle}/following',
  operationId: 'listUserFollowing',
  tags: ['users'],
  request: { params: ListUserFollowingParamsSchema, query: ListUserFollowingQuerySchema },
  responses: {
    200: {
      description:
        'One page of what the user follows: offices and unclaimed people to the user alone, and at most 1,000 entries to anyone else.',
      content: { 'application/json': { schema: FollowListItemPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    404: { description: 'No user with that handle can be shown.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'social.list' },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'unauthenticated',
    'not_found',
    'upgrade_required',
    'rate_limited',
  ],
});

type ListUserFollowingInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: ListUserFollowingParams; query: ListUserFollowingQuery };
};

/** The handler of E-USR-04. */
export function listUserFollowingHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListUserFollowingInput> {
  return async (c) => {
    const { handle } = c.req.valid('param');
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    return respond(
      c,
      FollowListItemPageSchema,
      await listUserFollowing(deps, viewer, handle, query, now),
    );
  };
}
