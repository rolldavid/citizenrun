import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  SearchQuerySchema,
  SearchResultSchema,
  VISITOR_PAGE_MAX,
} from '@citizenrun/shared';
import type { SearchQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { civicReadContextOf } from '../../services/civic/loaders.ts';
import { runSearch } from '../../services/search/search.ts';
import { synonymsFor } from '../../services/search/synonym-cache.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-EXP-04 `GET /v1/search`: plain-language and name search, power intent and name intent. A visitor finds offices and people, never an account (D-1088). */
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
    401: {
      description: 'The session is not valid, or a visitor searched for accounts.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', staleSession: 'refuse', public: true, rateLimit: 'search' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'client_header_required',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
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
        viewerId: viewer?.userId ?? null,
        q: query.q,
        type: query.type,
        limit: viewer === null ? Math.min(query.limit, VISITOR_PAGE_MAX) : query.limit,
        now: deps.clock.now(),
      },
    );
    countReadUnits(c, result.items.length);
    return respond(c, SearchResultSchema, result);
  };
}
