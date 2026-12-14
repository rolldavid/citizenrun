// Parses one full local copy of the statewide part of Maryland's list and prints counts only: never
// a name, an office text or any other value of a row.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/md-sbe-statewide/check-full.ts --in <local copy> --context MD [--context-file <json>]
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkFullMain } from '../md-sbe-common/check.ts';
import { mdSbeStatewide } from './adapter.ts';

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  checkFullMain(mdSbeStatewide, process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.name : 'failed'}\n`);
      process.exitCode = 2;
    },
  );
}
