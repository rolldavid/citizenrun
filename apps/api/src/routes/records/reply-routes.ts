import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Handler } from 'hono';
import type { Deps } from '../../deps.ts';
import { createRouter, registerRoute } from '../../router.ts';
import type { ApiEnv, ApiRoute, RouteContext } from '../../router.ts';
import { deletePersonReplyHandler, deletePersonReplyRoute } from './delete-person-reply.ts';
import { putPersonReplyHandler, putPersonReplyRoute } from './put-person-reply.ts';

/** A route of this sub-router and the factory of its handler. */
type RecordRouteEntry = { route: ApiRoute; handler: (deps: Deps) => Handler<ApiEnv> };

/** The routes of this sub-router, in registration order. */
const ROUTES: readonly RecordRouteEntry[] = [
  { route: putPersonReplyRoute, handler: putPersonReplyHandler },
  { route: deletePersonReplyRoute, handler: deletePersonReplyHandler },
];

/**
 * The record sub-router of the right of reply (E-REC-09, E-REC-10), built for each app with the
 * one router factory and mounted inside the record routes' no-store middleware. Registration
 * reads nothing from `deps`.
 */
export function replyRoutes(deps: Deps, ctx: RouteContext): OpenAPIHono<ApiEnv> {
  const router = createRouter();
  for (const entry of ROUTES) {
    registerRoute(router, entry.route, entry.handler(deps), ctx);
  }
  return router;
}
