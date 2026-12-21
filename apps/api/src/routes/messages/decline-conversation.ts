import type { Handler } from 'hono';
import { DeclineConversationParamsSchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { DeclineConversationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { declineConversation } from '../../services/messages/state.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-08 `POST /v1/conversations/:id/decline`: the recipient declines a request, silently. */
export const declineConversationRoute = defineRoute({
  method: 'post',
  path: '/conversations/{id}/decline',
  operationId: 'declineConversation',
  tags: ['messages'],
  request: { params: DeclineConversationParamsSchema },
  responses: {
    204: { description: 'The request is declined.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the viewer started the request, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'No conversation the viewer may see has that id.',
      content: ERROR_RESPONSE,
    },
    409: { description: 'The conversation is not a request.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'messages.write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'forbidden',
    'not_found',
    'not_a_request',
    'upgrade_required',
    'rate_limited',
  ],
});

type DeclineConversationInput = {
  in: { param: Record<string, string> };
  out: { param: DeclineConversationParams };
};

/** The handler of E-MSG-08. */
export function declineConversationHandler(
  deps: Deps,
): Handler<RouterEnv, string, DeclineConversationInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await declineConversation(deps, viewer, id);
    return c.body(null, 204);
  };
}
