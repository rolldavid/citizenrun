// Asks whether the engine is on, for a recurring job that no GitHub timer starts:
//   pnpm -s run engine:on && pnpm run pipeline <command>
// Ends with 0 while the engine is on, and also when nobody can tell; with 3 while it is off.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { loadEnv } from '../env.ts';
import { createDataBucket, dataBucketConfig } from '../lib/bucket.ts';
import { engineAnswer } from './files.ts';

export const ENGINE_OFF_EXIT = 3;

async function main(): Promise<number> {
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: env.LOG_LEVEL });
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: true, log });
  const answer = await engineAnswer(bucket);
  if (answer.on) {
    return 0;
  }
  process.stderr.write(`The data engine is off since ${answer.since.toISOString()}.\n`);
  return ENGINE_OFF_EXIT;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
