import type { Handler } from 'hono';
import { ChatsUnreadSchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { countChatsUnread } from '../../services/rooms/inbox.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `GET /v1/chats/unread`: how many chats hold something new. */
export const getChatsUnreadRoute = defineRoute({
  method: 'get',
  path: '/chats/unread',
  operationId: 'getChatsUnread',
  tags: ['rooms'],
  responses: {
    200: {
      description: 'The number of chats with something new, by kind.',
      content: { 'application/json': { schema: ChatsUnreadSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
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
  meta: { auth: 'onboarded', rateLimit: 'chats.unread' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'upgrade_required',
    'rate_limited',
    'unavailable',
  ],
});

/** The handler of `GET /v1/chats/unread`. */
export function getChatsUnreadHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const viewerId = viewer.userId;
    return respond(c, ChatsUnreadSchema, await countChatsUnread(deps, { viewerId, now }));
  };
}
