import { createPool } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { allowReading, beginLog, migrateLog, NameSecret, StateSigner } from '@citizenrun/key-log';
import type { LogPool, LogWriter, StateKey } from '@citizenrun/key-log';
import type { WorkerEnv } from '../env.ts';
import { createLogSource } from './key-log-source.ts';
import { createLogStore } from './key-log-store.ts';
import type { Bucket } from './storage.ts';

/** The role of whoever only reads the log's database: the API (contracts/09 section 5.4). */
export const KEY_LOG_READER = 'keylog_reader';

/** The key log of this process: its own database and its two secrets. */
export type WorkerKeyLog = {
  pool: LogPool;
  names: NameSecret;
  signer: StateSigner;
  /** What signed before it. */
  olderSigners?: readonly StateKey[];
  end(): Promise<void>;
};

/**
 * The key log as the environment describes it, or null without one. Opens no connection itself. Its one
 * connection comes out of the worker's own (createWorkerPool), so that the total stays what it was.
 */
export function createWorkerKeyLog({ keyLog }: Pick<WorkerEnv, 'keyLog'>): WorkerKeyLog | null {
  if (keyLog === null) {
    return null;
  }
  const pool = createPool(keyLog.databaseUrl, { max: 1, applicationName: 'worker-key-log' });
  return {
    pool,
    names: new NameSecret(keyLog.nameSecret),
    signer: new StateSigner(keyLog.signingKey),
    olderSigners: keyLog.olderSigners,
    end: () => pool.end(),
  };
}

const opened = new WeakSet<WorkerKeyLog>();

/** The log, ready to be written to: its tables, its first state and the right to read it, once a process. */
export async function openKeyLog(
  log: WorkerKeyLog,
  { db, backups, now }: { db: Db; backups: Bucket; now: () => Date },
): Promise<LogWriter> {
  const { pool, names, signer, olderSigners = [] } = log;
  const writer: LogWriter = {
    ...{ pool, names, signer, olderSigners },
    store: createLogStore(backups),
    source: createLogSource(db),
    now: () => Math.floor(now().getTime() / 1000),
  };
  if (!opened.has(log)) {
    await migrateLog(pool);
    await beginLog(writer);
    // The role is there only where the script for the database made it.
    if (await hasRole(pool, KEY_LOG_READER)) {
      await allowReading(pool, KEY_LOG_READER);
    }
    opened.add(log);
  }
  return writer;
}

async function hasRole(pool: LogPool, role: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    const { rows } = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
    return rows.length > 0;
  } finally {
    client.release();
  }
}
