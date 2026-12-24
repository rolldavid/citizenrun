import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  PersonRecordVotesParamsSchema,
  PersonRecordVotesQuerySchema,
  RecordVoteRowPageSchema,
} from '@citizenrun/shared';
import type { PersonRecordVotesParams, PersonRecordVotesQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { buildVoteRowsPage } from '../../services/records/votes.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-02 `GET /v1/people/:id/record/:issueId/votes`: one topic's roll calls, newest first. */
export const listPersonRecordVotesRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/record/{issueId}/votes',
  operationId: 'listPersonRecordVotes',
  tags: ['records'],
  request: { params: PersonRecordVotesParamsSchema, query: PersonRecordVotesQuerySchema },
  responses: {
    200: {
      description: "One page of the person's roll calls on the topic, newest first.",
      content: { 'application/json': { schema: RecordVoteRowPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: {
      description:
        'No such person, the Record section does not show, the issue is unknown or the body is not shown for the person.',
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

type ListPersonRecordVotesInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: PersonRecordVotesParams; query: PersonRecordVotesQuery };
};

/** The handler of E-REC-02. The router sends it with `Cache-Control: no-store`. */
export function listPersonRecordVotesHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListPersonRecordVotesInput> {
  return async (c) => {
    const { id, issueId } = c.req.valid('param');
    const query = c.req.valid('query');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const page = await buildVoteRowsPage(deps.db, record, {
      id,
      issueId,
      bodyKey: query.bodyKey ?? null,
      group: query.group,
      cursor: query.cursor ?? null,
      limit: query.limit,
    });
    if (page === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, RecordVoteRowPageSchema, page);
  };
}
