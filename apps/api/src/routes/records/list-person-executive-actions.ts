import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  ExecutiveActionRowPageSchema,
  ExecutiveActionsQuerySchema,
  PersonRecordParamsSchema,
} from '@citizenrun/shared';
import type { ExecutiveActionsQuery, PersonRecordParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { listPersonExecutiveActions } from '../../services/records/executive-actions.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-12 `GET /v1/people/:id/executive-actions`: a person's executive actions, newest first. */
export const listPersonExecutiveActionsRoute = defineRoute({
  method: 'get',
  path: '/people/{id}/executive-actions',
  operationId: 'listPersonExecutiveActions',
  tags: ['records'],
  request: { params: PersonRecordParamsSchema, query: ExecutiveActionsQuerySchema },
  responses: {
    200: {
      description:
        "One page of the person's executive actions in every office they acted in, newest first.",
      content: { 'application/json': { schema: ExecutiveActionRowPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: {
      description: 'No such person, or records do not show.',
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

type ListPersonExecutiveActionsInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: PersonRecordParams; query: ExecutiveActionsQuery };
};

/** The handler of E-REC-12. The response is never cached (INV-87). */
export function listPersonExecutiveActionsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListPersonExecutiveActionsInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const page = await listPersonExecutiveActions(deps.db, record, {
      personId: id,
      kind: query.kind ?? null,
      cursor: query.cursor ?? null,
      limit: query.limit,
    });
    if (page === 'not_found') {
      throw new ApiError('not_found');
    }
    return respond(c, ExecutiveActionRowPageSchema, page);
  };
}
