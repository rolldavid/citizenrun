import { request } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mapEnvFor, startMapFixtureServer } from './e2e-map-server.ts';
import type { MapFixtureServer } from './e2e-map-server.ts';

const TILE_JSON = '{"tilejson":"3.0.0","tiles":[]}';
const GLYPH_BYTES = Buffer.from([0x0a, 0x03, 0x01, 0x02, 0x03]);

type Answer = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
};

/** One GET with the path sent exactly as written, as a library sends it. */
function get(origin: string, path: string): Promise<Answer> {
  const { hostname, port } = new URL(origin);
  return new Promise((resolve, reject) => {
    const req = request({ hostname, port, path, method: 'GET' }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('the map fixture server', () => {
  let root = '';
  let server: MapFixtureServer | null = null;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'e2e-map-'));
    writeFileSync(join(root, 'tiles.json'), TILE_JSON);
    mkdirSync(join(root, 'fonts', 'Noto Sans Bold'), { recursive: true });
    writeFileSync(join(root, 'fonts', 'Noto Sans Bold', '0-255.pbf'), GLYPH_BYTES);
    server = await startMapFixtureServer({ port: 0, root });
  });

  afterAll(async () => {
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  });

  function origin(): string {
    if (server === null) {
      throw new Error('the server did not start');
    }
    return server.origin;
  }

  it('serves the TileJSON with CORS', async () => {
    const answer = await get(origin(), '/tiles.json');
    expect(answer.status).toBe(200);
    expect(answer.headers['content-type']).toBe('application/json');
    expect(answer.headers['access-control-allow-origin']).toBe('*');
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body.toString('utf8')).toBe(TILE_JSON);
  });

  it('answers every tile empty', async () => {
    for (const path of ['/tiles/3/2/3.pbf', '/tiles/14/4561/6390.pbf']) {
      const answer = await get(origin(), path);
      expect(answer.status, path).toBe(204);
      expect(answer.body.length, path).toBe(0);
      expect(answer.headers['access-control-allow-origin'], path).toBe('*');
    }
  });

  it('serves a held glyph range and an empty unknown one', async () => {
    const held = await get(origin(), '/fonts/Noto%20Sans%20Bold/0-255.pbf');
    expect(held.status).toBe(200);
    expect(held.headers['content-type']).toBe('application/x-protobuf');
    expect(held.body.equals(GLYPH_BYTES)).toBe(true);
    const unknown = await get(origin(), '/fonts/Noto%20Sans%20Bold/256-511.pbf');
    expect(unknown.status).toBe(200);
    expect(unknown.headers['content-type']).toBe('application/x-protobuf');
    expect(unknown.body.length).toBe(0);
    const otherStack = await get(origin(), '/fonts/Noto%20Sans%20Medium/0-255.pbf');
    expect(otherStack.status).toBe(200);
    expect(otherStack.body.length).toBe(0);
  });

  it('refuses odd paths', async () => {
    for (const path of [
      '/fonts/..%2F..%2Fetc/0-255.pbf',
      // The stack 'Noto Sans' with a range that is not one.
      '/fonts/Noto%20Sans/abc.pbf',
      '/tiles/a/b/c.pbf',
      '/tiles/1/2.pbf',
      '/fonts/%E0%A4%A/0-255.pbf',
      '/other',
    ]) {
      expect((await get(origin(), path)).status, path).toBe(404);
    }
  });

  it('answers a preflight with 204', async () => {
    const { hostname, port } = new URL(origin());
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ hostname, port, path: '/anything', method: 'OPTIONS' }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(204);
  });
});

describe('mapEnvFor', () => {
  it('chooses the base map from E2E_BASEMAP', () => {
    const fixtures = {
      serve: true,
      env: {
        MAP_TILES_URL: 'http://localhost:8090/tiles.json',
        MAP_GLYPHS_URL: 'http://localhost:8090/fonts/{fontstack}/{range}.pbf',
      },
    };
    expect(mapEnvFor(undefined, false)).toEqual(fixtures);
    expect(mapEnvFor('', false)).toEqual(fixtures);
    expect(mapEnvFor('fixtures', false)).toEqual(fixtures);
    expect(mapEnvFor('real', false)).toEqual({ serve: false, env: {} });
    for (const value of [undefined, '', 'fixtures', 'real', 'other']) {
      expect(mapEnvFor(value, true)).toEqual({ serve: false, env: {} });
    }
    expect(() => mapEnvFor('other', false)).toThrow(/'fixtures'.*'real'/);
  });
});
