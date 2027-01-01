import { createPool } from '@citizenrun/db';
import { EnvError } from '@citizenrun/shared';
import { loadEnv } from '../env.ts';
import type { WorkerEnv } from '../env.ts';
import { errorClassOf } from '../jobs/types.ts';
import { createWorkerDb } from '../lib/db.ts';
import { createWorkerKeyLog } from '../lib/key-log.ts';
import { createWorkerBuckets } from '../lib/storage.ts';
import { KEY_LOG_USAGE, keyLogRequestOf, runKeyLogCommand } from './key-log-command.ts';

// The key log for the person on duty, bundled to dist/key-log.js and run inside the worker's container:
//   node apps/worker/dist/key-log.js [--accept-lost-journal | --public-keys]
// It ends with 0, with 1 when it failed or did not accept, and with 2 when it was not asked rightly.

async function main(): Promise<number> {
  const request = keyLogRequestOf(process.argv.slice(2));
  if (request === null) {
    process.stderr.write(`${KEY_LOG_USAGE}\n`);
    return 2;
  }
  let env: WorkerEnv;
  try {
    env = loadEnv();
  } catch (error) {
    // Names only: an EnvError never holds a value.
    const names = error instanceof EnvError ? error.variables.join(', ') : '';
    process.stderr.write(`key-log: the environment is not set up: ${names}\n`);
    return 2;
  }
  const keyLog = createWorkerKeyLog(env);
  if (keyLog === null) {
    process.stderr.write('key-log: the secrets of the key log are not set here.\n');
    return 2;
  }
  const pool = createPool(env.DATABASE_URL, { max: 1, applicationName: 'key-log' });
  const buckets = createWorkerBuckets(env);
  try {
    const isDone = await runKeyLogCommand(
      {
        db: createWorkerDb(pool),
        keyLog,
        backups: buckets.backups,
        print: (line) => {
          process.stdout.write(`${line}\n`);
        },
        complain: (line) => {
          process.stderr.write(`key-log: ${line}\n`);
        },
      },
      request,
    );
    return isDone ? 0 : 1;
  } catch (error) {
    // An error of the database can name a host: the class only.
    process.stderr.write(`key-log: stopped: ${errorClassOf(error)}\n`);
    return 1;
  } finally {
    await pool.end().catch(() => undefined);
    await keyLog.end().catch(() => undefined);
    for (const bucket of Object.values(buckets)) {
      bucket.client.destroy();
    }
  }
}

process.exitCode = await main();
