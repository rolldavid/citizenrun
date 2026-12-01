import type { Handler } from 'hono';
import { CalendarTokenStatusSchema, ErrorEnvelopeSchema } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getCalendarTokenStatus } from '../../services/calendar/feed-token.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-CAL-03 `GET /v1/me/calendar-token`: whether the viewer has a calendar feed; the link cannot be shown again. */
export const getCalendarTokenRoute = defineRoute({
  method: 'get',
  path: '/me/calendar-token',
  operationId: 'getCalendarToken',
  tags: ['run'],
  responses: {
    200: {
      description: 'Whether the feed is on.',
      content: { 'application/json': { schema: CalendarTokenStatusSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'calendar_token' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'upgrade_required',
    'rate_limited',
  ],
});

/** The handler of E-CAL-03. */
export function getCalendarTokenHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    return respond(
      c,
      CalendarTokenStatusSchema,
      await getCalendarTokenStatus(deps.db, viewer.userId),
    );
  };
}
