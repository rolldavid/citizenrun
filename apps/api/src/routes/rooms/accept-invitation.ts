import type { Handler } from 'hono';
import {
  AcceptInvitationResponseSchema,
  ErrorEnvelopeSchema,
  InvitationParamsSchema,
} from '@citizenrun/shared';
import type { InvitationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { acceptInvite } from '../../services/rooms/groups.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/invitations/{id}/accept`: brings the viewer into the group they were invited to. */
export const acceptInvitationRoute = defineRoute({
  method: 'post',
  path: '/invitations/{id}/accept',
  operationId: 'acceptInvitation',
  tags: ['rooms'],
  request: { params: InvitationParamsSchema },
  responses: {
    200: {
      description: 'The group.',
      content: { 'application/json': { schema: AcceptInvitationResponseSchema } },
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
    'not_found',
    'invitation_closed',
    'group_full',
    'chat_limit',
    'room_paused',
    'unavailable',
    'upgrade_required',
    'rate_limited',
  ],
});

type Input = {
  in: { param: Record<string, string> };
  out: { param: InvitationParams };
};

/** The handler of `POST /v1/invitations/{id}/accept`. */
export function acceptInvitationHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const actor = { userId: viewer.userId, createdAt: viewer.createdAt };
    const { id } = c.req.valid('param');
    return respond(c, AcceptInvitationResponseSchema, {
      room: await acceptInvite(deps, { actor, invitationId: id, now }),
    });
  };
}
