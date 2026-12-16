// PIPE-money-bundle step 2 (state scopes): the newest `s07-money-state` output of each state whose
// donor table is reviewed. A state is carried when its output is complete, its table still carries
// `reviewed_on` (PC12B-32), its output was built from the table as it stands, and its scope file
// holds one row; any other state is left out and logged with its reason. The six B- files are read
// as objects and checked by the pipeline-side gates (gate 08 is the strict parse), as the federal
// files are. Logs carry state codes and reasons only.
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
  stageFileObjectName,
  verifyStageOutput,
} from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { appendAll } from '../lib/arrays.ts';
import { loadStateDonorTable } from './state/inputs.ts';
import type { StateDonorTable } from './state/inputs.ts';
import type { MoneyRows } from './bundle-rows.ts';

export const STATE_STAGE = 's07-money-state' as const;

/** The six state tables, in the order the state run writes them. */
export const STATE_FILES = [
  'donor_entities',
  'donor_entity_names',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_scopes',
] as const satisfies readonly (keyof MoneyRows)[];
export type StateFileName = (typeof STATE_FILES)[number];

/** The state run's category breakdowns (D-946); an output written before them has none. */
export const STATE_BREAKDOWNS_FILE = 'money_category_breakdowns';

export const STATE_QUEUE_FILE = 'queue-state-links.json';
export const STATE_REPORT_FILE = 'report-state.json';

export type StateRows = Pick<MoneyRows, StateFileName>;

export type StateSkipReason =
  'state_output_incomplete' | 'state_table_unreviewed' | 'state_stale_table' | 'state_scope_empty';

/** One state the bundle carries. */
export type StateInput = {
  readonly state: string;
  readonly meta: StageMeta;
  readonly table: StateDonorTable;
  readonly rows: StateRows;
  /** The state's `money_category_breakdowns` rows as objects; money_gate_16 parses them. */
  readonly breakdowns: readonly Record<string, unknown>[];
  /** `queue-state-links.json` and `report-state.json` as the run wrote them. */
  readonly queue: Uint8Array;
  readonly report: Uint8Array;
};

const LooseRowSchema = z.record(z.string(), z.unknown());
const STATE_FOLDER = /^[A-Z]{2}$/;
const TABLE_SHA = /^sha256=([0-9a-f]{64});/;

/** The state folders under `stage-out/s07-money-state/`, ascending. */
async function stateFolders(ctx: RunContext): Promise<string[]> {
  const prefix = `stage-out/${STATE_STAGE}/`;
  const found = new Set<string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const folder = info.key.slice(prefix.length).split('/')[0] ?? '';
    if (STATE_FOLDER.test(folder)) {
      found.add(folder);
    }
  }
  return [...found].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The donor table's SHA-256 the run's `donor_table` check names; null when it names none. */
export function builtTableSha(meta: StageMeta): string | null {
  const check = meta.checks.find((c) => c.name === 'donor_table' && c.passed);
  return check === undefined ? null : (TABLE_SHA.exec(check.detail)?.[1] ?? null);
}

async function looseRows(
  ctx: RunContext,
  state: string,
  file: string,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for await (const row of readStageRows(ctx.bucket, STATE_STAGE, state, file, LooseRowSchema)) {
    out.push(row);
  }
  return out;
}

type Judged = { kind: 'carried'; input: StateInput } | { kind: 'left'; reason: StateSkipReason };

