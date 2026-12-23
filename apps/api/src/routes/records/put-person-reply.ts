import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  PersonReplyParamsSchema,
  PersonReplySchema,
  PutPersonReplyBodySchema,
} from '@citizenrun/shared';
import type { PersonReplyParams, PutPersonReplyBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { putPersonReply, readReplyAhead } from '../../services/records/replies.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-09 `PUT /v1/people/:id/replies/:issueId`: the claimed owner's reply on one topic. */
export const putPersonReplyRoute = defineRoute({
  method: 'put',
  path: '/people/{id}/replies/{issueId}',
  operationId: 'putPersonReply',
  tags: ['records'],
  request: {
    params: PersonReplyParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: PutPersonReplyBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The reply as stored; the same body twice leaves the same reply.',
      content: { 'application/json': { schema: PersonReplySchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        "Onboarding is not finished, the viewer is not the claimed owner, the person's state has candidate tools off, the request-forgery check failed, or the account is suspended.",
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'The person or the issue does not resolve, or the Record section does not show.',
      content: ERROR_RESPONSE,
    },
    422: { description: 'The text contains a term that is not allowed.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'record.reply' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'forbidden',
    'candidate_tools_off',
    'not_found',
    'text_not_allowed',
    'rate_limited',
  ],
});

type PutPersonReplyInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: PersonReplyParams; json: PutPersonReplyBody };
};

/**
 * The handler of E-REC-09. The router sends it with `Cache-Control: no-store`; the text is never
 * logged.
 */
export function putPersonReplyHandler(deps: Deps): Handler<RouterEnv, string, PutPersonReplyInput> {
  return async (c) => {
    const { id, issueId } = c.req.valid('param');
    const { text } = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const ahead = await readReplyAhead(deps, now);
    const result = await deps.db.transaction((tx) =>
      putPersonReply(tx, ahead, { viewerId: viewer.userId, personId: id, issueId, text, now }),
    );
    if (!result.ok) {
      throw new ApiError(result.code);
    }
    return respond(c, PersonReplySchema, result.reply);
  };
}
