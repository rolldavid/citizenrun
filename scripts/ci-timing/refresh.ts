// Refreshes durations.json from the records of green runs (D-1038):
//   node scripts/ci-timing/refresh.ts --dir <downloaded ci-timing artifacts>
// Every file that ran takes its least measured duration; when plans of both suites are present, files
// neither suite discovers any more are dropped. The result is reviewed and committed by hand.
import { realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readDocuments } from './aggregate.ts';
import { DURATIONS_FILE, durationsText, mergeDurations, readDurationTable } from './durations.ts';
import { isPlanRecord, isResultRecord } from './records.ts';

function main(argv: readonly string[]): number {
  const at = argv.indexOf('--dir');
  const dir = at < 0 ? undefined : argv[at + 1];
  if (dir === undefined || dir === '') {
    console.error('usage: node scripts/ci-timing/refresh.ts --dir <records>');
    return 2;
  }
  const documents = readDocuments(dir);
  const results = documents.filter(isResultRecord).filter((result) => result.reason === 'passed');
  const plans = documents.filter(isPlanRecord);
  const suites = new Set(plans.map((plan) => plan.suite));
  const discovered =
    suites.has('unit') && suites.has('integration')
      ? new Set(plans.flatMap((plan) => plan.discovery))
      : null;
  const before = readDurationTable();
  const merged = mergeDurations(before, results, discovered);
  writeFileSync(DURATIONS_FILE, durationsText(merged));
  console.log(
    `refresh: ${String(Object.keys(merged).length)} files (was ${String(Object.keys(before).length)}) from ${String(results.length)} results`,
  );
  return 0;
}

const invoked = process.argv[1];
if (invoked !== undefined && realpathSync(invoked) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
