import type { Handler } from 'hono';
import { CoverageSchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getCoverage } from '../../services/map/get-coverage.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-TILE-06 `GET /v1/coverage`: the covered states and Jump areas, the same for every caller. */
export const getCoverageRoute = defineRoute({
  method: 'get',
  path: '/coverage',
  operationId: 'getCoverage',
  tags: ['map'],
  responses: {
    200: {
      description: 'The covered states and the Jump areas they make.',
      content: { 'application/json': { schema: CoverageSchema } },
    },
    400: { description: 'The client header is missing or malformed.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'none', rateLimit: 'map_static', public: true },
  errors: ['client_header_required', 'upgrade_required', 'rate_limited'],
});

/** The handler of E-TILE-06. It reads no session; its cache header is the operation's row of L-cache-headers. */
export function getCoverageHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => respond(c, CoverageSchema, await getCoverage(deps));
}
