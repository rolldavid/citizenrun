import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListUserPostsParamsSchema,
  ListUserPostsQuerySchema,
  PostViewPageSchema,
} from '@citizenrun/shared';
import type { ListUserPostsParams, ListUserPostsQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listUserPosts } from '../../services/users/user-posts.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-USR-02 `GET /v1/users/:handle/posts`: the user's grid of original posts, newest first. */
export const listUserPostsRoute = defineRoute({
  method: 'get',
  path: '/users/{handle}/posts',
  operationId: 'listUserPosts',
  tags: ['users'],
  request: { params: ListUserPostsParamsSchema, query: ListUserPostsQuerySchema },
  responses: {
    200: {
      description: "One page of the user's posts.",
      content: { 'application/json': { schema: PostViewPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: { description: 'No user with that handle can be shown.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', public: true, rateLimit: 'social.publicRead' },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type ListUserPostsInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: ListUserPostsParams; query: ListUserPostsQuery };
};

/** The handler of E-USR-02. */
export function listUserPostsHandler(deps: Deps): Handler<RouterEnv, string, ListUserPostsInput> {
  return async (c) => {
    const { handle } = c.req.valid('param');
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    const now = deps.clock.now();
    return respond(c, PostViewPageSchema, await listUserPosts(deps, viewer, handle, query, now));
  };
}
