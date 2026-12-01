import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  FormViewPageSchema,
  ListDeclarationFormsParamsSchema,
} from '@citizenrun/shared';
import type { ListDeclarationFormsParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listDeclarationForms } from '../../services/forms/list-declaration-forms.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-FORM-01 `GET /v1/declarations/:id/forms`: the official forms that apply to the declaration. */
export const listDeclarationFormsRoute = defineRoute({
  method: 'get',
  path: '/declarations/{id}/forms',
  operationId: 'listDeclarationForms',
  tags: ['run'],
  request: { params: ListDeclarationFormsParamsSchema },
  responses: {
    200: {
      description: 'Every form that applies, at most 50; nextCursor is always null.',
      content: { 'application/json': { schema: FormViewPageSchema } },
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

type ListDeclarationFormsInput = {
  in: { param: Record<string, string> };
  out: { param: ListDeclarationFormsParams };
};

/** The handler of E-FORM-01; it takes no body and writes nothing. */
export function listDeclarationFormsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListDeclarationFormsInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const items = await listDeclarationForms(deps, viewer.userId, id, now);
    return respond(c, FormViewPageSchema, { items, nextCursor: null });
  };
}
