// The rows `money-bundle` works on (PIPE-money-bundle step 2): the newest complete `s07-funding`
// output, the cited-filing facts, the reports and queues money-build wrote, the raw reader's checks,
// each state's last good `s07-lobbying-state` output and the last published `money` bundle. The B- files are read as objects and checked by the
// pipeline-side gates (gate 08 is the strict parse), so a bad row stops the publish with its gate.
import { gunzipSync } from 'node:zlib';
import {
  BDonorEntitySchema,
  BEntityLinkSchema,
  BEntityTopicLinkSchema,
  BIssueMoneyListSchema,
  BLabelChangeSchema,
  BMoneyReceiptSchema,
  KindManifestSchema,
  KindPointerSchema,
  MONEY_FILES_R7,
} from '@citizenrun/shared/kinds';
import type {
  KindManifest,
  MoneyFileName,
  MoneyFileNameR7,
  MoneyKindFileName,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { NdjsonLineError } from '../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
  stageFileObjectName,
} from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { sha256Hex } from '../bundle/files.ts';
import { listStageStates } from '../stages/shared/stage-io.ts';
import { TOPIC_LINKS_FILE, TOPIC_LISTS_FILE, TOPIC_QUEUES_FILE } from './build.ts';
import {
  STATE_LOBBYING_CONFLICTS_FILE,
  STATE_LOBBYING_ROWS_FILE,
  STATE_LOBBYING_STAGE,
} from './lobbying-state/run.ts';
import { TopicQueuesSchema } from './topics.ts';
import type { BEntityTopicLink, BIssueMoneyList, TopicQueueFile } from './topics.ts';
import { FilingFactSchema, RawCheckLineSchema } from './types.ts';
import type {
  BDonorEntity,
  BDonorEntityName,
  BEntityGroup,
  BEntityLink,
  BFinanceFilerLink,
  BLabelChange,
  BMoneyComparison,
  BMoneyFiler,
  BMoneyFiling,
  BMoneyPersonCycle,
  BMoneyReceipt,
  BMoneyScope,
  BOverrideResolution,
  BRecordReportResolution,
  FilingFact,
  RawCheckLine,
} from './types.ts';
import { appendAll } from '../lib/arrays.ts';

export const FUNDING_STAGE = 's07-funding' as const;
export const RAW_STAGE_ID = 's07-money-raw' as const;
export const BULK_STAGE_ID = 's07-money-bulk' as const;
export const MONEY_SCOPE = 'US';

/** The ten B- files money-build writes (PIPE-money), in the bundle's file order. */
export const BUILD_FILES = [
  'entity_groups',
  'donor_entities',
  'donor_entity_names',
  'entity_links',
  'money_scopes',
  'money_filers',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
] as const satisfies readonly MoneyFileName[];
export type BuildFileName = (typeof BUILD_FILES)[number];

/** The cited-filing facts money-build writes beside the B- files. */
export const FILING_FACTS_FILE = 'filing_facts';

/** The bundle's files, in load order (B-kind-manifest): revision 6 and the two topic tables. */
export const BUNDLE_FILES: readonly MoneyFileNameR7[] = MONEY_FILES_R7;

type MoneyRowTypes = {
  entity_groups: BEntityGroup;
  donor_entities: BDonorEntity;
  donor_entity_names: BDonorEntityName;
  entity_links: BEntityLink;
  money_scopes: BMoneyScope;
  money_filers: BMoneyFiler;
  money_filings: BMoneyFiling;
  finance_filer_links: BFinanceFilerLink;
  money_receipts: BMoneyReceipt;
  money_person_cycles: BMoneyPersonCycle;
  money_comparisons: BMoneyComparison;
  entity_topic_links: BEntityTopicLink;
  issue_money_lists: BIssueMoneyList;
  label_changes: BLabelChange;
  override_resolutions: BOverrideResolution;
  record_report_resolutions: BRecordReportResolution;
};

