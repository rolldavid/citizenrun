import type { Handler } from 'hono';
import { DeletePostParamsSchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { DeletePostParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { deletePost } from '../../services/posts/delete-post.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-POST-03 `DELETE /v1/posts/:id`: the author deletes a post; a repeat answers 404. */
export const deletePostRoute = defineRoute({
  method: 'delete',
  path: '/posts/{id}',
  operationId: 'deletePost',
  tags: ['posts'],
  request: { params: DeletePostParamsSchema },
  responses: {
    204: { description: 'The post is deleted.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        "The post is another author's, the request-forgery check failed, or the account is suspended.",
      content: ERROR_RESPONSE,
    },
    404: { description: 'No post the viewer may see has that id.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'post.delete' },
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

type DeletePostInput = {
  in: { param: Record<string, string> };
  out: { param: DeletePostParams };
};

/** The handler of E-POST-03. */
export function deletePostHandler(deps: Deps): Handler<RouterEnv, string, DeletePostInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await deletePost(deps, viewer, id);
    return c.body(null, 204);
  };
}
