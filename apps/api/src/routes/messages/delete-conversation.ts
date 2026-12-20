import type { Handler } from 'hono';
import { DeleteConversationParamsSchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { DeleteConversationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { deleteConversation } from '../../services/messages/state.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-11 `DELETE /v1/conversations/:id`: delete for me; on an incoming request, a decline. */
export const deleteConversationRoute = defineRoute({
  method: 'delete',
  path: '/conversations/{id}',
  operationId: 'deleteConversation',
  tags: ['messages'],
  request: { params: DeleteConversationParamsSchema },
  responses: {
    204: { description: 'The conversation is cleared for the viewer.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'No conversation the viewer may see has that id.',
      content: ERROR_RESPONSE,
    },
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
    'not_found',
    'upgrade_required',
    'rate_limited',
  ],
});

type DeleteConversationInput = {
  in: { param: Record<string, string> };
  out: { param: DeleteConversationParams };
};

/** The handler of E-MSG-11. */
export function deleteConversationHandler(
  deps: Deps,
): Handler<RouterEnv, string, DeleteConversationInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await deleteConversation(deps, viewer, id);
    return c.body(null, 204);
  };
}
