import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { chatsRoutes } from './chats.ts';
import { copyRoutes } from './copy.ts';
import { devicesRoutes } from './devices.ts';
import { filesRoutes } from './files.ts';
import { keyLogRoutes } from './key-log.ts';
import { reportsRoutes } from './reports.ts';
import { storesRoutes } from './stores.ts';

/** Attaches the routes of protected chats to the `/v1` router. */
export function registerProtectedRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  for (const [route, handler] of [
    ...devicesRoutes,
    ...chatsRoutes,
    ...copyRoutes,
    ...storesRoutes,
    ...filesRoutes,
    ...reportsRoutes,
    ...keyLogRoutes,
  ]) {
    registerRoute(router, route, handler(deps), ctx);
  }
}
