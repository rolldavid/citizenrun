import type { Handler } from 'hono';
import {
  ErrorEnvelopeSchema,
  NotificationSettingsSchema,
  UpdateNotificationSettingsBodySchema,
} from '@citizenrun/shared';
import type { UpdateNotificationSettingsBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { updateNotificationSettings } from '../../services/me/notification-settings.ts';
import { signedInOf } from './get-me.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-ME-16 `PATCH /v1/me/notification-settings`: changes which pushes and emails the user gets. */
export const updateNotificationSettingsRoute = defineRoute({
  method: 'patch',
  path: '/me/notification-settings',
  operationId: 'updateNotificationSettings',
  tags: ['me'],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateNotificationSettingsBodySchema } },
    },
  },
  responses: {
    200: {
      description: 'Every switchable type with its settings after the change.',
      content: { 'application/json': { schema: NotificationSettingsSchema } },
    },
    400: { description: 'The request is not valid.', content: ERROR_RESPONSE },
    401: { description: 'No valid session.', content: ERROR_RESPONSE },
    403: { description: 'The request-forgery check failed.', content: ERROR_RESPONSE },
    422: { description: 'An email channel needs an email address.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'user', rateLimit: 'me.write', allowWhenSuspended: true },
  errors: [
    'invalid_request',
    'unauthenticated',
    'origin_rejected',
    'email_required',
    'rate_limited',
  ],
});

type UpdateNotificationSettingsInput = {
  in: { json: unknown };
  out: { json: UpdateNotificationSettingsBody };
};

/** The handler of E-ME-16. */
export function updateNotificationSettingsHandler(
  deps: Deps,
): Handler<RouterEnv, string, UpdateNotificationSettingsInput> {
  return async (c) => {
    const body = c.req.valid('json');
    const { userId } = signedInOf(c);
    const settings = await updateNotificationSettings(deps.db, userId, body);
    return respond(c, NotificationSettingsSchema, settings);
  };
}
