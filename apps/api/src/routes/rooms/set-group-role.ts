import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  GroupMemberParamsSchema,
  GroupRoleBodySchema,
} from '@citizenrun/shared';
import type { GroupMemberParams, GroupRoleBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { changeRole } from '../../services/rooms/groups.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `PUT /v1/rooms/{id}/members/{ref}/role`: makes a member an admin, or an admin a member. */
export const setGroupRoleRoute = defineRoute({
  method: 'put',
  path: '/rooms/{id}/members/{ref}/role',
  operationId: 'setGroupRole',
  tags: ['rooms'],
  request: {
    params: GroupMemberParamsSchema,
    body: { required: true, content: { 'application/json': { schema: GroupRoleBodySchema } } },
  },
  responses: {
    204: { description: 'The role is set.' },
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
    'payload_too_large',
    'upgrade_required',
    'rate_limited',
  ],
});

type Input = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: GroupMemberParams; json: GroupRoleBody };
};

/** The handler of `PUT /v1/rooms/{id}/members/{ref}/role`. */
export function setGroupRoleHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const actor = { userId: viewer.userId, createdAt: viewer.createdAt };
    const { id, ref } = c.req.valid('param');
    const json = c.req.valid('json');
    await changeRole(deps, { actor, id, now }, { ref, role: json.role });
    return c.body(null, 204);
  };
}
