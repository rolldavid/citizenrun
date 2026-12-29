import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { getDiscussionHandler, getDiscussionRoute } from './get-discussion.ts';
import { getRoomHandler, getRoomRoute } from './get-room.ts';
import { joinDiscussionHandler, joinDiscussionRoute } from './join-discussion.ts';
import { leaveRoomHandler, leaveRoomRoute } from './leave-room.ts';
import { rejoinRoomHandler, rejoinRoomRoute } from './rejoin-room.ts';

/** Attaches the routes of the rooms to the `/v1` router. Registration reads nothing from `deps`. */
export function registerRoomRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, getDiscussionRoute, getDiscussionHandler(deps), ctx);
  registerRoute(router, joinDiscussionRoute, joinDiscussionHandler(deps), ctx);
  registerRoute(router, getRoomRoute, getRoomHandler(deps), ctx);
  registerRoute(router, rejoinRoomRoute, rejoinRoomHandler(deps), ctx);
  registerRoute(router, leaveRoomRoute, leaveRoomHandler(deps), ctx);
}
