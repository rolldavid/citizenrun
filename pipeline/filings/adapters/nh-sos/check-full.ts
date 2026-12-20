// Read a combined text layer and print aggregate counts only.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { createRunContext, NO_FETCHER } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { filingKey } from '../../filing-key.ts';
import type { ParseContext } from '../../types.ts';
import { nhSos } from './adapter.ts';

export function fullCheck(bytes: Uint8Array, ctx: ParseContext) {
  const { rows, errors, partyLabels } = nhSos.parse(bytes, ctx);
  let invalidRows = 0;
  let personalRows = 0;
  let placed = 0;
  const statuses = new Set<string>();
  for (const { row, electionKind, officeHint } of rows) {
    statuses.add(row.status);
    if (officeHint !== null) placed++;
    const key = filingKey({
      state: nhSos.state,
      source: nhSos.id,
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const filing = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: nhSos.id,
      state: nhSos.state,
      election_kind: electionKind,
      office_hint: officeHint,
      raw: row,
    });
    if (!filing.success) invalidRows++;
    else if (filingRowLooksPersonal(filing.data)) personalRows++;
  }
  // A hint requires exactly one compatible contest.
  return {
    rows: rows.length,
    errors,
    placed,
    unplaced: rows.length - placed,
    unresolvedElections: rows.length - placed,
    statusLabels: statuses.size,
    partyLabels: partyLabels.length,
    invalidRows,
    personalRows,
  };
}

async function context(offline: boolean) {
  if (offline) return (await import('./__fixtures__/zz-parse-context.fixtures.ts')).nhParseContext;
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: 'warn' });
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: true, log });
  const run = createRunContext({ env, log, bucket, now: new Date(), fetcher: NO_FETCHER });
  return loadParseContext(run, nhSos.state, run.today);
}

async function main() {
  const { values } = parseArgs({
    options: {
      in: { type: 'string' },
      context: { type: 'string' },
      'fixture-context': { type: 'boolean', default: false },
    },
  });
  if (!values.in || (values.context !== undefined && values.context !== nhSos.state)) {
    process.stderr.write(
      'usage: check-full.ts --in <combined text layer> [--context NH | --fixture-context]\n',
    );
    return 2;
  }
  const counts = fullCheck(readFileSync(values.in), await context(values['fixture-context']));
  process.stdout.write(JSON.stringify(counts) + '\n');
  return counts.rows > 0 &&
    counts.errors * 100 <= counts.rows + counts.errors &&
    counts.invalidRows === 0 &&
    counts.personalRows === 0
    ? 0
    : 1;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.stderr.write('New Hampshire filing check failed\n');
      process.exitCode = 2;
    },
  );
}
