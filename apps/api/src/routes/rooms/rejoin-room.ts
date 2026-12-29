import type { Handler } from 'hono';
import {
  DiscussionDoorSchema,
  ErrorEnvelopeSchema,
  RoomEpochBodySchema,
  RoomParamsSchema,
} from '@citizenrun/shared';
import type { RoomEpochBody, RoomParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { rejoinRoom, roomIdOf } from '../../services/rooms/doors.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/rooms/{id}/rejoin`: takes up a membership the viewer had ended. */
export const rejoinRoomRoute = defineRoute({
  method: 'post',
  path: '/rooms/{id}/rejoin',
  operationId: 'rejoinRoom',
  tags: ['rooms'],
  request: {
    params: RoomParamsSchema,
    body: { content: { 'application/json': { schema: RoomEpochBodySchema } }, required: true },
  },
  responses: {
    200: {
      description: 'The state after the rejoin; a repeat finds the same membership.',
      content: { 'application/json': { schema: DiscussionDoorSchema } },
    },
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
    409: { description: 'The membership is not the one named.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'Too many requests, or the daily limit is reached.',
      content: ERROR_RESPONSE,
    },
    503: {
      description: 'The room is busy; `Retry-After` says when to try again.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'rooms.join' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'membership_changed',
    'payload_too_large',
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { param: Record<string, string>; json: RoomEpochBody };
  out: { param: RoomParams; json: RoomEpochBody };
};

/** The handler of `POST /v1/rooms/{id}/rejoin`. */
export function rejoinRoomHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const door = await rejoinRoom(deps, {
      viewer: { userId: viewer.userId, createdAt: viewer.createdAt },
      roomId: roomIdOf(c.req.valid('param').id),
      epoch: c.req.valid('json').epoch,
      now,
    });
    return respond(c, DiscussionDoorSchema, door);
  };
}
