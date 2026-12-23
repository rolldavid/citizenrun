import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListMyBookmarksQuerySchema,
  OfficeSummaryPageSchema,
} from '@citizenrun/shared';
import type { ListMyBookmarksQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listMyBookmarks } from '../../services/offices/list-my-bookmarks.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-OFF-11 `GET /v1/me/bookmarks`: the viewer's saved offices, newest first. */
export const listMyBookmarksRoute = defineRoute({
  method: 'get',
  path: '/me/bookmarks',
  operationId: 'listMyBookmarks',
  tags: ['offices'],
  request: { query: ListMyBookmarksQuerySchema },
  responses: {
    200: {
      description: "One page of the viewer's bookmarked offices, retired ones included.",
      content: { 'application/json': { schema: OfficeSummaryPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'civic_read' },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'unauthenticated',
    'upgrade_required',
    'rate_limited',
    'daily_limit_reached',
  ],
});

type ListMyBookmarksInput = {
  in: { query: Record<string, string> };
  out: { query: ListMyBookmarksQuery };
};

/** The handler of E-OFF-11. The answer is the viewer's own and is never cached (no-store). */
export function listMyBookmarksHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListMyBookmarksInput> {
  return async (c) => {
    const query = c.req.valid('query');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const page = await listMyBookmarks(deps, viewer.userId, query, deps.clock.now());
    return respond(c, OfficeSummaryPageSchema, page);
  };
}
