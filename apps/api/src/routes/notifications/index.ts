import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { listNotificationsHandler, listNotificationsRoute } from './list-notifications.ts';
import {
  markNotificationsReadHandler,
  markNotificationsReadRoute,
} from './mark-notifications-read.ts';
import {
  receiveResendWebhookHandler,
  receiveResendWebhookRoute,
  resendWebhookGate,
} from './receive-resend-webhook.ts';

type AreaRegistration = (router: OpenAPIHono<RouterEnv>, deps: Deps, ctx: RouteContext) => void;

/**
 * Attaches the notification routes (E-NOTIF) to the `/v1` router. Registration reads nothing from
 * `deps`: the webhook's own middleware reads the secret per request.
 */
export const registerNotificationRoutes: AreaRegistration = (router, deps, ctx) => {
  registerRoute(router, listNotificationsRoute, listNotificationsHandler(deps), ctx);
  registerRoute(router, markNotificationsReadRoute, markNotificationsReadHandler(deps), ctx);
  // The webhook's gate runs after the route middleware every route has, before its validators.
  registerRoute(router, receiveResendWebhookRoute, receiveResendWebhookHandler(deps), {
    ...ctx,
    routeMiddleware: [...ctx.routeMiddleware, resendWebhookGate(deps)],
  });
};
