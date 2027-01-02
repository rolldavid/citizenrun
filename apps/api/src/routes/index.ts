import type { OpenAPIHono } from '@hono/zod-openapi';
import type { MiddlewareHandler } from 'hono';
import { compress } from 'hono/compress';
import type { Deps } from '../deps.ts';
import { limit } from '../middleware/rate-limit.ts';
import { createRouter } from '../router.ts';
import type { ApiEnv, RouteContext } from '../router.ts';
import { beaconRoutes } from '../web/beacon.ts';
import { shellHandler, webOnly } from '../web/catch-all.ts';
import { registerDocumentRoutes } from '../web/documents/routes.ts';
import { goHostDispatch, resolveGoHostName } from '../web/go-host.ts';
import { MANIFEST_PATH, manifestHandler } from '../web/manifest.ts';
import { mediaRedirectRoutes } from '../web/media-redirect.ts';
import { ogRoutes } from '../web/og.ts';
import { robotsHandler } from '../web/robots.ts';
import { sitemapRoutes } from '../web/sitemap.ts';
import { staticFiles } from '../web/static.ts';
import { registerPasskeyCheckRoute } from '../web/passkey-check.ts';
import { registerNotMeRoutes } from '../web/not-me.ts';
import { registerUnsubscribeRoutes } from '../web/unsubscribe.ts';
import { wellKnownFilesFor, wellKnownRoutes } from '../web/well-known.ts';
import { registerAuthRoutes } from './auth/index.ts';
import { registerCalendarRoutes } from './calendar/index.ts';
import { registerCommentRoutes } from './comments/index.ts';
import { registerDevRoutes } from './dev/index.ts';
import { registerExploreRoutes } from './explore/index.ts';
import { registerFeedRoutes } from './feed/index.ts';
import { registerFormRoutes } from './forms/index.ts';
import { registerFundingRoutes } from './funding/index.ts';
import { registerGeoRoutes } from './geo/index.ts';
import { registerHealthRoutes } from './health/index.ts';
import { registerHelpRoutes } from './help/index.ts';
import { registerMapFileRoutes } from './map/files.ts';
import { registerMapRoutes } from './map/index.ts';
import { registerMeRoutes } from './me/index.ts';
import { registerMessageRoutes } from './messages/index.ts';
import { registerMetaRoutes } from './meta/index.ts';
import { registerNotificationRoutes } from './notifications/index.ts';
import { registerOfficeRoutes } from './offices/index.ts';
import { registerPeopleRoutes } from './people/index.ts';
import { registerPostRoutes } from './posts/index.ts';
import { registerProtectedRoutes } from './protected/index.ts';
import { registerRecordRoutes } from './records/index.ts';
import { registerReferenceRoutes } from './reference/index.ts';
import { registerRoomRoutes } from './rooms/index.ts';
import { registerRunRoutes } from './run/index.ts';
import { registerSafetyRoutes } from './safety/index.ts';
import { registerSearchRoutes } from './search/index.ts';
import { registerShareRoutes } from './shares/index.ts';
import { registerTileAndMapFallback } from './tiles/fallback.ts';
import { registerTileRoutes } from './tiles/index.ts';
import { registerUploadRoutes } from './uploads/index.ts';
import { registerUserRoutes } from './users/index.ts';

/** What registration takes from the environment, through `createApp`'s options and never `deps`. */
export type RegistryOptions = { devMailbox: boolean };

/**
 * D-163 row 0: the go host. Registration reads no member of `deps`, so the host is resolved from
 * `deps.env` at the first request; while the variant has no host (OI-domain) every request passes on.
 */
function goHostRow(deps: Deps): MiddlewareHandler<ApiEnv> {
  let dispatch: MiddlewareHandler<ApiEnv> | null | undefined;
  return async (c, next) => {
    if (dispatch === undefined) {
      const goHostName = resolveGoHostName(deps.env.APP_ENV);
      dispatch =
        goHostName === null
          ? null
          : goHostDispatch(goHostName, wellKnownFilesFor(deps), deps, deps.env);
    }
    if (dispatch === null) {
      await next();
      return;
    }
    return dispatch(c, next);
  };
}

