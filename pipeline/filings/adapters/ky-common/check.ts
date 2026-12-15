// The counts a Kentucky list's check-full prints for one full local copy, parsed with the live parse
// context of the pipeline's home: never a name, an office text or any other value of a row. It
// reads the stage outputs `loadParseContext` reads and the file it is given, and writes nothing.
// The copy is the combined body, or a bare export as the archiver and the collector save it.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { BFilingSchema, createLogger, filingRowLooksPersonal } from '@citizenrun/shared';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { filingKey } from '../../filing-key.ts';
import type { FilingAdapter, MultiPartSource, ParseContext, ParseResult } from '../../types.ts';
import { KY_STATE } from './lists.ts';
import { isCompoundFile } from './xls.ts';

export type KyFullCheck = {
  readonly rows: number;
  readonly errors: number;
  /** Rows placed on an office another list is the source of (the county list's overlap), not written. */
  readonly withheld: number;
  readonly placed: number;
  readonly unplaced: number;
  readonly unresolvedElections: number;
  readonly statusLabels: number;
  readonly partyLabels: number;
  readonly invalidRows: number;
  readonly personalRows: number;
};

/** The counts of one parse result against its context. */
export function kyFullCheck(result: ParseResult, parse: ParseContext, source: string): KyFullCheck {
  let invalidRows = 0;
  let personalRows = 0;
  for (const filing of result.rows) {
    const key = filingKey({
      state: KY_STATE,
      source,
      electionDate: filing.row.election_date,
      officeText: filing.row.office_text,
      rawName: filing.row.name,
    });
    const parsed = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source,
      state: KY_STATE,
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

/** The command: `--in <local copy> --context KY [--label <election option>]`; exit 0 when no row looks personal. */
export async function runKyCheckFull(
  argv: readonly string[],
  adapter: FilingAdapter & MultiPartSource,
  listUrl: string,
): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: { in: { type: 'string' }, context: { type: 'string' }, label: { type: 'string' } },
    strict: true,
  });
  if (values.in === undefined || values.context !== KY_STATE) {
    process.stderr.write(
      'usage: check-full.ts --in <local copy> --context KY [--label <election>]\n',
    );
    return 2;
  }
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: 'warn' });
  // A dry-run bucket: reading works, and nothing can be written.
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: true, log });
  const run = createRunContext({ env, now: new Date(), bucket, fetcher: NO_FETCHER, log });
  const parse = await loadParseContext(run, KY_STATE, run.today);
  const file = new Uint8Array(readFileSync(values.in));
  const body = isCompoundFile(file)
    ? adapter.combineParts([
        { url: listUrl, label: values.label ?? null, fetchedAt: run.now.toISOString(), body: file },
      ])
    : file;
  const result = adapter.parse(body, parse);
  const check = kyFullCheck(result, parse, adapter.id);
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
