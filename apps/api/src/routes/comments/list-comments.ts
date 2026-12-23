import type { Handler } from 'hono';
import {
  CommentViewPageSchema,
  ErrorEnvelopeSchema,
  ListCommentsParamsSchema,
  ListCommentsQuerySchema,
} from '@citizenrun/shared';
import type { ListCommentsParams, ListCommentsQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listComments } from '../../services/comments/list-comments.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-CMT-01 `GET /v1/posts/:id/comments`: a post's top-level comments, oldest first, with reply previews. */
export const listCommentsRoute = defineRoute({
  method: 'get',
  path: '/posts/{id}/comments',
  operationId: 'listComments',
  tags: ['comments'],
  request: { params: ListCommentsParamsSchema, query: ListCommentsQuerySchema },
  responses: {
    200: {
      description:
        'One page of top-level comments, oldest first, each with its reply count and first two replies.',
      content: { 'application/json': { schema: CommentViewPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: { description: 'No post the viewer may see has that id.', content: ERROR_RESPONSE },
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

type ListCommentsInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: ListCommentsParams; query: ListCommentsQuery };
};

/** The handler of E-CMT-01. */
export function listCommentsHandler(deps: Deps): Handler<RouterEnv, string, ListCommentsInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const page = await listComments(deps, c.get('viewer'), id, query);
    return respond(c, CommentViewPageSchema, page);
  };
}
