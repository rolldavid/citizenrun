import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, SearchQuerySchema, SearchResultSchema } from '@citizenrun/shared';
import type { SearchQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { civicReadContextOf } from '../../services/civic/loaders.ts';
import { runSearch } from '../../services/search/search.ts';
import { synonymsFor } from '../../services/search/synonym-cache.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-EXP-04 `GET /v1/search`: plain-language and name search, power intent and name intent. */
export const searchRoute = defineRoute({
  method: 'get',
  path: '/search',
  operationId: 'search',
  tags: ['explore'],
  request: { query: SearchQuerySchema },
  responses: {
    200: {
      description:
        'The search result: the intent, the kept powers of a power-intent search and the items in display order.',
      content: { 'application/json': { schema: SearchResultSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'search' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'client_header_required',
    'upgrade_required',
    'rate_limited',
  ],
});

type SearchInput = {
  in: { query: Record<string, string> };
  out: { query: SearchQuery };
};

/** The handler of E-EXP-04. The query text is never logged (CTL-33). */
export function searchHandler(deps: Deps): Handler<RouterEnv, string, SearchInput> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const query = c.req.valid('query');
    const result = await runSearch(
      {
        db: deps.db,
        keyRing: deps.keyRing,
        ctx: civicReadContextOf(deps),
        synonyms: (now) => synonymsFor(deps, deps.db, now),
        rerank: deps.searchRerankCache,
      },
      {
        viewerId: viewer.userId,
        q: query.q,
        type: query.type,
        limit: query.limit,
        now: deps.clock.now(),
      },
    );
    return respond(c, SearchResultSchema, result);
  };
}
