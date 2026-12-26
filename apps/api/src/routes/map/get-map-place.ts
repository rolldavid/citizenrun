import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListOfficesQuerySchema,
  MapPlaceParamsSchema,
  MapPlaceQuerySchema,
  MapPlaceSchema,
  parseOfficeListQuery,
} from '@citizenrun/shared';
import type { MapPlaceParams, MapPlaceQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getMapPlace } from '../../services/explore/map-place.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `GET /v1/map/places/{districtId}`: the offices whose districts cover some or all of a place, counted by level (D-1087). A visitor reads it too (D-1088). */
export const getMapPlaceRoute = defineRoute({
  method: 'get',
  path: '/map/places/{districtId}',
  operationId: 'getMapPlace',
  tags: ['map'],
  request: { params: MapPlaceParamsSchema, query: MapPlaceQuerySchema },
  responses: {
    200: {
      description:
        'The place, and its offices by level: its own, those inside it and those of the districts that overlap it.',
      content: { 'application/json': { schema: MapPlaceSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'The session is not valid.', content: ERROR_RESPONSE },
    404: { description: 'No such district.', content: ERROR_RESPONSE },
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
    'unauthenticated',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type GetMapPlaceInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: MapPlaceParams; query: MapPlaceQuery };
};

/** The handler of the place counts. Neither the place nor the query is ever logged. */
export function getMapPlaceHandler(deps: Deps): Handler<RouterEnv, string, GetMapPlaceInput> {
  return async (c) => {
    const place = await getMapPlace(deps, {
      viewer: c.get('viewer'),
      districtId: c.req.valid('param').districtId,
      query: parseOfficeListQuery(ListOfficesQuerySchema.parse(c.req.valid('query'))),
      now: deps.clock.now(),
    });
    // The answer names no office: its offices are read, and counted row by row, through E-EXP-01.
    countReadUnits(c, 1);
    return respond(c, MapPlaceSchema, place);
  };
}
