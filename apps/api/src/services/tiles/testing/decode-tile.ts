import { gunzipSync } from 'node:zlib';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import type { TestApp } from '../../../testing/app.ts';

// Test helpers for tile responses: decoding MVT bytes, reading a body, and requesting a tile path
// in process with the raw Response. Only test files import this module.

export type DecodedFeature = {
  id: number | undefined;
  type: 1 | 2 | 3;
  properties: Record<string, string | number | boolean>;
  rings: Array<Array<{ x: number; y: number }>>;
};

/** The features of one layer of an MVT tile; a missing layer (or an empty body) gives []. */
export function decodeTile(bytes: Uint8Array, layer: string): DecodedFeature[] {
  if (bytes.byteLength === 0) {
    return [];
  }
  const found = new VectorTile(new Pbf(bytes)).layers[layer];
  if (found === undefined) {
    return [];
  }
  const features: DecodedFeature[] = [];
  for (let index = 0; index < found.length; index += 1) {
    const feature = found.feature(index);
    if (feature.type === 0) {
      throw new Error('A tile feature has an unknown geometry type.');
    }
    features.push({
      id: feature.id,
      type: feature.type,
      properties: { ...feature.properties },
      rings: feature
        .loadGeometry()
        .map((ring) => ring.map((point) => ({ x: point.x, y: point.y }))),
    });
  }
  return features;
}

/** The body of a response, gunzipped when it carries Content-Encoding: gzip. */
export async function gunzipIfNeeded(res: Response): Promise<Uint8Array> {
  const bytes = new Uint8Array(await res.arrayBuffer());
  return res.headers.get('content-encoding') === 'gzip' ? new Uint8Array(gunzipSync(bytes)) : bytes;
}

// TEST-NET-3 (RFC 5737): never a real caller.
const DEFAULT_TEST_IP = '203.0.113.10';

export type TileRequestInit = { method?: string; headers?: Record<string, string>; ip?: string };

/**
 * Requests `path` on a test app in process and returns the raw Response, so a test can read the
 * bytes. It resets the statement count first, as the test client does, and sends no client header,
 * no Origin and no credential unless `headers` gives one.
 */
export async function requestTile(
  testApp: Pick<TestApp, 'app' | 'deps' | 'resetStatementCount'>,
  path: string,
  init: TileRequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('x-real-ip', init.ip ?? DEFAULT_TEST_IP);
  testApp.resetStatementCount();
  return testApp.app.request(new URL(path, testApp.deps.env.PUBLIC_URL).toString(), {
    method: init.method ?? 'GET',
    headers,
  });
}
