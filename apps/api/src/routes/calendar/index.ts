import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { createCalendarTokenHandler, createCalendarTokenRoute } from './create-calendar-token.ts';
import { deleteCalendarTokenHandler, deleteCalendarTokenRoute } from './delete-calendar-token.ts';
import { getCalendarFeedHandler, getCalendarFeedRoute } from './get-calendar-feed.ts';
import { getCalendarTokenHandler, getCalendarTokenRoute } from './get-calendar-token.ts';
import {
  getDeclarationCalendarHandler,
  getDeclarationCalendarRoute,
} from './get-declaration-calendar.ts';

/** Attaches the calendar routes (E-CAL) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerCalendarRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, getDeclarationCalendarRoute, getDeclarationCalendarHandler(deps), ctx);
  registerRoute(router, getCalendarFeedRoute, getCalendarFeedHandler(deps), ctx);
  registerRoute(router, getCalendarTokenRoute, getCalendarTokenHandler(deps), ctx);
  registerRoute(router, createCalendarTokenRoute, createCalendarTokenHandler(deps), ctx);
  registerRoute(router, deleteCalendarTokenRoute, deleteCalendarTokenHandler(deps), ctx);
}
