import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListHelpOffersQuerySchema,
  ListHelpOffersResponseSchema,
} from '@citizenrun/shared';
import type { ListHelpOffersQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listHelpOffers } from '../../services/help/list-help-offers.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-HELP-03 `GET /v1/me/help-offers`: the Supporters list (received, the default) or the offers made. */
export const listHelpOffersRoute = defineRoute({
  method: 'get',
  path: '/me/help-offers',
  operationId: 'listHelpOffers',
  tags: ['help'],
  request: { query: ListHelpOffersQuerySchema },
  responses: {
    200: {
      description: 'One page of standing offers, newest first.',
      content: { 'application/json': { schema: ListHelpOffersResponseSchema } },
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

type ListHelpOffersInput = {
  in: { query: Record<string, string> };
  out: { query: ListHelpOffersQuery };
};

/** The handler of E-HELP-03. */
export function listHelpOffersHandler(deps: Deps): Handler<RouterEnv, string, ListHelpOffersInput> {
  return async (c) => {
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    return respond(c, ListHelpOffersResponseSchema, await listHelpOffers(deps, viewer, query, now));
  };
}
