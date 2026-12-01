import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';

type Attach = (router: OpenAPIHono<RouterEnv>, deps: Deps, ctx: RouteContext) => void;

// The area's operations, each attached with registerRoute; none yet.
const OPERATIONS: readonly Attach[] = [];

/** Attaches the calendar routes (E-CAL) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerCalendarRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  for (const attach of OPERATIONS) {
    attach(router, deps, ctx);
  }
}
