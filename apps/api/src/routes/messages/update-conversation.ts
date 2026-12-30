import type { Handler } from 'hono';
import {
  ConversationViewSchema,
  ErrorEnvelopeSchema,
  UpdateConversationBodySchema,
  UpdateConversationParamsSchema,
} from '@citizenrun/shared';
import type { UpdateConversationBody, UpdateConversationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { updateConversation } from '../../services/messages/state.ts';
import { conversationFor } from '../../services/messages/older-builds.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-10 `PATCH /v1/conversations/:id`: mutes or unmutes the conversation for the viewer. */
export const updateConversationRoute = defineRoute({
  method: 'patch',
  path: '/conversations/{id}',
  operationId: 'updateConversation',
  tags: ['messages'],
  request: {
    params: UpdateConversationParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateConversationBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The conversation as the viewer now sees it.',
      content: { 'application/json': { schema: ConversationViewSchema } },
    },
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

type UpdateConversationInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: UpdateConversationParams; json: UpdateConversationBody };
};

/** The handler of E-MSG-10. */
export function updateConversationHandler(
  deps: Deps,
): Handler<RouterEnv, string, UpdateConversationInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const { muted } = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const client = c.get('client');
    return respond(
      c,
      ConversationViewSchema,
      conversationFor(client, await updateConversation(deps, viewer, id, { muted })),
    );
  };
}
