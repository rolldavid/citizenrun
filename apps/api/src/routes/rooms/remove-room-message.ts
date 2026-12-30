import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, RoomMessageParamsSchema } from '@citizenrun/shared';
import type { RoomMessageParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { removeMessageOfRoom } from '../../services/rooms/messages.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `DELETE /v1/room-messages/{id}`: takes a message away for everybody. */
export const removeRoomMessageRoute = defineRoute({
  method: 'delete',
  path: '/room-messages/{id}',
  operationId: 'removeRoomMessage',
  tags: ['rooms'],
  request: { params: RoomMessageParamsSchema },
  responses: {
    204: { description: 'The message is removed, or was already.' },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'Nothing with that id is open to the viewer.', content: ERROR_RESPONSE },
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
  meta: { auth: 'onboarded', rateLimit: 'rooms.write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'unavailable',
    'upgrade_required',
    'rate_limited',
  ],
});

type Input = {
  in: { param: Record<string, string> };
  out: { param: RoomMessageParams };
};

/** The handler of `DELETE /v1/room-messages/{id}`. */
export function removeRoomMessageHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const viewerId = viewer.userId;
    const { id } = c.req.valid('param');
    await removeMessageOfRoom(deps, { viewerId, messageId: id, now });
    return c.body(null, 204);
  };
}
