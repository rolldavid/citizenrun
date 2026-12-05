import type { OpenAPIHono } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { createRecordReportHandler, createRecordReportRoute } from './create-record-report.ts';
import { listCorrectionsHandler, listCorrectionsRoute } from './list-corrections.ts';

/** The paths of the record routes, as the router matches them. */
const RECORD_PATHS = ['/record-reports', '/corrections'] as const;

/**
 * No record response is held in any cache, success or error, so a sourced dispute hides its item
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

/** Attaches the record routes (E-REC) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerRecordRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  for (const path of RECORD_PATHS) {
    router.use(path, noStore);
  }
  registerRoute(router, createRecordReportRoute, createRecordReportHandler(deps), ctx);
  registerRoute(router, listCorrectionsRoute, listCorrectionsHandler(deps), ctx);
}
