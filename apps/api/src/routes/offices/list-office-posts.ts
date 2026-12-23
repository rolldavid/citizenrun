import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListOfficePostsParamsSchema,
  ListOfficePostsQuerySchema,
  PostViewPageSchema,
} from '@citizenrun/shared';
import type { ListOfficePostsParams, ListOfficePostsQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { LOGGED_OUT_VIEWER_CACHE_CONTROL } from '../../services/civic/cache.ts';
import { listOfficePosts } from '../../services/offices/office-posts.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-OFF-03 `GET /v1/offices/:id/posts`: the posts that tag the office, newest first. */
export const listOfficePostsRoute = defineRoute({
  method: 'get',
  path: '/offices/{id}/posts',
  operationId: 'listOfficePosts',
  tags: ['offices'],
  request: {
    params: ListOfficePostsParamsSchema,
    query: ListOfficePostsQuerySchema,
  },
  responses: {
    200: {
      description: 'One page of the posts that tag the office, newest first.',
      content: { 'application/json': { schema: PostViewPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: { description: 'No office has that id.', content: ERROR_RESPONSE },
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

type ListOfficePostsInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: ListOfficePostsParams; query: ListOfficePostsQuery };
};

/** The handler of E-OFF-03. A logged-out answer is private to the browser (L-cache-headers). */
export function listOfficePostsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListOfficePostsInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    const page = await listOfficePosts(deps, viewer, id, query);
    if (viewer === null) {
      c.header('Cache-Control', LOGGED_OUT_VIEWER_CACHE_CONTROL);
    }
    return respond(c, PostViewPageSchema, page);
  };
}
