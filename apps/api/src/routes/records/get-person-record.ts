import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  PersonRecordParamsSchema,
  PersonRecordSchema,
} from '@citizenrun/shared';
import type { PersonRecordParams } from '@citizenrun/shared';
import { PAGE_READ_UNITS } from '../../config/rate-limits.ts';
import type { Deps } from '../../deps.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { buildPersonRecord } from '../../services/records/person-record.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-01 `GET /v1/people/:id/record`: a person's Record section, logged out or signed in. */
export const getPersonRecordRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/record',
  operationId: 'getPersonRecord',
  tags: ['records'],
  request: { params: PersonRecordParamsSchema },
  responses: {
    200: {
      description: "The person's Record section: the bodies shown and the topics in order.",
      content: { 'application/json': { schema: PersonRecordSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: {
      description: 'No such person, or the Record section does not show for the person.',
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

type GetPersonRecordInput = {
  in: { param: Record<string, string> };
  out: { param: PersonRecordParams };
};

/**
 * The handler of E-REC-01. The router sends it with `Cache-Control: no-store`; the viewer's issue
 * picks order the topics and are never echoed.
 */
export function getPersonRecordHandler(
  deps: Deps,
): Handler<RouterEnv, string, GetPersonRecordInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const now = deps.clock.now();
    const record = await resolveRecordContext(deps, now);
    const viewer = c.get('viewer');
    const body = await buildPersonRecord(
      deps.db,
      deps,
      { ...record, log: deps.logger },
      { id, viewerId: viewer?.userId ?? null, now },
    );
    if (body === 'not_found') {
      throw new ApiError('not_found');
    }
    countReadUnits(c, PAGE_READ_UNITS);
    return respond(c, PersonRecordSchema, body);
  };
}
