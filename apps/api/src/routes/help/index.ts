import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';

type AttachOperation = (router: OpenAPIHono<RouterEnv>, deps: Deps, ctx: RouteContext) => void;

// The help operations (E-HELP-01 to E-HELP-03), each attached with `registerRoute`. None is built
// yet: the area exists so its operations join it without touching the route registry.
const HELP_OPERATIONS: readonly AttachOperation[] = [];

/** Attaches the help routes (E-HELP) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerHelpRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  for (const attach of HELP_OPERATIONS) {
    attach(router, deps, ctx);
  }
}
