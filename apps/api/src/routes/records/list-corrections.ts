import type { Handler } from 'hono';
import {
  ApiError,
  CorrectionsPageSchema,
  ErrorEnvelopeSchema,
  ListCorrectionsQuerySchema,
} from '@citizenrun/shared';
import type { ListCorrectionsQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { listCorrections } from '../../services/records/corrections.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-06 `GET /v1/corrections`: the label changes and the corrections in force, newest first. */
export const listCorrectionsRoute = defineRoute({
  method: 'get',
  path: '/corrections',
  operationId: 'listCorrections',
  tags: ['records'],
  request: { query: ListCorrectionsQuerySchema },
  responses: {
    200: {
      description: 'One page of the change log, by date then id, newest first.',
      content: { 'application/json': { schema: CorrectionsPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: { description: 'Funding and the Record are both off.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'record.read', public: true },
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

type ListCorrectionsInput = {
  in: { query: Record<string, string> };
  out: { query: ListCorrectionsQuery };
};

/** The handler of E-REC-06. The router sends it with `Cache-Control: no-store`. */
export function listCorrectionsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListCorrectionsInput> {
  return async (c) => {
    const query = c.req.valid('query');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const page = await listCorrections(deps.db, record, query);
    if (page === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, CorrectionsPageSchema, page);
  };
}
