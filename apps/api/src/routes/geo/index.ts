import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { findNearestZipHandler, findNearestZipRoute } from './find-nearest-zip.ts';
import { lookupZipHandler, lookupZipRoute } from './lookup-zip.ts';
import { suggestPlacesHandler, suggestPlacesRoute } from './suggest-places.ts';

/** Attaches the place routes (E-GEO) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerGeoRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, suggestPlacesRoute, suggestPlacesHandler(deps), ctx);
  registerRoute(router, lookupZipRoute, lookupZipHandler(deps), ctx);
  registerRoute(router, findNearestZipRoute, findNearestZipHandler(deps), ctx);
}
