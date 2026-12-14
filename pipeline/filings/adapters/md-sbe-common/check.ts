// The counts check-full prints for one full local copy of a part of Maryland's list: never a name,
// an office text or any other value of a row. The parse context is the live one of the pipeline's
// home (`loadParseContext`), or a context file written as JSON (`--context-file`) where the home
// holds no expanded offices of the state yet. It reads, and writes nothing.
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { filingKey } from '../../filing-key.ts';
import type { FilingAdapter, ParseContext, ParseResult } from '../../types.ts';

/** The counts check-full prints for one parse. */
export type FullCheck = {
  readonly rows: number;
  readonly errors: number;
  readonly withheld: number;
  readonly placed: number;
  readonly unplaced: number;
  readonly unresolvedElections: number;
  readonly statusLabels: number;
  readonly partyLabels: number;
  readonly invalidRows: number;
  readonly personalRows: number;
};

/** The counts of one parse result of `adapter` against its context. */
export function fullCheck(
  adapter: FilingAdapter,
  result: ParseResult,
  parse: ParseContext,
): FullCheck {
  let invalidRows = 0;
  let personalRows = 0;
  for (const filing of result.rows) {
    const key = filingKey({
      state: adapter.state,
      source: adapter.id,
      electionDate: filing.row.election_date,
      officeText: filing.row.office_text,
      rawName: filing.row.name,
    });
    const parsed = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: adapter.id,
      state: adapter.state,
      election_kind: filing.electionKind,
      office_hint: filing.officeHint,
      raw: filing.row,
    });
    if (!parsed.success) {
      invalidRows += 1;
    } else if (filingRowLooksPersonal(parsed.data)) {
      personalRows += 1;
    }
  }
  const dates = new Set(parse.elections.map((election) => election.date));
  const placed = result.rows.filter((filing) => filing.officeHint !== null).length;
  return {
    rows: result.rows.length,
    errors: result.errors,
    withheld: result.withheld ?? 0,
    placed,
    unplaced: result.rows.length - placed,
    unresolvedElections: result.rows.filter((filing) => !dates.has(filing.row.election_date))
      .length,
    statusLabels: result.statusLabels.length,
    partyLabels: result.partyLabels.length,
    invalidRows,
    personalRows,
  };
}

/** check-full's command line for `adapter`: exit 0 when no row looks personal, 1 when one does, 2 on a usage error. */
export async function checkFullMain(
  adapter: FilingAdapter,
  argv: readonly string[],
): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      in: { type: 'string' },
      context: { type: 'string' },
      'context-file': { type: 'string' },
    },
    strict: true,
  });
  if (values.in === undefined || values.context !== adapter.state) {
    process.stderr.write(
      `usage: check-full.ts --in <local copy> --context ${adapter.state} [--context-file <parse context json>]\n`,
    );
    return 2;
  }
  let parse: ParseContext;
  const file = values['context-file'];
  if (file !== undefined) {
    parse = JSON.parse(readFileSync(file, 'utf8')) as ParseContext;
  } else {
    if (existsSync('.env')) {
      process.loadEnvFile('.env');
    }
    const env = loadEnv();
    const log = createLogger({ service: 'pipeline', level: 'warn' });
    // A dry-run bucket: reading works, and nothing can be written.
    const bucket = createDataBucket(dataBucketConfig(env), { dryRun: true, log });
    const run = createRunContext({ env, now: new Date(), bucket, fetcher: NO_FETCHER, log });
    parse = await loadParseContext(run, adapter.state, run.today);
  }
  const result = adapter.parse(readFileSync(values.in), parse);
  const check = fullCheck(adapter, result, parse);
  const read = check.rows + check.errors;
  process.stdout.write(
    `${JSON.stringify(
      {
        ...check,
        placedShare: check.rows === 0 ? 0 : check.placed / check.rows,
        errorShare: read === 0 ? 0 : check.errors / read,
        contextOffices: parse.offices.length,
      },
      null,
      2,
    )}\n`,
  );
  return check.personalRows === 0 ? 0 : 1;
}
