import type { OpenAPIHono } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { getCommitteeHandler, getCommitteeRoute } from './get-committee.ts';
import { getMoneyMethodHandler, getMoneyMethodRoute } from './get-money-method.ts';
import { getPersonMoneyHandler, getPersonMoneyRoute } from './get-person-money.ts';
import { getTopicMoneyListHandler, getTopicMoneyListRoute } from './get-topic-money-list.ts';
import { listPersonMoneyRowsHandler, listPersonMoneyRowsRoute } from './list-person-money-rows.ts';

/** The paths of the funding routes, as the router matches them. */
const FUNDING_PATHS = [
  '/people/:id/money',
  '/people/:id/money/rows',
  '/committees/:fecId',
  '/money/method',
  '/money/topics/:issueId',
] as const;

/**
 * No funding response is held in any cache, success or error, so a sourced dispute hides its item
 * on the next request and a 404 sent while the switch was off is never served after it turns on
 * (INV-87, PC12C-01).
 */
const noStore: MiddlewareHandler<RouterEnv> = async (c, next) => {
  try {
    await next();
  } finally {
    c.header('Cache-Control', 'no-store');
  }
};

/** Attaches the funding routes (E-FND) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerFundingRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  for (const path of FUNDING_PATHS) {
    router.use(path, noStore);
  }
  registerRoute(router, getPersonMoneyRoute, getPersonMoneyHandler(deps), ctx);
  registerRoute(router, listPersonMoneyRowsRoute, listPersonMoneyRowsHandler(deps), ctx);
  registerRoute(router, getCommitteeRoute, getCommitteeHandler(deps), ctx);
  registerRoute(router, getMoneyMethodRoute, getMoneyMethodHandler(deps), ctx);
  registerRoute(router, getTopicMoneyListRoute, getTopicMoneyListHandler(deps), ctx);
}
