// Writes the twins into every workflow the engine's switch covers (twins.ts).
//   pnpm run engine:twins
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { repoRoot } from '../lib/paths.ts';
import { withTwins } from './twins.ts';
import { readEngineWorkflows } from './workflows.ts';

const { workflows } = await readEngineWorkflows(repoRoot());
let written = 0;
for (const { file } of workflows) {
  const path = join(repoRoot(), '.github', 'workflows', file);
  const text = await readFile(path, 'utf8');
  const twinned = withTwins(text, file);
  if (twinned !== text) {
    await writeFile(path, twinned);
    written += 1;
    process.stdout.write(`${file}\n`);
  }
}
process.stdout.write(`${String(written)} of ${String(workflows.length)} workflows changed\n`);
