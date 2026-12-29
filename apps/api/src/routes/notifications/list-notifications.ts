import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  ListNotificationsQuerySchema,
  NotificationsPageSchema,
} from '@citizenrun/shared';
import type { ListNotificationsQuery } from '@citizenrun/shared';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { listNotifications } from '../../services/notifications/list-notifications.ts';
import { noticeReaderOf } from '../../services/notifications/reader.ts';
import { signedInOf } from '../me/get-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-NOTIF-01 `GET /v1/notifications`: the viewer's Activity list, grouped, newest group first. */
export const listNotificationsRoute = defineRoute({
  method: 'get',
  path: '/notifications',
  operationId: 'listNotifications',
  tags: ['notifications'],
  request: { query: ListNotificationsQuerySchema },
  responses: {
    200: {
      description:
        "One page of the viewer's Activity, and on the first page the unread pinned rows.",
      content: { 'application/json': { schema: NotificationsPageSchema } },
    },
    400: {
      description: 'The request or the cursor is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'notifications' },
  errors: [
    'invalid_request',
    'invalid_cursor',
    'client_header_required',
    'unauthenticated',
    'rate_limited',
  ],
});

type ListNotificationsInput = {
  in: { query: Record<string, string> };
  out: { query: ListNotificationsQuery };
};

/** The handler of E-NOTIF-01. */
export function listNotificationsHandler(
  deps: Deps,
): Handler<RouterEnv, string, ListNotificationsInput> {
  return async (c) => {
    const query = c.req.valid('query');
    const { userId, client } = signedInOf(c);
    const now = deps.clock.now();
    const page = await listNotifications(
      deps.db,
      userId,
      { cursor: query.cursor, limit: query.limit },
      {
        media: deps.storage.media,
        now,
        logger: deps.logger,
        flags: flagsOf(deps),
        reader: noticeReaderOf(deps, client),
      },
    );
    return respond(c, NotificationsPageSchema, page);
  };
}
