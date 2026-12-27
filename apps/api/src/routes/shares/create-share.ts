import type { Handler } from 'hono';
import {
  CreateShareBodySchema,
  CreateShareResponseSchema,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { CreateShareBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { createShare } from '../../services/shares/create-share.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-SHR-01 `POST /v1/shares`: shares a thing of the app to the viewer's followers. */
export const createShareRoute = defineRoute({
  method: 'post',
  path: '/shares',
  operationId: 'createShare',
  tags: ['shares'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateShareBodySchema } },
    },
  },
  responses: {
    200: {
      description:
        "The viewer's earlier share of the same thing, or the answer to a repeat of this request.",
      content: { 'application/json': { schema: CreateShareResponseSchema } },
    },
    201: {
      description:
        'The share, live, or processing while its note is screened; it may have replaced the earlier one it names.',
      content: { 'application/json': { schema: CreateShareResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, the account is suspended, or sharing is paused.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'The key names nothing the app shows.', content: ERROR_RESPONSE },
    409: { description: 'The id is already in use.', content: ERROR_RESPONSE },
    422: {
      description:
        "The thing is under review or may not be shared, the id's time is outside the window, or a new account's note holds a link.",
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
    'id_conflict',
    'id_out_of_window',
    'shared_item_unavailable',
    'links_not_allowed',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type CreateShareInput = { in: { json: unknown }; out: { json: CreateShareBody } };

/** The handler of E-SHR-01. The key and the note are never logged. */
export function createShareHandler(deps: Deps): Handler<RouterEnv, string, CreateShareInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const { stored, outcome, post, replaceable } = await createShare(deps, viewer, body);
    return respond(
      c,
      CreateShareResponseSchema,
      { outcome, post, replaceable },
      stored ? 201 : 200,
    );
  };
}
