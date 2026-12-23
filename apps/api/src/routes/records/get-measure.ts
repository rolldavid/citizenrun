import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  MeasureDetailSchema,
  MeasureParamsSchema,
} from '@citizenrun/shared';
import type { MeasureParams } from '@citizenrun/shared';
import { PAGE_READ_UNITS } from '../../config/rate-limits.ts';
import type { Deps } from '../../deps.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { buildMeasureDetail } from '../../services/records/measures.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-03 `GET /v1/measures/:idOrSlug`: a measure's versions, labels, roll calls and change log. */
export const getMeasureRoute = defineRoute({
  method: 'get',
  path: '/measures/{idOrSlug}',
  operationId: 'getMeasure',
  tags: ['records'],
  request: { params: MeasureParamsSchema },
  responses: {
    200: {
      description: 'The measure, its labels per version and its roll calls; no member list.',
      content: { 'application/json': { schema: MeasureDetailSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: {
      description: "There is no such measure, or its body's records are not shown.",
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'record.read', public: true },
  errors: [
    'invalid_request',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type GetMeasureInput = {
  in: { param: Record<string, string> };
  out: { param: MeasureParams };
};

/** The handler of E-REC-03. The router sends it with `Cache-Control: no-store`. */
export function getMeasureHandler(deps: Deps): Handler<RouterEnv, string, GetMeasureInput> {
  return async (c) => {
    const { idOrSlug } = c.req.valid('param');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const detail = await buildMeasureDetail(deps.db, record, idOrSlug);
    if (detail === 'not_found') {
      throw new ApiError('not_found');
    }
    countReadUnits(c, PAGE_READ_UNITS);
    return respond(c, MeasureDetailSchema, detail);
  };
}
