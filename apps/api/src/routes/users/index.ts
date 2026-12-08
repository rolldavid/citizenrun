import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { blockUserHandler, blockUserRoute } from './block-user.ts';
import { followUserHandler, followUserRoute } from './follow-user.ts';
import { getUserHandler, getUserRoute } from './get-user.ts';
import { listMyBlocksHandler, listMyBlocksRoute } from './list-my-blocks.ts';
import { listUserFollowersHandler, listUserFollowersRoute } from './list-user-followers.ts';
import { listUserFollowingHandler, listUserFollowingRoute } from './list-user-following.ts';
import { listUserPostsHandler, listUserPostsRoute } from './list-user-posts.ts';
import { unblockUserHandler, unblockUserRoute } from './unblock-user.ts';
import { unfollowUserHandler, unfollowUserRoute } from './unfollow-user.ts';

type AreaRegistration = (router: OpenAPIHono<RouterEnv>, deps: Deps, ctx: RouteContext) => void;

/** Attaches the user routes (E-USR) to the `/v1` router. Registration reads nothing from `deps`. */
export const registerUserRoutes: AreaRegistration = (router, deps, ctx) => {
  registerRoute(router, getUserRoute, getUserHandler(deps), ctx);
  registerRoute(router, listUserPostsRoute, listUserPostsHandler(deps), ctx);
  registerRoute(router, listUserFollowersRoute, listUserFollowersHandler(deps), ctx);
  registerRoute(router, listUserFollowingRoute, listUserFollowingHandler(deps), ctx);
  registerRoute(router, followUserRoute, followUserHandler(deps), ctx);
  registerRoute(router, unfollowUserRoute, unfollowUserHandler(deps), ctx);
  registerRoute(router, blockUserRoute, blockUserHandler(deps), ctx);
  registerRoute(router, unblockUserRoute, unblockUserHandler(deps), ctx);
  registerRoute(router, listMyBlocksRoute, listMyBlocksHandler(deps), ctx);
};
