import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Handler } from 'hono';
import type { Deps } from '../../deps.ts';
import { createRouter, registerRoute } from '../../router.ts';
import type { ApiEnv, ApiRoute, RouteContext } from '../../router.ts';
import { getMeasureHandler, getMeasureRoute } from './get-measure.ts';
import { getRecordCoverageHandler, getRecordCoverageRoute } from './get-record-coverage.ts';
import { getRubricHandler, getRubricRoute } from './get-rubric.ts';

/** A route of this sub-router and the factory of its handler. */
type RecordRouteEntry = { route: ApiRoute; handler: (deps: Deps) => Handler<ApiEnv> };

/** The routes of this sub-router, in registration order. */
const ROUTES: readonly RecordRouteEntry[] = [
  { route: getMeasureRoute, handler: getMeasureHandler },
  { route: getRubricRoute, handler: getRubricHandler },
  {
    route: getRecordCoverageRoute,
    handler: getRecordCoverageHandler,
  },
];

/**
 * The record sub-router of the measure page, the rubric and the coverage (E-REC-03, E-REC-04,
 * E-REC-07), built for each app with the one router factory and mounted inside the record
 * routes' no-store middleware. Registration reads nothing from `deps`.
 */
export function measureRoutes(deps: Deps, ctx: RouteContext): OpenAPIHono<ApiEnv> {
  const router = createRouter();
  for (const entry of ROUTES) {
    registerRoute(router, entry.route, entry.handler(deps), ctx);
  }
  return router;
}
