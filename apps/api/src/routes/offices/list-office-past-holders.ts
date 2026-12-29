import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListOfficePastHoldersQuerySchema,
  OfficeIdParamsSchema,
  PastHolderViewPageSchema,
} from '@citizenrun/shared';
import type { ListOfficePastHoldersQuery, OfficeIdParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { LOGGED_OUT_VIEWER_CACHE_CONTROL } from '../../services/civic/cache.ts';
import { listOfficePastHolders } from '../../services/offices/past-holders.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `GET /v1/offices/:id/past-holders`: who held an office before, paged. */
export const listOfficePastHoldersRoute = defineRoute({
  method: 'get',
  path: '/offices/{id}/past-holders',
  operationId: 'listOfficePastHolders',
  tags: ['offices'],
  request: { params: OfficeIdParamsSchema, query: ListOfficePastHoldersQuerySchema },
  responses: {
    200: {
      description: 'One page of past holders, the newest first.',
      content: { 'application/json': { schema: PastHolderViewPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    404: { description: 'No office has that id.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'optional', rateLimit: 'civic_read', public: true },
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

type ListOfficePastHoldersInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: OfficeIdParams; query: ListOfficePastHoldersQuery };
};

/** The same answer for everybody; a logged-out one is private to the browser (L-cache-headers). */
export function listOfficePastHoldersHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListOfficePastHoldersInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const page = await listOfficePastHolders(deps, {
      officeId: id,
      cursor: query.cursor ?? null,
      limit: query.limit,
      now: deps.clock.now(),
    });
    if (c.get('viewer') === null) {
      c.header('Cache-Control', LOGGED_OUT_VIEWER_CACHE_CONTROL);
    }
    return respond(c, PastHolderViewPageSchema, page);
  };
}
