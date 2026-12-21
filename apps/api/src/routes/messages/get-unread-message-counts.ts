import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, UnreadMessageCountsSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getUnreadMessageCounts } from '../../services/messages/unread.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-12 `GET /v1/messages/unread-count`: the two message badges. */
export const getUnreadMessageCountsRoute = defineRoute({
  method: 'get',
  path: '/messages/unread-count',
  operationId: 'getUnreadMessageCounts',
  tags: ['messages'],
  responses: {
    200: {
      description: 'Unread active conversations and unread incoming requests, each at most 100.',
      content: { 'application/json': { schema: UnreadMessageCountsSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'messages.unread' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'upgrade_required',
    'rate_limited',
  ],
});

/** The handler of E-MSG-12. */
export function getUnreadMessageCountsHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    return respond(c, UnreadMessageCountsSchema, await getUnreadMessageCounts(deps, viewer));
  };
}
