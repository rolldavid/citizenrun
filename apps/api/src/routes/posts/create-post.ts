import type { Handler } from 'hono';
import { CreatePostBodySchema, ErrorEnvelopeSchema, PostViewSchema } from '@citizenrun/shared';
import type { CreatePostBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { createPost } from '../../services/posts/create-post.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-POST-01 `POST /v1/posts`: a photo or video post with a client-generated id. */
export const createPostRoute = defineRoute({
  method: 'post',
  path: '/posts',
  operationId: 'createPost',
  tags: ['posts'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreatePostBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The author already made a post with this id; the first result.',
      content: { 'application/json': { schema: PostViewSchema } },
    },
    201: {
      description: 'The post is stored and processing.',
      content: { 'application/json': { schema: PostViewSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, the account is suspended, or posting is paused.',
      content: ERROR_RESPONSE,
    },
    409: { description: 'The id belongs to another post.', content: ERROR_RESPONSE },
    422: {
      description:
        'The id is outside its time window, an upload cannot be used, the media are not 1 to 10 photos or one video, a new account sent a link, or a tag is refused.',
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
    'id_conflict',
    'id_out_of_window',
    'upload_invalid',
    'media_invalid',
    'links_not_allowed',
    'tag_not_allowed',
    'tag_target_not_found',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type CreatePostInput = {
  in: { json: unknown };
  out: { json: CreatePostBody };
};

/** The handler of E-POST-01. The caption, the keys and the tags are never logged. */
export function createPostHandler(deps: Deps): Handler<RouterEnv, string, CreatePostInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const result = await createPost(deps, viewer, body);
    return respond(c, PostViewSchema, result.post, result.created ? 201 : 200);
  };
}
