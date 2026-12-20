import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, RemoveMessageParamsSchema } from '@citizenrun/shared';
import type { RemoveMessageParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { removeOwnMessage } from '../../services/messages/remove.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-06 `DELETE /v1/messages/:id`: the sender removes their message for both members. */
export const removeMessageRoute = defineRoute({
  method: 'delete',
  path: '/messages/{id}',
  operationId: 'removeMessage',
  tags: ['messages'],
  request: { params: RemoveMessageParamsSchema },
  responses: {
    204: { description: 'The message is removed, or was already.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        "Onboarding is not finished, the message is another member's, the request-forgery check failed, or the account is suspended.",
      content: ERROR_RESPONSE,
    },
    404: { description: 'No message the viewer may see has that id.', content: ERROR_RESPONSE },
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
    'upgrade_required',
    'rate_limited',
  ],
});

type RemoveMessageInput = {
  in: { param: Record<string, string> };
  out: { param: RemoveMessageParams };
};

/** The handler of E-MSG-06. */
export function removeMessageHandler(deps: Deps): Handler<RouterEnv, string, RemoveMessageInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await removeOwnMessage(deps, viewer, id);
    return c.body(null, 204);
  };
}
