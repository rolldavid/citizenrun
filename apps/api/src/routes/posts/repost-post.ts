import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  PostViewSchema,
  RepostPostBodySchema,
  RepostPostParamsSchema,
} from '@citizenrun/shared';
import type { RepostPostBody, RepostPostParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { repostPost } from '../../services/posts/repost.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-POST-07 `POST /v1/posts/:id/repost`: reposts a post, or the original of a repost, with an optional note. */
export const repostPostRoute = defineRoute({
  method: 'post',
  path: '/posts/{id}/repost',
  operationId: 'repostPost',
  tags: ['posts'],
  request: {
    params: RepostPostParamsSchema,
    body: {
      required: false,
      content: { 'application/json': { schema: RepostPostBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The viewer already reposted the original; that repost.',
      content: { 'application/json': { schema: PostViewSchema } },
    },
    201: {
      description: 'The repost, live, or processing while its note is screened.',
      content: { 'application/json': { schema: PostViewSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, the account is suspended, or posting is paused.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No post the viewer may see has that id.', content: ERROR_RESPONSE },
    422: {
      description:
        "The post is the viewer's own, an office share or not live, or a new account's note holds a link.",
      content: ERROR_RESPONSE,
    },
    429: {
      description: 'The daily post limit is reached, or too many requests.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'post.create' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'posting_paused',
    'not_found',
    'repost_not_allowed',
    'links_not_allowed',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type RepostPostInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: RepostPostParams; json: RepostPostBody };
};

/** The handler of E-POST-07; an absent body or note means null. The note is never logged. */
export function repostPostHandler(deps: Deps): Handler<RouterEnv, string, RepostPostInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const result = await repostPost(deps, viewer, id, body.note ?? null);
    return respond(c, PostViewSchema, result.post, result.created ? 201 : 200);
  };
}
