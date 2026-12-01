import type { Handler } from 'hono';
import {
  DeclarationDetailSchema,
  ErrorEnvelopeSchema,
  UpdateDeclarationBodySchema,
  UpdateDeclarationParamsSchema,
} from '@citizenrun/shared';
import type { UpdateDeclarationBody, UpdateDeclarationParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { runViewerOf } from '../../services/run/declaration-view.ts';
import { updateDeclaration } from '../../services/run/declarations.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-RUN-04 `PATCH /v1/declarations/:id`: the public toggle, the ballot line, alerts and progress. */
export const updateDeclarationRoute = defineRoute({
  method: 'patch',
  path: '/declarations/{id}',
  operationId: 'updateDeclaration',
  tags: ['run'],
  request: {
    params: UpdateDeclarationParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateDeclarationBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'The declaration as changed, with its run plan.',
      content: { 'application/json': { schema: DeclarationDetailSchema } },
    },
    400: {
      description:
        'The request is not valid, a step is not in the plan, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, the account is suspended, or the declaration was hidden.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'The viewer has no declaration with that id.', content: ERROR_RESPONSE },
    422: {
      description:
        'The declaration has ended, the ballot line is not one the office takes, the account is under a day old, or three declarations are already public.',
      content: ERROR_RESPONSE,
    },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'run_write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'declaration_hidden',
    'not_found',
    'declaration_ended',
    'ballot_line_invalid',
    'account_too_new',
    'public_limit',
    'rate_limited',
  ],
});

type UpdateDeclarationInput = {
  in: { param: Record<string, string>; json: unknown };
  out: { param: UpdateDeclarationParams; json: UpdateDeclarationBody };
};

/** The handler of E-RUN-04. The body is never logged. */
export function updateDeclarationHandler(
  deps: Deps,
): Handler<RouterEnv, string, UpdateDeclarationInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const patch = c.req.valid('json');
    const viewer = runViewerOf(c.get('viewer'), c.get('client')?.value.platform ?? null);
    const now = deps.clock.now();
    const detail = await updateDeclaration(deps, viewer, id, patch, now);
    return respond(c, DeclarationDetailSchema, detail);
  };
}
