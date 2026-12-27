import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { createShareHandler, createShareRoute } from './create-share.ts';
import { previewShareHandler, previewShareRoute } from './preview-share.ts';

type AreaRegistration = (router: OpenAPIHono<RouterEnv>, deps: Deps, ctx: RouteContext) => void;

/** Attaches the share routes (E-SHR) to the `/v1` router. Registration reads nothing from `deps`. */
export const registerShareRoutes: AreaRegistration = (router, deps, ctx) => {
  registerRoute(router, createShareRoute, createShareHandler(deps), ctx);
  registerRoute(router, previewShareRoute, previewShareHandler(deps), ctx);
};
