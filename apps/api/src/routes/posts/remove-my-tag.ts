import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, RemoveMyTagParamsSchema } from '@citizenrun/shared';
import type { RemoveMyTagParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { removeMyTag } from '../../services/posts/tags.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-POST-06 `DELETE /v1/posts/:id/tags/me`: removes the viewer's tag and their person's tags; a repeat answers 204. */
export const removeMyTagRoute = defineRoute({
  method: 'delete',
  path: '/posts/{id}/tags/me',
  operationId: 'removeMyTag',
  tags: ['posts'],
  request: { params: RemoveMyTagParamsSchema },
  responses: {
    204: { description: 'The viewer is not tagged on the post.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No post the viewer may see has that id.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'post.delete' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'rate_limited',
  ],
});

type RemoveMyTagInput = {
  in: { param: Record<string, string> };
  out: { param: RemoveMyTagParams };
};

/** The handler of E-POST-06. */
export function removeMyTagHandler(deps: Deps): Handler<RouterEnv, string, RemoveMyTagInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await removeMyTag(deps, viewer, id);
    return c.body(null, 204);
  };
}
