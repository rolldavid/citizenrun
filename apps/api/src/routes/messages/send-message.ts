import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  MessageViewSchema,
  SendMessageBodySchema,
  SendMessageParamsSchema,
} from '@citizenrun/shared';
import type { SendMessageBody, SendMessageParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { sendMessage } from '../../services/messages/send.ts';
import { messageFor } from '../../services/messages/older-builds.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-05 `POST /v1/conversations/:id/messages`: one message, with a client-generated id. */
export const sendMessageRoute = defineRoute({
  method: 'post',
  path: '/conversations/{id}/messages',
  operationId: 'sendMessage',
  tags: ['messages'],
  request: {
    params: SendMessageParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: SendMessageBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The viewer already sent a message with this id; the message as it is now.',
      content: { 'application/json': { schema: MessageViewSchema } },
    },
    201: {
      description: 'The message is stored.',
      content: { 'application/json': { schema: MessageViewSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        "Onboarding is not finished, the request-forgery check failed, the account is suspended, direct messages are paused, or the other member's setting refuses the message.",
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'No conversation the viewer may see has that id.',
      content: ERROR_RESPONSE,
    },
    409: {
      description:
        'The id belongs to another message, the request must be accepted first, or private messages are taken encrypted only.',
      content: ERROR_RESPONSE,
    },
    422: {
      description:
        'The id is outside its time window, no more messages may be sent before a reply, or the content, upload or shared item cannot be sent.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many messages.', content: ERROR_RESPONSE },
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
    'awaiting_reply',
    'request_text_only',
    'links_not_allowed',
    'upload_invalid',
    'shared_item_unavailable',
    'id_out_of_window',
    'upgrade_required',
    'rate_limited',
  ],
});

type SendMessageInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: SendMessageParams; json: SendMessageBody };
};

/** The handler of E-MSG-05. The message is never logged. */
export function sendMessageHandler(deps: Deps): Handler<RouterEnv, string, SendMessageInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const result = await sendMessage(deps, viewer, id, body);
    const client = c.get('client');
    return respond(c, MessageViewSchema, messageFor(client, result.message), result.httpStatus);
  };
}
