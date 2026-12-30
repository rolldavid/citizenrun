import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, InvitationParamsSchema } from '@citizenrun/shared';
import type { InvitationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { takeBackInvitation } from '../../services/rooms/groups.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `DELETE /v1/invitations/{id}`: takes an invitation back. */
export const revokeInvitationRoute = defineRoute({
  method: 'delete',
  path: '/invitations/{id}',
  operationId: 'revokeInvitation',
  tags: ['rooms'],
  request: { params: InvitationParamsSchema },
  responses: {
    204: { description: 'The invitation is gone.' },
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
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { param: Record<string, string> };
  out: { param: InvitationParams };
};

/** The handler of `DELETE /v1/invitations/{id}`. */
export function revokeInvitationHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const actor = { userId: viewer.userId, createdAt: viewer.createdAt };
    const { id } = c.req.valid('param');
    await takeBackInvitation(deps, { actor, invitationId: id, now });
    return c.body(null, 204);
  };
}
