import { connect, createServer } from 'node:net';
import type { Socket } from 'node:net';

// A TCP proxy between one replica's listener and the test database, so a test can keep exactly
// that listener from reconnecting while the shared Postgres and the other replica run on
// (TEST-harness-ws).

export type ListenProxy = {
  url: string; // databaseUrl with host and port replaced by 127.0.0.1 and the proxy's port
  hold(): void; // destroy every new incoming connection at once
  release(): void; // pipe new connections again
  close(): Promise<void>;
};

const DEFAULT_POSTGRES_PORT = 5432;
const LOOPBACK = '127.0.0.1';

/**
 * Starts a proxy on 127.0.0.1, port 0: each incoming connection opens one upstream connection to
 * the database URL's host and port and pipes both ways; either side closing or erroring destroys
 * the other.
 */
export function startListenProxy(databaseUrl: string): Promise<ListenProxy> {
  const target = new URL(databaseUrl);
  const host = target.hostname;
  const port = target.port === '' ? DEFAULT_POSTGRES_PORT : Number(target.port);
  const sockets = new Set<Socket>();
  let holding = false;

  const track = (socket: Socket): void => {
    sockets.add(socket);
    socket.on('close', () => {
      sockets.delete(socket);
    });
  };

  const server = createServer((incoming) => {
    track(incoming);
    if (holding) {
      incoming.destroy();
      return;
    }
    const upstream = connect({ host, port });
    track(upstream);
    const both = (): void => {
      incoming.destroy();
      upstream.destroy();
    };
    incoming.on('error', both);
    upstream.on('error', both);
    incoming.on('close', both);
    upstream.on('close', both);
    incoming.pipe(upstream);
    upstream.pipe(incoming);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LOOPBACK, () => {
      server.off('error', reject);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('The listen proxy has no port.'));
        return;
      }
      const url = new URL(databaseUrl);
      url.hostname = LOOPBACK;
      url.port = String(address.port);
      resolve({
        url: url.toString(),
        hold() {
          holding = true;
        },
        release() {
          holding = false;
        },
        close: () =>
          new Promise<void>((closed) => {
            server.close(() => {
              closed();
            });
            for (const socket of sockets) {
              socket.destroy();
            }
          }),
      });
    });
  });
}
