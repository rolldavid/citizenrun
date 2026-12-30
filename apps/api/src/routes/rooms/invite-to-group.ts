import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  InviteBodySchema,
  RoomParamsSchema,
  SentInvitationsSchema,
} from '@citizenrun/shared';
import type { InviteBody, RoomParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { invite } from '../../services/rooms/groups.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/rooms/{id}/invitations`: invites people into a group. */
export const inviteToGroupRoute = defineRoute({
  method: 'post',
  path: '/rooms/{id}/invitations',
  operationId: 'inviteToGroup',
  tags: ['rooms'],
  request: {
    params: RoomParamsSchema,
    body: { required: true, content: { 'application/json': { schema: InviteBodySchema } } },
  },
  responses: {
    200: {
      description: 'The invitations as those who run the group see them.',
      content: { 'application/json': { schema: SentInvitationsSchema } },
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
  meta: { auth: 'onboarded', rateLimit: 'rooms.write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'invite_not_allowed',
    'daily_limit_reached',
    'group_full',
    'room_read_only',
    'unavailable',
    'payload_too_large',
    'upgrade_required',
    'rate_limited',
  ],
});

type Input = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: RoomParams; json: InviteBody };
};

/** The handler of `POST /v1/rooms/{id}/invitations`. */
export function inviteToGroupHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const actor = { userId: viewer.userId, createdAt: viewer.createdAt };
    const { id } = c.req.valid('param');
    const json = c.req.valid('json');
    return respond(c, SentInvitationsSchema, {
      invitations: await invite(deps, { actor, id, now }, json.inviteeIds),
    });
  };
}
