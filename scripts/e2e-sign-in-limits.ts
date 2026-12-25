// The seeded stack's sign-in limits, cleared for a phone flow: a browser journey names its own client
// address in a header, and the phone app cannot, so every flow of a run signs in from one address and
// together they pass the limits of one address and of one email. A flow asks for a clean start before
// it signs in. Served on this machine only, by the seeded stack only.
// Importing this file starts nothing.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type SignInLimitsServer = { origin: string; close(): Promise<void> };

/** The port the flows' scripts reach on this machine. */
export const SIGN_IN_LIMITS_PORT = 8091;
export const SIGN_IN_LIMITS_PATH = '/sign-in-limits/clear';

/** The code sends of an email, of an address and of its network, and the sign-ups of an address; no other limit. */
export const CLEAR_SIGN_IN_LIMITS_SQL = `
  delete from rate_limits
  where key like 'em:%:code:1h' or key like 'ip:%:auth_code:1h'
    or key like 'ip:%:auth_code:1d'
    or key like 'ip:%:network_auth_code:1h' or key like 'ip:%:network_auth_code:1d'
    or key like 'ip:%:signup:1d'`;

/** Serves POST /sign-in-limits/clear on 127.0.0.1:<port>: 204 once `clear` has run, 500 when it fails. */
export function startSignInLimitsServer(options: {
  port: number;
  clear: () => Promise<unknown>;
}): Promise<SignInLimitsServer> {
  const server = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== SIGN_IN_LIMITS_PATH) {
      response.writeHead(404).end();
      return;
    }
    options.clear().then(
      () => response.writeHead(204).end(),
      () => response.writeHead(500).end(),
    );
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
