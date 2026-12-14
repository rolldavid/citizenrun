// Test support for the state tests: a saved state set is a folder in the restore layout (one
// `<table>.copy` file per dump table, each with its `<table>.copy.meta.json` sidecar, and an
// `expected.yaml`). `runStateSet` runs it through the Open States stage by its restore path, with
// the committed rule files, in the storage harness's bucket. Only test files import this module.
import { access, copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BMemberVote } from '@citizenrun/shared/kinds';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { loadRecordsFiles, loadRubricFilesSync } from '../../lib/data-files.ts';
import { dataDir, repoRoot } from '../../lib/paths.ts';
import { runStage } from '../../lib/runner.ts';
import { restoredTablePath } from '../../sources/openstates-dump/source.ts';
import { DUMP_TABLES } from '../../sources/openstates-dump/tables.ts';
import type { DumpTableName } from '../../sources/openstates-dump/tables.ts';
import { copyColumns } from '../../sources/openstates-dump/toc.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { getTestBucket, resetStorage } from '../../testing/setup.ts';
import { createRecordsMethod } from '../ingest.ts';
import { readPreviousReport, readRecordsRows } from '../io.ts';
import { RECORDS_OPENSTATES_STAGE, createRecordsOpenstatesStage } from '../openstates.ts';
import {
  BodyKeySchema,
  ContestSchema,
  MeasureKeySchema,
  MotionKindSchema,
  RECORDS_INGEST_FILES,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
  RollCallKeySchema,
  RollCallReasonSchema,
  SelectionRowSchema,
  YesRelationSchema,
} from '../rows.ts';
import type { RecordsIngestReport } from '../rows.ts';
import type { RollCallRow, SelectionRow } from '../types.ts';

/** The pilot states a set may belong to. */
export type StateSetState = 'NC' | 'WA' | 'TX' | 'LA' | 'VA';

/** What the Open States stage wrote for one state when run over a saved set. */
export type StateSetOutput = {
  readonly rollCalls: readonly RollCallRow[];
  readonly memberVotes: readonly BMemberVote[];
  readonly selection: readonly SelectionRow[];
  readonly report: RecordsIngestReport;
};

/** A table of DUMP_TABLES with no `<table>.copy` file in the set. */
export class StateSetTableMissingError extends Error {
  override readonly name = 'StateSetTableMissingError';
  readonly table: DumpTableName;

  constructor(table: DumpTableName) {
    super(`the state set has no file for the table ${table}`);
    this.table = table;
  }
}

/** A set file that is not in the restore layout, or a person file that holds a row (D-084). */
export class StateSetLayoutError extends Error {
  override readonly name = 'StateSetLayoutError';
}

/** The stage run over the set failed, or wrote no output for the state. */
export class StateSetRunError extends Error {
  override readonly name = 'StateSetRunError';
}

/** The tables a committed set holds as the copy statement line and the end line only (D-084). */
const PEOPLE_TABLES: ReadonlySet<DumpTableName> = new Set([
  'opencivicdata_person',
  'opencivicdata_personidentifier',
]);

/** The columns of the set's tables that name a person id. */
const PERSON_ID_COLUMNS: readonly { table: DumpTableName; column: string }[] = [
  { table: 'opencivicdata_personvote', column: 'voter_id' },
  { table: 'opencivicdata_billsponsorship', column: 'person_id' },
  { table: 'opencivicdata_membership', column: 'person_id' },
];

const END_LINE = '\\.';
const NULL_FIELD = '\\N';
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

let runCount = 0;

/** A set file: its copy statement line and its data lines, without the end line. */
type SetTable = { readonly copyStmt: string; readonly lines: readonly string[] };

function parseSetTable(text: string, table: DumpTableName): SetTable {
  const all = text.split('\n');
  const copyStmt = all[0] ?? '';
  if (!copyStmt.startsWith('COPY ')) {
    throw new StateSetLayoutError(`${table}.copy does not start with its COPY line`);
  }
  const end = all.indexOf(END_LINE);
  if (end === -1) {
    throw new StateSetLayoutError(`${table}.copy has no end line`);
  }
  return { copyStmt, lines: all.slice(1, end) };
}

