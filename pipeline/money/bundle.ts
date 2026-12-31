// PIPE-money-bundle: the newest `s07-funding` output, with every state's last good
// `s07-lobbying-state` output (DL-S26), becomes a published `money` bundle. In order:
// the deployed loader's revision, the nothing-new rule, the inputs, the dispute loop and every
// active override, the label changes, the cited filings, the reports, the pipeline-side gates, the
// byte-stable files, the owner's private equal-treatment copy, ATTRIBUTION.md, the manifest, the
// pointer, and with an artifact folder the promotion artifact; `last-bundle.json` is written last.
// Every state scope whose newest `s07-money-state` output stands on its reviewed donor table
// travels with the federal scope through the same overrides, gates, reports and manifest.
// The topic tables of rule P travel in the bundle with their published aggregates; the
// per-committee figures go only to `funding-private/` (INV-86). The donor categories travel with
// the newest `s07-money-categories` output and each carried state's breakdowns, behind the
// pipeline-side money_gate_16 and the five rule checked from the partials (D-946). The pipeline
// never writes a database and never places or releases a hold (INV-82).
import { join } from 'node:path';
import {
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  Hex64Schema,
  IsoInstantSchema,
} from '@citizenrun/shared';
import {
  KIND_MANIFEST_MAX_BYTES,
  KindManifestSchema,
  KindPointerSchema,
  MONEY_KIND_FILES,
  MONEY_KIND_ROW_SCHEMAS,
} from '@citizenrun/shared/kinds';
import type { KindManifest, MoneyKindFileName } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { AttributionSourceMissing } from '../bundle/attribution.ts';
import { BundleRowInvalid, encodeFile, manifestOverLimit } from '../bundle/files.ts';
import { requiredKindKeys, writeArtifact } from '../bundle/promote-artifact.ts';
import { currentLoads } from '../bundle/load-status.ts';
import { checkoutGitSha, readLoader, versionStamp } from '../bundle/publish.ts';
import { runDisputeLoop } from '../disputes/resolutions.ts';
import type { TopicDisputeInput } from '../disputes/topics-check.ts';
import { bucketKeys, equalTreatmentKey } from '../lib/bucket.ts';
import { loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { loadCategoryFiles } from '../lib/data-files-categories.ts';
import type { CategoryFiles } from '../lib/data-files-categories.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import { loadRubricFilesSync } from '../lib/data-files-records.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageMeta, StageResult } from '../lib/runner.ts';
import { greatestRubricVersion } from '../records/bundle-write.ts';
import { issueFamilyRows } from '../records/rubric.ts';
import { newestFailure } from '../stages/shared/stage-io.ts';
import { FEC_OUTAGE_CHECK } from './bulk.ts';
import { DATASETS_BUILD_FILE, DatasetsBuildSchema } from './build.ts';
import { stageJson } from './build-inputs.ts';
import {
  CategoriesOutputInvalid,
  assembleCategoryRows,
  categoryGate,
  categoryInputHashes,
  copyCategoryReports,
  encodeDonorCategories,
  fiveRuleCheck,
  partialsCells,
  personCycleKeys,
  readCategoriesOutput,
  withCategorySplit,
  withGiftFigures,
} from './bundle-categories.ts';
import type { CategoriesOutput, CategoryRows, CellsByCommittee } from './bundle-categories.ts';
import { changeCauses, labelChanges } from './bundle-labels.ts';
import { applyMoneyOverrides, applyTopicOverrides, recountListed } from './bundle-overrides.ts';
import { loadPartyOf } from './bundle-party.ts';
import {
  AcceptedDirectoryUnavailableError,
  filterLobbyingByAcceptedPeople,
  filterMoneyRowsByAcceptedPeople,
  filterSpendingByAcceptedPeople,
  loadAcceptedDirectory,
  shouldRetryRejectedMoney,
  totalSetAside,
} from './bundle-references.ts';
import type { AcceptedDirectory, AcceptedFilterCounts } from './bundle-references.ts';
import {
  BULK_STAGE_ID,
  FUNDING_STAGE,
  FundingOutputMissing,
  LOBBYING_FILE,
  LobbyingOutputInvalid,
  MONEY_SCOPE,
  PreviousBundleInvalid,
  TopicOutputMissing,
  lobbyingInputs,
  moneyPointerKey,
  readFundingOutput,
  readLobbyingMetas,
  readLobbyingOutputs,
  readPreviousBundle,
  readPreviousLooseFile,
  readRawChecks,
  readTopicOutput,
} from './bundle-rows.ts';
import type {
  BuildReport,
  LobbyingStateOutput,
  MoneyRows,
  PreviousBundle,
  TopicOutput,
} from './bundle-rows.ts';
import {
  STATE_FILES,
  readStateInputsWithIncomplete,
  stateDonorDecisions,
  stateInputHashes,
  stateReportPaths,
  withStateTotalsCheck,
  withStateRows,
} from './bundle-state.ts';
import type { StateInput, StateRows } from './bundle-state.ts';
import { MONEY_STATE_SCOPE_SOURCE } from './state/local.ts';
import { gate18, spendingFiles, withoutWithdrawnFilers } from './bundle-spending.ts';
import type { SpendingFiles } from './bundle-spending.ts';
import {
  citedFileNumbers,
  moneyFilingsFrom,
  readSourcesFile,
  renderMoneyAttribution,
} from './bundle-write.ts';
import {
  checkMoneyGates,
  gate15,
  gate17,
  personalDataCheck,
  readerSelftestCheck,
  recomputeComparisons,
  topicReferencesCheck,
} from './gates.ts';
import type { GateContext, GateResult } from './gates.ts';
import { loadCurrentOfficeholders, loadFederalOffices } from './inputs.ts';
import { STATE_LOBBYING_STAGE } from './lobbying-state/run.ts';
import {
  equalTreatmentAggregates,
  equalTreatmentOwnerCopy,
  topicLinePersons,
  topicQueueReports,
} from './reports.ts';
import type { EqualTreatmentInput } from './reports.ts';
import { loadTopicFiles } from './topics-run.ts';
import type { TopicStepInput } from './topics-run.ts';
import { topicLabelChanges, topicLinesQueueOpen } from './topics.ts';
import type { TopicQueueFile } from './topics.ts';
import { CATEGORIES_STAGE, donorCategoryRows } from './categories/build.ts';
import { StatusCacheSchema } from './types.ts';
import { MANUAL_FORM_LIMIT, recoverFilingForms } from './filing-form-recovery.ts';
import type { BMoneyFiling, BMoneyPersonCycle, FilingFact, RawCheckLine } from './types.ts';
import { personCyclesByKey, refreshWinBenchmark } from './win-benchmarks.ts';
import { BMoneyWinBenchmarkSchema } from '@citizenrun/shared/kinds';

export { labelChanges } from './bundle-labels.ts';
export type { ChangeCauses } from './bundle-labels.ts';
export { moneyFilingsFrom, serialiseRows } from './bundle-write.ts';
export type { MoneyRows, PreviousBundle } from './bundle-rows.ts';

/** `pipeline-state/funding/last-bundle.json`: the inputs of the last bundle this pipeline published. */
export const LastBundleSchema = z.strictObject({
  version: z.string().regex(/^\d{8}T\d{6}Z-money$/),
  // A stage file's name: an NDJSON file's `[a-z0-9_]` name, or a JSON file's (`topic-queues.json`);
  // a state or local scope run's file is named `s07-money-state/<scope>/<file>`, and a categories
  // output's data file `s07-money-categories/US/<file>`.
  inputs: z.record(
    z
      .string()
      .regex(
        new RegExp(
          `^(?:s07-money-state/${MONEY_STATE_SCOPE_SOURCE}/|s07-money-categories/US/)?(?:[a-z0-9_]+|[a-z0-9][a-z0-9_-]*\\.json)$`,
        ),
      ),
    Hex64Schema,
  ),
  published_at: IsoInstantSchema,
});
export type LastBundle = z.infer<typeof LastBundleSchema>;

export type MoneyBundleOptions = {
  /** Reserve a standalone manual run for missing form identities on old FEC headers. */
  readonly backfillForms?: boolean;
  /** The workflow's `--exports-dir`: a folder laid out as `record-reports/` and `record-overrides/`; null reads the home only. */
  readonly exportsDir: string | null;
  /** The folder `--artifact-dir` names; null writes no promotion artifact. */
  readonly artifactDir: string | null;
  /** The funding files; the repository's `data/funding/` when absent. */
  readonly files?: FundingFiles;
  /** The identity terms and issue ids (`loadTopicFiles`); the repository's data files when absent. */
  readonly topicFiles?: TopicStepInput['files'];
  /** The manifest's `rubric_version`; the greatest family version of `data/rubric/` when absent. */
  readonly rubricVersion?: string | null;
  /** The root the state donor tables are read from; the repository root when absent. */
  readonly repoRoot?: string;
  /** The donor category files (D-946); the repository's data folder when absent. */
  readonly categoryFiles?: CategoryFiles;
  /** The source register the scheme's basis URLs come from; `data/sources.yaml` when absent. */
  readonly sources?: readonly SourceEntry[];
  /** Accepted full-edition person keys; when omitted, read from the bucket when available. */
  readonly acceptedPeople?: ReadonlySet<string> | null;
  /** Wall clock for checking worker load status freshness; default `() => new Date()`. */
  readonly clock?: () => Date;
};

export type MoneyBundleOutcome = { result: StageResult; published: string | null };

const MONEY_SOURCE_ROOTS = {
  'fec-raw': 'https://docquery.fec.gov/dcdev/posted/',
  'fec-rss': 'https://efilingapps.fec.gov/rss/generate',
  'fec-api': 'https://api.open.fec.gov/v1/',
} as const;

