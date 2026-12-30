import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  StartConversationBodySchema,
  StartConversationResponseSchema,
} from '@citizenrun/shared';
import type { StartConversationBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { startConversation } from '../../services/messages/start.ts';
import { conversationFor, messageFor } from '../../services/messages/older-builds.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-02 `POST /v1/conversations`: the first message to a user, with a client-generated id. */
export const startConversationRoute = defineRoute({
  method: 'post',
  path: '/conversations',
  operationId: 'startConversation',
  tags: ['messages'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: StartConversationBodySchema } },
    },
  },
  responses: {
    200: {
      description:
        "The message went into the pair's existing conversation, or the viewer already sent a message with this id.",
      content: { 'application/json': { schema: StartConversationResponseSchema } },
    },
    201: {
      description: 'A new conversation was started with the message.',
      content: { 'application/json': { schema: StartConversationResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        "Onboarding is not finished, the request-forgery check failed, the account is suspended, direct messages are paused, or the user's setting refuses the message.",
      content: ERROR_RESPONSE,
    },
    404: { description: 'No user the viewer may message has that id.', content: ERROR_RESPONSE },
    409: {
      description:
        'The id belongs to another message, the request must be accepted first, or private messages are taken encrypted only.',
      content: ERROR_RESPONSE,
    },
    422: {
      description:
        'The id is outside its time window, the viewer is the recipient, no more messages may be sent before a reply, or the content, upload or shared item cannot be sent.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'The daily new-conversation limit is reached, or too many messages.',
      content: ERROR_RESPONSE,
    },
    503: { description: 'Encrypted private messages are paused.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'messages.send' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'dms_paused',
    'chat_protected',
    'protected_paused',
    'messages_not_allowed',
    'not_found',
    'id_conflict',
    'request_not_accepted',
    'cannot_message_self',
    'awaiting_reply',
    'request_text_only',
    'links_not_allowed',
    'upload_invalid',
    'shared_item_unavailable',
    'id_out_of_window',
    'upgrade_required',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type StartConversationInput = {
  in: { json: unknown };
  out: { json: StartConversationBody };
};

/** The handler of E-MSG-02. The message is never logged. */
export function startConversationHandler(
  deps: Deps,
): Handler<RouterEnv, string, StartConversationInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const result = await startConversation(deps, viewer, body);
    const client = c.get('client');
    return respond(
      c,
      StartConversationResponseSchema,
      {
        conversation: conversationFor(client, result.response.conversation),
        message: messageFor(client, result.response.message),
      },
      result.httpStatus,
    );
  };
}
