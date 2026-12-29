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
import { openDoor } from '../../services/rooms/doors.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `GET /v1/discussions/{kind}/{id}`: what Discuss offers the viewer on the page of a record. */
export const getDiscussionRoute = defineRoute({
  method: 'get',
  path: '/discussions/{kind}/{id}',
  operationId: 'getDiscussion',
  tags: ['rooms'],
  request: { params: DiscussionParamsSchema },
  responses: {
    200: {
      description: "The viewer's own state in the discussion of that record.",
      content: { 'application/json': { schema: DiscussionDoorSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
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
  meta: { auth: 'onboarded', rateLimit: 'rooms.read' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

type Input = {
  in: { param: Record<string, string> };
  out: { param: DiscussionParams };
};

/** The handler of `GET /v1/discussions/{kind}/{id}`. */
export function getDiscussionHandler(deps: Deps): Handler<RouterEnv, string, Input> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const subject = c.req.valid('param');
    return respond(
      c,
      DiscussionDoorSchema,
      await openDoor(deps, { viewerId: viewer.userId, subject, now }),
    );
  };
}
