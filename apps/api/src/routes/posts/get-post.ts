import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, GetPostParamsSchema, PostViewSchema } from '@citizenrun/shared';
import type { GetPostParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getPost } from '../../services/posts/get-post.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-POST-02 `GET /v1/posts/:id`: one post, logged out or signed in. */
export const getPostRoute = defineRoute({
  method: 'get',
  path: '/posts/{id}',
  operationId: 'getPost',
  tags: ['posts'],
  request: { params: GetPostParamsSchema },
  responses: {
    200: {
      description: 'The post, a repost with its original, or an office share.',
      content: { 'application/json': { schema: PostViewSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: { description: 'No post the viewer may see has that id.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', public: true, rateLimit: 'social.publicRead' },
  errors: ['invalid_request', 'not_found', 'rate_limited', 'daily_limit_reached'],
});

type GetPostInput = {
  in: { param: Record<string, string> };
  out: { param: GetPostParams };
};

/** The handler of E-POST-02. */
export function getPostHandler(deps: Deps): Handler<RouterEnv, string, GetPostInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const post = await getPost(deps, c.get('viewer'), id);
    return respond(c, PostViewSchema, post);
  };
}
