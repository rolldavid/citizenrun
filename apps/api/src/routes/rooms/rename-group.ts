import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  RenameGroupBodySchema,
  RoomParamsSchema,
  RoomViewSchema,
} from '@citizenrun/shared';
import type { RenameGroupBody, RoomParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { nameGroup } from '../../services/rooms/groups.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `PATCH /v1/rooms/{id}`: gives a group another name. */
export const renameGroupRoute = defineRoute({
  method: 'patch',
  path: '/rooms/{id}',
  operationId: 'renameGroup',
  tags: ['rooms'],
  request: {
    params: RoomParamsSchema,
    body: { required: true, content: { 'application/json': { schema: RenameGroupBodySchema } } },
  },
  responses: {
    200: {
      description: 'The group with its name.',
      content: { 'application/json': { schema: RoomViewSchema } },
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
    'room_read_only',
    'daily_limit_reached',
    'unavailable',
    'payload_too_large',
    'upgrade_required',
    'rate_limited',
  ],
});

type Input = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: RoomParams; json: RenameGroupBody };
};

/** The handler of `PATCH /v1/rooms/{id}`. */
export function renameGroupHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const actor = { userId: viewer.userId, createdAt: viewer.createdAt };
    const { id } = c.req.valid('param');
    const json = c.req.valid('json');
    return respond(c, RoomViewSchema, await nameGroup(deps, { actor, id, now }, json.name));
  };
}
