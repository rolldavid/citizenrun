import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { createPostHandler, createPostRoute } from './create-post.ts';
import { deletePostHandler, deletePostRoute } from './delete-post.ts';
import { getPostHandler, getPostRoute } from './get-post.ts';
import { likePostHandler, likePostRoute } from './like-post.ts';
import { removeMyTagHandler, removeMyTagRoute } from './remove-my-tag.ts';
import { repostPostHandler, repostPostRoute } from './repost-post.ts';
import { shareOfficeHandler, shareOfficeRoute } from './share-office.ts';
import { unlikePostHandler, unlikePostRoute } from './unlike-post.ts';
import { unrepostPostHandler, unrepostPostRoute } from './unrepost-post.ts';

type AreaRegistration = (router: OpenAPIHono<RouterEnv>, deps: Deps, ctx: RouteContext) => void;

/** Attaches the post routes (E-POST) to the `/v1` router. Registration reads nothing from `deps`. */
export const registerPostRoutes: AreaRegistration = (router, deps, ctx) => {
  registerRoute(router, createPostRoute, createPostHandler(deps), ctx);
  registerRoute(router, getPostRoute, getPostHandler(deps), ctx);
  registerRoute(router, deletePostRoute, deletePostHandler(deps), ctx);
  registerRoute(router, likePostRoute, likePostHandler(deps), ctx);
  registerRoute(router, unlikePostRoute, unlikePostHandler(deps), ctx);
  registerRoute(router, removeMyTagRoute, removeMyTagHandler(deps), ctx);
  registerRoute(router, repostPostRoute, repostPostHandler(deps), ctx);
  registerRoute(router, unrepostPostRoute, unrepostPostHandler(deps), ctx);
  registerRoute(router, shareOfficeRoute, shareOfficeHandler(deps), ctx);
};
