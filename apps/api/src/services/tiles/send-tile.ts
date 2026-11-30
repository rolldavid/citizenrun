import { promisify } from 'node:util';
import { gunzip as gunzipCallback } from 'node:zlib';
import type { Context } from 'hono';
import type { ApiEnv as RouterEnv } from '../../router.ts';
import type { TileResult } from './serve-tile.ts';
import { TILE_CONTENT_TYPE } from './tile-store.ts';

// L-tile-serve steps 7 and 8 (D-204 rule 8): the status, headers and body of a tile answer.

/** 204 unless spike 6 recorded that a client mishandles 204, in which case 200 with an empty body (D-204 rule 8). */
export const EMPTY_TILE_STATUS: 204 | 200 = 204; // D-204: spike 6 found 204 clean on every map library

const gunzip = promisify(gunzipCallback);
const GZIP = 'gzip';

/** True when Accept-Encoding names gzip with a q other than 0. */
export function acceptsGzip(header: string | undefined): boolean {
  if (header === undefined) {
    return false;
  }
  for (const token of header.split(',')) {
    const [name = '', ...params] = token.split(';');
    if (name.trim().toLowerCase() !== GZIP) {
      continue;
    }
    const q = params
      .map((param) => param.trim().toLowerCase())
      .find((param) => param.startsWith('q='));
    if (q === undefined || Number(q.slice(2)) !== 0) {
      return true;
    }
  }
  return false;
}

export async function sendTile(
  c: Context<RouterEnv>,
  result: TileResult,
  acceptEncoding: string | undefined,
): Promise<Response> {
  c.header('Vary', 'Accept-Encoding');
  c.header('Cache-Control', result.cacheControl);
  if (result.kind === 'empty') {
    // An empty tile has no body, so nothing to encode (L-tile-serve step 8).
    const status: number = EMPTY_TILE_STATUS;
    if (status === 200) {
      c.header('Content-Type', TILE_CONTENT_TYPE);
    }
    return c.body(null, EMPTY_TILE_STATUS);
  }
  c.header('Content-Type', TILE_CONTENT_TYPE);
  if (acceptsGzip(acceptEncoding)) {
    c.header('Content-Encoding', GZIP);
    // A copy over its own ArrayBuffer, the body type Hono takes.
    return c.body(new Uint8Array(result.gzipped), 200);
  }
  return c.body(new Uint8Array(await gunzip(result.gzipped)), 200);
}
