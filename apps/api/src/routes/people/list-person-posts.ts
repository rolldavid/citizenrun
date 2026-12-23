import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListPersonPostsParamsSchema,
  ListPersonPostsQuerySchema,
  PostViewPageSchema,
} from '@citizenrun/shared';
import type { ListPersonPostsParams, ListPersonPostsQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { LOGGED_OUT_VIEWER_CACHE_CONTROL } from '../../services/civic/cache.ts';
import { listPersonPosts } from '../../services/people/person-posts.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-PPL-02 `GET /v1/people/:id/posts`: the posts that tag the person, newest first. */
export const listPersonPostsRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/posts',
  operationId: 'listPersonPosts',
  tags: ['people'],
  request: {
    params: ListPersonPostsParamsSchema,
    query: ListPersonPostsQuerySchema,
  },
  responses: {
    200: {
      description:
        'One page of the posts that tag the person, newest first; a merged person answers the survivor.',
      content: { 'application/json': { schema: PostViewPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: {
      description: 'No person has that id, or the person has no profile.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'civic_read', public: true },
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

type ListPersonPostsInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: ListPersonPostsParams; query: ListPersonPostsQuery };
};

/** The handler of E-PPL-02. A logged-out answer is private to the browser (L-cache-headers). */
export function listPersonPostsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListPersonPostsInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    const page = await listPersonPosts(deps, viewer, id, query);
    if (viewer === null) {
      c.header('Cache-Control', LOGGED_OUT_VIEWER_CACHE_CONTROL);
    }
    return respond(c, PostViewPageSchema, page);
  };
}
