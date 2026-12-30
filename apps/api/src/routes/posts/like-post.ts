import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  LikePostParamsSchema,
  LikePostResponseSchema,
} from '@citizenrun/shared';
import type { LikePostParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { likePost } from '../../services/posts/likes.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-POST-04 `POST /v1/posts/:id/like`: likes a post, or the original of a repost; a repeat answers the same. */
export const likePostRoute = defineRoute({
  method: 'post',
  path: '/posts/{id}/like',
  operationId: 'likePost',
  tags: ['posts'],
  request: { params: LikePostParamsSchema },
  responses: {
    200: {
      description: 'The viewer likes the post; the like count after the change.',
      content: { 'application/json': { schema: LikePostResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No post the viewer may see has that id.', content: ERROR_RESPONSE },
    429: {
      description: 'The daily like limit is reached, or too many requests.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'like.write' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'posting_paused',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type LikePostInput = {
  in: { param: Record<string, string> };
  out: { param: LikePostParams };
};

/** The handler of E-POST-04. */
export function likePostHandler(deps: Deps): Handler<RouterEnv, string, LikePostInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const state = await likePost(deps, viewer, id);
    return respond(c, LikePostResponseSchema, state);
  };
}