const MANIFEST_FILE = 'manifest.json';
const ATTRIBUTION_FILE = 'ATTRIBUTION.md';
const ONE_SECOND_MS = 1000;

type Check = { name: string; passed: boolean; detail: string };

/** The command's exit code: 1 when any check failed (nothing published, or the artifact failed), else 0. */
export function moneyBundleExitCode(outcome: MoneyBundleOutcome): 0 | 1 {
  return outcome.result.checks.some((check) => !check.passed) ? 1 : 0;
}

function outcome(
  checks: readonly Check[],
  published: string | null,
  extra: Partial<Pick<StageResult, 'files' | 'datasets'>> = {},
): MoneyBundleOutcome {
  return {
    result: { files: extra.files ?? [], checks, datasets: extra.datasets ?? {} },
    published,
  };
}

function refused(ctx: RunContext, reason: string, detail = ''): MoneyBundleOutcome {
  ctx.log.warn('money.bundle_refused', { reason });
  return outcome([{ name: reason, passed: false, detail }], null);
}

/** The first `<stamp>-money` version from `now` whose manifest is not yet in the bucket. */
async function freeVersion(ctx: RunContext): Promise<string> {
  for (let at = ctx.now.getTime(); ; at += ONE_SECOND_MS) {
    const version = `${versionStamp(new Date(at))}-money`;
    if ((await ctx.bucket.head(bucketKeys.bundleFile(version, MANIFEST_FILE))) === null) {
      return version;
    }
  }
}

/**
 * The inputs a bundle is built from: the funding output's files, each carried state's files,
 * each state's lobbying rows file and the categories output's data files.
 */
function bundleInputs(
  funding: StageMeta,
  states: readonly StateInput[],
  lobbying: readonly { state: string; meta: StageMeta }[],
  categories: StageMeta | null,
  acceptedManifestSha256: string | null = null,
): Record<string, string> {
  return {
    ...Object.fromEntries(funding.files.map((file) => [file.name, file.sha256])),
    ...stateInputHashes(states),
    ...lobbyingInputs(lobbying),
    ...categoryInputHashes(categories),
    ...(acceptedManifestSha256 === null ? {} : { accepted_full_manifest: acceptedManifestSha256 }),
  };
}

/** Item 2: the reason to publish nothing, or null. */
async function nothingNew(
  ctx: RunContext,
  funding: StageMeta,
  inputs: Readonly<Record<string, string>>,
  retryContext?: {
    readonly loaderUpdatedAt: string | null;
    readonly clock?: () => Date;
  },
): Promise<string | null> {
  const outage = await newestFailure(ctx, BULK_STAGE_ID, MONEY_SCOPE);
  if (
    outage !== null &&
    outage.failedChecks.includes(FEC_OUTAGE_CHECK) &&
    outage.finishedAt > funding.finished_at
  ) {
    return 'fec_outage';
  }
  const last = await ctx.bucket.getJson(
    bucketKeys.fundingStateKey('last-bundle.json'),
    LastBundleSchema,
  );
  if (last !== null) {
    const same =
      Object.keys(inputs).length === Object.keys(last.inputs).length &&
      Object.entries(inputs).every(([name, sha]) => last.inputs[name] === sha);
    if (same) {
      const clock = retryContext?.clock ?? (() => ctx.now);
      const loads = await currentLoads(ctx.bucket, clock);
      if (
        loads.status === 'ok' &&
        shouldRetryRejectedMoney({
          loads: loads.report,
          last,
          loaderUpdatedAt: retryContext?.loaderUpdatedAt ?? null,
          now: clock(),
        })
      ) {
        ctx.log.info('money.bundle_retry_rejected', { rejectedVersion: last.version });
        return null;
      }
      return 'nothing_new';
    }
  }
  return null;
}

/** The current officeholders of the House and the Senate, for the comparisons' reach counts. */
async function officeholders(ctx: RunContext): Promise<GateContext['currentOfficeholders']> {
  const offices = await loadFederalOffices(ctx);
  const typeOf = new Map(offices.map((office) => [office.officeKey, office.officeType]));
  const out: { personKey: string; officeType: 'us-house' | 'us-senate' }[] = [];
  for (const holder of await loadCurrentOfficeholders(ctx, offices)) {
    const officeType = typeOf.get(holder.office_key);
    if (officeType !== undefined) {
      out.push({ personKey: holder.person_key, officeType });
    }
  }
  return out;
}

/**
 * The manifest's datasets: the bulk parses, the build's own (from 16 `datasets-build.json`, with
 * `house-lda` when the build read it), and the raw filings, RSS feed and API when used.
 */
async function moneyDatasets(
  ctx: RunContext,
  funding: StageMeta,
  rawMeta: StageMeta | null,
  facts: readonly FilingFact[],
  rows: MoneyRows,
  lobbying: readonly LobbyingStateOutput[],
): Promise<KindManifest['datasets']> {
  const bulk = await readStageMeta(ctx.bucket, BULK_STAGE_ID, MONEY_SCOPE);
  const built = await stageJson(
    ctx,
    FUNDING_STAGE,
    DATASETS_BUILD_FILE,
    DatasetsBuildSchema,
    funding,
  );
  const base = Object.keys(funding.datasets).length > 0 ? funding.datasets : (bulk?.datasets ?? {});
  const out: Record<string, { edition: string; downloaded_on: string; source_url: string }> = {
    ...base,
    ...(built?.datasets ?? {}),
  };
  const day = (instant: string) => instant.slice(0, 10);
  const add = (id: keyof typeof MONEY_SOURCE_ROOTS, date: string) => {
    if (!Object.keys(out).some((key) => key === id || key.startsWith(`${id}@`))) {
      out[id] = { edition: date, downloaded_on: date, source_url: MONEY_SOURCE_ROOTS[id] };
    }
  };
  if (rows.money_filers.some((filer) => filer.itemised_from === 'raw')) {
    add('fec-raw', day(rawMeta?.finished_at ?? funding.finished_at));
  }
  if (facts.some((fact) => fact.source === 'log')) {
    const cache = await ctx.bucket.getJson(
      bucketKeys.fundingStateKey('status-cache.json'),
      StatusCacheSchema,
    );
    add('fec-rss', day(cache?.rss_read_at ?? funding.finished_at));
  }
  if (rows.donor_entities.some((entity) => entity.connected_org_source === 'api')) {
    add('fec-api', day(funding.finished_at));
  }
  // The state lobbying datasets each state's output read (DL-S26).
  for (const state of lobbying) {
    for (const [id, dataset] of Object.entries(state.meta.datasets)) {
      out[id] ??= {
        edition: dataset.edition,
        downloaded_on: dataset.downloaded_on,
        source_url: dataset.source_url,
      };
    }
  }
  return out;
}

const REPORT_NAME = /^(report|queue)_([a-z0-9_]+)$/;

/** `report_<x>` to `<x>.json`, `queue_<x>` to `queues/<x>.json`, underscores as hyphens. */
export function reportPath(file: string): string | null {
  const match = REPORT_NAME.exec(file);
  if (match?.[1] === undefined || match[2] === undefined) {
    return null;
  }
  const name = `${match[2].replaceAll('_', '-')}.json`;
  return match[1] === 'queue' ? `queues/${name}` : name;
}

/**
 * Item 8: the build's reports and queues, the topic queues under `queues/topics/`, and the dispute
 * loop's counts, under `reports/funding/<version>/`.
 */
async function copyReports(
  ctx: RunContext,
  version: string,
  reports: readonly BuildReport[],
  topicQueues: readonly TopicQueueFile[],
  disputeCounts: Readonly<Record<string, number>>,
  lobbying: readonly LobbyingStateOutput[],
): Promise<number> {
  let written = 0;
  const put = async (path: string, value: unknown) => {
    const body = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await ctx.bucket.putBytes(bucketKeys.fundingReportKey(version, path), body, 'application/json');
    written += 1;
  };
  for (const report of reports) {
    const path = reportPath(report.name);
    if (path !== null) {
      await put(path, report.rows.length === 1 ? report.rows[0] : report.rows);
    }
  }
  for (const queue of topicQueueReports(topicQueues)) {
    await put(`queues/${queue.name}.json`, queue.json);
  }
  await put('disputes.json', disputeCounts);
  for (const state of lobbying) {
    if (state.conflicts !== null) {
      await put(`lobbying-conflicts-${state.state}.json`, state.conflicts);
    }
  }
  return written;
}

/**
 * Each carried state's link queue, run report and totals-check queue, as the run wrote them
 * (PIPE-money-reports; D-944).
 */
async function copyStateReports(
  ctx: RunContext,
  version: string,
  states: readonly StateInput[],
): Promise<number> {
  let written = 0;
  for (const state of states) {
    const paths = stateReportPaths(state.state);
    const files: [string, Uint8Array][] = [
      [paths.queue, state.queue],
      [paths.report, state.report],
    ];
    if (state.agreement !== null) {
      files.push([paths.agreement, state.agreement]);
    }
    for (const [path, bytes] of files) {
      await ctx.bucket.putBytes(
        bucketKeys.fundingReportKey(version, path),
        bytes,
        'application/json',
      );
      written += 1;
    }
  }
  return written;
}

type Encoded = { name: MoneyKindFileName; bytes: Uint8Array; sha256: string; rows: number };

/**
 * The build's win benchmarks recomputed over the person cycles the bundle carries after the
 * overrides (D-943), in source key order; a row that does not parse is kept for money_gate_17 to
 * name. Null when the build wrote none.
 */
