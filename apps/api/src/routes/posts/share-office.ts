import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  PostViewSchema,
  ShareOfficeBodySchema,
  ShareOfficeParamsSchema,
} from '@citizenrun/shared';
import type { ShareOfficeBody, ShareOfficeParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { shareOffice } from '../../services/posts/repost.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-POST-09 `POST /v1/offices/:id/share`: shares an office card to the viewer's followers. */
export const shareOfficeRoute = defineRoute({
  method: 'post',
  path: '/offices/{id}/share',
  operationId: 'shareOffice',
  tags: ['posts'],
  request: {
    params: ShareOfficeParamsSchema,
    body: {
      required: false,
      content: { 'application/json': { schema: ShareOfficeBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The viewer already shared the office; that share.',
      content: { 'application/json': { schema: PostViewSchema } },
    },
    201: {
      description: 'The share, live, or processing while its note is screened.',
      content: { 'application/json': { schema: PostViewSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, the account is suspended, or posting is paused.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No active office has that id.', content: ERROR_RESPONSE },
    422: { description: "A new account's note holds a link.", content: ERROR_RESPONSE },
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
    'links_not_allowed',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type ShareOfficeInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: ShareOfficeParams; json: ShareOfficeBody };
};

/** The handler of E-POST-09; an absent body or note means null. The note is never logged. */
export function shareOfficeHandler(deps: Deps): Handler<RouterEnv, string, ShareOfficeInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const result = await shareOffice(deps, viewer, id, body.note ?? null);
    return respond(c, PostViewSchema, result.post, result.created ? 201 : 200);
  };
}
