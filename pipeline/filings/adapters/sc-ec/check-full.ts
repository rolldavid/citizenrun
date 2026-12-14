// Parses one full local copy of South Carolina's stored list body (each election, then its table's
// columns) with the live parse context of the pipeline's home, or with the adapter tests' fixture
// context (`--fixture-context`), and prints counts only: never a name, an office text or any other
// value of a row. It reads the stage outputs `loadParseContext` reads and the file it is given, and
// writes nothing.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/sc-ec/check-full.ts --in <local copy> --context SC [--fixture-context]
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { filingKey } from '../../filing-key.ts';
import type { ParseContext, ParseResult } from '../../types.ts';
import { SC_EC_SOURCE_ID, SC_STATE, scEc } from './adapter.ts';
import { scOfficeOfRow, scRuleOf } from './contest-map.ts';
import { scParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';

/** The counts check-full prints for one parse. */
export type FullCheck = {
  readonly rows: number;
  readonly errors: number;
  readonly ruleMatched: number;
  readonly placed: number;
  readonly unplaced: number;
  readonly unresolvedElections: number;
  readonly statusLabels: number;
  readonly partyLabels: number;
  readonly invalidRows: number;
  readonly personalRows: number;
};

/** The counts of one parse result against its context. */
export function fullCheck(result: ParseResult, parse: ParseContext): FullCheck {
  let invalidRows = 0;
  let personalRows = 0;
  for (const filing of result.rows) {
    const key = filingKey({
      state: SC_STATE,
      source: SC_EC_SOURCE_ID,
      electionDate: filing.row.election_date,
      officeText: filing.row.office_text,
      rawName: filing.row.name,
    });
    const parsed = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: SC_EC_SOURCE_ID,
      state: SC_STATE,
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
    ruleMatched: result.rows.filter((filing) => scRuleOf(scOfficeOfRow(filing.row)) !== null)
      .length,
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

async function liveContext(): Promise<ParseContext> {
  if (existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: 'warn' });
  // A dry-run bucket: reading works, and nothing can be written.
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: true, log });
  const run = createRunContext({ env, now: new Date(), bucket, fetcher: NO_FETCHER, log });
  return loadParseContext(run, SC_STATE, run.today);
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      in: { type: 'string' },
      context: { type: 'string' },
      'fixture-context': { type: 'boolean' },
    },
    strict: true,
  });
  if (values.in === undefined || values.context !== SC_STATE) {
    process.stderr.write(
      'usage: check-full.ts --in <local copy> --context SC [--fixture-context]\n',
    );
    return 2;
  }
  const parse = values['fixture-context'] === true ? scParseContext : await liveContext();
  const result = scEc.parse(readFileSync(values.in), parse);
  const check = fullCheck(result, parse);
  const share = (n: number, d: number): number => (d === 0 ? 0 : n / d);
  process.stdout.write(
    `${JSON.stringify(
      {
        ...check,
        ruleMatchedShare: share(check.ruleMatched, check.rows),
        placedShare: share(check.placed, check.rows),
        errorShare: share(check.errors, check.rows + check.errors),
        contextOffices: parse.offices.length,
      },
      null,
      2,
    )}\n`,
  );
  return check.personalRows === 0 ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.name : 'failed'}\n`);
      process.exitCode = 2;
    },
  );
}
