import type { Handler } from 'hono';
import { ApiError, ErrorEnvelopeSchema, PersonReplyParamsSchema } from '@citizenrun/shared';
import type { PersonReplyParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { deletePersonReply } from '../../services/records/replies.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-10 `DELETE /v1/people/:id/replies/:issueId`: the claimed owner removes a reply. */
export const deletePersonReplyRoute = defineRoute({
  method: 'delete',
  path: '/people/{id}/replies/{issueId}',
  operationId: 'deletePersonReply',
  tags: ['records'],
  request: { params: PersonReplyParamsSchema },
  responses: {
    204: { description: 'The reply is removed; a missing reply answers the same.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the viewer is not the claimed owner, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'The person does not resolve.', content: ERROR_RESPONSE },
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
    'not_found',
    'rate_limited',
  ],
});

type PersonReplyInput = {
  in: { param: Record<string, string> };
  out: { param: PersonReplyParams };
};

/** The handler of E-REC-10. It calls no admin check and writes no admin action (D-801). */
export function deletePersonReplyHandler(deps: Deps): Handler<RouterEnv, string, PersonReplyInput> {
  return async (c) => {
    const { id, issueId } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const result = await deps.db.transaction((tx) =>
      deletePersonReply(tx, deps, { viewer, personId: id, issueId, now }),
    );
    if (!result.ok) {
      throw new ApiError(result.code);
    }
    return c.body(null, 204);
  };
}
