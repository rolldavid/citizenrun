// The object store on this machine's own name: a job's container reaches it under the name of a
// service, and a browser there would be given addresses that the app rightly does not open (D-536).
// Every byte is passed on as it came, so the host an address is signed for is the one that is sent.
// Importing this file starts nothing.
import { connect, createServer } from 'node:net';
import type { Server, Socket } from 'node:net';

export type StoreForward = { close(): Promise<void> };

/** What `localhost` can mean. A container may have no IPv6, and then the first is enough. */
const ADDRESSES = ['127.0.0.1', '::1'] as const;
const NO_SUCH_ADDRESS: ReadonlySet<string> = new Set(['EADDRNOTAVAIL', 'EAFNOSUPPORT']);

function listen(server: Server, port: number, address: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, address, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

function stopListening(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

/** Passes each connection to <port> on this machine on to the store at `to`, until it is closed. */
export async function startStoreForward(options: {
  to: string;
  port: number;
}): Promise<StoreForward> {
  const target = new URL(options.to);
  const targetPort = target.port === '' ? 80 : Number(target.port);
  const open = new Set<Socket>();
  const servers: Server[] = [];

  const hold = (socket: Socket, other: Socket): void => {
    open.add(socket);
    // A side that breaks off is closed next, and takes the other with it.
    socket.on('error', () => undefined);
    socket.on('close', () => {
      open.delete(socket);
      other.destroy();
    });
  };
  const close = async (): Promise<void> => {
    const closed = servers.map(stopListening);
    for (const socket of open) {
      socket.destroy();
    }
    await Promise.all(closed);
  };

  for (const address of ADDRESSES) {
    const server = createServer((near) => {
      const far = connect(targetPort, target.hostname);
      hold(near, far);
      hold(far, near);
      near.pipe(far);
      far.pipe(near);
    });
    try {
      await listen(server, options.port, address);
      servers.push(server);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (servers.length === 0 || !NO_SUCH_ADDRESS.has(code)) {
        await close();
        throw error;
      }
    }
  }
  return { close };
}