async function judge(ctx: RunContext, repoRoot: string, state: string): Promise<Judged> {
  // 1. Complete: `_meta.json` present, both JSON files listed, every listed file's SHA-256 matching.
  const meta = await readStageMeta(ctx.bucket, STATE_STAGE, state);
  const listed = new Set(meta?.files.map((file) => file.name) ?? []);
  const complete =
    meta !== null &&
    [...STATE_FILES, STATE_QUEUE_FILE, STATE_REPORT_FILE].every((name) => listed.has(name)) &&
    (await verifyStageOutput(ctx.bucket, STATE_STAGE, state));
  if (meta === null || !complete) {
    return { kind: 'left', reason: 'state_output_incomplete' };
  }
  // 2. The table still carries its review (PC12B-32). A table that no longer parses has none,
  // and one state's file never stops another scope (a failed scope keeps its last good output).
  let table: StateDonorTable | null;
  try {
    table = loadStateDonorTable(repoRoot, state);
  } catch {
    table = null;
  }
  if (table === null || table.reviewedOn === null) {
    return { kind: 'left', reason: 'state_table_unreviewed' };
  }
  // 3. Built from the table as it stands, so no row names a spelling the owner has since changed.
  if (builtTableSha(meta) !== table.sha256) {
    return { kind: 'left', reason: 'state_stale_table' };
  }
  const rows: Partial<Record<StateFileName, unknown[]>> = {};
  let breakdowns: Record<string, unknown>[] = [];
  let queue: Uint8Array | null;
  let report: Uint8Array | null;
  try {
    for (const file of STATE_FILES) {
      rows[file] = await looseRows(ctx, state, file);
    }
    if (listed.has(STATE_BREAKDOWNS_FILE)) {
      breakdowns = await looseRows(ctx, state, STATE_BREAKDOWNS_FILE);
    }
    queue = await ctx.bucket.getBytes(
      bucketKeys.stageOut(STATE_STAGE, state, stageFileObjectName(STATE_QUEUE_FILE)),
    );
    report = await ctx.bucket.getBytes(
      bucketKeys.stageOut(STATE_STAGE, state, stageFileObjectName(STATE_REPORT_FILE)),
    );
  } catch (error) {
    if (error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError) {
      return { kind: 'left', reason: 'state_output_incomplete' };
    }
    throw error;
  }
  if (queue === null || report === null) {
    return { kind: 'left', reason: 'state_output_incomplete' };
  }
  // 4. One scope row.
  if (rows.money_scopes?.length !== 1) {
    return { kind: 'left', reason: 'state_scope_empty' };
  }
  return {
    kind: 'carried',
    input: { state, meta, table, rows: rows as unknown as StateRows, breakdowns, queue, report },
  };
}

/**
 * The states the bundle carries, ascending. A state left out is logged
 * `money_bundle.state_skipped` with its reason; it has no scope row in the bundle, so the loader
 * deletes its scope and its earlier receipts are no longer reached.
 */
export async function readStateInputs(ctx: RunContext, repoRoot: string): Promise<StateInput[]> {
  const out: StateInput[] = [];
  for (const state of await stateFolders(ctx)) {
    const judged = await judge(ctx, repoRoot, state);
    if (judged.kind === 'left') {
      ctx.log.info('money_bundle.state_skipped', { state, reason: judged.reason });
      continue;
    }
    out.push(judged.input);
  }
  return out;
}

/** The build's rows with each carried state's rows after them, table by table. */
export function withStateRows(rows: MoneyRows, states: readonly StateInput[]): MoneyRows {
  const out: MoneyRows = { ...rows };
  for (const file of STATE_FILES) {
    const list = [...(rows[file] as unknown[])];
    for (const state of states) {
      appendAll(list, state.rows[file] as unknown[]);
    }
    (out as Record<StateFileName, unknown[]>)[file] = list;
  }
  return out;
}

/** The last-bundle input names of the carried states' files: `s07-money-state/<ST>/<file>`. */
export function stateInputHashes(states: readonly StateInput[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const state of states) {
    for (const file of state.meta.files) {
      out[`${STATE_STAGE}/${state.state}/${file.name}`] = file.sha256;
    }
  }
  return out;
}

/** Every reviewed donor of the carried states, with its entity key and the date it was decided. */
export function stateDonorDecisions(
  states: readonly StateInput[],
): { entityKey: string; decidedOn: string | null }[] {
  return states.flatMap((state) =>
    state.table.donors.map((donor) => ({ entityKey: donor.key, decidedOn: donor.decidedOn })),
  );
}

/** The report paths a carried state's queue and run report are copied to under `reports/funding/<version>/`. */
export function stateReportPaths(state: string): { queue: string; report: string } {
  return { queue: `queues/state-links-${state}.json`, report: `state-${state}.json` };
}
