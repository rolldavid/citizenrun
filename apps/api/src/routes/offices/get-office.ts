import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  GetOfficeParamsSchema,
  GetOfficeQuerySchema,
  OfficeDetailSchema,
} from '@citizenrun/shared';
import type { GetOfficeParams, GetOfficeQuery } from '@citizenrun/shared';
import { PAGE_READ_UNITS } from '../../config/rate-limits.ts';
import type { Deps } from '../../deps.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { LOGGED_OUT_VIEWER_CACHE_CONTROL } from '../../services/civic/cache.ts';
import { winLineNeedsNoStore } from '../../services/civic/loaders.ts';
import { sendsRaceMoney } from '../../services/funding/race-outside.ts';
import { loadOfficeDetail } from '../../services/offices/get-office.ts';
import { sendsRecord } from '../../services/records/track-record.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };
const NO_STORE = 'no-store';

/** E-OFF-01 `GET /v1/offices/:idOrSlug`: the office page, logged out or signed in. */
export const getOfficeRoute = defineRoute({
  method: 'get',
  path: '/offices/{idOrSlug}',
  operationId: 'getOffice',
  tags: ['offices'],
  request: { params: GetOfficeParamsSchema, query: GetOfficeQuerySchema },
  responses: {
    200: {
      description: 'Every fact of the office with its proof, and the next fileable election.',
      content: { 'application/json': { schema: OfficeDetailSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: { description: 'No office has that id or slug.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'civic_read', public: true },
  errors: [
    'invalid_request',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type GetOfficeInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: GetOfficeParams; query: GetOfficeQuery };
};

/**
 * The handler of E-OFF-01. A logged-out answer is private to the browser (L-cache-headers); one
 * with a known money or record part, a win line money or record item, any listed person's
 * positions, known votes or known money, or the money of the race or of the seat's last races, is
 * no-store.
 */
export function getOfficeHandler(deps: Deps): Handler<RouterEnv, string, GetOfficeInput> {
  return async (c) => {
    const { idOrSlug } = c.req.valid('param');
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    const now = deps.clock.now();
    const detail = await loadOfficeDetail(deps, {
      idOrSlug,
      viewerId: viewer?.userId ?? null,
      singleIssueId: query.issue ?? null,
      now,
    });
    if (detail === null) {
      throw new ApiError('not_found');
    }
    // A known money or record part or item, or a person's positions, votes or money, is never kept by a cache (PC12C-01).
    if (
      detail.winPath.money.status === 'known' ||
      detail.winPath.record.status === 'known' ||
      winLineNeedsNoStore([detail]) ||
      detail.officeholders.some(sendsRecord) ||
      detail.candidates.some(sendsRecord) ||
      sendsRaceMoney(detail.raceOutside) ||
      detail.seatCampaigns.races.length > 0
    ) {
      c.header('Cache-Control', NO_STORE);
    } else if (viewer === null) {
      c.header('Cache-Control', LOGGED_OUT_VIEWER_CACHE_CONTROL);
    }
    countReadUnits(c, PAGE_READ_UNITS);
    return respond(c, OfficeDetailSchema, detail);
  };
}
