import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  MoneyChannelSchema,
  MoneyRowPageSchema,
  PersonMoneyParamsSchema,
  PersonMoneyRowsQuerySchema,
} from '@citizenrun/shared';
import type { PersonMoneyParams, PersonMoneyRowsQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { buildMoneyRowPage } from '../../services/funding/money-rows.ts';
import { resolveRecordContext } from '../../services/records/context.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-FND-02 `GET /v1/people/:id/money/rows`: every listed row of one period, channels and recipient kind. */
export const listPersonMoneyRowsRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/money/rows',
  operationId: 'listPersonMoneyRows',
  tags: ['funding'],
  request: { params: PersonMoneyParamsSchema, query: PersonMoneyRowsQuerySchema },
  responses: {
    200: {
      description: 'One page of rows in the published order, rows under the floor included.',
      content: { 'application/json': { schema: MoneyRowPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: {
      description:
        'No such person, Funding is off, the scope is not loaded, or the period is not one of the person’s.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'funding.read', public: true },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type ListPersonMoneyRowsInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: PersonMoneyParams; query: PersonMoneyRowsQuery };
};

/** The handler of E-FND-02. The router sends it with `Cache-Control: no-store`. */
export function listPersonMoneyRowsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListPersonMoneyRowsInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const page = await buildMoneyRowPage(deps.db, { ...record, log: deps.logger }, id, {
      cycle: query.cycle,
      channels: query.channel.split(',').map((channel) => MoneyChannelSchema.parse(channel)),
      recipientKind: query.recipientKind,
      committees: query.committee === undefined ? null : query.committee.split(','),
      scope: query.scope,
      cursor: query.cursor ?? null,
      limit: query.limit,
    });
    if (page === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, MoneyRowPageSchema, page);
  };
}
