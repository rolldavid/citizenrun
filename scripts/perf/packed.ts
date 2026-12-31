// The stack on this machine as a visitor of staging meets it: the edge in front of staging packs what the
// API sends unpacked, and the API on this machine has none. This stands between a browser and the stack
// and packs the same way, so that a slow network carries as many bytes. Importing this file starts nothing.
import { createServer, request as ask } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createGzip } from 'node:zlib';

/** The edge leaves a shorter answer as it is; one of an unknown length it packs. */
export const PACK_FROM_BYTES = 1_000;

export type Packed = {
  port: number;
  close: () => Promise<void>;
};

/** An answer worth packing for this caller, which nothing has packed yet. */
function isToPack(asked: IncomingMessage, answer: IncomingMessage): boolean {
  const { 'content-encoding': packed, 'content-type': type = '' } = answer.headers;
  return (
    asked.method !== 'HEAD' &&
    ![204, 304].includes(answer.statusCode ?? 0) &&
    packed === undefined &&
    Number(answer.headers['content-length'] ?? PACK_FROM_BYTES) >= PACK_FROM_BYTES &&
    /^(application\/json|text\/html)\b/.test(type) &&
    /\bgzip\b/.test(asked.headers['accept-encoding'] ?? '')
  );
}

function pass(asked: IncomingMessage, answer: IncomingMessage, out: ServerResponse): void {
  const headers = { ...answer.headers };
  if (!isToPack(asked, answer)) {
    out.writeHead(answer.statusCode ?? 502, headers);
    answer.pipe(out);
    return;
  }
  delete headers['content-length'];
  const vary = [headers.vary, 'Accept-Encoding'].filter((each) => each !== undefined).join(', ');
  out.writeHead(answer.statusCode ?? 502, { ...headers, 'content-encoding': 'gzip', vary });
  answer.pipe(createGzip()).pipe(out);
}

/** Starts it on a free port, in front of what answers on this machine at the given one. */
export async function startPacked(targetPort: number): Promise<Packed> {
  const server = createServer((asked, out) => {
    const onward = ask(
      {
        host: 'localhost',
        port: targetPort,
        method: asked.method,
        path: asked.url,
        headers: asked.headers,
      },
      (answer) => {
        pass(asked, answer, out);
      },
    );
    onward.on('error', () => out.destroy());
    out.on('close', () => onward.destroy());
    asked.pipe(onward);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}
