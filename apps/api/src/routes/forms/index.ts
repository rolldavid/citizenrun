import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import {
  listDeclarationFormsHandler,
  listDeclarationFormsRoute,
} from './list-declaration-forms.ts';

/** Attaches the form routes (E-FORM) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerFormRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, listDeclarationFormsRoute, listDeclarationFormsHandler(deps), ctx);
}
