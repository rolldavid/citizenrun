import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { getTestDatabaseUrl } from '@citizenrun/db/testing';
import { brandVariant } from '@citizenrun/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { webAssetsFor } from './assets.ts';
import { packExport } from './packed-export.ts';

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__/dist');
const CHUNK = '/_expo/static/js/web/entry-0123456789abcdef.js';
const API_DIR = fileURLToPath(new URL('../../', import.meta.url));

let temporaryDirs: string[] = [];

afterEach(() => {
  for (const dir of temporaryDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  temporaryDirs = [];
});

function temporaryDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'packed-server-'));
  temporaryDirs.push(dir);
  return dir;
}

async function answer(
  testApp: TestApp,
  method: string,
  path: string,
  encoding: string | null,
): Promise<{ status: number; headers: [string, string][]; body: string; bytes: number }> {
  const response = await testApp.app.request(
    new URL(path, testApp.deps.env.PUBLIC_URL).toString(),
    {
      method,
      headers: {
        'x-real-ip': '203.0.113.12',
        ...(encoding === null ? {} : { 'accept-encoding': encoding }),
      },
    },
  );
  const sent = Buffer.from(await response.arrayBuffer());
  const isBrotli = response.headers.get('content-encoding') === 'br' && sent.byteLength > 0;
  // The request's own id and the time it took differ from one answer to the next, and the image's
  // Brotli copy is a smaller one of the same file.
  const headers = [...response.headers].filter(
    ([name]) =>
      name !== 'x-request-id' &&
      name !== 'server-timing' &&
      !(name === 'content-length' && response.headers.get('content-encoding') === 'br'),
  );
  return {
    status: response.status,
    headers,
    body: (isBrotli ? brotliDecompressSync(sent) : sent).toString('base64'),
    bytes: sent.byteLength,
  };
}

describe('the server with the copies of its image', () => {
  it('answers exactly as one that compressed the export itself', async () => {
    const pack = join(temporaryDir(), 'pack');
    await packExport(FIXTURE_DIR, pack);
    const packed = await createTestApp();
    const own = await createTestApp();
    expect((await webAssetsFor(packed.deps, pack))?.packProblem).toBeNull();
    expect((await webAssetsFor(own.deps))?.packProblem).toBe('pack_missing');
    for (const path of [
      '/explore',
      CHUNK,
      '/manifest.json',
      '/favicon.ico',
      '/vendor-0a1b2c3d.mjs',
    ]) {
      for (const method of ['GET', 'HEAD']) {
        for (const encoding of ['br, gzip', 'gzip', null]) {
          const got = await answer(packed, method, path, encoding);
          expect(got.status, path).toBe(200);
          const { bytes, ...asked } = await answer(own, method, path, encoding);
          expect(got, `${method} ${path} ${encoding ?? 'plain'}`).toMatchObject(asked);
          expect(got.headers, path).toHaveLength(asked.headers.length);
          expect(got.bytes, path).toBeLessThanOrEqual(bytes);
        }
      }
    }
    const chunk = await answer(packed, 'GET', CHUNK, 'br, gzip');
    expect(chunk.headers).toContainEqual(['content-encoding', 'br']);
  });

  it('serves neither the list nor the copies by name', async () => {
    const pack = join(temporaryDir(), 'pack');
    await packExport(FIXTURE_DIR, pack);
    const testApp = await createTestApp();
    await webAssetsFor(testApp.deps, pack);
    for (const path of [
      '/list.json',
      '/copies.bin',
      '/web-export/list.json',
      '/web-export/copies.bin',
      '/dist/web-export/copies.bin',
      `${CHUNK}.br`,
      `${CHUNK}.gz`,
    ]) {
      expect((await answer(testApp, 'GET', path, null)).status, path).toBe(404);
    }
  });

  it('compresses the export itself when the copies are of another one', async () => {
    const dir = temporaryDir();
    const root = join(dir, 'dist');
    cpSync(FIXTURE_DIR, root, { recursive: true });
    await packExport(root, join(dir, 'pack'));
    rmSync(join(root, 'favicon.ico'));
    const testApp = await createTestApp({ env: { WEB_DIST_DIR: root } });
    const assets = await webAssetsFor(testApp.deps, join(dir, 'pack'));
    expect(assets?.packProblem).toBe('file_missing');
    expect(assets?.compressed.has(CHUNK)).toBe(true);
  });
});

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

// The server as its own process, ended once it has written `until` or by itself.
async function runServer(
  env: Record<string, string>,
  until: string,
): Promise<{ code: number | null; output: string }> {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: API_DIR,
    env: {
      LOG_LEVEL: 'info',
      PORT: String(await freePort()),
      DATABASE_URL: getTestDatabaseUrl(),
      MEDIA_BUCKET: 'media',
      MEDIA_ENDPOINT: 'http://localhost:8333',
      MEDIA_REGION: 'us-east-1',
      MEDIA_ACCESS_KEY_ID: 'osdev',
      MEDIA_SECRET_ACCESS_KEY: 'osdev-secret-key',
      S3_FORCE_PATH_STYLE: 'true',
      APP_SECRET: '0'.repeat(64),
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const read = (chunk: Buffer): void => {
    output += chunk.toString('utf8');
    if (output.includes(until)) {
      child.kill('SIGKILL');
    }
  };
  child.stdout.on('data', read);
  child.stderr.on('data', read);
  const [code] = (await once(child, 'close')) as [number | null];
  return { code, output };
}

describe('what a start says about the copies', () => {
  it('names copies that are not there, and stays silent where none are expected', async () => {
    const said = (testApp: TestApp): unknown[] =>
      testApp.logs
        .filter((line) => line.parsed['event'] === 'web.pack_refused')
        .map((line) => line.parsed['reason']);
    const withPack = await createTestApp();
    await webAssetsFor(withPack.deps, join(temporaryDir(), 'none'));
    expect(said(withPack)).toEqual(['pack_missing']);
    const without = await createTestApp();
    const before = said(without).length;
    await webAssetsFor(without.deps);
    expect(said(without)).toHaveLength(before);
  });
});

describe('a start without the whole web export', () => {
  const host = brandVariant('staging').host;

  it('a deployed service ends before it listens', { timeout: 60_000 }, async () => {
    const hosted = {
      NODE_ENV: 'production',
      APP_ENV: 'staging',
      PUBLIC_URL: `https://${host ?? 'web.example.test'}`,
      CLIENT_IP_HEADER: 'x-real-ip',
      RESEND_API_KEY: 're_fixture_0000000000',
      EMAIL_FROM: 'Test <test@example.test>',
      ADMIN_EMAILS: 'admin@example.test',
    };
    const { code, output } = await runServer(
      { ...hosted, WEB_DIST_DIR: join(temporaryDir(), 'none') },
      'api.started',
    );
    expect(output).toContain('"event":"web.export_invalid","reason":"export_missing"');
    expect(output).not.toContain('api.started');
    expect(code).toBe(1);
  });

  it('a local API starts and says so', { timeout: 60_000 }, async () => {
    const { output } = await runServer(
      {
        NODE_ENV: 'development',
        APP_ENV: 'local',
        PUBLIC_URL: 'http://localhost:8080',
        WEB_DIST_DIR: join(temporaryDir(), 'none'),
      },
      'api.started',
    );
    expect(output).toContain('web.export_missing');
    expect(output).toContain('api.started');
  });
});
