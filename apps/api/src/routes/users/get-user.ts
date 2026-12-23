import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, GetUserParamsSchema, UserProfileSchema } from '@citizenrun/shared';
import type { GetUserParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getUserProfile } from '../../services/users/profile.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-USR-01 `GET /v1/users/:handle`: a profile, logged out or signed in. */
export const getUserRoute = defineRoute({
  method: 'get',
  path: '/users/{handle}',
  operationId: 'getUser',
  tags: ['users'],
  request: { params: GetUserParamsSchema },
  responses: {
    200: {
      description: 'The profile, its counts and its public declarations.',
      content: { 'application/json': { schema: UserProfileSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: { description: 'No user with that handle can be shown.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', public: true, rateLimit: 'social.publicRead' },
  errors: [
    'invalid_request',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type GetUserInput = {
  in: { param: Record<string, string> };
  out: { param: GetUserParams };
};

/** The handler of E-USR-01. */
export function getUserHandler(deps: Deps): Handler<RouterEnv, string, GetUserInput> {
  return async (c) => {
    const { handle } = c.req.valid('param');
    const viewer = c.get('viewer');
    const now = deps.clock.now();
    return respond(c, UserProfileSchema, await getUserProfile(deps, viewer, handle, now));
  };
}
