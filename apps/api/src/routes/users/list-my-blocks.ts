import type { Handler } from 'hono';
import {
  BlockedUserViewPageSchema,
  ErrorEnvelopeSchema,
  ListMyBlocksQuerySchema,
} from '@citizenrun/shared';
import type { ListMyBlocksQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listMyBlocks } from '../../services/users/blocks.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-USR-09 `GET /v1/me/blocks`: the users the viewer blocked, so each can be unblocked. */
export const listMyBlocksRoute = defineRoute({
  method: 'get',
  path: '/me/blocks',
  operationId: 'listMyBlocks',
  tags: ['users'],
  request: { query: ListMyBlocksQuerySchema },
  responses: {
    200: {
      description: 'One page of the users the viewer blocked, by id.',
      content: { 'application/json': { schema: BlockedUserViewPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'social.list' },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'unauthenticated',
    'upgrade_required',
    'rate_limited',
  ],
});

type ListMyBlocksInput = {
  in: { query: Record<string, string> };
  out: { query: ListMyBlocksQuery };
};

/** The handler of E-USR-09. */
export function listMyBlocksHandler(deps: Deps): Handler<RouterEnv, string, ListMyBlocksInput> {
  return async (c) => {
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    return respond(c, BlockedUserViewPageSchema, await listMyBlocks(deps, viewer, query, now));
  };
}
