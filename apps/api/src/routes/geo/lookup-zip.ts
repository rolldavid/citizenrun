import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, LookupZipBodySchema, ZipPlaceSchema } from '@citizenrun/shared';
import type { LookupZipBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { lookupZip } from '../../services/geo/zip-place.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-GEO-02 `POST /v1/geo/zip`: the districts at the centre of a ZIP code; the code travels only in the body (D-1088). */
export const lookupZipRoute = defineRoute({
  method: 'post',
  path: '/geo/zip',
  operationId: 'lookupZip',
  tags: ['geo'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: LookupZipBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The state, the place and the districts at the centre of the ZIP code.',
      content: { 'application/json': { schema: ZipPlaceSchema } },
    },
    400: {
      description: 'The request is not valid, or the ZIP code is not known.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'The session is not valid.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', staleSession: 'refuse', public: true, rateLimit: 'geo.zip' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'client_header_required',
    'origin_rejected',
    'account_suspended',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type LookupZipInput = {
  in: { json: unknown };
  out: { json: LookupZipBody };
};

/** The handler of E-GEO-02. The answer is never cached; the code is never stored, logged or sent back. */
export function lookupZipHandler(deps: Deps): Handler<RouterEnv, string, LookupZipInput> {
  return async (c) => respond(c, ZipPlaceSchema, await lookupZip(deps.db, c.req.valid('json').zip));
}
