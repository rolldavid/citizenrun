import type { Handler } from 'hono';
import { ApiError, ErrorEnvelopeSchema, MoneyMethodSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { buildMoneyMethod } from '../../services/funding/method.ts';
import { resolveRecordContext } from '../../services/records/context.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-FND-04 `GET /v1/money/method`: the money part of the method page. */
export const getMoneyMethodRoute = defineRoute({
  method: 'get',
  path: '/money/method',
  operationId: 'getMoneyMethod',
  tags: ['funding'],
  responses: {
    200: {
      description: 'Rule M, the thresholds, the platforms and the committees by status.',
      content: { 'application/json': { schema: MoneyMethodSchema } },
    },
    404: { description: 'Funding is off.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'funding.read', public: true },
  errors: [
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

/** The handler of E-FND-04. The router sends it with `Cache-Control: no-store`. */
export function getMoneyMethodHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const record = await resolveRecordContext(deps, deps.clock.now());
    const method = await buildMoneyMethod(deps.db, { ...record, log: deps.logger });
    if (method === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, MoneyMethodSchema, method);
  };
}