function benchmarksOf(
  built: readonly Record<string, unknown>[] | null,
  personCycles: readonly BMoneyPersonCycle[],
): unknown[] | null {
  if (built === null) {
    return null;
  }
  const cycles = personCyclesByKey(personCycles);
  return built
    .map((row) => {
      const parsed = BMoneyWinBenchmarkSchema.safeParse(row);
      return parsed.success ? refreshWinBenchmark(parsed.data, cycles) : row;
    })
    .sort((a, b) => {
      const x = String(a.source_key);
      const y = String(b.source_key);
      return x < y ? -1 : x > y ? 1 : 0;
    });
}

/**
 * Every file in B-kind-manifest's order; `state_lobbying_rows` only when `lobbying` is given, the
 * two category files only when `categories` is, and `money_win_benchmarks` only when `benchmarks`
 * is, so a bundle with no such output, and none before it, lists no such file.
 */
function encodeAll(
  rows: MoneyRows,
  lobbying: readonly unknown[] | null,
  categories: CategoryRows | null,
  benchmarks: readonly unknown[] | null,
  spending: SpendingFiles | null,
): Encoded[] {
  const out: Encoded[] = [];
  for (const name of MONEY_KIND_FILES) {
    // Not written yet: the loader that reads them goes live first (D-702).
    if (name === 'money_reports' || name === 'money_seat_cycles') {
      continue;
    }
    if (name === 'money_spending_lines' || name === 'money_spending_payees') {
      if (spending !== null) {
        const list = name === 'money_spending_lines' ? spending.lines : spending.payees;
        out.push({ name, ...encodeFile(list, MONEY_KIND_ROW_SCHEMAS[name], name) });
      }
      continue;
    }
    if (name === 'money_win_benchmarks') {
      if (benchmarks !== null) {
        out.push({
          name,
          ...encodeFile(benchmarks as unknown[], MONEY_KIND_ROW_SCHEMAS[name], name),
        });
      }
      continue;
    }
    if (name === 'donor_categories' || name === 'money_category_breakdowns') {
      if (categories !== null) {
        out.push({
          name,
          ...(name === 'donor_categories'
            ? encodeDonorCategories(categories.donor_categories)
            : encodeFile(
                categories.money_category_breakdowns as unknown[],
                MONEY_KIND_ROW_SCHEMAS[name],
                name,
              )),
        });
      }
      continue;
    }
    const list = name === LOBBYING_FILE ? lobbying : rows[name];
    if (list !== null) {
      out.push({ name, ...encodeFile(list as unknown[], MONEY_KIND_ROW_SCHEMAS[name], name) });
    }
  }
  return out;
}

function filingsCited(
  rows: MoneyRows,
  facts: readonly FilingFact[],
  checkedAt: string,
  fallbackFilings: readonly BMoneyFiling[] = [],
): BMoneyFiling[] {
  const cited = citedFileNumbers({ receipts: rows.money_receipts, filers: rows.money_filers });
  const fromFacts = moneyFilingsFrom(facts, cited, checkedAt);
  if (fallbackFilings.length === 0) return fromFacts;
  const seen = new Set(fromFacts.map((row) => row.source_key));
  const merged = [...fromFacts];
  for (const row of fallbackFilings) {
    if (cited.has(Number(row.source_key)) && !seen.has(row.source_key)) {
      merged.push(row);
      seen.add(row.source_key);
    }
  }
  merged.sort((a, b) => (a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0));
  return merged;
}

/**
 * Validates every row of one state scope's core tables (`STATE_FILES`) against the exact bundle
 * row schemas before `prepare()` runs so a malformed state row never crashes the national run.
 * Auxiliary tables (`money_category_breakdowns`, `money_spending_lines`, `money_spending_payees`)
 * are validated by their dedicated gates (`money_gate_16`, `money_gate_18`) and by
 * `schemaCheckEncodedTables` before holdback. Returns failing `file:source_key` markers only.
 */
export function validateStateInputSchema(state: StateInput): string[] {
  const failing: string[] = [];
  for (const file of STATE_FILES) {
    const schema = MONEY_KIND_ROW_SCHEMAS[file];
    for (const row of state.rows[file]) {
      const parsed = schema.safeParse(row);
      if (!parsed.success) {
        if (
          file === 'money_scopes' &&
          parsed.error.issues.every((issue) => issue.message === 'money_scopes_state_topics_check')
        ) {
          continue;
        }
        const key = (row as { source_key?: unknown } | null | undefined)?.source_key;
        failing.push(`${file}:${typeof key === 'string' && key !== '' ? key : '(no key)'}`);
      }
    }
  }
  return failing;
}

/**
 * Final pre-holdback schema verification over every table `encodeAll` will write, using the exact
 * `MONEY_KIND_ROW_SCHEMAS`. Guarantees no bad row can pass evaluation and later throw in `encodeAll`.
 */
function schemaCheckEncodedTables(
  rows: MoneyRows,
  lobbying: readonly unknown[] | null,
  categories: CategoryRows | null,
  benchmarks: readonly unknown[] | null,
  spending: SpendingFiles | null,
): GateResult {
  const failing: string[] = [];
  let checked = 0;
  const checkList = (name: MoneyKindFileName, list: readonly unknown[]): void => {
    const schema = MONEY_KIND_ROW_SCHEMAS[name];
    for (const row of list) {
      checked += 1;
      if (!schema.safeParse(row).success) {
        const key =
          name === 'donor_categories'
            ? (row as { code?: unknown } | null | undefined)?.code
            : (row as { source_key?: unknown } | null | undefined)?.source_key;
        failing.push(`${name}:${typeof key === 'string' && key !== '' ? key : '(no key)'}`);
      }
    }
  };
  for (const name of MONEY_KIND_FILES) {
    if (name === 'money_reports' || name === 'money_seat_cycles') {
      continue;
    }
    if (name === 'money_spending_lines' || name === 'money_spending_payees') {
      if (spending !== null) {
        checkList(name, name === 'money_spending_lines' ? spending.lines : spending.payees);
      }
      continue;
    }
    if (name === 'money_win_benchmarks') {
      if (benchmarks !== null) checkList(name, benchmarks);
      continue;
    }
    if (name === 'donor_categories' || name === 'money_category_breakdowns') {
      if (categories !== null) {
        checkList(
          name,
          name === 'donor_categories'
            ? categories.donor_categories
            : categories.money_category_breakdowns,
        );
      }
      continue;
    }
    const list = name === LOBBYING_FILE ? lobbying : rows[name];
    if (list !== null) {
      checkList(name, list);
    }
  }
  if (failing.length === 0) {
    return { name: 'schema_valid', passed: true, detail: `checked ${String(checked)} rows` };
  }
  const unique = [...new Set(failing)];
  return {
    name: 'schema_valid',
    passed: false,
    detail: clipDetail(
      `${String(unique.length)} failing of ${String(checked)}: ${unique.slice(0, 20).join(', ')}`,
    ),
  };
}

function benchmarkWinnerCount(rows: readonly unknown[] | null): number {
  if (rows === null) {
    return 0;
  }
  let total = 0;
  for (const row of rows) {
    const winners = (row as { winner_person_cycles?: unknown } | null)?.winner_person_cycles;
    if (Array.isArray(winners)) {
      total += winners.length;
    }
  }
  return total;
}

type Prepared = {
  readonly rows: MoneyRows;
  readonly postOverrideLinks: MoneyRows['finance_filer_links'];
  readonly postOverridePersonCycles: MoneyRows['money_person_cycles'];
  readonly lobbying: readonly unknown[];
  readonly acceptedDroppedPeople: ReadonlySet<string>;
  readonly acceptedCounts: Pick<
    AcceptedFilterCounts,
    | 'financeFilerLinks'
    | 'moneyReceipts'
    | 'moneyPersonCycles'
    | 'labelChanges'
    | 'stateLobbyingRows'
  >;
  readonly checks: GateResult[];
  readonly disputeCounts: Readonly<Record<string, number>>;
  /** The inputs of the owner's private copy, kept for after the files are written. */
  readonly equalTreatment: EqualTreatmentInput;
};

/** The topic targets of the dispute loop (PIPE-dispute-loop steps 3 to 5; D-586 item 2). */
function topicDisputeInput(build: MoneyRows, files: FundingFiles): TopicDisputeInput {
  const names = new Map(build.donor_entities.map((e) => [e.source_key, e.name_as_filed]));
  const fecIds = new Map(build.donor_entities.map((e) => [e.source_key, e.fec_committee_id ?? '']));
  const personsOf = topicLinePersons({
    financeLinks: build.finance_filer_links,
    personCycles: build.money_person_cycles,
  });
  const byEntity = new Map<string, MoneyRows['money_receipts']>();
  for (const row of build.money_receipts) {
    const list = byEntity.get(row.entity_key) ?? [];
    list.push(row);
    byEntity.set(row.entity_key, list);
  }
  return {
    topicLinks: build.entity_topic_links,
    nameAsFiled: (entityKey) => names.get(entityKey) ?? null,
    lineCommittees: (personKey, issueId) =>
      build.entity_topic_links
        .filter(
          (link) =>
            link.issue_id === issueId &&
            link.status === 'listed' &&
            (byEntity.get(link.entity_key) ?? []).some((row) => personsOf(row).includes(personKey)),
        )
        .map((link) => link.entity_key)
        .sort((a, b) => {
          const fa = fecIds.get(a) ?? a;
          const fb = fecIds.get(b) ?? b;
          return fa < fb ? -1 : fa > fb ? 1 : 0;
        }),
    topicsFiles: files.topics,
  };
}

/** The lists in the order of `issueIds`, any other issue after them by id. */
function byIssueOrder<T extends { issue_id: string }>(
  rows: readonly T[],
  issueIds: readonly string[],
): T[] {
  const place = new Map(issueIds.map((id, i) => [id, i]));
  const at = (row: T) => place.get(row.issue_id) ?? issueIds.length;
  return [...rows].sort(
    (a, b) => at(a) - at(b) || (a.issue_id < b.issue_id ? -1 : a.issue_id > b.issue_id ? 1 : 0),
  );
}

