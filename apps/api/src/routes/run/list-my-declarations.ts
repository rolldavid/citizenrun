import type { Handler } from 'hono';
import {
  DeclarationViewPageSchema,
  ErrorEnvelopeSchema,
  ListMyDeclarationsQuerySchema,
} from '@citizenrun/shared';
import type { ListMyDeclarationsQuery } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { runViewerOf } from '../../services/run/declaration-view.ts';
import { listMyDeclarations } from '../../services/run/declarations.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-RUN-02 `GET /v1/me/declarations`: the viewer's declarations, open ones by default. */
export const listMyDeclarationsRoute = defineRoute({
  method: 'get',
  path: '/me/declarations',
  operationId: 'listMyDeclarations',
  tags: ['run'],
  request: { query: ListMyDeclarationsQuerySchema },
  responses: {
    200: {
      description: "One page of the viewer's declarations, newest first.",
      content: { 'application/json': { schema: DeclarationViewPageSchema } },
    },
    400: {
      description: 'The request or the cursor is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'run_read' },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'unauthenticated',
    'rate_limited',
  ],
});

type ListMyDeclarationsInput = {
  in: { query: Record<string, string> };
  out: { query: ListMyDeclarationsQuery };
};

/** The handler of E-RUN-02. */
export function listMyDeclarationsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListMyDeclarationsInput> {
  return async (c) => {
    const query = c.req.valid('query');
    const viewer = runViewerOf(c.get('viewer'), c.get('client')?.value.platform ?? null);
    const now = deps.clock.now();
    const page = await listMyDeclarations(
      deps,
      viewer,
      { status: query.status, cursor: query.cursor ?? null, limit: query.limit },
      now,
    );
    return respond(c, DeclarationViewPageSchema, page);
  };
}
