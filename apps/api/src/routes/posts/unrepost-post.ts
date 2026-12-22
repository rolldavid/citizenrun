import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  UnrepostPostParamsSchema,
  UnrepostPostResponseSchema,
} from '@citizenrun/shared';
import type { UnrepostPostParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { unrepostPost } from '../../services/posts/repost.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-POST-08 `DELETE /v1/posts/:id/repost`: undoes the viewer's repost; a repeat answers the current state. */
export const unrepostPostRoute = defineRoute({
  method: 'delete',
  path: '/posts/{id}/repost',
  operationId: 'unrepostPost',
  tags: ['posts'],
  request: { params: UnrepostPostParamsSchema },
  responses: {
    200: {
      description: "The viewer has no repost of the original; the original's repost count.",
      content: { 'application/json': { schema: UnrepostPostResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No post has that id.', content: ERROR_RESPONSE },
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

type UnrepostPostInput = {
  in: { param: Record<string, string> };
  out: { param: UnrepostPostParams };
};

/** The handler of E-POST-08. */
export function unrepostPostHandler(deps: Deps): Handler<RouterEnv, string, UnrepostPostInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const state = await unrepostPost(deps, viewer, id);
    return respond(c, UnrepostPostResponseSchema, state);
  };
}