/** Items 3 to 7: the final rows and every check of the manifest, the gates last. */
async function prepare(
  ctx: RunContext,
  funding: { rows: MoneyRows; facts: readonly FilingFact[] },
  topics: TopicOutput,
  previous: PreviousBundle | null,
  rawChecks: readonly RawCheckLine[],
  files: FundingFiles,
  topicFiles: TopicStepInput['files'],
  exportsDir: string | null,
  holders: GateContext['currentOfficeholders'],
  stateDonors: ReturnType<typeof stateDonorDecisions>,
  lobbying: readonly unknown[],
  acceptedPeople: ReadonlySet<string> | null,
  recomputeHolders: boolean,
  resolvePartyOf: (
    personKeys: ReadonlySet<string>,
  ) => Promise<(personKey: string) => string | null>,
  fallbackFilings: readonly BMoneyFiling[] = [],
): Promise<Prepared> {
  const now = ctx.now.toISOString();
  const build: MoneyRows = {
    ...funding.rows,
    entity_topic_links: topics.links,
    issue_money_lists: topics.lists,
    money_filings: filingsCited(funding.rows, funding.facts, now, fallbackFilings),
  };
  const loop = await runDisputeLoop(
    ctx,
    build,
    previous,
    files,
    exportsDir,
    topicDisputeInput(build, files),
  );
  const applied = applyMoneyOverrides(build, loop.overrides, files);
  const postOverrideLinks = applied.rows.finance_filer_links;
  const postOverridePersonCycles = applied.rows.money_person_cycles;
  const filteredRows =
    acceptedPeople === null
      ? {
          rows: applied.rows,
          changed: false,
          droppedPeople: new Set<string>(),
          counts: {
            financeFilerLinks: 0,
            moneyReceipts: 0,
            moneyPersonCycles: 0,
            labelChanges: 0,
          },
        }
      : filterMoneyRowsByAcceptedPeople(applied.rows, acceptedPeople);
  const filteredLobbying =
    acceptedPeople === null
      ? { rows: [...lobbying], dropped: 0, droppedPeople: new Set<string>() }
      : filterLobbyingByAcceptedPeople(lobbying, acceptedPeople);
  const acceptedDroppedPeople = new Set<string>([
    ...filteredRows.droppedPeople,
    ...filteredLobbying.droppedPeople,
  ]);
  const rows: MoneyRows = { ...filteredRows.rows };
  if (applied.changed || filteredRows.changed || recomputeHolders) {
    // Rows left out by an override or accepted-directory filter change the comparisons (gate 13).
    rows.money_comparisons = recomputeComparisons(rows, holders, now);
  }
  rows.money_filings = filingsCited(rows, funding.facts, now, fallbackFilings);

  // Rule P: the topic overrides, the recounted lists and their published aggregates.
  const topicApplied = applyTopicOverrides(build.entity_topic_links, loop.overrides);
  rows.entity_topic_links = topicApplied.links;
  const lists = byIssueOrder(
    recountListed(build.issue_money_lists, rows.entity_topic_links),
    topicFiles.issueIds,
  );
  const partyOf = await resolvePartyOf(
    new Set(rows.finance_filer_links.map((link) => link.person_key)),
  );
  const equalTreatment: EqualTreatmentInput = {
    lists,
    links: rows.entity_topic_links,
    entities: rows.donor_entities,
    receipts: rows.money_receipts,
    financeLinks: rows.finance_filer_links,
    personCycles: rows.money_person_cycles,
    partyOf,
    asOf: ctx.today,
  };
  const aggregates = equalTreatmentAggregates(equalTreatment);
  rows.issue_money_lists = lists.map((list) => ({
    ...list,
    equal_treatment: aggregates.get(list.issue_id) ?? null,
  }));

  const topicOverrides = loop.overrides
    .filter(({ override }) => override.target_type === 'entity_topic_link')
    .map(({ override }) => ({ targetKey: override.target_key, reportId: override.report_id }));
  rows.label_changes = [
    ...labelChanges(
      previous,
      rows,
      changeCauses({
        previous,
        overrides: loop.overrides.map((o) => o.override),
        files,
        stateDonors,
      }),
      ctx.today,
    ),
    ...topicLabelChanges(
      previous?.rows.entity_topic_links ?? [],
      rows.entity_topic_links,
      topicOverrides,
      ctx.today,
      previous?.rows.label_changes ?? [],
    ),
  ];
  rows.override_resolutions = loop.overrideResolutions;
  rows.record_report_resolutions = loop.reportResolutions;

  const federal = rows.money_scopes.find((scope) => scope.scope === 'federal');
  const queue = topicLinesQueueOpen(
    rows.issue_money_lists,
    topicFiles.issueIds,
    federal?.topic_lines_live ?? false,
  );
  const checks: GateResult[] = [
    { name: 'topic_lines_queue_open', passed: !queue.open, detail: clipDetail(queue.detail) },
    topicReferencesCheck(
      rows.entity_topic_links,
      new Set(rows.donor_entities.map((entity) => entity.source_key)),
      rows.issue_money_lists,
      topicFiles.issueIds,
    ),
    ...withStateTotalsCheck(
      checkMoneyGates(rows, {
        currentOfficeholders: holders,
        previous,
        files,
        identityTerms: topicFiles.identityTerms,
        issueIds: topicFiles.issueIds,
      }),
      rows.money_person_cycles,
    ),
    gate15(filteredLobbying.rows, rows.donor_entities),
    readerSelftestCheck(rawChecks),
    personalDataCheck(rows),
  ];
  return {
    rows,
    postOverrideLinks,
    postOverridePersonCycles,
    lobbying: filteredLobbying.rows,
    acceptedDroppedPeople,
    acceptedCounts: {
      ...filteredRows.counts,
      stateLobbyingRows: filteredLobbying.dropped,
    },
    checks,
    disputeCounts: {
      ...loop.counts,
      ...applied.counts,
      ...(topicApplied.withdrawn > 0
        ? { entity_topic_link_withdrawn: topicApplied.withdrawn }
        : {}),
    },
    equalTreatment,
  };
}

const CHECK_DETAIL_MAX = 2000;

function clipDetail(text: string): string {
  return text.length <= CHECK_DETAIL_MAX ? text : `${text.slice(0, CHECK_DETAIL_MAX - 3)}...`;
}

/** JSON with every object's keys sorted, two-space indent and a final newline. */
function sortedJson(value: unknown): string {
  const sortKeys = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node.map(sortKeys);
    }
    if (typeof node === 'object' && node !== null) {
      return Object.fromEntries(
        Object.entries(node as Record<string, unknown>)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([key, child]) => [key, sortKeys(child)]),
      );
    }
    return node;
  };
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}

/** The greatest family version of the repository's rubric files (DATA-rubric); null with none. */
function repositoryRubricVersion(): string | null {
  return greatestRubricVersion(issueFamilyRows(loadRubricFilesSync(join(repoRoot(), 'data'))));
}

/** The checks whose failure stops the publish: the topic checks, gates 1 to 13 and 15, and the personal-data scan. */
function blocking(check: GateResult): boolean {
  return !check.passed;
}

/**
 * PIPE-money-bundle. Returns the checks it ran (a failed one names why nothing was published, or
 * that the promotion artifact failed after the bundle was published) and the published version.
 */
