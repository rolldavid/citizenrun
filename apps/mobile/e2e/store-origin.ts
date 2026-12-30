/** The port of this machine on which scripts/e2e-stack.ts passes on to an object store under another name. */
export const STORE_FORWARD_PORT = 8334;

const THIS_MACHINE: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);
const DEFAULT_STORE_ENDPOINT = 'http://localhost:8333';

/**
 * The object store as the seeded stack's API, worker and pages reach it. The app opens an address of
 * a store only over https, or on this machine (D-536), so a store that a job's container reaches by
 * another name over http is reached through the stack's own port.
 */
export function storeOrigin(endpoint: string | undefined): string {
  const url = new URL(
    endpoint === undefined || endpoint === '' ? DEFAULT_STORE_ENDPOINT : endpoint,
  );
  return url.protocol === 'https:' || THIS_MACHINE.has(url.hostname)
    ? url.origin
    : `http://localhost:${String(STORE_FORWARD_PORT)}`;
}
