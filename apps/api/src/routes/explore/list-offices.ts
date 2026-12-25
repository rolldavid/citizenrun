import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListOfficesQuerySchema,
  OfficeListPageSchema,
  parseOfficeListQuery,
} from '@citizenrun/shared';
import type { ListOfficesQuery, OfficeListPage, OfficeListQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { createLastGood } from '../../lib/last-good.ts';
import { officeToKeep } from '../../services/explore/kept-office.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { degradedReadsOf } from '../../services/usage/degraded-reads.ts';
import { listOffices } from '../../services/explore/list-offices.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-EXP-01 `GET /v1/offices`: Home's and Explore's office list; a visitor reads the public list (D-1088). */
export const listOfficesRoute = defineRoute({
  method: 'get',
  path: '/offices',
  operationId: 'listOffices',
  tags: ['explore'],
  request: { query: ListOfficesQuerySchema },
  responses: {
    200: {
      description:
        'One page of offices in the sort order, and the number of matches on a district, jurisdiction or own-districts list.',
      content: { 'application/json': { schema: OfficeListPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    401: {
      description: 'The session is not valid, or a visitor asked for their own districts.',
      content: ERROR_RESPONSE,
    },
    422: { description: 'The area holds more than 5,000 offices.', content: ERROR_RESPONSE },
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
    'area_too_large',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type ListOfficesInput = {
  in: { query: Record<string, string> };
  out: { query: ListOfficesQuery };
};

/**
 * The key of a list whose last answer may be given again: a visitor's first page with no search
 * text. Null for every other request; what a person typed is not kept.
 */
export function keptListKey(signedIn: boolean, query: OfficeListQuery): string | null {
  if (signedIn || query.q !== undefined || query.cursor !== undefined) {
    return null;
  }
  return JSON.stringify(Object.entries(query).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * The handler of E-EXP-01. The query string is never logged. While the database is too busy to
 * answer, a visitor gets the list's last answer.
 */
export function listOfficesHandler(deps: Deps): Handler<RouterEnv, string, ListOfficesInput> {
  const lastGood = createLastGood<OfficeListPage>(
    deps,
    'explore.offices',
    (page) => ({ ...page, items: page.items.map(officeToKeep) }),
    (now) => {
      degradedReadsOf(deps).note('last_good', now);
    },
  );
  return async (c) => {
    const viewer = c.get('viewer');
    const query = parseOfficeListQuery(c.req.valid('query'));
    const now = deps.clock.now();
    const read = (): Promise<OfficeListPage> => listOffices(deps, { viewer, query, now });
    const key = keptListKey(viewer !== null, query);
    const page = key === null ? await read() : await lastGood.get(key, now, read);
    countReadUnits(c, page.items.length);
    return respond(c, OfficeListPageSchema, page);
  };
}
