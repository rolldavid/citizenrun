import type { Handler } from 'hono';
import { ErrorEnvelopeSchema, MapMetaSchema } from '@citizenrun/shared';
import { CACHE_CONTROL_BY_OPERATION } from '../../config/cache-headers.ts';
import type { Deps } from '../../deps.ts';
import { respond } from '../../respond.ts';
import { defineRoute } from '../../router.ts';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import { buildMapMeta } from '../../services/map/map-meta.ts';
import { stableJson } from '../../services/map/stable-json.ts';
import { etagOf, ifNoneMatchHits, mapOrigin } from '../../services/map/style.ts';
import { currentTiles } from '../../services/tiles/tile-version.ts';

const ERROR_RESPONSE = { 'application/json': { schema: ErrorEnvelopeSchema } };

/** E-TILE-05 `GET /v1/map/meta`: the tile version, sources and legend, the same for every caller. */
export const getMapMetaRoute = defineRoute({
  method: 'get',
  path: '/map/meta',
  operationId: 'getMapMeta',
  tags: ['map'],
  responses: {
    200: {
      description: 'The current tile version, the style URLs, the tile sources and the legend.',
      content: { 'application/json': { schema: MapMetaSchema } },
    },
    304: { description: 'The ETag in If-None-Match is current.' },
    400: { description: 'The client header is missing or malformed.', content: ERROR_RESPONSE },
    426: { description: 'The build is too old.', content: ERROR_RESPONSE },
    429: { description: 'Too many requests.', content: ERROR_RESPONSE },
  },
  meta: { auth: 'none', rateLimit: 'map_static', public: true },
  errors: ['client_header_required', 'upgrade_required', 'rate_limited'],
});

/** The handler of E-TILE-05. It reads no session; its cache header is the operation's row of L-cache-headers, on the 304 too. */
export function getMapMetaHandler(deps: Deps): Handler<RouterEnv> {
  return async (c) => {
    const { version, filterKeys } = await currentTiles(deps);
    const meta = buildMapMeta(mapOrigin(deps.env, c.req.url), version, filterKeys);
    const etag = etagOf(stableJson(meta));
    c.header('ETag', etag);
    if (ifNoneMatchHits(c.req.header('if-none-match'), etag)) {
      const cacheControl = CACHE_CONTROL_BY_OPERATION.getMapMeta;
      if (cacheControl !== undefined) {
        c.header('Cache-Control', cacheControl);
      }
      return c.body(null, 304);
    }
    return respond(c, MapMetaSchema, meta);
  };
}
