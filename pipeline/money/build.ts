// PIPE-money, stage `s07-funding` (`money-build`): composes the money builders over the newest
// outputs of `money-bulk`, `money-links`, `money-conduits` and `money-raw` into the ten B- files of
// the federal scope, the facts of every cited filing, the reports and the review queues. Statuses
// come before rows: a row of an `unreconciled` or `held` filer is never written. `--spending-only`
// (the daily run) rebuilds the spending rows and the facts that hang on them and copies every
// other row of the last good output unchanged. From 15 the build applies rule P between the rows
// and the entities (PIPE-money-topics) and writes the topic tables, queues and re-check dates.
// Logs carry counts and ids only.
import { IsoInstantSchema } from '@citizenrun/shared';
import { filerKey } from '@citizenrun/shared/funding';
import {
  BDonorEntityNameSchema,
  BDonorEntitySchema,
  BEntityGroupSchema,
  BEntityLinkSchema,
  BEntityTopicLinkSchema,
  BFinanceFilerLinkSchema,
  BIssueMoneyListSchema,
  BMoneyComparisonSchema,
  BMoneyFilerSchema,
  BMoneyPersonCycleSchema,
  BMoneyReceiptSchema,
  BMoneyScopeSchema,
  CycleSchema,
  KindPointerSchema,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { repoRoot } from '../lib/paths.ts';
import { FetcherUnavailableError, readStageMeta, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule, StageOutput, StageResult } from '../lib/runner.ts';
import { HOUSE_LDA_DATASET, HOUSE_LDA_FORMAT, refreshHouseLda } from '../sources/house-lda.ts';
import type { HouseLdaFormat, HouseLdaRead } from '../sources/house-lda.ts';
import { RawRunReportSchema } from './raw.ts';
import { ownSpendingOnlyBuild, writeOwnSpending } from './build-own-spending.ts';
import { previousOwnSpending, runOwnSpending } from './own-spending.ts';
import type { OwnSpendingBuild } from './own-spending.ts';
import {
  FUNDING_STAGE,
  MONEY_SCOPE,
  MissingInput,
  RAW_STAGE_ID,
  federalHolders,
  indexLinks,
  loadBulkInputs,
  loadConduitOutputs,
  loadConduitState,
  loadFilingsLog,
  loadLinkOutputs,
  loadLobbyistBundle,
  loadPlatformInputs,
  loadRawOutputs,
  loadCertifiedFederalResults,
  loadFederalHolderHistory,
  loadedPeriods,
  personOffices,
  requiredFile,
  stageFile,
  stageJson,
} from './build-inputs.ts';
import type {
  BulkInputs,
  LinkIndexes,
  LinkOutputs,
  PlatformInputs,
  RawOutputs,
} from './build-inputs.ts';
import { excludedFromConduits, platformCommittees, weeklyConduitTests } from './conduits.ts';
import {
  calendarCoverageEnd,
  fillBuildHeaders,
  loadFilingHeaders,
  makeCoverageEnd,
} from './coverage.ts';
import { buildComparisons } from './comparisons.ts';
import { committeeMaster, selectGivingRows } from './committee-master.ts';
import { buildDirectRows, byteOrder, throughOf } from './direct.ts';
import type { SourceRow } from './direct.ts';
import { firstDueDate } from './due-dates.ts';
import {
  buildEntities,
  connectedOrgResolver,
  gatherEntityEvidence,
  safeTransferNames,
} from './entities.ts';
import type { DisplayNameFinding, EntityBuild, ReceiptsMix } from './entities.ts';
import { runForm3lStep } from './form3l.ts';
import type { Form3lRunReport } from './form3l.ts';
import { applyRegistrants, proposeRegistrantLinks } from './lobbying.ts';
import type { RegistrantQueueItem } from './lobbying.ts';
import type { PlatformTotal } from './platforms.ts';
import {
  loadCertifiedSenateResults,
  loadCurrentOfficeholders,
  loadFederalElections,
  loadFederalExecutives,
  loadFederalFilings,
  loadFederalOffices,
  loadLegislators,
  loadPastLegislators,
  writeStageRows,
} from './inputs.ts';
import { federalCycles, filedCandidatesOf, readBulkRows } from './links.ts';
import { CnRowSchema } from './types.ts';
import { loadPublishedPeopleKeys } from '../records/inputs.ts';
import { windowLinks } from './window-links.ts';
import { cycleOfDate } from './period.ts';
import { REPORT_NAMES, REPORT_SCHEMAS, buildReports, reportFileName } from './reports.ts';
import type { HeldSpenderQueueItem, ReportName } from './reports.ts';
import { spendingSnapshot } from './spending-snapshot.ts';
import { buildSpendingRows } from './spending.ts';
import type { SpenderFacts, SpendingBuild } from './spending.ts';
import { buildWindows } from './windows.ts';
import type { WindowBuild } from './windows.ts';
import { hasReportCoveringCycle, line23FromBulk, line23FromRaw, spendStatusOf } from './status.ts';
import type { Line23Status, SpendStatus } from './status.ts';
import { loadTopicFiles, runTopicStep, TopicChecksFileSchema } from './topics-run.ts';
import type { TopicCheck, TopicStepInput, TopicStepReport } from './topics-run.ts';
import { TopicQueuesSchema } from './topics.ts';
import type {
  BEntityTopicLink,
  BIssueMoneyList,
  TopicBuild,
  TopicCommittee,
  TopicQueueFile,
} from './topics.ts';
import { FilingFactSchema } from './types.ts';
import {
  WIN_BENCHMARKS_FILE,
  WIN_BENCHMARKS_REPORT_FILE,
  WinBenchmarkReportSchema,
  winBenchmarks,
} from './win-benchmarks.ts';
import type { WinBenchmarkReport } from './win-benchmarks.ts';
import { BMoneyWinBenchmarkSchema } from '@citizenrun/shared/kinds';
import type { BMoneyWinBenchmark } from '@citizenrun/shared/kinds';
import type {
  BDonorEntity,
  BDonorEntityName,
  BEntityGroup,
  BEntityLink,
  BFinanceFilerLink,
  BMoneyComparison,
  BMoneyFiler,
  BMoneyPersonCycle,
  BMoneyReceipt,
  BMoneyScope,
  CmRow,
  CommitteeTxnRow,
  ConduitRecord,
  CoverageEndFn,
  FilingFact,
  FilingHeaderEntry,
  FilingLogEntry,
  RawCheckLine,
} from './types.ts';
import { appendAll } from '../lib/arrays.ts';

export type BuildOptions = {
  readonly spendingOnly: boolean;
  /** `--own-spending-only`: rebuild the own-spending files alone and copy the rest (D-945). */
  readonly ownSpendingOnly?: boolean;
  /** The House Clerk files' layout; HOUSE_LDA_FORMAT when absent (only a fixture build sets it). */
  readonly houseLdaFormat?: HouseLdaFormat | null;
};

/** What a test replaces: the funding files and the topic files (the command reads the repository's). */
export type BuildDeps = {
  readonly fundingFiles?: FundingFiles;
  readonly topicFiles?: TopicStepInput['files'];
};

/** The ten B- files of the build, in the order they are written. */
export const FUNDING_FILES = [
  'donor_entities',
  'donor_entity_names',
  'entity_groups',
  'entity_links',
  'money_scopes',
  'money_filers',
  'finance_filer_links',
  'money_receipts',
  'money_person_cycles',
  'money_comparisons',
] as const;
export type FundingFileName = (typeof FUNDING_FILES)[number];

export const FUNDING_SCHEMAS: { readonly [F in FundingFileName]: z.ZodType } = {
  donor_entities: BDonorEntitySchema,
  donor_entity_names: BDonorEntityNameSchema,
  entity_groups: BEntityGroupSchema,
  entity_links: BEntityLinkSchema,
  money_scopes: BMoneyScopeSchema,
  money_filers: BMoneyFilerSchema,
  finance_filer_links: BFinanceFilerLinkSchema,
  money_receipts: BMoneyReceiptSchema,
  money_person_cycles: BMoneyPersonCycleSchema,
  money_comparisons: BMoneyComparisonSchema,
};

/** The topic tables of the build (PIPE-money-topics), each a B- file of the `money` bundle. */
export const TOPIC_LINKS_FILE = 'entity_topic_links';
export const TOPIC_LISTS_FILE = 'issue_money_lists';
/** The topic queues, one per money block in issue sort order (step 7). */
export const TOPIC_QUEUES_FILE = 'topic-queues.json';
/** The monthly re-check dates (step 5), read back on the next run. */
export const TOPIC_CHECKS_FILE = 'topic-checks.json';

/** The cited filings' facts for `money_filings` (PIPE-money-bundle). */
export const FILING_FACTS_FILE = 'filing_facts';
/** The datasets the build itself read (from 16 `house-lda`), for the manifest (PIPE-money-bundle). */
export const DATASETS_BUILD_FILE = 'datasets-build.json';

export const DatasetsBuildSchema = z.strictObject({
  version: z.literal(1),
  datasets: z.record(
    z.string().regex(/^[a-z0-9-]+$/),
    z.strictObject({
      edition: z.string().min(1).max(40),
      downloaded_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      source_url: z.string().min(1).max(500),
    }),
  ),
});
export type DatasetsBuild = z.infer<typeof DatasetsBuildSchema>;
/** The build's one-row run report. */
export const BUILD_RUN_REPORT = 'run_report';

/** The checks whose failure keeps the last good `s07-funding` output. */
export const BUILD_BLOCKING_CHECKS = [
  'input',
  'current_cycle_loaded',
  'display_name_scan',
] as const;

/** At most this many file numbers per filer and cycle; the highest are kept. */
export const FILE_NUMBER_LIMIT = 2000;

/** Report types whose coverage end is read from the filing's header (PIPE-money). */
const HEADER_REPORT_TYPES: ReadonlySet<string> = new Set([
  '12P',
  '12G',
  '12R',
  '12S',
  '12C',
  '30G',
  '30R',
  '30S',
  'TER',
]);
const SPENDING_CHANNELS: ReadonlySet<string> = new Set([
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
]);
const IE_CHANNELS: ReadonlySet<string> = new Set(['ie_support', 'ie_oppose']);
const CODED_TYPES: ReadonlySet<string> = new Set(['24K', '24Z']);
const SPENDING_TYPES: ReadonlySet<string> = new Set(['24E', '24A', '24F', '24N']);
const TRANSFER_TYPES: ReadonlySet<string> = new Set(['18G', '24G']);
const CANDIDATE_TYPES: ReadonlySet<string> = new Set(['H', 'S', 'P']);
/** `CMTE_FILING_FREQ` of a terminated or administratively terminated committee. */
const TERMINATED: ReadonlySet<string> = new Set(['T', 'A']);

const Count = z.int().min(0);

/** The run report's topic block: the scan's counts and, per issue, queued, listed and rejected. */
const TopicsReportSchema = z.strictObject({
  hits: Count,
  skipped_kind: Count,
  dropped_by_exclusion: Count,
  groundings: z.strictObject({
    grounded: Count,
    ungrounded: Count,
    copy_missing: Count,
    copy_hash_differs: Count,
  }),
  rechecks: z.strictObject({ made: Count, deferred: Count, gone: Count }),
  withdrawn_without_basis: Count,
  /** Issues whose money block has no scan term yet (the empty draft): no row, no scan. */
  empty_blocks: z.array(z.string().min(1).max(60)),
  issues: z.record(
    z.string().min(1).max(60),
    z.strictObject({ queued: Count, listed: Count, rejected: Count }),
  ),
});

const FileNumber = z.int().min(1).max(99_999_999);
const CommitteeId = z.string().regex(/^C\d{8}$/);

/** The run report's Form 3L block (PIPE-money-3l): counts, file numbers and committee ids only. */
const Form3lReportSchema = z.strictObject({
  ok: z.boolean(),
  copied_forward: z.boolean(),
  list_source: z.enum(['api', 'keyless', 'mixed']),
  listed: Count,
  read: Count,
  from_cache: Count,
  unfetched: z.array(FileNumber).max(10_000),
  faults: z
    .array(
      z.strictObject({
        file_number: FileNumber,
        reason: z.string().min(1).max(60),
        line: z.int().min(1).nullable(),
      }),
    )
    .max(10_000),
  unlisted: Count,
  superseded: Count,
  contained: Count,
  overlaps: z.array(z.strictObject({ recipient: CommitteeId, cycle: CycleSchema })).max(10_000),
  no_id_bundlers: Count,
  recipient_not_campaign: Count,
  suppressed: Count,
  bundler_no_status: Count,
  bundler_unreconciled: Count,
  rows: Count,
  lobbyist_totals_stored: Count,
  lobbyist_totals_under_five: Count,
  thresholds_missing: z.array(z.int().min(2000).max(2100)).max(200),
  lookups_skipped: z.array(z.string().min(1).max(60)).max(20),
});
export type Form3lReport = z.infer<typeof Form3lReportSchema>;

/** The run report's House Clerk block (PIPE-money-lobbying): faults, counts and entity keys only. */
const HouseLdaReportSchema = z.strictObject({
  faults: z.array(z.string().min(1).max(120)).max(100),
  ld203_reports: Count,
  ld203_lobbyist_reports_skipped: Count,
  ld2_registrants: Count,
  registrants_applied: Count,
  registrants_copied_forward: Count,
  not_found: z.array(z.string().min(1).max(200)).max(20_000),
  joins: z.record(z.string().min(1).max(200), z.enum(['house', 'senate', 'none'])),
  queue: z.strictObject({
    items: Count,
    pac_names: Count,
    matched: Count,
    not_entity: Count,
    already_reviewed: Count,
  }),
});
export type HouseLdaReport = z.infer<typeof HouseLdaReportSchema>;

/** The run report's platform block (PIPE-money-platforms): counts of persons and platforms only. */
const PlatformTotalsRunSchema = z.strictObject({
  entries: Count,
  persons: Count,
  left_out: z.strictObject({
    campaign_unread: Count,
    small: Count,
    pending: Count,
    not_positive: Count,
    not_platform_entity: Count,
  }),
  periods_without_conduits_output: Count,
});
export type PlatformTotalsRun = z.infer<typeof PlatformTotalsRunSchema>;

/** `stage-out/s07-funding/US/run_report.ndjson.gz`: counts and ids only. */
export const BuildRunReportSchema = z.strictObject({
  version: z.literal(1),
  run_id: z.string().min(1).max(64),
  generated_at: IsoInstantSchema,
  mode: z.enum(['full', 'spending_only']),
  current_cycle: CycleSchema,
  counts: z.record(z.string().min(1).max(60), Count),
  dropped: z.record(z.string().min(1).max(60), Count),
  headers_read: Count,
  headers_pending: Count,
  lookups_skipped: Count,
  lookups_skipped_ids: z.array(z.string().min(1).max(80)).max(1000),
  /** Null on a `--spending-only` run, which copies the topic files. */
  topics: TopicsReportSchema.nullable(),
  /** From 16; null on a `--spending-only` run, which copies the Form 3L rows and columns. */
  form3l: Form3lReportSchema.nullable(),
  /** From 16; null on a `--spending-only` run, which reads no House Clerk file. */
  house_lda: HouseLdaReportSchema.nullable(),
  /** From 16; null on a `--spending-only` run, which copies the person cycles. */
  platform_totals: PlatformTotalsRunSchema.nullable(),
});
export type BuildRunReport = z.infer<typeof BuildRunReportSchema>;

// ---------------------------------------------------------------------------------------------
// Pure parts

/** A committee's line 23 facts for one cycle, as the filer row and the direct builder read them. */
export type FilerLine23 = {
  readonly status: Line23Status;
  readonly summaryCents: number | null;
  readonly summaryThrough: string | null;
  /** The raw checks line when the status comes from a raw read (`reconciled`, `unreconciled`). */
  readonly raw: RawCheckLine | null;
  /** The committee's coded 24K and 24Z rows: their sum, count, reports' latest end and file numbers. */
  readonly coded: {
    readonly cents: number;
    readonly rows: number;
    readonly through: string | null;
    readonly fileNumbers: readonly number[];
  };
};

export type FilerInputs = {
  readonly cycles: readonly number[];
  readonly entities: readonly BDonorEntity[];
  readonly rows: readonly BMoneyReceipt[];
  readonly spenders: readonly SpenderFacts[];
  /** The spending status `statusFor` gives a spender with independent-expenditure facts. */
  readonly statusFor: (facts: SpenderFacts) => SpendStatus;
  readonly line23: (committeeId: string, cycle: number) => FilerLine23;
  /** By filer key, `<entity key>|<cycle>`. */
  readonly receiptsMix: ReadonlyMap<string, ReceiptsMix>;
  readonly tolerances: FundingFiles['tolerances'];
  readonly now: string;
  /** Called for a filer whose file numbers passed the limit, with the count left out. */
  readonly onCapped?: (entityKey: string, cycle: number, dropped: number) => void;
};

function nonNegative(cents: number | null): number | null {
  return cents === null || cents < 0 ? null : cents;
}

/**
 * The `money_filers` rows (T-money_filers): one per committee entity and cycle that has a
 * row, a spending fact or a rule-M qualification. Pure.
 */
export function composeFilers(input: FilerInputs): BMoneyFiler[] {
  const loaded = new Set(input.cycles);
  const rowsOf = new Map<string, BMoneyReceipt[]>();
  for (const row of input.rows) {
    const key = `${row.entity_key}|${String(row.cycle)}`;
    const list = rowsOf.get(key);
    if (list === undefined) {
      rowsOf.set(key, [row]);
    } else {
      list.push(row);
    }
  }
  const factsOf = new Map(input.spenders.map((f) => [`${f.committeeId}|${String(f.cycle)}`, f]));
  const tolerance = new Map(
    input.tolerances.map((t) => [`${t.entity}|${String(t.cycle)}`, t.tolerance_bp]),
  );
  const out: BMoneyFiler[] = [];
  for (const entity of input.entities) {
    const committeeId = entity.fec_committee_id;
    if (entity.entity_type !== 'fec_committee' || committeeId === null) {
      continue;
    }
    const cycles = new Set<number>();
    for (const cycle of loaded) {
      if (
        rowsOf.has(`${entity.source_key}|${String(cycle)}`) ||
        factsOf.has(`${committeeId}|${String(cycle)}`) ||
        (entity.is_major === true && entity.major_cycle === cycle)
      ) {
        cycles.add(cycle);
      }
    }
    for (const cycle of [...cycles].sort((a, b) => a - b)) {
      const rows = rowsOf.get(`${entity.source_key}|${String(cycle)}`) ?? [];
      const facts = factsOf.get(`${committeeId}|${String(cycle)}`) ?? null;
      const line = input.line23(committeeId, cycle);
      const spendingRows = rows.filter((row) => SPENDING_CHANNELS.has(row.channel));
      // A spending row carries its filer's spending status (gate 2), so the rows decide it first.
      const spendStatus: SpendStatus | null =
        (spendingRows[0]?.filer_status as SpendStatus | undefined) ??
        (facts === null ? null : input.statusFor(facts));
      const raw = line.raw;
      const fileNumbers = new Set<number>();
      for (const row of rows) {
        for (const n of row.source_files ?? []) {
          fileNumbers.add(n);
        }
      }
      for (const n of raw === null ? line.coded.fileNumbers : raw.fileNumbers) {
        fileNumbers.add(n);
      }
      let numbers = [...fileNumbers].sort((a, b) => a - b);
      if (numbers.length > FILE_NUMBER_LIMIT) {
        input.onCapped?.(entity.source_key, cycle, numbers.length - FILE_NUMBER_LIMIT);
        numbers = numbers.slice(numbers.length - FILE_NUMBER_LIMIT);
      }
      const mix = input.receiptsMix.get(filerKey(entity.source_key, cycle));
      const periodicThrough = facts?.periodicThrough ?? null;
      out.push(
        BMoneyFilerSchema.parse({
          source_key: filerKey(entity.source_key, cycle),
          entity_key: entity.source_key,
          cycle,
          line23_summary_cents: nonNegative(line.summaryCents),
          line23_summary_through: line.summaryThrough,
          line23_itemised_cents:
            raw === null
              ? nonNegative(line.coded.cents)
              : nonNegative(raw.checks.reduce((sum, check) => sum + check.rowsCents, 0)),
          itemised_from: raw === null ? 'bulk' : 'raw',
          itemised_through: raw === null ? line.coded.through : raw.through,
          line23_status: line.status,
          ie_summary_cents: nonNegative(facts?.reportedCents ?? null),
          ie_summary_through: facts?.reportedThrough ?? null,
          ie_itemised_cents: facts === null ? null : nonNegative(facts.periodicCents),
          ie_periodic_through: periodicThrough,
          // A notice is counted against the last periodic report held; with none it has no "after".
          ie_notice_cents:
            periodicThrough === null ? null : nonNegative(facts?.noticeCentsAfterCutoff ?? null),
          ie_candidate_count:
            facts === null || facts.reportedCents === null ? null : facts.candidateCount,
          spend_status: spendStatus,
          refunds_reported_cents: raw === null ? null : nonNegative(raw.line16Cents),
          receipts_cents: nonNegative(mix?.receiptsCents ?? null),
          receipts_individuals_cents: nonNegative(mix?.individualsCents ?? null),
          receipts_orgs_cents: nonNegative(mix?.orgsCents ?? null),
          receipts_individual_contributors: mix?.contributors ?? null,
          tolerance_bp: tolerance.get(`${entity.source_key}|${String(cycle)}`) ?? null,
          raw_filings:
            raw === null
              ? null
              : [...raw.checks]
                  .sort(
                    (a, b) =>
                      byteOrder(a.coverageFrom, b.coverageFrom) || a.fileNumber - b.fileNumber,
                  )
                  .map((check) => ({
                    file_number: check.fileNumber,
                    form: check.form,
                    coverage_from: check.coverageFrom,
                    coverage_through: check.coverageThrough,
                    amends: check.amends,
                    line23_cents: check.line23Cents,
                    rows_cents: check.rowsCents,
                    rows: check.rows,
                    own_cents: check.ownCents,
                    earmark_cents: check.earmarkCents,
                  })),
          file_numbers: numbers,
          checked_at: input.now,
        }),
      );
    }
  }
  return out.sort((a, b) => byteOrder(a.source_key, b.source_key));
}

export type ScopeInputs = {
  readonly scopes: FundingFiles['scopes'];
  /** The periods the build loaded; `federal.cycles` when absent (PIPE-money "Cycles"). */
  readonly loaded?: readonly number[];
  readonly ruleM: FundingFiles['ruleM'];
  readonly currentCycle: number;
  /** Per cycle: the latest coverage end in the cycle's committee summary file, null when not read. */
  readonly summaryThrough: ReadonlyMap<number, string | null>;
  /** Per cycle: the earliest edition date of its three spending files, null when one was not read. */
  readonly spendingThrough: ReadonlyMap<number, string | null>;
  readonly now: string;
};

/** The federal `money_scopes` row (T-money_scopes). Pure. */
export function composeScope(input: ScopeInputs): BMoneyScope {
  const federal = input.scopes.find((scope) => scope.scope === 'federal');
  if (federal === undefined) {
    throw new Error('scopes.yaml has no federal entry');
  }
  const cycles = [...(input.loaded ?? federal.cycles)];
  const periods = cycles.map((cycle) => ({
    cycle,
    summary_through: input.summaryThrough.get(cycle) ?? null,
    spending_through: input.spendingThrough.get(cycle) ?? null,
  }));
  const through = periods.reduce<string | null>(
    (latest, p) =>
      p.summary_through !== null && (latest === null || p.summary_through > latest)
        ? p.summary_through
        : latest,
    null,
  );
  const ruleM = {
    direct_cents: input.ruleM.direct_cents,
    independent_cents: input.ruleM.independent_cents,
    earmarked_cents: input.ruleM.earmarked_cents,
    window: input.ruleM.window,
    kept_for: input.ruleM.kept_for,
    excluded: input.ruleM.excluded,
  };
  const ruleUrl =
    (federal.itemisation_threshold_cents ?? null) !== null &&
    (federal.itemisation_rule_url ?? null) !== null
      ? (federal.itemisation_rule_url ?? null)
      : null;
  return BMoneyScopeSchema.parse({
    source_key: 'federal',
    scope: 'federal',
    topic_lines_live: federal.topic_lines_live,
    topics_matched_on: null,
    cycles,
    current_cycle: input.currentCycle,
    through,
    periods,
    window_rule: 'fec_period',
    rule_m: ruleM,
    official_hosts: null,
    totals_as_filed: false,
    state_site_url: null,
    itemisation_rule_url: ruleUrl,
    checked_at: input.now,
  });
}

export type FilingFactInputs = {
  readonly cited: Iterable<number>;
  readonly headers: ReadonlyMap<number, FilingHeaderEntry>;
  readonly log: ReadonlyMap<number, FilingLogEntry>;
  readonly ie: readonly {
    fileNumber: number;
    spenderId: string;
    previousFileNumber: number | null;
  }[];
  readonly txns: readonly CommitteeTxnRow[];
  readonly commCosts: readonly { fileNumber: number; committeeId: string }[];
  readonly ec: readonly { fileNumber: number | null; committeeId: string }[];
  /** `${cycle}|${committeeId}`. */
  readonly cm: ReadonlyMap<string, CmRow>;
};

/**
 * The form of a filing known only from a bulk row, which carries none, by the filer's committee
 * type (PIPE-money-bundle): `H` or `S` file Form 3, `P` Form 3P, every other committee
 * Form 3X. The forms are those of the FEC's list of electronic filing forms
 * (https://www.fec.gov/help-candidates-and-committees/forms/, read 2026-12-04): Form 3 for House
 * and Senate campaigns, 3P for presidential campaigns, 3X for every other committee, 5 for
 * independent expenditures by persons other than committees, 7 for communication costs, 9 for
 * electioneering communications and 24 for the 24- and 48-hour reports.
 */
export function formOfCommitteeType(type: string | null): string {
  if (type === 'H' || type === 'S') {
    return 'F3';
  }
  return type === 'P' ? 'F3P' : 'F3X';
}

function yearOfDate(date: string | null): number | null {
  return date === null ? null : Number(date.slice(0, 4));
}

/**
 * One `FilingFact` per cited file number, from the header cache, then the filings log, then the
 * independent-expenditure file for a notice, then the bulk row that cites it. A number no source
 * knows is left out and returned in `unknown`. Pure.
 */
export function filingFacts(input: FilingFactInputs): { facts: FilingFact[]; unknown: number[] } {
  const typeOf = (committeeId: string): string | null => {
    for (const [key, row] of input.cm) {
      if (key.endsWith(`|${committeeId}`) && row.type !== null) {
        return row.type;
      }
    }
    return null;
  };
  const inCm = new Set([...input.cm.values()].map((row) => row.committeeId));
  const bulkRow = new Map<number, CommitteeTxnRow>();
  for (const row of [...input.txns].sort(
    (a, b) =>
      a.fileNumber - b.fileNumber ||
      byteOrder(a.committeeId, b.committeeId) ||
      byteOrder(a.date ?? '', b.date ?? ''),
  )) {
    if (!bulkRow.has(row.fileNumber)) {
      bulkRow.set(row.fileNumber, row);
    }
  }
  const notice = new Map<number, (typeof input.ie)[number]>();
  for (const row of input.ie) {
    // A report that also holds periodic rows is a periodic report, never a notice.
    if (!bulkRow.has(row.fileNumber) && !notice.has(row.fileNumber)) {
      notice.set(row.fileNumber, row);
    }
  }
  const commCost = new Map(input.commCosts.map((row) => [row.fileNumber, row.committeeId]));
  const ec = new Map<number, string>();
  for (const row of input.ec) {
    if (row.fileNumber !== null) {
      ec.set(row.fileNumber, row.committeeId);
    }
  }
  const facts: FilingFact[] = [];
  const unknown: number[] = [];
  for (const n of [...new Set(input.cited)].sort((a, b) => a - b)) {
    const header = input.headers.get(n);
    const log = input.log.get(n);
    const ie = notice.get(n);
    const bulk = bulkRow.get(n);
    let fact: FilingFact | null = null;
    if (header !== undefined) {
      fact = {
        fileNumber: n,
        filerCommitteeId: header.committeeId,
        form: header.form,
        reportType: header.reportCode,
        coverageFrom: header.coverageFrom,
        coverageThrough: header.coverageThrough,
        amends: header.amends,
        source: 'header',
      };
    } else if (log !== undefined) {
      fact = {
        fileNumber: n,
        filerCommitteeId: log.committeeId,
        form: log.form,
        reportType: log.reportType,
        coverageFrom: log.coverageFrom,
        coverageThrough: log.coverageThrough,
        amends: null,
        source: 'log',
      };
    } else if (ie !== undefined) {
      fact = {
        fileNumber: n,
        filerCommitteeId: ie.spenderId,
        form: inCm.has(ie.spenderId) ? 'F24' : 'F5',
        reportType: null,
        coverageFrom: null,
        coverageThrough: null,
        amends: ie.previousFileNumber === n ? null : ie.previousFileNumber,
        source: 'notice',
      };
    } else if (bulk !== undefined) {
      const year = yearOfDate(bulk.date);
      fact = {
        fileNumber: n,
        filerCommitteeId: bulk.committeeId,
        form: formOfCommitteeType(typeOf(bulk.committeeId)),
        reportType: bulk.reportType,
        coverageFrom: null,
        coverageThrough:
          bulk.reportType === null || year === null
            ? null
            : calendarCoverageEnd(bulk.reportType, year),
        amends: null,
        source: 'bulk',
      };
    } else if (commCost.has(n) || ec.has(n)) {
      // The communication-cost and electioneering files name the form they come from.
      const filer = commCost.get(n) ?? ec.get(n) ?? '';
      fact = {
        fileNumber: n,
        filerCommitteeId: filer,
        form: commCost.has(n) ? 'F7' : 'F9',
        reportType: null,
        coverageFrom: null,
        coverageThrough: null,
        amends: null,
        source: 'bulk',
      };
    }
    if (fact === null) {
      unknown.push(n);
    } else {
      facts.push(FilingFactSchema.parse(fact));
    }
  }
  return { facts, unknown };
}

/** The run report's Form 3L block from `Form3lRunReport`: snake case, counts and ids only. */
export function form3lReport(
  report: Form3lRunReport,
  ok: boolean,
  copiedForward: boolean,
): Form3lReport {
  return Form3lReportSchema.parse({
    ok,
    copied_forward: copiedForward,
    list_source: report.listSource,
    listed: report.listed,
    read: report.read,
    from_cache: report.fromCache,
    unfetched: [...report.unfetched].sort((a, b) => a - b),
    faults: report.faults.map((fault) => ({
      file_number: fault.fileNumber,
      reason: fault.reason,
      line: fault.line,
    })),
    unlisted: report.unlisted,
    superseded: report.superseded,
    contained: report.contained,
    overlaps: report.overlaps.map((pair) => ({ recipient: pair.recipient, cycle: pair.cycle })),
    no_id_bundlers: report.noIdBundlers,
    recipient_not_campaign: report.recipientNotCampaign,
    suppressed: report.suppressed,
    bundler_no_status: report.bundlerNoStatus,
    bundler_unreconciled: report.bundlerUnreconciled,
    rows: report.rows,
    lobbyist_totals_stored: report.lobbyistTotalsStored,
    lobbyist_totals_under_five: report.lobbyistTotalsUnderFive,
    thresholds_missing: [...report.thresholdsMissing],
    lookups_skipped: [...report.lookupsSkipped],
  });
}

/** The individual lobbyists' Form 3L columns of a person and period, by `${person}|${cycle}`. */
export type Form3lColumns = ReadonlyMap<string, { count: number | null; cents: number | null }>;

/**
 * Sets each federal person cycle's `form3l_lobbyist_count` and `form3l_lobbyist_cents` from
 * `columns`; both null for a person and period it does not list (T-money_person_cycles). Pure.
 */
export function withForm3lColumns(
  personCycles: readonly BMoneyPersonCycle[],
  columns: Form3lColumns,
): BMoneyPersonCycle[] {
  return personCycles.map((cycle) => {
    const value =
      cycle.scope === 'federal'
        ? (columns.get(`${cycle.person_key}|${String(cycle.cycle)}`) ?? null)
        : null;
    const count = value?.count ?? null;
    const cents = count === null ? null : (value?.cents ?? null);
    if (cycle.form3l_lobbyist_count === count && cycle.form3l_lobbyist_cents === cents) {
      return cycle;
    }
    return BMoneyPersonCycleSchema.parse({
      ...cycle,
      form3l_lobbyist_count: count,
      form3l_lobbyist_cents: cents,
    });
  });
}

export type PlatformTotalsInputs = {
  readonly personCycles: readonly BMoneyPersonCycle[];
  readonly links: readonly BFinanceFilerLink[];
  /** Per period with a conduits output: the campaigns the stream read and its lines. */
  readonly byCycle: PlatformInputs['byCycle'];
  /** The build's periods. */
  readonly cycles: readonly number[];
  /** The entity keys of the build's entities flagged `is_platform`. */
  readonly platformEntities: ReadonlySet<string>;
};

/**
 * Each covered federal person cycle's `platform_totals` (PIPE-money-platforms;
 * T-money_person_cycles): per platform a line of one of the person's P- or
 * A-linked campaigns names, the campaigns' `total` lines summed, written only when every campaign
 * was read by the stream, none has a `small` or `pending_conduit_rows` line for it, the sum is
 * above zero, the count five or more, and the platform is an entity flagged `is_platform`. Every
 * other person cycle has `[]`. The report counts persons and platforms, never an amount. Pure.
 */
export function composePlatformTotals(input: PlatformTotalsInputs): {
  personCycles: BMoneyPersonCycle[];
  report: PlatformTotalsRun;
} {
  const campaignsOf = new Map<string, Set<string>>();
  for (const link of input.links) {
    if (
      link.scope === 'federal' &&
      link.filer_kind === 'fec_committee' &&
      link.fec_committee_id !== null &&
      (link.fec_designation === 'P' || link.fec_designation === 'A')
    ) {
      const key = `${link.person_key}|${String(link.cycle)}`;
      const set = campaignsOf.get(key) ?? new Set<string>();
      set.add(link.fec_committee_id);
      campaignsOf.set(key, set);
    }
  }
  const linesOf = new Map<string, PlatformTotal[]>();
  for (const [cycle, period] of input.byCycle) {
    for (const line of period.lines) {
      const key = `${String(cycle)}|${line.campaign_committee_id}`;
      const list = linesOf.get(key) ?? [];
      list.push(line);
      linesOf.set(key, list);
    }
  }
  const leftOut = {
    campaign_unread: 0,
    small: 0,
    pending: 0,
    not_positive: 0,
    not_platform_entity: 0,
  };
  let entries = 0;
  let persons = 0;
  const personCycles = input.personCycles.map((cycle) => {
    const period = input.byCycle.get(cycle.cycle);
    const totals: BMoneyPersonCycle['platform_totals'] = [];
    if (cycle.scope === 'federal' && cycle.coverage === 'covered' && period !== undefined) {
      const campaigns = [
        ...(campaignsOf.get(`${cycle.person_key}|${String(cycle.cycle)}`) ?? []),
      ].sort(byteOrder);
      const lines = campaigns.flatMap(
        (campaign) => linesOf.get(`${String(cycle.cycle)}|${campaign}`) ?? [],
      );
      const platformIds = [...new Set(lines.map((line) => line.platform_committee_id))].sort(
        byteOrder,
      );
      for (const platform of platformIds) {
        if (campaigns.some((campaign) => !period.covered.has(campaign))) {
          leftOut.campaign_unread += 1;
          continue;
        }
        const mine = lines.filter((line) => line.platform_committee_id === platform);
        if (mine.some((line) => line.status === 'small')) {
          leftOut.small += 1;
          continue;
        }
        if (mine.some((line) => line.status === 'pending_conduit_rows')) {
          leftOut.pending += 1;
          continue;
        }
        let cents = 0;
        let rows = 0;
        for (const line of mine) {
          cents += line.cents ?? 0;
          rows += line.rows ?? 0;
        }
        if (cents <= 0 || rows < 5) {
          leftOut.not_positive += 1;
          continue;
        }
        const entityKey = `fec:${platform}`;
        if (!input.platformEntities.has(entityKey)) {
          leftOut.not_platform_entity += 1;
          continue;
        }
        totals.push({ entity_key: entityKey, amount_cents: cents, contribution_count: rows });
      }
    }
    totals.sort((a, b) => byteOrder(a.entity_key, b.entity_key));
    entries += totals.length;
    persons += totals.length > 0 ? 1 : 0;
    if (JSON.stringify(totals) === JSON.stringify(cycle.platform_totals)) {
      return cycle;
    }
    return BMoneyPersonCycleSchema.parse({ ...cycle, platform_totals: totals });
  });
  return {
    personCycles,
    report: {
      entries,
      persons,
      left_out: leftOut,
      periods_without_conduits_output: input.cycles.filter((c) => !input.byCycle.has(c)).length,
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The build

type Outputs = {
  entities: BDonorEntity[];
  names: BDonorEntityName[];
  groups: BEntityGroup[];
  entityLinks: BEntityLink[];
  scope: BMoneyScope;
  filers: BMoneyFiler[];
  financeLinks: BFinanceFilerLink[];
  receipts: BMoneyReceipt[];
  personCycles: BMoneyPersonCycle[];
  comparisons: BMoneyComparison[];
  facts: FilingFact[];
  reports: { name: ReportName; json: unknown }[];
  report: BuildRunReport;
  findings: DisplayNameFinding[];
  /** The four topic files; null when a `--spending-only` run's last good output has none. */
  topics: TopicOutputs | null;
  /** The datasets the build read itself (`house-lda`). */
  datasetsBuild: DatasetsBuild;
  /** The build's non-blocking checks (`form3l`, `house_lda`). */
  checks: StageResult['checks'];
  /** PIPE-money-win-benchmarks' rows and report; null when a `--spending-only` run's last good output has none. */
  winBenchmarks: WinBenchmarkBuild | null;
};

type WinBenchmarkBuild = { rows: BMoneyWinBenchmark[]; report: WinBenchmarkReport };

/** PIPE-money-win-benchmarks after PIPE-money-windows (D-943), over the build's person cycles. */
async function winBenchmarkStep(
  ctx: RunContext,
  shared: Shared,
  personCycles: readonly BMoneyPersonCycle[],
): Promise<WinBenchmarkBuild> {
  const holders = await loadFederalHolderHistory(ctx, shared.offices);
  const built = winBenchmarks({
    elections: shared.elections.map((e) => ({
      source_key: e.electionKey,
      office_key: e.officeKey,
      election_date: e.date,
      kind: e.kind as WinBenchmarkElectionKind,
    })),
    results: await loadCertifiedFederalResults(ctx, shared.offices),
    // The filings output states no `won` status (a filing's status ends at `advanced`), so the
    // holder rules name the winners (a newly seated holder, or a re-elected incumbent) until a
    // candidacy source that states one is read.
    candidacies: [],
    holders: holders.map((h) => ({
      officeKey: h.office_key,
      personKey: h.person_key,
      since: h.since,
      until: h.until,
    })),
    personCycles,
    offices: new Map(
      shared.offices.map((o) => [
        o.officeKey,
        { officeTypeId: o.officeType, state: o.state, level: 'federal' as const },
      ]),
    ),
    checkedAt: shared.now,
  });
  ctx.log.info('money.win_benchmarks', {
    rows: built.report.counts.rows,
    groupsUnderFloor: built.report.counts.groups_under_floor,
    winnerUnknown: built.report.counts.winner_unknown,
    moneyMissing: built.report.counts.money_missing,
  });
  return built;
}

type WinBenchmarkElectionKind = Parameters<typeof winBenchmarks>[0]['elections'][number]['kind'];

/** The last good output's benchmarks and report, for `--spending-only` to copy; null when it has none. */
async function previousWinBenchmarks(ctx: RunContext): Promise<WinBenchmarkBuild | null> {
  const meta = await readStageMeta(ctx.bucket, FUNDING_STAGE, MONEY_SCOPE);
  if (
    meta === null ||
    !meta.files.some((file) => file.name === WIN_BENCHMARKS_FILE) ||
    !meta.files.some((file) => file.name === WIN_BENCHMARKS_REPORT_FILE)
  ) {
    return null;
  }
  const rows = await stageFile(ctx, FUNDING_STAGE, WIN_BENCHMARKS_FILE, BMoneyWinBenchmarkSchema);
  const report = await stageFile(
    ctx,
    FUNDING_STAGE,
    WIN_BENCHMARKS_REPORT_FILE,
    WinBenchmarkReportSchema,
  );
  return rows === null || report?.[0] === undefined ? null : { rows, report: report[0] };
}

type TopicOutputs = {
  links: BEntityTopicLink[];
  lists: BIssueMoneyList[];
  queues: TopicQueueFile[];
  checks: TopicCheck[];
};

function failed(name: string, detail: string): StageResult {
  return {
    files: [],
    checks: [{ name, passed: false, detail: detail.slice(0, 2000) }],
    datasets: {},
  };
}

function bySourceKey<T extends { source_key: string }>(rows: T[]): T[] {
  return rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
}

const isSpending = (row: BMoneyReceipt): boolean => SPENDING_CHANNELS.has(row.channel);

/** The cached headers' file numbers, by listing the cache folder. */
async function cachedHeaderNumbers(ctx: RunContext): Promise<Set<number>> {
  const sample = bucketKeys.filingHeaderKey(1);
  const prefix = sample.slice(0, sample.length - '1.json'.length);
  const out = new Set<number>();
  for await (const info of ctx.bucket.list(prefix)) {
    const match = /^(\d+)\.json$/.exec(info.key.slice(prefix.length));
    if (match?.[1] !== undefined) {
      out.add(Number(match[1]));
    }
  }
  return out;
}

/** The last published `money` bundle's rule-M facts, by entity key (none on the first build). */
async function previousMajorOf(
  ctx: RunContext,
): Promise<
  Map<string, { cycle: number; channel: 'direct' | 'independent' | 'earmarked'; cents: number }>
> {
  const out = new Map<
    string,
    { cycle: number; channel: 'direct' | 'independent' | 'earmarked'; cents: number }
  >();
  const pointer = await ctx.bucket.readIndexFile(
    `${bucketKeys.bundlesIndexPrefix()}money.json`,
    KindPointerSchema,
  );
  if (pointer === null) {
    return out;
  }
  const found = await ctx.bucket.getStream(
    bucketKeys.bundleFile(pointer.version, 'donor_entities.ndjson.gz'),
  );
  if (found === null) {
    return out;
  }
  for await (const entity of readNdjsonGz(found.body, BDonorEntitySchema)) {
    if (
      entity.is_major === true &&
      entity.major_cycle !== null &&
      entity.major_channel !== null &&
      entity.major_amount_cents !== null
    ) {
      out.set(entity.source_key, {
        cycle: entity.major_cycle,
        channel: entity.major_channel,
        cents: entity.major_amount_cents,
      });
    }
  }
  return out;
}

/** The last published `money` bundle's topic links; none on the first build or before 15. */
async function previousTopicLinks(ctx: RunContext): Promise<BEntityTopicLink[]> {
  const pointer = await ctx.bucket.readIndexFile(
    `${bucketKeys.bundlesIndexPrefix()}money.json`,
    KindPointerSchema,
  );
  if (pointer === null) {
    return [];
  }
  const found = await ctx.bucket.getStream(
    bucketKeys.bundleFile(pointer.version, `${TOPIC_LINKS_FILE}.ndjson.gz`),
  );
  if (found === null) {
    return [];
  }
  const out: BEntityTopicLink[] = [];
  try {
    for await (const row of readNdjsonGz(found.body, BEntityTopicLinkSchema)) {
      out.push(row);
    }
  } catch {
    ctx.log.warn('money.input_missing', {
      stage: 'bundle',
      scope: MONEY_SCOPE,
      file: TOPIC_LINKS_FILE,
    });
    return [];
  }
  return out;
}

/** A JSON file of the last complete `s07-funding` output, checked against `_meta.json`; else null. */
function previousFundingJson<T>(
  ctx: RunContext,
  name: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  return stageJson(ctx, FUNDING_STAGE, name, schema);
}

function topicsReport(
  files: TopicStepInput['files'],
  build: TopicBuild,
  step: TopicStepReport,
): z.infer<typeof TopicsReportSchema> {
  return {
    hits: step.hits,
    skipped_kind: step.skippedKind,
    dropped_by_exclusion: step.droppedByExclusion,
    groundings: { ...step.groundings },
    rechecks: { ...step.rechecks },
    withdrawn_without_basis: build.withdrawnWithoutBasis,
    empty_blocks: files.blocks.filter((b) => b.scanTerms.length === 0).map((b) => b.issueId),
    issues: Object.fromEntries(build.queues.map((q) => [q.issue_id, { ...q.counts }])),
  };
}

/** Everything the full build and the spending-only build share, read once. */
type Shared = {
  files: FundingFiles;
  cycles: number[];
  currentCycle: number;
  emptyCycles: ReadonlySet<number>;
  bulk: BulkInputs;
  linkOut: LinkOutputs;
  idx: LinkIndexes;
  log: FilingLogEntry[];
  logByNumber: Map<number, FilingLogEntry>;
  logByCommittee: Map<string, FilingLogEntry[]>;
  offices: Awaited<ReturnType<typeof loadFederalOffices>>;
  elections: Awaited<ReturnType<typeof loadFederalElections>>;
  holders: Awaited<ReturnType<typeof loadCurrentOfficeholders>>;
  filed: ReturnType<typeof filedCandidatesOf>;
  headersRead: number;
  headersPending: number[];
  headers: Map<number, FilingHeaderEntry>;
  coverageEnd: CoverageEndFn;
  now: string;
};

async function readShared(
  ctx: RunContext,
  files: FundingFiles,
  cycles: number[],
  currentCycle: number,
  emptyCycles: ReadonlySet<number>,
): Promise<Shared> {
  const bulk = await loadBulkInputs(ctx, cycles, undefined, emptyCycles);
  const linkOut = await loadLinkOutputs(ctx);
  const idx = indexLinks(linkOut.links);
  const log = await loadFilingsLog(ctx);
  const logByNumber = new Map<number, FilingLogEntry>();
  const logByCommittee = new Map<string, FilingLogEntry[]>();
  for (const entry of log) {
    if (!logByNumber.has(entry.fileNumber)) {
      logByNumber.set(entry.fileNumber, entry);
    }
    const list = logByCommittee.get(entry.committeeId) ?? [];
    list.push(entry);
    logByCommittee.set(entry.committeeId, list);
  }
  const offices = await loadFederalOffices(ctx);
  const elections = await loadFederalElections(ctx, offices);
  const holders = await loadCurrentOfficeholders(ctx, offices);
  const filed = filedCandidatesOf(await loadFederalFilings(ctx, offices), elections);

  // Headers: the election-keyed and termination reports behind the rows whose end is not known,
  // the spenders' periodic reports first and the direct rows' latest reports next.
  const cached = await cachedHeaderNumbers(ctx);
  const wanted: { committeeId: string; fileNumber: number; filedOn: string | null }[] = [];
  const seen = new Set<number>();
  // A report keyed to an election or a termination has no calendar end; nor has a calendar report
  // whose rows carry no transaction date, because the calendar end needs the rows' year.
  const calendarKnown = (row: CommitteeTxnRow): boolean =>
    row.reportType !== null &&
    !HEADER_REPORT_TYPES.has(row.reportType.toUpperCase()) &&
    row.date !== null &&
    calendarCoverageEnd(row.reportType, Number(row.date.slice(0, 4))) !== null;
  const want = (rows: readonly CommitteeTxnRow[]): void => {
    for (const row of [...rows].sort((a, b) => b.fileNumber - a.fileNumber)) {
      if (
        calendarKnown(row) ||
        seen.has(row.fileNumber) ||
        cached.has(row.fileNumber) ||
        (logByNumber.get(row.fileNumber)?.coverageThrough ?? null) !== null
      ) {
        continue;
      }
      seen.add(row.fileNumber);
      wanted.push({
        committeeId: row.committeeId,
        fileNumber: row.fileNumber,
        filedOn: logByNumber.get(row.fileNumber)?.filedOn ?? null,
      });
    }
  };
  want(bulk.txns.filter((row) => row.transactionType === '24E' || row.transactionType === '24A'));
  want(bulk.txns.filter((row) => !SPENDING_TYPES.has(row.transactionType)));
  let headersRead = 0;
  let headersPending: number[] = [];
  if (wanted.length > 0) {
    const result = await fillBuildHeaders(ctx, wanted);
    headersRead = result.read;
    headersPending = result.pending;
    const pending = new Set(headersPending);
    for (const { fileNumber } of wanted) {
      if (!pending.has(fileNumber)) cached.add(fileNumber);
    }
  }
  const used = new Set<number>([
    ...bulk.txns.map((row) => row.fileNumber),
    ...bulk.ie.map((row) => row.fileNumber),
    ...bulk.commCosts.map((row) => row.fileNumber),
  ]);
  const headers = await loadFilingHeaders(
    ctx,
    [...cached].filter((n) => used.has(n)),
  );
  return {
    files,
    cycles,
    currentCycle,
    emptyCycles,
    bulk,
    linkOut,
    idx,
    log,
    logByNumber,
    logByCommittee,
    offices,
    elections,
    holders,
    filed,
    headersRead,
    headersPending,
    headers,
    coverageEnd: makeCoverageEnd(headers, logByNumber),
    now: ctx.now.toISOString(),
  };
}

/** The cached headers of `numbers` not yet in the headers map, added to it. */
async function addCachedHeaders(
  ctx: RunContext,
  shared: Shared,
  numbers: Iterable<number>,
): Promise<void> {
  const wanted = [...new Set(numbers)].filter((n) => !shared.headers.has(n));
  if (wanted.length === 0) {
    return;
  }
  const cached = await cachedHeaderNumbers(ctx);
  const more = await loadFilingHeaders(
    ctx,
    wanted.filter((n) => cached.has(n)),
  );
  for (const [n, header] of more) {
    shared.headers.set(n, header);
  }
}

type Form3lOutcome = {
  rows: BMoneyReceipt[];
  columns: Form3lColumns;
  /** The Form 3L file numbers the rows and the stored lobbyists' totals rest on. */
  cited: number[];
  report: Form3lReport;
  check: StageResult['checks'][number];
};

/**
 * Step 8 of PIPE-money (PIPE-money-3l): the Form 3L rows and the lobbyists' columns. When a
 * threshold year is missing, the previous complete output's `bundled_3l` rows and columns of the
 * periods still loaded are copied forward (a copied row takes its bundler's status of this build,
 * and one whose bundler has none or is unreconciled is left out), and `form3l` fails.
 */
async function form3lStep(
  ctx: RunContext,
  shared: Shared,
  input: {
    links: readonly BFinanceFilerLink[];
    earmarked: readonly BMoneyReceipt[];
    lineStatus: (committeeId: string, cycle: number) => Line23Status | null;
  },
): Promise<Form3lOutcome> {
  const result = await runForm3lStep(ctx, {
    cycles: shared.cycles,
    links: input.links,
    earmarked: input.earmarked,
    thresholds: shared.files.form3lThresholds,
    log: shared.log,
    lobbyistBundle: await loadLobbyistBundle(ctx),
    lineStatus: input.lineStatus,
    now: shared.now,
  });
  if (result.ok) {
    const columns = new Map<string, { count: number | null; cents: number | null }>();
    for (const total of result.lobbyistTotals) {
      columns.set(`${total.personKey}|${String(total.cycle)}`, {
        count: total.count,
        cents: total.cents,
      });
    }
    return {
      rows: result.rows,
      columns,
      cited: result.citedFileNumbers,
      report: form3lReport(result.report, true, false),
      check: { name: 'form3l', passed: true, detail: `${String(result.rows.length)} rows` },
    };
  }
  const loaded = new Set(shared.cycles);
  const rows: BMoneyReceipt[] = [];
  for (const row of (await stageFile(
    ctx,
    FUNDING_STAGE,
    'money_receipts',
    BMoneyReceiptSchema,
    (r) => r.channel === 'bundled_3l' && loaded.has(r.cycle),
  )) ?? []) {
    const status = row.committee_id === null ? null : input.lineStatus(row.committee_id, row.cycle);
    if (status === null || status === 'unreconciled') {
      continue;
    }
    rows.push(
      status === row.filer_status
        ? row
        : BMoneyReceiptSchema.parse({ ...row, filer_status: status }),
    );
  }
  const columns = new Map<string, { count: number | null; cents: number | null }>();
  for (const cycle of (await stageFile(
    ctx,
    FUNDING_STAGE,
    'money_person_cycles',
    BMoneyPersonCycleSchema,
    (p) => p.scope === 'federal' && loaded.has(p.cycle) && p.form3l_lobbyist_count !== null,
  )) ?? []) {
    columns.set(`${cycle.person_key}|${String(cycle.cycle)}`, {
      count: cycle.form3l_lobbyist_count,
      cents: cycle.form3l_lobbyist_cents,
    });
  }
  const years = result.report.thresholdsMissing.map(String).join(', ');
  ctx.log.warn('money.form3l_copied_forward', {
    rows: rows.length,
    columns: columns.size,
    thresholdsMissing: result.report.thresholdsMissing,
  });
  return {
    rows,
    columns,
    cited: [...new Set(rows.flatMap((row) => row.source_files ?? []))].sort((a, b) => a - b),
    report: form3lReport(result.report, false, true),
    check: {
      name: 'form3l',
      passed: false,
      detail: `no Form 3L threshold for ${years}; the previous rows and totals are copied forward`,
    },
  };
}

type RegistrantOutcome = {
  entities: BDonorEntity[];
  queue: RegistrantQueueItem[];
  report: HouseLdaReport;
  datasets: DatasetsBuild['datasets'];
  check: StageResult['checks'][number];
};

/**
 * The House Clerk files and the registrant fields (PIPE-money-lobbying; PIPE-money-entities):
 * reads `house-lda`, sets the three fields of each entity with a reviewed entry, and queues the
 * matches of the LD-203 PAC names. When the LD-203 half is not read, each still-reviewed entity
 * keeps its fields from the previous complete output. A fault is the non-blocking `house_lda`.
 */
async function registrantStep(
  ctx: RunContext,
  shared: Shared,
  format: HouseLdaFormat | null,
  entities: readonly BDonorEntity[],
): Promise<RegistrantOutcome> {
  let read: HouseLdaRead;
  try {
    read = await refreshHouseLda(ctx, format);
  } catch (error) {
    if (!(error instanceof FetcherUnavailableError)) {
      throw error;
    }
    read = { ld203: null, ld2: null, dataset: null, faults: ['fetcher_unavailable'] };
  }
  const reviewed = shared.files.ldaRegistrants;
  const ld2 = read.ld2?.registrants ?? null;
  let next: BDonorEntity[];
  let notFound: string[] = [];
  let joins: Record<string, 'house' | 'senate' | 'none'> = {};
  let copied = 0;
  if (read.ld203 === null) {
    const reviewedKeys = new Set(reviewed.map((entry) => entry.entity));
    const previous = new Map(
      (
        (await stageFile(ctx, FUNDING_STAGE, 'donor_entities', BDonorEntitySchema, (e) =>
          reviewedKeys.has(e.source_key),
        )) ?? []
      ).map((e) => [e.source_key, e] as const),
    );
    next = entities.map((entity) => {
      const before = previous.get(entity.source_key);
      if (before === undefined || before.lda_registrant_ids === null) {
        return entity;
      }
      copied += 1;
      return BDonorEntitySchema.parse({
        ...entity,
        lda_registrant_ids: before.lda_registrant_ids,
        lda_registrant_name: before.lda_registrant_name,
        lda_issue_codes: before.lda_issue_codes,
      });
    });
  } else {
    const applied = applyRegistrants({ entities, reviewed, reports: read.ld203.reports, ld2 });
    next = applied.entities;
    notFound = applied.notFound;
    joins = applied.joins;
  }
  const entityCommittees = new Set(
    next.map((e) => e.fec_committee_id).filter((id): id is string => id !== null),
  );
  const proposed = proposeRegistrantLinks({
    reports: read.ld203?.reports ?? [],
    cm: shared.bulk.cmRows,
    entityCommittees,
    reviewed,
    ld2,
  });
  const report = HouseLdaReportSchema.parse({
    faults: [...read.faults],
    ld203_reports: read.ld203?.reports.length ?? 0,
    ld203_lobbyist_reports_skipped: read.ld203?.lobbyistReportsSkipped ?? 0,
    ld2_registrants: ld2?.size ?? 0,
    registrants_applied: next.filter((e) => e.lda_registrant_ids !== null).length,
    registrants_copied_forward: copied,
    not_found: notFound,
    joins: Object.fromEntries(Object.entries(joins).sort(([a], [b]) => byteOrder(a, b))),
    queue: {
      items: proposed.queue.length,
      pac_names: proposed.counts.pacNames,
      matched: proposed.counts.matched,
      not_entity: proposed.counts.notEntity,
      already_reviewed: proposed.counts.alreadyReviewed,
    },
  });
  const datasets: DatasetsBuild['datasets'] =
    read.dataset === null
      ? {}
      : {
          [HOUSE_LDA_DATASET]: {
            edition: read.dataset.edition,
            downloaded_on: read.dataset.downloadedOn,
            source_url: read.dataset.sourceUrl,
          },
        };
  return {
    entities: next,
    queue: proposed.queue,
    report,
    datasets,
    check:
      read.faults.length === 0
        ? { name: 'house_lda', passed: true, detail: 'read' }
        : { name: 'house_lda', passed: false, detail: read.faults.join(', ').slice(0, 2000) },
  };
}

/** The raw checks lines and raw headers added to the headers map, for the raw filers' facts. */
async function withRawHeaders(ctx: RunContext, shared: Shared, raw: RawOutputs): Promise<void> {
  const numbers = new Set<number>();
  for (const line of raw.checks.values()) {
    for (const n of line.fileNumbers) {
      if (!shared.headers.has(n)) {
        numbers.add(n);
      }
    }
  }
  for (const row of raw.rows) {
    for (const n of row.source_files ?? []) {
      if (!shared.headers.has(n)) {
        numbers.add(n);
      }
    }
  }
  if (numbers.size === 0) {
    return;
  }
  const cached = await cachedHeaderNumbers(ctx);
  const more = await loadFilingHeaders(
    ctx,
    [...numbers].filter((n) => cached.has(n)),
  );
  for (const [n, header] of more) {
    shared.headers.set(n, header);
  }
}

/** The line 23 facts of a committee and cycle, memoised (PIPE-money-status). */
function line23Facts(
  shared: Shared,
  raw: RawOutputs,
  ctx: RunContext,
): (committeeId: string, cycle: number) => FilerLine23 {
  const tolerance = new Map(
    shared.files.tolerances.map((t) => [`${t.entity}|${String(t.cycle)}`, t.tolerance_bp]),
  );
  const coded = new Map<string, CommitteeTxnRow[]>();
  for (const row of shared.bulk.txns) {
    if (!row.memo && CODED_TYPES.has(row.transactionType)) {
      const key = `${String(row.cycle)}|${row.committeeId}`;
      const list = coded.get(key) ?? [];
      list.push(row);
      coded.set(key, list);
    }
  }
  const memo = new Map<string, FilerLine23>();
  return (committeeId, cycle) => {
    const key = `${String(cycle)}|${committeeId}`;
    const known = memo.get(key);
    if (known !== undefined) {
      return known;
    }
    const summary = shared.bulk.summaries.get(key);
    const rows = coded.get(key) ?? [];
    const sources: SourceRow[] = rows.map((row) => ({
      fileNumber: row.fileNumber,
      filer: row.committeeId,
      reportType: row.reportType,
      date: row.date,
    }));
    const codedFacts = {
      cents: rows.reduce((sum, row) => sum + row.amountCents, 0),
      rows: rows.length,
      through: throughOf(sources, shared.coverageEnd).through,
      fileNumbers: [...new Set(rows.map((row) => row.fileNumber))].sort((a, b) => a - b),
    };
    const line = raw.checks.get(key);
    let value: FilerLine23;
    if (line !== undefined && (line.outcome === 'reconciled' || line.outcome === 'unreconciled')) {
      value = {
        status: line23FromRaw(
          line.checks,
          tolerance.get(`fec:${committeeId}|${String(cycle)}`) ?? null,
        ),
        summaryCents: summary?.line23Cents ?? null,
        summaryThrough: summary?.coverageEnd ?? null,
        raw: line,
        coded: codedFacts,
      };
    } else {
      const cm = shared.bulk.cm.get(key);
      value = {
        status: line23FromBulk({
          summaryCents: summary?.line23Cents ?? null,
          codedCents: codedFacts.cents,
          codedRows: codedFacts.rows,
          hasReportCoveringCycle: hasReportCoveringCycle(
            committeeId,
            cycle,
            summary,
            shared.logByCommittee.get(committeeId) ?? [],
          ),
          firstDue: firstDueDate(cycle, {
            type: cm?.type ?? null,
            filingFrequency: cm?.filingFrequency ?? null,
          }),
          today: ctx.today,
          terminated: cm?.filingFrequency !== null && TERMINATED.has(cm?.filingFrequency ?? ''),
        }),
        summaryCents: summary?.line23Cents ?? null,
        summaryThrough: summary?.coverageEnd ?? null,
        raw: null,
        coded: codedFacts,
      };
    }
    memo.set(key, value);
    return value;
  };
}

/** The spending status of a spender with independent-expenditure facts (PIPE-money-status). */
function statusForOf(shared: Shared, ctx: RunContext): (facts: SpenderFacts) => SpendStatus {
  return (facts) => {
    const key = `${String(facts.cycle)}|${facts.committeeId}`;
    const cm = shared.bulk.cm.get(key);
    return spendStatusOf({
      held: facts.held,
      reportedCents: facts.reportedCents,
      periodicCents: facts.periodicCents,
      holdsEveryPeriodicReportThroughSummary:
        facts.periodicThrough !== null &&
        facts.reportedThrough !== null &&
        facts.periodicThrough >= facts.reportedThrough,
      hasReportCoveringCycle: hasReportCoveringCycle(
        facts.committeeId,
        facts.cycle,
        shared.bulk.summaries.get(key),
        shared.logByCommittee.get(facts.committeeId) ?? [],
      ),
      firstDue: firstDueDate(facts.cycle, {
        type: cm?.type ?? null,
        filingFrequency: cm?.filingFrequency ?? null,
      }),
      today: ctx.today,
      terminated: TERMINATED.has(cm?.filingFrequency ?? ''),
    });
  };
}

function spendingOf(shared: Shared, ctx: RunContext): SpendingBuild {
  const offices = personOffices(shared.holders, shared.filed);
  return buildSpendingRows({
    loadedCycles: shared.cycles,
    pas2: shared.bulk.txns.filter(
      (row) => row.source === 'pas2' && SPENDING_TYPES.has(row.transactionType),
    ),
    ie: shared.bulk.ie,
    commCosts: shared.bulk.commCosts,
    ec: shared.bulk.ec,
    cm: shared.bulk.cm,
    coveredCandidateIds: shared.idx.candidateIds,
    elections: shared.elections,
    candidateOffice: (candidateId) => {
      for (const person of shared.idx.personsOfCandidate(candidateId)) {
        const office = offices.get(person);
        if (office !== undefined) {
          return office;
        }
      }
      return null;
    },
    heldSpenders: shared.files.heldSpenders,
    totalDisbursements: (committeeId, cycle) =>
      shared.bulk.summaries.get(`${String(cycle)}|${committeeId}`)?.totalDisbursementsCents ?? null,
    reportedIe: (committeeId, cycle) => {
      const row = shared.bulk.webk.get(`${String(cycle)}|${committeeId}`);
      return {
        cents: row?.independentExpendituresCents ?? null,
        through: row?.coverageEnd ?? null,
      };
    },
    statusFor: statusForOf(shared, ctx),
    coverageEnd: shared.coverageEnd,
    now: shared.now,
  });
}

type RowFilter = { rows: BMoneyReceipt[]; dropped: Record<string, number> };

/**
 * The rows that may be written: none of a platform (gate 9), none without the link of its period (gate 1), each key once (gate 5).
 */
function keepRows(
  rows: readonly BMoneyReceipt[],
  idx: LinkIndexes,
  platforms: ReadonlySet<string>,
): RowFilter {
  // A row of an `unreconciled` or `held` filer is never built (gate 2): the raw stage writes
  // no row for an unreconciled filer and the spending build none for a held spender.
  const dropped: Record<string, number> = {
    platform: 0,
    unlinked: 0,
    duplicate_key: 0,
  };
  const seen = new Set<string>();
  const out: BMoneyReceipt[] = [];
  for (const row of rows) {
    if (row.committee_id !== null && platforms.has(row.committee_id)) {
      dropped['platform'] = (dropped['platform'] ?? 0) + 1;
      continue;
    }
    const linked =
      row.recipient_committee_id !== null
        ? idx.recipientKind(row.recipient_committee_id, row.cycle) !== null
        : row.candidate_id !== null && idx.candidateLinked(row.candidate_id, row.cycle);
    if (!linked) {
      dropped['unlinked'] = (dropped['unlinked'] ?? 0) + 1;
      continue;
    }
    if (seen.has(row.source_key)) {
      dropped['duplicate_key'] = (dropped['duplicate_key'] ?? 0) + 1;
      continue;
    }
    seen.add(row.source_key);
    out.push(row);
  }
  return { rows: out, dropped };
}

function summaryThroughOf(bulk: BulkInputs, cycles: readonly number[]): Map<number, string | null> {
  const out = new Map<number, string | null>(cycles.map((c) => [c, null]));
  for (const row of bulk.summaries.values()) {
    const latest = out.get(row.cycle);
    if (
      row.coverageEnd !== null &&
      (latest === null || latest === undefined || row.coverageEnd > latest)
    ) {
      out.set(row.cycle, row.coverageEnd);
    }
  }
  return out;
}

function citedNumbers(rows: readonly BMoneyReceipt[], filers: readonly BMoneyFiler[]): Set<number> {
  const out = new Set<number>();
  for (const row of rows) {
    for (const n of row.source_files ?? []) {
      out.add(n);
    }
  }
  for (const filer of filers) {
    for (const n of filer.file_numbers) {
      out.add(n);
    }
  }
  return out;
}

/** Drops from each filer the file numbers no source can describe, so every number cited has a fact. */
function withKnownNumbers(filers: BMoneyFiler[], unknown: ReadonlySet<number>): BMoneyFiler[] {
  if (unknown.size === 0) {
    return filers;
  }
  return filers.map((filer) =>
    filer.file_numbers.some((n) => unknown.has(n))
      ? BMoneyFilerSchema.parse({
          ...filer,
          file_numbers: filer.file_numbers.filter((n) => !unknown.has(n)),
        })
      : filer,
  );
}

function factInputs(shared: Shared, cited: Iterable<number>) {
  return {
    cited,
    headers: shared.headers,
    log: shared.logByNumber,
    ie: shared.bulk.ie,
    txns: shared.bulk.txns,
    commCosts: shared.bulk.commCosts,
    ec: shared.bulk.ec,
    cm: shared.bulk.cm,
  };
}

function heldItems(spending: SpendingBuild): HeldSpenderQueueItem[] {
  return spending.heldQueue.map((item) => ({
    kind: 'held_spender' as const,
    personKey: null,
    cycle: item.cycle,
    candidateId: item.candidateId,
    committeeId: item.committeeId,
    evidence: item.evidence,
  }));
}

async function rawRunReport(ctx: RunContext): Promise<z.infer<typeof RawRunReportSchema> | null> {
  try {
    return await ctx.bucket.getJson(
      bucketKeys.stageOut(RAW_STAGE_ID, MONEY_SCOPE, 'run-report.json'),
      RawRunReportSchema,
    );
  } catch {
    return null;
  }
}

async function fullBuild(
  ctx: RunContext,
  snapshot: Shared,
  topicFiles: TopicStepInput['files'],
  houseLdaFormat: HouseLdaFormat | null,
): Promise<Outputs> {
  const { files, cycles, currentCycle, bulk, now } = snapshot;
  const legislators = await loadLegislators(ctx);
  if (
    !legislators.length &&
    snapshot.linkOut.links.some((l) => l.method === 'congress_legislators')
  ) {
    throw new MissingInput(
      'congress-legislators',
      'no complete current membership for federal links',
    );
  }
  const pastLegislators = await loadPastLegislators(ctx);
  const executives = await loadFederalExecutives(ctx, pastLegislators);
  const holders = federalHolders(snapshot.holders, snapshot.offices);
  const eligible = await windowLinks(
    {
      cycles,
      currentCycle,
      legislators,
      pastLegislators,
      executives,
      officeholders: holders,
      filedCandidates: snapshot.filed,
      elections: snapshot.elections,
      ccl: bulk.ccl,
      links: snapshot.linkOut.links,
      checked: snapshot.linkOut.checked,
      unregistered: snapshot.linkOut.unregistered,
    },
    async () => {
      const candidates = snapshot.emptyCycles.has(currentCycle)
        ? []
        : await readBulkRows(ctx, 'fec-cn', currentCycle, CnRowSchema);
      if (candidates === null)
        throw new MissingInput('s07-money-bulk', 'current candidate master unavailable');
      const published = await loadPublishedPeopleKeys(ctx);
      if (published === null)
        throw new MissingInput('full', 'cannot verify historical member keys');
      return {
        people: published.keys,
        candidates,
        cm: bulk.cmRows,
        today: ctx.today,
        decisions: files.links,
      };
    },
  );
  const linkOut = { ...snapshot.linkOut, links: eligible.links };
  const idx = eligible.heldLinks === 0 ? snapshot.idx : indexLinks(linkOut.links);
  const shared = { ...snapshot, linkOut, idx };
  const raw = await loadRawOutputs(ctx, cycles);
  await withRawHeaders(ctx, shared, raw);
  const conduitOut = await loadConduitOutputs(ctx, cycles);
  const platforms = platformCommittees(files);
  const line23 = line23Facts(shared, raw, ctx);
  const isRawRead = (committeeId: string, cycle: number): boolean => {
    const line = raw.checks.get(`${String(cycle)}|${committeeId}`);
    return line !== undefined && (line.outcome === 'reconciled' || line.outcome === 'unreconciled');
  };

  // Rows: the raw rows of reconciled filers, the bulk-built direct rows, the spending rows.
  const rawRows = raw.rows.filter(
    (row) =>
      row.committee_id !== null &&
      cycles.includes(row.cycle) &&
      line23(row.committee_id, row.cycle).status === 'reconciled',
  );
  const rawOwn = new Map<string, number>();
  for (const row of rawRows) {
    if (
      row.channel === 'direct' &&
      row.recipient_committee_id !== null &&
      row.committee_id !== null
    ) {
      const key = `${String(row.cycle)}|${row.committee_id}|${row.recipient_committee_id}`;
      rawOwn.set(key, (rawOwn.get(key) ?? 0) + (row.amount_net_cents ?? 0));
    }
  }
  const direct = buildDirectRows({
    cycles,
    loadedCycles: cycles,
    txns: bulk.txns,
    cm: bulk.cm,
    isRawRead,
    rawOwnToJfc: (giverId, jfcId, cycle) => {
      const cents = rawOwn.get(`${String(cycle)}|${giverId}|${jfcId}`);
      return cents === undefined || cents <= 0 ? null : { ownCents: cents };
    },
    line23Status: (committeeId, cycle) => line23(committeeId, cycle).status,
    links: {
      recipientKind: (committeeId, cycle) => idx.recipientKind(committeeId, cycle),
      jfcsOfCampaign: (committeeId, cycle) => idx.jfcsOfCampaign(committeeId, cycle),
    },
    platforms,
    coverageEnd: shared.coverageEnd,
    now,
  });
  const spending = spendingOf(shared, ctx);
  const masterOf = committeeMaster(bulk.cm, currentCycle);
  const giving = selectGivingRows(rawRows, direct.rows, bulk.cm, masterOf);
  const base = keepRows([...giving.rows, ...spending.rows], idx, platforms);

  // Form 3L (step 8): after the statuses and the earmarked rows, before the entities, so each
  // bundler gets its entity and a filer row for the period (money_gate_01).
  const form3l = await form3lStep(ctx, shared, {
    links: linkOut.links,
    earmarked: base.rows.filter((row) => row.channel === 'earmarked_through'),
    lineStatus: (committeeId, cycle) => {
      const key = `${String(cycle)}|${committeeId}`;
      return bulk.cm.has(key) || raw.checks.has(key) ? line23(committeeId, cycle).status : null;
    },
  });
  await addCachedHeaders(ctx, shared, [
    ...form3l.cited,
    ...form3l.rows.flatMap((row) => row.source_files ?? []),
  ]);
  const withForm3l = keepRows([...base.rows, ...form3l.rows], idx, platforms);
  const kept: RowFilter = {
    rows: withForm3l.rows,
    dropped: Object.fromEntries(
      Object.entries(base.dropped).map(([k, v]) => [k, v + (withForm3l.dropped[k] ?? 0)]),
    ),
  };

  // Entities.
  const conduits: ConduitRecord[] = [...(await loadConduitState(ctx))];
  const candidates = new Set(conduitOut.platformCandidates.map((item) => item.committeeId ?? ''));
  for (const cycle of cycles) {
    const summaries = new Map(
      [...bulk.summaries.values()]
        .filter((row) => row.cycle === cycle)
        .map((row) => [row.committeeId, row] as const),
    );
    appendAll(
      conduits,
      weeklyConduitTests({
        cycle,
        txns: bulk.txns,
        summaries,
        excluded: excludedFromConduits(
          bulk.cmRows.filter((row) => row.cycle === cycle),
          platforms,
          candidates,
        ),
      }),
    );
  }
  const rowCommittees = [
    ...new Set(kept.rows.map((row) => row.committee_id).filter((id): id is string => id !== null)),
  ].sort();
  // Rule P (PIPE-money step 9): every committee a topic decision names joins the evidence, so the
  // connected organisations read from Form 1 or the API are known before the scan.
  const decisionCommittees = new Set<string>();
  for (const entries of topicFiles.decisions.values()) {
    for (const d of entries) {
      if (d.entity.startsWith('fec:')) {
        decisionCommittees.add(d.entity.slice(4));
      }
    }
  }
  const topicDomain = [...new Set([...rowCommittees, ...decisionCommittees])].sort();
  const evidence = await gatherEntityEvidence(ctx, {
    needForm1: topicDomain.filter((id) => {
      const row = masterOf(id);
      return row !== null && row.connectedOrgName === null && !CANDIDATE_TYPES.has(row.type ?? '');
    }),
    groups: files.groups,
    platforms: files.platforms,
  });
  // The topic step: each committee `cm` holds, with its connected organisation as the entities
  // will set it, scanned and matched against the owner's decisions.
  const connectedOf = connectedOrgResolver({
    cm: bulk.cm,
    apiNames: evidence.apiNames,
    form1: evidence.form1,
  });
  const spellingsOf = new Map<string, Set<string>>();
  for (const row of bulk.cmRows) {
    const set = spellingsOf.get(row.committeeId) ?? new Set<string>();
    set.add(row.name);
    spellingsOf.set(row.committeeId, set);
  }
  const topicCommittees = new Map<string, TopicCommittee>();
  for (const id of topicDomain) {
    const master = masterOf(id);
    if (master === null) {
      continue;
    }
    const connected = connectedOf(master);
    topicCommittees.set(id, {
      committeeId: id,
      entityKey: `fec:${id}`,
      nameAsFiled: master.name,
      spellings: [...(spellingsOf.get(id) ?? [])].filter((n) => n !== master.name).sort(byteOrder),
      connectedOrgName: connected?.name ?? null,
      connectedOrgSource: connected?.source ?? null,
      committeeType: master.type,
      designation: master.designation,
      orgType: master.orgType,
      isPlatform: platforms.has(id),
    });
  }
  const topic = await runTopicStep(ctx, {
    committees: topicCommittees,
    rowCommitteeIds: new Set(rowCommittees),
    previousLinks: await previousTopicLinks(ctx),
    previousQueues: (await previousFundingJson(ctx, TOPIC_QUEUES_FILE, TopicQueuesSchema)) ?? [],
    previousChecks:
      (await previousFundingJson(ctx, TOPIC_CHECKS_FILE, TopicChecksFileSchema))?.checks ?? [],
    files: topicFiles,
  });

  const facts = new Map(spending.spenders.map((f) => [`${String(f.cycle)}|${f.committeeId}`, f]));
  const candidateCommittees = new Set(
    bulk.cmRows.filter((row) => CANDIDATE_TYPES.has(row.type ?? '')).map((row) => row.committeeId),
  );
  const ownCoded = new Map<string, number>();
  for (const row of bulk.txns) {
    if (
      !row.memo &&
      !row.earmark &&
      CODED_TYPES.has(row.transactionType) &&
      row.otherId !== null &&
      candidateCommittees.has(row.otherId)
    ) {
      const key = `${String(row.cycle)}|${row.committeeId}`;
      ownCoded.set(key, (ownCoded.get(key) ?? 0) + row.amountCents);
    }
  }
  const entityBuild: EntityBuild = buildEntities({
    cycles,
    currentCycle,
    cm: bulk.cm,
    lobbyist: bulk.lobbyist,
    rows: kept.rows,
    ownGivingCents: (id, cycle) => {
      const key = `${String(cycle)}|${id}`;
      const line = raw.checks.get(key);
      if (line !== undefined && isRawRead(id, cycle)) {
        return Math.max(0, line.ownCents ?? 0);
      }
      return Math.max(0, ownCoded.get(key) ?? 0);
    },
    earmarkedCents: (id, cycle) => {
      const line = raw.checks.get(`${String(cycle)}|${id}`);
      return line !== undefined && isRawRead(id, cycle) ? Math.max(0, line.earmarkCents ?? 0) : 0;
    },
    ieAfterScreenCents: (id, cycle) => {
      const f = facts.get(`${String(cycle)}|${id}`);
      return f === undefined || f.held ? 0 : Math.max(0, f.periodicCents);
    },
    conduits,
    transfers: bulk.txns.filter((row) => TRANSFER_TYPES.has(row.transactionType)),
    orgPairs: conduitOut.orgPairs,
    fiveOrMore: conduitOut.fiveOrMore,
    summaries: bulk.summaries,
    form1: evidence.form1,
    apiNames: evidence.apiNames,
    platforms: files.platforms,
    platformCandidates: conduitOut.platformCandidates,
    groups: files.groups,
    displayNames: files.displayNames,
    groundedQuotes: evidence.groundedQuotes,
    previousMajor: await previousMajorOf(ctx),
    ruleM: files.ruleM,
    topicCommitteeIds: topic.build.topicCommitteeIds,
    now,
  });
  // The House Clerk files and the registrant fields (PIPE-money-lobbying), after the entities.
  const registrants = await registrantStep(ctx, shared, houseLdaFormat, entityBuild.entities);
  const entities = registrants.entities;
  const entityKeys = new Set(entities.map((e) => e.source_key));
  const receipts = kept.rows.filter((row) => entityKeys.has(row.entity_key));
  const dropped: Record<string, number> = {
    ...kept.dropped,
    ...giving.dropped,
    entity_missing: kept.rows.length - receipts.length,
  };

  // People.
  const certified = await loadCertifiedSenateResults(ctx, shared.offices);
  const windows = windowsOf(shared, {
    statutoryCandidates: eligible.statutoryCandidates,
    legislators,
    pastLegislators,
    executives,
    holders,
    certified: new Set(certified.filter((r) => r.kind === 'general').map((r) => r.office_key)),
    rows: receipts,
  });
  // The lobbyists' Form 3L columns, then the platform totals (PIPE-money-platforms).
  const platformInputs = await loadPlatformInputs(ctx, cycles);
  const platformTotals = composePlatformTotals({
    personCycles: withForm3lColumns(windows.personCycles, form3l.columns),
    links: linkOut.links,
    byCycle: platformInputs.byCycle,
    cycles,
    platformEntities: new Set(
      entities.filter((e) => e.is_platform === true).map((e) => e.source_key),
    ),
  });
  const personCycles = platformTotals.personCycles;
  const benchmarks = await winBenchmarkStep(ctx, shared, personCycles);
  const comparisons = buildComparisons({
    rows: receipts,
    links: linkOut.links,
    currentOfficeholders: holders.map((h) => ({
      personKey: h.personKey,
      officeType: h.officeType,
    })),
    spenders: spending.spenders,
    now,
  });

  // Filers, scope and facts.
  let capped = 0;
  const statusFor = statusForOf(shared, ctx);
  let filers = composeFilers({
    cycles,
    entities,
    rows: receipts,
    spenders: spending.spenders,
    statusFor,
    line23,
    receiptsMix: entityBuild.receiptsMix,
    tolerances: files.tolerances,
    now,
    onCapped: (_key, _cycle, n) => {
      capped += n;
    },
  });
  const scope = composeScope({
    scopes: files.scopes,
    loaded: cycles,
    ruleM: files.ruleM,
    currentCycle,
    summaryThrough: summaryThroughOf(bulk, cycles),
    spendingThrough: bulk.spendingEditions,
    now,
  });
  // The cited filings: the rows' and filers' file numbers, and the Form 3L reports the stored
  // lobbyists' totals rest on (their facts come from the header cache the Form 3L reads fill).
  const cited = () => new Set([...citedNumbers(receipts, filers), ...form3l.cited]);
  const factBuild = filingFacts(factInputs(shared, cited()));
  filers = withKnownNumbers(filers, new Set(factBuild.unknown));
  // A row's own files always have a fact (each came from a source row); recheck after the cut.
  const finalFacts = filingFacts(factInputs(shared, cited()));

  const rawReport = await rawRunReport(ctx);
  const designations = new Map(entities.map((e) => [e.source_key, e.fec_designation]));
  const platformLines = [...platformInputs.byCycle.values()].flatMap((period) => period.lines);
  const reports = buildReports({
    cycles,
    generatedAt: now,
    filers,
    designations,
    rawChecks: [...raw.checks.values()],
    readerFaults: rawReport?.faults ?? [],
    gaps: rawReport?.gaps ?? [],
    rawUnfetched: rawReport?.raw_unfetched ?? [],
    headersPending: shared.headersPending.length,
    linkQueue: [...linkOut.queue, ...direct.queue],
    heldSpenders: heldItems(spending),
    platformCandidates: entityBuild.queues.platformCandidates,
    displayNames: entityBuild.queues.displayNames,
    groups: entityBuild.queues.groups,
    quotesFailed: entityBuild.queues.quotesFailed,
    registrantQueue: registrants.queue,
    platformTotals: { conduitsOutput: platformInputs.conduitsOutput, totals: platformLines },
  });

  const unreconciled = [...raw.checks.values()].filter(
    (line) =>
      cycles.includes(line.cycle) && line23(line.committeeId, line.cycle).status === 'unreconciled',
  ).length;
  const report: BuildRunReport = {
    version: 1,
    run_id: ctx.runId,
    generated_at: now,
    mode: 'full',
    current_cycle: currentCycle,
    counts: {
      receipts: receipts.length,
      raw_rows: rawRows.length,
      direct_rows: direct.rows.length,
      spending_rows: spending.rows.length,
      entities: entities.length,
      filers: filers.length,
      person_cycles: personCycles.length,
      comparisons: comparisons.length,
      win_benchmarks: benchmarks.report.counts.rows,
      win_benchmark_groups_under_floor: benchmarks.report.counts.groups_under_floor,
      win_benchmark_winner_unknown: benchmarks.report.counts.winner_unknown,
      win_benchmark_money_missing: benchmarks.report.counts.money_missing,
      finance_links: linkOut.links.length,
      statutory_candidate_windows: eligible.statutoryCandidates.size,
      filing_facts: finalFacts.facts.length,
      unreconciled_filers: unreconciled,
      race_pending: windows.racePending.length,
      held_spenders: spending.heldQueue.length,
      earmark_rows_excluded: direct.counts.earmarkRowsExcluded,
      rows_without_through: direct.counts.rowsWithoutThrough,
      bundled_3l_rows: receipts.filter((row) => row.channel === 'bundled_3l').length,
    },
    dropped: {
      ...dropped,
      links_without_window: eligible.heldLinks,
      person_cycles_without_window: eligible.heldCycles,
      ...Object.fromEntries(
        Object.entries(spending.dropped).map(([k, v]) => [`spending_${snake(k)}`, v]),
      ),
      file_numbers_capped: capped,
      file_numbers_without_fact: factBuild.unknown.length,
      entities_missing: entityBuild.missing.length,
      transfer_recipient_name_held: entityBuild.withheldTransferNames,
    },
    headers_read: shared.headersRead,
    headers_pending: shared.headersPending.length,
    lookups_skipped: evidence.lookupsSkipped.length,
    lookups_skipped_ids: evidence.lookupsSkipped.slice(0, 1000),
    topics: topicsReport(topicFiles, topic.build, topic.report),
    form3l: form3l.report,
    house_lda: registrants.report,
    platform_totals: platformTotals.report,
  };
  return {
    entities: bySourceKey([...entities]),
    names: bySourceKey([...entityBuild.names]),
    groups: bySourceKey([...entityBuild.groups]),
    entityLinks: bySourceKey([...entityBuild.links]),
    scope,
    filers,
    financeLinks: bySourceKey([...linkOut.links]),
    receipts: bySourceKey([...receipts]),
    personCycles: bySourceKey([...personCycles]),
    comparisons: bySourceKey([...comparisons]),
    facts: finalFacts.facts,
    reports,
    report,
    findings: entityBuild.findings,
    topics: {
      links: bySourceKey([...topic.build.links]),
      lists: bySourceKey([...topic.build.lists]),
      queues: topic.build.queues,
      checks: topic.checks,
    },
    datasetsBuild: { version: 1, datasets: registrants.datasets },
    checks: [form3l.check, registrants.check],
    winBenchmarks: benchmarks,
  };
}

function snake(text: string): string {
  return text.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

function windowsOf(
  shared: Shared,
  extra: {
    statutoryCandidates: ReadonlySet<string>;
    legislators: Awaited<ReturnType<typeof loadLegislators>>;
    pastLegislators?: Awaited<ReturnType<typeof loadPastLegislators>>;
    executives?: Awaited<ReturnType<typeof loadFederalExecutives>>;
    holders: ReturnType<typeof federalHolders>;
    certified: ReadonlySet<string>;
    rows: readonly BMoneyReceipt[];
  },
): WindowBuild {
  const federalScope = shared.files.scopes.find((scope) => scope.scope === 'federal');
  const federalThreshold =
    federalScope !== undefined &&
    (federalScope.itemisation_threshold_cents ?? null) !== null &&
    (federalScope.itemisation_rule_url ?? null) !== null
      ? (federalScope.itemisation_threshold_cents ?? null)
      : null;
  return buildWindows({
    cycles: shared.cycles,
    currentCycle: shared.currentCycle,
    today: shared.now.slice(0, 10),
    statutoryCandidates: extra.statutoryCandidates,
    legislators: extra.legislators,
    ...(extra.pastLegislators === undefined ? {} : { pastLegislators: extra.pastLegislators }),
    ...(extra.executives === undefined ? {} : { executives: extra.executives }),
    officeholders: extra.holders,
    filedCandidates: shared.filed,
    elections: shared.elections,
    certifiedSenate: extra.certified,
    specials: shared.files.senateSpecialElections,
    links: shared.linkOut.links,
    unregistered: shared.linkOut.unregistered,
    checked: shared.linkOut.checked,
    candidateSummaries: shared.bulk.candidateSummaries,
    ccl: shared.bulk.ccl,
    cm: shared.bulk.cm,
    rows: extra.rows,
    itemisationThresholdCents: federalThreshold,
    now: shared.now,
  });
}

// ---------------------------------------------------------------------------------------------
// --spending-only

type Previous = {
  [F in FundingFileName]: unknown[];
} & { facts: FilingFact[]; reports: Map<ReportName, unknown> };

async function readPrevious(ctx: RunContext): Promise<Previous> {
  const out: Partial<Record<FundingFileName, unknown[]>> = {};
  for (const name of FUNDING_FILES) {
    out[name] = await requiredFile(ctx, FUNDING_STAGE, name, FUNDING_SCHEMAS[name]);
  }
  const facts = await requiredFile(ctx, FUNDING_STAGE, FILING_FACTS_FILE, FilingFactSchema);
  const reports = new Map<ReportName, unknown>();
  for (const name of REPORT_NAMES) {
    const rows = await stageFile(
      ctx,
      FUNDING_STAGE,
      reportFileName(name),
      REPORT_SCHEMAS[name] as z.ZodType,
    );
    if (rows?.[0] !== undefined) {
      reports.set(name, rows[0]);
    }
  }
  return { ...(out as Record<FundingFileName, unknown[]>), facts, reports };
}

async function spendingOnlyBuild(ctx: RunContext, shared: Shared): Promise<Outputs> {
  const { files, cycles, currentCycle, now } = shared;
  const prev = await readPrevious(ctx);
  const prevScope = (prev.money_scopes as BMoneyScope[])[0];
  if (prevScope === undefined) {
    throw new MissingInput(FUNDING_STAGE, 'money_scopes has no row');
  }
  const financeLinks = prev.finance_filer_links as BFinanceFilerLink[];
  const { idx, deferredCandidateCycles } = spendingSnapshot(prevScope, financeLinks, {
    cycles,
    currentCycle,
    links: shared.linkOut.links,
  });
  if (deferredCandidateCycles > 0) {
    ctx.log.info('money.spending_links_deferred', { deferredCandidateCycles });
  }
  const raw = await loadRawOutputs(ctx, cycles).catch((error: unknown) => {
    if (error instanceof MissingInput) {
      const empty: RawOutputs = { rows: [], checks: new Map<string, RawCheckLine>() };
      return empty;
    }
    throw error;
  });
  const line23 = line23Facts(shared, raw, ctx);
  const platforms = platformCommittees(files);
  const spending = spendingOf({ ...shared, idx }, ctx);
  const kept = keepRows(spending.rows, idx, platforms);

  const prevEntities = prev.donor_entities as BDonorEntity[];
  const prevKeys = new Set(prevEntities.map((e) => e.source_key));
  // The spenders' minimal entities: an entity build over the spending rows alone, new keys only.
  const fresh = buildEntities({
    cycles,
    currentCycle,
    cm: shared.bulk.cm,
    lobbyist: shared.bulk.lobbyist,
    rows: kept.rows,
    ownGivingCents: () => 0,
    earmarkedCents: () => 0,
    ieAfterScreenCents: () => 0,
    conduits: [],
    transfers: [],
    orgPairs: [],
    fiveOrMore: new Map(),
    summaries: shared.bulk.summaries,
    form1: new Map(),
    apiNames: null,
    platforms: files.platforms,
    platformCandidates: [],
    groups: files.groups,
    displayNames: files.displayNames,
    groundedQuotes: new Map(),
    previousMajor: new Map(),
    ruleM: files.ruleM,
    topicCommitteeIds: new Set(),
    now,
  });
  // A platform's entity comes from the full build; the daily run copies the entities.
  const newEntities = fresh.entities.filter(
    (e) =>
      e.entity_type === 'fec_committee' && e.is_platform !== true && !prevKeys.has(e.source_key),
  );
  const newKeys = new Set(newEntities.map((e) => e.source_key));
  const entities = [...prevEntities, ...newEntities];
  const entityKeys = new Set(entities.map((e) => e.source_key));
  const spendingRows = kept.rows.filter((row) => entityKeys.has(row.entity_key));
  const receipts = [
    ...(prev.money_receipts as BMoneyReceipt[]).filter((row) => !isSpending(row)),
    ...spendingRows,
  ];

  // Filers: every previous row keeps its fields but the spending ones; new spender filers whole.
  const statusFor = statusForOf(shared, ctx);
  const composed = composeFilers({
    cycles,
    entities,
    rows: receipts,
    spenders: spending.spenders,
    statusFor,
    line23,
    receiptsMix: new Map(),
    tolerances: files.tolerances,
    now,
  });
  const composedByKey = new Map(composed.map((f) => [f.source_key, f]));
  const prevFilers = prev.money_filers as BMoneyFiler[];
  const prevFilerKeys = new Set(prevFilers.map((f) => f.source_key));
  const SPEND_FIELDS = [
    'ie_summary_cents',
    'ie_summary_through',
    'ie_itemised_cents',
    'ie_periodic_through',
    'ie_notice_cents',
    'ie_candidate_count',
    'spend_status',
  ] as const;
  const filers: BMoneyFiler[] = prevFilers.map((filer) => {
    const next = composedByKey.get(filer.source_key);
    const update: Partial<BMoneyFiler> = {};
    for (const field of SPEND_FIELDS) {
      (update as Record<string, unknown>)[field] = next === undefined ? null : next[field];
    }
    const merged = { ...filer, ...update };
    const changed = SPEND_FIELDS.some((field) => merged[field] !== filer[field]);
    return changed ? BMoneyFilerSchema.parse({ ...merged, checked_at: now }) : filer;
  });
  for (const filer of composed) {
    if (!prevFilerKeys.has(filer.source_key)) {
      filers.push(filer);
    }
  }

  // The spending channels' `all` comparison rows.
  const isSpendingAll = (row: BMoneyComparison) =>
    row.campaign_group === 'all' && IE_CHANNELS.has(row.channel);
  const comparisons = [
    ...(prev.money_comparisons as BMoneyComparison[]).filter((row) => !isSpendingAll(row)),
    ...buildComparisons({
      rows: receipts,
      links: financeLinks,
      currentOfficeholders: federalHolders(shared.holders, shared.offices).map((h) => ({
        personKey: h.personKey,
        officeType: h.officeType,
      })),
      spenders: spending.spenders,
      now,
    }).filter(isSpendingAll),
  ];

  // The scope's spending dates.
  const scope = BMoneyScopeSchema.parse({
    ...prevScope,
    periods: prevScope.periods.map((p) => ({
      ...p,
      spending_through: shared.bulk.spendingEditions.get(p.cycle) ?? null,
    })),
  });

  // Facts: the previous ones, and the new cited numbers'.
  const prevFacts = new Map(prev.facts.map((f) => [f.fileNumber, f]));
  const cited = citedNumbers(receipts, filers);
  const missing = [...cited].filter((n) => !prevFacts.has(n));
  const added = filingFacts(factInputs(shared, missing));
  const facts = [...cited]
    .map((n) => prevFacts.get(n) ?? added.facts.find((f) => f.fileNumber === n))
    .filter((f): f is FilingFact => f !== undefined)
    .sort((a, b) => a.fileNumber - b.fileNumber);

  // Reports: the held-spender queue and the status counts are rebuilt; the rest are carried.
  const rebuilt = buildReports({
    cycles,
    generatedAt: now,
    filers,
    designations: new Map(entities.map((e) => [e.source_key, e.fec_designation])),
    rawChecks: [],
    readerFaults: [],
    gaps: [],
    rawUnfetched: [],
    headersPending: shared.headersPending.length,
    linkQueue: [],
    heldSpenders: heldItems(spending),
    platformCandidates: [],
    displayNames: [],
    groups: [],
    quotesFailed: [],
  });
  const reports = rebuilt.map((report) =>
    report.name === 'report-filers-by-status' || report.name === 'queue-held-spenders'
      ? report
      : { name: report.name, json: prev.reports.get(report.name) ?? report.json },
  );

  // A daily run can inherit an earlier stage which was never publishable.
  const transfers = safeTransferNames(prev.entity_links as BEntityLink[]);
  const report: BuildRunReport = {
    version: 1,
    run_id: ctx.runId,
    generated_at: now,
    mode: 'spending_only',
    current_cycle: currentCycle,
    counts: {
      receipts: receipts.length,
      spending_rows: spendingRows.length,
      new_entities: newEntities.length,
      filers: filers.length,
      comparisons: comparisons.length,
      filing_facts: facts.length,
      held_spenders: spending.heldQueue.length,
    },
    dropped: {
      ...kept.dropped,
      entity_missing: kept.rows.length - spendingRows.length,
      transfer_recipient_name_held: transfers.withheldTransferNames,
      ...Object.fromEntries(
        Object.entries(spending.dropped).map(([k, v]) => [`spending_${snake(k)}`, v]),
      ),
      file_numbers_without_fact: added.unknown.length,
    },
    headers_read: shared.headersRead,
    headers_pending: shared.headersPending.length,
    lookups_skipped: 0,
    lookups_skipped_ids: [],
    topics: null,
    form3l: null,
    house_lda: null,
    platform_totals: null,
  };
  const prevNames = prev.donor_entity_names as BDonorEntityName[];
  return {
    entities: bySourceKey(entities),
    names: bySourceKey([...prevNames, ...fresh.names.filter((n) => newKeys.has(n.entity_key))]),
    groups: prev.entity_groups as BEntityGroup[],
    entityLinks: transfers.links,
    scope,
    filers: bySourceKey(filers),
    financeLinks,
    receipts: bySourceKey(receipts),
    personCycles: prev.money_person_cycles as BMoneyPersonCycle[],
    comparisons: bySourceKey(comparisons),
    facts,
    reports,
    report,
    findings: [],
    topics: await previousTopicOutputs(ctx),
    datasetsBuild: (await previousFundingJson(ctx, DATASETS_BUILD_FILE, DatasetsBuildSchema)) ?? {
      version: 1,
      datasets: {},
    },
    checks: [],
    // The person cycles are copied, so the benchmarks over them are too.
    winBenchmarks: await previousWinBenchmarks(ctx),
  };
}

/**
 * The four topic files of the last good output, for `--spending-only` to copy unchanged; null
 * when that output has none of them (one built before 15). Rows and files parse with their
 * schemas, which keep their keys in order, so the copies are byte for byte.
 */
async function previousTopicOutputs(ctx: RunContext): Promise<TopicOutputs | null> {
  const links = await stageFile(ctx, FUNDING_STAGE, TOPIC_LINKS_FILE, BEntityTopicLinkSchema);
  const lists = await stageFile(ctx, FUNDING_STAGE, TOPIC_LISTS_FILE, BIssueMoneyListSchema);
  const queues = await previousFundingJson(ctx, TOPIC_QUEUES_FILE, TopicQueuesSchema);
  const checks = await previousFundingJson(ctx, TOPIC_CHECKS_FILE, TopicChecksFileSchema);
  if (links === null || lists === null || queues === null || checks === null) {
    return null;
  }
  return { links, lists, queues, checks: checks.checks };
}

// ---------------------------------------------------------------------------------------------
// The stage

async function writeOutputs(out: StageOutput, outputs: Outputs): Promise<StageResult['files']> {
  const rowsOf: { readonly [F in FundingFileName]: readonly Record<string, unknown>[] } = {
    donor_entities: outputs.entities,
    donor_entity_names: outputs.names,
    entity_groups: outputs.groups,
    entity_links: outputs.entityLinks,
    money_scopes: [outputs.scope],
    money_filers: outputs.filers,
    finance_filer_links: outputs.financeLinks,
    money_receipts: outputs.receipts,
    money_person_cycles: outputs.personCycles,
    money_comparisons: outputs.comparisons,
  };
  const written: { name: string; rows: number; sha256: string }[] = [];
  for (const name of FUNDING_FILES) {
    const schema = FUNDING_SCHEMAS[name] as z.ZodType<Record<string, unknown>>;
    written.push(
      await writeStageRows(
        out,
        name,
        schema,
        bySourceKey([...rowsOf[name]] as { source_key: string }[]) as Record<string, unknown>[],
      ),
    );
  }
  if (outputs.topics !== null) {
    written.push(
      await writeStageRows(
        out,
        TOPIC_LINKS_FILE,
        BEntityTopicLinkSchema,
        bySourceKey([...outputs.topics.links]),
      ),
      await writeStageRows(
        out,
        TOPIC_LISTS_FILE,
        BIssueMoneyListSchema,
        bySourceKey([...outputs.topics.lists]),
      ),
    );
    if (out.writeJson === undefined) {
      throw new Error('the stage writer writes no JSON file');
    }
    written.push(
      await out.writeJson(
        TOPIC_QUEUES_FILE,
        TopicQueuesSchema.parse(outputs.topics.queues),
        TopicQueuesSchema,
      ),
      await out.writeJson(
        TOPIC_CHECKS_FILE,
        TopicChecksFileSchema.parse({ checks: outputs.topics.checks }),
        TopicChecksFileSchema,
      ),
    );
  }
  if (out.writeJson === undefined) {
    throw new Error('the stage writer writes no JSON file');
  }
  written.push(
    await out.writeJson(
      DATASETS_BUILD_FILE,
      DatasetsBuildSchema.parse(outputs.datasetsBuild),
      DatasetsBuildSchema,
    ),
  );
  written.push(await writeStageRows(out, FILING_FACTS_FILE, FilingFactSchema, outputs.facts));
  for (const report of outputs.reports) {
    const schema = REPORT_SCHEMAS[report.name] as z.ZodType<Record<string, unknown>>;
    written.push(
      await writeStageRows(out, reportFileName(report.name), schema, [
        report.json as Record<string, unknown>,
      ]),
    );
  }
  written.push(await writeStageRows(out, BUILD_RUN_REPORT, BuildRunReportSchema, [outputs.report]));
  if (outputs.winBenchmarks !== null) {
    written.push(
      await writeStageRows(
        out,
        WIN_BENCHMARKS_FILE,
        BMoneyWinBenchmarkSchema,
        bySourceKey([...outputs.winBenchmarks.rows]),
      ),
      await writeStageRows(out, WIN_BENCHMARKS_REPORT_FILE, WinBenchmarkReportSchema, [
        outputs.winBenchmarks.report,
      ]),
    );
  }
  return written;
}

async function build(
  ctx: RunContext,
  opts: BuildOptions,
  deps: BuildDeps,
  out: StageOutput,
): Promise<StageResult> {
  const files = deps.fundingFiles ?? loadFundingFiles(repoRoot());
  const scopeCycles = federalCycles(files).sort((a, b) => a - b);
  const currentCycle = cycleOfDate(ctx.today);
  if (!scopeCycles.includes(currentCycle)) {
    ctx.log.error('money.current_cycle_missing', { cycle: currentCycle });
    return failed(
      'current_cycle_loaded',
      `the current cycle ${String(currentCycle)} is not in scopes.yaml's federal cycles`,
    );
  }
  if (opts.ownSpendingOnly === true) {
    return ownSpendingOnlyBuild(ctx, out, scopeCycles, currentCycle);
  }
  let outputs: Outputs;
  let loadedCycles: number[] = [];
  let emptyCycles: ReadonlySet<number> = new Set();
  let datasets: StageResult['datasets'];
  const periodChecks: StageResult['checks'][number][] = [];
  try {
    // A closed period whose bulk output lacks a core parse is left out of this run (PIPE-money
    // "Cycles"): its person cycles read `window_gap` and `cycle_inputs:<cycle>` fails, not blocking.
    const periods = await loadedPeriods(ctx, scopeCycles, currentCycle);
    for (const left of periods.leftOut) {
      ctx.log.warn('money.cycle_left_out', { cycle: left.cycle, missing: left.missing });
      periodChecks.push({
        name: `cycle_inputs:${String(left.cycle)}`,
        passed: false,
        detail: `missing ${left.missing.join(', ')}`,
      });
    }
    for (const empty of periods.emptyCycles) {
      ctx.log.info('money.cycle_bulk_unpublished', { cycle: empty });
    }
    const cycles = periods.cycles;
    loadedCycles = cycles;
    emptyCycles = periods.emptyCycles;
    const shared = await readShared(ctx, files, cycles, currentCycle, emptyCycles);
    const loaded = new Set(cycles);
    datasets = Object.fromEntries(
      Object.entries(shared.bulk.datasets).filter(([key]) => {
        const cycle = /@(\d{4})$/.exec(key)?.[1];
        return cycle === undefined || loaded.has(Number(cycle));
      }),
    );
    outputs = opts.spendingOnly
      ? await spendingOnlyBuild(ctx, shared)
      : await fullBuild(
          ctx,
          shared,
          deps.topicFiles ?? loadTopicFiles(repoRoot()),
          opts.houseLdaFormat === undefined ? HOUSE_LDA_FORMAT : opts.houseLdaFormat,
        );
  } catch (error) {
    if (error instanceof MissingInput) {
      return failed(`input:${error.stage}`, error.detail);
    }
    throw error;
  }
  const findings = outputs.findings;
  if (findings.length > 0) {
    ctx.log.error('money.display_name_scan', { findings: findings.length });
    return failed('display_name_scan', findings.map((f) => `${f.rule}:${f.entity}`).join(', '));
  }
  // PIPE-money-own-spending: rebuilt by a full build, copied by `--spending-only` (D-942 O-O). A
  // copy keeps only the lines of this build's own campaign links, as money_gate_18 resolves them.
  let own: { build: OwnSpendingBuild | null; checks: StageResult['checks'][number][] };
  if (opts.spendingOnly) {
    own = { build: await previousOwnSpending(ctx, outputs.financeLinks), checks: [] };
  } else {
    try {
      own = await runOwnSpending(ctx, {
        links: outputs.financeLinks,
        cycles: loadedCycles,
        mode: 'full',
        emptyCycles,
      });
    } catch (error) {
      // The rest of the build stands: the last good own-spending files are kept and the check says why.
      const errorClass = error instanceof Error ? error.name : 'UnknownError';
      ctx.log.error('money.own_spending_failed', { errorClass });
      own = {
        build: await previousOwnSpending(ctx, outputs.financeLinks),
        checks: [
          {
            name: 'own_spending',
            passed: false,
            detail: `kept the last good files: ${errorClass}`,
          },
        ],
      };
    }
  }
  const files_ = [
    ...(await writeOutputs(out, outputs)),
    ...(own.build === null ? [] : await writeOwnSpending(out, own.build)),
  ];
  ctx.log.info('money.build_done', {
    mode: outputs.report.mode,
    receipts: outputs.receipts.length,
    filers: outputs.filers.length,
    entities: outputs.entities.length,
    personCycles: outputs.personCycles.length,
    facts: outputs.facts.length,
    headersPending: outputs.report.headers_pending,
  });
  return {
    files: files_,
    checks: [
      { name: 'current_cycle_loaded', passed: true, detail: `cycle ${String(currentCycle)}` },
      { name: 'display_name_scan', passed: true, detail: 'no finding' },
      {
        name: 'headers_pending',
        passed: true,
        detail: `${String(outputs.report.headers_pending)} report headers wait for a later run`,
      },
      ...periodChecks,
      ...outputs.checks,
      ...own.checks,
    ],
    datasets,
  };
}

/** The stage module of `money-build` (stage `s07-funding`, scope `US`). */
export function moneyBuildStage(
  opts: BuildOptions,
  deps: BuildDeps = {},
  onResult: (result: StageResult) => void = () => undefined,
): StageModule {
  return {
    id: FUNDING_STAGE,
    milestone: 14,
    blockingChecks: BUILD_BLOCKING_CHECKS,
    states: () => Promise.resolve([MONEY_SCOPE]),
    async run(ctx, state, stageOpts) {
      if (state !== MONEY_SCOPE) {
        throw new Error('money-build runs for scope US only');
      }
      const result = await build(ctx, opts, deps, stageOpts.out);
      onResult(result);
      return result;
    },
  };
}

/**
 * PIPE-money through the stage runner: parts, then final names, then `_meta.json`; a failed
 * blocking check (`input:<stage>`, `current_cycle_loaded`, `display_name_scan`) keeps the last
 * good output. `moneyBuildExitCode` gives the command's exit code.
 */
export async function runMoneyBuild(
  ctx: RunContext,
  opts: BuildOptions,
  deps: BuildDeps = {},
): Promise<StageResult> {
  let result: StageResult | null = null;
  let thrown: unknown = null;
  const inner = moneyBuildStage(opts, deps, (value) => {
    result = value;
  });
  const module: StageModule = {
    ...inner,
    async run(runCtx, state, stageOpts) {
      try {
        return await inner.run(runCtx, state, stageOpts);
      } catch (error) {
        thrown = error;
        throw error;
      }
    },
  };
  await runStage(module, ctx, [MONEY_SCOPE], { dryRun: ctx.bucket.dryRun });
  if (thrown !== null) {
    throw thrown instanceof Error ? thrown : new Error('money-build failed');
  }
  const done = result as StageResult | null;
  if (done === null) {
    throw new Error('money-build stopped before it decided');
  }
  return done;
}

/** 1 when a blocking check failed (the last good output stays), else 0. */
export function moneyBuildExitCode(result: StageResult): 0 | 1 {
  return result.checks.some(
    (check) =>
      !check.passed &&
      BUILD_BLOCKING_CHECKS.some(
        (name) => check.name === name || check.name.startsWith(`${name}:`),
      ),
  )
    ? 1
    : 0;
}
