import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ExploreItemPageSchema,
  QueryExploreBodySchema,
} from '@citizenrun/shared';
import type { QueryExploreBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { exploreGrid } from '../../services/explore/explore-grid.ts';
import { zipHome } from '../../services/geo/zip-place.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/**
 * E-EXP-06 `POST /v1/explore/query`: the Explore grid from the districts of a ZIP code out. A read
 * sent as `POST`, because a ZIP code may not travel in a URL (D-1088).
 */
export const queryExploreRoute = defineRoute({
  method: 'post',
  path: '/explore/query',
  operationId: 'queryExplore',
  tags: ['explore'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: QueryExploreBodySchema } },
    },
  },
  responses: {
    200: {
      description:
        "One page of the Explore grid: the ZIP code's districts, then its state, then the nation.",
      content: { 'application/json': { schema: ExploreItemPageSchema } },
    },
    400: {
      description: 'The request or the cursor is not valid, or the ZIP code is not known.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'The session is not valid.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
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
    'origin_rejected',
    'account_suspended',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type QueryExploreInput = {
  in: { json: unknown };
  out: { json: QueryExploreBody };
};

/** The handler of E-EXP-06. Writes nothing; the body, and the ZIP code in it, are never logged. */
export function queryExploreHandler(deps: Deps): Handler<RouterEnv, string, QueryExploreInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const page = await exploreGrid(deps, {
      viewerId: c.get('viewer')?.userId ?? null,
      home: await zipHome(deps.db, body.zip),
      issue: body.issue ?? null,
      allIssues: body.allIssues === true,
      scope: null,
      state: null,
      cursor: body.cursor ?? null,
      limit: body.limit,
      now: deps.clock.now(),
    });
    // A page given in place of the caller's own is one read: it is asked for again until that is there.
    countReadUnits(c, page.standIn === true ? 1 : page.items.length);
    return respond(c, ExploreItemPageSchema, page);
  };
}
