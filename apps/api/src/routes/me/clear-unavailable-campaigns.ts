import type { Handler } from 'hono';
import { ClearUnavailableCampaignsResponseSchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { clearUnavailableCampaigns } from '../../services/campaigns/query-campaigns.ts';
import { signedInOf } from './get-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** `POST /v1/me/campaigns/clear-unavailable`: removes the follows whose page can no longer be shown. */
export const clearUnavailableCampaignsRoute = defineRoute({
  method: 'post',
  path: '/me/campaigns/clear-unavailable',
  operationId: 'clearUnavailableCampaigns',
  tags: ['campaigns'],
  responses: {
    200: {
      description: 'How many follows were removed.',
      content: { 'application/json': { schema: ClearUnavailableCampaignsResponseSchema } },
    },
    400: { description: 'The client header is missing or malformed.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended or not set up.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'me.write' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'onboarding_incomplete',
    'upgrade_required',
    'rate_limited',
  ],
});

/** The handler of `clearUnavailableCampaigns`. */
export function clearUnavailableCampaignsHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const { userId } = signedInOf(c);
    return respond(
      c,
      ClearUnavailableCampaignsResponseSchema,
      await clearUnavailableCampaigns(deps, { userId, now: deps.clock.now() }),
    );
  };
}