export async function runMoneyBundle(
  ctx: RunContext,
  opts: MoneyBundleOptions,
): Promise<MoneyBundleOutcome> {
  const files = opts.files ?? loadFundingFiles(repoRoot());
  const topicFiles = opts.topicFiles ?? loadTopicFiles(repoRoot());
  const stateRoot = opts.repoRoot ?? repoRoot();

  // 1. The deployed loader's revision (PIPE-bundle-writer).
  const loader = await readLoader(ctx, BUNDLE_SCHEMA_REVISION);
  if (loader.kind === 'missing') {
    return refused(ctx, 'loader_missing');
  }
  if (loader.kind === 'too_old') {
    return refused(ctx, 'loader_too_old');
  }

  // 1b. The accepted full edition's people keys, when available in the bucket.
  let accepted: AcceptedDirectory | null = null;
  if (opts.acceptedPeople !== undefined) {
    accepted =
      opts.acceptedPeople === null
        ? null
        : {
            version: 'explicit',
            manifestSha256: null,
            people: opts.acceptedPeople,
            federalHolders: null,
          };
  } else {
    try {
      accepted = await loadAcceptedDirectory(ctx, opts.clock);
    } catch (error) {
      if (error instanceof AcceptedDirectoryUnavailableError) {
        return refused(ctx, 'accepted_directory_unavailable', error.message);
      }
      throw error;
    }
  }

  // 2. Nothing new: the last good bundle stays.
  const fundingMeta = await readStageMeta(ctx.bucket, FUNDING_STAGE, MONEY_SCOPE);
  if (fundingMeta === null) {
    return refused(ctx, `input:${FUNDING_STAGE}`, 'no complete output');
  }
  // The state scopes: each state's newest complete output built from its reviewed table,
  // plus any scope whose output was incomplete so its last complete slice can be carried forward.
  const { states, incomplete: incompleteStates } = await readStateInputsWithIncomplete(
    ctx,
    stateRoot,
  );
  const lobbyingMetas = await readLobbyingMetas(ctx);
  // The last good categories output: a build that failed kept it (08 PIPE-runner).
  const categoriesMeta = await readStageMeta(ctx.bucket, CATEGORIES_STAGE, MONEY_SCOPE);
  const inputs = bundleInputs(
    fundingMeta,
    states,
    lobbyingMetas,
    categoriesMeta,
    accepted?.manifestSha256 ?? null,
  );
  const skip = await nothingNew(ctx, fundingMeta, inputs, {
    loaderUpdatedAt: loader.updatedAt,
    ...(opts.clock === undefined ? {} : { clock: opts.clock }),
  });
  if (skip !== null) {
    ctx.log.info('money.bundle_skipped', { reason: skip });
    return outcome([{ name: 'bundle_skipped', passed: true, detail: skip }], null);
  }
  const gitSha = checkoutGitSha();
  if (gitSha === null) {
    return refused(ctx, 'git_sha_missing');
  }

  // 3. Inputs.
  let funding: Awaited<ReturnType<typeof readFundingOutput>>;
  let topics: TopicOutput;
  let previous: PreviousBundle | null;
  let lobbying: LobbyingStateOutput[];
  let categories: CategoriesOutput | null;
  try {
    funding = await readFundingOutput(ctx, fundingMeta);
    topics = await readTopicOutput(ctx, fundingMeta);
    lobbying = await readLobbyingOutputs(ctx, lobbyingMetas);
    categories = await readCategoriesOutput(ctx, categoriesMeta);
    previous = await readPreviousBundle(ctx);
  } catch (error) {
    if (error instanceof CategoriesOutputInvalid) {
      return refused(ctx, `input:${CATEGORIES_STAGE}`, error.message);
    }
    if (error instanceof LobbyingOutputInvalid) {
      return refused(ctx, `input:${STATE_LOBBYING_STAGE}`, error.message);
    }
    if (error instanceof FundingOutputMissing) {
      return refused(ctx, `input:${FUNDING_STAGE}`, error.message);
    }
    if (error instanceof TopicOutputMissing) {
      // Built before rule P: run money-build again.
      return refused(ctx, 'input_missing:topics', error.message);
    }
    if (error instanceof PreviousBundleInvalid) {
      return refused(ctx, 'previous_bundle_invalid', error.message);
    }
    throw error;
  }
  const raw = await readRawChecks(ctx);
  const holders = accepted?.federalHolders ?? (await officeholders(ctx));
  const version = await freeVersion(ctx);
  // Every state's rows in one file; listed while any state has an output or the last bundle had it.
  const lobbyingRows = lobbying.flatMap((state) => state.rows);
  const lobbyingListed =
    lobbying.length > 0 ||
    (previous?.manifest.files.some((file) => file.name === LOBBYING_FILE) ?? false);

  // 4 to 7: the dispute loop, the overrides, the label changes, the cited filings and the checks,
  // over the federal rows (the federal scope with its category split) with each carried state's
  // rows after them.
  const federalWithSplit = withGiftFigures(
    withCategorySplit(funding.rows, categories?.split ?? null),
    categories?.giftFigures ?? null,
  );
  const recovered = await recoverFilingForms(
    ctx,
    funding.facts,
    citedFileNumbers({
      receipts: federalWithSplit.money_receipts,
      filers: federalWithSplit.money_filers,
    }),
    opts.backfillForms ? MANUAL_FORM_LIMIT : undefined,
  );
  if (!recovered.complete)
    return refused(ctx, 'unresolved_filing_forms', JSON.stringify(recovered.counts));
  type ScopeEvaluation = {
    readonly built: MoneyRows;
    readonly prepared: Prepared;
    readonly benchmarks: unknown[] | null;
    readonly benchmarkWinnersDropped: number;
    readonly spending: SpendingFiles | null;
    readonly spendingLinesDropped: number;
    readonly spendingPayeesDropped: number;
    readonly category: {
      rows: CategoryRows | null;
      checks: GateResult[];
      leftOutByAccepted: number;
    };
    readonly checks: GateResult[];
    readonly failed: GateResult[];
  };

  type CategoryResources = {
    readonly files: () => Promise<CategoryFiles>;
    readonly sources: () => Promise<readonly SourceEntry[]>;
    readonly cellsOf: () => Promise<(cycle: number) => Promise<CellsByCommittee>>;
  };
  let loadedCategoryFiles: CategoryFiles | null = null;
  let loadedSources: readonly SourceEntry[] | null = null;
  let cachedPartialsCells: ((cycle: number) => Promise<CellsByCommittee>) | null = null;
  const categoryResources: CategoryResources = {
    files: async () => {
      loadedCategoryFiles ??= opts.categoryFiles ?? (await loadCategoryFiles());
      return loadedCategoryFiles;
    },
    sources: async () => {
      loadedSources ??= opts.sources ?? (await loadSources());
      return loadedSources;
    },
    cellsOf: async () => {
      if (cachedPartialsCells === null) {
        cachedPartialsCells = partialsCells(ctx, await categoryResources.files());
      }
      return cachedPartialsCells;
    },
  };

  // Cache person party lookups across scope evaluations so per-state holdback checks do not
  // re-scan earlier stage files for every candidate state.
  const cachedParties = new Map<string, string | null>();
  let partyBaseLoaded = false;
  const resolvePartyOf = async (
    personKeys: ReadonlySet<string>,
  ): Promise<(personKey: string) => string | null> => {
    if (!partyBaseLoaded) {
      const initialKeys = new Set<string>(personKeys);
      for (const link of federalWithSplit.finance_filer_links) {
        if (typeof link.person_key === 'string') initialKeys.add(link.person_key);
      }
      for (const state of states) {
        for (const link of state.rows.finance_filer_links) {
          if (typeof link.person_key === 'string') initialKeys.add(link.person_key);
        }
      }
      const lookup = await loadPartyOf(ctx, initialKeys);
      for (const key of initialKeys) {
        cachedParties.set(key, lookup(key));
      }
      partyBaseLoaded = true;
    }
    const missing = new Set<string>();
    for (const key of personKeys) {
      if (!cachedParties.has(key)) missing.add(key);
    }
    if (missing.size > 0) {
      const extra = await loadPartyOf(ctx, missing);
      for (const key of missing) {
        cachedParties.set(key, extra(key));
      }
    }
    return (personKey) => cachedParties.get(personKey) ?? null;
  };

  type FederalSource = {
    readonly rows: MoneyRows;
    readonly topics: TopicOutput;
    readonly winBenchmarks: readonly Record<string, unknown>[] | null;
    readonly spendingLines: readonly Record<string, unknown>[] | null;
    readonly spendingPayees: readonly Record<string, unknown>[] | null;
    readonly categories: CategoriesOutput | null;
    readonly fallbackFilings: readonly BMoneyFiling[];
    readonly datasets: KindManifest['datasets'] | null;
  };
  const liveFederal: FederalSource = {
    rows: federalWithSplit,
    topics,
    winBenchmarks: funding.winBenchmarks,
    spendingLines: funding.spendingLines,
    spendingPayees: funding.spendingPayees,
    categories,
    fallbackFilings: [],
    datasets: null,
  };

  const evaluateScopes = async (
    candidateStates: readonly StateInput[],
    federalSource: FederalSource = liveFederal,
  ): Promise<ScopeEvaluation> => {
    const built = withStateRows(federalSource.rows, candidateStates);
    const prepared = await prepare(
      ctx,
      { rows: built, facts: recovered.rows },
      federalSource.topics,
      previous,
      raw.lines,
      files,
      topicFiles,
      opts.exportsDir,
      holders,
      stateDonorDecisions(candidateStates),
      lobbyingRows,
      accepted?.people ?? null,
      accepted?.federalHolders !== null && accepted?.federalHolders !== undefined,
      resolvePartyOf,
      federalSource.fallbackFilings,
    );
    const preAcceptedBenchmarks =
      accepted === null
        ? null
        : benchmarksOf(federalSource.winBenchmarks, prepared.postOverridePersonCycles);
    const benchmarks = benchmarksOf(federalSource.winBenchmarks, prepared.rows.money_person_cycles);
    const benchmarkWinnersDropped =
      accepted === null
        ? 0
        : Math.max(
            0,
            benchmarkWinnerCount(preAcceptedBenchmarks) - benchmarkWinnerCount(benchmarks),
          );
    const listed = spendingFiles(
      { lines: federalSource.spendingLines, payees: federalSource.spendingPayees },
      candidateStates,
      previous?.manifest.files.some((file) => file.name === 'money_spending_lines') ?? false,
    );
    let spending: SpendingFiles | null = null;
    let spendingLinesDropped = 0;
    let spendingPayeesDropped = 0;
    if (listed !== null) {
      const afterOverrides = withoutWithdrawnFilers(
        listed,
        built.finance_filer_links,
        prepared.postOverrideLinks,
      );
      if (accepted === null) {
        spending = afterOverrides;
      } else {
        const afterAccepted = filterSpendingByAcceptedPeople(
          afterOverrides,
          prepared.postOverrideLinks,
          prepared.rows.finance_filer_links,
        );
        spending = afterAccepted.files;
        spendingLinesDropped = afterAccepted.linesDropped;
        spendingPayeesDropped = afterAccepted.payeesDropped;
      }
    }
    const benchmarkChecks =
      benchmarks === null ? [] : [gate17(benchmarks, prepared.rows.money_person_cycles)];
    const spendingChecks = spending === null ? [] : [gate18(spending, prepared.rows)];
    const cheapChecks = [...prepared.checks, ...benchmarkChecks, ...spendingChecks];
    const cheapFailed = cheapChecks.filter(blocking);
    if (cheapFailed.length > 0) {
      return {
        built,
        prepared,
        benchmarks,
        benchmarkWinnersDropped,
        spending,
        spendingLinesDropped,
        spendingPayeesDropped,
        category: { rows: null, checks: [], leftOutByAccepted: 0 },
        checks: cheapChecks,
        failed: cheapFailed,
      };
    }
    const category = await categoryChecks(ctx, categoryResources, {
      output: federalSource.categories,
      states: candidateStates,
      previous,
      built,
      rows: prepared.rows,
      acceptedPeople: accepted?.people ?? null,
    });
    const checks = [...prepared.checks, ...category.checks, ...benchmarkChecks, ...spendingChecks];
    const gateFailed = checks.filter(blocking);
    if (gateFailed.length > 0) {
      return {
        built,
        prepared,
        benchmarks,
        benchmarkWinnersDropped,
        spending,
        spendingLinesDropped,
        spendingPayeesDropped,
        category,
        checks,
        failed: gateFailed,
      };
    }
    const schemaCheck = schemaCheckEncodedTables(
      prepared.rows,
      lobbyingListed ? prepared.lobbying : null,
      category.rows,
      benchmarks,
      spending,
    );
    if (!schemaCheck.passed) {
      const withSchema = [...checks, schemaCheck];
      return {
        built,
        prepared,
        benchmarks,
        benchmarkWinnersDropped,
        spending,
        spendingLinesDropped,
        spendingPayeesDropped,
        category,
        checks: withSchema,
        failed: [schemaCheck],
      };
    }
    return {
      built,
      prepared,
      benchmarks,
      benchmarkWinnersDropped,
      spending,
      spendingLinesDropped,
      spendingPayeesDropped,
      category,
      checks,
      failed: [],
    };
  };

  // Validate each state scope's row schemas before `prepare()` so a malformed state row can never
  // crash the national evaluation or slip past holdback into `encodeAll`.
  const schemaValidStates: StateInput[] = [];
  const preHeldBack: { state: StateInput; gates: string[]; carriedFrom: string | null }[] = [];
  for (const state of states) {
    const schemaErrors = validateStateInputSchema(state);
    if (schemaErrors.length > 0) {
      preHeldBack.push({ state, gates: ['state_schema_valid'], carriedFrom: null });
    } else {
      schemaValidStates.push(state);
    }
  }

  let activeStates: readonly StateInput[] = schemaValidStates;
  let activeFederal: FederalSource = liveFederal;
  let evaluation = await evaluateScopes(activeStates, activeFederal);

  // 8. The reports and the topic queues, before the gates decide, so a refused bundle or a
  // held-back state scope still leaves them for inspection.
  const reports = await copyReports(
    ctx,
    version,
    funding.reports,
    topics.queues,
    evaluation.prepared.disputeCounts,
    lobbying,
  );
  const stateReports = await copyStateReports(ctx, version, states);
  const categoryReports = await copyCategoryReports(ctx, version, categories);
  ctx.log.info('money.reports_copied', {
    version,
    files: reports + stateReports + categoryReports,
  });

  // Per-scope holdback:
  // 1) If one or more state scopes fail schema validation or a gate while federal passes, hold back
  //    only the failing states and carry forward their previous slice when available.
  // 2) If a state output was incomplete (`state_output_incomplete`), carry forward its previous
  //    complete slice when available so its tables do not vanish from the app.
  // 3) If the federal slice fails while state scopes exist and a previous published bundle holds
  //    last-accepted federal rows, fall back federal to those last accepted rows so healthy states
  //    still publish; without a previous bundle or state scopes, refuse cleanly.
  const holdbackChecks: GateResult[] = [];
  const previousScopesSet = new Set(previous?.manifest.scopes ?? []);
  const eligibleIncomplete =
    previous === null
      ? []
      : incompleteStates.filter(
          (scope) => previousScopesSet.has(scope) && !states.some((state) => state.state === scope),
        );
  const needsIsolation =
    evaluation.failed.length > 0 || preHeldBack.length > 0 || eligibleIncomplete.length > 0;
  if (needsIsolation && (states.length > 0 || eligibleIncomplete.length > 0)) {
    let federalEval = evaluation.failed.length === 0 ? null : await evaluateScopes([], liveFederal);
    let federalSource: FederalSource = liveFederal;
    let federalHeldBack: { gates: string[]; carriedFrom: string } | null = null;

    if (federalEval !== null && federalEval.failed.length > 0) {
      if (previous !== null && states.length > 0) {
        const carriedFederal = await extractPreviousFederalInputs(ctx, previous);
        if (carriedFederal !== null) {
          const carriedEval = await evaluateScopes([], carriedFederal);
          if (carriedEval.failed.length === 0) {
            federalHeldBack = {
              gates: federalEval.failed.map((check) => check.name),
              carriedFrom: previous.version,
            };
            federalSource = carriedFederal;
            federalEval = carriedEval;
          }
        }
      }
    }

    const federalHealthy = federalEval === null || federalEval.failed.length === 0;
    if (federalHealthy) {
      const keptStates: StateInput[] = [];
      const heldBack: { state: StateInput; gates: string[]; carriedFrom: string | null }[] = [
        ...preHeldBack,
      ];
      if (evaluation.failed.length > 0 || federalHeldBack !== null) {
        for (const state of schemaValidStates) {
          const single = await evaluateScopes([state], federalSource);
          if (single.failed.length === 0) {
            keptStates.push(state);
          } else {
            heldBack.push({
              state,
              gates: single.failed.map((check) => check.name),
              carriedFrom: null,
            });
          }
        }
      } else {
        keptStates.push(...schemaValidStates);
      }

      const incompleteCarried: { scope: string; carriedFrom: string }[] = [];
      if (previous !== null && (heldBack.length > 0 || eligibleIncomplete.length > 0)) {
        const previousStates = await extractPreviousStateInputs(
          ctx,
          previous,
          heldBack.map((item) => item.state),
          eligibleIncomplete,
        );
        for (const item of heldBack) {
          const carried = previousStates.get(item.state.state);
          if (carried === undefined) continue;
          if (validateStateInputSchema(carried).length > 0) continue;
          const singleCarried = await evaluateScopes([carried], federalSource);
          if (singleCarried.failed.length === 0) {
            keptStates.push(carried);
            item.carriedFrom = previous.version;
          }
        }
        for (const scope of eligibleIncomplete) {
          const carried = previousStates.get(scope);
          if (carried === undefined) continue;
          if (validateStateInputSchema(carried).length > 0) continue;
          const singleCarried = await evaluateScopes([carried], federalSource);
          if (singleCarried.failed.length === 0) {
            keptStates.push(carried);
            incompleteCarried.push({ scope, carriedFrom: previous.version });
          }
        }
        keptStates.sort((a, b) => (a.state < b.state ? -1 : a.state > b.state ? 1 : 0));
      }

      if (heldBack.length > 0 || incompleteCarried.length > 0 || federalHeldBack !== null) {
        const narrowed =
          keptStates.length === 0 && federalEval !== null
            ? federalEval
            : await evaluateScopes(keptStates, federalSource);
        if (narrowed.failed.length === 0) {
          if (federalHeldBack !== null) {
            ctx.log.warn('money.federal_scope_held_back', {
              gates: federalHeldBack.gates,
              carriedFrom: federalHeldBack.carriedFrom,
            });
            holdbackChecks.push({
              name: 'federal_scope_held_back',
              passed: true,
              detail: clipDetail(
                `federal (${federalHeldBack.gates.join(', ')}; kept ${federalHeldBack.carriedFrom})`,
              ),
            });
          }
          for (const item of heldBack) {
            ctx.log.warn('money.state_scope_held_back', {
              state: item.state.state,
              gates: item.gates,
              ...(item.carriedFrom !== null ? { carriedFrom: item.carriedFrom } : {}),
            });
          }
          for (const item of incompleteCarried) {
            ctx.log.warn('money.state_scope_held_back', {
              state: item.scope,
              gates: ['state_output_incomplete'],
              carriedFrom: item.carriedFrom,
            });
          }
          const stateDetails = [
            ...heldBack.map((item) =>
              item.carriedFrom !== null
                ? `${item.state.state} (${item.gates.join(', ')}; kept ${item.carriedFrom})`
                : `${item.state.state} (${item.gates.join(', ')})`,
            ),
            ...incompleteCarried.map(
              (item) => `${item.scope} (state_output_incomplete; kept ${item.carriedFrom})`,
            ),
          ];
          if (stateDetails.length > 0) {
            holdbackChecks.push({
              name: 'state_scope_held_back',
              passed: true,
              detail: clipDetail(stateDetails.join('; ')),
            });
          }
          activeStates = keptStates;
          activeFederal = federalSource;
          evaluation = narrowed;
        }
      }
    }
  }

  const {
    prepared,
    benchmarks,
    benchmarkWinnersDropped,
    spending,
    spendingLinesDropped,
    spendingPayeesDropped,
    category,
    failed,
  } = evaluation;
  const acceptedChecks: GateResult[] = [];
  if (accepted !== null) {
    const counts: AcceptedFilterCounts = {
      peopleDropped: prepared.acceptedDroppedPeople.size,
      ...prepared.acceptedCounts,
      moneyCategoryBreakdowns: category.leftOutByAccepted,
      moneySpendingLines: spendingLinesDropped,
      moneySpendingPayees: spendingPayeesDropped,
      moneyWinBenchmarkWinners: benchmarkWinnersDropped,
    };
    const droppedTotal = totalSetAside(counts);
    const logPayload = { fullVersion: accepted.version, ...counts, total: droppedTotal };
    if (droppedTotal > 0) {
      ctx.log.warn('money.accepted_directory_filtered', logPayload);
    } else {
      ctx.log.info('money.accepted_directory_filtered', logPayload);
    }
    await ctx.bucket.putBytes(
      bucketKeys.fundingReportKey(version, 'accepted-directory.json'),
      Buffer.from(
        `${JSON.stringify({ full_version: accepted.version, counts }, null, 2)}\n`,
        'utf8',
      ),
      'application/json',
    );
    acceptedChecks.push({
      name: 'accepted_directory',
      passed: true,
      detail: clipDetail(
        `full=${accepted.version}; people_dropped=${String(counts.peopleDropped)}; rows_set_aside=${String(droppedTotal)}`,
      ),
    });
  }
  const checks = [...evaluation.checks, ...holdbackChecks, ...acceptedChecks];
  if (failed.length > 0) {
    ctx.log.warn('money.bundle_refused', {
      reason: 'gates',
      gates: failed.map((check) => check.name),
    });
    return outcome(checks, null);
  }

  // 9 to 11: the files, ATTRIBUTION.md, the manifest last, then the pointer.
  let encoded: Encoded[];
  let manifest: KindManifest;
  let attribution: string;
  try {
    encoded = encodeAll(
      prepared.rows,
      lobbyingListed ? prepared.lobbying : null,
      category.rows,
      benchmarks,
      spending,
    );
    const datasets =
      activeFederal.datasets !== null
        ? { ...activeFederal.datasets }
        : {
            ...(await moneyDatasets(
              ctx,
              fundingMeta,
              raw.meta,
              funding.facts,
              prepared.rows,
              lobbying,
            )),
          };
    // Every carried state dataset used, with its edition and download date.
    for (const state of activeStates) {
      Object.assign(datasets, state.meta.datasets);
    }
    manifest = KindManifestSchema.parse({
      format: 'citizenrun-bundle',
      kind: 'money',
      version,
      schema_version: BUNDLE_SCHEMA_VERSION,
      schema_revision: BUNDLE_SCHEMA_REVISION,
      created_at: ctx.now.toISOString(),
      git_sha: gitSha,
      scopes: ['federal', ...activeStates.map((state) => state.state)],
      bodies: [],
      rule_version: null,
      rubric_version:
        opts.rubricVersion === undefined ? repositoryRubricVersion() : opts.rubricVersion,
      files: encoded.map((file) => ({
        name: file.name,
        part: '',
        path: `${file.name}.ndjson.gz`,
        sha256: file.sha256,
        bytes: file.bytes.byteLength,
        rows: file.rows,
      })),
      datasets,
      checks,
      reports_path: `reports/funding/${version}/`,
      attribution_path: `bundles/${version}/${ATTRIBUTION_FILE}`,
    });
    const tooLarge = manifestOverLimit(manifest);
    if (tooLarge !== null) {
      ctx.log.error('money.manifest_too_large', {
        bytes: tooLarge.bytes,
        limit: KIND_MANIFEST_MAX_BYTES,
      });
      return refused(ctx, 'manifest_too_large', tooLarge.detail);
    }
    attribution = renderMoneyAttribution(manifest, readSourcesFile());
  } catch (error) {
    if (
      error instanceof BundleRowInvalid ||
      error instanceof AttributionSourceMissing ||
      error instanceof z.ZodError
    ) {
      return refused(ctx, 'bundle_invalid', error.name);
    }
    throw error;
  }
  for (const file of encoded) {
    await ctx.bucket.putBytes(
      bucketKeys.bundleFile(version, `${file.name}.ndjson.gz`),
      file.bytes,
      'application/gzip',
    );
  }
  // The owner's per-committee copy, private (INV-86): never in the bundle, a report, the
  // artifact or a log; the log line carries the version and the number of committees only.
  const ownerCopy = equalTreatmentOwnerCopy({ ...prepared.equalTreatment, version });
  await ctx.bucket.putBytes(
    equalTreatmentKey(version),
    Buffer.from(sortedJson(ownerCopy), 'utf8'),
    'application/json',
  );
  ctx.log.info('money.equal_treatment_written', {
    version,
    committees: ownerCopy.issues.reduce((sum, issue) => sum + issue.committees.length, 0),
  });
  await ctx.bucket.putBytes(
    bucketKeys.bundleFile(version, ATTRIBUTION_FILE),
    Buffer.from(attribution, 'utf8'),
    'text/markdown; charset=utf-8',
  );
  await ctx.bucket.putJson(
    bucketKeys.bundleFile(version, MANIFEST_FILE),
    manifest,
    KindManifestSchema,
  );
  await ctx.bucket.putJson(
    moneyPointerKey(),
    {
      kind: 'money',
      version,
      manifest: bucketKeys.bundleFile(version, MANIFEST_FILE),
      published_at: ctx.now.toISOString(),
    },
    KindPointerSchema,
  );
  ctx.log.info('money.bundle_published', {
    version,
    files: encoded.length,
    rows: encoded.reduce((sum, file) => sum + file.rows, 0),
  });
  const result = {
    files: encoded.map((file) => ({ name: file.name, rows: file.rows, sha256: file.sha256 })),
    datasets: manifest.datasets,
  };

  // 12. The promotion artifact, complete: every money bundle is complete.
  if (opts.artifactDir !== null) {
    try {
      await writeArtifact(ctx, {
        dir: opts.artifactDir,
        kind: 'money',
        version,
        keys: requiredKindKeys(version, manifest),
        complete: true,
      });
    } catch (error) {
      ctx.log.error('money.artifact_failed', {
        version,
        error: error instanceof Error ? error.name : 'unknown',
      });
      // last-bundle.json is left as it was, so the next run publishes again with a new artifact.
      return outcome(
        [...checks, { name: 'promotion_artifact', passed: false, detail: 'not written' }],
        version,
        result,
      );
    }
  }

  // Last: the inputs this bundle was built from, for the next run's nothing-new rule.
  await ctx.bucket.putJson(
    bucketKeys.fundingStateKey('last-bundle.json'),
    {
      version,
      inputs,
      published_at: ctx.now.toISOString(),
    },
    LastBundleSchema,
  );
  return outcome(checks, version, result);
}

