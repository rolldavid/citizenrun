import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, LandingHighlightsSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { landingHighlights } from '../../services/explore/landing.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-EXP-07 `GET /v1/landing`: a few offices and a strip of public items for the landing page (D-1088). */
export const getLandingRoute = defineRoute({
  method: 'get',
  path: '/landing',
  operationId: 'getLanding',
  tags: ['explore'],
  responses: {
    200: {
      description:
        'At most four offices whose filing closes soon and at most eight public posts or candidates; either list may be empty; and what is open today.',
      content: { 'application/json': { schema: LandingHighlightsSchema } },
    },
    400: { description: 'The client header is missing or malformed.', content: ERROR_RESPONSE },
    401: { description: 'The session is not valid.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: {
    auth: 'optional',
    staleSession: 'refuse',
    public: true,
    rateLimit: 'explore_list',
  },
  errors: [
    'client_header_required',
    'unauthenticated',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

/** The handler of E-EXP-07. It reads no session: every caller gets the same answer. */
export function getLandingHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) =>
    respond(c, LandingHighlightsSchema, await landingHighlights(deps, deps.clock.now()));
}
