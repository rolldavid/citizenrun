import type { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { ApiError } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { JSON_CONTENT_TYPE } from '../../respond.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import {
  BASE_STYLE_FILE,
  SPRITE_FILE,
  STYLE_FILE,
  ifNoneMatchHits,
  loadMapAssets,
  mapAssetsDir,
  mapOrigin,
  servedStyle,
} from '../../services/map/style.ts';
import type { MapAssets } from '../../services/map/style.ts';
import { currentTileVersion } from '../../services/tiles/tile-version.ts';
import { tileLimit } from '../tiles/group.ts';

// E-TILE-03 and E-TILE-04, outside /v1 and outside the OpenAPI document (PB-33). They read no
// session, no cookie and no header but If-None-Match (level none, INV-48).

/** The registered pattern of the map file route. */
export const MAP_FILE_ROUTE_PATH = '/map/:file{[A-Za-z0-9@._-]{1,64}}';

/** E-TILE-03: a short cache and an ETag (D-204 rule 5, D-146). */
export const STYLE_CACHE_CONTROL = 'public, max-age=60, s-maxage=60';
/** E-TILE-04: a content-hashed name is cached for ever (D-206, D-146). */
export const SPRITE_CACHE_CONTROL = 'public, max-age=31536000, s-maxage=31536000, immutable';

// Built styles kept per app; more keys than this (local development's origins) starts afresh.
const MAX_CACHED_STYLES = 32;

type BuiltStyle = { body: string; etag: string };

// The committed assets, read once per process for every app that does not pass its own.
let committedAssets: MapAssets | undefined;

function defaultAssets(): MapAssets {
  committedAssets ??= loadMapAssets(mapAssetsDir());
  return committedAssets;
}

/** Registers `GET /map/:file` (HEAD answered from it) under the `map_static` policy, before the group's fallback. */
export function registerMapFileRoutes(
  app: OpenAPIHono<RouterEnv>,
  deps: Deps,
  assets: MapAssets = defaultAssets(),
): void {
  // Keyed by theme and origin, for the one version in `cachedVersion`; emptied when it changes.
  const styles = new Map<string, BuiltStyle>();
  let cachedVersion: string | null = null;

  const builtStyle = (
    theme: 'light' | 'dark',
    origin: string,
    version: string,
    placeNames: boolean,
  ): BuiltStyle => {
    if (version !== cachedVersion || styles.size >= MAX_CACHED_STYLES) {
      styles.clear();
      cachedVersion = version;
    }
    const key = `${theme} ${placeNames ? 'named' : 'bare'} ${origin}`;
    const cached = styles.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const built = servedStyle(
      assets,
      theme,
      origin,
      { tilesUrl: deps.env.MAP_TILES_URL, glyphsUrl: deps.env.MAP_GLYPHS_URL },
      version,
      placeNames,
    );
    styles.set(key, built);
    return built;
  };

  const handler = async (c: Context<RouterEnv>): Promise<Response> => {
    const file = c.req.param('file') ?? '';
    const named = STYLE_FILE.exec(file);
    const style = named ?? BASE_STYLE_FILE.exec(file);
    if (style !== null) {
      const theme = style[1] === 'dark' ? 'dark' : 'light';
      const version = await currentTileVersion(deps);
      const built = builtStyle(theme, mapOrigin(deps.env, c.req.url), version, named !== null);
      c.header('ETag', built.etag);
      c.header('Cache-Control', STYLE_CACHE_CONTROL);
      if (ifNoneMatchHits(c.req.header('if-none-match'), built.etag)) {
        return c.body(null, 304);
      }
      return c.body(built.body, 200, { 'Content-Type': JSON_CONTENT_TYPE });
    }
    const sprite = SPRITE_FILE.exec(file);
    if (sprite !== null) {
      const files =
        sprite[1] === assets.spriteHash
          ? assets.spriteFiles
          : sprite[1] === assets.previousSprite.hash
            ? assets.previousSprite.files
            : null;
      const name = sprite[2] === '@2x' ? 'sprite@2x' : 'sprite';
      const found = files?.get(sprite[3] === 'png' ? `${name}.png` : `${name}.json`);
      if (found !== undefined) {
        return c.body(new Uint8Array(found.bytes), 200, {
          'Content-Type': found.contentType,
          'Cache-Control': SPRITE_CACHE_CONTROL,
        });
      }
    }
    throw new ApiError('not_found');
  };

  app.get(MAP_FILE_ROUTE_PATH, tileLimit(deps, 'map_static'), handler);
}