async function readSetTable(dir: string, table: DumpTableName): Promise<SetTable> {
  return parseSetTable(await readFile(restoredTablePath(dir, table), 'utf8'), table);
}

/**
 * Checks that every table of DUMP_TABLES has its `<table>.copy` file, each file hashes to its
 * sidecar's `sha256`, and the person tables hold no row.
 */
async function checkSet(folder: string): Promise<void> {
  for (const spec of DUMP_TABLES) {
    const path = restoredTablePath(folder, spec.table);
    try {
      await access(path);
    } catch {
      throw new StateSetTableMissingError(spec.table);
    }
    const { bytes } = await readSavedSample(path);
    const table = parseSetTable(Buffer.from(bytes).toString('utf8'), spec.table);
    if (PEOPLE_TABLES.has(spec.table) && table.lines.length > 0) {
      throw new StateSetLayoutError(`${spec.table}.copy holds a row`);
    }
  }
}

/** The distinct person ids the set's member votes, sponsorships and memberships name, sorted. */
async function personIdsOf(dir: string): Promise<string[]> {
  const ids = new Set<string>();
  for (const { table, column } of PERSON_ID_COLUMNS) {
    const { copyStmt, lines } = await readSetTable(dir, table);
    const at = copyColumns(copyStmt).indexOf(column);
    if (at === -1) {
      throw new StateSetLayoutError(`${table}.copy has no column ${column}`);
    }
    for (const line of lines) {
      const id = line.split('\t')[at] ?? '';
      if (id !== '' && id !== NULL_FIELD) ids.add(id);
    }
  }
  return [...ids].sort();
}

/**
 * Checks the set, copies its `.copy` files to a fresh temporary folder, and
 * replaces that copy's `opencivicdata_person.copy` with the copy statement line, one line per
 * person id the set names (the `id` column set, every other column `\N`, in the statement's column
 * order) and the end line. Returns the folder; the caller removes it. The set itself is not written.
 */
export async function copyStateSet(folder: string): Promise<string> {
  await checkSet(folder);
  const dir = await mkdtemp(join(tmpdir(), 'state-set-'));
  try {
    for (const spec of DUMP_TABLES) {
      await copyFile(restoredTablePath(folder, spec.table), restoredTablePath(dir, spec.table));
    }
    const { copyStmt } = await readSetTable(dir, 'opencivicdata_person');
    const columns = copyColumns(copyStmt);
    const at = columns.indexOf('id');
    if (at === -1) {
      throw new StateSetLayoutError('opencivicdata_person.copy has no column id');
    }
    const people = (await personIdsOf(dir)).map((id) =>
      columns.map((_, i) => (i === at ? id : NULL_FIELD)).join('\t'),
    );
    await writeFile(
      restoredTablePath(dir, 'opencivicdata_person'),
      [copyStmt, ...people, END_LINE, ''].join('\n'),
    );
    return dir;
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}

/** Noon UTC on the first day of the month after `month`: the run's fixed `now`. */
function runInstant(month: string): Date {
  const match = MONTH.exec(month);
  if (match === null) {
    throw new RangeError('not a YYYY-MM month');
  }
  return new Date(Date.UTC(Number(match[1]), Number(match[2]), 1, 12));
}

async function collect<T>(rows: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of rows) out.push(row);
  return out;
}

/**
 * Checks every file of a saved set against its sidecar, copies the set to a temporary restore
 * folder, adds the person ids the stage needs, runs the state's Open States stage over it by the
 * restore path with the committed rule files, and returns what it wrote. Throws on a hash
 * mismatch, a missing table file, or a failed stage run. The run's clock is noon UTC on the first
 * day of the month after `month`, and its fetcher answers no request.
 */
