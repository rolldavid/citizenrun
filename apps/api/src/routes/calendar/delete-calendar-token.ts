import type { Handler } from 'hono';
import { ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { disableCalendarToken } from '../../services/calendar/feed-token.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-CAL-05 `DELETE /v1/me/calendar-token`: turns the feed off; the link answers 404 afterwards. */
export const deleteCalendarTokenRoute = defineRoute({
  method: 'delete',
  path: '/me/calendar-token',
  operationId: 'deleteCalendarToken',
  tags: ['run'],
  responses: {
    204: { description: 'The feed is off.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'calendar_token' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'upgrade_required',
    'rate_limited',
  ],
});

/** The handler of E-CAL-05; a repeat answers 204 too. */
export function deleteCalendarTokenHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    await disableCalendarToken(deps.db, viewer.userId);
    return c.body(null, 204);
  };
}