/**
 * Extracts the federal slice from the previous published money bundle so a failing federal build
 * can fall back to its last accepted rows while healthy state scopes continue publishing.
 */
async function extractPreviousFederalInputs(
  ctx: RunContext,
  previous: PreviousBundle,
): Promise<{
  readonly rows: MoneyRows;
  readonly topics: TopicOutput;
  readonly winBenchmarks: readonly Record<string, unknown>[] | null;
  readonly spendingLines: readonly Record<string, unknown>[] | null;
  readonly spendingPayees: readonly Record<string, unknown>[] | null;
  readonly categories: CategoriesOutput | null;
  readonly fallbackFilings: readonly BMoneyFiling[];
  readonly datasets: KindManifest['datasets'];
} | null> {
  const hasFile = (name: MoneyKindFileName): boolean =>
    previous.manifest.files.some((file) => file.name === name);
  const [
    prevEntityGroups,
    prevEntityNames,
    prevScopes,
    prevFilers,
    prevFilings,
    prevLinks,
    prevPersonCycles,
    prevComparisons,
    prevTopicLists,
    prevWinBenchmarks,
    prevSpendingLines,
    prevSpendingPayees,
    prevDonorCategories,
    prevBreakdowns,
  ] = await Promise.all([
    readPreviousLooseFile(ctx, previous.manifest, 'entity_groups'),
    readPreviousLooseFile(ctx, previous.manifest, 'donor_entity_names'),
    readPreviousLooseFile(ctx, previous.manifest, 'money_scopes'),
    readPreviousLooseFile(ctx, previous.manifest, 'money_filers'),
    readPreviousLooseFile(ctx, previous.manifest, 'money_filings'),
    readPreviousLooseFile(ctx, previous.manifest, 'finance_filer_links'),
    readPreviousLooseFile(ctx, previous.manifest, 'money_person_cycles'),
    readPreviousLooseFile(ctx, previous.manifest, 'money_comparisons'),
    readPreviousLooseFile(ctx, previous.manifest, 'issue_money_lists'),
    hasFile('money_win_benchmarks')
      ? readPreviousLooseFile(ctx, previous.manifest, 'money_win_benchmarks')
      : Promise.resolve(null),
    hasFile('money_spending_lines')
      ? readPreviousLooseFile(ctx, previous.manifest, 'money_spending_lines')
      : Promise.resolve(null),
    hasFile('money_spending_payees')
      ? readPreviousLooseFile(ctx, previous.manifest, 'money_spending_payees')
      : Promise.resolve(null),
    hasFile('donor_categories')
      ? readPreviousLooseFile(ctx, previous.manifest, 'donor_categories')
      : Promise.resolve(null),
    hasFile('money_category_breakdowns')
      ? readPreviousLooseFile(ctx, previous.manifest, 'money_category_breakdowns')
      : Promise.resolve(null),
  ]);
  const federalScopes = prevScopes.filter((row) => row['scope'] === 'federal');
  if (federalScopes.length !== 1) return null;
  const federalEntities = previous.rows.donor_entities.filter((row) => row.scope === 'federal');
  const federalEntityKeys = new Set(federalEntities.map((row) => row.source_key));
  const federalEntityNames = prevEntityNames.filter(
    (row) => typeof row['entity_key'] === 'string' && federalEntityKeys.has(row['entity_key']),
  );
  const federalLinks = prevLinks.filter((row) => row['scope'] === 'federal');
  const federalReceipts = previous.rows.money_receipts.filter((row) => row.scope === 'federal');
  const federalCycles = prevPersonCycles.filter((row) => row['scope'] === 'federal');
  const federalSpendingLines =
    prevSpendingLines === null
      ? null
      : prevSpendingLines.filter((row) => row['scope'] === 'federal');
  const federalLineKeys = new Set(
    (federalSpendingLines ?? [])
      .map((row) => row['source_key'])
      .filter((key): key is string => typeof key === 'string'),
  );
  const federalSpendingPayees =
    prevSpendingPayees === null
      ? null
      : prevSpendingPayees.filter(
          (row) =>
            typeof row['line_source_key'] === 'string' &&
            federalLineKeys.has(row['line_source_key']),
        );
  const federalCategories: CategoriesOutput | null =
    prevDonorCategories === null || prevBreakdowns === null
      ? null
      : {
          meta: {
            stage: CATEGORIES_STAGE,
            state: MONEY_SCOPE,
            run_id: previous.version,
            started_at: previous.created_at,
            finished_at: previous.created_at,
            git_sha: previous.manifest.git_sha,
            files: [],
            checks: [],
            datasets: {},
          },
          categories: prevDonorCategories,
          breakdowns: prevBreakdowns.filter((row) => row['scope'] === 'federal'),
          split: null,
          giftFigures: null,
          reports: [],
        };
  const rows: MoneyRows = {
    entity_groups: prevEntityGroups as unknown as MoneyRows['entity_groups'],
    donor_entities: federalEntities,
    donor_entity_names: federalEntityNames as unknown as MoneyRows['donor_entity_names'],
    entity_links: previous.rows.entity_links,
    money_scopes: federalScopes as unknown as MoneyRows['money_scopes'],
    money_filers: prevFilers as unknown as MoneyRows['money_filers'],
    money_filings: prevFilings as unknown as MoneyRows['money_filings'],
    finance_filer_links: federalLinks as unknown as MoneyRows['finance_filer_links'],
    money_receipts: federalReceipts,
    money_person_cycles: federalCycles as unknown as MoneyRows['money_person_cycles'],
    money_comparisons: prevComparisons as unknown as MoneyRows['money_comparisons'],
    entity_topic_links: previous.rows.entity_topic_links,
    issue_money_lists: prevTopicLists as unknown as MoneyRows['issue_money_lists'],
    label_changes: [],
    override_resolutions: [],
    record_report_resolutions: [],
  };
  return {
    rows,
    topics: {
      links: previous.rows.entity_topic_links,
      lists: prevTopicLists as unknown as TopicOutput['lists'],
      queues: [],
    },
    winBenchmarks: prevWinBenchmarks,
    spendingLines: federalSpendingLines,
    spendingPayees: federalSpendingPayees,
    categories: federalCategories,
    fallbackFilings: prevFilings as unknown as BMoneyFiling[],
    datasets: previous.manifest.datasets,
  };
}

