import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, HideFeedItemBodySchema } from '@citizenrun/shared';
import type { HideFeedItemBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { hideFeedItem } from '../../services/feed/hide-item.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-FEED-03 `POST /v1/feed/hide`: "Not interested", for good. */
export const hideFeedItemRoute = defineRoute({
  method: 'post',
  path: '/feed/hide',
  operationId: 'hideFeedItem',
  tags: ['feed'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: HideFeedItemBodySchema } },
    },
  },
  responses: {
    204: { description: 'The item is hidden; a repeat answers the same.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'feed.hide' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'rate_limited',
  ],
});

type HideFeedItemInput = {
  in: { json: unknown };
  out: { json: HideFeedItemBody };
};

/** The handler of E-FEED-03. The key, the position and the snapshot id are never logged. */
export function hideFeedItemHandler(deps: Deps): Handler<RouterEnv, string, HideFeedItemInput> {
  return async (c) => {
    const viewer = c.get('viewer');
    const client = c.get('client');
    if (viewer === null || client === null) {
      throw new Error('The middleware chain set no viewer or client.');
    }
    await hideFeedItem(deps, viewer, c.req.valid('json'), client.value.platform);
    return c.body(null, 204);
  };
}
