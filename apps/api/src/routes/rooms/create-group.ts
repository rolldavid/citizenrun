import type { Handler } from 'hono';
import {
  CreateGroupBodySchema,
  CreateGroupResponseSchema,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { CreateGroupBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { makeGroup } from '../../services/rooms/groups.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/groups`: makes a group and invites its first people. */
export const createGroupRoute = defineRoute({
  method: 'post',
  path: '/groups',
  operationId: 'createGroup',
  tags: ['rooms'],
  request: {
    body: { required: true, content: { 'application/json': { schema: CreateGroupBodySchema } } },
  },
  responses: {
    200: {
      description: 'The request was made before; what it stored, as it is now.',
      content: { 'application/json': { schema: CreateGroupResponseSchema } },
    },
    201: {
      description: 'The group is made.',
      content: { 'application/json': { schema: CreateGroupResponseSchema } },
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
      description:
        'The room is busy, or joining is paused; `Retry-After` of the first says when to try again.',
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
    'invite_not_allowed',
    'daily_limit_reached',
    'chat_limit',
    'room_paused',
    'group_full',
    'unavailable',
    'payload_too_large',
    'upgrade_required',
    'rate_limited',
  ],
});

type Input = {
  in: { json: unknown };
  out: { json: CreateGroupBody };
};

/** The handler of `POST /v1/groups`. */
export function createGroupHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const actor = { userId: viewer.userId, createdAt: viewer.createdAt };
    const json = c.req.valid('json');
    const result = await makeGroup(deps, { actor, body: json, now });
    return respond(c, CreateGroupResponseSchema, result.response, result.httpStatus);
  };
}
