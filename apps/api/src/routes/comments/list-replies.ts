import type { Handler } from 'hono';
import {
  CommentViewPageSchema,
  ErrorEnvelopeSchema,
  ListRepliesParamsSchema,
  ListRepliesQuerySchema,
} from '@citizenrun/shared';
import type { ListRepliesParams, ListRepliesQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listReplies } from '../../services/comments/list-comments.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-CMT-04 `GET /v1/comments/:id/replies`: the replies to a top-level comment, oldest first. */
export const listRepliesRoute = defineRoute({
  method: 'get',
  path: '/comments/{id}/replies',
  operationId: 'listReplies',
  tags: ['comments'],
  request: { params: ListRepliesParamsSchema, query: ListRepliesQuerySchema },
  responses: {
    200: {
      description: 'One page of replies, oldest first.',
      content: { 'application/json': { schema: CommentViewPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: {
      description: 'No top-level comment the viewer may see, on a post they may see, has that id.',
      content: ERROR_RESPONSE,
    },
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

type ListRepliesInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: ListRepliesParams; query: ListRepliesQuery };
};

/** The handler of E-CMT-04. */
export function listRepliesHandler(deps: Deps): Handler<RouterEnv, string, ListRepliesInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const page = await listReplies(deps, c.get('viewer'), id, query);
    return respond(c, CommentViewPageSchema, page);
  };
}
