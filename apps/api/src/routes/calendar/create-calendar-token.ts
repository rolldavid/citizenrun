import type { Handler } from 'hono';
import { CalendarFeedLinkSchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { rotateCalendarToken } from '../../services/calendar/feed-token.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/**
 * E-CAL-04 `POST /v1/me/calendar-token`: makes a new feed link, which replaces the previous one at
 * once. This response is the only place the link ever appears (INV-40).
 */
export const createCalendarTokenRoute = defineRoute({
  method: 'post',
  path: '/me/calendar-token',
  operationId: 'createCalendarToken',
  tags: ['run'],
  responses: {
    201: {
      description: 'The new feed link and its subscribe form, shown once.',
      content: { 'application/json': { schema: CalendarFeedLinkSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'calendar_token' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'upgrade_required',
    'rate_limited',
  ],
});

/** The handler of E-CAL-04; no body is read. */
export function createCalendarTokenHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    return respond(c, CalendarFeedLinkSchema, await rotateCalendarToken(deps, viewer.userId), 201);
  };
}
