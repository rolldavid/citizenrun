import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListSuggestionsQuerySchema,
  ListSuggestionsResponseSchema,
} from '@citizenrun/shared';
import type { ListSuggestionsQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listSuggestions } from '../../services/feed/list-suggestions.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-FEED-04 `GET /v1/suggestions`: suggested follows, for the desktop right column. */
export const listSuggestionsRoute = defineRoute({
  method: 'get',
  path: '/suggestions',
  operationId: 'listSuggestions',
  tags: ['feed'],
  request: { query: ListSuggestionsQuerySchema },
  responses: {
    200: {
      description: 'The best suggestions of the nightly build, never paged.',
      content: { 'application/json': { schema: ListSuggestionsResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'Onboarding is not finished.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'social.list' },
  errors: ['invalid_request', 'unauthenticated', 'onboarding_incomplete', 'rate_limited'],
});

type ListSuggestionsInput = {
  in: { query: Record<string, string> };
  out: { query: ListSuggestionsQuery };
};

/** The handler of E-FEED-04. */
export function listSuggestionsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListSuggestionsInput> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const page = await listSuggestions(deps, viewer, c.req.valid('query'));
    return respond(c, ListSuggestionsResponseSchema, page);
  };
}
