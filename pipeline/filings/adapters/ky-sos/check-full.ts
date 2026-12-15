// Parses one full local copy of Kentucky's county clerk filings list (the combined body, or the
// bare export the archiver saves) with the live parse context of the pipeline's home and prints
// counts only, the rows withheld for the Secretary of State's list among them: never a name, an
// office text or any other value of a row (ky-common/check.ts).
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/ky-sos/check-full.ts --in <local copy> --context KY
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runKyCheckFull } from '../ky-common/check.ts';
import { KY_SOS_LIST_URL, kySos } from './adapter.ts';

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  runKyCheckFull(process.argv.slice(2), kySos, KY_SOS_LIST_URL).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.name : 'failed'}\n`);
      process.exitCode = 2;
    },
  );
}
