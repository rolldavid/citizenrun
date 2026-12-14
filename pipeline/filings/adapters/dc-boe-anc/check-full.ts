// Parses one full local copy of the District's ANC list (the combined body the adapter stores, or the
// list's PDF, whose text layer it reads first) with the live parse context of the pipeline's home and
// prints counts only: never a name, a district or any other value of a row. It reads the stage
// outputs `loadParseContext` reads and the file it is given, and writes nothing.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/dc-boe-anc/check-full.ts --in <local copy> --context DC
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkFullMain } from '../dc-boe-general/check-full.ts';
import { DC_BOE_ANC_LIST, dcBoeAnc } from './adapter.ts';

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  checkFullMain(process.argv.slice(2), dcBoeAnc, DC_BOE_ANC_LIST).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.name : 'failed'}\n`);
      process.exitCode = 2;
    },
  );
}
