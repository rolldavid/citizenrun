import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  PersonIssueLensQuerySchema,
  PersonIssueLensSchema,
  PersonRecordParamsSchema,
} from '@citizenrun/shared';
import type { PersonIssueLensQuery, PersonRecordParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { buildPersonIssueLens } from '../../services/records/issue-lens.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/**
 * E-REC-15 `GET /v1/people/:id/issues`: the issue lens, the holder's record on each chosen issue,
 * logged out or signed in.
 */
export const getPersonIssueLensRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/issues',
  operationId: 'getPersonIssueLens',
  tags: ['records'],
  request: { params: PersonRecordParamsSchema, query: PersonIssueLensQuerySchema },
  responses: {
    200: {
      description:
        "The person's record on each chosen issue: relevance, votes, sponsored measures, statement, executive actions and money line.",
      content: { 'application/json': { schema: PersonIssueLensSchema } },
    },
    400: { description: 'The request or an issue id is not valid.', content: ERROR_RESPONSE },
    404: {
      description: 'No such person, or the Record section does not show for the person.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'record.read', public: true },
  errors: [
    'invalid_request',
    'client_header_required',
    'not_found',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type GetPersonIssueLensInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: PersonRecordParams; query: PersonIssueLensQuery };
};

/**
 * The handler of E-REC-15. The response is never cached (INV-87); the viewer's issue picks choose
 * and order the issues and are never echoed.
 */
export function getPersonIssueLensHandler(
  deps: Deps,
): Handler<RouterEnv, string, GetPersonIssueLensInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const now = deps.clock.now();
    const record = await resolveRecordContext(deps, now);
    const viewer = c.get('viewer');
    const body = await buildPersonIssueLens(
      deps.db,
      deps,
      { ...record, log: deps.logger },
      {
        id,
        viewerId: viewer?.userId ?? null,
        issueIds: query.issueIds === undefined ? null : [...new Set(query.issueIds.split(','))],
        now,
      },
    );
    if (body === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, PersonIssueLensSchema, body);
  };
}
