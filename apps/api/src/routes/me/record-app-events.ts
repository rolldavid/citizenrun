import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, RecordAppEventsBodySchema } from '@citizenrun/shared';
import type { RecordAppEventsBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { recordAppEvents } from '../../services/events/record-app-events.ts';
import { signedInOf } from './get-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };
// E-ME-17: a call carries at most 16 KB.
const BODY_LIMIT_BYTES = 16_384;

/** E-ME-17 `POST /v1/me/events`: records nudge events into the product event log. */
export const recordAppEventsRoute = defineRoute({
  method: 'post',
  path: '/me/events',
  operationId: 'recordAppEvents',
  tags: ['me'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RecordAppEventsBodySchema } },
    },
  },
  responses: {
    204: { description: 'The events are recorded.' },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: {
      description:
        'Onboarding is not finished, the request-forgery check failed, or the account is suspended.',
      content: ERROR_RESPONSE,
    },
    413: { description: 'The body is over 16,384 bytes.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'onboarded', rateLimit: 'me.events', bodyLimitBytes: BODY_LIMIT_BYTES },
  errors: [
    'invalid_request',
    'unauthenticated',
    'onboarding_incomplete',
    'origin_rejected',
    'account_suspended',
    'payload_too_large',
    'rate_limited',
  ],
});

type RecordAppEventsInput = {
  in: { json: unknown };
  out: { json: RecordAppEventsBody };
};

/** The handler of E-ME-17: one row per event, the platform from `X-OS-Client`; no body back. */
export function recordAppEventsHandler(
  deps: Deps,
): Handler<RouterEnv, string, RecordAppEventsInput> {
  return async (c) => {
    const { events } = c.req.valid('json');
    const { userId, platform } = signedInOf(c);
    await recordAppEvents(deps.db, { userId, platform, events });
    return c.body(null, 204);
  };
}
