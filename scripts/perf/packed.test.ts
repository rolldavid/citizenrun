import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { afterEach, expect, it } from 'vitest';
import { PACK_FROM_BYTES, startPacked } from './packed.ts';

const LONG = JSON.stringify({ items: 'a'.repeat(PACK_FROM_BYTES) });
let closers: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(closers.map((close) => close()));
  closers = [];
});

type Answer = { status: number; headers: Record<string, unknown>; body: Buffer };

/** Starts a stand-in for the stack behind the packing step; gives a way to ask through it. */
async function start(): Promise<(path: string, accept?: string) => Promise<Answer>> {
  const stack = createServer((asked, out) => {
    const answers: Record<string, () => void> = {
      '/v1/long': () => {
        out.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': LONG.length,
          Vary: 'Cookie',
          'X-Seen': `${asked.headers.host ?? ''} ${asked.headers.cookie ?? ''}`,
        });
        out.end(LONG);
      },
      '/v1/short': () => {
        out.writeHead(400, { 'Content-Type': 'application/json', 'Content-Length': 2 });
        out.end('{}');
      },
      '/script.js': () => {
        out.writeHead(200, { 'Content-Type': 'text/javascript', 'Content-Encoding': 'br' });
        out.end('packed already');
      },
      '/v1/sent': () => {
        out.writeHead(200, { 'Content-Type': 'text/plain' });
        asked.pipe(out);
      },
    };
    answers[asked.url ?? '']?.();
  });
  await new Promise<void>((resolve) => stack.listen(0, 'localhost', resolve));
  const packed = await startPacked((stack.address() as AddressInfo).port);
  closers = [
    packed.close,
    () =>
      new Promise((resolve) => {
        stack.close(() => {
          resolve();
        });
      }),
  ];
  return (path, accept = 'gzip, deflate, br') =>
    new Promise((resolve, reject) => {
      const headers = { 'Accept-Encoding': accept, Host: 'localhost:8080', Cookie: 'a=1' };
      const method = path === '/v1/sent' ? 'POST' : 'GET';
      const out = request(
        { host: '127.0.0.1', port: packed.port, path, method, headers },
        (answer) => {
          const parts: Buffer[] = [];
          answer.on('data', (part: Buffer) => parts.push(part));
          answer.on('end', () => {
            resolve({
              status: answer.statusCode ?? 0,
              headers: answer.headers,
              body: Buffer.concat(parts),
            });
          });
        },
      );
      out.on('error', reject);
      out.end(method === 'POST' ? 'what was sent' : undefined);
    });
}

it('packs a long answer of the API, and hands on what was asked as it was', async () => {
  const { headers, body } = await (await start())('/v1/long');
  expect(headers).toMatchObject({
    'content-encoding': 'gzip',
    vary: 'Cookie, Accept-Encoding',
    'x-seen': 'localhost:8080 a=1',
  });
  expect(headers).not.toHaveProperty('content-length');
  expect(body.length).toBeLessThan(LONG.length / 10);
  expect(gunzipSync(body).toString()).toBe(LONG);
});

it('leaves alone what is short, what is packed, and who cannot read it', async () => {
  const askFor = await start();
  const short = await askFor('/v1/short');
  expect([short.status, short.headers['content-encoding'], short.body.toString()]).toEqual([
    400,
    undefined,
    '{}',
  ]);
  const script = await askFor('/script.js');
  expect([script.headers['content-encoding'], script.body.toString()]).toEqual([
    'br',
    'packed already',
  ]);
  const plain = await askFor('/v1/long', 'identity');
  expect([plain.headers['content-encoding'], plain.body.toString()]).toEqual([undefined, LONG]);
});

it('hands on what is sent', async () => {
  expect((await (await start())('/v1/sent')).body.toString()).toBe('what was sent');
});
