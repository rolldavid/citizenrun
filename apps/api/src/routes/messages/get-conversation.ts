import type { Handler } from 'hono';
import {
  ConversationViewSchema,
  ErrorEnvelopeSchema,
  GetConversationParamsSchema,
} from '@citizenrun/shared';
import type { GetConversationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getConversation } from '../../services/messages/read.ts';
import { conversationFor } from '../../services/messages/older-builds.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-03 `GET /v1/conversations/:id`: one conversation as the viewer sees it. */
export const getConversationRoute = defineRoute({
  method: 'get',
  path: '/conversations/{id}',
  operationId: 'getConversation',
  tags: ['messages'],
  request: { params: GetConversationParamsSchema },
  responses: {
    200: {
      description: 'The conversation as the viewer sees it.',
      content: { 'application/json': { schema: ConversationViewSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
    404: {
      description: 'No conversation the viewer may see has that id.',
      content: ERROR_RESPONSE,
    },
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
    'upgrade_required',
    'rate_limited',
  ],
});

type GetConversationInput = {
  in: { param: Record<string, string> };
  out: { param: GetConversationParams };
};

/** The handler of E-MSG-03. */
export function getConversationHandler(
  deps: Deps,
): Handler<RouterEnv, string, GetConversationInput> {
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
      conversationFor(client, await getConversation(deps, viewer, id)),
    );
  };
}
