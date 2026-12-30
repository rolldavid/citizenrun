import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  MarkNotificationsReadBodySchema,
  MarkNotificationsReadResponseSchema,
} from '@citizenrun/shared';
import type { MarkNotificationsReadBody } from '@citizenrun/shared';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { markNotificationsRead } from '../../services/notifications/mark-read.ts';
import { noticeReaderOf } from '../../services/notifications/reader.ts';
import { signedInOf } from '../me/get-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-NOTIF-02 `POST /v1/notifications/read`: marks rows read and answers the unread count. */
export const markNotificationsReadRoute = defineRoute({
  method: 'post',
  path: '/notifications/read',
  operationId: 'markNotificationsRead',
  tags: ['notifications'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: MarkNotificationsReadBodySchema } },
    },
  },
  responses: {
    200: {
      description: "The rows are read; the viewer's unread count after the update.",
      content: { 'application/json': { schema: MarkNotificationsReadResponseSchema } },
    },
    400: {
      description: 'The request is not valid, or the client header is missing.',
      content: ERROR_RESPONSE,
    },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description: 'The request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'notifications' },
  errors: [
    'invalid_request',
    'client_header_required',
    'unauthenticated',
    'origin_rejected',
    'account_suspended',
    'rate_limited',
  ],
});

type MarkNotificationsReadInput = {
  in: { json: unknown };
  out: { json: MarkNotificationsReadBody };
};

/** The handler of E-NOTIF-02. */
export function markNotificationsReadHandler(
  deps: Deps,
): Handler<RouterEnv, string, MarkNotificationsReadInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const { userId, client } = signedInOf(c);
    const now = deps.clock.now();
    // The schema's refinement leaves exactly one of the two keys.
    const marks = body.upTo !== undefined ? { upTo: body.upTo } : { ids: body.ids ?? [] };
    return respond(
      c,
      MarkNotificationsReadResponseSchema,
      await markNotificationsRead(
        deps.db,
        userId,
        marks,
        now,
        await flagsOf(deps).readAhead(),
        noticeReaderOf(deps, client),
      ),
    );
  };
}
