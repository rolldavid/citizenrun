import type { Handler } from 'hono';
import {
  ConversationLookupSchema,
  ErrorEnvelopeSchema,
  LookupConversationParamsSchema,
} from '@citizenrun/shared';
import type { LookupConversationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { lookupConversation } from '../../services/messages/lookup.ts';
import { conversationFor } from '../../services/messages/older-builds.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-13 `GET /v1/conversations/with/:userId`: the pair's conversation, or what starting one would create. */
export const lookupConversationRoute = defineRoute({
  method: 'get',
  path: '/conversations/with/{userId}',
  operationId: 'lookupConversation',
  tags: ['messages'],
  request: { params: LookupConversationParamsSchema },
  responses: {
    200: {
      description:
        'The conversation with that user when the viewer may see it, else the start mode.',
      content: { 'application/json': { schema: ConversationLookupSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
    404: { description: 'No user the viewer may message has that id.', content: ERROR_RESPONSE },
    422: { description: 'Users cannot message themselves.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'messages.read' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'not_found',
    'cannot_message_self',
    'upgrade_required',
    'rate_limited',
  ],
});

type LookupConversationInput = {
  in: { param: Record<string, string> };
  out: { param: LookupConversationParams };
};

/** The handler of E-MSG-13. */
export function lookupConversationHandler(
  deps: Deps,
): Handler<RouterEnv, string, LookupConversationInput> {
  return async (c) => {
    const { userId } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const client = c.get('client');
    const found = await lookupConversation(deps, viewer, userId);
    return respond(c, ConversationLookupSchema, {
      ...found,
      conversation:
        found.conversation === null ? null : conversationFor(client, found.conversation),
    });
  };
}
