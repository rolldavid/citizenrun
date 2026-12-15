import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  RecordFeedEventsBodySchema,
  RecordFeedEventsResponseSchema,
} from '@citizenrun/shared';
import type { RecordFeedEventsBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { recordFeedEvents } from '../../services/feed/record-events.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-FEED-02 `POST /v1/feed/events`: what happened to feed items, in batches. */
export const recordFeedEventsRoute = defineRoute({
  method: 'post',
  path: '/feed/events',
  operationId: 'recordFeedEvents',
  tags: ['feed'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RecordFeedEventsBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The events stored and the events dropped.',
      content: { 'application/json': { schema: RecordFeedEventsResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'feed.events' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'rate_limited',
  ],
});

type RecordFeedEventsInput = {
  in: { json: unknown };
  out: { json: RecordFeedEventsBody };
};

/** The handler of E-FEED-02. Event values, keys, positions and the session id are never logged. */
export function recordFeedEventsHandler(
  deps: Deps,
): Handler<RouterEnv, string, RecordFeedEventsInput> {
  return async (c) => {
    const viewer = c.get('viewer');
    const client = c.get('client');
    if (viewer === null || client === null) {
      throw new Error('The middleware chain set no viewer or client.');
    }
    const counts = await recordFeedEvents(deps, viewer, c.req.valid('json'), client.value.platform);
    return respond(c, RecordFeedEventsResponseSchema, counts);
  };
}
