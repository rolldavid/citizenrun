import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  PersonMoneyParamsSchema,
  PersonMoneyQuerySchema,
  PersonMoneySchema,
} from '@citizenrun/shared';
import type { PersonMoneyParams, PersonMoneyQuery } from '@citizenrun/shared';
import { PAGE_READ_UNITS } from '../../config/rate-limits.ts';
import type { Deps } from '../../deps.ts';
import { countReadUnits } from '../../middleware/daily-reads.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { buildPersonMoney } from '../../services/funding/person-money.ts';
import { resolveRecordContext } from '../../services/records/context.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-FND-01 `GET /v1/people/:id/money`: a person's Funding, logged out or signed in. */
export const getPersonMoneyRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/money',
  operationId: 'getPersonMoney',
  tags: ['funding'],
  request: { params: PersonMoneyParamsSchema, query: PersonMoneyQuerySchema },
  responses: {
    200: {
      description: "The person's Funding: every period of the window, newest first.",
      content: { 'application/json': { schema: PersonMoneySchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: {
      description:
        'No such person, Funding is off, the scope is not loaded, or the period is not in the window.',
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

type GetPersonMoneyInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: PersonMoneyParams; query: PersonMoneyQuery };
};

/** The handler of E-FND-01. The router sends it with `Cache-Control: no-store`. */
export function getPersonMoneyHandler(deps: Deps): Handler<RouterEnv, string, GetPersonMoneyInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const money = await buildPersonMoney(deps.db, { ...record, log: deps.logger }, id, query);
    if (money === 'not_found') {
      throw new ApiError('not_found');
    }
    countReadUnits(c, PAGE_READ_UNITS);
    return respond(c, PersonMoneySchema, money);
  };
}
