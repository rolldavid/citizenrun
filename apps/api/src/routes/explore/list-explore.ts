import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ExploreItemPageSchema,
  ListExploreQuerySchema,
} from '@citizenrun/shared';
import type { ListExploreQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { exploreGrid } from '../../services/explore/explore-grid.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-EXP-03 `GET /v1/explore`: the Explore grid. A visitor reads the nation or one state (D-1088). */
export const listExploreRoute = defineRoute({
  method: 'get',
  path: '/explore',
  operationId: 'listExplore',
  tags: ['explore'],
  request: { query: ListExploreQuerySchema },
  responses: {
    200: {
      description:
        "One page of the Explore grid: the viewer's districts, then the state, then the nation.",
      content: { 'application/json': { schema: ExploreItemPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    401: {
      description: 'The session is not valid, or a visitor asked for their own districts.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: {
    auth: 'optional',
    staleSession: 'refuse',
    public: true,
    rateLimit: 'explore_list',
  },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'unauthenticated',
    'client_header_required',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type ListExploreInput = {
  in: { query: Record<string, string> };
  out: { query: ListExploreQuery };
};

/** The handler of E-EXP-03. Writes nothing; the query string is never logged. */
export function listExploreHandler(deps: Deps): Handler<RouterEnv, string, ListExploreInput> {
  return async (c) => {
    const query = c.req.valid('query');
    const page = await exploreGrid(deps, {
      viewerId: c.get('viewer')?.userId ?? null,
      home: null,
      issue: query.issue ?? null,
      allIssues: query.allIssues === 'true',
      scope: query.scope ?? null,
      state: query.state ?? null,
      cursor: query.cursor ?? null,
      limit: query.limit,
      now: deps.clock.now(),
    });
    // A page given in place of the caller's own is one read: it is asked for again until that is there.
    countReadUnits(c, page.standIn === true ? 1 : page.items.length);
    return respond(c, ExploreItemPageSchema, page);
  };
}
