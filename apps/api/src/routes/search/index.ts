import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { recordSearchClickHandler, recordSearchClickRoute } from './record-search-click.ts';
import { searchHandler, searchRoute } from './search.ts';

/** Attaches the search routes (E-EXP-04, E-EXP-05) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerSearchRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, searchRoute, searchHandler(deps), ctx);
  registerRoute(router, recordSearchClickRoute, recordSearchClickHandler(deps), ctx);
}