/** Every row of one money bundle, by file. Rows read from a build are checked by the gates, not here. */
export type MoneyRows = { [F in MoneyFileNameR7]: MoneyRowTypes[F][] };

export function emptyMoneyRows(): MoneyRows {
  const out: Partial<Record<MoneyFileNameR7, unknown[]>> = {};
  for (const name of BUNDLE_FILES) {
    out[name] = [];
  }
  return out as MoneyRows;
}

/** The last published `money` bundle: what gate 14, the label changes and the dispute checks read. */
export type PreviousBundle = {
  readonly version: string;
  readonly created_at: string;
  readonly manifest: KindManifest;
  readonly rows: Pick<
    MoneyRows,
    'donor_entities' | 'entity_links' | 'money_receipts' | 'label_changes' | 'entity_topic_links'
  >;
};

const LooseRowSchema = z.record(z.string(), z.unknown());

/** A report or queue file of the build: its file name and its rows, copied as they are. */
export type BuildReport = { readonly name: string; readonly rows: readonly unknown[] };

export type FundingOutput = {
  readonly meta: StageMeta;
  readonly rows: MoneyRows;
  readonly facts: readonly FilingFact[];
  readonly reports: readonly BuildReport[];
  /** PIPE-money-win-benchmarks' rows as objects (D-943), checked by money_gate_17; null for an output built before they were. */
  readonly winBenchmarks: readonly Record<string, unknown>[] | null;
  /** PIPE-money-own-spending's lines and payees as objects (D-942 O-O), checked by money_gate_18; null for an output built before them. */
  readonly spendingLines: readonly Record<string, unknown>[] | null;
  readonly spendingPayees: readonly Record<string, unknown>[] | null;
};

/** The output file of PIPE-money-win-benchmarks. */
export const WIN_BENCHMARKS_OUTPUT_FILE = 'money_win_benchmarks';
/** The output files of PIPE-money-own-spending. */
export const SPENDING_LINES_OUTPUT_FILE = 'money_spending_lines';
export const SPENDING_PAYEES_OUTPUT_FILE = 'money_spending_payees';

/** An s07-funding output that is missing, incomplete or does not match its `_meta.json`. */
export class FundingOutputMissing extends Error {
  override readonly name = 'FundingOutputMissing';
  readonly file: string;

  constructor(file: string) {
    super(`the s07-funding output lacks ${file}`);
    this.file = file;
  }
}

const REPORT_FILE = /^(report|queue)_[a-z0-9_]+$/;

async function allRows<T>(
  ctx: RunContext,
  stage: typeof FUNDING_STAGE | typeof RAW_STAGE_ID,
  file: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(ctx.bucket, stage, MONEY_SCOPE, file, schema)) {
    out.push(row);
  }
  return out;
}

/**
 * The newest complete `s07-funding` output: the ten B- files as objects, the filing facts parsed
 * with their schema, and every `report_*` and `queue_*` file. Throws FundingOutputMissing naming
 * the first file that is absent or fails its SHA-256.
 */
