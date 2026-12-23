import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { getLandingHandler, getLandingRoute } from './get-landing.ts';
import { listExploreHandler, listExploreRoute } from './list-explore.ts';
import { listOfficesHandler, listOfficesRoute } from './list-offices.ts';
import { queryExploreHandler, queryExploreRoute } from './query-explore.ts';
import { queryOfficesHandler, queryOfficesRoute } from './query-offices.ts';

/** Attaches the explore routes (E-EXP) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerExploreRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, listOfficesRoute, listOfficesHandler(deps), ctx);
  registerRoute(router, queryOfficesRoute, queryOfficesHandler(deps), ctx);
  registerRoute(router, listExploreRoute, listExploreHandler(deps), ctx);
  registerRoute(router, queryExploreRoute, queryExploreHandler(deps), ctx);
  registerRoute(router, getLandingRoute, getLandingHandler(deps), ctx);
}
