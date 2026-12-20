// Check a single local HTML. Use --fixture-context for an offline 2026 replay.
// Only counts leave this command, including on malformed input.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { createRunContext, NO_FETCHER } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { filingKey } from '../../filing-key.ts';
import type { FilingAdapter, ParseContext } from '../../types.ts';
import { deElectionsGeneral, deElectionsPrimary, deElectionsSchoolBoard } from './adapter.ts';

export function fullCheck(adapter: FilingAdapter, bytes: Uint8Array, ctx: ParseContext) {
  const { rows, errors, statusLabels, partyLabels } = adapter.parse(bytes, ctx);
  let personalRows = 0;
  let invalidRows = 0;
  let placed = 0;
  let unresolvedElections = 0;
  for (const { row, electionKind, officeHint } of rows) {
    if (officeHint !== null) placed++;
    if (
      !ctx.elections.some(
        (e) =>
          e.officeSlug === officeHint &&
          e.date === row.election_date &&
          e.kind === electionKind &&
          e.party === (electionKind === 'primary' ? row.party : null),
      )
    )
      unresolvedElections++;
    const key = filingKey({
      source: adapter.id,
      state: 'DE',
      electionDate: row.election_date,
      officeText: row.office_text,
      rawName: row.name,
    });
    const filing = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: adapter.id,
      state: 'DE',
      election_kind: electionKind,
      office_hint: officeHint,
      raw: row,
    });
    if (!filing.success) invalidRows++;
    else if (filingRowLooksPersonal(filing.data)) personalRows++;
  }
  return {
    rows: rows.length,
    errors,
    placed,
    unplaced: rows.length - placed,
    unresolvedElections,
    statusLabels: statusLabels.length,
    partyLabels: partyLabels.length,
    invalidRows,
    personalRows,
  };
}

async function context(offline: boolean) {
  if (offline) return (await import('./__fixtures__/zz-parse-context.fixtures.ts')).deParseContext;
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: 'warn' });
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: true, log });
  const run = createRunContext({ env, log, bucket, now: new Date(), fetcher: NO_FETCHER });
  return loadParseContext(run, 'DE', run.today);
}

async function main() {
  const { values } = parseArgs({
    options: {
      in: { type: 'string' },
      source: { type: 'string', default: deElectionsGeneral.id },
      'fixture-context': { type: 'boolean', default: false },
    },
  });
  const adapter = [deElectionsGeneral, deElectionsPrimary, deElectionsSchoolBoard].find(
    (a) => a.id === values.source,
  );
  if (!adapter || !values.in) {
    process.stderr.write('usage: check-full.ts --in <html> --source <id> [--fixture-context]\n');
    return 2;
  }
  const counts = fullCheck(
    adapter,
    readFileSync(values.in),
    await context(values['fixture-context']),
  );
  process.stdout.write(JSON.stringify(counts) + '\n');
  return counts.rows > 0 &&
    counts.errors * 100 <= counts.rows + counts.errors &&
    counts.personalRows === 0 &&
    counts.invalidRows === 0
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
      process.stderr.write('Delaware filing check failed\n');
      process.exitCode = 2;
    },
  );
}
