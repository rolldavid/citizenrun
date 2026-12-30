import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  UnfollowPersonParamsSchema,
  UnfollowPersonResponseSchema,
} from '@citizenrun/shared';
import type { UnfollowPersonParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { unfollowPerson } from '../../services/people/unfollow-person.ts';
import { chatAfterUnfollow } from '../../services/rooms/states.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-PPL-04 `DELETE /v1/people/:id/follow`: ends the follow of the person and of its owner. */
export const unfollowPersonRoute = defineRoute({
  method: 'delete',
  path: '/people/{id}/follow',
  operationId: 'unfollowPerson',
  tags: ['people'],
  request: { params: UnfollowPersonParamsSchema },
  responses: {
    200: {
      description: "The viewer follows neither the person nor the person's owner.",
      content: { 'application/json': { schema: UnfollowPersonResponseSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'No person has that id, or the person has no profile.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'people_write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'upgrade_required',
    'rate_limited',
  ],
});

type UnfollowPersonInput = {
  in: { param: Record<string, string> };
  out: { param: UnfollowPersonParams };
};

/** The handler of E-PPL-04. */
export function unfollowPersonHandler(deps: Deps): Handler<RouterEnv, string, UnfollowPersonInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const state = await unfollowPerson(deps, { userId: viewer.userId, personId: id });
    const chat = await chatAfterUnfollow(deps, {
      userId: viewer.userId,
      subject: { kind: 'person', id },
      now: deps.clock.now(),
    });
    return respond(c, UnfollowPersonResponseSchema, chat === null ? state : { ...state, chat });
  };
}
