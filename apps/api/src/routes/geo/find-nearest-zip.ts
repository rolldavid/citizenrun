import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  FindNearestZipBodySchema,
  NearestZipSchema,
} from '@citizenrun/shared';
import type { FindNearestZipBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { nearestZip } from '../../services/geo/nearest-zip.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/geo/near`: the ZIP code nearest to a rounded position; the position travels only in the body. */
export const findNearestZipRoute = defineRoute({
  method: 'post',
  path: '/geo/near',
  operationId: 'findNearestZip',
  tags: ['geo'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: FindNearestZipBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The nearest ZIP code, or null when none is near.',
      content: { 'application/json': { schema: NearestZipSchema } },
    },
    400: {
      description: 'The request is not valid.',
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

type FindNearestZipInput = {
  in: { json: unknown };
  out: { json: FindNearestZipBody };
};

/** The answer is never cached; the position is never stored, logged or sent back. */
export function findNearestZipHandler(deps: Deps): Handler<RouterEnv, string, FindNearestZipInput> {
  return async (c) => respond(c, NearestZipSchema, await nearestZip(deps.db, c.req.valid('json')));
}
