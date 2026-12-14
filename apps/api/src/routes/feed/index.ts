import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { getFeedHandler, getFeedRoute } from './get-feed.ts';

/** Attaches the feed routes (E-FEED) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerFeedRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, getFeedRoute, getFeedHandler(deps), ctx);
}
