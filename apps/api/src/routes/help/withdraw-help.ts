import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  WithdrawHelpParamsSchema,
  WithdrawHelpResponseSchema,
} from '@citizenrun/shared';
import type { WithdrawHelpParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { withdrawHelp } from '../../services/help/withdraw-help.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-HELP-02 `DELETE /v1/users/:id/help`: withdraws an offer; the row is kept. */
export const withdrawHelpRoute = defineRoute({
  method: 'delete',
  path: '/users/{id}/help',
  operationId: 'withdrawHelp',
  tags: ['help'],
  request: { params: WithdrawHelpParamsSchema },
  responses: {
    200: {
      description: 'The viewer has no standing offer to the user.',
      content: { 'application/json': { schema: WithdrawHelpResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No user has that id.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'help.write' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'rate_limited',
  ],
});

type WithdrawHelpInput = {
  in: { param: Record<string, string> };
  out: { param: WithdrawHelpParams };
};

/** The handler of E-HELP-02. */
export function withdrawHelpHandler(deps: Deps): Handler<RouterEnv, string, WithdrawHelpInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    return respond(c, WithdrawHelpResponseSchema, await withdrawHelp(deps, viewer, id));
  };
}
