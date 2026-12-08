import type { Handler } from 'hono';
import {
  CommentViewSchema,
  CreateCommentBodySchema,
  CreateCommentParamsSchema,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { CreateCommentBody, CreateCommentParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { createComment } from '../../services/comments/create-comment.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-CMT-02 `POST /v1/posts/:id/comments`: a comment or a reply; the body is never logged. */
export const createCommentRoute = defineRoute({
  method: 'post',
  path: '/posts/{id}/comments',
  operationId: 'createComment',
  tags: ['comments'],
  request: {
    params: CreateCommentParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: CreateCommentBodySchema } },
    },
  },
  responses: {
    201: {
      description: 'The comment, live or waiting for its screen.',
      content: { 'application/json': { schema: CommentViewSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, the account is suspended, or posting is paused.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No post the viewer may comment on has that id.', content: ERROR_RESPONSE },
    422: {
      description: 'The parent cannot take a reply, or a new account sent a link.',
      content: ERROR_RESPONSE,
    },
    429: {
      description: 'The daily comment limit is reached, or too many requests.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'comment.create' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'posting_paused',
    'not_found',
    'invalid_parent',
    'links_not_allowed',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type CreateCommentInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: CreateCommentParams; json: CreateCommentBody };
};

/** The handler of E-CMT-02. */
export function createCommentHandler(deps: Deps): Handler<RouterEnv, string, CreateCommentInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const view = await createComment(
      deps,
      { userId: viewer.userId, createdAt: viewer.createdAt },
      id,
      body,
    );
    return respond(c, CommentViewSchema, view, 201);
  };
}
