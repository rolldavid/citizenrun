import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListMessagesParamsSchema,
  ListMessagesQuerySchema,
  ListMessagesResponseSchema,
} from '@citizenrun/shared';
import type { ListMessagesParams, ListMessagesQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listMessages } from '../../services/messages/read.ts';
import { messageFor } from '../../services/messages/older-builds.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-MSG-04 `GET /v1/conversations/:id/messages`: one page of the thread, newest first. */
export const listMessagesRoute = defineRoute({
  method: 'get',
  path: '/conversations/{id}/messages',
  operationId: 'listMessages',
  tags: ['messages'],
  request: { params: ListMessagesParamsSchema, query: ListMessagesQuerySchema },
  responses: {
    200: {
      description: 'One page of the messages the viewer may see, newest first.',
      content: { 'application/json': { schema: ListMessagesResponseSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
    404: {
      description: 'No conversation the viewer may see has that id.',
      content: ERROR_RESPONSE,
    },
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
    'not_found',
    'upgrade_required',
    'rate_limited',
  ],
});

type ListMessagesInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: ListMessagesParams; query: ListMessagesQuery };
};

/** The handler of E-MSG-04. Reading never marks the conversation read. */
export function listMessagesHandler(deps: Deps): Handler<RouterEnv, string, ListMessagesInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const client = c.get('client');
    const page = await listMessages(deps, viewer, id, query);
    return respond(c, ListMessagesResponseSchema, {
      ...page,
      items: page.items.map((item) => messageFor(client, item)),
    });
  };
}
