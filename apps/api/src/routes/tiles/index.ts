import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { Deps } from '../../deps.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { parseTileParams } from '../../services/tiles/params.ts';
import { sendTile } from '../../services/tiles/send-tile.ts';
import { tileServerFor } from '../../services/tiles/serve-tile.ts';
import { tileGroupHeaders, tileLimit } from './group.ts';

// E-TILE-01, E-TILE-02 and E-TILE-07, outside /v1 and outside the OpenAPI document (PB-33). They
// read no session, no cookie and no header but Accept-Encoding (level none, INV-48).

/** The registered patterns of the tile routes; a request line logs one of these, never the path. */
export const TILE_ROUTE_PATHS = {
  offices:
    '/tiles/:version{[a-z0-9]{6,24}}/offices/:z{[0-9]{1,2}}/:x{[0-9]{1,7}}/:y{[0-9]{1,7}\\.mvt}',
  districts:
    '/tiles/:version{[a-z0-9]{6,24}}/districts/:level{[a-z]{1,16}}/:z{[0-9]{1,2}}/:x{[0-9]{1,7}}/:y{[0-9]{1,7}\\.mvt}',
  mask: '/tiles/:version{[a-z0-9]{6,24}}/mask/:z{[0-9]{1,2}}/:x{[0-9]{1,7}}/:y{[0-9]{1,7}\\.mvt}',
  precincts:
    '/tiles/:version{[a-z0-9]{6,24}}/precincts/:z{[0-9]{1,2}}/:x{[0-9]{1,7}}/:y{[0-9]{1,7}\\.mvt}',
  labels:
    '/tiles/:version{[a-z0-9]{6,24}}/labels/:z{[0-9]{1,2}}/:x{[0-9]{1,7}}/:y{[0-9]{1,7}\\.mvt}',
} as const;

type TileRouteName = keyof typeof TILE_ROUTE_PATHS;

function tileHandler(deps: Deps, route: TileRouteName) {
  return async (c: Context<RouterEnv>): Promise<Response> => {
    const req = parseTileParams(route, c.req.param());
    const result = await tileServerFor(deps).serve(req);
    return sendTile(c, result, c.req.header('accept-encoding'));
  };
}

/** Installs the group's headers on /tiles/* and /map/*, then the five tile routes, each under the `tiles` policy. */
export function registerTileRoutes(app: OpenAPIHono<RouterEnv>, deps: Deps): void {
  app.use('/tiles/*', tileGroupHeaders());
  app.use('/map/*', tileGroupHeaders());
  app.get(TILE_ROUTE_PATHS.offices, tileLimit(deps, 'tiles'), tileHandler(deps, 'offices'));
  app.get(TILE_ROUTE_PATHS.districts, tileLimit(deps, 'tiles'), tileHandler(deps, 'districts'));
  app.get(TILE_ROUTE_PATHS.mask, tileLimit(deps, 'tiles'), tileHandler(deps, 'mask'));
  app.get(TILE_ROUTE_PATHS.precincts, tileLimit(deps, 'tiles'), tileHandler(deps, 'precincts'));
  app.get(TILE_ROUTE_PATHS.labels, tileLimit(deps, 'tiles'), tileHandler(deps, 'labels'));
}