export async function runStateSet(
  folder: string,
  state: StateSetState,
  month: string,
): Promise<StateSetOutput> {
  const now = runInstant(month);
  const dir = await copyStateSet(folder);
  try {
    await resetStorage();
    const { bucket } = await getTestBucket('data');
    const method = createRecordsMethod(
      loadRecordsFiles(repoRoot()),
      loadRubricFilesSync(dataDir()),
    );
    runCount += 1;
    const ctx = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {}),
      now,
      runId: `state-set-${state.toLowerCase()}-${String(runCount)}`,
    });
    const stage = createRecordsOpenstatesStage(method, {
      states: [state],
      restore: { dir, month },
    });
    const result = await runStage(stage, ctx, [state], { dryRun: false });
    const summary = result.summaries.find((s) => s.state === state);
    if (result.exitCode !== 0 || summary?.status !== 'done') {
      throw new StateSetRunError(
        `the stage run for ${state} ended ${summary?.status ?? 'without a summary'}` +
          ` (checks: ${summary?.failedChecks.join(', ') ?? 'none'}; error: ${summary?.errorClass ?? 'none'})`,
      );
    }
    const report = await readPreviousReport(ctx, RECORDS_OPENSTATES_STAGE, state);
    if (report === null) {
      throw new StateSetRunError(`the stage run for ${state} wrote no report`);
    }
    return {
      rollCalls: await collect(
        readRecordsRows(
          ctx,
          RECORDS_OPENSTATES_STAGE,
          state,
          RECORDS_INGEST_FILES.rollCalls,
          RecordsRollCallRowSchema,
        ),
      ),
      memberVotes: await collect(
        readRecordsRows(
          ctx,
          RECORDS_OPENSTATES_STAGE,
          state,
          RECORDS_INGEST_FILES.memberVotes,
          RecordsMemberVoteRowSchema,
        ),
      ),
      selection: await collect(
        readRecordsRows(
          ctx,
          RECORDS_OPENSTATES_STAGE,
          state,
          RECORDS_INGEST_FILES.selection,
          SelectionRowSchema,
        ),
      ),
      report,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Reads `expected.yaml` of a set and validates it with the given schema. */
export async function readStateExpected<S extends z.ZodType>(
  folder: string,
  schema: S,
): Promise<z.infer<S>> {
  const parsed: unknown = parseYaml(await readFile(join(folder, 'expected.yaml'), 'utf8'));
  return schema.parse(parsed);
}

const CountSchema = z.int().min(0);

const ChainExpectedObject = z.strictObject({
  report: z.strictObject({ artefact_rows: CountSchema, unlinked_rows: CountSchema }),
  rollCalls: z.array(
    z.strictObject({
      vote: RollCallKeySchema,
      body: BodyKeySchema,
      kind: MotionKindSchema,
      yes_relation: YesRelationSchema,
      contest: ContestSchema,
      not_counted_reason: RollCallReasonSchema.nullable(),
      party_tallies: z.enum(['present', 'absent']),
      party_tallies_hand: z
        .array(
          z.strictObject({
            party: z.string().min(1),
            yes: CountSchema,
            no: CountSchema,
            other: CountSchema,
          }),
        )
        .optional(),
    }),
  ),
  measures: z.array(
    z.strictObject({ measure: MeasureKeySchema, body: BodyKeySchema, selected: z.boolean() }),
  ),
});

/** `chain/expected.yaml`: the report's counts, each roll call's outcome and each measure's selection. */
export type ChainExpected = z.infer<typeof ChainExpectedObject>;

export const ChainExpectedSchema: z.ZodType<ChainExpected> = ChainExpectedObject;

/** The `expected.yaml` of a kind set; strict, so a state test adds a top-level field with `.extend`. */
export const KindExpectedSchema = z.strictObject({
  votes: z.array(z.strictObject({ vote: RollCallKeySchema, kind: MotionKindSchema })),
});
