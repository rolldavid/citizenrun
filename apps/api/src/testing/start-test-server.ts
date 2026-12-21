import type { Socket } from 'node:net';
import { serve } from '@hono/node-server';
import type { OpenAPIHono } from '@hono/zod-openapi';
import { createWsServer, serveWebSocket } from '../realtime/ws-route.ts';
import type { ApiEnv as RouterEnv } from '../router.ts';

export type TestServer = { url: string; close(): Promise<void> };

/**
 * Serves `app` on 127.0.0.1, port 0, with `@hono/node-server` and the process's ws server
 * (TEST-harness-ws), for the tests that need a real socket. `close()` ends every connection still
 * open, upgraded ones included, and resolves once the server has closed.
 */
export function startTestServer(app: OpenAPIHono<RouterEnv>): Promise<TestServer> {
  return new Promise((resolve, reject) => {
    const connections = new Set<Socket>();
    const server = serve(
      {
        fetch: app.fetch,
        hostname: '127.0.0.1',
        port: 0,
        websocket: serveWebSocket(createWsServer()),
      },
      (info) => {
        server.off('error', reject);
        resolve({
          url: `http://127.0.0.1:${String(info.port)}`,
          close: () =>
            new Promise<void>((closed) => {
              server.close(() => {
                closed();
              });
              for (const socket of connections) {
                socket.destroy();
              }
            }),
        });
      },
    );
    server.on('connection', (socket: Socket) => {
      connections.add(socket);
      socket.on('close', () => {
        connections.delete(socket);
      });
    });
    server.once('error', reject);
  });
}
