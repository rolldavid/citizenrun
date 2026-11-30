import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, GetMyDistrictsResponseSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getMyDistricts } from '../../services/me/get-my-districts.ts';
import { signedInOf } from './get-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-ME-18 `GET /v1/me/districts`: the viewer's own districts with their outlines and label points. */
export const getMyDistrictsRoute = defineRoute({
  method: 'get',
  path: '/me/districts',
  operationId: 'getMyDistricts',
  tags: ['me'],
  responses: {
    200: {
      description: "The viewer's own districts, exact ones first.",
      content: { 'application/json': { schema: GetMyDistrictsResponseSchema } },
    },
    400: { description: 'The client header is missing or malformed.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'me.read' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'upgrade_required',
    'rate_limited',
  ],
});

/** The handler of E-ME-18. The answer is the viewer's own and is never cached (no-store). */
export function getMyDistrictsHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const { userId } = signedInOf(c);
    return respond(c, GetMyDistrictsResponseSchema, await getMyDistricts(deps.db, userId));
  };
}