export async function readFundingOutput(ctx: RunContext, meta: StageMeta): Promise<FundingOutput> {
  const names = new Set(meta.files.map((file) => file.name));
  const rows = emptyMoneyRows();
  for (const file of [...BUILD_FILES, FILING_FACTS_FILE]) {
    if (!names.has(file)) {
      throw new FundingOutputMissing(file);
    }
  }
  try {
    for (const file of BUILD_FILES) {
      (rows as Record<string, unknown[]>)[file] = await allRows(
        ctx,
        FUNDING_STAGE,
        file,
        LooseRowSchema,
      );
    }
    const facts = await allRows(ctx, FUNDING_STAGE, FILING_FACTS_FILE, FilingFactSchema);
    const reports: BuildReport[] = [];
    for (const file of meta.files) {
      if (REPORT_FILE.test(file.name)) {
        reports.push({
          name: file.name,
          rows: await allRows(ctx, FUNDING_STAGE, file.name, z.unknown()),
        });
      }
    }
    const winBenchmarks = names.has(WIN_BENCHMARKS_OUTPUT_FILE)
      ? await allRows(ctx, FUNDING_STAGE, WIN_BENCHMARKS_OUTPUT_FILE, LooseRowSchema)
      : null;
    const spendingLines = names.has(SPENDING_LINES_OUTPUT_FILE)
      ? await allRows(ctx, FUNDING_STAGE, SPENDING_LINES_OUTPUT_FILE, LooseRowSchema)
      : null;
    const spendingPayees = names.has(SPENDING_PAYEES_OUTPUT_FILE)
      ? await allRows(ctx, FUNDING_STAGE, SPENDING_PAYEES_OUTPUT_FILE, LooseRowSchema)
      : null;
    return { meta, rows, facts, reports, winBenchmarks, spendingLines, spendingPayees };
  } catch (error) {
    if (error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError) {
      throw new FundingOutputMissing('a file of its _meta.json');
    }
    throw error;
  }
}

const RAW_CHECKS_FILE = /^checks_\d{4}$/;

/** Every committee line of the newest `s07-money-raw` output's checks files; [] when there is none. */
export async function readRawChecks(
  ctx: RunContext,
): Promise<{ meta: StageMeta | null; lines: RawCheckLine[] }> {
  const meta = await readStageMeta(ctx.bucket, RAW_STAGE_ID, MONEY_SCOPE);
  if (meta === null) {
    return { meta: null, lines: [] };
  }
  const lines: RawCheckLine[] = [];
  for (const file of meta.files) {
    if (RAW_CHECKS_FILE.test(file.name)) {
      appendAll(lines, await allRows(ctx, RAW_STAGE_ID, file.name, RawCheckLineSchema));
    }
  }
  return { meta, lines };
}

/** `bundles/index/money.json`, the money kind's pointer (B-kind-manifest). */
export function moneyPointerKey(): string {
  return `${bucketKeys.bundlesIndexPrefix()}money.json`;
}

/** A file of the previous bundle that is missing or does not match its manifest. */
export class PreviousBundleInvalid extends Error {
  override readonly name = 'PreviousBundleInvalid';

  constructor(file: string) {
    super(`the last published money bundle's ${file} is missing or does not match its manifest`);
  }
}

async function previousFile<T>(
  ctx: RunContext,
  manifest: KindManifest,
  name: MoneyKindFileName,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const entry = manifest.files.find((file) => file.name === name && file.part === '');
  if (entry === undefined) {
    return [];
  }
  const bytes = await ctx.bucket.getBytes(bucketKeys.bundleFile(manifest.version, entry.path));
  if (bytes === null || sha256Hex(bytes) !== entry.sha256) {
    throw new PreviousBundleInvalid(name);
  }
  const text = gunzipSync(bytes).toString('utf8');
  const out: T[] = [];
  for (const line of text.split('\n')) {
    if (line !== '') {
      out.push(schema.parse(JSON.parse(line)));
    }
  }
  return out;
}

/** Reads one gzipped NDJSON file from the previous money bundle as loose objects; [] if unlisted. */
export async function readPreviousLooseFile(
  ctx: RunContext,
  manifest: KindManifest,
  name: MoneyKindFileName,
): Promise<Record<string, unknown>[]> {
  return previousFile(ctx, manifest, name, LooseRowSchema);
}

