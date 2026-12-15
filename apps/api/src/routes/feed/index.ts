import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Deps } from '../../deps.ts';
import { registerRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv, RouteContext } from '../../router.ts';
import { getFeedHandler, getFeedRoute } from './get-feed.ts';
import { hideFeedItemHandler, hideFeedItemRoute } from './hide-feed-item.ts';
import { listSuggestionsHandler, listSuggestionsRoute } from './list-suggestions.ts';
import { recordFeedEventsHandler, recordFeedEventsRoute } from './record-feed-events.ts';

/** Attaches the feed routes (E-FEED) to the `/v1` router. Registration reads nothing from `deps`. */
export function registerFeedRoutes(
  router: OpenAPIHono<RouterEnv>,
  deps: Deps,
  ctx: RouteContext,
): void {
  registerRoute(router, getFeedRoute, getFeedHandler(deps), ctx);
  registerRoute(router, recordFeedEventsRoute, recordFeedEventsHandler(deps), ctx);
  registerRoute(router, hideFeedItemRoute, hideFeedItemHandler(deps), ctx);
  registerRoute(router, listSuggestionsRoute, listSuggestionsHandler(deps), ctx);
}
