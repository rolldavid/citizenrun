import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListOfficeDeclarationsParamsSchema,
  ListOfficeDeclarationsQuerySchema,
  PublicDeclarationViewPageSchema,
} from '@citizenrun/shared';
import type { ListOfficeDeclarationsParams, ListOfficeDeclarationsQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { LOGGED_OUT_VIEWER_CACHE_CONTROL } from '../../services/civic/cache.ts';
import { listOfficeDeclarations } from '../../services/offices/list-office-declarations.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-OFF-10 `GET /v1/offices/:id/declarations`: the office's public declared runners, paged. */
export const listOfficeDeclarationsRoute = defineRoute({
  method: 'get',
  path: '/offices/{id}/declarations',
  operationId: 'listOfficeDeclarations',
  tags: ['offices'],
  request: {
    params: ListOfficeDeclarationsParamsSchema,
    query: ListOfficeDeclarationsQuerySchema,
  },
  responses: {
    200: {
      description:
        "One page of the people who say they're running, not verified, newest announcement first.",
      content: { 'application/json': { schema: PublicDeclarationViewPageSchema } },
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

type ListOfficeDeclarationsInput = {
  in: { param: Record<string, string>; query: Record<string, string> };
  out: { param: ListOfficeDeclarationsParams; query: ListOfficeDeclarationsQuery };
};

/** The handler of E-OFF-10. A logged-out answer is private to the browser (L-cache-headers). */
export function listOfficeDeclarationsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListOfficeDeclarationsInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    const now = deps.clock.now();
    const page = await listOfficeDeclarations(deps, viewer?.userId ?? null, id, query, now);
    if (viewer === null) {
      c.header('Cache-Control', LOGGED_OUT_VIEWER_CACHE_CONTROL);
    }
    return respond(c, PublicDeclarationViewPageSchema, page);
  };
}
