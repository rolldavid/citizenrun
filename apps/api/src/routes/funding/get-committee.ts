import type { Handler } from 'hono';
import {
  ApiError,
  CommitteeDetailSchema,
  CommitteeParamsSchema,
  ErrorEnvelopeSchema,
} from '@citizenrun/shared';
import type { CommitteeParams } from '@citizenrun/shared';
import { PAGE_READ_UNITS } from '../../config/rate-limits.ts';
import type { Deps } from '../../deps.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { buildCommitteeDetail } from '../../services/funding/committee.ts';
import { resolveRecordContext } from '../../services/records/context.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-FND-03 `GET /v1/committees/:fecId`: the page of a committee that has one. */
export const getCommitteeRoute = defineRoute({
  method: 'get',
  path: '/committees/{fecId}',
  operationId: 'getCommittee',
  tags: ['funding'],
  request: { params: CommitteeParamsSchema },
  responses: {
    200: {
      description: 'Facts about the committee; never a list of recipients.',
      content: { 'application/json': { schema: CommitteeDetailSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: {
      description: 'Funding is off, there is no such committee, or the committee has no page.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'funding.read', public: true },
  errors: [
    'invalid_request',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type GetCommitteeInput = {
  in: { param: Record<string, string> };
  out: { param: CommitteeParams };
};

/** The handler of E-FND-03. The router sends it with `Cache-Control: no-store`. */
export function getCommitteeHandler(deps: Deps): Handler<RouterEnv, string, GetCommitteeInput> {
  return async (c) => {
    const { fecId } = c.req.valid('param');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const detail = await buildCommitteeDetail(deps.db, { ...record, log: deps.logger }, fecId);
    if (detail === 'not_found') {
      throw new ApiError('not_found');
    }
    countReadUnits(c, PAGE_READ_UNITS);
    return respond(c, CommitteeDetailSchema, detail);
  };
}
