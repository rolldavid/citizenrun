import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createRouter } from '../../router.ts';
import { EMPTY_TILE_STATUS, acceptsGzip, sendTile } from './send-tile.ts';
import type { TileResult } from './serve-tile.ts';

const CACHE_CONTROL = 'public, max-age=31536000, s-maxage=31536000, immutable';
const CONTENT_TYPE = 'application/vnd.mapbox-vector-tile';
// Fixture bytes standing for an MVT body.
const RAW = new Uint8Array([0x1a, 0x05, 0x0a, 0x03, 0x61, 0x62, 0x63]);

async function answer(result: TileResult, acceptEncoding?: string): Promise<Response> {
  const app = createRouter();
  app.get('/tile', (c) => sendTile(c, result, acceptEncoding));
  return app.request('/tile');
}

describe('acceptsGzip', () => {
  it('gzip accepted', () => {
    expect(acceptsGzip('gzip, deflate, br')).toBe(true);
    expect(acceptsGzip('br;q=1, gzip;q=0.5')).toBe(true);
    expect(acceptsGzip('gzip;q=0')).toBe(false);
    expect(acceptsGzip('identity')).toBe(false);
    expect(acceptsGzip(undefined)).toBe(false);
    expect(acceptsGzip(' GZIP ; q=1.0')).toBe(true);
    expect(acceptsGzip('gzip;q=0.000')).toBe(false);
    expect(acceptsGzip('x-gzip')).toBe(false);
  });
});

describe('sendTile', () => {
  it('a tile with gzip', async () => {
    const gzipped = new Uint8Array(gzipSync(RAW));
    const response = await answer(
      { kind: 'tile', gzipped, cacheControl: CACHE_CONTROL },
      'gzip, deflate, br',
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(response.headers.get('vary')).toBe('Accept-Encoding');
    expect(response.headers.get('content-type')).toBe(CONTENT_TYPE);
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
    const body = new Uint8Array(await response.arrayBuffer());
    expect(body).toEqual(gzipped);
    expect(new Uint8Array(gunzipSync(body))).toEqual(RAW);
  });

  it('a tile without gzip', async () => {
    const gzipped = new Uint8Array(gzipSync(RAW));
    const response = await answer({ kind: 'tile', gzipped, cacheControl: CACHE_CONTROL }, 'br');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-encoding')).toBeNull();
    expect(response.headers.get('vary')).toBe('Accept-Encoding');
    expect(response.headers.get('content-type')).toBe(CONTENT_TYPE);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(RAW);
  });

  it('an empty tile', async () => {
    const response = await answer(
      { kind: 'empty', gzipped: new Uint8Array(0), cacheControl: CACHE_CONTROL },
      'gzip',
    );
    expect(EMPTY_TILE_STATUS).toBe(204);
    expect(response.status).toBe(EMPTY_TILE_STATUS);
    expect((await response.arrayBuffer()).byteLength).toBe(0);
    expect(response.headers.get('vary')).toBe('Accept-Encoding');
    expect(response.headers.get('cache-control')).toBe(CACHE_CONTROL);
    expect(response.headers.get('content-encoding')).toBeNull();
    expect(response.headers.get('set-cookie')).toBeNull();
  });
});
