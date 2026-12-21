import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { listHelpOffersHandler, listHelpOffersRoute } from './list-help-offers.ts';
import { offerHelpHandler, offerHelpRoute } from './offer-help.ts';
import { withdrawHelpHandler, withdrawHelpRoute } from './withdraw-help.ts';

type AttachOperation = (router: OpenAPIHono<RouterEnv>, deps: Deps, ctx: RouteContext) => void;

// The help operations (E-HELP-01 to E-HELP-03), each attached with `registerRoute`.
const HELP_OPERATIONS: readonly AttachOperation[] = [
  (router, deps, ctx) => {
    registerRoute(router, offerHelpRoute, offerHelpHandler(deps), ctx);
  },
  (router, deps, ctx) => {
    registerRoute(router, withdrawHelpRoute, withdrawHelpHandler(deps), ctx);
  },
  (router, deps, ctx) => {
    registerRoute(router, listHelpOffersRoute, listHelpOffersHandler(deps), ctx);
  },
];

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
