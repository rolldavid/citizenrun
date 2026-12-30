import { createPool } from '@citizenrun/db';
import { EnvError } from '@citizenrun/shared';
import { loadEnv } from '../env.ts';
import type { WorkerEnv } from '../env.ts';
import { errorClassOf } from '../jobs/types.ts';
import { createWorkerDb } from '../lib/db.ts';
import { requestOf } from './env.ts';
import { OpenChatsError, closeChats, openChats } from './open-chats.ts';

// Opens the chats of staging, bundled to dist/open-chats.js and run inside the worker's container:
//   node apps/worker/dist/open-chats.js --environment staging [--close]
// It prints what each switch was and is, and numbers only. A second run changes nothing. It ends with
// 0, with 1 when it could not finish (run it again) and 2 when it was refused.

const APPLICATION_NAME = 'open-chats';

async function main(): Promise<number> {
  const request = requestOf(process.argv.slice(2));
  if (request === null) {
    process.stderr.write(
      'open-chats: refused. Usage, on staging only: open-chats --environment staging [--close]\n',
    );
    return 2;
  }
  let env: WorkerEnv;
  try {
    env = loadEnv();
  } catch (error) {
    // Names only: an EnvError never holds a value.
    const names = error instanceof EnvError ? error.variables.join(', ') : '';
    process.stderr.write(`open-chats: the environment is not set up: ${names}\n`);
    return 2;
  }
  const pool = createPool(env.DATABASE_URL, { max: 1, applicationName: APPLICATION_NAME });
  const deps = {
    db: createWorkerDb(pool),
    now: () => new Date(),
    print: (line: string) => {
      process.stdout.write(`${line}\n`);
    },
  };
  try {
    await (request === 'open' ? openChats(deps) : closeChats(deps));
    return 0;
  } catch (error) {
    // An error of the database can name a host: the class only.
    const reason = error instanceof OpenChatsError ? error.message : errorClassOf(error);
    process.stderr.write(`open-chats: stopped: ${reason}\n`);
    return 1;
  } finally {
    await pool.end().catch(() => undefined);
  }
}

process.exitCode = await main();
