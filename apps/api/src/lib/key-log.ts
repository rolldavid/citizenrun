import { createPool } from '@citizenrun/db';
import { KeyLog, NameSecret } from '@citizenrun/key-log';
import type { ApiEnv } from '../env.ts';

const STATEMENT_TIMEOUT_MS = 2000;

/** One for proofs, and one for the routes anybody may ask without an account. */
export const KEY_LOG_CONNECTIONS = 2;

export type ApiKeyLog = {
  /** For the proofs that people's devices need. */
  log: KeyLog;
  /** The same for everybody else: however much they ask, no proof waits behind them. */
  open: KeyLog;
  end(): Promise<void>;
};

/**
 * The key log as the API reads it, or null without its secret. The API holds no key that signs, and its
 * account may only read there. Opens no connection itself; those it uses come out of the API's own
 * (createApiPool).
 */
export function createApiKeyLog({ keyLog }: Pick<ApiEnv, 'keyLog'>): ApiKeyLog | null {
  if (keyLog === null) {
    return null;
  }
  const names = new NameSecret(keyLog.nameSecret);
  const pools = ['api-key-log', 'api-key-log-open'].map((applicationName) =>
    createPool(keyLog.databaseUrl, {
      ...{ max: 1, applicationName },
      statementTimeoutMs: STATEMENT_TIMEOUT_MS,
    }),
  );
  const [log, open] = pools.map((pool) => new KeyLog({ pool, names }));
  if (log === undefined || open === undefined) {
    throw new TypeError('The key log has two readers.');
  }
  return {
    log,
    open,
    end: async () => {
      await Promise.all(pools.map((pool) => pool.end()));
    },
  };
}
