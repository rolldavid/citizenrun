import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  OfferHelpParamsSchema,
  OfferHelpResponseSchema,
} from '@citizenrun/shared';
import type { OfferHelpParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { offerHelp } from '../../services/help/offer-help.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-HELP-01 `POST /v1/users/:id/help`: "I'll help"; a repeat while the offer stands answers the same. */
export const offerHelpRoute = defineRoute({
  method: 'post',
  path: '/users/{id}/help',
  operationId: 'offerHelp',
  tags: ['help'],
  request: { params: OfferHelpParamsSchema },
  responses: {
    200: {
      description: 'The offer stands; the answer carries the pair conversation when one is open.',
      content: { 'application/json': { schema: OfferHelpResponseSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    404: { description: 'No user with that id can be shown.', content: ERROR_RESPONSE },
    422: { description: 'The user cannot receive offers.', content: ERROR_RESPONSE },
    429: {
      description: 'The daily offer limit is reached, or too many requests.',
      content: ERROR_RESPONSE,
    },
  },
  meta: { auth: 'onboarded', rateLimit: 'help.write' },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'not_found',
    'help_not_available',
    'daily_limit_reached',
    'rate_limited',
  ],
});

type OfferHelpInput = {
  in: { param: Record<string, string> };
  out: { param: OfferHelpParams };
};

/** The handler of E-HELP-01. */
export function offerHelpHandler(deps: Deps): Handler<RouterEnv, string, OfferHelpInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    return respond(c, OfferHelpResponseSchema, await offerHelp(deps, viewer, id));
  };
}