/**
 * Extracts last-good per-state rows from the previous published money bundle for any held-back
 * or incomplete state scope that was present in that bundle, so a failing state keeps its
 * last-good rows instead of being deleted by the loader.
 */
async function extractPreviousStateInputs(
  ctx: RunContext,
  previous: PreviousBundle,
  heldStates: readonly StateInput[],
  incompleteScopes: readonly string[] = [],
): Promise<Map<string, StateInput>> {
  const out = new Map<string, StateInput>();
  const previousScopes = new Set(previous.manifest.scopes);
  const byScope = new Map<string, StateInput>();
  for (const state of heldStates) {
    if (previousScopes.has(state.state)) byScope.set(state.state, state);
  }
  const wantedScopes = new Set<string>(byScope.keys());
  for (const scope of incompleteScopes) {
    if (previousScopes.has(scope)) wantedScopes.add(scope);
  }
  if (wantedScopes.size === 0) {
    return out;
  }
  const [
    prevEntityNames,
    prevLinks,
    prevPersonCycles,
    prevScopes,
    prevBreakdowns,
    prevSpendingLines,
    prevSpendingPayees,
  ] = await Promise.all([
    readPreviousLooseFile(ctx, previous.manifest, 'donor_entity_names'),
    readPreviousLooseFile(ctx, previous.manifest, 'finance_filer_links'),
    readPreviousLooseFile(ctx, previous.manifest, 'money_person_cycles'),
    readPreviousLooseFile(ctx, previous.manifest, 'money_scopes'),
    readPreviousLooseFile(ctx, previous.manifest, 'money_category_breakdowns'),
    readPreviousLooseFile(ctx, previous.manifest, 'money_spending_lines'),
    readPreviousLooseFile(ctx, previous.manifest, 'money_spending_payees'),
  ]);
  for (const scope of wantedScopes) {
    const scopeRows = prevScopes.filter((row) => row['scope'] === scope);
    if (scopeRows.length !== 1) continue;
    const entities = previous.rows.donor_entities.filter((row) => row.scope === scope);
    const entityKeys = new Set(entities.map((row) => row.source_key));
    const names = prevEntityNames.filter(
      (row) => typeof row['entity_key'] === 'string' && entityKeys.has(row['entity_key']),
    );
    const links = prevLinks.filter((row) => row['scope'] === scope);
    const receipts = previous.rows.money_receipts.filter((row) => row.scope === scope);
    const personCycles = prevPersonCycles.filter((row) => row['scope'] === scope);
    const breakdowns = prevBreakdowns.filter((row) => row['scope'] === scope);
    const spendingLines = prevSpendingLines.filter((row) => row['scope'] === scope);
    const lineKeys = new Set(
      spendingLines
        .map((row) => row['source_key'])
        .filter((key): key is string => typeof key === 'string'),
    );
    const spendingPayees = prevSpendingPayees.filter(
      (row) => typeof row['line_source_key'] === 'string' && lineKeys.has(row['line_source_key']),
    );
    const existing = byScope.get(scope);
    const datasets: StageMeta['datasets'] = {};
    if (existing !== undefined) {
      for (const [key, fallback] of Object.entries(existing.meta.datasets)) {
        const prev = previous.manifest.datasets[key];
        datasets[key] = prev === undefined ? fallback : { ...prev };
      }
    }
    const rows: StateRows = {
      donor_entities: entities,
      donor_entity_names: names as unknown as StateRows['donor_entity_names'],
      finance_filer_links: links as unknown as StateRows['finance_filer_links'],
      money_receipts: receipts,
      money_person_cycles: personCycles as unknown as StateRows['money_person_cycles'],
      money_scopes: scopeRows as unknown as StateRows['money_scopes'],
    };
    const meta: StageMeta =
      existing !== undefined
        ? { ...existing.meta, datasets }
        : {
            stage: 's07-money-state',
            state: scope,
            run_id: previous.version,
            started_at: previous.created_at,
            finished_at: previous.created_at,
            git_sha: previous.manifest.git_sha,
            files: [],
            checks: [],
            datasets,
          };
    out.set(scope, {
      state: scope,
      meta,
      table: existing?.table ?? {
        state: scope,
        reviewedOn: null,
        donors: [],
        sha256: '0'.repeat(64),
      },
      rows,
      breakdowns,
      queue: existing?.queue ?? new Uint8Array(),
      report: existing?.report ?? new Uint8Array(),
      agreement: existing?.agreement ?? null,
      spendingLines,
      spendingPayees,
    });
  }
  return out;
}

