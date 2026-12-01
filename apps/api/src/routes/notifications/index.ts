import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';

type AreaRegistration = (router: OpenAPIHono<RouterEnv>, deps: Deps, ctx: RouteContext) => void;

/**
 * Attaches the notification routes (E-NOTIF) to the `/v1` router; it attaches no operation yet.
 * Registration reads nothing from `deps`.
 */
export const registerNotificationRoutes: AreaRegistration = () => {
  // No operation is attached yet.
};
