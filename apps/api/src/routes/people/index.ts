import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { claimPersonHandler, claimPersonRoute, claimsOpenMiddleware } from './claim-person.ts';
import { followPersonHandler, followPersonRoute } from './follow-person.ts';
import { getPersonHandler, getPersonRoute } from './get-person.ts';
import { listPersonPostsHandler, listPersonPostsRoute } from './list-person-posts.ts';
import { setPersonPhotoHandler, setPersonPhotoRoute } from './set-person-photo.ts';
import { unfollowPersonHandler, unfollowPersonRoute } from './unfollow-person.ts';
import { updatePersonLinksHandler, updatePersonLinksRoute } from './update-person-links.ts';

/** Attaches the people routes (E-PPL) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerPeopleRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, getPersonRoute, getPersonHandler(deps), ctx);
  registerRoute(router, listPersonPostsRoute, listPersonPostsHandler(deps), ctx);
  registerRoute(router, followPersonRoute, followPersonHandler(deps), ctx);
  registerRoute(router, unfollowPersonRoute, unfollowPersonHandler(deps), ctx);
  // The claims switch answers before the body is validated (E-PPL-05's order, D-798).
  registerRoute(router, claimPersonRoute, claimPersonHandler(deps), {
    ...ctx,
    routeMiddleware: [...ctx.routeMiddleware, claimsOpenMiddleware(deps)],
  });
  registerRoute(router, updatePersonLinksRoute, updatePersonLinksHandler(deps), ctx);
  registerRoute(router, setPersonPhotoRoute, setPersonPhotoHandler(deps), ctx);
}