/** The last published `money` bundle named by the pointer, or null on the first publish. */
export async function readPreviousBundle(ctx: RunContext): Promise<PreviousBundle | null> {
  const pointer = await ctx.bucket.readIndexFile(moneyPointerKey(), KindPointerSchema);
  if (pointer === null) {
    return null;
  }
  const manifest = await ctx.bucket.getJson(pointer.manifest, KindManifestSchema);
  if (manifest === null) {
    throw new PreviousBundleInvalid('manifest.json');
  }
  return {
    version: manifest.version,
    created_at: manifest.created_at,
    manifest,
    rows: {
      donor_entities: await previousFile(ctx, manifest, 'donor_entities', BDonorEntitySchema),
      entity_links: await previousFile(ctx, manifest, 'entity_links', BEntityLinkSchema),
      money_receipts: await previousFile(ctx, manifest, 'money_receipts', BMoneyReceiptSchema),
      label_changes: await previousFile(ctx, manifest, 'label_changes', BLabelChangeSchema),
      // A bundle of an earlier revision has no topic file: no previous topic links.
      entity_topic_links: await previousFile(
        ctx,
        manifest,
        'entity_topic_links',
        BEntityTopicLinkSchema,
      ),
    },
  };
}

/** The build's topic tables and queues (PIPE-money-topics), each row parsed with its schema. */
export type TopicOutput = {
  readonly links: BEntityTopicLink[];
  readonly lists: BIssueMoneyList[];
  readonly queues: TopicQueueFile[];
};

/** An s07-funding output built before rule P: without its topic files, or with one that does not match. */
export class TopicOutputMissing extends Error {
  override readonly name = 'TopicOutputMissing';

  constructor(file: string) {
    super(`the s07-funding output lacks ${file}`);
  }
}

/**
 * `entity_topic_links`, `issue_money_lists` and `topic-queues.json` of the s07-funding output
 * `meta` names, each checked against its SHA-256 and parsed with its schema. Throws
 * TopicOutputMissing naming the first file absent, mismatched or invalid.
 */
export async function readTopicOutput(ctx: RunContext, meta: StageMeta): Promise<TopicOutput> {
  const names = new Set(meta.files.map((file) => file.name));
  for (const file of [TOPIC_LINKS_FILE, TOPIC_LISTS_FILE, TOPIC_QUEUES_FILE]) {
    if (!names.has(file)) {
      throw new TopicOutputMissing(file);
    }
  }
  const rows = async <T>(file: string, schema: z.ZodType<T>): Promise<T[]> => {
    try {
      return await allRows(ctx, FUNDING_STAGE, file, schema);
    } catch (error) {
      if (
        error instanceof StageOutputMismatchError ||
        error instanceof StageOutputMissingError ||
        error instanceof NdjsonLineError ||
        error instanceof z.ZodError
      ) {
        throw new TopicOutputMissing(file);
      }
      throw error;
    }
  };
  const links = await rows(TOPIC_LINKS_FILE, BEntityTopicLinkSchema);
  const lists = await rows(TOPIC_LISTS_FILE, BIssueMoneyListSchema);
  const entry = meta.files.find((file) => file.name === TOPIC_QUEUES_FILE);
  const bytes = await ctx.bucket.getBytes(
    bucketKeys.stageOut(FUNDING_STAGE, MONEY_SCOPE, stageFileObjectName(TOPIC_QUEUES_FILE)),
  );
  if (bytes === null || entry === undefined || sha256Hex(bytes) !== entry.sha256) {
    throw new TopicOutputMissing(TOPIC_QUEUES_FILE);
  }
  let queues: TopicQueueFile[];
  try {
    queues = TopicQueuesSchema.parse(JSON.parse(Buffer.from(bytes).toString('utf8')));
  } catch {
    throw new TopicOutputMissing(TOPIC_QUEUES_FILE);
  }
  return { links, lists, queues };
}

/** The bundle file of the state lobbying rows (B-state_lobbying_rows, DL-S26). */
export const LOBBYING_FILE = 'state_lobbying_rows';

