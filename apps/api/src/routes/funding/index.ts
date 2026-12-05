import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';

/**
 * Attaches the funding routes (E-FND) to the `/v1` router. Registration reads nothing from `deps`;
 * no operation is attached yet.
 */
export const registerFundingRoutes: (
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
) => void = () => {};
