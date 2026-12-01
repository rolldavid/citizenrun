import type { Handler } from 'hono';
import { z } from 'zod';
import { ErrorEnvelopeSchema, GetCalendarFeedParamsSchema } from '@citizenrun/shared';
import type { GetCalendarFeedParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getCalendarFeed } from '../../services/calendar/calendar-files.ts';
import { CalendarFileHeadersSchema, answerCalendarFile } from './get-declaration-calendar.ts';
import type { CalendarFileHeaders } from './get-declaration-calendar.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/**
 * E-CAL-02 `GET /v1/calendar/:token.ics`: the private feed of a user's open declarations. The token
 * in the path is the credential; no session is read. The path is `{file}`, checked against the
 * feed-file pattern, because a parameter cannot hold the `.ics` after a name.
 */
export const getCalendarFeedRoute = defineRoute({
  method: 'get',
  path: '/calendar/{file}',
  operationId: 'getCalendarFeed',
  tags: ['run'],
  request: { params: GetCalendarFeedParamsSchema, headers: CalendarFileHeadersSchema },
  responses: {
    200: {
      description: "The user's open declarations as an iCalendar feed of all-day events.",
      content: { 'text/calendar': { schema: z.string() } },
    },
    304: { description: 'The feed has not changed since the ETag given.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    404: { description: 'No feed has that link.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'none', rateLimit: 'calendar_feed', public: true, clientHeader: 'exempt' },
  errors: ['invalid_request', 'not_found', 'rate_limited'],
});

type GetCalendarFeedInput = {
  in: { param: Record<string, string>; header: Record<string, string> };
  out: { param: GetCalendarFeedParams; header: CalendarFileHeaders };
};

/** The handler of E-CAL-02; text, not JSON, so it does not go through `respond`. */
export function getCalendarFeedHandler(
  deps: Deps,
): Handler<RouterEnv, string, GetCalendarFeedInput> {
  return async (c) => {
    const { file } = c.req.valid('param');
    const headers = c.req.valid('header');
    const now = deps.clock.now();
    const calendar = await getCalendarFeed(deps, file, now);
    return answerCalendarFile(c, calendar, headers['if-none-match']);
  };
}
