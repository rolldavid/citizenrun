import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  PersonQuotePageSchema,
  PersonQuotesQuerySchema,
  PersonRecordParamsSchema,
} from '@citizenrun/shared';
import type { PersonQuotesQuery, PersonRecordParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { listPersonQuotes } from '../../services/records/quotes.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-08 `GET /v1/people/:id/quotes`: a person's own words, current and earlier. */
export const listPersonQuotesRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/quotes',
  operationId: 'listPersonQuotes',
  tags: ['records'],
  request: { params: PersonRecordParamsSchema, query: PersonQuotesQuerySchema },
  responses: {
    200: {
      description: "One page of the person's quotes, by topic, then the newest page date.",
      content: { 'application/json': { schema: PersonQuotePageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: {
      description: 'No such person, or own words do not show for the person.',
      content: ERROR_RESPONSE,
    },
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

type ListPersonQuotesInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: PersonRecordParams; query: PersonQuotesQuery };
};

/** The handler of E-REC-08. The router sends it with `Cache-Control: no-store`. */
export function listPersonQuotesHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListPersonQuotesInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const page = await listPersonQuotes(deps.db, record, {
      personId: id,
      issueId: query.issueId ?? null,
      cursor: query.cursor ?? null,
      limit: query.limit,
    });
    if (page === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, PersonQuotePageSchema, page);
  };
}
