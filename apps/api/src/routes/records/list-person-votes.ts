import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  PersonRecordParamsSchema,
  PersonVoteRowPageSchema,
  PersonVotesQuerySchema,
} from '@citizenrun/shared';
import type { PersonRecordParams, PersonVotesQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { buildPersonVotesPage } from '../../services/records/votes.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-16 `GET /v1/people/:id/record/votes`: all of a person's roll calls, newest first. */
export const listPersonVotesRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/record/votes',
  operationId: 'listPersonVotes',
  tags: ['records'],
  request: { params: PersonRecordParamsSchema, query: PersonVotesQuerySchema },
  responses: {
    200: {
      description: "One page of the person's roll calls, with or without a topic, newest first.",
      content: { 'application/json': { schema: PersonVoteRowPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: {
      description: 'No such person, or the Record section does not show.',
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

type ListPersonVotesInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: PersonRecordParams; query: PersonVotesQuery };
};

/** The handler of E-REC-16. The router sends it with `Cache-Control: no-store`. */
export function listPersonVotesHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListPersonVotesInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const page = await buildPersonVotesPage(deps.db, record, {
      id,
      vote: query.vote ?? null,
      cursor: query.cursor ?? null,
      limit: query.limit,
    });
    if (page === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, PersonVoteRowPageSchema, page);
  };
}
