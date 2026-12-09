import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListUserFollowersParamsSchema,
  ListUserFollowersQuerySchema,
  UserSummaryPageSchema,
} from '@citizenrun/shared';
import type { ListUserFollowersParams, ListUserFollowersQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listUserFollowers } from '../../services/users/follow-lists.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-USR-03 `GET /v1/users/:handle/followers`: who follows the user or the person they own. */
export const listUserFollowersRoute = defineRoute({
  method: 'get',
  path: '/users/{handle}/followers',
  operationId: 'listUserFollowers',
  tags: ['users'],
  request: { params: ListUserFollowersParamsSchema, query: ListUserFollowersQuerySchema },
  responses: {
    200: {
      description: "One page of the user's followers; anyone but the user sees at most 1,000.",
      content: { 'application/json': { schema: UserSummaryPageSchema } },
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

type ListUserFollowersInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: ListUserFollowersParams; query: ListUserFollowersQuery };
};

/** The handler of E-USR-03. */
export function listUserFollowersHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListUserFollowersInput> {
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
      UserSummaryPageSchema,
      await listUserFollowers(deps, viewer, handle, query, now),
    );
  };
}
