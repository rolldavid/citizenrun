import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  RecordCoverageQuerySchema,
  RecordCoverageSchema,
} from '@citizenrun/shared';
import type { RecordCoverageQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { buildRecordCoverage } from '../../services/records/coverage.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-07 `GET /v1/records/coverage`: every body with its stage as shown, `off` included. */
export const getRecordCoverageRoute = defineRoute({
  method: 'get',
  path: '/records/coverage',
  operationId: 'getRecordCoverage',
  tags: ['records'],
  request: { query: RecordCoverageQuerySchema },
  responses: {
    200: {
      description: 'Every body, or those of one scope, with its coverage, stage and numbers.',
      content: { 'application/json': { schema: RecordCoverageSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: { description: 'The Record is off.', content: ERROR_RESPONSE },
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

type GetRecordCoverageInput = {
  in: { query: Record<string, string> };
  out: { query: RecordCoverageQuery };
};

/** The handler of E-REC-07. The router sends it with `Cache-Control: no-store`. */
export function getRecordCoverageHandler(
  deps: Deps,
): Handler<RouterEnv, string, GetRecordCoverageInput> {
  return async (c) => {
    const { scope } = c.req.valid('query');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const coverage = await buildRecordCoverage(deps.db, record, scope ?? null);
    if (coverage === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, RecordCoverageSchema, coverage);
  };
}
