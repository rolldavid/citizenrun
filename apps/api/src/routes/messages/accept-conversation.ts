import type { Handler } from 'hono';
import {
  AcceptConversationParamsSchema,
  ConversationViewSchema,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { AcceptConversationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { acceptConversation } from '../../services/messages/state.ts';
import { conversationFor } from '../../services/messages/older-builds.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-07 `POST /v1/conversations/:id/accept`: the recipient accepts a request. */
export const acceptConversationRoute = defineRoute({
  method: 'post',
  path: '/conversations/{id}/accept',
  operationId: 'acceptConversation',
  tags: ['messages'],
  request: { params: AcceptConversationParamsSchema },
  responses: {
    200: {
      description: 'The conversation as the viewer now sees it.',
      content: { 'application/json': { schema: ConversationViewSchema } },
    },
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

type AcceptConversationInput = {
  in: { param: Record<string, string> };
  out: { param: AcceptConversationParams };
};

/** The handler of E-MSG-07. */
export function acceptConversationHandler(
  deps: Deps,
): Handler<RouterEnv, string, AcceptConversationInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const client = c.get('client');
    return respond(
      c,
      ConversationViewSchema,
      conversationFor(client, await acceptConversation(deps, viewer, id)),
    );
  };
}
