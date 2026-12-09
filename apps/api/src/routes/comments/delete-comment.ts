import type { Handler } from 'hono';
import { DeleteCommentParamsSchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { DeleteCommentParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { deleteComment } from '../../services/comments/delete-comment.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-CMT-03 `DELETE /v1/comments/:id`: the comment's author or the post's author deletes it and its replies. */
export const deleteCommentRoute = defineRoute({
  method: 'delete',
  path: '/comments/{id}',
  operationId: 'deleteComment',
  tags: ['comments'],
  request: { params: DeleteCommentParamsSchema },
  responses: {
    204: { description: 'The comment and its replies are deleted.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'The viewer wrote neither the comment nor the post, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No comment the viewer may see has that id.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'comment.delete' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'forbidden',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'rate_limited',
  ],
});

type DeleteCommentInput = {
  in: { param: Record<string, string> };
  out: { param: DeleteCommentParams };
};

/** The handler of E-CMT-03. */
export function deleteCommentHandler(deps: Deps): Handler<RouterEnv, string, DeleteCommentInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await deleteComment(deps, { userId: viewer.userId }, id);
    return c.body(null, 204);
  };
}
