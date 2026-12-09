// Parses one full local copy of the District's general list (the combined body the adapter stores,
// or the list's PDF, whose text layer it reads first) with the live parse context of the pipeline's
// home and prints counts only: never a name, an office text or any other value of a row. It reads
// the stage outputs `loadParseContext` reads and the file it is given, and writes nothing.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/dc-boe-general/check-full.ts --in <local copy> --context DC
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { filingKey } from '../../filing-key.ts';
import type { FilingAdapter, ParseContext, ParseResult } from '../../types.ts';
import { DC_BOE_GENERAL_LIST, dcBoeGeneral } from './adapter.ts';
import { DC_BOE_STATE, combineDcBoeParts, dcBoeTextLayer } from './layout.ts';
import type { DcBoeList } from './layout.ts';

/** The counts check-full prints for one parse. */
export type FullCheck = {
  readonly rows: number;
  readonly errors: number;
  readonly placed: number;
  readonly unplaced: number;
  readonly unresolvedElections: number;
  readonly statusLabels: number;
  readonly partyLabels: number;
  readonly filedUnknown: number;
  readonly invalidRows: number;
  readonly personalRows: number;
};

/** The counts of one parse result of `source` against its context. */
export function fullCheck(source: string, result: ParseResult, parse: ParseContext): FullCheck {
  let invalidRows = 0;
  let personalRows = 0;
  for (const filing of result.rows) {
    const key = filingKey({
      state: DC_BOE_STATE,
      source,
      electionDate: filing.row.election_date,
      officeText: filing.row.office_text,
      rawName: filing.row.name,
    });
    const parsed = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source,
      state: DC_BOE_STATE,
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
    filedUnknown: result.rows.filter((filing) => filing.row.filed_on === null).length,
    invalidRows,
    personalRows,
  };
}

/** The body of a local copy: the combined body as stored, or a PDF's text layer combined as the fetch does. */
export async function localBody(path: string, list: DcBoeList): Promise<Uint8Array> {
  const bytes = new Uint8Array(readFileSync(path));
  if (Buffer.from(bytes.subarray(0, 4)).toString('latin1') !== '%PDF') {
    return bytes;
  }
  const text = await dcBoeTextLayer(bytes);
  return new Uint8Array(
    Buffer.from(combineDcBoeParts([{ url: list.url, label: list.label, text }]), 'utf8'),
  );
}

/** Runs the check for one adapter from the command line; the exit code is 0 only with no personal-data row. */
export async function checkFullMain(
  argv: readonly string[],
  adapter: FilingAdapter,
  list: DcBoeList,
): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: { in: { type: 'string' }, context: { type: 'string' } },
    strict: true,
  });
  if (values.in === undefined || values.context !== DC_BOE_STATE) {
    process.stderr.write(`usage: check-full.ts --in <local copy> --context ${DC_BOE_STATE}\n`);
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
  const parse = await loadParseContext(run, DC_BOE_STATE, run.today);
  const result = adapter.parse(await localBody(values.in, list), parse);
  const check = fullCheck(adapter.id, result, parse);
  process.stdout.write(
    `${JSON.stringify({ ...check, placedShare: check.rows === 0 ? 0 : check.placed / check.rows, errorShare: check.rows + check.errors === 0 ? 0 : check.errors / (check.rows + check.errors), contextOffices: parse.offices.length }, null, 2)}\n`,
  );
  return check.personalRows === 0 ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  checkFullMain(process.argv.slice(2), dcBoeGeneral, DC_BOE_GENERAL_LIST).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.name : 'failed'}\n`);
      process.exitCode = 2;
    },
  );
}