/** One state's last good `s07-lobbying-state` output: its `_meta.json`, rows and conflicts file. */
export type LobbyingStateOutput = {
  readonly state: string;
  readonly meta: StageMeta;
  /** The rows as objects; money_gate_15 parses them. */
  readonly rows: readonly Record<string, unknown>[];
  /** `report-lobbying-conflicts.json` as written, or null when the output lists none. */
  readonly conflicts: unknown;
};

/** A state's lobbying output that lacks its rows file or whose files do not match `_meta.json`. */
export class LobbyingOutputInvalid extends Error {
  override readonly name = 'LobbyingOutputInvalid';
  readonly state: string;

  constructor(state: string, file: string) {
    super(`the ${STATE_LOBBYING_STAGE} output of ${state} lacks ${file}`);
    this.state = state;
  }
}

/**
 * The `_meta.json` of every state with a complete `s07-lobbying-state` output, by state code. The
 * runner keeps a state's last good output when a run fails, so a failed week still has one.
 */
export async function readLobbyingMetas(
  ctx: RunContext,
): Promise<readonly { state: string; meta: StageMeta }[]> {
  const out: { state: string; meta: StageMeta }[] = [];
  for (const state of await listStageStates(ctx, STATE_LOBBYING_STAGE)) {
    const meta = await readStageMeta(ctx.bucket, STATE_LOBBYING_STAGE, state);
    if (meta !== null) {
      out.push({ state, meta });
    }
  }
  return out;
}

/** The sha256 of each state's rows file, as `lobbying_<st>`: the bundle inputs of the nothing-new rule. */
export function lobbyingInputs(
  metas: readonly { state: string; meta: StageMeta }[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { state, meta } of metas) {
    const entry = meta.files.find((file) => file.name === STATE_LOBBYING_ROWS_FILE);
    if (entry !== undefined) {
      out[`lobbying_${state.toLowerCase()}`] = entry.sha256;
    }
  }
  return out;
}

/**
 * Each state's rows and conflicts file, read against its `_meta.json`. Throws
 * LobbyingOutputInvalid naming the state when a file is absent or does not match.
 */
export async function readLobbyingOutputs(
  ctx: RunContext,
  metas: readonly { state: string; meta: StageMeta }[],
): Promise<LobbyingStateOutput[]> {
  const out: LobbyingStateOutput[] = [];
  for (const { state, meta } of metas) {
    if (!meta.files.some((file) => file.name === STATE_LOBBYING_ROWS_FILE)) {
      throw new LobbyingOutputInvalid(state, STATE_LOBBYING_ROWS_FILE);
    }
    const rows: Record<string, unknown>[] = [];
    try {
      for await (const row of readStageRows(
        ctx.bucket,
        STATE_LOBBYING_STAGE,
        state,
        STATE_LOBBYING_ROWS_FILE,
        LooseRowSchema,
      )) {
        rows.push(row);
      }
    } catch (error) {
      if (
        error instanceof StageOutputMismatchError ||
        error instanceof StageOutputMissingError ||
        error instanceof NdjsonLineError ||
        error instanceof z.ZodError
      ) {
        throw new LobbyingOutputInvalid(state, STATE_LOBBYING_ROWS_FILE);
      }
      throw error;
    }
    let conflicts: unknown = null;
    const entry = meta.files.find((file) => file.name === STATE_LOBBYING_CONFLICTS_FILE);
    if (entry !== undefined) {
      const bytes = await ctx.bucket.getBytes(
        bucketKeys.stageOut(STATE_LOBBYING_STAGE, state, STATE_LOBBYING_CONFLICTS_FILE),
      );
      if (bytes === null || sha256Hex(bytes) !== entry.sha256) {
        throw new LobbyingOutputInvalid(state, STATE_LOBBYING_CONFLICTS_FILE);
      }
      try {
        conflicts = JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
      } catch {
        throw new LobbyingOutputInvalid(state, STATE_LOBBYING_CONFLICTS_FILE);
      }
    }
    out.push({ state, meta, rows, conflicts });
  }
  return out;
}
