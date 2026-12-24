import type { Handler } from 'hono';
import { ApiError, ErrorEnvelopeSchema, RubricSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { buildRubric } from '../../services/records/rubric.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-04 `GET /v1/rubric`: the claim rule's numbers, the rubric and the motion rules per body. */
export const getRubricRoute = defineRoute({
  method: 'get',
  path: '/rubric',
  operationId: 'getRubric',
  tags: ['records'],
  responses: {
    200: {
      description: 'The thresholds, every issue with its families, and the motion rules.',
      content: { 'application/json': { schema: RubricSchema } },
    },
    404: { description: 'The Record is off.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'record.read', public: true },
  errors: [
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

/** The handler of E-REC-04. The router sends it with `Cache-Control: no-store`. */
export function getRubricHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const record = await resolveRecordContext(deps, deps.clock.now());
    const rubric = await buildRubric(deps.db, { ...record, log: deps.logger });
    if (rubric === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, RubricSchema, rubric);
  };
}
