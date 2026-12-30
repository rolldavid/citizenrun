// @vitest-environment node
import { createServer as createHttpServer } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import { connect, createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { STORE_FORWARD_PORT, storeOrigin } from '../apps/mobile/e2e/store-origin.ts';
import { startStoreForward } from './e2e-store-forward.ts';
import type { StoreForward } from './e2e-store-forward.ts';

const HERE = '127.0.0.1';
const ending: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const end of ending.splice(0).reverse()) await end();
});

async function portOf(server: Server | ReturnType<typeof createServer>): Promise<number> {
  await new Promise<void>((resolve) => {
    server.listen(0, HERE, resolve);
  });
  return (server.address() as AddressInfo).port;
}

/** A port nobody listens on at this moment. */
async function freePort(): Promise<number> {
  const server = createServer();
  const port = await portOf(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A store that answers with what it was sent. */
async function storeWith(seen: IncomingHttpHeaders[]): Promise<string> {
  const server = createHttpServer((request, response) => {
    seen.push(request.headers);
    request.pipe(response);
  });
  const port = await portOf(server);
  ending.push(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return `http://${HERE}:${String(port)}`;
}

async function forwardTo(to: string): Promise<{ forward: StoreForward; port: number }> {
  const port = await freePort();
  const forward = await startStoreForward({ to, port });
  ending.push(() => forward.close());
  return { forward, port };
}

describe('the address of the store', () => {
  it('stays as it is on this machine and over https', () => {
    expect(storeOrigin(undefined)).toBe('http://localhost:8333');
    expect(storeOrigin('')).toBe('http://localhost:8333');
    expect(storeOrigin('http://127.0.0.1:9000/')).toBe('http://127.0.0.1:9000');
    expect(storeOrigin('https://store.example.test')).toBe('https://store.example.test');
  });

  it("is the stack's own port for a store under another name", () => {
    const own = `http://localhost:${String(STORE_FORWARD_PORT)}`;
    expect(storeOrigin('http://seaweedfs:8333')).toBe(own);
    expect(storeOrigin('http://host.docker.internal:8333')).toBe(own);
  });
});

describe('the forward', () => {
  it('passes on what is sent, with the host it was sent to', async () => {
    const seen: IncomingHttpHeaders[] = [];
    const { port } = await forwardTo(await storeWith(seen));
    const body = 'a file '.repeat(200_000);
    const answer = await fetch(`http://localhost:${String(port)}/bucket/key`, {
      method: 'PUT',
      body,
    });
    expect(await answer.text()).toBe(body);
    expect(seen.map(({ host }) => host)).toEqual([`localhost:${String(port)}`]);
  });

  it('ends a connection when the store cannot be reached, and stays there', async () => {
    const { port } = await forwardTo(`http://${HERE}:${String(await freePort())}`);
    for (const turn of [1, 2]) {
      await expect(fetch(`http://localhost:${String(port)}/`), String(turn)).rejects.toThrow();
    }
  });

  it('is gone once it is closed, with the connections it held', async () => {
    const { forward, port } = await forwardTo(await storeWith([]));
    const held = connect(port, HERE);
    held.on('error', () => undefined);
    const ended = new Promise((resolve) => held.once('close', resolve));
    await new Promise<void>((resolve) => held.once('connect', resolve));
    await forward.close();
    await ended;
    await expect(fetch(`http://localhost:${String(port)}/`)).rejects.toThrow();
  });

  it('says so when its port is taken', async () => {
    const { port } = await forwardTo(await storeWith([]));
    await expect(startStoreForward({ to: 'http://seaweedfs:8333', port })).rejects.toThrow(
      /EADDRINUSE/,
    );
  });
});
