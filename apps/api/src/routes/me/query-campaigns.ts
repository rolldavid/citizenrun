import type { Handler } from 'hono';
import {
  CAMPAIGNS_QUERY_BODY_MAX_BYTES,
  CampaignsPageSchema,
  ErrorEnvelopeSchema,
  QueryCampaignsBodySchema,
} from '@citizenrun/shared';
import type { QueryCampaignsBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { queryCampaigns } from '../../services/campaigns/query-campaigns.ts';
import { signedInOf } from './get-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/**
 * `POST /v1/me/campaigns/query`: the offices and people the viewer follows (D-1175). A read sent as
 * `POST`, because the search text may not travel in a URL.
 */
export const queryCampaignsRoute = defineRoute({
  method: 'post',
  path: '/me/campaigns/query',
  operationId: 'queryCampaigns',
  tags: ['campaigns'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: QueryCampaignsBodySchema } },
    },
  },
  responses: {
    200: {
      description:
        'One page of the followed offices and people, with the number that can no longer be shown on the first page.',
      content: { 'application/json': { schema: CampaignsPageSchema } },
    },
    400: { description: 'The request or the cursor is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended or not set up.',
      content: ERROR_RESPONSE,
    },
    413: { description: 'The body is over 4,096 bytes.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: {
    auth: 'onboarded',
    rateLimit: 'campaigns_read',
    bodyLimitBytes: CAMPAIGNS_QUERY_BODY_MAX_BYTES,
  },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'onboarding_incomplete',
    'payload_too_large',
    'upgrade_required',
    'rate_limited',
  ],
});

type QueryCampaignsInput = {
  in: { json: unknown };
  out: { json: QueryCampaignsBody };
};

/** The handler of `queryCampaigns`. The body is never logged, and the answer is the viewer's own. */
export function queryCampaignsHandler(deps: Deps): Handler<RouterEnv, string, QueryCampaignsInput> {
  return async (c) => {
    const { userId } = signedInOf(c);
    const page = await queryCampaigns(deps, {
      userId,
      body: c.req.valid('json'),
      now: deps.clock.now(),
    });
    return respond(c, CampaignsPageSchema, page);
  };
}
