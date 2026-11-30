import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { getCoverageHandler, getCoverageRoute } from './get-coverage.ts';

/** Attaches the map routes under `/v1` (E-TILE-06) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerMapRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, getCoverageRoute, getCoverageHandler(deps), ctx);
}
