import { createPool } from '@citizenrun/db';
import { KeyLog, NameSecret } from '@citizenrun/key-log';
import type { ApiEnv } from '../env.ts';

const STATEMENT_TIMEOUT_MS = 2000;

/**
 * The key log as the API reads it, or null without its secret. The API holds no key that signs, and its
 * account may only read there. Opens no connection itself; the one it uses comes out of the API's own
 * (createApiPool).
 */
export function createApiKeyLog({
  keyLog,
}: Pick<ApiEnv, 'keyLog'>): { log: KeyLog; end(): Promise<void> } | null {
  if (keyLog === null) {
    return null;
  }
  const pool = createPool(keyLog.databaseUrl, {
    max: 1,
    applicationName: 'api-key-log',
    statementTimeoutMs: STATEMENT_TIMEOUT_MS,
  });
  const log = new KeyLog({ pool, names: new NameSecret(keyLog.nameSecret) });
  return { log, end: () => pool.end() };
}
