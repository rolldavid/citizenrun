import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  OFFICE_QUERY_BODY_MAX_BYTES,
  OfficeListPageSchema,
  QueryOfficesBodySchema,
  officeListQueryOfBody,
} from '@citizenrun/shared';
import type { QueryOfficesBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listOffices, NO_OFFICE_LIST_OPTIONS } from '../../services/explore/list-offices.ts';
import { zipHome } from '../../services/geo/zip-place.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/**
 * E-EXP-02 `POST /v1/offices/query`: the office list with `near`, `bbox` and `zip`. A read sent as `POST`,
 * because neither coordinates nor a ZIP code may travel in a URL. A visitor may send `zip` only.
 */
export const queryOfficesRoute = defineRoute({
  method: 'post',
  path: '/offices/query',
  operationId: 'queryOffices',
  tags: ['explore'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: QueryOfficesBodySchema } },
    },
  },
  responses: {
    200: {
      description:
        'One page of offices in the sort order, and the number of matches on the first page of an area.',
      content: { 'application/json': { schema: OfficeListPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    401: {
      description:
        'The session is not valid, or a visitor asked for their own districts, a point or a box.',
      content: ERROR_RESPONSE,
    },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    413: { description: 'The body is over 4,096 bytes.', content: ERROR_RESPONSE },
    422: {
      description: 'The box is over 12 by 8 degrees, or the area holds more than 5,000 offices.',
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
    bodyLimitBytes: OFFICE_QUERY_BODY_MAX_BYTES,
  },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'unauthenticated',
    'client_header_required',
    'origin_rejected',
    'account_suspended',
    'payload_too_large',
    'area_too_large',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type QueryOfficesInput = {
  in: { json: unknown };
  out: { json: QueryOfficesBody };
};

/** The handler of E-EXP-02. The body, and the coordinates or the ZIP code in it, are never logged. */
export function queryOfficesHandler(deps: Deps): Handler<RouterEnv, string, QueryOfficesInput> {
  return async (c) => {
    const viewer = c.get('viewer');
    const { query, near, bbox, zip } = officeListQueryOfBody(c.req.valid('json'));
    if (viewer === null && (near !== null || bbox !== null)) {
      // No exact place is taken from a visitor: a ZIP code is all Explore asks for (D-1088).
      throw new ApiError('unauthenticated');
    }
    const page = await listOffices(
      deps,
      { viewer, query, now: deps.clock.now() },
      {
        ...NO_OFFICE_LIST_OPTIONS,
        near,
        bbox,
        home: zip === null ? null : await zipHome(deps.db, zip),
      },
    );
    countReadUnits(c, page.items.length);
    return respond(c, OfficeListPageSchema, page);
  };
}
