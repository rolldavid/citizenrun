import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  RoomParamsSchema,
  RoomViewSchema,
  UpdateRoomMemberBodySchema,
} from '@citizenrun/shared';
import type { RoomParams, UpdateRoomMemberBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { muteRoom } from '../../services/rooms/room.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `PATCH /v1/rooms/{id}/me`: the viewer's own setting of a room. */
export const updateRoomMemberRoute = defineRoute({
  method: 'patch',
  path: '/rooms/{id}/me',
  operationId: 'updateRoomMember',
  tags: ['rooms'],
  request: {
    params: RoomParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateRoomMemberBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The room with the setting.',
      content: { 'application/json': { schema: RoomViewSchema } },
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
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'Too many requests, or the daily limit is reached.',
      content: ERROR_RESPONSE,
    },
    503: {
      description: 'The rooms are busy; `Retry-After` says when to try again.',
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
    'payload_too_large',
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: RoomParams; json: UpdateRoomMemberBody };
};

/** The handler of `PATCH /v1/rooms/{id}/me`. */
export function updateRoomMemberHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const actor = { userId: viewer.userId, createdAt: viewer.createdAt };
    const { id } = c.req.valid('param');
    const json = c.req.valid('json');
    return respond(c, RoomViewSchema, await muteRoom(deps, { actor, id, now }, json.muted));
  };
}
