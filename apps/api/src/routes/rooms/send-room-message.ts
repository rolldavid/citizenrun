import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  RoomMessageInputSchema,
  RoomMessageViewSchema,
  RoomParamsSchema,
} from '@citizenrun/shared';
import type { RoomMessageInput, RoomParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { sendRoomMessage } from '../../services/rooms/send.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/rooms/{id}/messages`: one message into a room. */
export const sendRoomMessageRoute = defineRoute({
  method: 'post',
  path: '/rooms/{id}/messages',
  operationId: 'sendRoomMessage',
  tags: ['rooms'],
  request: {
    params: RoomParamsSchema,
    body: { required: true, content: { 'application/json': { schema: RoomMessageInputSchema } } },
  },
  responses: {
    200: {
      description: 'The request was made before; what it stored, as it is now.',
      content: { 'application/json': { schema: RoomMessageViewSchema } },
    },
    201: {
      description: 'The message is stored.',
      content: { 'application/json': { schema: RoomMessageViewSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, the account is suspended, or the room takes nothing from the viewer.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'Nothing with that id is open to the viewer.', content: ERROR_RESPONSE },
    409: { description: 'What the request rests on has changed.', content: ERROR_RESPONSE },
    422: {
      description: 'Something in the request is not possible for the viewer.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'Too many requests, or the daily limit is reached.',
      content: ERROR_RESPONSE,
    },
    503: {
      description: 'The room is busy or sending is paused; `Retry-After` says when to try again.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'rooms.send' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'membership_changed',
    'id_conflict',
    'room_read_only',
    'room_restricted',
    'room_paused',
    'slow_mode',
    'daily_limit_reached',
    'attachment_not_allowed',
    'account_too_new',
    'shared_item_unavailable',
    'unavailable',
    'payload_too_large',
    'upgrade_required',
    'rate_limited',
  ],
});

type Input = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: RoomParams; json: RoomMessageInput };
};

/** The handler of `POST /v1/rooms/{id}/messages`. */
export function sendRoomMessageHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const actor = { userId: viewer.userId, createdAt: viewer.createdAt };
    const { id } = c.req.valid('param');
    const json = c.req.valid('json');
    const result = await sendRoomMessage(deps, { sender: actor, id, message: json, now });
    return respond(c, RoomMessageViewSchema, result.message, result.httpStatus);
  };
}
