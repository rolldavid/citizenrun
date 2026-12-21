// Parses one full local copy of the Utah candidate spreadsheet with the live parse context of the
// pipeline's home and prints counts only: never a name, an office text or any other value of a row.
// It reads the stage outputs `loadParseContext` reads and the file it is given, and writes nothing.
// `--with-known` adds the congressional and legislative offices of `s02-known` to the context's
// offices; `loadParseContext` reads them as well since D-1048, so the flag adds none it lacks.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/ut-ltgov/check-full.ts --in <local copy> --context UT [--with-known]
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext, readStageRows } from '../../../lib/runner.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { filingKey } from '../../filing-key.ts';
import type { ContestOffice, ParseContext, ParseResult } from '../../types.ts';
import { UT_LTGOV_SOURCE_ID, UT_STATE, utLtgov } from './adapter.ts';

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
  readonly byKind: Readonly<Record<string, number>>;
  readonly byStatus: Readonly<Record<string, number>>;
};

/** The counts of one parse result against its context. */
export function fullCheck(result: ParseResult, parse: ParseContext): FullCheck {
  let invalidRows = 0;
  let personalRows = 0;
  const byKind: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  for (const filing of result.rows) {
    byKind[filing.electionKind] = (byKind[filing.electionKind] ?? 0) + 1;
    byStatus[filing.row.status] = (byStatus[filing.row.status] ?? 0) + 1;
    const key = filingKey({
      state: UT_STATE,
      source: UT_LTGOV_SOURCE_ID,
      electionDate: filing.row.election_date,
      officeText: filing.row.office_text,
      rawName: filing.row.name,
    });
    const parsed = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: UT_LTGOV_SOURCE_ID,
      state: UT_STATE,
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
    placed,
    unplaced: result.rows.length - placed,
    unresolvedElections: result.rows.filter((filing) => !dates.has(filing.row.election_date))
      .length,
    statusLabels: result.statusLabels.length,
    partyLabels: result.partyLabels.length,
    invalidRows,
    personalRows,
    byKind,
    byStatus,
  };
}

const KnownOffice = z.object({
  slug: z.string(),
  title: z.string(),
  jurisdiction_key: z.string(),
  district_key: z.string(),
  office_type_id: z.string(),
  seats: z.int().nullable(),
  placeholder: z.boolean(),
});

/** The `s02-known` offices of the state, in the context's shape. */
async function knownOffices(run: RunContext): Promise<ContestOffice[]> {
  const offices: ContestOffice[] = [];
  for await (const row of readStageRows(
    run.bucket,
    's02-known',
    UT_STATE,
    'offices',
    KnownOffice,
  )) {
    offices.push({
      slug: row.slug,
      title: row.title,
      jurisdictionKey: row.jurisdiction_key,
      districtKey: row.district_key,
      officeTypeId: row.office_type_id,
      seats: row.seats,
      placeholder: row.placeholder,
    });
  }
  return offices;
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      in: { type: 'string' },
      context: { type: 'string' },
      'with-known': { type: 'boolean', default: false },
    },
    strict: true,
  });
  if (values.in === undefined || values.context !== UT_STATE) {
    process.stderr.write('usage: check-full.ts --in <local copy> --context UT [--with-known]\n');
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
  let parse = await loadParseContext(run, UT_STATE, run.today);
  if (values['with-known']) {
    const seen = new Set(parse.offices.map((office) => office.slug));
    const added = (await knownOffices(run)).filter((office) => !seen.has(office.slug));
    parse = { ...parse, offices: [...parse.offices, ...added] };
  }
  const result = utLtgov.parse(readFileSync(values.in), parse);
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