/**
 * The bundle's category rows and their two checks, money_gate_16 and the five rule (none when the
 * bundle lists no category file). A person row whose person cycle an override withdrew is left out
 * with it and counted in the gate's detail.
 */
async function categoryChecks(
  ctx: RunContext,
  resources: {
    readonly files: () => Promise<CategoryFiles>;
    readonly sources: () => Promise<readonly SourceEntry[]>;
    readonly cellsOf: () => Promise<(cycle: number) => Promise<CellsByCommittee>>;
  },
  input: {
    readonly output: CategoriesOutput | null;
    readonly states: readonly StateInput[];
    readonly previous: PreviousBundle | null;
    readonly built: MoneyRows;
    readonly rows: MoneyRows;
    readonly acceptedPeople: ReadonlySet<string> | null;
  },
): Promise<{ rows: CategoryRows | null; checks: GateResult[]; leftOutByAccepted: number }> {
  const stateBreakdowns = input.states.flatMap((state) => state.breakdowns);
  const previousListed =
    input.previous?.manifest.files.some((file) => file.name === 'money_category_breakdowns') ??
    false;
  if (input.output === null && stateBreakdowns.length === 0 && !previousListed) {
    return { rows: null, checks: [], leftOutByAccepted: 0 };
  }
  const files = await resources.files();
  // The repository's scheme, for a bundle whose categories output does not exist yet.
  const scheme =
    input.output === null ? donorCategoryRows(files, await resources.sources()).rows : [];
  const assembled = assembleCategoryRows({
    output: input.output,
    stateBreakdowns,
    previousListed,
    schemeRows: () => scheme,
    builtPersonCycles: personCycleKeys(input.built.money_person_cycles),
    finalPersonCycles: personCycleKeys(input.rows.money_person_cycles),
    acceptedPeople: input.acceptedPeople,
  });
  const rows = assembled.rows;
  if (rows === null) {
    return { rows: null, checks: [], leftOutByAccepted: 0 };
  }
  const gate = categoryGate({
    categories: rows.donor_categories,
    breakdowns: rows.money_category_breakdowns,
    personCycles: personCycleKeys(input.rows.money_person_cycles),
    entities: new Set(input.rows.donor_entities.map((entity) => entity.source_key)),
  });
  const fiveRule = await fiveRuleCheck({
    breakdowns: rows.money_category_breakdowns,
    personCycles: input.rows.money_person_cycles,
    entities: input.rows.donor_entities,
    cellsOf: await resources.cellsOf(),
  });
  if (assembled.leftOut > 0) {
    ctx.log.info('money.category_rows_left_out', { rows: assembled.leftOut });
  }
  return {
    rows,
    leftOutByAccepted: assembled.leftOutByAccepted ?? 0,
    checks: [
      assembled.leftOut === 0
        ? gate
        : {
            ...gate,
            detail: `${gate.detail}; ${String(assembled.leftOut)} person rows left out with a withdrawn person cycle`,
          },
      fiveRule,
    ],
  };
}
