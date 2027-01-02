import type { Handler, MiddlewareHandler } from 'hono';
import {
  ApiError,
  ErrorEnvelopeSchema,
  ReceiveResendWebhookBodySchema,
  ReceiveResendWebhookHeadersSchema,
  ReceiveResendWebhookResponseSchema,
} from '@citizenrun/shared';
import type { ReceiveResendWebhookBody, ReceiveResendWebhookHeaders } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { applyResendEvent } from '../../services/notifications/resend-webhook.ts';
import { verifySvixSignature } from '../../services/notifications/svix.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-NOTIF-03 `POST /v1/webhooks/resend`: Resend's signed bounce and complaint events (D-246). */
export const receiveResendWebhookRoute = defineRoute({
  method: 'post',
  path: '/webhooks/resend',
  operationId: 'receiveResendWebhook',
  tags: ['notifications'],
  request: {
    headers: ReceiveResendWebhookHeadersSchema.partial(),
    body: {
      required: true,
      content: { 'application/json': { schema: ReceiveResendWebhookBodySchema } },
    },
  },
  responses: {
    200: {
      description:
        'The event was received; a type other than a bounce or a complaint changes nothing.',
      content: { 'application/json': { schema: ReceiveResendWebhookResponseSchema } },
    },
    400: {
      description: 'The request is not valid, or its signature does not verify.',
      content: ERROR_RESPONSE,
    },
    413: { description: 'The body is too large.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
    503: { description: 'The webhook is not configured.', content: ERROR_RESPONSE },
  },
  meta: {
    auth: 'none',
    rateLimit: 'notifications.webhook',
    public: true,
    originCheck: 'exempt',
    clientHeader: 'exempt',
  },
  errors: [
    'invalid_request',
    'signature_invalid',
    'payload_too_large',
    'rate_limited',
    'unavailable',
  ],
});

/**
 * The route's own middleware, after the app's rate limit and body limit and before the validators
 * (E-NOTIF-03 steps 0 and 1): without the secret it answers 503 before any body is read; otherwise
 * it reads the raw text into Hono's body cache, so the JSON validator parses that text and the
 * handler verifies the bytes Resend signed.
 */
export function resendWebhookGate(deps: Deps): MiddlewareHandler<RouterEnv> {
  return async (c, next) => {
    if (deps.env.RESEND_WEBHOOK_SECRET === null) {
      throw new ApiError('unavailable');
    }
    await c.req.text();
    await next();
  };
}

type ReceiveResendWebhookInput = {
  in: { header: Record<string, string>; json: unknown };
  out: { header: Partial<ReceiveResendWebhookHeaders>; json: ReceiveResendWebhookBody };
};

/** The handler of E-NOTIF-03. Never logged: the body and the addresses it lists. */
export function receiveResendWebhookHandler(
  deps: Deps,
): Handler<RouterEnv, string, ReceiveResendWebhookInput> {
  return async (c) => {
    const secret = deps.env.RESEND_WEBHOOK_SECRET;
    if (secret === null) {
      throw new ApiError('unavailable');
    }
    const headers = c.req.valid('header');
    const body = c.req.valid('json');
    const msgId = headers['svix-id'];
    const timestamp = headers['svix-timestamp'];
    const signatureHeader = headers['svix-signature'];
    if (msgId === undefined || timestamp === undefined || signatureHeader === undefined) {
      throw new ApiError('signature_invalid');
    }
    const verified = verifySvixSignature({
      secret,
      msgId,
      timestamp,
      signatureHeader,
      rawBody: await c.req.text(),
      now: deps.clock.now(),
    });
    if (!verified) {
      throw new ApiError('signature_invalid');
    }
    deps.logger.info('resend_webhook.received', { type: body.type });
    const { to = [], bounce } = body.data;
    await applyResendEvent(deps.db, { type: body.type, to, bounce });
    return respond(c, ReceiveResendWebhookResponseSchema, {});
  };
}
