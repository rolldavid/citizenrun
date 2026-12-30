import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  FollowPersonParamsSchema,
  FollowPersonResponseSchema,
} from '@citizenrun/shared';
import type { FollowPersonParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { followPerson } from '../../services/people/follow-person.ts';
import { chatAfterFollow } from '../../services/rooms/states.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-PPL-03 `POST /v1/people/:id/follow`: follows a person; a repeat answers the same. */
export const followPersonRoute = defineRoute({
  method: 'post',
  path: '/people/{id}/follow',
  operationId: 'followPerson',
  tags: ['people'],
  request: { params: FollowPersonParamsSchema },
  responses: {
    200: {
      description: 'The viewer follows the person; a merged person is followed as the survivor.',
      content: { 'application/json': { schema: FollowPersonResponseSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        "Onboarding is not finished, the request-forgery check failed, the account is suspended, or the viewer and the person's owner block each other.",
      content: ERROR_RESPONSE,
    },
    404: {
      description: 'No person has that id, or the person has no profile.',
      content: ERROR_RESPONSE,
    },
    422: { description: 'The person is retired.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'The daily follow limit is reached, or too many requests.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'people_write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'forbidden',
    'not_found',
    'person_retired',
    'upgrade_required',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type FollowPersonInput = {
  in: { param: Record<string, string> };
  out: { param: FollowPersonParams };
};

/** The handler of E-PPL-03. */
export function followPersonHandler(deps: Deps): Handler<RouterEnv, string, FollowPersonInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const { personId } = await followPerson(deps, {
      viewer: { userId: viewer.userId, createdAt: viewer.createdAt },
      personId: id,
      now,
    });
    const chat = await chatAfterFollow(deps, {
      userId: viewer.userId,
      subject: { kind: 'person', id: personId },
      now,
    });
    return respond(c, FollowPersonResponseSchema, { following: true, chat });
  };
}
