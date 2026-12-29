import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, RoomAccessSchema, RoomParamsSchema } from '@citizenrun/shared';
import type { RoomParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { openRoom } from '../../services/rooms/room.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `GET /v1/rooms/{id}`: a room by its link. */
export const getRoomRoute = defineRoute({
  method: 'get',
  path: '/rooms/{id}',
  operationId: 'getRoom',
  tags: ['rooms'],
  request: { params: RoomParamsSchema },
  responses: {
    200: {
      description:
        'The room for its member; for anybody else only the record a discussion is about.',
      content: { 'application/json': { schema: RoomAccessSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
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
  meta: { auth: 'optional', rateLimit: 'rooms.read', public: true },
  errors: [
    'invalid_request',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { param: Record<string, string> };
  out: { param: RoomParams };
};

/** The handler of `GET /v1/rooms/{id}`. */
export function getRoomHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    const now = deps.clock.now();
    const { id } = c.req.valid('param');
    return respond(c, RoomAccessSchema, await openRoom(deps, { viewer, id, now }));
  };
}
