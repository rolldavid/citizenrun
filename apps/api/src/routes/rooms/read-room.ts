import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ReadRoomBodySchema,
  ReadRoomResponseSchema,
  RoomParamsSchema,
} from '@citizenrun/shared';
import type { ReadRoomBody, RoomParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { readRoom } from '../../services/rooms/messages.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/rooms/{id}/read`: moves the viewer's own read mark. */
export const readRoomRoute = defineRoute({
  method: 'post',
  path: '/rooms/{id}/read',
  operationId: 'readRoom',
  tags: ['rooms'],
  request: {
    params: RoomParamsSchema,
    body: { required: true, content: { 'application/json': { schema: ReadRoomBodySchema } } },
  },
  responses: {
    200: {
      description: 'Where the mark stands now; it never goes back.',
      content: { 'application/json': { schema: ReadRoomResponseSchema } },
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
    409: { description: 'What the request rests on has changed.', content: ERROR_RESPONSE },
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
    'membership_changed',
    'payload_too_large',
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: RoomParams; json: ReadRoomBody };
};

/** The handler of `POST /v1/rooms/{id}/read`. */
export function readRoomHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const viewerId = viewer.userId;
    const { id } = c.req.valid('param');
    const json = c.req.valid('json');
    return respond(c, ReadRoomResponseSchema, await readRoom(deps, { viewerId, id, now }, json));
  };
}
