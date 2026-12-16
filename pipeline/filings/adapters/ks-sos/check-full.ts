// Parses one full local copy of Kansas's stored list body (each table row after its part and
// election) with the live parse context of the pipeline's home and prints counts only: never a name,
// an office text or any other value of a row.
// It reads the stage outputs `loadParseContext` reads and the file it is given, and writes nothing.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/ks-sos/check-full.ts --in <local copy> --context KS
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { mergeFacts } from '../../cross-check.ts';
import { filingKey } from '../../filing-key.ts';
import type { ParseContext, ParseResult } from '../../types.ts';
import { ksSos } from './adapter.ts';
import { ksOfficeParts, ksRuleOf } from './contest-map.ts';

/** The counts check-full prints for one parse. */
export type FullCheck = {
  readonly rows: number;
  readonly errors: number;
  readonly placed: number;
  readonly unplaced: number;
  readonly unresolvedElections: number;
  readonly statusLabels: number;
  readonly partyLabels: number;
  readonly invalidRows: number;
  readonly personalRows: number;
  /** Rows per contest-map rule their office matches, `none` for no rule (placing needs the context's offices). */
  readonly rules: Readonly<Record<string, number>>;
  readonly kinds: Readonly<Record<string, number>>;
  readonly facts: Readonly<Record<string, number>>;
  readonly factConflicts: number;
};

/** The counts of one parse result against its context. */
export function fullCheck(result: ParseResult, parse: ParseContext): FullCheck {
  let invalidRows = 0;
  let personalRows = 0;
  const rules: Record<string, number> = {};
  const kinds: Record<string, number> = {};
  for (const filing of result.rows) {
    const key = filingKey({
      state: 'KS',
      source: 'ks-sos',
      electionDate: filing.row.election_date,
      officeText: filing.row.office_text,
      rawName: filing.row.name,
    });
    const parsed = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: 'ks-sos',
      state: 'KS',
      election_kind: filing.electionKind,
      office_hint: filing.officeHint,
      raw: filing.row,
    });
    if (!parsed.success) {
      invalidRows += 1;
    } else if (filingRowLooksPersonal(parsed.data)) {
      personalRows += 1;
    }
    const rule = ksRuleOf(ksOfficeParts(filing.row.office_text).office)?.rule.id ?? 'none';
    rules[rule] = (rules[rule] ?? 0) + 1;
    kinds[filing.electionKind] = (kinds[filing.electionKind] ?? 0) + 1;
  }
  const dates = new Set(parse.elections.map((election) => election.date));
  const merged = mergeFacts(result.rows.flatMap((filing) => filing.facts));
  const facts: Record<string, number> = {};
  for (const fact of merged.facts) {
    facts[fact.field] = (facts[fact.field] ?? 0) + 1;
  }
  const placed = result.rows.filter((filing) => filing.officeHint !== null).length;
  return {
    rows: result.rows.length,
    errors: result.errors,
    placed,
    unplaced: result.rows.length - placed,
    unresolvedElections: result.rows.filter((filing) => !dates.has(filing.row.election_date))
      .length,
    statusLabels: result.statusLabels.length,
    partyLabels: result.partyLabels.length,
    invalidRows,
    personalRows,
    rules,
    kinds,
    facts,
    factConflicts: merged.conflicts,
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: { in: { type: 'string' }, context: { type: 'string' } },
    strict: true,
  });
  if (values.in === undefined || values.context !== 'KS') {
    process.stderr.write('usage: check-full.ts --in <local copy> --context KS\n');
    return 2;
  }
  if (existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: 'warn' });
  // A dry-run bucket: reading works, and nothing can be written.
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: true, log });
  const run = createRunContext({ env, now: new Date(), bucket, fetcher: NO_FETCHER, log });
  const parse = await loadParseContext(run, 'KS', run.today);
  const result = ksSos.parse(readFileSync(values.in), parse);
  const check = fullCheck(result, parse);
  process.stdout.write(
    `${JSON.stringify({ ...check, placedShare: check.rows === 0 ? 0 : check.placed / check.rows, errorShare: check.rows + check.errors === 0 ? 0 : check.errors / (check.rows + check.errors), contextOffices: parse.offices.length }, null, 2)}\n`,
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
