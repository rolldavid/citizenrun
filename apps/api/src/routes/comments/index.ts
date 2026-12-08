import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { createCommentHandler, createCommentRoute } from './create-comment.ts';
import { deleteCommentHandler, deleteCommentRoute } from './delete-comment.ts';
import { listCommentsHandler, listCommentsRoute } from './list-comments.ts';
import { listRepliesHandler, listRepliesRoute } from './list-replies.ts';

/** Attaches the comment routes (E-CMT) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerCommentRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, listCommentsRoute, listCommentsHandler(deps), ctx);
  registerRoute(router, createCommentRoute, createCommentHandler(deps), ctx);
  registerRoute(router, deleteCommentRoute, deleteCommentHandler(deps), ctx);
  registerRoute(router, listRepliesRoute, listRepliesHandler(deps), ctx);
}
