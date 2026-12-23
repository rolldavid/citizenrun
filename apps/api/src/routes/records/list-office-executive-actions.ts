import type { Handler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  ExecutiveActionRowPageSchema,
  ExecutiveActionsQuerySchema,
  OfficeExecutiveActionsParamsSchema,
} from '@citizenrun/shared';
import type { ExecutiveActionsQuery, OfficeExecutiveActionsParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { listOfficeExecutiveActions } from '../../services/records/executive-actions.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-REC-13 `GET /v1/offices/:id/executive-actions`: an office's executive actions, newest first. */
export const listOfficeExecutiveActionsRoute = defineRoute({
  method: 'get',
  path: '/offices/{id}/executive-actions',
  operationId: 'listOfficeExecutiveActions',
  tags: ['records'],
  request: { params: OfficeExecutiveActionsParamsSchema, query: ExecutiveActionsQuerySchema },
  responses: {
    200: {
      description: "One page of the office's executive actions, newest first.",
      content: { 'application/json': { schema: ExecutiveActionRowPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: {
      description: "No such office, the office is retired, or its scope's record does not show.",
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

type ListOfficeExecutiveActionsInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: OfficeExecutiveActionsParams; query: ExecutiveActionsQuery };
};

/** The handler of E-REC-13. The response is never cached (INV-87). */
export function listOfficeExecutiveActionsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListOfficeExecutiveActionsInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const record = await resolveRecordContext(deps, deps.clock.now());
    const page = await listOfficeExecutiveActions(deps.db, record, {
      officeId: id,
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
