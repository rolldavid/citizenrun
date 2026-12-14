// Parses one full local copy of Idaho's combined workbook body and prints counts only: never a name,
// an office text or any other value of a row. The parse context is the home's (`--context ID`, the
// stage outputs `loadParseContext` reads, with `--with-known` adding the congressional, senate and
// legislative offices of `s02-known`), or a parse context saved as JSON (`--context-file`). It reads
// the file it is given and writes nothing.
//
// pnpm --filter @citizenrun/pipeline exec tsx filings/adapters/id-sos/check-full.ts --in <local copy> (--context ID [--with-known] | --context-file <json>)
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  BFilingSchema,
  ElectionKindSchema,
  createLogger,
  filingRowLooksPersonal,
} from '@citizenrun/shared';
import { z } from 'zod';
import { loadEnv } from '../../../env.ts';
import { createDataBucket, dataBucketConfig } from '../../../lib/bucket.ts';
import { NO_FETCHER, createRunContext, readStageRows } from '../../../lib/runner.ts';
import type { RunContext } from '../../../lib/runner.ts';
import { loadParseContext } from '../../context.ts';
import { filingKey } from '../../filing-key.ts';
import type { ContestOffice, ParseContext, ParseResult } from '../../types.ts';
import { idSos } from './adapter.ts';
import { contestRuleOf } from './contest-map.ts';
import { ID_SOURCE_ID, ID_STATE } from './export.ts';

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
  readonly suffixedRows: number;
  readonly byKind: Readonly<Record<string, number>>;
  readonly byStatus: Readonly<Record<string, number>>;
  readonly byRule: Readonly<Record<string, { rows: number; placed: number }>>;
};

/** The counts of one parse result against its context; `ruleOf` names each row's contest rule. */
export function fullCheck(
  result: ParseResult,
  parse: ParseContext,
  ruleOf: (officeText: string) => string | null,
): FullCheck {
  let invalidRows = 0;
  let personalRows = 0;
  let suffixedRows = 0;
  const byKind: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  const byRule: Record<string, { rows: number; placed: number }> = {};
  for (const filing of result.rows) {
    byKind[filing.electionKind] = (byKind[filing.electionKind] ?? 0) + 1;
    byStatus[filing.row.status] = (byStatus[filing.row.status] ?? 0) + 1;
    const rule = ruleOf(filing.row.office_text) ?? '(none)';
    const counts = byRule[rule] ?? { rows: 0, placed: 0 };
    byRule[rule] = {
      rows: counts.rows + 1,
      placed: counts.placed + (filing.officeHint === null ? 0 : 1),
    };
    if (/\)$/u.test(filing.row.office_text)) {
      suffixedRows += 1;
    }
    const key = filingKey({
      state: ID_STATE,
      source: ID_SOURCE_ID,
      electionDate: filing.row.election_date,
      officeText: filing.row.office_text,
      rawName: filing.row.name,
    });
    const parsed = BFilingSchema.safeParse({
      source_key: key,
      filing_key: key,
      source: ID_SOURCE_ID,
      state: ID_STATE,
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
    suffixedRows,
    byKind,
    byStatus,
    byRule,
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
    ID_STATE,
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

/** The parts of a saved parse context the adapter reads; the rest is kept as written. */
const SavedContextSchema = z.object({
  state: z.literal(ID_STATE),
  today: z.string(),
  checkedAt: z.string(),
  jurisdictions: z.array(
    z.object({
      key: z.string(),
      kind: z.string(),
      name: z.string(),
      parentKey: z.string().nullable(),
    }),
  ),
  districts: z.array(z.object({ key: z.string(), jurisdictionKey: z.string(), name: z.string() })),
  offices: z.array(
    z.object({
      slug: z.string(),
      title: z.string(),
      jurisdictionKey: z.string(),
      districtKey: z.string(),
      officeTypeId: z.string(),
      seats: z.number().nullable(),
      placeholder: z.boolean(),
    }),
  ),
  elections: z.array(
    z.object({
      key: z.string(),
      officeSlug: z.string(),
      date: z.string(),
      kind: ElectionKindSchema,
      party: z.string().nullable(),
    }),
  ),
  tracks: z.array(
    z.object({
      electionKey: z.string(),
      opensOn: z.string().nullable(),
      closesOn: z.string().nullable(),
    }),
  ),
});

async function contextOf(values: {
  context?: string | undefined;
  'context-file'?: string | undefined;
  'with-known': boolean;
}): Promise<ParseContext> {
  if (values['context-file'] !== undefined) {
    const saved = SavedContextSchema.parse(
      JSON.parse(readFileSync(values['context-file'], 'utf8')),
    );
    return { ...saved, officeholders: [] };
  }
  if (existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: 'warn' });
  // A dry-run bucket: reading works, and nothing can be written.
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: true, log });
  const run = createRunContext({ env, now: new Date(), bucket, fetcher: NO_FETCHER, log });
  const parse = await loadParseContext(run, ID_STATE, run.today);
  if (!values['with-known']) {
    return parse;
  }
  const seen = new Set(parse.offices.map((office) => office.slug));
  const added = (await knownOffices(run)).filter((office) => !seen.has(office.slug));
  return { ...parse, offices: [...parse.offices, ...added] };
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      in: { type: 'string' },
      context: { type: 'string' },
      'context-file': { type: 'string' },
      'with-known': { type: 'boolean', default: false },
    },
    strict: true,
  });
  if (
    values.in === undefined ||
    (values.context !== ID_STATE) === (values['context-file'] === undefined)
  ) {
    process.stderr.write(
      'usage: check-full.ts --in <local copy> (--context ID [--with-known] | --context-file <json>)\n',
    );
    return 2;
  }
  const parse = await contextOf(values);
  const result = idSos.parse(readFileSync(values.in), parse);
  const check = fullCheck(result, parse, contestRuleOf);
  process.stdout.write(
    `${JSON.stringify(
      {
        ...check,
        placedShare: check.rows === 0 ? 0 : check.placed / check.rows,
        errorShare:
          check.rows + check.errors === 0 ? 0 : check.errors / (check.rows + check.errors),
        contextOffices: parse.offices.length,
      },
      null,
      2,
    )}\n`,
  );
  return check.personalRows === 0 && check.invalidRows === 0 ? 0 : 1;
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
