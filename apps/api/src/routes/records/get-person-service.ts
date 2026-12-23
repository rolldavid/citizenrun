import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  PersonRecordParamsSchema,
  PersonServiceSchema,
} from '@citizenrun/shared';
import type { PersonRecordParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { getPersonService } from '../../services/records/person-service.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `GET /v1/people/:id/service`: a person's committee seats and attendance per body and period. */
export const getPersonServiceRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/service',
  operationId: 'getPersonService',
  tags: ['records'],
  request: { params: PersonRecordParamsSchema },
  responses: {
    200: {
      description:
        "The person's committee seats in the current bodies' scopes and attendance per body and period.",
      content: { 'application/json': { schema: PersonServiceSchema } },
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

type GetPersonServiceInput = {
  in: { param: Record<string, string> };
  out: { param: PersonRecordParams };
};

/**
 * The handler of `GET /v1/people/:id/service`. The response is `Cache-Control: no-store`, success
 * and error alike (INV-87).
 */
export function getPersonServiceHandler(
  deps: Deps,
): Handler<RouterEnv, string, GetPersonServiceInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const body = await getPersonService(deps.db, { ...record, log: deps.logger }, id);
    if (body === 'not_found') {
      throw new ApiError('not_found');
    }
    c.header('Cache-Control', 'no-store');
    return respond(c, PersonServiceSchema, body);
  };
}
