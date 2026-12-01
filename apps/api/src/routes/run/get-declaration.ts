import type { Handler } from 'hono';
import {
  DeclarationDetailSchema,
  ErrorEnvelopeSchema,
  GetDeclarationParamsSchema,
} from '@citizenrun/shared';
import type { GetDeclarationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { runViewerOf } from '../../services/run/declaration-view.ts';
import { getDeclarationDetail } from '../../services/run/declarations.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-RUN-03 `GET /v1/declarations/:id`: the owner's declaration and its run plan. */
export const getDeclarationRoute = defineRoute({
  method: 'get',
  path: '/declarations/{id}',
  operationId: 'getDeclaration',
  tags: ['run'],
  request: { params: GetDeclarationParamsSchema },
  responses: {
    200: {
      description: 'The declaration with its run plan.',
      content: { 'application/json': { schema: DeclarationDetailSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    404: { description: 'The viewer has no declaration with that id.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'run_read' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'not_found',
    'rate_limited',
  ],
});

type GetDeclarationInput = {
  in: { param: Record<string, string> };
  out: { param: GetDeclarationParams };
};

/** The handler of E-RUN-03. */
export function getDeclarationHandler(deps: Deps): Handler<RouterEnv, string, GetDeclarationInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = runViewerOf(c.get('viewer'), c.get('client')?.value.platform ?? null);
    const now = deps.clock.now();
    const detail = await getDeclarationDetail(deps, viewer, id, now);
    return respond(c, DeclarationDetailSchema, detail);
  };
}
