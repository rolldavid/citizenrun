import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, FeedPageSchema, GetFeedQuerySchema } from '@citizenrun/shared';
import type { GetFeedQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getFeed } from '../../services/feed/get-feed.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-FEED-01 `GET /v1/feed`: one page of the viewer's feed, over a stored snapshot. */
export const getFeedRoute = defineRoute({
  method: 'get',
  path: '/feed',
  operationId: 'getFeed',
  tags: ['feed'],
  request: { query: GetFeedQuerySchema },
  responses: {
    200: {
      description: 'One page of the feed snapshot, every item hydrated with current data.',
      content: { 'application/json': { schema: FeedPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
    409: {
      description: 'The cursor names a snapshot that is gone, too old or not the caller’s.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: {
      description: 'Too many requests, or a continuation inside 30 seconds of the last build.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'feed.read' },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'snapshot_expired',
    'upgrade_required',
    'rate_limited',
  ],
});

type GetFeedInput = {
  in: { query: Record<string, string> };
  out: { query: GetFeedQuery };
};

/** The handler of E-FEED-01. The cursor is never logged. */
export function getFeedHandler(deps: Deps): Handler<RouterEnv, string, GetFeedInput> {
  return async (c) => {
    const viewer = c.get('viewer');
    const client = c.get('client');
    if (viewer === null || client === null) {
      throw new Error('The middleware chain set no viewer or client.');
    }
    const page = await getFeed(deps, viewer, c.req.valid('query'), client.value.platform);
    return respond(c, FeedPageSchema, page);
  };
}
