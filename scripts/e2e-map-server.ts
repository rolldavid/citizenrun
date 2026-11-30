// The end-to-end stack's base map (TEST-e2e-map-fixtures): a TileJSON whose every tile answers
// empty, and the glyph ranges of the map's label fonts, served from apps/mobile/e2e/fixtures/map so
// no journey or flow loads a base map from an outside host. Importing this file starts nothing.
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

export type MapFixtureServer = { origin: string; close(): Promise<void> };

/** The port the stack serves the fixtures on, and the origin the API's map variables name. */
const FIXTURE_ORIGIN = 'http://localhost:8090';
const ALLOWED_VALUES = "'fixtures' (the default) or 'real'";

const TILE_PATH = /^\/tiles\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.pbf$/;
const GLYPH_PATH = /^\/fonts\/([^/]+)\/([^/]+)\.pbf$/;
const STACK = /^[A-Za-z ]{1,40}$/;
const RANGE = /^[0-9]{1,5}-[0-9]{1,5}$/;

/** Every answer may be read from the page's origin and is never cached. */
const COMMON_HEADERS = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } as const;

function send(
  response: ServerResponse,
  status: number,
  body: Buffer | null,
  contentType: string | null,
): void {
  response.writeHead(status, {
    ...COMMON_HEADERS,
    ...(contentType === null ? {} : { 'content-type': contentType }),
    // A 204 carries no length (RFC 9110).
    ...(status === 204 ? {} : { 'content-length': String(body?.length ?? 0) }),
  });
  response.end(body ?? undefined);
}

/** The decoded segment, or null when it is not valid percent-encoding. */
function decoded(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

async function readOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

async function answer(
  root: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  if (request.method === 'OPTIONS') {
    response.writeHead(204, {
      ...COMMON_HEADERS,
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': '*',
    });
    response.end();
    return;
  }
  if (request.method !== 'GET') {
    send(response, 404, null, null);
    return;
  }
  // Only the path is read; the query is ignored.
  const path = (request.url ?? '').split('?')[0] ?? '';
  if (path === '/tiles.json') {
    const body = await readOrNull(join(root, 'tiles.json'));
    send(response, body === null ? 404 : 200, body, body === null ? null : 'application/json');
    return;
  }
  if (TILE_PATH.test(path)) {
    // The clean empty tile both map libraries accept with no error and no retry.
    send(response, 204, null, null);
    return;
  }
  const glyph = GLYPH_PATH.exec(path);
  if (glyph !== null) {
    const stack = decoded(glyph[1] ?? '');
    const range = glyph[2] ?? '';
    if (stack !== null && STACK.test(stack) && RANGE.test(range)) {
      const body = await readOrNull(join(root, 'fonts', stack, `${range}.pbf`));
      // A range the folder does not hold is an empty glyph set, so a library raises no error.
      send(response, 200, body ?? Buffer.alloc(0), 'application/x-protobuf');
      return;
    }
  }
  send(response, 404, null, null);
}

/** Serves apps/mobile/e2e/fixtures/map on 127.0.0.1:<port> for the end-to-end stack. */
export function startMapFixtureServer(options: {
  port: number;
  root: string;
}): Promise<MapFixtureServer> {
  const server = createServer((request, response) => {
    answer(options.root, request, response).catch(() => {
      if (!response.headersSent) {
        send(response, 500, null, null);
      } else {
        response.destroy();
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, '127.0.0.1', () => {
      server.off('error', reject);
      const { port } = server.address() as AddressInfo;
      resolve({
        origin: `http://127.0.0.1:${String(port)}`,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections();
            server.close(() => {
              done();
            });
          }),
      });
    });
  });
}

/** What e2e-stack.ts does with E2E_BASEMAP: serve the fixtures and point the two variables there, or leave both alone. */
export function mapEnvFor(
  value: string | undefined,
  standIn: boolean,
): { serve: boolean; env: Record<string, string> } {
  // The stand-in serves no fixtures, whatever the value.
  if (standIn) {
    return { serve: false, env: {} };
  }
  if (value === undefined || value === '' || value === 'fixtures') {
    return {
      serve: true,
      env: {
        MAP_TILES_URL: `${FIXTURE_ORIGIN}/tiles.json`,
        MAP_GLYPHS_URL: `${FIXTURE_ORIGIN}/fonts/{fontstack}/{range}.pbf`,
      },
    };
  }
  if (value === 'real') {
    return { serve: false, env: {} };
  }
  throw new Error(`E2E_BASEMAP must be ${ALLOWED_VALUES}`);
}
