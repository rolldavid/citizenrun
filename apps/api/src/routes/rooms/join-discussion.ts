import type { Handler } from 'hono';
import {
  DiscussionDoorSchema,
  DiscussionParamsSchema,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { DiscussionParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { joinDiscussion } from '../../services/rooms/doors.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/discussions/{kind}/{id}/join`: Discuss. */
export const joinDiscussionRoute = defineRoute({
  method: 'post',
  path: '/discussions/{kind}/{id}/join',
  operationId: 'joinDiscussion',
  tags: ['rooms'],
  request: { params: DiscussionParamsSchema },
  responses: {
    200: {
      description: 'The state after the join; a repeat finds the same membership.',
      content: { 'application/json': { schema: DiscussionDoorSchema } },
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
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'Too many requests, or the daily limit is reached.',
      content: ERROR_RESPONSE,
    },
    503: {
      description: 'The room is busy; `Retry-After` says when to try again.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'rooms.join' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'upgrade_required',
    'daily_limit_reached',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { param: Record<string, string> };
  out: { param: DiscussionParams };
};

/** The handler of `POST /v1/discussions/{kind}/{id}/join`. */
export function joinDiscussionHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const subject = c.req.valid('param');
    const door = await joinDiscussion(deps, {
      viewer: { userId: viewer.userId, createdAt: viewer.createdAt },
      subject,
      now,
    });
    return respond(c, DiscussionDoorSchema, door);
  };
}
