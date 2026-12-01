import type { Context, Handler } from 'hono';
import { z } from 'zod';
import { ErrorEnvelopeSchema, GetDeclarationCalendarParamsSchema } from '@citizenrun/shared';
import type { GetDeclarationCalendarParams } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { getDeclarationCalendar } from '../../services/calendar/calendar-files.ts';
import type { CalendarFile } from '../../services/calendar/calendar-files.ts';
import { matchesIfNoneMatch } from '../../services/calendar/etag.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };
const CALENDAR_CONTENT_TYPE = 'text/calendar; charset=utf-8';
const NOINDEX = 'noindex';

/** The request headers of the two `.ics` routes: `If-None-Match` is honoured. */
export const CalendarFileHeadersSchema = z.object({
  'if-none-match': z.string().max(500).optional(),
});

export type CalendarFileHeaders = z.infer<typeof CalendarFileHeadersSchema>;

/**
 * A calendar file as text, not JSON: 304 with the ETag and X-Robots-Tag when If-None-Match matches,
 * else 200 with the body and, when the file has one, its download name (D-252). The
 * `Cache-Control` value comes from L-cache-headers.
 */
export function answerCalendarFile(
  c: Context<RouterEnv>,
  file: CalendarFile,
  ifNoneMatch: string | undefined,
): Response {
  if (matchesIfNoneMatch(ifNoneMatch, file.etag)) {
    return c.body(null, 304, { ETag: file.etag, 'X-Robots-Tag': NOINDEX });
  }
  return c.body(file.body, 200, {
    'Content-Type': CALENDAR_CONTENT_TYPE,
    ETag: file.etag,
    'X-Robots-Tag': NOINDEX,
    ...(file.filename === null
      ? {}
      : { 'Content-Disposition': `attachment; filename="${file.filename}"` }),
  });
}

/** E-CAL-01 `GET /v1/declarations/:id/calendar.ics`: one declaration's dates, an authenticated download. */
export const getDeclarationCalendarRoute = defineRoute({
  method: 'get',
  path: '/declarations/{id}/calendar.ics',
  operationId: 'getDeclarationCalendar',
  tags: ['run'],
  request: { params: GetDeclarationCalendarParamsSchema, headers: CalendarFileHeadersSchema },
  responses: {
    200: {
      description: 'The declaration as an iCalendar file of all-day events.',
      content: { 'text/calendar': { schema: z.string() } },
    },
    304: { description: 'The file has not changed since the ETag given.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    404: { description: 'The viewer has no declaration with that id.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'run_read', clientHeader: 'exempt' },
  errors: ['invalid_request', 'unauthenticated', 'not_found', 'rate_limited'],
});

type GetDeclarationCalendarInput = {
  in: { param: Record<string, string>; header: Record<string, string> };
  out: { param: GetDeclarationCalendarParams; header: CalendarFileHeaders };
};

/** The handler of E-CAL-01; text, not JSON, so it does not go through `respond`. */
export function getDeclarationCalendarHandler(
  deps: Deps,
): Handler<RouterEnv, string, GetDeclarationCalendarInput> {
  return async (c) => {
    const { id } = c.req.valid('param');
    const headers = c.req.valid('header');
    const viewer = c.get('viewer');
    if (viewer === null) {
      throw new Error('The middleware chain set no viewer.');
    }
    const now = deps.clock.now();
    const file = await getDeclarationCalendar(deps, viewer.userId, id, now);
    return answerCalendarFile(c, file, headers['if-none-match']);
  };
}
