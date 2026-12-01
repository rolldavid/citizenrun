import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, WithdrawDeclarationParamsSchema } from '@citizenrun/shared';
import type { WithdrawDeclarationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { runViewerOf } from '../../services/run/declaration-view.ts';
import { withdrawDeclaration } from '../../services/run/declarations.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-RUN-05 `DELETE /v1/declarations/:id`: ends the declaration and keeps the row. */
export const withdrawDeclarationRoute = defineRoute({
  method: 'delete',
  path: '/declarations/{id}',
  operationId: 'withdrawDeclaration',
  tags: ['run'],
  request: { params: WithdrawDeclarationParamsSchema },
  responses: {
    204: { description: 'The declaration is ended.' },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'The viewer has no declaration with that id.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'run_write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'rate_limited',
  ],
});

type WithdrawDeclarationInput = {
  in: { param: Record<string, string> };
  out: { param: WithdrawDeclarationParams };
};

/** The handler of E-RUN-05; a repeat answers 204 too and keeps the first ended_at. */
export function withdrawDeclarationHandler(
  deps: Deps,
): Handler<RouterEnv, string, WithdrawDeclarationInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = runViewerOf(c.get('viewer'), c.get('client')?.value.platform ?? null);
    const now = deps.clock.now();
    await withdrawDeclaration(deps, viewer, id, now);
    return c.body(null, 204);
  };
}
