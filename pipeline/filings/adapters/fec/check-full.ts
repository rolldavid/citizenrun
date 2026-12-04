// Parses one full local copy of the FEC all-candidates file (the text member of weball<yy>.zip) with a
// national parse context built from the pipeline home's stage outputs and prints counts only: never a
// name or any other value of a row. It reads the stage outputs `loadParseContext` reads and the file it
// is given, and writes nothing.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/fec/check-full.ts --in <local copy> --context US
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../../../lib/runner.ts';
import { PIPELINE_STATES } from '../../../lib/states.ts';
import { loadParseContext } from '../../context.ts';
import { filingKey } from '../../filing-key.ts';
import type { ParseContext, ParseResult } from '../../types.ts';
import { FEC_SOURCE_ID, fecAdapter, parseCycle } from './adapter.ts';
import { FEC_PARTY_CODES } from './status-map.ts';

/** The counts check-full prints for one parse. */
export type FecFullCheck = {
  readonly cycle: number;
  readonly rows: number;
  readonly errors: number;
  readonly placed: number;
  readonly unplaced: number;
  readonly primaries: number;
  readonly generals: number;
  readonly unlistedPartyCodes: number;
  readonly invalidRows: number;
  readonly personalRows: number;
  readonly rowsByState: Readonly<Record<string, number>>;
};

/** The counts of one parse result against its context. */
export function fecFullCheck(result: ParseResult, parse: ParseContext): FecFullCheck {
  let invalidRows = 0;
  let personalRows = 0;
  const rowsByState: Record<string, number> = {};
  for (const filing of result.rows) {
    const state = filing.row.jurisdiction_text ?? '';
    rowsByState[state] = (rowsByState[state] ?? 0) + 1;
    let key: string;
    try {
      key = filingKey({
        state,
        source: FEC_SOURCE_ID,
        electionDate: filing.row.election_date,
        officeText: filing.row.office_text,
        rawName: filing.row.name,
      });
    } catch {
      invalidRows += 1;
      continue;
    }
    const parsed = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: FEC_SOURCE_ID,
      state,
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
  const placed = result.rows.filter((filing) => filing.officeHint !== null).length;
  return {
    cycle: parseCycle(parse),
    rows: result.rows.length,
    errors: result.errors,
    placed,
    unplaced: result.rows.length - placed,
    primaries: result.rows.filter((filing) => filing.electionKind === 'primary').length,
    generals: result.rows.filter((filing) => filing.electionKind === 'general').length,
    unlistedPartyCodes: result.partyLabels.filter((code) => !Object.hasOwn(FEC_PARTY_CODES, code))
      .length,
    invalidRows,
    personalRows,
    rowsByState: Object.fromEntries(
      Object.entries(rowsByState).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
  };
}

/** Every state's context merged into one national context (`state` 'US'). */
function nationalContext(
  contexts: readonly ParseContext[],
  today: string,
  checkedAt: string,
): ParseContext {
  return {
    state: 'US',
    today,
    checkedAt,
    jurisdictions: contexts.flatMap((context) => context.jurisdictions),
    districts: contexts.flatMap((context) => context.districts),
    offices: contexts.flatMap((context) => context.offices),
    elections: contexts.flatMap((context) => context.elections),
    tracks: contexts.flatMap((context) => context.tracks),
    officeholders: contexts.flatMap((context) => context.officeholders),
  };
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: { in: { type: 'string' }, context: { type: 'string' } },
    strict: true,
  });
  if (values.in === undefined || values.context !== 'US') {
    process.stderr.write('usage: check-full.ts --in <local copy> --context US\n');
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
  const contexts: ParseContext[] = [];
  for (const state of PIPELINE_STATES) {
    contexts.push(await loadParseContext(run, state.code, run.today));
  }
  const parse = nationalContext(contexts, run.today, run.now.toISOString());
  const result = fecAdapter.parse(readFileSync(values.in), parse);
  const check = fecFullCheck(result, parse);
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
