import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  UnlikePostParamsSchema,
  UnlikePostResponseSchema,
} from '@citizenrun/shared';
import type { UnlikePostParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { unlikePost } from '../../services/posts/likes.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-POST-05 `DELETE /v1/posts/:id/like`: removes the like; a repeat answers the current state. */
export const unlikePostRoute = defineRoute({
  method: 'delete',
  path: '/posts/{id}/like',
  operationId: 'unlikePost',
  tags: ['posts'],
  request: { params: UnlikePostParamsSchema },
  responses: {
    200: {
      description: 'The viewer does not like the post; the like count after the change.',
      content: { 'application/json': { schema: UnlikePostResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No post the viewer may see has that id.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'like.write' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'rate_limited',
  ],
});

type UnlikePostInput = {
  in: { param: Record<string, string> };
  out: { param: UnlikePostParams };
};

/** The handler of E-POST-05. */
export function unlikePostHandler(deps: Deps): Handler<RouterEnv, string, UnlikePostInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const state = await unlikePost(deps, viewer, id);
    return respond(c, UnlikePostResponseSchema, state);
  };
}
