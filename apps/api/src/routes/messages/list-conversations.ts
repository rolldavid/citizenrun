import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListConversationsQuerySchema,
  ListConversationsResponseSchema,
} from '@citizenrun/shared';
import type { ListConversationsQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listConversations } from '../../services/messages/read.ts';
import { conversationFor } from '../../services/messages/older-builds.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-01 `GET /v1/conversations`: one page of the inbox or of Requests, newest first. */
export const listConversationsRoute = defineRoute({
  method: 'get',
  path: '/conversations',
  operationId: 'listConversations',
  tags: ['messages'],
  request: { query: ListConversationsQuerySchema },
  responses: {
    200: {
      description: 'One page of conversations, newest last message first.',
      content: { 'application/json': { schema: ListConversationsResponseSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'messages.read' },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'upgrade_required',
    'rate_limited',
  ],
});

type ListConversationsInput = {
  in: { query: Record<string, string> };
  out: { query: ListConversationsQuery };
};

/** The handler of E-MSG-01. */
export function listConversationsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListConversationsInput> {
  return async (c) => {
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const client = c.get('client');
    const page = await listConversations(deps, viewer, query);
    return respond(c, ListConversationsResponseSchema, {
      ...page,
      items: page.items.map((item) => conversationFor(client, item)),
    });
  };
}
