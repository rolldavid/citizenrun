import { createPool } from '@citizenrun/db';
import { EnvError } from '@citizenrun/shared';
import { loadEnv } from '../env.ts';
import type { WorkerEnv } from '../env.ts';
import { errorClassOf } from '../jobs/types.ts';
import { createWorkerDb } from '../lib/db.ts';
import { createWorkerBuckets } from '../lib/storage.ts';
import { countExportFiles } from './count.ts';

// The operator's count of the files of data exports, bundled to dist/export-files.js and run inside
// the worker's container: node apps/worker/dist/export-files.js. It writes one line of JSON, numbers
// and ages only, and changes nothing: the database is read in a read-only session and the store is
// only listed. It ends with 0, or with 1 when it could not finish and 2 when it is not set up.

const APPLICATION_NAME = 'export-files';

async function run(env: WorkerEnv): Promise<number> {
  const pool = createPool(env.DATABASE_URL, { max: 1, applicationName: APPLICATION_NAME });
  const buckets = createWorkerBuckets(env);
  try {
    // One connection: the setting holds for every read of the run.
    await pool.query('set default_transaction_read_only = on');
    const counts = await countExportFiles({
      db: createWorkerDb(pool),
      media: buckets.media,
      now: new Date(),
    });
    process.stdout.write(`${JSON.stringify(counts)}\n`);
    return 0;
  } catch (error) {
    // An error of the store or the database can name a key or a host: the class only.
    process.stderr.write(`export-files: ${errorClassOf(error)}\n`);
    return 1;
  } finally {
    await pool.end().catch(() => undefined);
    for (const bucket of Object.values(buckets)) {
      bucket.client.destroy();
    }
  }
}

async function main(): Promise<number> {
  let env: WorkerEnv;
  try {
    env = loadEnv();
  } catch (error) {
    // Names only: an EnvError never holds a value.
    const names = error instanceof EnvError ? error.variables.join(', ') : '';
    process.stderr.write(`export-files: the environment is not set up: ${names}\n`);
    return 2;
  }
  return run(env);
}

process.exitCode = await main();