/**
 * The route registry. Groups are attached in the order D-163 fixes: the go host, `/v1`, `/og`, `/m`,
 * tiles and map style, `/.well-known`, sitemap, robots, the web manifest, health and legal, static
 * files, then the catch-all.
 * Registration reads no member of `deps`; the development router is attached only when
 * `options.devMailbox` is true (E-AUTH-11).
 */
export function registerRoutes(
  app: OpenAPIHono<ApiEnv>,
  deps: Deps,
  ctx: RouteContext,
  options: RegistryOptions,
): void {
  // D-163 row 0: a request to the go host is answered by the go host alone.
  app.use('*', goHostRow(deps));

  // D-163 row 1: the /v1 routers.
  const v1 = createRouter();
  registerAuthRoutes(v1, deps, ctx);
  registerMeRoutes(v1, deps, ctx);
  registerUploadRoutes(v1, deps, ctx);
  registerReferenceRoutes(v1, deps, ctx);
  registerGeoRoutes(v1, deps, ctx);
  registerExploreRoutes(v1, deps, ctx);
  registerSearchRoutes(v1, deps, ctx);
  registerOfficeRoutes(v1, deps, ctx);
  registerMapRoutes(v1, deps, ctx);
  registerPeopleRoutes(v1, deps, ctx);
  registerFundingRoutes(v1, deps, ctx);
  registerRecordRoutes(v1, deps, ctx);
  registerRunRoutes(v1, deps, ctx);
  registerFormRoutes(v1, deps, ctx);
  registerCalendarRoutes(v1, deps, ctx);
  registerMetaRoutes(v1, deps, ctx);
  registerSafetyRoutes(v1, deps, ctx);
  registerNotificationRoutes(v1, deps, ctx);
  registerUserRoutes(v1, deps, ctx);
  registerPostRoutes(v1, deps, ctx);
  registerShareRoutes(v1, deps, ctx);
  registerCommentRoutes(v1, deps, ctx);
  registerFeedRoutes(v1, deps, ctx);
  registerHelpRoutes(v1, deps, ctx);
  registerMessageRoutes(v1, deps, ctx);
  registerProtectedRoutes(v1, deps, ctx);
  registerRoomRoutes(v1, deps, ctx);
  if (options.devMailbox) {
    registerDevRoutes(v1, deps, ctx);
  }
  app.route('/v1', v1);

  // D-163 row 2: the share images, outside /v1 so no session is read.
  app.route('/og', ogRoutes(deps));

  // D-163 row 3: public media, redirected to a presigned URL; no session is read. E-WEB-19
  app.route('/m', mediaRedirectRoutes(deps));

  // D-163 row 4: the tile routes, the map file routes, then the /tiles and /map fallback, last in the row.
  registerTileRoutes(app, deps);
  registerMapFileRoutes(app, deps);
  registerTileAndMapFallback(app);

  // D-163 row 5: the app-link association files.
  app.route('/', wellKnownRoutes(deps));

  // D-163 row 6: the sitemap index and its parts.
  app.route('/', sitemapRoutes(deps));

  // D-163
  app.get('/robots.txt', limit(deps, 'web_seo'), robotsHandler(deps));

  // The web manifest counts with the static files it stands among: a browser reads it with a page.
  app.get(MANIFEST_PATH, limit(deps, 'web_static'), manifestHandler(deps));

  // D-163 row 8: /healthz and /readyz, the document pages, the unsubscribe page and the click
  // beacon, before the static files (D-163).
  registerHealthRoutes(app, deps);
  registerDocumentRoutes(app, deps);
  registerUnsubscribeRoutes(app, deps);
  registerNotMeRoutes(app, deps);
  registerPasskeyCheckRoute(app, deps);
  app.route('/', beaconRoutes(deps));

  // D-163
  app.use('*', staticFiles(deps));

  // D-163
  app.get(
    '*',
    webOnly(limit(deps, 'web_page')),
    webOnly(compress({ encoding: 'gzip' })),
    shellHandler(deps),
  );
}
