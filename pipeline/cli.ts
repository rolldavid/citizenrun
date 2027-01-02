// The pipeline's command line: pnpm run pipeline <command> [--state <ST,ST|all>] [--dry-run]
// [--plan-out <path>]. The only file of the package that writes to the console.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPipelineAi } from './extract/pool-state.ts';
import { stringify as stringifyYaml } from 'yaml';
import { rulesFor, toDayNumber } from '@citizenrun/rules';
import {
  BJurisdictionSchema,
  BResultSchema,
  SafeUrlSchema,
  createLogger,
} from '@citizenrun/shared';
import type { BResult, LogLevel, Logger } from '@citizenrun/shared';
import { z } from 'zod';
import { CoverageReportError, runCoverageReport } from './bundle/coverage-report.ts';
import { toBoundaryCheckResult, verifyOfficeWatchBoundary } from './bundle/office-watch-check.ts';
import type { VerifyOfficeWatchBoundaryInput } from './bundle/office-watch-check.ts';
import {
  buildInventory,
  emptyCategoryCounts,
  loadInventoryRegisters,
  registeredSourceHosts,
} from './crawl/inventory.ts';
import type { InventoryCounts, InventoryRegisters } from './crawl/inventory.ts';
import { SHARD_KEY } from './crawl/change-events.ts';
import { dryRunShard, makeDayPlan, reportTotals, runShard, writeDayPlan } from './crawl/daily.ts';
import { SHARD_MINUTES } from './crawl/plan.ts';
import { crawlRegistry } from './crawl/registry-read.ts';
import { bodiesDiscoverStage } from './crawl/bodies-discover.ts';
import { runClarityDiscover } from './sources/clarity-discover.ts';
import { fetchNjNonpartisanCalendar } from './sources/nj-elec-municipal.ts';
import { readFacSingleAudits } from './sources/audit-rosters/fac-single-audits.ts';
import { readWeeklyTribalLeadership } from './sources/bia-tribal-leaders.ts';
import { CRAWL_CATEGORIES, loadCrawlRegistries } from './crawl/registry-schema.ts';
import type { CrawlCategory } from './crawl/registry-schema.ts';
import { SHARD_BUDGET_MINUTES, gatherSizingInput, sizeCrawl } from './crawl/sizing.ts';
import { WITHHOLDABLE, parseWithholdFlag } from './bundle/load-status.ts';
import { calendarPlan, stagesNotRun } from './bundle/stage-plan.ts';
import { defaultBundleDeps, runBundle } from './bundle/writer.ts';
import type { BundleDeps, BundleRunResult } from './bundle/writer.ts';
import {
  SAMPLE_COUNTIES,
  SAMPLE_MAX_BYTES,
  SAMPLE_STATES,
  SampleNoFillableForm,
  SampleSourceMissing,
  SampleTooLarge,
  buildSample,
} from './bundle/sample.ts';
import type { SampleOptions, SampleResult } from './bundle/sample.ts';
import { SampleError, SampleKindsSchema, buildSampleKinds } from './bundle/sample-kinds.ts';
import { PromotableVersionSchema } from './bundle/promote-artifact.ts';
import { writeFilingsArtifact } from './bundle/filings-bundle.ts';
import { packFromBucket, promoteFromDir } from './bundle/promote.ts';
import type { PackResult, PromoteResult } from './bundle/promote.ts';
import {
  changedSources,
  hourlyEntries,
  runSnapshots,
  snapshotsExitCode,
} from './crawlers/archiver.ts';
import {
  failedYearEndEntries,
  loadYearEndSaves,
  lostYearEndEntries,
  runYearEndSaves,
} from './crawlers/year-end-saves.ts';
import { FILING_ADAPTERS, buildFilingRegistry } from './filings/adapters/index.ts';
import type { FilingRegistry } from './filings/adapters/index.ts';
import { loadTableAdapterConfigs } from './filings/adapters/table/config.ts';
import type { TableAdapterConfig } from './filings/adapters/table/config.ts';
import { publishRun } from './filings/publish.ts';
import { runReplay } from './filings/replay.ts';
import {
  evaluateUncoveredOpenFilingIssuers,
  mergeRunRecord,
  openWindowsByState,
  planAndPersistFilings,
  readRunPlan,
  runFilings,
} from './filings/run.ts';
import { localOnlySources } from './filings/local-only.ts';
import { reconcileFilingAuthorityCoverage } from './filings/coverage-reconcile.ts';
import { openWindows } from './filings/windows.ts';
import { runSpecialWatchChecks } from './filings/special-watch-runner.ts';
import { runFilingOfficeWatchStep } from './filings/watched.ts';
import { FilingsSeedError, SeedManifestSchema, seedFilings } from './filings/seed.ts';
import type { FilingAdapter } from './filings/types.ts';
import { localFormsContext, recoveryStates } from './forms/recovery.ts';
import { FormsSeedError, readFormsState, seedForm, statesForFormsRun } from './forms/collect.ts';
import { describeFields, fieldMapSkeleton } from './forms/field-map.ts';
import {
  CORPUS_LAW_MONTHLY_CAP_DEFAULT,
  EXA_MAX_DOLLARS_PER_RUN_MAX,
  EXA_MAX_REQUESTS_PER_RUN_MAX,
  EnvError,
  loadEnv,
  nycLegistarToken,
  nyOpenLegKey,
  missedSince,
  tryLoadBucketEnv,
} from './env.ts';
import { aiCommands } from './extract/commands.ts';
import type { LabelCommandDeps } from './extract/commands.ts';
import { forecastReport, runForecast } from './extract/forecast.ts';
import {
  FIELD_REPORT_STATUSES,
  FieldReportStateError,
  FieldReportsFromError,
  runFieldReports,
} from './extract/field-reports.ts';
import type { FieldReportRunResult } from './extract/field-reports.ts';
import {
  PullSourceError,
  fetchFieldReports,
  pullFieldReports,
  pushFieldReports,
} from './extract/field-reports-pull.ts';
import { LocalSecondPassError, runLocalSecondPass } from './extract/second-pass-local.ts';
import type { BakeoffScore, LocalSecondPassResult } from './extract/second-pass-local.ts';
import { phrasesDraftCommand } from './extract/phrases-draft.ts';
import type { PipelineEnv } from './env.ts';
import { weekOfGap } from './engine/missed.ts';
import { parseArgs, UsageError } from './lib/args.ts';
import type { ParsedArgs } from './lib/args.ts';
import {
  BucketDeleteError,
  BucketJsonError,
  BucketMissingError,
  bucketKeys,
  createDataBucket,
  dataBucketConfig,
} from './lib/bucket.ts';
import type { DataBucket } from './lib/bucket.ts';
import {
  hasMarker,
  loadSnapshotSources,
  loadSources,
  loadRecordsFiles,
  loadRubricFilesSync,
  loadWaveDates,
  sourceHostRules,
  validateDataFiles,
  BoundarySourceSchema,
  loadBoundarySources,
  loadWholeUnitDistricts,
} from './lib/data-files.ts';
import type {
  BoundarySource,
  LoadedRecordsFiles,
  RecordsBodyEntry,
  RecordsFiles,
  SnapshotSource,
  SourceEntry,
} from './lib/data-files.ts';
import { openBrowserSession, refusePathFromRows } from './lib/fetch/browser.ts';
import { createManifestWriter } from './lib/fetch/browser-manifest.ts';
import { openBrowserPath } from './lib/fetch/browser-path.ts';
import type { BrowserSession, FormBrowserSession } from './lib/fetch/browser.ts';
import { systemClock } from './lib/fetch/clock.ts';
import { createFetcher, termsUnreadSourceIds } from './lib/fetch/fetcher.ts';
import type { PipelineFetcher } from './lib/fetch/fetcher.ts';
import { fetchStateDir } from './lib/fetch/host-lock.ts';
import { readHostModes as readRecordedHostModes } from './lib/fetch/host-modes.ts';
import { NO_MODE_RULES, effectiveMode } from './lib/fetch/modes.ts';
import { nyOpenLegTransport } from './lib/fetch/ny-openleg.ts';
import { nycLegistarTransport } from './lib/fetch/nyc-legistar.ts';
import { nodeTransport } from './lib/fetch/transport.ts';
import { userAgent } from './lib/fetch/user-agent.ts';
import { HOME_COPY_SOURCE, HomeCopyError, assertRemoteTarget, homeCopy } from './lib/home-copy.ts';
import { notePolls, readSources, recordedOnlySources, runFreshness } from './lib/freshness.ts';
import { housekeeping } from './lib/housekeeping.ts';
import { runCollectLocal } from './collect/local.ts';
import type { CollectLocalOptions } from './collect/local.ts';
import {
  MAX_COLLECT_SHARDS,
  entriesForIds,
  planCollect,
  readCollectPlan,
  writeCollectPlan,
} from './collect/plan.ts';
import type { PlanInputs } from './collect/plan.ts';
import { COLLECT_RECIPES, recipesById } from './collect/registry.ts';
import { collectSummaryLine, runCollect } from './collect/run.ts';
import { dataDir, repoRoot } from './lib/paths.ts';
import { PIPELINE_STATES, stateByCode } from './lib/states.ts';
import { ReachabilityReportSchema, probeReachability } from './lib/reachability.ts';
import { createLoader, openProbeBrowser } from './spike/browser-probe/load.ts';
import type { PageLoader } from './spike/browser-probe/load.ts';
import {
  captureUrl,
  parseHosts,
  probeHosts,
  readHostModes,
  registerHosts,
  targetsForHosts,
} from './spike/browser-probe/probe.ts';
import type { ReachabilityTarget } from './lib/reachability.ts';
import {
  buildRunRecord,
  checkoutSha,
  resetRunCounts,
  runCounts,
  writeRunRecord,
} from './lib/run-record.ts';
import { NO_FETCHER, createRunContext, readStageMeta, runStage } from './lib/runner.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from './lib/runner.ts';
import { loadTimezoneRegister, zoneForState } from './lib/timezones.ts';
import { runWaves } from './lib/waves.ts';
import { DataFileError } from './lib/yaml.ts';
import { seedDataset } from './stages/base/datasets-seed.ts';
import { measureLocalCoverage } from './stages/contests/measure.ts';
import { MedslHeaderError } from './sources/medsl.ts';
import { STATE_RESULTS_SOURCES } from './sources/state-results/index.ts';
import { rekeySharedExports } from './sources/state-results/rekey.ts';
import { reconcileResultsRoutes } from './sources/state-results/route-audit.ts';
import { listStageStates } from './stages/shared/stage-io.ts';
import { s01Base } from './stages/s01-base.ts';
import { planChangedBaseStates } from './stages/base/config-hashes.ts';
import { s02Coops } from './stages/s02-coops.ts';
import { s02Known } from './stages/s02-known.ts';
import { checkTemplates, s03Templates } from './stages/s03-templates.ts';
import type { S03Deps } from './stages/s03-templates.ts';
import { CONTESTS_CHECK, hasHistoryMode, s03Contests } from './stages/s03-contests.ts';
import { s03Pay } from './stages/s03-pay.ts';
import type { S03PayModule } from './stages/s03-pay.ts';
import { s04Expand } from './stages/s04-expand.ts';
import { checkLocalCycles, readLocalCycles } from './stages/expand/local-cycles.ts';
import type { LocalCycleRow } from './stages/expand/local-cycles.ts';
import { s05Deadlines } from './stages/s05-deadlines.ts';
import { s05FinanceReports } from './stages/s05-finance-reports.ts';
import { s06Contacts } from './stages/s06-contacts.ts';
import { s08CampaignLinks } from './campaign/stage.ts';
import { DERIVE_CHECK } from './stages/derive/output.ts';
import { s10Derive } from './stages/s10-derive.ts';
import {
  DEFAULT_CRAWL_BUDGET_MINUTES,
  dueStates,
  makeS06Crawl,
  openWindowStates,
  retryCrawlStates,
  sortedStateCodes,
} from './stages/s06-crawl.ts';
import {
  DISCOVERY_BUDGET,
  DiscoveryOutError,
  mergeLegistarDiscovery,
  runLegistarDiscoverWithResult,
} from './sources/legistar-discover.ts';
import { spikeLabelsCommand } from './spike/22/commands.ts';
import { summaryMeasureCommand } from './records/summary-measure.ts';
import { summariesDueCommand } from './records/summary-due.ts';
import { spikeDonorsCommand } from './spike/donor-categories/commands.ts';
import { runFecSelftest } from './spike/22/fec-selftest.ts';
import { spikeLabelSource } from './spike/22/resolver.ts';
import {
  BadStateError,
  createRecordsMethod,
  parseStateArg,
  recordsIngestStages,
} from './records/ingest.ts';
import { congressToday } from './records/congress-today.ts';
import { loadDailyFiles } from './records/daily-file.ts';
import { runDailyPlan } from './records/daily-plan.ts';
import { SESSION_CALENDAR_2027, calendarSessionsMap } from './records/session-calendar.ts';
import { commitLocalDaily, localDaily } from './records/local-daily.ts';
import { LocalDailyReportSchema } from './records/local-daily.ts';
import { LocalScopeError, localPlanStates, runRecordsLocal } from './records/local.ts';
import type { LocalRunOptions } from './records/local.ts';
import { discoverLine, runLocalDiscoverWithResult } from './records/local-discover.ts';
import type { LocalDiscoverOptions, LocalDiscoverResult } from './records/local-discover.ts';
import { intakeLines, runLocalIntakeWithResult } from './records/local-intake.ts';
import type { LocalIntakeOptions, LocalIntakeResult } from './records/local-intake.ts';
import { runMinutesDiscovery, runRecordsMinutes } from './records/minutes.ts';
import type { MinutesDiscoveryOptions, MinutesRunOptions } from './records/minutes.ts';
import type { DiscoveryResult as MinutesDiscoveryResult } from './records/minutes-index.ts';
import { MINUTES_DISCOVERY_MAX_UNITS } from './records/minutes-policy.ts';
import { minutesResolver } from './records/minutes-queue.ts';
import { searchVoteSets } from './sources/socrata-catalog.ts';
import type { VoteSetCandidate } from './sources/socrata-catalog.ts';
import { ClientSlugSchema } from './records/rows.ts';
import { isReaderScope } from './records/dump-reader.ts';
import { runOpenstatesDaily } from './records/openstates.ts';
import {
  RECORDS_INTAKE_FIXTURES_USAGE,
  RECORDS_INTAKE_USAGE,
  intakeOutRefusal,
  intakeUsageExit,
  intakeUsageLine,
  parseIntakeArgs,
  runRecordsIntake,
} from './records/intake.ts';
import { writeRecordsState } from './records/io.ts';
import { RecordsScopeError, runRecordsBatch } from './records/build.ts';
import { emptyLabelReview } from './records/empty-label-review.ts';
import {
  fetchExecutiveDocumentTexts,
  labelsPlan,
  labelsPlanLines,
  repositoryPlanInputs,
} from './records/build-issues.ts';
import { DOCUMENT_SCOPES, isDocumentScope } from './records/documents.ts';
import type { DocumentsStageOptions } from './records/documents.ts';
import { documentsStage } from './records/documents-inputs.ts';
import { committeesStage } from './records/committees.ts';
import { EXECUTIVE_SCOPES, createRecordsExecutiveStage } from './records/executive.ts';
import type { RecordsExecutiveOptions, RecordsExecutiveStage } from './records/executive.ts';
import {
  RECORDS_AUDIT_USAGE,
  auditCommandProblem,
  runAuditCheck,
  runRecordsAudit,
} from './records/build-audit.ts';
import type { AuditCommand } from './records/build-audit.ts';
import { runMinutesAuditCheck } from './records/audit-minutes.ts';
import {
  dumpCheckLines,
  openstatesStates as dumpStates,
  runDumpCheck,
} from './records/build-dump-check.ts';
import { recordsBundleExitCode, runRecordsBundle } from './records/bundle.ts';
import type { RecordsBundleOptions, RecordsBundleOutcome } from './records/bundle.ts';
import { NoticeListError } from './records/notice-list-common.ts';
import { runRecordsNoticeList } from './records/notice-list.ts';
import { OwnWordsScopeError, runOwnWords } from './records/own-words.ts';
import { FullBundleMissingError } from './records/own-words-people.ts';
import { runMoneyNoticeList } from './money/notice-list.ts';
import { BodyKeySchema } from '@citizenrun/shared/kinds';
import { labelQueueKey, recordsLabelSource } from './records/label-queue.ts';
import type { OpenstatesStageOptions } from './records/openstates.ts';
import { s07Money, s07MoneyDue } from './stages/s07-money.ts';
import { REGISTRATION_COUNTS_CHECK, makeS07Registration } from './stages/s07-registration.ts';
import { isResultsState, makeS07Results, runResults, s07Results } from './stages/s07-results.ts';
import {
  discoverWards,
  nextWardJournal,
  readWardJournal,
  readWardReport,
  wardCandidates,
  wardJournalKey,
  wardUnits,
  WardJournalSchema,
} from './stages/base/ward-discover.ts';
import type { DiscoverKind } from './stages/base/ward-discover.ts';
import {
  discoverStateArcGisRootsForWards,
  loadOfficialArcGisServiceRoots,
} from './stages/base/arcgis-service-root-discover.ts';
import {
  normalizeArcGisLayerUrl,
  resolveDiscoveredArcGisBoundarySources,
} from './stages/base/discovered-arcgis-boundaries.ts';
import type { DiscoveredArcGisUnitContext } from './stages/base/discovered-arcgis-boundaries.ts';
import { LISTING_DATASET, LISTING_EDITION, readParsedListing } from './sources/census-gus.ts';
import type { ParsedListingRow } from './sources/census-gus.ts';
import { censusListingRowToMoUnit, runMoFilingNoticesDaily } from './sources/mo-public-notices.ts';
import type { MoCensusUnit } from './sources/mo-public-notices.ts';
import {
  censusListingRowToMnTownshipUnit,
  runMnTownshipFilingNotices,
} from './sources/notice-portals.ts';
import type { MnTownshipCensusUnit } from './sources/statutory-notices.ts';
import {
  AR_COUNTIES_LOCAL_DEFAULT_DELAY_MS,
  runArCountiesLocal,
} from './sources/state-local-rosters/ar-counties-local.ts';
import type {
  ArCountiesLocalOptions,
  ArCountiesLocalResult,
} from './sources/state-local-rosters/ar-counties-local.ts';
import { loadStageRows } from './stages/shared/stage-io.ts';
import { readTemplateOutput } from './templates/output.ts';
import { withScratchDb } from './lib/scratch-db.ts';
import { planResults } from './stages/s07-results-plan.ts';
import type { ResultsPart } from './stages/s07-results.ts';
import { snapshotHolderBaselines } from './stages/derive/baseline.ts';
import {
  ROSTER_SOURCES,
  rosterSnapshotKey,
  rosterStateKey,
  snapshotAllRosterStates,
} from './stages/local/state.ts';
import { s09People } from './stages/s09-people.ts';
import {
  LOCAL_COUNTS,
  LOCAL_REQUEST_BUDGET,
  discoveryCandidates,
  localRunCounts,
  presetLocalBrowser,
  presetLocalBudget,
  refreshLocalCharters,
  s09Local,
} from './stages/s09-local.ts';
import { s11Lean } from './stages/s11-lean.ts';
import { loadFormsLibrary, loadFormsRefusals, makeS12Forms, s12Forms } from './stages/s12-forms.ts';
import {
  acquirePublisherLease,
  planFormShards,
  readFormsPlan,
  reconcileFormsPlan,
  releasePublisherLease,
  writeFormsPlan,
} from './forms/plan.ts';
import {
  buildSnapshotInventory,
  readSnapshotInventoryPlan,
  reconcileSnapshotRun,
  recordSnapshotOutcomes,
  writeSnapshotInventoryPlan,
} from './crawlers/snapshot-plan.ts';
import { readCutoffManifest } from './bundle/cutoff-manifest.ts';
import {
  arrivalFromStageMeta,
  reconcileLateArrivals,
  writeLateArrivalReport,
} from './bundle/late-arrival.ts';
import type { StageArrival } from './bundle/late-arrival.ts';
import { checkReportClockFromBucket, verifyLoadedEditionFromBucket } from './ops/readback.ts';
import { loadFundingFiles } from './lib/data-files-funding.ts';
import { loadOwnerSaves } from './lib/data-files-owner-saves.ts';
import { listLines, loadLine, runOwnerSavesLoad } from './owner-saves/load.ts';
import type { LoadSource } from './owner-saves/load.ts';
import { readOwnerSavesIndex } from './owner-saves/index-file.ts';
import { OwnerFolderError } from './owner-saves/scan.ts';
import { deliverySummary } from './ops/delivery.ts';
import { formatFullEditionAgeAlarm } from './ops/edition-watch.ts';
import { HOURLY_JOB_ALARM_LOOKBACK_HOURS, formatJobAlarm } from './ops/job-alarms.ts';
import { corpusUnavailable } from './lib/fetch/recipes/corpus-ledger.ts';
import { orderFor } from './ops/collection/work-order.ts';
import { rosterOrder } from './ops/collection/roster-order.ts';
import { orderFormRun } from './ops/collection/form-feedback.ts';
import {
  WEEKLY_SWEEP_SHARD_COUNT,
  executeWeeklySweepFanOut,
  ingestSweepAddressRows,
  parseKnownSweepAddressesCsv,
  parseNewSweepAddressesCsv,
  planWeeklySweepShard,
  shardIndexForFetchUrl,
} from './ops/weekly-sweep-fanout.ts';
import type { RawSweepAddressRow, SweepFetchResponse } from './ops/weekly-sweep-fanout.ts';
import {
  buildWeeklySweepCountyDocsReport,
  buildWeeklySweepDiscoveredReport,
  extractSanitizedSweepLinks,
  heldDiscoverySweepTargets,
  loadCountyDocSnapshotsFromBucket,
  persistWeeklySweepCountyDocsReport,
  persistWeeklySweepDiscoveredReport,
  planCountyDocCenterWalks,
  planWeeklySweepEngineDispatch,
  runWeeklySweepVacancyRss,
} from './ops/collection/weekly-sweep.ts';
import type { WeeklySweepDiscoveredLink } from './ops/collection/weekly-sweep.ts';
import { walkCountyDocCenters } from './sources/county-doc-center-walker.ts';
import type {
  CountyDocCenterSnapshot,
  CountyDocWalkResponse,
} from './sources/county-doc-center-walker.ts';
import { loadVacancyMonitorInventory } from './sources/vacancy-rss-monitor.ts';
import type { FeedProbeResponse } from './sources/vacancy-rss-monitor.ts';
import { OfficeSpineWatchSchema } from './ops/collection/engine-spine.ts';
import type { SiteHealthSnapshot } from './ops/collection/site-health.ts';
import { publishPriorities } from './ops/office-scan.ts';
import { runProtectedPriorityPlan } from './ops/ops-recovery.ts';
import {
  DEFAULT_LOOKAHEAD_DAYS,
  formatLawWatchGroups,
  groupQuoteDateAlerts,
  scanTemplatesDirectory,
} from './ops/law-watch.ts';
import { runHourlyJobAlarms, runOpsSnapshot, snapshotLines } from './ops/snapshot.ts';
import { parseGapClasses, runExaPilot } from './ops/exa-pilot.ts';
import { buildDailyPlan, renderDailyPlanMarkdown } from './ops/daily-plan.ts';
import type { DailyGapPlan, DailyPlanOptions } from './ops/daily-plan.ts';
import {
  classifyAdapterHealth,
  collectBucketAdapterComparisons,
  parseAdapterHealthInput,
  renderAdapterHealthMarkdown,
} from './ops/adapter-health.ts';
import {
  NightlyDirectoryHistorySchema,
  buildDailyExceptionReport,
  parseDailyExceptionReportInput,
  renderDailyExceptionReportMarkdown,
} from './ops/collection/daily-exception-report.ts';
import { CoverageReportMissing, coverageDiffLines, runCoverageDiff } from './ops/coverage-diff.ts';
import {
  EditionIncompatible,
  ReportIdSchema,
  officeCoverageLines,
  runOfficeCoverageReport,
} from './ops/office-coverage/report/index.ts';
import type { KindRequest } from './ops/office-coverage/report/index.ts';
import {
  ImmutableConflict,
  MANUAL_DISPATCHER,
  MAX_WINDOW_DAYS,
  PARTITION_IDS,
  ReplayPlanMissing,
  ReplayScopeError,
  ghDispatcher,
  readLanes,
  replayExecuteLines,
  replayPlanLines,
  replayShadowLines,
  routeIds,
  runReplayExecute,
  runReplayPlan,
  runReplayResume,
  runReplayShadow,
  runReplayStop,
} from './ops/replay/index.ts';
import type { PartitionId, Repair } from './ops/replay/index.ts';
import { MONEY_BULK_DATASETS } from './money/bulk.ts';
import { moneyBuildExitCode, runMoneyBuild } from './money/build.ts';
import { runOwnSpendingRaw } from './money/raw-own-spending.ts';
import { runNoticesRaw } from './money/fec-notices.ts';
import { runSpendingPurposesDraft } from './money/spending-purposes-draft.ts';
import { moneyBundleExitCode, runMoneyBundle } from './money/bundle.ts';
import { fetchMoneyExports, pullMoneyExports, pushMoneyExports } from './money/exports-pull.ts';
import { moneyWindowCommand } from './money/window-check.ts';
import { runMoneyStateDraft } from './money/state/draft.ts';
import { moneyStateCommand } from './money/state/run.ts';
import { moneyStateDueCommand } from './money/state/due.ts';
import {
  CATEGORY_SWITCHES,
  MONEY_CATEGORIES,
  MONEY_CATEGORIES_USAGE,
  loadedFederalCycles,
  moneyCategoriesArgs,
  moneyCategoriesCommand,
} from './money/categories/commands.ts';
import {
  moneyBuildCommand,
  moneyBulkCommand,
  moneyConduitsCommand,
  moneyLinksCommand,
  moneyRawCommand,
} from './money/commands.ts';
import { federalCycles } from './money/links.ts';
import { defaultLobbyingDraftDeps, draftStateLobbying } from './money/lobbying-state/draft.ts';
import type { LobbyingDraftDeps } from './money/lobbying-state/draft.ts';
import {
  STATE_LOBBYING_STAGE,
  defaultStateLobbyingDeps,
  lobbyingPrecondition,
  lobbyingStates,
  makeStateLobbyingStage,
} from './money/lobbying-state/run.ts';
import type { StateLobbyingDeps } from './money/lobbying-state/run.ts';
import { discover, discoveryDeps } from './pay/discover.ts';
import { loadReferenceIds } from './stages/shared/reference.ts';
import { defaultTemplatesDir, listTemplateFiles } from './templates/load.ts';
import { emptyRegroundCounts, regroundStates } from './templates/reground.ts';
import type { RegroundCounts } from './templates/reground.ts';

/** The commands that run one stage module over states, each with `--plan-out`. */
export type StageCommandName =
  | 'base'
  | 'known'
  | 'coops'
  | 'templates'
  | 'contests'
  | 'expand'
  | 'deadlines'
  | 'finance-reports'
  | 'contacts'
  | 'campaign-links'
  | 'people'
  | 'local-bodies'
  | 'results'
  | 'money'
  | 'lean'
  | 'forms';

export type BundleOptions = Parameters<typeof runBundle>[1];

/** What the command line is built from; tests replace any part. */
export type CliDeps = {
  readonly stages: Readonly<Record<StageCommandName, StageModule>>;
  /** `templates --check`: the folder, the rules modules and the reference ids it validates with. */
  readonly templates: S03Deps;
  readonly runBundle: (
    ctx: RunContext,
    opts: BundleOptions,
    deps: BundleDeps,
  ) => Promise<BundleRunResult>;
  readonly bundleDeps: () => BundleDeps;
  /** `sample-bundle`: the builder of B-sample. */
  readonly buildSample: (ctx: RunContext, opts: SampleOptions) => Promise<SampleResult>;
  /** `sample-bundle --kinds`: the builder of the sample `money` folder (PIPE-sample-money-records). */
  readonly buildSampleKinds: typeof buildSampleKinds;
  readonly loadEnv: (log: Logger) => PipelineEnv;
  readonly makeLogger: (level: LogLevel) => Logger;
  /** Every data file validated at the start of every command; throws DataFileError. */
  readonly validateDataFiles: () => Promise<void>;
  /** The fetcher of a command that makes requests; null only in tests that make none. */
  readonly makeFetcher: (
    env: PipelineEnv,
    bucket: DataBucket,
    log: Logger,
  ) => Promise<PipelineFetcher | null>;
  /** `filings`: the registered filing adapters. */
  readonly filingAdapters: readonly FilingAdapter[];
  /** `filings`, `snapshots --hourly`: the table configurations, each one more adapter; none when absent. */
  readonly tableAdapterConfigs?: () => Promise<readonly TableAdapterConfig[]>;
  /** `derive` (PIPE-derived): s10Derive unless a test gives another. */
  readonly derive?: StageModule;
  /** `results --part state --date`: the results stage reading one past election; makeS07Results unless a test gives another. */
  readonly resultsForDate?: (date: string) => StageModule;
  /** `wards discover`: runWardsDiscover unless a test gives another. */
  readonly wardsDiscover?: (
    ctx: RunContext,
    opts: WardsDiscoverOptions,
  ) => Promise<WardsDiscoverResult>;
  /** `registration`: the stage with the command's `--fetch`; makeS07Registration unless a test gives another. */
  readonly registration?: (opts: { readonly fetch: boolean }) => StageModule;
  /** `money --due`: the money stage of the deadline windows; s07MoneyDue unless a test gives another. */
  readonly moneyDue?: StageModule;
  /** `records-congress`, `records-openstates`: both ingest stages over the composed records method. */
  readonly recordsStages?: (openstates: OpenstatesStageOptions) => RecordsStages;
  /** `collect-local` and its alias `fetch --hosts blocked`: runCollectLocal over the data files unless a test gives another. */
  readonly collectLocal?: CollectLocalRunner;
  /** `collect`: the register's rows it plans from; data/sources.yaml unless a test gives others. */
  readonly collectSources?: () => Promise<readonly SourceEntry[]>;
  /** `records-bundle`: runRecordsBundle unless a test gives another. */
  readonly recordsBundle?: (
    ctx: RunContext,
    opts: RecordsBundleOptions,
  ) => Promise<RecordsBundleOutcome>;
  /** `records-documents`: the documents stage with the real readers unless a test gives another. */
  readonly recordsDocuments?: (opts: DocumentsStageOptions) => StageModule;
  /** `records-executive`: the executive stage with the real readers unless a test gives another. */
  readonly recordsExecutive?: (opts: RecordsExecutiveOptions) => RecordsExecutiveStage;
  /** `records-local --state`: runRecordsLocal unless a test gives another. */
  readonly runRecordsLocal?: (ctx: RunContext, opts: LocalRunOptions) => Promise<StageResult>;
  /** `records-local --state` and `--plan`: the repository's records files unless a test gives others. */
  readonly recordsLocalFiles?: () => LoadedRecordsFiles;
  /** `records-local --discover`: runLocalDiscoverWithResult unless a test gives another. */
  readonly runLocalDiscover?: (
    ctx: RunContext,
    opts: LocalDiscoverOptions,
  ) => Promise<LocalDiscoverResult>;
  /** `records-local --intake`: runLocalIntakeWithResult unless a test gives another. */
  readonly runLocalIntake?: (
    ctx: RunContext,
    opts: LocalIntakeOptions,
  ) => Promise<LocalIntakeResult>;
  /** `records-committees`: the committees stage with the real readers unless a test gives another. */
  readonly recordsCommittees?: () => StageModule;
  /** `records-minutes --state`: runRecordsMinutes unless a test gives another. */
  readonly runRecordsMinutes?: (ctx: RunContext, opts: MinutesRunOptions) => Promise<StageResult>;
  /** `records-minutes --discover`: runMinutesDiscovery unless a test gives another. */
  readonly runMinutesDiscovery?: (
    ctx: RunContext,
    opts: MinutesDiscoveryOptions,
  ) => Promise<readonly MinutesDiscoveryResult[]>;
  /** `records-local --socrata-catalog`: the catalog search unless a test gives another. */
  readonly searchVoteSets?: (ctx: RunContext) => Promise<readonly VoteSetCandidate[]>;
  /** `money-lobbying`: the registered adapters, reviewed tables and people unless a test gives others. */
  readonly stateLobbying?: () => StateLobbyingDeps;
  /** `money-lobbying --draft`: the draft's inputs unless a test gives others. */
  readonly lobbyingDraft?: () => LobbyingDraftDeps;
  /** `daily-plan`: cross-lane planner unless a test injects another. */
  readonly dailyPlan?: (opts: DailyPlanOptions) => Promise<DailyGapPlan>;
  /** `adapter-health`: default local metrics path when `--input` is omitted. */
  readonly adapterHealthDefaultPath?: () => string;
  /** `daily-exception-report`: default local input path when `--input` is omitted. */
  readonly dailyExceptionReportDefaultPath?: () => string;
  /** `mo-filing-notices`: Missouri Census unit table unless loaded from the Census listing. */
  readonly moCensusUnits?: (ctx: RunContext) => Promise<readonly MoCensusUnit[]>;
  /** `mn-filing-notices`: Minnesota township Census unit table unless loaded from the Census listing. */
  readonly mnTownshipCensusUnits?: (ctx: RunContext) => Promise<readonly MnTownshipCensusUnit[]>;
  /** `ar-counties-local`: local runner for the 76 Arkansas county pages unless a test injects another. */
  readonly arCountiesLocal?: (opts: ArCountiesLocalOptions) => Promise<ArCountiesLocalResult>;
};

/** What `collect-local` and its alias `fetch --hosts blocked` hand the run (PIPE-collect). */
export type CollectLocalArgs = {
  readonly state: string | null;
  readonly item: string | null;
  readonly source: string | null;
};

export type CollectLocalRunner = (
  ctx: RunContext,
  local: CollectLocalArgs,
  fetcher: PipelineFetcher,
) => Promise<number>;

export type RecordsStages = { readonly congress: StageModule; readonly openstates: StageModule };

export type Command = {
  name: string;
  /** The command's line in `--help`: its name and options. */
  usage: string;
  /** A one-line description printed under the usage line in `--help`, when given. */
  description?: string;
  needsFetcher: (args: ParsedArgs) => boolean;
  /** `fetcher` is the PipelineFetcher of a command that needs one (the same object as ctx.fetcher), else null. */
  run(ctx: RunContext, args: ParsedArgs, fetcher: PipelineFetcher | null): Promise<number>;
  /**
   * A command that reads only the repository's data files: run instead of `run`, with no
   * environment, bucket, fetcher, run context or `cli.*` log line, so standard output holds only
   * what the command prints.
   */
  runWithoutEnv?: (args: ParsedArgs) => Promise<number>;
  /**
   * Checks the arguments before the environment is read: an exit code ends the command there (a
   * usage error, or nothing to run), null goes on to `run`.
   */
  beforeEnv?: (args: ParsedArgs) => Promise<number | null>;
  /**
   * Runs with a dry-run bucket and leaves no run record, with or without `--dry-run`: a command
   * that only reads.
   */
  dryOnly?: true;
  /**
   * True for a run whose bucket is not the pipeline's home: it leaves no run record, so the bucket
   * holds only what the command itself writes.
   */
  leavesNoRecord?: (args: ParsedArgs) => boolean;
};

function requireFetcher(fetcher: PipelineFetcher | null): PipelineFetcher {
  if (fetcher === null) {
    throw new Error('this command needs the fetcher');
  }
  return fetcher;
}

/** A browser session opened on first use, with the fetcher the command received; closed by `close`. */
function lazyBrowser(
  fetcher: PipelineFetcher,
  log: Logger,
): { open: () => Promise<BrowserSession>; close: () => Promise<void> } {
  let opened: Promise<BrowserSession> | null = null;
  return {
    open() {
      opened ??= openBrowserSession(fetcher, log);
      return opened;
    },
    async close() {
      if (opened === null) {
        return;
      }
      try {
        await (await opened).close();
      } catch {
        // A session that failed to open has nothing to close.
      }
    },
  };
}

/** The URL a reachability probe checks for an entry (PIPE-reachability "Targets"). */
function reachabilityTarget(entry: SnapshotSource): ReachabilityTarget {
  const { recipe } = entry;
  const base = { state: entry.state, source: entry.source };
  switch (recipe.kind) {
    case 'get':
      return { ...base, kind: recipe.kind, url: recipe.url, linkPattern: null };
    case 'discover_get':
      return { ...base, kind: recipe.kind, url: recipe.page, linkPattern: recipe.link_pattern };
    case 'playwright_export':
      return {
        ...base,
        kind: recipe.kind,
        url: recipe.election_ids_from ?? recipe.url,
        linkPattern: null,
      };
    case 'collect':
      // The reachability command reports a collect entry as not requested and never calls this.
      throw new Error('a collect recipe has no reachability target');
  }
}

/**
 * The recipe value a marker entry would be checked at, which is itself still a marker; for a
 * collect entry, its recipe id.
 */
function markerTarget(entry: SnapshotSource): string {
  const { recipe } = entry;
  switch (recipe.kind) {
    case 'get':
      return recipe.url;
    case 'discover_get':
      return recipe.page;
    case 'playwright_export':
      return recipe.election_ids_from ?? recipe.url;
    case 'collect':
      return recipe.recipe;
  }
}

const PackageVersionSchema = z.object({ version: z.string().min(1).max(64) });

/** The pipeline package's version, which the user agent carries. */
function pipelineVersion(): string {
  const raw: unknown = JSON.parse(readFileSync(join(import.meta.dirname, 'package.json'), 'utf8'));
  return PackageVersionSchema.parse(raw).version;
}

const PART = 'part';
const RESULTS_PARTS: readonly ResultsPart[] = ['medsl', 'state', 'all'];
/** `contests --from <year>` and `results --from <year>`: history mode from 1 January of the year. */
const FROM = 'from';
const FROM_YEAR = /^(?:19|20)\d{2}$/u;

/**
 * The `--from` year of `contests` or `results`: null when it is not given, undefined when it is
 * not a year from 1900 to 2099.
 */
function fromYearOf(args: ParsedArgs): number | null | undefined {
  const value = args.flags.get(FROM);
  if (value === undefined) return null;
  return FROM_YEAR.test(value) ? Number(value) : undefined;
}

/** The stage in history mode from `fromYear`, or null when the stage has none. */
function historyStage(module: StageModule, fromYear: number | null): StageModule | null {
  if (fromYear === null) return module;
  return hasHistoryMode(module) ? module.withFrom(fromYear) : null;
}
/**
 * The commands that take `--part`: `base` (`websites`), `results` (its parts), `spike-labels` and
 * `spike-donors` (their own).
 */
const PART_COMMANDS: ReadonlySet<string> = new Set([
  'base',
  'results',
  'spike-labels',
  'spike-donors',
]);
const HISTORY_DATE = 'date';
const CERTIFIED_OUT = 'certified-out';

/**
 * Deterministic digest of a state's certified results rows, excluding `checked_at` so re-reading
 * unchanged certified results does not look like a new certified edition.
 */
export function certifiedResultsDigest(rows: readonly BResult[]): {
  readonly count: number;
  readonly sha256: string | null;
} {
  const certified = rows
    .filter((row) => row.certified)
    .sort((a, b) => (a.source_key < b.source_key ? -1 : a.source_key > b.source_key ? 1 : 0));
  if (certified.length === 0) {
    return { count: 0, sha256: null };
  }
  const hash = createHash('sha256');
  for (const row of certified) {
    hash.update(`${JSON.stringify({ ...row, checked_at: null })}\n`);
  }
  return { count: certified.length, sha256: hash.digest('hex') };
}

async function certifiedResultsSnapshot(
  ctx: RunContext,
  state: string,
): Promise<{ readonly count: number; readonly sha256: string | null }> {
  const rows = await loadStageRows(ctx, 's07-results', state, 'results', BResultSchema);
  return rows === null ? { count: 0, sha256: null } : certifiedResultsDigest(rows);
}

/** `--date`: a calendar date `YYYY-MM-DD`, or null. */
function historyDate(value: string | undefined): string | null {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
    ? null
    : value;
}

/**
 * `results`: the stage command with `--part medsl|state|all` (absent means `all`); the state part
 * runs only for the states with a results source (runResults). `--plan-out` writes the states and
 * each one's mode for this hour's run of the results workflow (PIPE-wf-results, D-945).
 * `--from <year>` is history mode: every archived election from 1 January of the year on is also
 * asked for, and every MEDSL year and stored export is read, so the output only grows.
 * `--part state --date <YYYY-MM-DD>` reads that one past election of each state's sources
 * (PIPE-results-state rule 7) through `forDate`'s module; a date not before today is refused, and
 * so is `--date` with `--from`.
 */
function resultsCommand(
  module: StageModule,
  forDate: (date: string) => StageModule = (date) =>
    makeS07Results({ withScratchDb, historyDate: date }),
): Command {
  const usage = `results [--state <ST,ST|all>] [--dry-run] [--plan-out <path>] [--part medsl|state|all] [--from <year>] [--date <YYYY-MM-DD> with --part state] [--certified-out <path>]`;
  return {
    name: 'results',
    usage,
    needsFetcher: (args) => !args.flags.has(PLAN_OUT),
    async run(ctx, args) {
      const part = args.flags.get(PART) ?? 'all';
      const known = RESULTS_PARTS.find((value) => value === part);
      const dateFlag = args.flags.get(HISTORY_DATE);
      const date = historyDate(dateFlag);
      const fromYear = fromYearOf(args);
      const stage = fromYear === undefined ? null : historyStage(module, fromYear);
      const certifiedOut = args.flags.get(CERTIFIED_OUT);
      if (
        [...args.flags.keys()].some(
          (flag) =>
            flag !== PLAN_OUT &&
            flag !== PART &&
            flag !== FROM &&
            flag !== HISTORY_DATE &&
            flag !== CERTIFIED_OUT,
        ) ||
        known === undefined ||
        stage === null ||
        (certifiedOut !== undefined && args.flags.has(PLAN_OUT)) ||
        (dateFlag !== undefined &&
          (date === null ||
            known !== 'state' ||
            args.flags.has(PLAN_OUT) ||
            args.flags.has(FROM) ||
            date >= ctx.today))
      ) {
        console.error(`usage: pnpm run pipeline ${usage}`);
        return 2;
      }
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        const all = await module.states(ctx);
        const wanted = args.states;
        const states =
          wanted === null || wanted === 'all' ? all : all.filter((code) => wanted.includes(code));
        const modes = await planResults(ctx, states);
        writeFileSync(planOut, `${JSON.stringify({ states, modes })}\n`);
        return 0;
      }
      const activeStage = date === null ? stage : forDate(date);
      const beforeCertified = new Map<
        string,
        { readonly count: number; readonly sha256: string | null }
      >();
      if (certifiedOut !== undefined && !args.dryRun) {
        const requested =
          args.states === null || args.states === 'all'
            ? await activeStage.states(ctx)
            : args.states;
        const candidates = requested.filter(
          (code) => code !== 'US' && (known !== 'state' || isResultsState(code)),
        );
        for (const state of candidates) {
          beforeCertified.set(state, await certifiedResultsSnapshot(ctx, state));
        }
      }
      const { exitCode, summaries } = await runResults(activeStage, ctx, args.states ?? 'all', {
        dryRun: args.dryRun,
        part: known,
      });
      if (certifiedOut !== undefined) {
        const certifiedStates: string[] = [];
        if (!args.dryRun) {
          for (const summary of summaries) {
            if (summary.status !== 'done' || summary.state === 'US') continue;
            const after = await certifiedResultsSnapshot(ctx, summary.state);
            const before = beforeCertified.get(summary.state) ?? { count: 0, sha256: null };
            if (after.count > 0 && after.sha256 !== before.sha256) {
              certifiedStates.push(summary.state);
            }
          }
        }
        const path = isAbsolute(certifiedOut) ? certifiedOut : resolve(repoRoot(), certifiedOut);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, `${JSON.stringify({ states: certifiedStates })}\n`);
      }
      if (args.dryRun) {
        for (const summary of summaries) {
          const files = summary.files.map((file) => `${file.name} ${String(file.rows)}`).join(', ');
          console.log(`dry run ${summary.state}: ${summary.status}; ${files}`);
        }
      }
      return exitCode;
    },
  };
}

/** The unit kinds `wards discover` searches, in this order: municipalities first. */
const WARD_KINDS: readonly DiscoverKind[] = ['city', 'county', 'school_district'];
const WARDS_DISCOVER_USAGE =
  'wards discover --state <ST,ST|all> [--kinds city,county,school_district] [--budget-minutes <1-360>] [--dry-run]';
const WARD_KINDS_FLAG = 'kinds';
/** `--budget-minutes`: no candidate is searched once the run has spent this many minutes. */
const WARD_BUDGET_FLAG = 'budget-minutes';
const WARD_BUDGET_MAX = 360;
/** How long a run waits for another run's write of data/boundary_sources.yaml. */
const REGISTER_LOCK_WAIT_MS = 60_000;
const BOUNDARY_SOURCES_HEADER =
  '# Ward and council-district boundary layers from outside TIGER/Line, each with its licence.\n';

export type WardsDiscoverOptions = {
  readonly states: readonly string[];
  readonly dryRun: boolean;
  /** The unit kinds searched, in this order; all three by default. */
  readonly kinds?: readonly DiscoverKind[];
  /** The minutes the run may search for, over all its states; absent for no limit. */
  readonly budgetMinutes?: number;
  /** The time now in milliseconds; Date.now unless a test gives another. */
  readonly clock?: () => number;
};

export type WardsDiscoverLine =
  | {
      readonly state: string;
      readonly candidates: number;
      readonly accepted: number;
      readonly rejected: number;
      /** Candidates the pass has still to search: the next run goes on with them. */
      readonly remaining?: number;
    }
  | { readonly state: string; readonly skipped: 'no_base' | 'no_template' };

export type WardsDiscoverResult = {
  readonly lines: readonly WardsDiscoverLine[];
  /** Entries added to data/boundary_sources.yaml (none in a dry run). */
  readonly added: number;
};

function keyOrder(a: BoundarySource, b: BoundarySource): number {
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/**
 * data/boundary_sources.yaml as `wards discover` writes it: the file's comment line, then every
 * entry, sorted by `key`, each checked against BoundarySourceSchema; a key given twice is refused.
 */
export function renderBoundarySources(entries: readonly BoundarySource[]): string {
  const rows = z.array(BoundarySourceSchema).parse(entries).sort(keyOrder);
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i]?.key === rows[i - 1]?.key) {
      throw new Error(`boundary_sources.yaml would hold the key ${rows[i]?.key ?? ''} twice`);
    }
  }
  return `${BOUNDARY_SOURCES_HEADER}${stringifyYaml(rows, { lineWidth: 0, singleQuote: true })}`;
}

/** `--budget-minutes`: undefined when absent, null when it is not a whole number from 1 to 360. */
function wardBudget(value: string | undefined): number | null | undefined {
  if (value === undefined) return undefined;
  if (!/^\d{1,3}$/.test(value)) return null;
  const minutes = Number(value);
  return minutes >= 1 && minutes <= WARD_BUDGET_MAX ? minutes : null;
}

/** `--kinds`: a comma list of the unit kinds, each once, or null. */
function wardKinds(value: string | undefined): readonly DiscoverKind[] | null {
  if (value === undefined) return WARD_KINDS;
  const kinds = value.split(',');
  return new Set(kinds).size === kinds.length &&
    kinds.every((kind) => (WARD_KINDS as readonly string[]).includes(kind))
    ? WARD_KINDS.filter((kind) => kinds.includes(kind))
    : null;
}

/**
 * Adds `entries` to data/boundary_sources.yaml as it is on disk now, under a lock folder beside it,
 * so runs over other states at the same time keep each other's entries. A key or place already
 * there keeps its entry.
 */
async function addBoundarySources(path: string, entries: readonly BoundarySource[]): Promise<void> {
  const lock = `${path}.lock`;
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      if (Date.now() - started > REGISTER_LOCK_WAIT_MS) {
        throw new Error('data/boundary_sources.yaml stayed locked by another run');
      }
      await new Promise((done) => setTimeout(done, 200));
    }
  }
  try {
    const current = await loadBoundarySources(dirname(path));
    const keys = new Set(current.map((entry) => entry.key));
    const places = new Set(
      current
        .map((entry) => entry.place_geoid)
        .filter((geoid): geoid is string => geoid !== undefined),
    );
    const added = entries.filter(
      (entry) =>
        !keys.has(entry.key) && (entry.place_geoid === undefined || !places.has(entry.place_geoid)),
    );
    if (added.length > 0) writeFileSync(path, renderBoundarySources([...current, ...added]));
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

/**
 * `wards discover` (PIPE-ward-boundaries; D-320): for each state, its municipalities,
 * then counties and school units, of 10,000 people or more whose template seats are elected by
 * district or ward (wardCandidates over stage 1's jurisdictions, the Census listing and the stage 3
 * template), searched in both catalogs (discoverWards); each state's accepted layers are written
 * to data/boundary_sources.yaml before the next state is searched, except in a dry run. A state
 * with no stage 1 or stage 3 output is skipped.
 * Each state's journal (reports/wards/<ST>.journal.json) carries a pass over its candidates across
 * runs: the layers it kept are registered first, so `base` draws them even when this run searches
 * nothing, and the candidates the pass has searched are not searched again until it is complete.
 * With `budgetMinutes`, no candidate is started once the run has spent them; the journal keeps
 * where it stopped and the next run goes on from there.
 */
export async function runWardsDiscover(
  ctx: RunContext,
  opts: WardsDiscoverOptions,
): Promise<WardsDiscoverResult> {
  const path = join(dataDir(), 'boundary_sources.yaml');
  const clock = opts.clock ?? Date.now;
  const deadline = opts.budgetMinutes === undefined ? null : clock() + opts.budgetMinutes * 60_000;
  let registered: BoundarySource[] = [...(await loadBoundarySources())];
  const officialArcGisRoots = await loadOfficialArcGisServiceRoots();
  const wholeUnitDistricts = await loadWholeUnitDistricts();
  const listings = new Map<string, Map<string, ParsedListingRow>>();
  const lines: WardsDiscoverLine[] = [];
  let added = 0;
  for (const state of opts.states) {
    const jurisdictions = await loadStageRows(
      ctx,
      's01-base',
      state,
      'jurisdictions',
      BJurisdictionSchema,
    );
    if (jurisdictions === null) {
      lines.push({ state, skipped: 'no_base' });
      continue;
    }
    const template = await readTemplateOutput(ctx, state);
    if (template === null) {
      lines.push({ state, skipped: 'no_template' });
      continue;
    }
    const meta = await readStageMeta(ctx.bucket, 's01-base', state);
    const edition = meta?.datasets[LISTING_DATASET]?.edition ?? LISTING_EDITION;
    let listing = listings.get(edition);
    if (listing === undefined) {
      listing = new Map();
      for await (const row of readParsedListing(ctx, edition)) listing.set(row.pid6, row);
      listings.set(edition, listing);
    }
    const units = wardUnits(state, jurisdictions, listing);
    const candidates = (opts.kinds ?? WARD_KINDS).flatMap((kind) =>
      wardCandidates(state, template.template, units, [kind]),
    );
    const journal = await readWardJournal(ctx, state);
    const kept = journal?.accepted ?? [];
    if (!opts.dryRun) {
      if (kept.length > 0) await addBoundarySources(path, kept);
      registered = [...(await loadBoundarySources())];
    } else {
      const places = new Set(registered.map((entry) => entry.place_geoid));
      registered = [...registered, ...kept.filter((entry) => !places.has(entry.place_geoid))];
    }
    const resumed = journal !== null && !journal.complete;
    const found = await discoverWards(ctx, {
      state,
      candidates,
      registered,
      skip: new Set(resumed ? journal.searched : []),
      previousReport: resumed ? await readWardReport(ctx, state) : [],
      deadline,
      clock,
    });
    const next = nextWardJournal(journal, {
      state,
      today: ctx.today,
      candidates,
      searched: found.searched,
      accepted: found.accepted,
    });
    await ctx.bucket.putJson(wardJournalKey(state), next, WardJournalSchema);
    const done = new Set(next.searched);
    const remaining = next.complete
      ? 0
      : candidates.filter((city) => !done.has(city.unitKey)).length;
    lines.push({
      state,
      candidates: candidates.length,
      accepted: found.accepted.length,
      rejected: found.report.length,
      ...(remaining > 0 ? { remaining } : {}),
    });
    if (found.accepted.length > 0) {
      registered = [...registered, ...found.accepted];
      added += found.accepted.length;
      if (!opts.dryRun) await addBoundarySources(path, found.accepted);
    }
    if (deadline === null || clock() < deadline) {
      const knownLayerUrls = new Set(registered.map((entry) => normalizeArcGisLayerUrl(entry.url)));
      const rootScan = await discoverStateArcGisRootsForWards(ctx, {
        state,
        today: ctx.today,
        knownLayerUrls,
        extractedRoots: officialArcGisRoots,
        deadlineMs: deadline,
        clock,
      });
      if (rootScan.candidates.length > 0) {
        const unitContexts: DiscoveredArcGisUnitContext[] = [];
        for (const unit of units) {
          const geoid = unit.kind === 'county' ? unit.countyGeoid : unit.placeGeoid;
          if (geoid === null) continue;
          unitContexts.push({
            jurisdictionKey: unit.key,
            kind: unit.kind,
            name: unit.name,
            geoid,
            website: unit.website,
          });
        }
        const resolved = resolveDiscoveredArcGisBoundarySources({
          state,
          stateFips: stateByCode(state).fips,
          candidates: rootScan.candidates,
          units: unitContexts,
          existingBoundarySources: registered,
          wholeUnitDistricts,
          verifiedOn: ctx.today,
        });
        if (resolved.entries.length > 0) {
          registered = [...registered, ...resolved.entries];
          added += resolved.entries.length;
          if (!opts.dryRun) await addBoundarySources(path, resolved.entries);
        }
      }
      if (rootScan.rootsAttempted > 0) {
        ctx.log.info('wards.arcgis_root_discover', {
          state,
          rootsAvailable: rootScan.rootsAvailable,
          rootsAttempted: rootScan.rootsAttempted,
          hubPortals: rootScan.hubPortalsCount,
          discovered: rootScan.candidates.length,
          stoppedByDeadline: rootScan.stoppedByDeadline,
        });
      }
    }
  }
  return { lines, added: opts.dryRun ? 0 : added };
}

/** `wards discover --state <ST,ST|all> [--dry-run]`: one line per state, then the entries added. */
function wardsDiscoverCommand(deps: CliDeps): Command {
  return {
    name: 'wards discover',
    usage: WARDS_DISCOVER_USAGE,
    description:
      'search the ArcGIS Online and Socrata catalogs for the ward layers of district-elected units of 10,000 people or more and register those that meet every rule in data/boundary_sources.yaml',
    needsFetcher: () => true,
    beforeEnv(args) {
      const states = args.states;
      if (
        states === null ||
        [...args.flags.keys()].some(
          (flag) => flag !== WARD_KINDS_FLAG && flag !== WARD_BUDGET_FLAG,
        ) ||
        wardKinds(args.flags.get(WARD_KINDS_FLAG)) === null ||
        wardBudget(args.flags.get(WARD_BUDGET_FLAG)) === null ||
        (states !== 'all' && states.includes('US'))
      ) {
        console.error(`usage: pnpm run pipeline ${WARDS_DISCOVER_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args) {
      const wanted = args.states ?? 'all';
      const states = (
        wanted === 'all'
          ? PIPELINE_STATES.map((row) => row.code).filter((code) => code !== 'US')
          : [...wanted]
      ).sort();
      const budgetMinutes = wardBudget(args.flags.get(WARD_BUDGET_FLAG)) ?? undefined;
      const result = await (deps.wardsDiscover ?? runWardsDiscover)(ctx, {
        states,
        dryRun: args.dryRun,
        kinds: wardKinds(args.flags.get(WARD_KINDS_FLAG)) ?? WARD_KINDS,
        ...(budgetMinutes === undefined ? {} : { budgetMinutes }),
      });
      for (const line of result.lines) {
        console.log(
          'skipped' in line
            ? `wards discover ${line.state}: skipped ${line.skipped}`
            : `wards discover ${line.state}: candidates=${String(line.candidates)} accepted=${String(line.accepted)} rejected=${String(line.rejected)}${line.remaining === undefined ? '' : ` remaining=${String(line.remaining)}`}`,
        );
      }
      console.log(`wards discover: ${String(result.added)} entries added`);
      return 0;
    },
  };
}

const REFRESH = 'refresh';
const REFRESH_PARTS: readonly NonNullable<StageOptions['refresh']>[] = ['budgets'];

const SEED_LINE = 'datasets seed --dataset <id> --edition <e> --file <path> --source-url <url>';
const SEED_USAGE = `usage: pnpm run pipeline ${SEED_LINE}`;
const SEED_FLAGS: ReadonlySet<string> = new Set(['dataset', 'edition', 'file', 'source-url']);
const PLAN_OUT = 'plan-out';
const ONLY_CHANGED = 'only-changed';

/** `base --part websites|wards`: rerun step 10 or ward layers alone on the state's newest stage 1 output. */
const BASE_PARTS: readonly NonNullable<StageOptions['part']>[] = ['websites', 'wards'];

/**
 * A stage command: the module over `--state`, or with `--plan-out` only the states it would run.
 * With `refresh`, it also takes `--refresh <part>` (`base --refresh budgets`, PIPE-budgets); with
 * `parts`, `--part <part>` (`base --part websites`). Any other value, or both flags at once, is a
 * usage error.
 */
function stageCommand(opts: {
  name: StageCommandName;
  states: string;
  needsFetcher: boolean;
  module: StageModule;
  refresh?: readonly NonNullable<StageOptions['refresh']>[];
  parts?: readonly NonNullable<StageOptions['part']>[];
  planChanged?: (ctx: RunContext, states: readonly string[]) => Promise<readonly string[]>;
}): Command {
  const refreshParts = opts.refresh ?? [];
  const stageParts = opts.parts ?? [];
  const refreshUsage = refreshParts.length === 0 ? '' : ` [--refresh ${refreshParts.join('|')}]`;
  const partUsage = stageParts.length === 0 ? '' : ` [--part ${stageParts.join('|')}]`;
  const changedUsage = opts.planChanged === undefined ? '' : ' [--only-changed]';
  const usage = `${opts.name} [--state <${opts.states}>] [--dry-run] [--plan-out <path>]${refreshUsage}${partUsage}${changedUsage}`;
  return {
    name: opts.name,
    usage,
    needsFetcher: (args) => opts.needsFetcher && !args.flags.has(PLAN_OUT),
    async run(ctx, args) {
      const refreshValue = args.flags.get(REFRESH);
      const refresh =
        refreshValue === undefined ? undefined : refreshParts.find((part) => part === refreshValue);
      const partValue = args.flags.get(PART);
      const part =
        partValue === undefined ? undefined : stageParts.find((value) => value === partValue);
      const onlyChangedValue = args.flags.get(ONLY_CHANGED);
      const onlyChanged = onlyChangedValue === SWITCH_ON;
      if (
        [...args.flags.keys()].some(
          (flag) =>
            flag !== PLAN_OUT &&
            !(flag === ONLY_CHANGED && opts.planChanged !== undefined) &&
            !(flag === REFRESH && refreshParts.length > 0) &&
            !(flag === PART && stageParts.length > 0),
        ) ||
        (onlyChangedValue !== undefined && !onlyChanged) ||
        (onlyChanged && !args.flags.has(PLAN_OUT)) ||
        (refreshValue !== undefined && refresh === undefined) ||
        (partValue !== undefined && part === undefined) ||
        (refresh !== undefined && part !== undefined)
      ) {
        console.error(`usage: pnpm run pipeline ${usage}`);
        return 2;
      }
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        const all = await opts.module.states(ctx);
        const wanted = args.states;
        const selected =
          wanted === null || wanted === 'all' ? all : all.filter((code) => wanted.includes(code));
        const states =
          onlyChanged && opts.planChanged !== undefined
            ? await opts.planChanged(ctx, selected)
            : selected;
        writeFileSync(planOut, `${JSON.stringify({ states })}\n`);
        return 0;
      }
      const { exitCode, summaries } = await runStage(opts.module, ctx, args.states ?? 'all', {
        dryRun: args.dryRun,
        ...(refresh === undefined ? {} : { refresh }),
        ...(part === undefined ? {} : { part }),
      });
      if (args.dryRun) {
        for (const summary of summaries) {
          const files = summary.files.map((file) => `${file.name} ${String(file.rows)}`).join(', ');
          console.log(`dry run ${summary.state}: ${summary.status}; ${files}`);
        }
      }
      return exitCode;
    },
  };
}

/** `--fetch` (`registration`, `pay`): conditional requests of every file the sources name. */
const FETCH_SWITCH = 'fetch';
const REGISTRATION_USAGE =
  'registration [--state <ST,ST|all>] [--fetch] [--dry-run] [--plan-out <path>]';

/**
 * `registration` (PIPE-registration): the stage over `--state`, reading the stored files, or with
 * `--fetch` after a conditional request of each; with `--plan-out` only the states it would run. A
 * dry run prints each state's files and its counters.
 */
function registrationCommand(deps: CliDeps): Command {
  return {
    name: 'registration',
    usage: REGISTRATION_USAGE,
    needsFetcher: (args) => !args.flags.has(PLAN_OUT),
    async run(ctx, args) {
      const fetchFlag = args.flags.get(FETCH_SWITCH);
      if (
        [...args.flags.keys()].some((flag) => flag !== PLAN_OUT && flag !== FETCH_SWITCH) ||
        (fetchFlag !== undefined && fetchFlag !== SWITCH_ON)
      ) {
        console.error(`usage: pnpm run pipeline ${REGISTRATION_USAGE}`);
        return 2;
      }
      const make = deps.registration ?? makeS07Registration;
      const module = make({ fetch: fetchFlag === SWITCH_ON });
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        const all = await module.states(ctx);
        const wanted = args.states;
        const states =
          wanted === null || wanted === 'all' ? all : all.filter((code) => wanted.includes(code));
        writeFileSync(planOut, `${JSON.stringify({ states })}\n`);
        return 0;
      }
      // Each state's counters, from its `registration:<ST>` check, for the dry run's lines.
      const counters = new Map<string, string>();
      const watched: StageModule = {
        ...module,
        async run(c, state, opts) {
          const result = await module.run(c, state, opts);
          const check = result.checks.find(
            (item) => item.name === `${REGISTRATION_COUNTS_CHECK}:${state}`,
          );
          if (check !== undefined) counters.set(state, check.detail);
          return result;
        },
      };
      const { exitCode, summaries } = await runStage(watched, ctx, args.states ?? 'all', {
        dryRun: args.dryRun,
      });
      if (args.dryRun) {
        for (const summary of summaries) {
          const files = summary.files.map((file) => `${file.name} ${String(file.rows)}`).join(', ');
          const counts = counters.get(summary.state);
          console.log(
            `dry run ${summary.state}: ${summary.status}; ${files}${counts === undefined ? '' : `; ${counts}`}`,
          );
        }
      }
      return exitCode;
    },
  };
}

const DERIVE_USAGE = 'derive [--state <ST,ST|all>] [--dry-run]';

/**
 * `derive` (PIPE-derived): the derived facts stage over `--state`; each state's line carries its
 * files and the counts of its `derive` check. It makes no request.
 */
function deriveCommand(module: StageModule): Command {
  return {
    name: 'derive',
    usage: DERIVE_USAGE,
    needsFetcher: () => false,
    async run(ctx, args) {
      if (args.flags.size > 0) {
        console.error(`usage: pnpm run pipeline ${DERIVE_USAGE}`);
        return 2;
      }
      const counters = new Map<string, string>();
      const watched: StageModule = {
        ...module,
        async run(c, state, opts) {
          const result = await module.run(c, state, opts);
          const check = result.checks.find((item) => item.name === DERIVE_CHECK);
          if (check !== undefined) counters.set(state, check.detail);
          return result;
        },
      };
      const { exitCode, summaries } = await runStage(watched, ctx, args.states ?? 'all', {
        dryRun: args.dryRun,
      });
      for (const summary of summaries) {
        const files = summary.files.map((file) => `${file.name} ${String(file.rows)}`).join(', ');
        const counts = counters.get(summary.state);
        console.log(
          `${args.dryRun ? 'dry run ' : ''}${summary.state}: ${summary.status}; ${files}${counts === undefined ? '' : `; ${counts}`}`,
        );
      }
      return exitCode;
    },
  };
}

const BUNDLE_USAGE =
  'bundle [--kind full|geometry] [--state <ST,ST|all>] [--plan-out <path> | --stages-ran <run id>] [--withhold <file,file>] [--artifact-dir <dir> [--artifact-all]] [--dry-run]';
const STAGES_RAN = 'stages-ran';
const WITHHOLD = 'withhold';
/** The folder a published bundle's promotion artifact is written to (PIPE-promote). */
const ARTIFACT_DIR = 'artifact-dir';
/** `bundle --artifact-all`: the complete artifact in place of the incremental one. */
const ARTIFACT_ALL = 'artifact-all';

function bundleCommand(deps: CliDeps): Command {
  return {
    name: 'bundle',
    usage: BUNDLE_USAGE,
    // stage 3 grounds its quotes through the fetcher
    needsFetcher: () => true,
    beforeEnv(args) {
      const all = args.flags.get(ARTIFACT_ALL);
      if (
        (all !== undefined && (all !== SWITCH_ON || !args.flags.has(ARTIFACT_DIR))) ||
        (args.flags.has(ARTIFACT_DIR) && args.flags.has(PLAN_OUT))
      ) {
        console.error('--artifact-dir writes a published bundle; --artifact-all needs it');
        console.error(`usage: pnpm run pipeline ${BUNDLE_USAGE}`);
        return Promise.resolve(2);
      }
      const withholdFlag = args.flags.get(WITHHOLD);
      if (withholdFlag !== undefined) {
        const kind = args.flags.get('kind') ?? 'full';
        if (
          kind !== 'full' ||
          args.flags.has(PLAN_OUT) ||
          parseWithholdFlag(withholdFlag) === null
        ) {
          console.error(
            `--withhold is only valid for full bundles and accepts only: ${WITHHOLDABLE.join(', ')}`,
          );
          console.error(`usage: pnpm run pipeline ${BUNDLE_USAGE}`);
          return Promise.resolve(2);
        }
      }
      return Promise.resolve(null);
    },
    async run(ctx, args) {
      const kind = args.flags.get('kind') ?? 'full';
      const planOut = args.flags.get(PLAN_OUT);
      const stagesRan = args.flags.get(STAGES_RAN);
      const withholdFlag = args.flags.get(WITHHOLD);
      const withhold = withholdFlag === undefined ? null : parseWithholdFlag(withholdFlag);
      if (
        [...args.flags.keys()].some(
          (flag) =>
            !['kind', PLAN_OUT, STAGES_RAN, WITHHOLD, ARTIFACT_DIR, ARTIFACT_ALL].includes(flag),
        ) ||
        (kind !== 'full' && kind !== 'geometry') ||
        (planOut !== undefined && stagesRan !== undefined) ||
        ((planOut !== undefined || stagesRan !== undefined) && kind !== 'full') ||
        planOut === '' ||
        (stagesRan !== undefined && !/^\d{1,20}$/.test(stagesRan)) ||
        (withholdFlag !== undefined &&
          (withhold === null || kind !== 'full' || planOut !== undefined))
      ) {
        console.error(`usage: pnpm run pipeline ${BUNDLE_USAGE}`);
        return 2;
      }
      const wanted = args.states ?? 'all';
      // D-1006: the states of stages 3 to 5, grouped so that no two groups name a common host.
      if (planOut !== undefined) {
        const plan = await calendarPlan(
          ctx.bucket,
          await listTemplateFiles(defaultTemplatesDir()),
          wanted,
          (state) => {
            ctx.log.warn('bundle.plan_unsupported_state', { state });
          },
        );
        const path = isAbsolute(planOut) ? planOut : resolve(repoRoot(), planOut);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, `${JSON.stringify(plan)}\n`);
        console.log(`groups=${String(plan.groups.length)} stale=${String(plan.stale.length)}`);
        return 0;
      }
      // With --stages-ran, the matrix of that workflow run ran stages 3 to 5; the bundle reruns none.
      // Any state missing stage outputs from this run is passed into per-state fallback.
      let failedStages: string[] = [];
      if (stagesRan !== undefined) {
        const states = (await listTemplateFiles(defaultTemplatesDir()))
          .map((file) => file.state)
          .filter((state) => wanted === 'all' || wanted.includes(state));
        failedStages = await stagesNotRun(ctx.bucket, states, stagesRan);
        if (failedStages.length > 0) {
          ctx.log.warn('bundle.stages_not_run', {
            missing: failedStages,
            missingCount: failedStages.length,
          });
        }
      }
      const artifactDir = folderFlag(args, ARTIFACT_DIR) ?? null;
      const result = await deps.runBundle(
        ctx,
        {
          kind,
          dryRun: args.dryRun,
          states: stagesRan === undefined ? wanted : [],
          ...(failedStages.length === 0 ? {} : { failedStages }),
          ...(withhold === null ? {} : { withhold }),
          ...(artifactDir === null
            ? {}
            : { artifactDir, artifactAll: args.flags.has(ARTIFACT_ALL) }),
        },
        deps.bundleDeps(),
      );
      ctx.log.info('bundle.result', {
        kind,
        dryRun: args.dryRun,
        status: result.status,
        fullVersion: result.status === 'published' ? result.fullVersion : null,
        geometryVersion: result.status === 'published' ? result.geometryVersion : null,
        reason: result.status === 'stopped' ? result.reason : null,
        failed: result.status === 'stopped' ? [...result.failed] : [],
      });
      return result.status === 'stopped' ? 1 : 0;
    },
  };
}

const ALLOW_LINK_ONLY_FORMS = 'allow-link-only-forms';
const KINDS = 'kinds';
const SAMPLE_USAGE = `sample-bundle --out <dir> [--${ALLOW_LINK_ONLY_FORMS}] | sample-bundle --${KINDS} money,records --out <dir>`;

/** `--kinds <list>`: the zod message of a bad list, or null when it parses. */
function kindsProblem(value: string): string | null {
  const parsed = SampleKindsSchema.safeParse(value);
  return parsed.success ? null : parsed.error.issues.map((issue) => issue.message).join('; ');
}

/**
 * `sample-bundle --kinds money,records --out <dir>`: the sample `money` and `records` folders from
 * the published bundles, for the people of `<dir>/full/` (PIPE-sample-money-records). The builder
 * logs `sample.money.done`, `sample.records.done` or `sample.records.absent` with its reason; an
 * absent records folder is a result and exits 0. Exit 1 on a SampleError.
 */
async function sampleKindsRun(deps: CliDeps, ctx: RunContext, args: ParsedArgs): Promise<number> {
  const out = args.flags.get('out') ?? '';
  const kinds = SampleKindsSchema.parse(args.flags.get(KINDS));
  const root = repoRoot();
  try {
    const result = await deps.buildSampleKinds({
      ctx,
      outDir: isAbsolute(out) ? out : resolve(root, out),
      kinds,
      gitSha: await deps.bundleDeps().gitSha(root),
    });
    const records = result.records;
    ctx.log.info('sample.result', {
      status: 'done',
      kinds,
      moneyVersion: result.money?.version ?? null,
      recordsVersion: records !== null && 'version' in records ? records.version : null,
      recordsAbsent: records !== null && 'absent' in records ? records.absent : null,
    });
    return 0;
  } catch (error) {
    if (error instanceof SampleError) {
      // The error's message is its code and detail: a file, a line number or a gate, never a row.
      console.error(error.message);
      ctx.log.error('sample.result', { status: error.code });
      return 1;
    }
    throw error;
  }
}

/**
 * `sample-bundle --out <dir> [--allow-link-only-forms]`: B-sample's builder over the pipeline's
 * home. A relative `--out` is resolved against the repository root. Exit 1 when the folder is too
 * large, the source missing, or no kept form is fillable without the option. With `--kinds`, the
 * sample folders of the other bundle kinds instead (`sampleKindsRun`).
 */
function sampleCommand(deps: CliDeps): Command {
  return {
    name: 'sample-bundle',
    usage: SAMPLE_USAGE,
    needsFetcher: () => false,
    beforeEnv(args) {
      const kinds = args.flags.get(KINDS);
      if (kinds === undefined) {
        return Promise.resolve(null);
      }
      const problem = kindsProblem(kinds);
      if (problem !== null) {
        console.error(`--${KINDS}: ${problem}`);
        return Promise.resolve(2);
      }
      const out = args.flags.get('out');
      if (
        out === undefined ||
        out === '' ||
        args.states !== null ||
        args.dryRun ||
        [...args.flags.keys()].some((flag) => flag !== 'out' && flag !== KINDS)
      ) {
        console.error(`usage: pnpm run pipeline ${SAMPLE_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args) {
      if (args.flags.has(KINDS)) {
        return sampleKindsRun(deps, ctx, args);
      }
      const out = args.flags.get('out');
      if (
        out === undefined ||
        out === '' ||
        args.states !== null ||
        args.dryRun ||
        [...args.flags.keys()].some((flag) => flag !== 'out' && flag !== ALLOW_LINK_ONLY_FORMS) ||
        (args.flags.get(ALLOW_LINK_ONLY_FORMS) ?? SWITCH_ON) !== SWITCH_ON
      ) {
        console.error(`usage: pnpm run pipeline ${SAMPLE_USAGE}`);
        return 2;
      }
      const root = repoRoot();
      try {
        const result = await deps.buildSample(ctx, {
          outDir: isAbsolute(out) ? out : resolve(root, out),
          counties: SAMPLE_COUNTIES,
          states: SAMPLE_STATES,
          maxBytes: SAMPLE_MAX_BYTES,
          now: ctx.now,
          gitSha: await deps.bundleDeps().gitSha(root),
          ...(args.flags.has(ALLOW_LINK_ONLY_FORMS) ? { allowLinkOnlyForms: true } : {}),
        });
        ctx.log.info('sample.result', {
          status: 'built',
          fullVersion: result.fullVersion,
          geometryVersion: result.geometryVersion,
          bytes: result.bytes,
          photos: result.photos,
          stateGeometryReplaced: result.stateGeometryReplaced,
        });
        return 0;
      } catch (error) {
        if (error instanceof SampleTooLarge) {
          ctx.log.error('sample.result', { status: 'too_large', bytes: error.bytes });
          return 1;
        }
        if (error instanceof SampleSourceMissing) {
          ctx.log.error('sample.result', { status: 'source_missing', reason: error.message });
          return 1;
        }
        if (error instanceof SampleNoFillableForm) {
          ctx.log.error('sample.result', { status: error.code, keptForms: error.kept });
          return 1;
        }
        throw error;
      }
    },
  };
}

const CRAWL_USAGE =
  'crawl [--state <ST,ST|all>] [--due] [--unfinished-only] [--crawl-scope <full|registered>] [--budget-minutes <1-330>] [--dry-run] [--plan-out <path>]';
const DUE = 'due';
const BUDGET_MINUTES = 'budget-minutes';
const PLAN_ID = 'plan-id';
const RECONCILE = 'reconcile';
const UNFINISHED_ONLY = 'unfinished-only';
/** The value main gives the `due` flag for the `--due` switch; parseArgs never gives an empty value. */
const SWITCH_ON = '';

/** The states due today, and on each day the crawl was missed. */
async function dueCrawlStates(
  ctx: RunContext,
  chosen: readonly string[],
): Promise<readonly string[]> {
  const open = await openWindowStates(ctx);
  const retry = await retryCrawlStates(ctx, chosen);
  const due = new Set(
    weekOfGap(missedSince({ MISSED_SINCE: ctx.env.MISSED_SINCE }), ctx.now).flatMap((day) =>
      dueStates(chosen, open, day, retry),
    ),
  );
  return chosen.filter((state) => due.has(state));
}

/**
 * `crawl` (PIPE-crawl-extract): the selected states, or with `--due` the day's due states; with
 * `--plan-out` it writes them and crawls nothing, because `states(ctx)` cannot express the due rule.
 */
function crawlCommand(): Command {
  return {
    name: 'crawl',
    usage: CRAWL_USAGE,
    needsFetcher: (args) => !args.flags.has(PLAN_OUT),
    async run(ctx, args) {
      const allowed = new Set([PLAN_OUT, DUE, BUDGET_MINUTES, 'crawl-scope', UNFINISHED_ONLY]);
      const scope = args.flags.get('crawl-scope') ?? 'full';
      const due = args.flags.get(DUE);
      const unfinishedOnly = args.flags.get(UNFINISHED_ONLY);
      const minutesText = args.flags.get(BUDGET_MINUTES) ?? String(DEFAULT_CRAWL_BUDGET_MINUTES);
      const minutes = /^\d{1,3}$/.test(minutesText) ? Number(minutesText) : Number.NaN;
      const states = args.states;
      if (
        [...args.flags.keys()].some((flag) => !allowed.has(flag)) ||
        (due !== undefined && due !== SWITCH_ON) ||
        (unfinishedOnly !== undefined && unfinishedOnly !== SWITCH_ON) ||
        (scope !== 'full' && scope !== 'registered') ||
        !(minutes >= 1 && minutes <= DEFAULT_CRAWL_BUDGET_MINUTES) ||
        (states !== null && states !== 'all' && states.includes('US'))
      ) {
        console.error(`usage: pnpm run pipeline ${CRAWL_USAGE}`);
        return 2;
      }
      const all = sortedStateCodes();
      const chosen =
        states === null || states === 'all' ? all : all.filter((c) => states.includes(c));
      const selection = due === undefined ? chosen : await dueCrawlStates(ctx, chosen);
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        const ordered =
          states === null || states === 'all' ? await orderFor(ctx, 'crawl', selection) : selection;
        writeFileSync(planOut, `${JSON.stringify({ states: ordered })}\n`);
        return 0;
      }
      const module = makeS06Crawl({
        registeredOnly: scope === 'registered',
        unfinishedOnly: unfinishedOnly === SWITCH_ON,
        budgetMs: minutes * 60_000,
        clock: systemClock,
        dryRun: args.dryRun,
      });
      const { exitCode } = await runStage(module, ctx, selection, { dryRun: args.dryRun });
      return exitCode;
    },
  };
}

const MONEY_USAGE = 'money [--state <ST,ST|all>] [--due] [--dry-run] [--plan-out <path>]';

/**
 * `money` (stage 7, PIPE-results-money and PIPE-state-finance): the money stage over `--state`; with
 * `--due` the stage of the report deadline windows (D-945), which runs only the finance states whose
 * calendar holds a due date d with d <= today <= d + 2 and reads no FEC file. With `--plan-out` it
 * writes the states it would run and runs nothing.
 */
function moneyCommand(module: StageModule, dueModule: StageModule): Command {
  return {
    name: 'money',
    usage: MONEY_USAGE,
    needsFetcher: (args) => !args.flags.has(PLAN_OUT),
    async run(ctx, args) {
      const due = args.flags.get(DUE);
      if (
        [...args.flags.keys()].some((flag) => flag !== PLAN_OUT && flag !== DUE) ||
        (due !== undefined && due !== SWITCH_ON)
      ) {
        console.error(`usage: pnpm run pipeline ${MONEY_USAGE}`);
        return 2;
      }
      const stage = due === undefined ? module : dueModule;
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        const all = await stage.states(ctx);
        const wanted = args.states;
        const states =
          wanted === null || wanted === 'all' ? all : all.filter((code) => wanted.includes(code));
        writeFileSync(planOut, `${JSON.stringify({ states })}\n`);
        return 0;
      }
      const { exitCode, summaries } = await runStage(stage, ctx, args.states ?? 'all', {
        dryRun: args.dryRun,
      });
      if (args.dryRun) {
        for (const summary of summaries) {
          const files = summary.files.map((file) => `${file.name} ${String(file.rows)}`).join(', ');
          console.log(`dry run ${summary.state}: ${summary.status}; ${files}`);
        }
      }
      return exitCode;
    },
  };
}

const FORMS_USAGE =
  'forms [--state <ST,ST|all>] [--weekly | --recover-local] [--dry-run] [--plan-out <path> [--plan-id <id>]] | forms --shard <n> --plan-id <id> [--dry-run] | forms --reconcile --plan-id <id>';
const WEEKLY = 'weekly';
const RECOVER_FORMS = 'recover-local';

/**
 * `forms` (PIPE-forms, stage 12): the states with a form list among `--state`; supports sharded
 * daily planning (`--plan-out`), per-shard execution with publisher leases and per-form
 * checkpointing (`--shard`), and post-run reconciliation (`--reconcile`).
 */
function formsCommand(module: StageModule): Command {
  return {
    name: 'forms',
    usage: FORMS_USAGE,
    needsFetcher: (args) => !args.flags.has(PLAN_OUT) && !args.flags.has(RECONCILE),
    async run(ctx, args, fetcher) {
      const weekly = args.flags.get(WEEKLY);
      const local = args.flags.get(RECOVER_FORMS);
      const shardFlag = args.flags.get(SHARD_FLAG);
      const planIdFlag = args.flags.get(PLAN_ID);
      const reconcileFlag = args.flags.get(RECONCILE);
      const allowed = new Set([PLAN_OUT, WEEKLY, RECOVER_FORMS, SHARD_FLAG, PLAN_ID, RECONCILE]);
      if (
        [...args.flags.keys()].some((flag) => !allowed.has(flag)) ||
        (local !== undefined &&
          (local !== SWITCH_ON ||
            weekly !== undefined ||
            shardFlag !== undefined ||
            reconcileFlag !== undefined ||
            ctx.isCi)) ||
        (weekly !== undefined && weekly !== SWITCH_ON) ||
        (reconcileFlag !== undefined && reconcileFlag !== SWITCH_ON) ||
        (shardFlag !== undefined && (!/^\d{1,3}$/.test(shardFlag) || reconcileFlag !== undefined))
      ) {
        console.error(`usage: pnpm run pipeline ${FORMS_USAGE}`);
        return 2;
      }

      const planId = planIdFlag ?? ctx.runId;
      if (reconcileFlag === SWITCH_ON) {
        const plan = await readFormsPlan(ctx.bucket, planId);
        if (plan === null) {
          ctx.log.error('forms.reconcile_plan_missing', { planId });
          console.error(`forms plan not found for ${planId}`);
          return 1;
        }
        const reconciliation = await reconcileFormsPlan(ctx, plan);
        ctx.log.info('forms.reconcile', {
          planId: reconciliation.planId,
          ok: reconciliation.ok,
          plannedStates: reconciliation.plannedStates,
          plannedForms: reconciliation.plannedForms,
          completedForms: reconciliation.completedForms,
          missingCount: reconciliation.missing.length,
          incompleteShards: reconciliation.incompleteShards,
        });
        console.log(
          `forms_reconcile plan=${reconciliation.planId} planned=${String(reconciliation.plannedForms)} completed=${String(reconciliation.completedForms)} missing=${String(reconciliation.missing.length)}`,
        );
        return reconciliation.ok ? 0 : 1;
      }

      if (shardFlag !== undefined) {
        const shardIndex = Number(shardFlag);
        const plan = await readFormsPlan(ctx.bucket, planId);
        if (plan === null) {
          ctx.log.error('forms.shard_plan_missing', { planId, shard: shardIndex });
          console.error(`forms plan not found for ${planId}`);
          return 1;
        }
        const shard = plan.shards.find((entry) => entry.index === shardIndex);
        if (shard === undefined) {
          ctx.log.error('forms.shard_not_found', { planId, shard: shardIndex });
          console.error(`forms plan ${planId} has no shard ${String(shardIndex)}`);
          return 1;
        }
        const owner = `${ctx.runId}-shard-${String(shardIndex)}`;
        const leased: string[] = [];
        try {
          if (!args.dryRun) {
            for (const host of shard.publishers) {
              const acquired = await acquirePublisherLease(ctx.bucket, {
                host,
                owner,
                planId,
                now: ctx.now,
              });
              if (!acquired.acquired) {
                ctx.log.warn('forms.publisher_lease_busy', {
                  planId,
                  shard: shardIndex,
                  host,
                  holder: acquired.holder.owner,
                });
                return 1;
              }
              leased.push(host);
            }
          }
          const formIdsByState = new Map(
            Object.entries(shard.form_ids_by_state).map(([st, ids]) => [st, new Set(ids)]),
          );
          const shardedModule =
            module === s12Forms
              ? makeS12Forms({
                  states: () => Promise.resolve(shard.states),
                  library: (state) => () => loadFormsLibrary(state),
                  refusals: () => loadFormsRefusals(),
                  planId,
                  formIdsByState,
                })
              : module;
          const { exitCode } = await runStage(shardedModule, ctx, shard.states, {
            dryRun: args.dryRun,
          });
          return exitCode;
        } finally {
          for (const host of leased) {
            await releasePublisherLease(ctx.bucket, host, owner);
          }
        }
      }

      const listed = await module.states(ctx);
      const wanted = args.states;
      const chosen =
        wanted === null || wanted === 'all' ? listed : listed.filter((st) => wanted.includes(st));
      if (wanted !== null && wanted !== 'all') {
        for (const state of wanted.filter((st) => !listed.includes(st))) {
          ctx.log.info('forms.not_listed', { state });
        }
      }
      if (local !== undefined) {
        const { states: recoveryList, urls } = await recoveryStates(
          ctx,
          chosen,
          loadFormsLibrary,
          await loadFormsRefusals(),
        );
        const states = await orderFormRun(ctx, recoveryList, true);
        const planOut = args.flags.get(PLAN_OUT);
        if (planOut !== undefined) {
          writeFileSync(planOut, JSON.stringify({ states }) + '\n');
          return 0;
        }
        ctx.log.info('forms.recovery_plan', { states, forms: urls.size });
        if (!states.length || args.dryRun) return 0;
        const localRun = await localFormsContext(ctx, requireFetcher(fetcher), urls);
        try {
          const { exitCode } = await runStage(module, localRun.context, states, { dryRun: false });
          return exitCode;
        } finally {
          await localRun.close();
        }
      }
      const { due, notDue } = statesForFormsRun(chosen, ctx.today, weekly !== undefined);
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        const ordered = await orderFormRun(ctx, due, false);
        const plannedWork = [];
        for (const st of ordered) {
          try {
            const [lib, prevState, meta] = await Promise.all([
              loadFormsLibrary(st),
              readFormsState(ctx, st),
              readStageMeta(ctx.bucket, module.id, st),
            ]);
            const observedSeconds =
              meta !== null
                ? Math.max(
                    1,
                    Math.round((Date.parse(meta.finished_at) - Date.parse(meta.started_at)) / 1000),
                  )
                : null;
            let oldestCheckedAt: string | null = null;
            let hasNeverChecked = false;
            const prevById = new Map((prevState?.forms ?? []).map((r) => [r.id, r]));
            for (const entry of lib.entries) {
              const rec = prevById.get(entry.id);
              if (!rec || rec.checked_at === null) {
                hasNeverChecked = true;
                break;
              }
              if (oldestCheckedAt === null || rec.checked_at < oldestCheckedAt) {
                oldestCheckedAt = rec.checked_at;
              }
            }
            plannedWork.push({
              state: st,
              entries: lib.entries,
              observedSeconds,
              oldestCheckedAt: hasNeverChecked ? null : oldestCheckedAt,
            });
          } catch {
            // If a test supplies a synthetic state without data/forms/<st>.yaml, keep compatibility.
            plannedWork.push({
              state: st,
              entries: [],
              observedSeconds: null,
              oldestCheckedAt: null,
            });
          }
        }
        const plan = planFormShards(plannedWork, {
          planId,
          day: ctx.today,
          now: ctx.now,
          cadence: weekly !== undefined ? 'weekly' : 'daily',
        });
        if (!args.dryRun && plan.shards.length > 0) {
          await writeFormsPlan(ctx.bucket, plan);
        }
        const payload = {
          plan_id: plan.plan_id,
          states: plan.shards.length > 0 ? plan.states : due,
          shards: plan.shards.map((s) => s.index),
          total_forms: plan.total_forms,
          deferred_low_urgency: plan.deferred_low_urgency.length,
        };
        const outPath = isAbsolute(planOut) ? planOut : resolve(repoRoot(), planOut);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, `${JSON.stringify(payload)}\n`);
        return 0;
      }
      const runStates = [...due];
      for (const state of notDue) {
        if ((await readStageMeta(ctx.bucket, module.id, state)) === null) {
          runStates.push(state);
        } else {
          ctx.log.info('forms.not_due', { state });
        }
      }
      const { exitCode } = await runStage(module, ctx, await orderFormRun(ctx, runStates, false), {
        dryRun: args.dryRun,
      });
      return exitCode;
    },
  };
}

const FORMS_SEED_USAGE =
  'forms seed --file <path> --source-url <url> --state <ST> [--archive-url <web archive capture> | --fetched-at <instant saved>]';
const FORMS_SEED_FLAGS: ReadonlySet<string> = new Set([
  'file',
  'source-url',
  'archive-url',
  'fetched-at',
]);

/** The one state of `--state`, or null when it names none, several, all or US. */
function oneState(args: ParsedArgs): string | null {
  const states = args.states;
  if (states === null || states === 'all' || states.length !== 1 || states[0] === 'US') {
    return null;
  }
  return states[0] ?? null;
}

/**
 * `forms seed`: a form the owner saved by hand (OI-local-fetches); a refused file exits 2 with its
 * code. `--archive-url` names the web archive capture the copy came from, of the same URL;
 * `--fetched-at` the instant the owner saved a live copy. Either is the copy's as-of date.
 */
const formsSeedCommand: Command = {
  name: 'forms seed',
  usage: FORMS_SEED_USAGE,
  needsFetcher: () => false,
  async run(ctx, args) {
    const file = args.flags.get('file');
    const sourceUrl = args.flags.get('source-url');
    const archiveUrl = args.flags.get('archive-url');
    const fetchedAt = args.flags.get('fetched-at');
    const state = oneState(args);
    if (
      [...args.flags.keys()].some((flag) => !FORMS_SEED_FLAGS.has(flag)) ||
      file === undefined ||
      sourceUrl === undefined ||
      state === null ||
      args.dryRun
    ) {
      console.error(`usage: pnpm run pipeline ${FORMS_SEED_USAGE}`);
      return 2;
    }
    try {
      const { sha256 } = await seedForm(
        ctx,
        {
          file: isAbsolute(file) ? file : resolve(repoRoot(), file),
          sourceUrl,
          state,
          ...(archiveUrl === undefined ? {} : { archiveUrl }),
          ...(fetchedAt === undefined ? {} : { fetchedAt }),
        },
        () => loadFormsLibrary(state),
      );
      console.log(`seeded ${state} form, sha256 ${sha256}`);
      return 0;
    } catch (error) {
      if (error instanceof FormsSeedError) {
        console.error(error.code);
        return 2;
      }
      throw error;
    }
  },
};

const FORMS_FIELDS_USAGE = 'forms fields --state <ST> --id <form id> [--save-fixture]';
const SAVE_FIXTURE = 'save-fixture';

/**
 * `forms fields`: the stored file's fields as a field-map skeleton; with `--save-fixture` the file
 * and its sidecar become the fill test's blank under `pipeline/forms/__fixtures__/<st>/`.
 */
const formsFieldsCommand: Command = {
  name: 'forms fields',
  usage: FORMS_FIELDS_USAGE,
  needsFetcher: () => false,
  async run(ctx, args) {
    const id = args.flags.get('id');
    const save = args.flags.get(SAVE_FIXTURE);
    const state = oneState(args);
    if (
      [...args.flags.keys()].some((flag) => flag !== 'id' && flag !== SAVE_FIXTURE) ||
      id === undefined ||
      (save !== undefined && save !== SWITCH_ON) ||
      state === null ||
      args.dryRun
    ) {
      console.error(`usage: pnpm run pipeline ${FORMS_FIELDS_USAGE}`);
      return 2;
    }
    const record = (await readFormsState(ctx, state))?.forms.find((form) => form.id === id);
    const sha256 = record?.sha256 ?? null;
    if (record === undefined || sha256 === null || record.checked_at === null) {
      console.error('forms_fields.no_record');
      return 2;
    }
    const bytes = await ctx.bucket.getBytes(bucketKeys.asset('forms', sha256, 'pdf'));
    if (bytes === null) {
      console.error('forms_fields.no_file');
      return 1;
    }
    process.stdout.write(fieldMapSkeleton(id, sha256, await describeFields(bytes)));
    if (save !== undefined) {
      const dir = join(import.meta.dirname, 'forms', '__fixtures__', state.toLowerCase());
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${sha256}.pdf`), bytes);
      const meta = {
        url: record.source_url,
        fetchedAt: record.checked_at,
        sha256,
        contentType: 'application/pdf',
      };
      writeFileSync(join(dir, `${sha256}.meta.json`), `${JSON.stringify(meta, null, 2)}\n`);
      ctx.log.info('forms.fixture_saved', { state, formId: id, sha256Prefix: sha256.slice(0, 12) });
    }
    return 0;
  },
};

const WAVES_USAGE = 'waves [--json]';
/** The one switch of `waves`, which takes no value. */
const JSON_SWITCH = 'json';
/** The switch of `daily-plan` and `adapter-health` that prints a human-readable summary. */
const SUMMARY_SWITCH = 'summary';
/** The switch of `adapter-health` that reads recent reports from the configured bucket. */
const FROM_BUCKET = 'from-bucket';
/** The switch of `daily-exception-report` that refuses missing or empty input files. */
const REQUIRE_INPUT = 'require-input';

const DAILY_PLAN_USAGE = 'daily-plan [--summary] [--top <n>] [--floor <0.5-1.0>]';
const DAILY_PLAN_FLAGS = new Set([SUMMARY_SWITCH, 'top', 'floor']);

/** `daily-plan`: cross-lane coverage metrics, bottlenecks, and ranked next gap-closing priorities. */
function dailyPlanCommand(deps: CliDeps): Command {
  return {
    name: 'daily-plan',
    usage: DAILY_PLAN_USAGE,
    description:
      'Cross-lane coverage metrics, bottlenecks, and ranked gap-closing priorities (local read-only).',
    needsFetcher: () => false,
    run() {
      return Promise.reject(new Error('daily-plan runs without the environment'));
    },
    async runWithoutEnv(args) {
      const summaryFlag = args.flags.get(SUMMARY_SWITCH);
      if (
        args.states !== null ||
        args.dryRun ||
        [...args.flags.keys()].some((flag) => !DAILY_PLAN_FLAGS.has(flag)) ||
        (summaryFlag !== undefined && summaryFlag !== SWITCH_ON)
      ) {
        console.error(`usage: pnpm run pipeline ${DAILY_PLAN_USAGE}`);
        return 2;
      }
      const topRaw = args.flags.get('top');
      let top: number | undefined;
      if (topRaw !== undefined) {
        if (!/^\d+$/.test(topRaw)) {
          console.error(`usage: pnpm run pipeline ${DAILY_PLAN_USAGE}`);
          return 2;
        }
        const parsedTop = Number(topRaw);
        if (!Number.isInteger(parsedTop) || parsedTop < 1 || parsedTop > 500) {
          console.error(`usage: pnpm run pipeline ${DAILY_PLAN_USAGE}`);
          return 2;
        }
        top = parsedTop;
      }
      const floorRaw = args.flags.get('floor');
      let targetFloor: number | undefined;
      if (floorRaw !== undefined) {
        const parsedFloor = Number(floorRaw);
        if (!Number.isFinite(parsedFloor) || parsedFloor < 0.5 || parsedFloor > 1) {
          console.error(`usage: pnpm run pipeline ${DAILY_PLAN_USAGE}`);
          return 2;
        }
        targetFloor = parsedFloor;
      }

      const planner = deps.dailyPlan ?? buildDailyPlan;
      const plan = await planner({
        ...(top !== undefined ? { maxWorkItems: top } : {}),
        ...(targetFloor !== undefined ? { targetFloor } : {}),
      });
      if (summaryFlag !== undefined) {
        console.log(
          renderDailyPlanMarkdown(plan, top !== undefined ? { topQueue: top } : {}).trimEnd(),
        );
      } else {
        console.log(JSON.stringify(plan, null, 2));
      }
      return 0;
    },
  };
}

const ADAPTER_HEALTH_USAGE = 'adapter-health [--input <path>] [--from-bucket] [--summary]';
const ADAPTER_HEALTH_FLAGS = new Set([SUMMARY_SWITCH, FROM_BUCKET, 'input']);

/** `adapter-health`: read-only drift, silent zero-row, and failure-streak diagnostics. */
function adapterHealthCommand(deps: CliDeps): Command {
  return {
    name: 'adapter-health',
    usage: ADAPTER_HEALTH_USAGE,
    description:
      'Classify adapter drift, silent zero-row runs, and failure streaks from local metrics, JSON, or bucket reports.',
    needsFetcher: () => false,
    beforeEnv(args) {
      const summaryFlag = args.flags.get(SUMMARY_SWITCH);
      const fromBucketFlag = args.flags.get(FROM_BUCKET);
      const explicitInput = args.flags.get('input');
      if (
        args.states !== null ||
        args.dryRun ||
        [...args.flags.keys()].some((flag) => !ADAPTER_HEALTH_FLAGS.has(flag)) ||
        (summaryFlag !== undefined && summaryFlag !== SWITCH_ON) ||
        (fromBucketFlag !== undefined && fromBucketFlag !== SWITCH_ON) ||
        (fromBucketFlag !== undefined && explicitInput !== undefined)
      ) {
        console.error(`usage: pnpm run pipeline ${ADAPTER_HEALTH_USAGE}`);
        return Promise.resolve(2);
      }
      if (fromBucketFlag !== undefined) {
        return Promise.resolve(null);
      }

      const defaultPath =
        deps.adapterHealthDefaultPath?.() ??
        join(repoRoot(), 'pipeline-state', 'adapter-health.json');
      const targetPath = explicitInput ?? (existsSync(defaultPath) ? defaultPath : null);

      let comparisons: ReturnType<typeof parseAdapterHealthInput>['comparisons'] = [];
      let thresholds: ReturnType<typeof parseAdapterHealthInput>['thresholds'] = {};
      if (targetPath !== null) {
        if (!existsSync(targetPath)) {
          console.error(`adapter-health: input file not found: ${targetPath}`);
          return Promise.resolve(2);
        }
        try {
          const parsedJson: unknown = JSON.parse(readFileSync(targetPath, 'utf8'));
          const normalized = parseAdapterHealthInput(parsedJson);
          comparisons = normalized.comparisons;
          thresholds = normalized.thresholds;
        } catch (error) {
          const errorCode = error instanceof Error ? error.name : 'Error';
          console.error(`adapter-health: invalid input (${errorCode})`);
          return Promise.resolve(2);
        }
      }

      const report = classifyAdapterHealth(comparisons, thresholds);
      if (summaryFlag !== undefined) {
        console.log(renderAdapterHealthMarkdown(report).trimEnd());
      } else {
        console.log(JSON.stringify(report, null, 2));
      }
      return Promise.resolve(0);
    },
    async run(ctx, args) {
      const comparisons = await collectBucketAdapterComparisons(ctx.bucket, ctx.today);
      const report = classifyAdapterHealth(comparisons);
      if (args.flags.has(SUMMARY_SWITCH)) {
        console.log(renderAdapterHealthMarkdown(report).trimEnd());
      } else {
        console.log(JSON.stringify(report, null, 2));
      }
      return 0;
    },
  };
}

const DAILY_EXCEPTION_REPORT_USAGE =
  'daily-exception-report [--input <path>] [--history <path>] [--history-out <path>] [--require-input] [--summary]';
const DAILY_EXCEPTION_REPORT_FLAGS = new Set([
  SUMMARY_SWITCH,
  REQUIRE_INPUT,
  'input',
  'history',
  'history-out',
]);

/**
 * `daily-exception-report`: evaluates nightly directory funnel history (including zero-count
 * nights) for two-night shared-cause work orders, triggers immediate 0-night safety stops,
 * builds the edition transition bridge, and prints one zero-PII daily exception report.
 */
function dailyExceptionReportCommand(deps: CliDeps): Command {
  return {
    name: 'daily-exception-report',
    usage: DAILY_EXCEPTION_REPORT_USAGE,
    description:
      'Evaluate nightly directory work orders, immediate safety stops, and edition transition bridge.',
    needsFetcher: () => false,
    run() {
      return Promise.reject(new Error('daily-exception-report runs without the environment'));
    },
    runWithoutEnv(args) {
      const summaryFlag = args.flags.get(SUMMARY_SWITCH);
      const requireInputFlag = args.flags.get(REQUIRE_INPUT);
      if (
        args.states !== null ||
        args.dryRun ||
        [...args.flags.keys()].some((flag) => !DAILY_EXCEPTION_REPORT_FLAGS.has(flag)) ||
        (summaryFlag !== undefined && summaryFlag !== SWITCH_ON) ||
        (requireInputFlag !== undefined && requireInputFlag !== SWITCH_ON)
      ) {
        console.error(`usage: pnpm run pipeline ${DAILY_EXCEPTION_REPORT_USAGE}`);
        return Promise.resolve(2);
      }

      const explicitInput = args.flags.get('input');
      const defaultPath =
        deps.dailyExceptionReportDefaultPath?.() ??
        join(repoRoot(), 'pipeline-state', 'daily-exception-input.json');
      const targetPath = explicitInput ?? (existsSync(defaultPath) ? defaultPath : null);
      if (requireInputFlag !== undefined && targetPath === null) {
        console.error(`daily-exception-report: required input file missing: ${defaultPath}`);
        return Promise.resolve(2);
      }

      const today = new Date().toISOString().slice(0, 10);
      let inputPayload: ReturnType<typeof parseDailyExceptionReportInput> =
        parseDailyExceptionReportInput({
          day: today,
          baselineEditionId: 'baseline-none',
          candidateEditionId: 'candidate-none',
        });

      if (targetPath !== null) {
        if (!existsSync(targetPath)) {
          console.error(`daily-exception-report: input file not found: ${targetPath}`);
          return Promise.resolve(2);
        }
        try {
          const rawText = readFileSync(targetPath, 'utf8');
          if (requireInputFlag !== undefined && rawText.trim() === '') {
            console.error(`daily-exception-report: required input file is empty: ${targetPath}`);
            return Promise.resolve(2);
          }
          const parsedJson: unknown = JSON.parse(rawText);
          inputPayload = parseDailyExceptionReportInput(parsedJson);
        } catch (error) {
          const errorCode = error instanceof Error ? error.name : 'Error';
          console.error(`daily-exception-report: invalid input (${errorCode})`);
          return Promise.resolve(2);
        }
      }

      const historyPath = args.flags.get('history');
      if (historyPath !== undefined) {
        if (!existsSync(historyPath)) {
          console.error(`daily-exception-report: history file not found: ${historyPath}`);
          return Promise.resolve(2);
        }
        try {
          const parsedHistory = NightlyDirectoryHistorySchema.parse(
            JSON.parse(readFileSync(historyPath, 'utf8')),
          );
          inputPayload = { ...inputPayload, history: parsedHistory };
        } catch (error) {
          const errorCode = error instanceof Error ? error.name : 'Error';
          console.error(`daily-exception-report: invalid history (${errorCode})`);
          return Promise.resolve(2);
        }
      }

      let built: ReturnType<typeof buildDailyExceptionReport>;
      try {
        built = buildDailyExceptionReport(inputPayload);
      } catch (error) {
        const errorCode = error instanceof Error ? error.name : 'Error';
        console.error(`daily-exception-report: build failed (${errorCode})`);
        return Promise.resolve(2);
      }

      const historyOut = args.flags.get('history-out');
      if (historyOut !== undefined) {
        const resolvedOut = isAbsolute(historyOut) ? historyOut : resolve(repoRoot(), historyOut);
        mkdirSync(dirname(resolvedOut), { recursive: true });
        writeFileSync(
          resolvedOut,
          `${JSON.stringify(built.evaluation.updatedHistory, null, 2)}\n`,
          'utf8',
        );
      }

      if (summaryFlag !== undefined) {
        console.log(renderDailyExceptionReportMarkdown(built.report).join('\n'));
      } else {
        console.log(JSON.stringify(built.report, null, 2));
      }
      return Promise.resolve(0);
    },
  };
}

/** `waves`: the waves of data/wave-dates.yaml (PIPE-wave-plan); no request, bucket or environment. */
const wavesCommand: Command = {
  name: 'waves',
  usage: WAVES_USAGE,
  needsFetcher: () => false,
  run() {
    return Promise.reject(new Error('waves runs without the environment'));
  },
  async runWithoutEnv(args) {
    const json = args.flags.get(JSON_SWITCH);
    if ([...args.flags.keys()].some((flag) => flag !== JSON_SWITCH) || (json ?? 'on') !== 'on') {
      console.error(`usage: pnpm run pipeline ${WAVES_USAGE}`);
      return 2;
    }
    const rows = await loadWaveDates();
    return runWaves({
      rows,
      json: json !== undefined,
      print: (text) => process.stdout.write(text),
    });
  },
};

const FILINGS_USAGE =
  'filings [--source <id[,id]>] [--state <ST,ST|all>] [--from-archive] [--open-window-alarm] [--no-publish | --artifact-dir <dir>] [--dry-run] | filings [--state <ST,ST|all>] [--due] [--open-window-alarm] --plan-out <path> [--dry-run]';
const FILINGS_PUBLISH_USAGE = 'filings publish --run <run id> [--artifact-dir <dir>] [--dry-run]';
const FILINGS_SPECIAL_WATCH_USAGE =
  'filings special-watch [--state <ST,ST|all>] [--out <path>] [--dry-run]';
const FILINGS_OFFICE_WATCH_USAGE =
  'filings office-watch [--state <ST,ST|all>] [--max-requests <N>] [--dry-run]';
const NO_PUBLISH = 'no-publish';
const OPEN_WINDOW_ALARM = 'open-window-alarm';
const HOURLY = 'hourly';
/** `records-documents --if-changed`: a scope runs only when one of its sources changed (D-945). */
const IF_CHANGED = 'if-changed';
const FROM_ARCHIVE = 'from-archive';

const FILINGS_SEED_USAGE = 'filings seed --source <id> --manifest <path>';

/**
 * `filings seed`: a candidate list the owner saved by hand (OI-local-fetches) stored as the
 * registered source's raw snapshot, dated by its own fetch or archive capture; the next
 * `filings --source <id> --from-archive` parses it. A refused manifest exits 2 with its code.
 */
function filingsSeedCommand(deps: CliDeps): Command {
  return {
    name: 'filings seed',
    usage: FILINGS_SEED_USAGE,
    needsFetcher: () => false,
    async run(ctx, args) {
      const source = args.flags.get('source');
      const manifestPath = args.flags.get('manifest');
      const adapter = deps.filingAdapters.find((entry) => entry.id === source);
      if (
        [...args.flags.keys()].some((flag) => flag !== 'source' && flag !== 'manifest') ||
        args.states !== null ||
        args.dryRun ||
        manifestPath === undefined ||
        adapter === undefined
      ) {
        console.error(`usage: pnpm run pipeline ${FILINGS_SEED_USAGE} (a registered source)`);
        return 2;
      }
      let manifest;
      try {
        const path = isAbsolute(manifestPath) ? manifestPath : resolve(repoRoot(), manifestPath);
        manifest = SeedManifestSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
      } catch {
        console.error('filings_seed.manifest');
        return 2;
      }
      try {
        const stored = await seedFilings(ctx, adapter, manifest);
        console.log(`seeded ${adapter.id}: ${String(stored.bytes)} bytes, sha256 ${stored.sha256}`);
        return 0;
      } catch (error) {
        if (error instanceof FilingsSeedError) {
          console.error(error.message);
          return 2;
        }
        throw error;
      }
    },
  };
}

const FRESHNESS = 'freshness';
const FRESHNESS_USAGE = 'freshness [--check] [--source ID,ID] [--state ST,ST|all] [--out PATH]';
const CHECK = 'check';
const FRESHNESS_FLAGS: ReadonlySet<string> = new Set([CHECK, 'source', 'out']);

/**
 * `freshness` (PIPE-freshness): the report of every source's last fetch and every field family's
 * age, from the home alone. With `--check`, one line per failing source and family row (and per
 * unscheduled source, which never fails) and exit 1 when any failed.
 */
const freshnessCommand: Command = {
  name: FRESHNESS,
  usage: FRESHNESS_USAGE,
  needsFetcher: () => false,
  async beforeEnv(args) {
    const sources = sourceList(args);
    const out = args.flags.get('out');
    if (
      [...args.flags.keys()].some((flag) => !FRESHNESS_FLAGS.has(flag)) ||
      (args.flags.get(CHECK) ?? SWITCH_ON) !== SWITCH_ON ||
      out === '' ||
      sources === undefined
    ) {
      console.error(`usage: pnpm run pipeline ${FRESHNESS_USAGE}`);
      return 2;
    }
    const known = new Set((await readSources()).map((entry) => entry.id));
    const recordedOnly = await recordedOnlySources();
    const unknown = (sources ?? []).filter((id) => !known.has(id) && !recordedOnly.has(id));
    if (unknown.length > 0) {
      console.error(`freshness: not a read source of data/sources.yaml: ${unknown.join(', ')}`);
      return 2;
    }
    return null;
  },
  async run(ctx, args) {
    const result = await runFreshness(ctx, {
      check: args.flags.has(CHECK),
      sources: sourceList(args) ?? null,
      states: args.states ?? 'all',
      out: args.flags.get('out') ?? null,
    });
    for (const line of result.lines) {
      console.log(line);
    }
    const { summary } = result.report;
    console.log(
      `freshness: ${String(result.report.sources.length)} sources, ${String(summary.stale)} stale, ${String(summary.never_fetched)} never fetched, ${String(summary.schedule_below_target)} below target, ${String(summary.unscheduled)} unscheduled; ${String(summary.past_target)} fields past target`,
    );
    return result.exitCode;
  },
};

const CONTESTS_MEASURE_USAGE = 'contests-measure --state <ST[,ST...]|all> [--dry-run]';

/** The states `contests-measure` runs, in order; null when `--state` is missing or names US. */
function measureStates(args: ParsedArgs): readonly string[] | null {
  const { states } = args;
  if (states === null) {
    return null;
  }
  if (states === 'all') {
    return PIPELINE_STATES.map((row) => row.code);
  }
  return states.includes('US') ? null : states;
}

/**
 * `contests-measure` (D-942 O-B): what MEDSL's LOCAL rows hold, per state in sequence, written to
 * `reports/contests/measure/<ST>.json`; one line per state. Exit 1 when a state's file lacks a
 * column read, naming the state and the column.
 */
const contestsMeasureCommand: Command = {
  name: 'contests-measure',
  usage: CONTESTS_MEASURE_USAGE,
  needsFetcher: () => true,
  beforeEnv(args) {
    if (args.flags.size > 0 || measureStates(args) === null) {
      console.error(`usage: pnpm run pipeline ${CONTESTS_MEASURE_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    let exitCode = 0;
    for (const state of measureStates(args) ?? []) {
      try {
        const coverage = await measureLocalCoverage(ctx, state);
        const okYears = coverage.years.filter((year) => year.status === 'ok');
        const contests = okYears.reduce((sum, year) => sum + year.contests, 0);
        const years = okYears.length === 0 ? 'none' : okYears.map((y) => y.year).join(',');
        console.log(
          `${state} years=${years} contests=${String(contests)} offices=${String(coverage.distinctOffices)}`,
        );
      } catch (error) {
        if (error instanceof MedslHeaderError) {
          console.error(`${state} header: missing ${error.missing.join(', ')}`);
          exitCode = 1;
          continue;
        }
        throw error;
      }
    }
    return exitCode;
  },
};

const CONTESTS_USAGE = 'contests --state <ST[,ST...]|all> [--dry-run] [--from <year>]';

/**
 * `contests` (PIPE-contest-inventory): the stage over `--state`, one line per state with its status
 * and its counts (`groups`, `placed` and one per reason). MEDSL's years are opened through the
 * fetcher, as `results` opens them. `--from <year>` is accepted for the history command and reads
 * what a run without it reads: every MEDSL year and stored export.
 */
function contestsCommand(module: StageModule): Command {
  return {
    name: 'contests',
    usage: CONTESTS_USAGE,
    needsFetcher: () => true,
    beforeEnv(args) {
      const { states } = args;
      const fromYear = fromYearOf(args);
      if (
        [...args.flags.keys()].some((flag) => flag !== FROM) ||
        fromYear === undefined ||
        historyStage(module, fromYear) === null ||
        states === null ||
        (states !== 'all' && states.includes('US'))
      ) {
        console.error(`usage: pnpm run pipeline ${CONTESTS_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args) {
      const stage = historyStage(module, fromYearOf(args) ?? null) ?? module;
      // The counts each state's run reports, kept to print beside its status.
      const details = new Map<string, string>();
      const counted: StageModule = {
        ...stage,
        async run(runCtx, state, opts) {
          const result = await stage.run(runCtx, state, opts);
          const check = result.checks.find((c) => c.name === CONTESTS_CHECK);
          if (check !== undefined) {
            details.set(state, check.detail);
          }
          return result;
        },
      };
      const { exitCode, summaries } = await runStage(counted, ctx, args.states ?? 'all', {
        dryRun: args.dryRun,
      });
      for (const summary of summaries) {
        const failed =
          summary.failedChecks.length > 0 ? ` failed=${summary.failedChecks.join(',')}` : '';
        const detail = details.get(summary.state);
        console.log(
          `${args.dryRun ? 'dry run ' : ''}contests ${summary.state}: ${summary.status}${failed}${detail === undefined ? '' : `; ${detail}`}`,
        );
      }
      return exitCode;
    },
  };
}

/** The `--source` list, or null when it is not given; undefined when it is not a list of ids. */
function sourceList(args: ParsedArgs): readonly string[] | null | undefined {
  const value = args.flags.get('source');
  if (value === undefined) {
    return null;
  }
  const ids = value.split(',');
  return ids.every((id) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) && new Set(ids).size === ids.length
    ? ids
    : undefined;
}

/** The coded adapters and one per table configuration (the configured table adapter). */
async function filingRegistry(deps: CliDeps): Promise<FilingRegistry> {
  const configs = deps.tableAdapterConfigs === undefined ? [] : await deps.tableAdapterConfigs();
  return buildFilingRegistry(configs, { base: deps.filingAdapters });
}

/** The `--state` selection of a filings command: null for all. */
function filingsStates(args: ParsedArgs): readonly string[] | null {
  return args.states === null || args.states === 'all' ? null : args.states;
}

/**
 * `filings` (PIPE-filings): every registered adapter that is due, or the `--source` ids forced;
 * `--from-archive` parses each source's newest archived body instead of fetching it. With
 * `--no-publish` it writes the stage outputs and the run's records only, running exactly the run's
 * planned sources when the run has a plan. With `--plan-out` it fetches nothing: it plans the run
 * (with `--due`, the sources due this hour; without, every source of the named states), writes the
 * plan to the home and `{ states }` to the path, and prints `states=<JSON array>` (PIPE-wf-filings).
 * With `--artifact-dir` a published bundle's promotion artifact is written there. With no
 * adapter registered it prints so and exits 0 without reading the environment.
 */
function filingsCommand(deps: CliDeps): Command {
  const allowed = new Set([
    'source',
    FROM_ARCHIVE,
    NO_PUBLISH,
    OPEN_WINDOW_ALARM,
    DUE,
    PLAN_OUT,
    ARTIFACT_DIR,
  ]);
  return {
    name: 'filings',
    usage: FILINGS_USAGE,
    needsFetcher: (args) =>
      !args.flags.has(FROM_ARCHIVE) && !args.flags.has(PLAN_OUT) && deps.filingAdapters.length > 0,
    async beforeEnv(args) {
      const sources = sourceList(args);
      const switches = [FROM_ARCHIVE, NO_PUBLISH, OPEN_WINDOW_ALARM, DUE].map((name) =>
        args.flags.get(name),
      );
      const planning = args.flags.has(PLAN_OUT);
      if (
        [...args.flags.keys()].some((flag) => !allowed.has(flag)) ||
        switches.some((value) => value !== undefined && value !== SWITCH_ON) ||
        sources === undefined ||
        (args.flags.has(DUE) && !planning) ||
        (args.flags.has(ARTIFACT_DIR) && (planning || args.flags.has(NO_PUBLISH))) ||
        (planning &&
          (sources !== null || args.flags.has(FROM_ARCHIVE) || args.flags.has(NO_PUBLISH)))
      ) {
        console.error(`usage: pnpm run pipeline ${FILINGS_USAGE}`);
        return 2;
      }
      const registry = await filingRegistry(deps);
      const known = new Set(registry.adapters.map((adapter) => adapter.id));
      const unknown = (sources ?? []).filter((id) => !known.has(id));
      if (unknown.length > 0) {
        console.error(`filings: not a registered adapter: ${unknown.join(', ')}`);
        return 2;
      }
      if (registry.adapters.length === 0 && !planning) {
        console.log('filings: no adapter is registered');
        return 0;
      }
      return null;
    },
    async run(ctx, args) {
      const registry = await filingRegistry(deps);
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        const windows = await openWindowsByState(ctx, ctx.now);
        const snapshots = await loadSnapshotSources();
        const localOnly = localOnlySources(
          registry.adapters,
          await loadSources(),
          await readRecordedHostModes(ctx.bucket),
        );
        const { plan } = await planAndPersistFilings(ctx.bucket, {
          runId: ctx.runId,
          now: ctx.now,
          today: ctx.today,
          adapters: registry.adapters,
          jurisdictions: registry.jurisdictions,
          snapshots,
          open: windows.open,
          openStates: windows.openStates,
          parallelTracks: windows.parallelTracks,
          localOnly,
          states: filingsStates(args),
          due: args.flags.has(DUE),
          ...(args.flags.has(OPEN_WINDOW_ALARM) ? { closedWindowDailyOnly: true } : {}),
        });
        const uncovered = await evaluateUncoveredOpenFilingIssuers({
          windows: windows.openWindowList,
          now: ctx.now,
          adapters: registry.adapters,
          jurisdictions: registry.jurisdictions,
          snapshots,
          ctx,
        });
        if (uncovered.tasks.length > 0 || uncovered.missingVoteDayTotal > 0) {
          ctx.log.warn('filings.uncovered_open_issuers', {
            total: uncovered.tasks.length,
            missingVoteDayTotal: uncovered.missingVoteDayTotal,
            states: uncovered.summary.map((row) => ({
              state: row.state,
              windows: row.count,
              issuers: row.issuers.length,
              missingVoteDayBodies: row.missingVoteDayBodies ?? 0,
              earliestClose: row.earliestClose,
              latestClose: row.latestClose,
            })),
          });
          for (const line of uncovered.lines) {
            console.log(line);
          }
        }
        writeFileSync(planOut, `${JSON.stringify({ states: plan.states })}\n`);
        console.log(`states=${JSON.stringify(plan.states)}`);
        return 0;
      }
      const noPublish = args.flags.has(NO_PUBLISH);
      const openWindowAlarm = args.flags.has(OPEN_WINDOW_ALARM);
      const result = await runFilings(ctx, {
        sources: sourceList(args) ?? null,
        states: filingsStates(args),
        fromArchive: args.flags.has(FROM_ARCHIVE),
        dryRun: args.dryRun,
        adapters: registry.adapters,
        jurisdictions: registry.jurisdictions,
        publish: !noPublish,
        artifactDir: folderFlag(args, ARTIFACT_DIR) ?? null,
        plan: noPublish ? await readRunPlan(ctx.bucket, ctx.runId) : null,
        localOnly: localOnlySources(
          registry.adapters,
          await loadSources(),
          await readRecordedHostModes(ctx.bucket),
        ),
        ...(openWindowAlarm ? { openWindowAlarm: true } : {}),
      });
      if (args.dryRun) {
        for (const o of result.outcomes) {
          const reason = o.reason === null ? '' : ` (${o.reason})`;
          console.log(
            `dry run ${o.source} ${o.state}: ${o.outcome}${reason}, rows ${String(o.rows)}, errors ${String(o.errors)}, changed ${String(o.changed)}`,
          );
        }
      }
      return result.exitCode;
    },
  };
}

/**
 * `filings publish --run <id>` (PIPE-wf-filings): the run's one filings-only bundle from every state job's
 * record, then the run's report under `reports/filings/`, then with `--artifact-dir` a published
 * bundle's promotion artifact. Exit 1 when the publication was refused
 * or a changed source did not read back.
 */
const filingsPublishCommand: Command = {
  name: 'filings publish',
  usage: FILINGS_PUBLISH_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    const run = args.flags.get('run');
    if (
      [...args.flags.keys()].some((flag) => flag !== 'run' && flag !== ARTIFACT_DIR) ||
      args.states !== null ||
      run === undefined ||
      !/^[A-Za-z0-9-]{1,64}$/.test(run)
    ) {
      console.error(`usage: pnpm run pipeline ${FILINGS_PUBLISH_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const result = await publishRun(ctx, args.flags.get('run') ?? '');
    const published = result.report.sources.filter((entry) => entry.published).length;
    console.log(
      `${args.dryRun ? 'dry run ' : ''}filings publish: ${result.publication.status}, ${String(result.report.sources.length)} sources attempted, ${String(published)} published, ${String(result.report.registration_list_changed.length)} lists changed, ${String(result.report.registration_page_changed.length)} pages changed`,
    );
    const dir = folderFlag(args, ARTIFACT_DIR) ?? null;
    if (dir !== null && result.publication.status === 'published') {
      await writeFilingsArtifact(ctx, { version: result.publication.version, dir });
    }
    return result.exitCode;
  },
};

/**
 * `filings special-watch`: runs the daily per-order check over `data/filings/special-watch-list.yaml`,
 * tracking permitted publisher, last comparable check, signed-order status, and carrying overdue
 * expired watches into explicit review without ever creating vacancies or elections by itself.
 */
const filingsSpecialWatchCommand: Command = {
  name: 'filings special-watch',
  usage: FILINGS_SPECIAL_WATCH_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if ([...args.flags.keys()].some((flag) => flag !== 'out')) {
      console.error(`usage: pnpm run pipeline ${FILINGS_SPECIAL_WATCH_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const result = await runSpecialWatchChecks(ctx, {
      states: args.states === 'all' || args.states === null ? null : args.states,
    });
    const out = args.flags.get('out');
    if (out !== undefined) {
      const target = isAbsolute(out) ? out : resolve(repoRoot(), out);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `${JSON.stringify(result, null, 2)}\n`);
    }
    console.log(
      `${args.dryRun ? 'dry run ' : ''}filings special-watch: ${String(result.totalWatches)} watches, ${String(result.checkedCount)} checked, ${String(result.manualReviewCount)} manual review, ${String(result.expiredInReviewCount)} expired in review`,
    );
    return 0;
  },
};

/**
 * `filings office-watch`: watches open-window filing offices from `data/filings/filing-offices.yaml`
 * within a bounded per-run request budget, stores section checksums and snapshot pointers, routes
 * changed candidate pages to the universal reader, and evaluates filing-office alarms.
 */
const filingsOfficeWatchCommand: Command = {
  name: 'filings office-watch',
  usage: FILINGS_OFFICE_WATCH_USAGE,
  needsFetcher: () => true,
  beforeEnv(args) {
    if ([...args.flags.keys()].some((flag) => flag !== 'max-requests')) {
      console.error(`usage: pnpm run pipeline ${FILINGS_OFFICE_WATCH_USAGE}`);
      return Promise.resolve(2);
    }
    const maxRaw = args.flags.get('max-requests');
    if (maxRaw !== undefined && (!/^\d+$/.test(maxRaw) || Number(maxRaw) < 1)) {
      console.error(`usage: pnpm run pipeline ${FILINGS_OFFICE_WATCH_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const maxRaw = args.flags.get('max-requests');
    const result = await runFilingOfficeWatchStep(ctx, {
      states: args.states === 'all' || args.states === null ? null : args.states,
      ...(maxRaw !== undefined ? { maxRequests: Number(maxRaw) } : {}),
    });
    console.log(
      `${args.dryRun ? 'dry run ' : ''}filings office-watch: ${String(result.officesLoaded)} offices, ${String(result.openWindowOffices)} open, ${String(result.fetched)} fetched, ${String(result.changed)} changed, ${String(result.pointersWritten)} pointers, ${String(result.acceptedCandidates.length)} candidates, ${String(result.alarms.length)} alarms`,
    );
    return 0;
  },
};

const REPLAY_USAGE =
  'filings replay --state <ST> --from <YYYY-MM-DD> --to <YYYY-MM-DD> --out <dir> [--publish]';
const PUBLISH = 'publish';
const REPLAY_FLAGS: ReadonlySet<string> = new Set(['state', 'from', 'to', 'out', PUBLISH]);
/** The longest span a replay reads, the raw prefix's retention (D-327). */
const REPLAY_MAX_DAYS = 400;
const EVIDENCE_DIR = '.review-evidence';

/** The day number of a real calendar date `YYYY-MM-DD`, or null. */
function dayNumberOf(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  try {
    return toDayNumber(value);
  } catch {
    return null;
  }
}

/** The real path of `path`, through its nearest existing folder, so a link cannot hide where it lands. */
function realPathOf(path: string): string {
  let existing = path;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) {
      return path;
    }
    rest.unshift(basename(existing));
    existing = parent;
  }
  return join(realpathSync(existing), ...rest);
}

/** True when `out` lands inside the repository other than under `.review-evidence/`: replayed rows hold real names. */
function replayOutRefused(out: string): boolean {
  const root = realpathSync(repoRoot());
  const rel = relative(root, realPathOf(out));
  const inside = rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
  return inside && rel !== EVIDENCE_DIR && !rel.startsWith(`${EVIDENCE_DIR}${sep}`);
}

/** The replay's resolved `--out`: a relative path is resolved against the repository root. */
function replayOut(out: string): string {
  return isAbsolute(out) ? out : resolve(repoRoot(), out);
}

/**
 * `filings replay` (PIPE-filings-replay): one filings-only bundle per day under `--out`, from the
 * archived bodies. Exit 2 with `replay.bad_args` when the dates are not real dates, `from` is after
 * `to`, the span is over 400 days, or `--out` lands inside the repository other than under
 * `.review-evidence/`. `--state` takes any two-letter code: it names a folder of the archive.
 */
function replayCommand(deps: CliDeps): Command {
  return {
    name: 'filings replay',
    usage: REPLAY_USAGE,
    needsFetcher: () => false,
    beforeEnv(args) {
      const flag = (name: string) => args.flags.get(name);
      const [state, from, to, out] = [flag('state'), flag('from'), flag('to'), flag('out')];
      if (
        [...args.flags.keys()].some((name) => !REPLAY_FLAGS.has(name)) ||
        args.states !== null ||
        args.dryRun ||
        state === undefined ||
        from === undefined ||
        to === undefined ||
        out === undefined ||
        (args.flags.get(PUBLISH) ?? SWITCH_ON) !== SWITCH_ON
      ) {
        console.error(`usage: pnpm run pipeline ${REPLAY_USAGE}`);
        return Promise.resolve(2);
      }
      const fromDay = dayNumberOf(from);
      const toDay = dayNumberOf(to);
      const reason = !/^[A-Z]{2}$/.test(state)
        ? 'state'
        : fromDay === null || toDay === null
          ? 'date'
          : fromDay > toDay
            ? 'from_after_to'
            : toDay - fromDay + 1 > REPLAY_MAX_DAYS
              ? 'span'
              : replayOutRefused(replayOut(out))
                ? 'out_in_repository'
                : null;
      if (reason !== null) {
        deps.makeLogger('info').error('replay.bad_args', { reason });
        return Promise.resolve(2);
      }
      // `--publish` publishes one day per call (PIPE-filings-replay).
      if (args.flags.has(PUBLISH) && from !== to) {
        deps.makeLogger('info').error('replay.publish_one_day', { reason: 'range' });
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args) {
      const flag = (name: string) => args.flags.get(name) ?? '';
      const { days, publication, exitCode } = await runReplay(ctx, {
        state: flag('state'),
        from: flag('from'),
        to: flag('to'),
        out: replayOut(flag('out')),
        adapters: deps.filingAdapters,
        publish: args.flags.has(PUBLISH),
      });
      for (const day of days) {
        const sources = day.sources
          .map((source) => `${source.source} ${source.snapshot} ${String(source.rows)}`)
          .join(', ');
        console.log(`replay ${day.day}: ${sources}`);
      }
      if (publication !== null) {
        console.log(
          publication.status === 'published'
            ? `published ${publication.version}`
            : `not published: ${publication.reason}`,
        );
      }
      return exitCode;
    },
  };
}

const COVERAGE_USAGE = 'coverage --version <v> [--out <path>] [--dry-run]';
const COVERAGE_FLAGS: ReadonlySet<string> = new Set(['version', 'out']);

/** True when `version` is a bundle version the bucket's key layout accepts. */
function isBundleVersion(version: string): boolean {
  try {
    bucketKeys.coverage(version);
    return true;
  } catch {
    return false;
  }
}

/**
 * `coverage --version <v>` (PIPE-coverage-report): writes reports/coverage/<v>.md and, with
 * `--out`, a copy on the local disk (a relative path from the repository root). Prints the report's
 * key and each left-out jurisdiction and office type; exit 1 while either list is not empty or the
 * report cannot be made, 2 on a usage error.
 */
const coverageCommand: Command = {
  name: 'coverage',
  usage: COVERAGE_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    const version = args.flags.get('version');
    if (
      [...args.flags.keys()].some((flag) => !COVERAGE_FLAGS.has(flag)) ||
      args.states !== null ||
      version === undefined ||
      !isBundleVersion(version)
    ) {
      console.error(`usage: pnpm run pipeline ${COVERAGE_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const out = args.flags.get('out');
    let result: Awaited<ReturnType<typeof runCoverageReport>>;
    try {
      result = await runCoverageReport(ctx, {
        version: args.flags.get('version') ?? '',
        out: out === undefined ? null : isAbsolute(out) ? out : resolve(repoRoot(), out),
        dryRun: args.dryRun,
      });
    } catch (error) {
      if (error instanceof CoverageReportError) {
        // A fixed error code and the object's key: never a value.
        const failure = `coverage.${error.code}`;
        console.error(`${failure} ${error.objectKey}`);
        return 1;
      }
      throw error;
    }
    console.log(result.reportKey);
    for (const jurisdiction of result.leftOut.jurisdictions) {
      console.log(`left out: jurisdiction ${jurisdiction}`);
    }
    for (const officeType of result.leftOut.officeTypes) {
      console.log(`left out: office type ${officeType}`);
    }
    const leftOut = result.leftOut.jurisdictions.length + result.leftOut.officeTypes.length;
    return leftOut > 0 ? 1 : 0;
  },
};

const CRAWL_SIZE_USAGE = 'crawl-size [--out <path>]';

/**
 * `crawl-size` (D-945): the national daily crawl's sizing from the pipeline's home, printed as
 * JSON and, with `--out`, written to that file. It makes no request and writes nothing to the bucket.
 */
const crawlSizeCommand: Command = {
  name: 'crawl-size',
  usage: CRAWL_SIZE_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    const extra = [...args.flags.keys()].filter((flag) => flag !== 'out');
    if (extra.length > 0 || args.states !== null || args.flags.get('out') === '') {
      console.error(`usage: pnpm run pipeline ${CRAWL_SIZE_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const report = sizeCrawl(await gatherSizingInput(ctx));
    const json = `${JSON.stringify(report, null, 2)}\n`;
    process.stdout.write(json);
    const out = args.flags.get('out');
    if (out !== undefined) {
      writeFileSync(isAbsolute(out) ? out : resolve(repoRoot(), out), json);
    }
    return 0;
  },
};

const CRAWL_INVENTORY_USAGE = 'crawl-inventory --state <ST,ST|all> [--dry-run]';

/** One line of counts: the state, its sites by category and what was dropped or merged. */
function inventoryLine(label: string, counts: Omit<InventoryCounts, 'state'>): string {
  const categories = CRAWL_CATEGORIES.map(
    (category) =>
      `${category}=${category === 'unit' && !counts.unitsKnown ? 'not known yet' : String(counts.byCategory[category])}`,
  );
  return [
    label,
    `units_with_website=${counts.unitsKnown ? String(counts.unitsWithWebsite) : 'not known yet'}`,
    `sites=${String(counts.sites)}`,
    ...categories,
    `dropped_excluded=${String(counts.droppedExcluded)}`,
    `dropped_refused=${String(counts.droppedRefused)}`,
    `merged=${String(counts.merged)}`,
    `template_pages=${String(counts.templatePages)}`,
    `template_pages_screened=${String(counts.templatePagesScreened)}`,
    `template_pages_excluded=${String(counts.templatePagesExcluded)}`,
    `template_pages_unplaced=${String(counts.templatePagesUnplaced)}`,
  ].join(' ');
}

/**
 * `crawl-inventory` (PIPE-page-selection; D-945): writes each state's site inventory from stage 1's
 * units and the crawl registries (`US` takes the national entries) and prints its units with a
 * validated website and its sites by category (units on one site merge into one), with
 * `not known yet` for the units of a state with no complete stage 1 output. It makes no request.
 */
const crawlInventoryCommand: Command = {
  name: 'crawl-inventory',
  usage: CRAWL_INVENTORY_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (args.flags.size > 0 || args.states === null) {
      console.error(`usage: pnpm run pipeline ${CRAWL_INVENTORY_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    let registers: InventoryRegisters;
    try {
      registers = await loadInventoryRegisters();
    } catch (error) {
      if (error instanceof DataFileError) {
        for (const problem of error.problems) {
          console.error(problem);
        }
        return 1;
      }
      throw error;
    }
    const states =
      args.states === 'all' ? [...sortedStateCodes(), 'US'] : [...(args.states ?? [])].sort();
    const total = {
      unitsKnown: true,
      unitsWithWebsite: 0,
      byCategory: emptyCategoryCounts(),
      sites: 0,
      droppedExcluded: 0,
      droppedRefused: 0,
      merged: 0,
      templatePages: 0,
      templatePagesScreened: 0,
      templatePagesExcluded: 0,
      templatePagesUnplaced: 0,
    };
    for (const state of states) {
      const counts = await buildInventory(ctx, state, registers);
      console.log(inventoryLine(state, counts));
      total.unitsKnown &&= counts.unitsKnown;
      total.unitsWithWebsite += counts.unitsWithWebsite;
      for (const category of CRAWL_CATEGORIES) {
        total.byCategory[category] += counts.byCategory[category];
      }
      total.sites += counts.sites;
      total.droppedExcluded += counts.droppedExcluded;
      total.droppedRefused += counts.droppedRefused;
      total.merged += counts.merged;
      total.templatePages += counts.templatePages;
      total.templatePagesScreened += counts.templatePagesScreened;
      total.templatePagesExcluded += counts.templatePagesExcluded;
      total.templatePagesUnplaced += counts.templatePagesUnplaced;
    }
    if (states.length > 1) {
      console.log(inventoryLine('total', total));
    }
    return 0;
  },
};

const CRAWL_REGISTRY_USAGE =
  'crawl-registry --category <category> --url <official list URL> --out <dir>';
const CRAWL_REGISTRY_FLAGS: ReadonlySet<string> = new Set(['category', 'url', 'out']);
const REGISTRY_CATEGORIES: readonly string[] = CRAWL_CATEGORIES.filter(
  (category) => category !== 'unit',
);

function registryCategory(value: string | undefined): CrawlCategory | null {
  return CRAWL_CATEGORIES.find((category) => category === value && category !== 'unit') ?? null;
}

/**
 * `crawl-registry` (D-945): reads one official list through the fetcher and writes its text and
 * links as JSON to `--out` (a relative path from the repository root), so a crawl registry cites
 * what the list says. Exit 1 with the reason when the crawl policy refuses the list or it cannot be
 * read; it writes nothing else.
 */
const crawlRegistryCommand: Command = {
  name: 'crawl-registry',
  usage: CRAWL_REGISTRY_USAGE,
  needsFetcher: () => true,
  beforeEnv(args) {
    const url = args.flags.get('url');
    const out = args.flags.get('out');
    if (
      [...args.flags.keys()].some((flag) => !CRAWL_REGISTRY_FLAGS.has(flag)) ||
      args.states !== null ||
      args.dryRun ||
      registryCategory(args.flags.get('category')) === null ||
      url === undefined ||
      !SafeUrlSchema.safeParse(url).success ||
      out === undefined ||
      out === ''
    ) {
      console.error(`usage: pnpm run pipeline ${CRAWL_REGISTRY_USAGE}`);
      console.error(`categories: ${REGISTRY_CATEGORIES.join(', ')}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args, fetcher) {
    const category = registryCategory(args.flags.get('category'));
    const out = args.flags.get('out') ?? '';
    if (category === null) {
      return 2;
    }
    const { exitCode, line } = await crawlRegistry(
      { fetcher: requireFetcher(fetcher), bucket: ctx.bucket, now: ctx.now },
      { category, url: args.flags.get('url') ?? '' },
      isAbsolute(out) ? out : resolve(repoRoot(), out),
    );
    if (exitCode === 0) {
      console.log(line);
    } else {
      console.error(line);
    }
    return exitCode;
  },
};

const PAY_DISCOVER_USAGE = 'pay-discover';

/**
 * `pay-discover` (PIPE-pay): searches the Socrata catalog for payroll datasets and prints each
 * candidate (`candidate <JSON>`), each refusal with its rule, and the totals. A person checks every
 * candidate against the portal's terms before it is registered. It writes nothing in the bucket
 * but the fetcher's own robots.txt cache.
 */
const payDiscoverCommand: Command = {
  name: 'pay-discover',
  usage: PAY_DISCOVER_USAGE,
  needsFetcher: () => true,
  beforeEnv(args) {
    if (args.flags.size > 0 || args.states !== null || args.dryRun) {
      console.error(`usage: pnpm run pipeline ${PAY_DISCOVER_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx) {
    const report = await discover(discoveryDeps(ctx));
    for (const candidate of report.kept) {
      const line = {
        domain: candidate.domain,
        datasetId: candidate.datasetId,
        name: candidate.name,
        unit: { key: candidate.unit.key, name: candidate.unit.name, kind: candidate.unit.kind },
        unitBy: candidate.unitBy,
        attribution: candidate.attribution,
        licence: candidate.licence,
        titleColumn: candidate.titleColumn.field,
        amountColumn: candidate.amountColumn.field,
        rateKind: candidate.rateKind,
        columns: candidate.columns,
        electedTitles: candidate.electedTitles,
      };
      console.log(`candidate ${JSON.stringify(line)}`);
    }
    for (const refused of report.refused) {
      const name = JSON.stringify(refused.name);
      console.log(
        `refused ${refused.rule} ${refused.domain} ${refused.datasetId} ${name} ${refused.detail}`,
      );
    }
    for (const failed of report.failedSearches) {
      console.log(`search_failed ${JSON.stringify(failed.q)} ${failed.reason}`);
    }
    const units = `units=${String(report.units)} with_website=${String(report.unitsWithWebsite)}`;
    const seen = String(report.seen);
    const kept = String(report.kept.length);
    console.log(
      `${units} seen=${seen} candidates=${kept} refused=${String(report.refused.length)}`,
    );
    return report.failedSearches.length === 0 ? 0 : 1;
  },
};

const PAY_USAGE =
  'pay [--state <ST,ST|all>] [--fetch|--repair statutes] [--dry-run] [--plan-out <path>]';

/**
 * `pay` (PIPE-pay, stage 3b): each state's register rows and grounded statute rows. With `--fetch`
 * every register that may be read is first requested once for the run (step 1). With `--plan-out`
 * it writes the states and runs nothing. A dry run prints each state's counters.
 */
export function payCommand(module: S03PayModule = s03Pay): Command {
  return {
    name: 'pay',
    usage: PAY_USAGE,
    // Statute pages are grounded through the fetcher on every run.
    needsFetcher: (args) => !args.flags.has(PLAN_OUT),
    async run(ctx, args) {
      const fetch = args.flags.get(FETCH_SWITCH);
      const repair = args.flags.get('repair');
      if (
        [...args.flags.keys()].some(
          (flag) => flag !== PLAN_OUT && flag !== FETCH_SWITCH && flag !== 'repair',
        ) ||
        (fetch !== undefined && fetch !== SWITCH_ON) ||
        (repair !== undefined && (repair !== 'statutes' || args.flags.size !== 1))
      ) {
        console.error(`usage: pnpm run pipeline ${PAY_USAGE}`);
        return 2;
      }
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        const all = await module.states(ctx);
        const wanted = args.states;
        const states =
          wanted === null || wanted === 'all' ? all : all.filter((code) => wanted.includes(code));
        writeFileSync(planOut, `${JSON.stringify({ states })}\n`);
        return 0;
      }
      if (fetch !== undefined) {
        const fetched = await module.fetchRegisters(ctx);
        ctx.log.info('pay.fetch', {
          registers: Object.keys(fetched).length,
          stored: Object.values(fetched).filter((edition) => edition !== null).length,
        });
      }
      const target = repair === undefined ? module : { ...module, run: module.repair };
      const { exitCode, summaries } = await runStage(target, ctx, args.states ?? 'all', {
        dryRun: args.dryRun,
      });
      const retry = [];
      const repaired: string[] = [];
      for (const { state, status } of summaries) {
        const counts = module.countsOf(state) ?? {};
        const problems = Object.entries(counts).filter(
          ([name, n]) =>
            n > 0 &&
            [
              'repair_incomplete',
              'repair_deferred',
              'repair_raced',
              'repair_carried',
              'statute_unreachable',
              'statute_quote_ungrounded',
            ].includes(name),
        );
        if (status === 'failed' || problems.length) {
          retry.push(state);
          const detail = problems.map(([name, n]) => name + '=' + String(n)).join(' ');
          ctx.log.warn('pay.review', { state, status, ...Object.fromEntries(problems) });
          if (ctx.isCi)
            console.warn(
              '::warning::Pay evidence needs review in ' +
                state +
                ' (' +
                status +
                ' ' +
                detail +
                ')',
            );
        }
        if (repair !== undefined && status === 'done') repaired.push(state);
      }
      if (ctx.isCi && !args.dryRun && (retry.length || repair !== undefined)) {
        const lines = ['### Statutory pay evidence', ''];
        if (repair !== undefined)
          lines.push('States refreshed before expansion · ' + (repaired.join(', ') || 'none'));
        if (retry.length) {
          const states = retry.join(',');
          const retryCommand =
            'Review source warnings and rerun gh workflow run pipeline-base.yml --ref main -f command=pay -f states=' +
            states +
            ' then after verification gh workflow run pipeline-bundle.yml --ref main -f kind=full -f states=' +
            states;
          lines.push(retryCommand);
          console.warn('::warning::' + retryCommand);
        }
        if (ctx.env.GITHUB_STEP_SUMMARY) {
          try {
            appendFileSync(ctx.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
          } catch {
            ctx.log.warn('pay.summary_unavailable', {});
          }
        }
      }
      if (args.dryRun) {
        for (const summary of summaries) {
          const files = summary.files.map((file) => `${file.name} ${String(file.rows)}`).join(', ');
          console.log(`dry run ${summary.state}: ${summary.status}; ${files}`);
          const counts = Object.entries(module.countsOf(summary.state) ?? {})
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([name, value]) => `${name}=${String(value)}`)
            .join(' ');
          console.log(`dry run ${summary.state} counters: ${counts}`);
        }
      }
      return exitCode;
    },
  };
}

const CRAWL_DAILY_USAGE =
  'crawl-daily --plan-out <path> [--states <ST,ST|all>] | --shard <key> [--budget-minutes <n>] [--unfinished-only] [--dry-run]';
const PLAN_OUT_FLAG = 'plan-out';
const SHARD_FLAG = 'shard';
const BUDGET_FLAG = 'budget-minutes';
/** The shard stops starting work ten minutes before its budget, so a budget is at least 11. */
const SHARD_BUDGET_MIN = 11;

function shardBudget(value: string | undefined): number | null {
  if (value === undefined) return SHARD_MINUTES;
  if (!/^\d{1,3}$/.test(value)) return null;
  const minutes = Number(value);
  return minutes >= SHARD_BUDGET_MIN && minutes <= SHARD_BUDGET_MINUTES ? minutes : null;
}

/**
 * `crawl-daily` (PIPE-page-selection; D-945 item 2): with `--plan-out`, writes the day's shard
 * plan to the bucket and to the file and prints `shards=<JSON array of keys>`; with `--shard`, runs
 * that shard of the day's plan and prints its counts. `--dry-run` with `--shard` makes no request
 * and writes nothing: it prints what the shard would check.
 */
const crawlDailyCommand: Command = {
  name: 'crawl-daily',
  usage: CRAWL_DAILY_USAGE,
  needsFetcher: (args) => args.flags.has(SHARD_FLAG) && !args.dryRun,
  beforeEnv(args) {
    const flags = [...args.flags.keys()];
    const planOut = args.flags.get(PLAN_OUT_FLAG);
    const shard = args.flags.get(SHARD_FLAG);
    const planning =
      planOut !== undefined && shard === undefined && flags.every((flag) => flag === PLAN_OUT_FLAG);
    const sharding =
      shard !== undefined &&
      planOut === undefined &&
      SHARD_KEY.test(shard) &&
      args.states === null &&
      flags.every(
        (flag) => flag === SHARD_FLAG || flag === BUDGET_FLAG || flag === UNFINISHED_ONLY,
      ) &&
      shardBudget(args.flags.get(BUDGET_FLAG)) !== null;
    if (!planning && !sharding) {
      console.error(`usage: pnpm run pipeline ${CRAWL_DAILY_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args, fetcher) {
    const planOut = args.flags.get(PLAN_OUT_FLAG);
    if (planOut !== undefined) {
      const plan = await makeDayPlan(ctx, args.states ?? 'all');
      await writeDayPlan(ctx, plan);
      const path = isAbsolute(planOut) ? planOut : resolve(repoRoot(), planOut);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify(plan, null, 2)}\n`);
      console.log(`shards=${JSON.stringify(plan.shards.map((shard) => shard.key))}`);
      console.log(
        `states=${String(plan.scope.length)} sites=${String(plan.shards.reduce((sum, shard) => sum + shard.sites, 0))} deferred=${String(plan.deferred.length)}`,
      );
      return 0;
    }
    const key = args.flags.get(SHARD_FLAG) ?? '';
    if (args.dryRun) {
      const dry = await dryRunShard(ctx, key);
      if (!dry.found) {
        console.error(`the day's plan has no shard ${key}`);
        return 1;
      }
      console.log(
        `shard=${key} dry_run=1 sites=${String(dry.sites)} homed_sites=${String(dry.homedSites)} hosts=${String(dry.hosts)} watched_pages=${String(dry.watchedPages)} discovery_due=${String(dry.discoveryDue)} deferred_sites=${String(dry.deferredSites)}`,
      );
      return 0;
    }
    let decisions: ReadonlyMap<string, 'allow' | 'refuse'>;
    let registeredHosts: ReadonlySet<string>;
    try {
      const { termsDecisions } = await loadCrawlRegistries();
      decisions = new Map(termsDecisions.map((row) => [row.host, row.decision]));
      registeredHosts = registeredSourceHosts(await loadSources());
    } catch (error) {
      if (error instanceof DataFileError) {
        for (const problem of error.problems) console.error(problem);
        return 1;
      }
      throw error;
    }
    requireFetcher(fetcher);
    const outcome = await runShard(ctx, key, {
      clock: systemClock,
      budgetMinutes: shardBudget(args.flags.get(BUDGET_FLAG)) ?? SHARD_MINUTES,
      termsDecisions: decisions,
      registeredHosts,
      unfinishedOnly: args.flags.get(UNFINISHED_ONLY) === SWITCH_ON,
    });
    if (outcome === null) {
      console.error(`the day's plan has no shard ${key}`);
      return 1;
    }
    const total = reportTotals(outcome.report);
    const refused = Object.values(total.refused_pages).reduce((sum, count) => sum + count, 0);
    console.log(
      [
        `shard=${key}`,
        `sites=${String(total.sites)}`,
        `sites_checked=${String(total.sites_checked)}`,
        `pages=${String(outcome.rows)}`,
        `checked=${String(total.pages_checked)}`,
        `not_modified=${String(total.not_modified)}`,
        `new=${String(total.results.new)}`,
        `changed=${String(total.results.changed)}`,
        `unchanged=${String(total.results.unchanged)}`,
        `gone=${String(total.results.gone)}`,
        `errors=${String(total.results.error)}`,
        `refused=${String(refused)}`,
        `held_hosts=${String(outcome.report.held_hosts.length)}`,
        `deferred=${String(total.pages_deferred)}`,
        `requests=${String(outcome.report.requests)}`,
        `events=${String(outcome.events)}`,
        `minutes=${String(outcome.report.elapsed_minutes)}`,
      ].join(' '),
    );
    return 0;
  },
};

const TEMPLATES_REGROUND_USAGE =
  'templates-reground --state <ST,ST|all> --since <YYYY-MM-DD> [--dry-run]';
const SINCE_FLAG = 'since';

/** A UTC day written `YYYY-MM-DD` that the calendar has. */
function isDay(value: string | undefined): value is string {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function regroundLine(counts: RegroundCounts): string {
  return [
    `nodes=${String(counts.nodes)}`,
    `pages_checked=${String(counts.pages_checked)}`,
    `pages_changed=${String(counts.pages_changed)}`,
    `still_grounded=${String(counts.still_grounded)}`,
    `source_changed=${String(counts.source_changed)}`,
    `rechecked=${String(counts.rechecked)}`,
    `not_checked=${String(counts.not_checked)}`,
    `never_grounded=${String(counts.never_grounded)}`,
    `text_missing=${String(counts.text_missing)}`,
  ].join(' ');
}

/**
 * `templates-reground` (PIPE-templates, re-grounding on change): re-grounds the template values of
 * the given states whose source page changed since `--since` and records the unchanged re-checks,
 * then prints one line of counts per state with a template output and the totals. `--dry-run`
 * reads everything and writes nothing.
 */
const templatesRegroundCommand: Command = {
  name: 'templates-reground',
  usage: TEMPLATES_REGROUND_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (
      args.states === null ||
      [...args.flags.keys()].some((flag) => flag !== SINCE_FLAG) ||
      !isDay(args.flags.get(SINCE_FLAG))
    ) {
      console.error(`usage: pnpm run pipeline ${TEMPLATES_REGROUND_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const since = args.flags.get(SINCE_FLAG);
    if (args.states === null || !isDay(since)) {
      return 2;
    }
    const results = await regroundStates(ctx, args.states, since);
    const total = emptyRegroundCounts();
    let regrounded = 0;
    let listed = 0;
    for (const result of results) {
      if (!result.regrounded) continue;
      regrounded += 1;
      listed += result.listed;
      console.log(`state=${result.state} ${regroundLine(result.counts)}`);
      for (const key of Object.keys(total) as (keyof RegroundCounts)[]) {
        total[key] += result.counts[key];
      }
    }
    console.log(
      `states=${String(regrounded)} skipped=${String(results.length - regrounded)} ${regroundLine(total)} listed=${String(listed)}`,
    );
    return 0;
  },
};

const LAW_WATCH_USAGE =
  'law-watch [--today <YYYY-MM-DD>] [--horizon-days <N>] [--lookback-days <N>] [--dir <path>] [--json]';

/**
 * `law-watch`: zero-network scan of `data/templates/` for statutory date cliffs within the
 * lookahead window, grouped by law line so repeated template citations print once with counts.
 */
const lawWatchCommand: Command = {
  name: 'law-watch',
  usage: LAW_WATCH_USAGE,
  needsFetcher: () => false,
  async beforeEnv(args) {
    const allowed = new Set(['today', 'horizon-days', 'lookback-days', 'dir', 'json']);
    if (args.states !== null || [...args.flags.keys()].some((flag) => !allowed.has(flag))) {
      console.error(`usage: pnpm run pipeline ${LAW_WATCH_USAGE}`);
      return 2;
    }
    const today = args.flags.get('today') ?? new Date().toISOString().slice(0, 10);
    if (!isDay(today)) {
      console.error(`usage: pnpm run pipeline ${LAW_WATCH_USAGE}`);
      return 2;
    }
    const horizonRaw = args.flags.get('horizon-days');
    const lookbackRaw = args.flags.get('lookback-days');
    const horizonDays =
      horizonRaw === undefined
        ? DEFAULT_LOOKAHEAD_DAYS
        : /^\d+$/.test(horizonRaw)
          ? Number(horizonRaw)
          : Number.NaN;
    const lookbackDays =
      lookbackRaw === undefined ? 0 : /^\d+$/.test(lookbackRaw) ? Number(lookbackRaw) : Number.NaN;
    if (!Number.isFinite(horizonDays) || !Number.isFinite(lookbackDays)) {
      console.error(`usage: pnpm run pipeline ${LAW_WATCH_USAGE}`);
      return 2;
    }
    const dir = args.flags.get('dir') ?? join(repoRoot(), 'data', 'templates');
    const alerts = await scanTemplatesDirectory(dir, { today, horizonDays, lookbackDays });
    const groups = groupQuoteDateAlerts(alerts);
    if (args.flags.has('json')) {
      console.log(
        JSON.stringify(
          {
            today,
            horizon_days: horizonDays,
            lookback_days: lookbackDays,
            alerts: alerts.length,
            law_lines: groups.length,
            groups,
          },
          null,
          2,
        ),
      );
      return 0;
    }
    for (const line of formatLawWatchGroups(groups)) {
      console.log(line);
    }
    console.log(
      `law-watch today=${today} horizon_days=${String(horizonDays)} alerts=${String(alerts.length)} law_lines=${String(groups.length)}`,
    );
    return 0;
  },
  run() {
    return Promise.resolve(0);
  },
};

const MO_FILING_NOTICES_USAGE =
  'mo-filing-notices [--year <YYYY>] [--since <YYYY-MM-DD>] [--dry-run] [--json]';

async function loadMoCensusUnitsFromBucket(ctx: RunContext): Promise<readonly MoCensusUnit[]> {
  try {
    const meta = await readStageMeta(ctx.bucket, 's01-base', 'MO');
    const edition = meta?.datasets[LISTING_DATASET]?.edition ?? LISTING_EDITION;
    const units: MoCensusUnit[] = [];
    for await (const row of readParsedListing(ctx, edition)) {
      const unit = censusListingRowToMoUnit(row);
      if (unit !== null) units.push(unit);
    }
    return units;
  } catch {
    return [];
  }
}

/**
 * `mo-filing-notices`: daily caller for Missouri election filing notices on the Column full-text
 * feed. Extracts unit-scoped filing fees, seats, opening/closing dates, and filing locations,
 * preserves last-good stored facts on read failure, and raises a stale-read alarm after 3 days
 * without a good read.
 */
function moFilingNoticesCommand(deps: CliDeps): Command {
  return {
    name: 'mo-filing-notices',
    usage: MO_FILING_NOTICES_USAGE,
    description: 'Fetch and parse Missouri public filing notices for the April election cycle',
    needsFetcher: () => true,
    beforeEnv(args) {
      const allowed = new Set(['year', 'since', JSON_SWITCH]);
      if (args.states !== null || [...args.flags.keys()].some((flag) => !allowed.has(flag))) {
        console.error(`usage: pnpm run pipeline ${MO_FILING_NOTICES_USAGE}`);
        return Promise.resolve(2);
      }
      const yearRaw = args.flags.get('year');
      if (yearRaw !== undefined && !/^20\d{2}$/u.test(yearRaw)) {
        console.error(`usage: pnpm run pipeline ${MO_FILING_NOTICES_USAGE}`);
        return Promise.resolve(2);
      }
      const sinceRaw = args.flags.get('since');
      if (sinceRaw !== undefined && !isDay(sinceRaw)) {
        console.error(`usage: pnpm run pipeline ${MO_FILING_NOTICES_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args, fetcher) {
      const activeFetcher = requireFetcher(fetcher);
      const yearRaw = args.flags.get('year');
      const todayMonth = Number(ctx.today.slice(5, 7));
      const todayYear = Number(ctx.today.slice(0, 4));
      const targetElectionYear =
        yearRaw !== undefined ? Number(yearRaw) : todayMonth >= 10 ? todayYear + 1 : todayYear;
      const since = args.flags.get('since');
      const censusUnits =
        deps.moCensusUnits !== undefined
          ? await deps.moCensusUnits(ctx)
          : await loadMoCensusUnitsFromBucket(ctx);

      const result = await runMoFilingNoticesDaily(
        { fetcher: activeFetcher, bucket: ctx.bucket },
        {
          censusUnits,
          targetElectionYear,
          today: ctx.today,
          ...(since !== undefined ? { since } : {}),
          dryRun: args.dryRun,
        },
      );

      if (args.flags.has(JSON_SWITCH)) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `mo-filing-notices year=${String(result.targetElectionYear)} ok=${String(result.ok)} stale_alarm=${String(result.staleAlarm)} raw=${String(result.rawFetched)} unique=${String(result.uniqueRaw)} accepted=${String(result.accepted)} stored=${String(result.totalStoredRows)} custom_closing=${String(result.customClosingCount)} capped_twp=${String(result.cappedTownshipCount)} fees=${String(result.feeExtractedCount)} pii_stripped=${String(result.strippedPiiCount)}`,
        );
      }
      if (result.staleAlarm) {
        console.error(
          `mo-filing-notices: stale-read alarm — no successful Missouri notice read within ${String(3)} days (last_good_read_at=${result.lastGoodReadAt ?? 'none'})`,
        );
      }
      return result.ok ? 0 : 1;
    },
  };
}

const MN_FILING_NOTICES_USAGE =
  'mn-filing-notices [--year <YYYY>] [--since <YYYY-MM-DD>] [--dry-run] [--json]';

async function loadMnTownshipCensusUnitsFromBucket(
  ctx: RunContext,
): Promise<readonly MnTownshipCensusUnit[]> {
  try {
    const meta = await readStageMeta(ctx.bucket, 's01-base', 'MN');
    const edition = meta?.datasets[LISTING_DATASET]?.edition ?? LISTING_EDITION;
    const units: MnTownshipCensusUnit[] = [];
    for await (const row of readParsedListing(ctx, edition)) {
      const unit = censusListingRowToMnTownshipUnit(row);
      if (unit !== null) units.push(unit);
    }
    return units;
  } catch {
    return [];
  }
}

/**
 * `mn-filing-notices`: daily caller for Minnesota March township filing notices on the Column
 * full-text feed. Strips clerk phone numbers, emails, and residential addresses in memory, matches
 * strictly on `(township, county)` together, and preserves stored rows on failed reads.
 */
function mnFilingNoticesCommand(deps: CliDeps): Command {
  return {
    name: 'mn-filing-notices',
    usage: MN_FILING_NOTICES_USAGE,
    description:
      'Fetch and parse full-text Minnesota township filing notices for the March election cycle',
    needsFetcher: () => true,
    beforeEnv(args) {
      const allowed = new Set(['year', 'since', JSON_SWITCH]);
      if (args.states !== null || [...args.flags.keys()].some((flag) => !allowed.has(flag))) {
        console.error(`usage: pnpm run pipeline ${MN_FILING_NOTICES_USAGE}`);
        return Promise.resolve(2);
      }
      const yearRaw = args.flags.get('year');
      if (yearRaw !== undefined && !/^20\d{2}$/u.test(yearRaw)) {
        console.error(`usage: pnpm run pipeline ${MN_FILING_NOTICES_USAGE}`);
        return Promise.resolve(2);
      }
      const sinceRaw = args.flags.get('since');
      if (sinceRaw !== undefined && !isDay(sinceRaw)) {
        console.error(`usage: pnpm run pipeline ${MN_FILING_NOTICES_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args, fetcher) {
      const activeFetcher = requireFetcher(fetcher);
      const yearRaw = args.flags.get('year');
      const todayMonth = Number(ctx.today.slice(5, 7));
      const todayYear = Number(ctx.today.slice(0, 4));
      const targetElectionYear =
        yearRaw !== undefined ? Number(yearRaw) : todayMonth >= 10 ? todayYear + 1 : todayYear;
      const since = args.flags.get('since');
      const censusUnits =
        deps.mnTownshipCensusUnits !== undefined
          ? await deps.mnTownshipCensusUnits(ctx)
          : await loadMnTownshipCensusUnitsFromBucket(ctx);

      const result = await runMnTownshipFilingNotices(
        { fetcher: activeFetcher, bucket: ctx.bucket },
        {
          censusUnits,
          targetElectionYear,
          today: ctx.today,
          ...(since !== undefined ? { since } : {}),
          dryRun: args.dryRun,
        },
      );

      if (args.flags.has(JSON_SWITCH)) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `mn-filing-notices year=${String(result.targetElectionYear)} ok=${String(result.ok)} raw=${String(result.rawFetched)} unique=${String(result.uniqueRaw)} parsed=${String(result.parsed)} matched=${String(result.matched.length)} missing_county=${String(result.missingCounty)} unmatched=${String(result.unmatched)} pii_stripped=${String(result.piiTokensStripped)}`,
        );
      }
      return result.ok ? 0 : 1;
    },
  };
}

const AR_COUNTIES_LOCAL_USAGE =
  'ar-counties-local [--county <slug,slug>] [--delay-ms <ms>] [--as-of <YYYY-MM-DD>] [--winners <path>] [--out <path>] [--dry-run] [--json]';

/**
 * `ar-counties-local`: one-command local runner for the 76 Arkansas county directory pages
 * (`www.arcounties.org/county-search/` and all 75 county pages). Checks `robots.txt`, rate-limits
 * requests, scrubs all contact data, and applies the end-date / turnover gate. Runs without cloud
 * bucket environment variables so it can be executed directly from a local machine.
 */
function arCountiesLocalCommand(deps: CliDeps): Command {
  return {
    name: 'ar-counties-local',
    usage: AR_COUNTIES_LOCAL_USAGE,
    description:
      'Fetch and parse the 76 Arkansas county row-officer and quorum court pages locally',
    needsFetcher: () => false,
    run() {
      return Promise.resolve(0);
    },
    async runWithoutEnv(args) {
      const allowed = new Set(['county', 'delay-ms', 'as-of', 'winners', 'out', JSON_SWITCH]);
      if (args.states !== null || [...args.flags.keys()].some((flag) => !allowed.has(flag))) {
        console.error(`usage: pnpm run pipeline ${AR_COUNTIES_LOCAL_USAGE}`);
        return 2;
      }
      const asOf = args.flags.get('as-of') ?? new Date().toISOString().slice(0, 10);
      if (!isDay(asOf)) {
        console.error(`usage: pnpm run pipeline ${AR_COUNTIES_LOCAL_USAGE}`);
        return 2;
      }
      const delayRaw = args.flags.get('delay-ms');
      let delayMs = AR_COUNTIES_LOCAL_DEFAULT_DELAY_MS;
      if (delayRaw !== undefined) {
        if (!/^\d+$/u.test(delayRaw)) {
          console.error(`usage: pnpm run pipeline ${AR_COUNTIES_LOCAL_USAGE}`);
          return 2;
        }
        delayMs = Number(delayRaw);
      }
      const countyRaw = args.flags.get('county');
      const countySlugs =
        countyRaw !== undefined
          ? countyRaw
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .filter((s) => s !== '')
          : undefined;
      if (countyRaw !== undefined && (countySlugs === undefined || countySlugs.length === 0)) {
        console.error(`usage: pnpm run pipeline ${AR_COUNTIES_LOCAL_USAGE}`);
        return 2;
      }
      const winnersPath = args.flags.get('winners') ?? null;
      const outPath = args.flags.get('out') ?? null;
      const runner = deps.arCountiesLocal ?? runArCountiesLocal;
      const result = await runner({
        today: asOf,
        ...(countySlugs !== undefined ? { countySlugs } : {}),
        delayMs,
        dryRun: args.dryRun,
        outPath,
        winnersPath,
      });

      if (args.flags.has(JSON_SWITCH)) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(
          `ar-counties-local as_of=${result.today} ok=${String(result.ok)} robots=${String(result.robotsAllowed)} pages=${String(result.pagesAttempted)} counties=${String(result.countiesParsed)} row_officers=${String(result.rowOfficers)} justices=${String(result.justicesOfThePeace)} renewed=${String(result.renewedCounties.length)} held_old=${String(result.heldCounties.length)} refused=${String(result.refused.length)} failed=${String(result.failed.length)} dropped_contact=${String(result.droppedContact)}`,
        );
      }
      return result.ok ? 0 : 1;
    },
  };
}

const LOCAL_CYCLES = 'local-cycles';
const LOCAL_CYCLES_USAGE = 'local-cycles [--check] --state <ST,ST|all> [--dry-run]';

/** The states `local-cycles` reads, in order; null when `--state` is missing or names US. */
function localCycleStates(args: ParsedArgs): readonly string[] | null {
  const { states } = args;
  if (states === null) {
    return null;
  }
  if (states === 'all') {
    return PIPELINE_STATES.map((row) => row.code);
  }
  return states.includes('US') ? null : states;
}

/**
 * Each state's rows of `data/local-cycles/<st>.yaml` that has a file, validated; null (with every
 * problem printed) when any file is invalid.
 */
async function localCycleFiles(
  states: readonly string[],
): Promise<readonly { readonly state: string; readonly rows: readonly LocalCycleRow[] }[] | null> {
  const files: { state: string; rows: readonly LocalCycleRow[] }[] = [];
  let valid = true;
  for (const state of states) {
    try {
      const rows = await readLocalCycles(state);
      if (rows.length > 0) {
        files.push({ state, rows });
      }
    } catch (error) {
      if (!(error instanceof DataFileError)) {
        throw error;
      }
      for (const problem of error.problems) {
        console.error(problem);
      }
      valid = false;
    }
  }
  return valid ? files : null;
}

/**
 * `local-cycles` (D-1016 A2): validates the cited cycles of `data/local-cycles/<st>.yaml` for the
 * states, one line per state with a file. With `--check`, also grounds each row's quote against
 * its page fetched through the fetcher (PIPE-grounding) and records the marks stage 4 reads: one
 * line per state, one per row whose page holds no quote (`failed`) and one per row whose page could
 * not be fetched (`unchecked`, never a failure). Exit 1 when a file is invalid or a row failed.
 */
const localCyclesCommand: Command = {
  name: LOCAL_CYCLES,
  usage: LOCAL_CYCLES_USAGE,
  description:
    'validate the cited cycles of data/local-cycles/<st>.yaml; with --check, ground each quote against its page through the fetcher',
  needsFetcher: (args) => args.flags.has(CHECK),
  async beforeEnv(args) {
    const states = localCycleStates(args);
    if (states === null || [...args.flags.keys()].some((flag) => flag !== CHECK)) {
      console.error(`usage: pnpm run pipeline ${LOCAL_CYCLES_USAGE}`);
      return 2;
    }
    const files = await localCycleFiles(states);
    if (files === null) {
      return 1;
    }
    if (args.flags.has(CHECK) && files.length > 0) {
      return null;
    }
    // With no file there is nothing to ground: no environment, bucket or fetcher is needed.
    let rows = 0;
    for (const file of files) {
      rows += file.rows.length;
      console.log(`local-cycles state=${file.state} rows=${String(file.rows.length)}`);
    }
    console.log(`local-cycles states=${String(files.length)} rows=${String(rows)} valid`);
    return 0;
  },
  async run(ctx, args) {
    const states = localCycleStates(args);
    const files = states === null ? null : await localCycleFiles(states);
    if (files === null) {
      return 1;
    }
    const total = { rows: 0, grounded: 0, failed: 0, unchecked: 0 };
    for (const { state, rows } of files) {
      const result = await checkLocalCycles(ctx, state, rows);
      console.log(
        `local-cycles state=${state} rows=${String(result.rows)} grounded=${String(result.grounded)} failed=${String(result.failed.length)} unchecked=${String(result.unchecked.length)}`,
      );
      for (const { key, reason } of result.failed) {
        console.log(`local-cycles state=${state} failed ${key} ${reason}`);
      }
      for (const { key, reason } of result.unchecked) {
        console.log(`local-cycles state=${state} unchecked ${key} ${reason}`);
      }
      total.rows += result.rows;
      total.grounded += result.grounded;
      total.failed += result.failed.length;
      total.unchecked += result.unchecked.length;
    }
    console.log(
      `local-cycles states=${String(files.length)} rows=${String(total.rows)} grounded=${String(total.grounded)} failed=${String(total.failed)} unchecked=${String(total.unchecked)}`,
    );
    return total.failed === 0 ? 0 : 1;
  },
};

const SECOND_PASS_USAGE =
  'second-pass [--endpoint <url>] [--model <name>] [--texts <file> --out <dir> [--labels <file>]] [--dry-run]';
const SECOND_PASS_FLAGS: ReadonlySet<string> = new Set([
  'endpoint',
  'model',
  'texts',
  'labels',
  'out',
]);

/** The bake-off's score: one row per field, then the totals. */
function scoreLines(score: BakeoffScore): string[] {
  const fields = Object.keys(score.byField).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const width = Math.max('field'.length, 'total'.length, ...fields.map((field) => field.length));
  const lines = [`${'field'.padEnd(width)}  labelled  matched`];
  for (const field of fields) {
    const row = score.byField[field] ?? { labelled: 0, matched: 0 };
    lines.push(
      `${field.padEnd(width)}  ${String(row.labelled).padStart(8)}  ${String(row.matched).padStart(7)}`,
    );
  }
  lines.push(
    `${'total'.padEnd(width)}  ${String(score.labelled).padStart(8)}  ${String(score.matched).padStart(7)}`,
    `wrong ${String(score.wrong)}, missed ${String(score.missed)}, extra ${String(score.extra)}, score ${score.score.toFixed(4)}`,
  );
  return lines;
}

/** What `second-pass` prints for its result. */
function secondPassLines(result: LocalSecondPassResult): string[] {
  switch (result.kind) {
    case 'skipped':
      return ['skipped: no endpoint'];
    case 'queue':
      return [
        `second-pass ${result.model} (quantisation ${result.quantisation ?? 'not known'}): handled ${String(result.handled)}, failed ${String(result.failed)}, left ${String(result.left)}`,
      ];
    case 'bakeoff':
      return [
        `bake-off ${result.model} (quantisation ${result.quantisation ?? 'not known'}): ${String(result.pages)} pages`,
        ...(result.score === null ? ['no labels: no score'] : scoreLines(result.score)),
      ];
  }
}

/**
 * `second-pass` (PIPE-local-second-pass, D-287): the flags, else LOCAL_LLM_ENDPOINT and
 * LOCAL_LLM_MODEL. Skipped (exit 0) while no endpoint is set; exit 2 for an endpoint off this
 * machine, no model or bad arguments, 1 when the model server keeps failing.
 */
const secondPassCommand: Command = {
  name: 'second-pass',
  usage: SECOND_PASS_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (
      [...args.flags.keys()].some((flag) => !SECOND_PASS_FLAGS.has(flag)) ||
      args.states !== null
    ) {
      console.error(`usage: pnpm run pipeline ${SECOND_PASS_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const flag = (name: string): string | null => args.flags.get(name) ?? null;
    let result: LocalSecondPassResult;
    try {
      result = await runLocalSecondPass(ctx, {
        endpoint: flag('endpoint') ?? ctx.env.LOCAL_LLM_ENDPOINT ?? null,
        model: flag('model') ?? ctx.env.LOCAL_LLM_MODEL ?? null,
        texts: flag('texts'),
        labels: flag('labels'),
        out: flag('out'),
        dryRun: args.dryRun,
      });
    } catch (error) {
      if (error instanceof LocalSecondPassError) {
        // The error's fixed text, which names no endpoint, model or value.
        const reason = error.message;
        console.error(`second-pass: ${reason}`);
        return error.code === 'server_failing' ? 1 : 2;
      }
      throw error;
    }
    for (const line of secondPassLines(result)) {
      console.log(line);
    }
    return 0;
  },
};

const FIELD_REPORTS_USAGE = 'field-reports [--from <dir>] [--dry-run]';

/** What `field-reports` prints: one line per status with its count, in the statuses' order. */
function fieldReportsLines(result: FieldReportRunResult): string[] {
  return FIELD_REPORT_STATUSES.map((status) => `${status} ${String(result.byStatus[status])}`);
}

/**
 * `field-reports` (PIPE-field-report-loop): reads the worker's new exports, applies the host rule,
 * fetches admitted links through PIPE-fetch, queues their pass A entries and turns findings into
 * evidence. `--from` also reads the exports a `field-reports pull` wrote to a folder. Prints the
 * counts per status; exit 1 when the state file is invalid or the bucket fails, 2 on a usage error
 * or a folder no pull wrote.
 */
const fieldReportsCommand: Command = {
  name: 'field-reports',
  usage: FIELD_REPORTS_USAGE,
  needsFetcher: () => true,
  beforeEnv(args) {
    if (args.states !== null || [...args.flags.keys()].some((flag) => flag !== 'from')) {
      console.error(`usage: pnpm run pipeline ${FIELD_REPORTS_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    let result: FieldReportRunResult;
    try {
      result = await runFieldReports(ctx, {
        dryRun: args.dryRun,
        fromDir: folderFlag(args, 'from') ?? null,
      });
    } catch (error) {
      if (error instanceof FieldReportsFromError) {
        console.error(`field-reports: ${error.name}, --from holds no pull.json of a pull`);
        return 2;
      }
      if (
        error instanceof FieldReportStateError ||
        error instanceof BucketJsonError ||
        error instanceof BucketMissingError ||
        error instanceof BucketDeleteError
      ) {
        // The error's class and the object's key: never a value.
        const key = 'objectKey' in error ? ` ${error.objectKey}` : '';
        console.error(`field-reports: ${error.name}${key}`);
        return 1;
      }
      throw error;
    }
    for (const line of fieldReportsLines(result)) {
      console.log(line);
    }
    return 0;
  },
};

const FIELD_REPORTS_PULL_USAGE = 'field-reports pull --since-days <1..31> --out <dir> [--dry-run]';

/**
 * `field-reports pull` (PIPE-promote): the valid rows of a deployed environment's field-report
 * exports of the last days, written to `--out` for `field-reports --from`. Its bucket is never the
 * pipeline's home, so it leaves no run record in it. Prints one summary line; exit 2 on a usage
 * error or when the bucket is the home.
 */
const fieldReportsPullCommand: Command = {
  name: 'field-reports pull',
  usage: FIELD_REPORTS_PULL_USAGE,
  needsFetcher: () => false,
  leavesNoRecord: () => true,
  beforeEnv(args) {
    const usageError = (message: string): Promise<number> => {
      console.error(message);
      console.error(`usage: pnpm run pipeline ${FIELD_REPORTS_PULL_USAGE}`);
      return Promise.resolve(2);
    };
    const known = ['since-days', 'out'];
    if (args.states !== null || [...args.flags.keys()].some((flag) => !known.includes(flag))) {
      return usageError('field-reports pull takes --since-days, --out and --dry-run only');
    }
    if (!/^([1-9]|[12]\d|3[01])$/.test(args.flags.get('since-days') ?? '')) {
      return usageError('field-reports pull needs --since-days with a number from 1 to 31');
    }
    if (typeof folderFlag(args, 'out') !== 'string') {
      return usageError('field-reports pull needs --out <dir>');
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const out = folderFlag(args, 'out');
    if (typeof out !== 'string') {
      return 2;
    }
    try {
      const result = await pullFieldReports(ctx, {
        sinceDays: Number(args.flags.get('since-days')),
        out,
        dryRun: args.dryRun,
      });
      console.log(
        `field-reports pull: ${String(result.exports)} exports, ${String(result.rows)} rows, ${String(result.invalidRows)} invalid`,
      );
      return 0;
    } catch (error) {
      if (error instanceof PullSourceError) {
        console.error(`field-reports pull: ${error.name}, the bucket is the pipeline's home`);
        return 2;
      }
      throw error;
    }
  },
};

const FIELD_REPORTS_PUSH_USAGE = 'field-reports push --from <dir> [--dry-run]';

/**
 * `field-reports push`: uploads a folder written by `field-reports pull` into the pipeline's home
 * bucket so staging jobs can fetch it without holding production credentials or public artifacts.
 */
const fieldReportsPushCommand: Command = {
  name: 'field-reports push',
  usage: FIELD_REPORTS_PUSH_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    const usageError = (message: string): Promise<number> => {
      console.error(message);
      console.error(`usage: pnpm run pipeline ${FIELD_REPORTS_PUSH_USAGE}`);
      return Promise.resolve(2);
    };
    if (args.states !== null || [...args.flags.keys()].some((flag) => flag !== 'from')) {
      return usageError('field-reports push takes --from and --dry-run only');
    }
    if (typeof folderFlag(args, 'from') !== 'string') {
      return usageError('field-reports push needs --from <dir>');
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const from = folderFlag(args, 'from');
    if (typeof from !== 'string') {
      return 2;
    }
    try {
      const result = await pushFieldReports(ctx, { from, dryRun: args.dryRun });
      console.log(
        `field-reports push: ${String(result.exports)} exports, ${String(result.rows)} rows, ${String(result.invalidRows)} invalid, ${String(result.deleted)} deleted`,
      );
      return 0;
    } catch (error) {
      if (error instanceof FieldReportsFromError) {
        console.error(`field-reports push: ${error.name}, --from holds no pull.json of a pull`);
        return 2;
      }
      throw error;
    }
  },
};

const FIELD_REPORTS_FETCH_USAGE = 'field-reports fetch --out <dir> [--dry-run]';

/**
 * `field-reports fetch`: downloads pushed field-report exports from the home bucket into `--out`
 * for `field-reports --from`.
 */
const fieldReportsFetchCommand: Command = {
  name: 'field-reports fetch',
  usage: FIELD_REPORTS_FETCH_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    const usageError = (message: string): Promise<number> => {
      console.error(message);
      console.error(`usage: pnpm run pipeline ${FIELD_REPORTS_FETCH_USAGE}`);
      return Promise.resolve(2);
    };
    if (args.states !== null || [...args.flags.keys()].some((flag) => flag !== 'out')) {
      return usageError('field-reports fetch takes --out and --dry-run only');
    }
    if (typeof folderFlag(args, 'out') !== 'string') {
      return usageError('field-reports fetch needs --out <dir>');
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const out = folderFlag(args, 'out');
    if (typeof out !== 'string') {
      return 2;
    }
    const result = await fetchFieldReports(ctx, { out, dryRun: args.dryRun });
    console.log(
      `field-reports fetch: present=${String(result.present)} exports=${String(result.exports)}`,
    );
    return 0;
  },
};

const LEGISTAR_DISCOVER_USAGE =
  'legistar-discover --out <dir> [--resume] [--budget <1-1200>] | legistar-discover --merge --out <dir>';
const RESUME = 'resume';
const MERGE = 'merge';
const DISCOVER_BUDGET = 'budget';
const LEGISTAR_DISCOVER_FLAGS: ReadonlySet<string> = new Set([
  'out',
  RESUME,
  MERGE,
  DISCOVER_BUDGET,
]);

/** The `--budget` of `legistar-discover`, the default when absent; null when it is not 1 to 1,200. */
function discoverBudget(args: ParsedArgs): number | null {
  const text = args.flags.get(DISCOVER_BUDGET);
  if (text === undefined) {
    return DISCOVERY_BUDGET;
  }
  const budget = /^[1-9]\d{0,3}$/.test(text) ? Number(text) : Number.NaN;
  return budget >= 1 && budget <= DISCOVERY_BUDGET ? budget : null;
}

/**
 * `legistar-discover`: probes Legistar client names derived from the Census listing into `--out`
 * within a request budget of at most 1,200 (D-770), continuing a run there with `--resume`.
 * `--merge --out <dir>` writes the clients the folder found into data/legistar-discovery.yaml; it
 * needs no environment, bucket or fetcher, so it runs before the environment is read.
 */
function legistarDiscoverCommand(): Command {
  return {
    name: 'legistar-discover',
    usage: LEGISTAR_DISCOVER_USAGE,
    needsFetcher: (args) => !args.flags.has(MERGE),
    async beforeEnv(args) {
      const out = args.flags.get('out');
      const merge = args.flags.has(MERGE);
      if (
        [...args.flags.keys()].some((flag) => !LEGISTAR_DISCOVER_FLAGS.has(flag)) ||
        [RESUME, MERGE].some((flag) => (args.flags.get(flag) ?? SWITCH_ON) !== SWITCH_ON) ||
        out === undefined ||
        out === '' ||
        args.states !== null ||
        args.dryRun ||
        discoverBudget(args) === null ||
        (merge && (args.flags.has(RESUME) || args.flags.has(DISCOVER_BUDGET)))
      ) {
        console.error(`usage: pnpm run pipeline ${LEGISTAR_DISCOVER_USAGE}`);
        return 2;
      }
      if (!merge) {
        return null;
      }
      try {
        const result = await mergeLegistarDiscovery({ out: resolve(out) });
        console.log(
          `legistar-discover --merge: ${String(result.added)} added, ${String(result.updated)} updated, ${String(result.total)} clients; pass ${result.progress.pass}, done ${String(result.progress.done)}, checked through ${result.progress.checked_through}`,
        );
        return 0;
      } catch (error) {
        if (error instanceof DiscoveryOutError) {
          console.error(`legistar-discover --merge: ${error.reason}`);
          return 1;
        }
        throw error;
      }
    },
    async run(ctx, args) {
      const result = await runLegistarDiscoverWithResult(ctx, {
        out: resolve(args.flags.get('out') ?? ''),
        budget: discoverBudget(args) ?? DISCOVERY_BUDGET,
        resume: args.flags.has(RESUME),
      });
      const line = `legistar-discover: stopped=${result.stopped} pass=${result.pass ?? 'none'} next=${String(result.next)}/${String(result.total)} probed=${String(result.probed)} clients=${String(result.clients)} requests=${String(result.requests)}`;
      if (result.exitCode === 0) {
        console.log(line);
      } else {
        console.error(line);
      }
      return result.exitCode;
    },
  };
}

const LOCAL_BODIES_USAGE =
  'local-bodies --state <ST[,ST...]|all> [--dry-run] [--legistar-budget <1-700> | --plan-out <path> | --charters-only]';
const LEGISTAR_BUDGET = 'legistar-budget';
const CHARTERS_ONLY = 'charters-only';
const LOCAL_BODIES_FLAGS: ReadonlySet<string> = new Set([PLAN_OUT, LEGISTAR_BUDGET, CHARTERS_ONLY]);

/** The `--legistar-budget` of `local-bodies`, 700 when absent; null when it is not 1 to 700. */
function legistarBudget(args: ParsedArgs): number | null {
  const text = args.flags.get(LEGISTAR_BUDGET);
  if (text === undefined) {
    return LOCAL_REQUEST_BUDGET;
  }
  const budget = /^[1-9]\d{0,2}$/.test(text) ? Number(text) : Number.NaN;
  return budget >= 1 && budget <= LOCAL_REQUEST_BUDGET ? budget : null;
}

/**
 * `local-bodies` (PIPE-local-bodies, stage 9b): one process for every state asked, so the day's
 * Legistar budget is shared by all of them (D-770); a run split across processes gives each its
 * share with `--legistar-budget`. With `--plan-out` it writes only the states it would run. The
 * PA directory's export opens the browser on first use when the run has one. Prints the counts of
 * the process.
 */
function localBodiesCommand(module: StageModule): Command {
  return {
    name: 'local-bodies',
    usage: LOCAL_BODIES_USAGE,
    needsFetcher: (args) => !args.flags.has(PLAN_OUT),
    beforeEnv(args) {
      if (
        [...args.flags.keys()].some((flag) => !LOCAL_BODIES_FLAGS.has(flag)) ||
        args.flags.get(PLAN_OUT) === '' ||
        (args.flags.has(CHARTERS_ONLY) &&
          (args.flags.get(CHARTERS_ONLY) !== SWITCH_ON || args.flags.size !== 1)) ||
        legistarBudget(args) === null ||
        args.states === null ||
        (args.states !== 'all' && args.states.includes('US'))
      ) {
        console.error(`usage: pnpm run pipeline ${LOCAL_BODIES_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args, fetcher) {
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        const all = await module.states(ctx);
        const wanted = args.states;
        const states =
          wanted === null || wanted === 'all' ? all : all.filter((code) => wanted.includes(code));
        const national = wanted === null || wanted === 'all';
        const inventory = await rosterOrder(ctx, states);
        const ordered = national
          ? await orderFor(ctx, 'local', inventory.ordered, new Set(inventory.changed))
          : states;
        // No key in the planner. A missing or unreadable hint keeps normal scheduling.
        let paused = false;
        try {
          paused = await corpusUnavailable(
            ctx.bucket,
            ctx.now,
            ctx.env.CORPUS_LAW_MONTHLY_CAP ?? CORPUS_LAW_MONTHLY_CAP_DEFAULT,
          );
        } catch {
          ctx.log.warn('local.pause_read_failed', {});
        }
        writeFileSync(
          planOut,
          `${JSON.stringify({ states: ordered, ...(inventory.changed.length ? { inventoryChanged: inventory.changed } : {}), ...(paused ? { corpusPaused: true } : {}) })}\n`,
        );
        return 0;
      }
      if (args.flags.has(CHARTERS_ONLY)) {
        const all = await module.states(ctx);
        const wanted = args.states;
        const available = new Set(all);
        const states =
          wanted === 'all' || !wanted ? all : wanted.filter((code) => available.has(code));
        const result = await refreshLocalCharters(ctx, states, args.dryRun);
        return result.failed > 0 ? 1 : 0;
      }
      presetLocalBudget(ctx, legistarBudget(args) ?? LOCAL_REQUEST_BUDGET);
      // The PA export's form session, opened on first use when the run has a browser.
      const form: { opened: Promise<FormBrowserSession> | null } = { opened: null };
      if (ctx.env.PIPELINE_BROWSER === true && fetcher !== null) {
        presetLocalBrowser(ctx, () => (form.opened ??= openBrowserSession(fetcher, ctx.log)));
      }
      try {
        const { exitCode, summaries } = await runStage(module, ctx, args.states ?? 'all', {
          dryRun: args.dryRun,
        });
        if (args.dryRun) {
          for (const summary of summaries) {
            const files = summary.files
              .map((file) => `${file.name} ${String(file.rows)}`)
              .join(', ');
            console.log(`dry run ${summary.state}: ${summary.status}; ${files}`);
          }
        }
        const counts = localRunCounts(ctx);
        console.log(
          `local-bodies: ${LOCAL_COUNTS.map((name) => `${name}=${String(counts[name])}`).join(' ')}`,
        );
        return exitCode;
      } finally {
        if (form.opened !== null) {
          try {
            await (await form.opened).close();
          } catch {
            // A session that failed to open has nothing to close.
          }
        }
      }
    },
  };
}

const BODIES_DISCOVER_USAGE =
  'bodies-discover --state <ST,ST|all> [--budget-minutes <1-340>] [--dry-run] [--plan-out <path>]';
const BODIES_DISCOVER_FLAGS: ReadonlySet<string> = new Set([PLAN_OUT, BUDGET_MINUTES]);

/** The `--budget-minutes` of `bodies-discover`; null for none, undefined when it is not 1 to 340. */
function bodiesBudgetMinutes(args: ParsedArgs): number | null | undefined {
  const text = args.flags.get(BUDGET_MINUTES);
  if (text === undefined) {
    return null;
  }
  const minutes = /^[1-9]\d{0,2}$/.test(text) ? Number(text) : Number.NaN;
  return minutes >= 1 && minutes <= 340 ? minutes : undefined;
}

/**
 * `bodies-discover` (the `governing_body` crawl category; D-1016, D-1017 B1): discovers the
 * governing bodies of each state's counties, cities, townships, school districts and special
 * districts and their pages into `stage-out/s09-bodies/<ST>/`, trying the candidate sites the state
 * directories and special-district rosters gave stage 9b beside the unit's own. `--budget-minutes`
 * stops starting units after that long (the rest keep their previous rows); `--plan-out` writes
 * only the states it would run.
 */
function bodiesDiscoverCommand(): Command {
  return {
    name: 'bodies-discover',
    usage: BODIES_DISCOVER_USAGE,
    needsFetcher: (args) => !args.flags.has(PLAN_OUT),
    beforeEnv(args) {
      if (
        [...args.flags.keys()].some((flag) => !BODIES_DISCOVER_FLAGS.has(flag)) ||
        args.flags.get(PLAN_OUT) === '' ||
        bodiesBudgetMinutes(args) === undefined ||
        args.states === null ||
        (args.states !== 'all' && args.states.includes('US'))
      ) {
        console.error(`usage: pnpm run pipeline ${BODIES_DISCOVER_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args) {
      const module = bodiesDiscoverStage({
        extraCandidates: discoveryCandidates,
        budgetMinutes: bodiesBudgetMinutes(args) ?? null,
      });
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        const all = await module.states(ctx);
        const wanted = args.states;
        const states =
          wanted === null || wanted === 'all' ? all : all.filter((code) => wanted.includes(code));
        writeFileSync(planOut, `${JSON.stringify({ states })}\n`);
        return 0;
      }
      const { exitCode, summaries } = await runStage(module, ctx, args.states ?? 'all', {
        dryRun: args.dryRun,
      });
      if (args.dryRun) {
        for (const summary of summaries) {
          const files = summary.files.map((file) => `${file.name} ${String(file.rows)}`).join(', ');
          console.log(`dry run ${summary.state}: ${summary.status}; ${files}`);
        }
      }
      return exitCode;
    },
  };
}

const OWNER_SAVES_LOAD_USAGE = 'owner-saves load --from dir|bucket [--dry-run]';
const OWNER_SAVES_LIST_USAGE = 'owner-saves list';
const OWNER_SAVES_SOURCES: readonly LoadSource[] = ['dir', 'bucket'];

function ownerSavesSource(args: ParsedArgs): LoadSource | null {
  const from = args.flags.get('from');
  return args.states === null && args.flags.size === 1
    ? (OWNER_SAVES_SOURCES.find((source) => source === from) ?? null)
    : null;
}

/**
 * PIPE-owner-saves: `owner-saves load --from dir` reads the owner's folder (OWNER_SAVES_DIR) and
 * stores its matched files; `--from bucket` reads only the home. Both match and seed every stored
 * save and write the index. Exit 2 for a usage error, and for `dir` without a usable folder.
 */
const ownerSavesLoadCommand: Command = {
  name: 'owner-saves load',
  usage: OWNER_SAVES_LOAD_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (ownerSavesSource(args) === null) {
      console.error(`usage: pnpm run pipeline ${OWNER_SAVES_LOAD_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const from = ownerSavesSource(args) ?? 'bucket';
    const dir = ctx.env.OWNER_SAVES_DIR ?? null;
    if (from === 'dir' && dir === null) {
      console.error('owner-saves load --from dir reads OWNER_SAVES_DIR, which is not set');
      return 2;
    }
    try {
      const { counts } = await runOwnerSavesLoad(ctx, { from, dir, items: await loadOwnerSaves() });
      console.log(`owner-saves load --from ${from}: ${loadLine(counts)}`);
      return 0;
    } catch (error) {
      if (error instanceof OwnerFolderError) {
        console.error(error.message);
        return 2;
      }
      throw error;
    }
  },
};

/** `owner-saves list`: the index's counts and, per folder, the matched items and unmatched names. */
const ownerSavesListCommand: Command = {
  name: 'owner-saves list',
  usage: OWNER_SAVES_LIST_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (args.states !== null || args.flags.size > 0) {
      console.error(`usage: pnpm run pipeline ${OWNER_SAVES_LIST_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx) {
    for (const line of listLines(await readOwnerSavesIndex(ctx))) {
      console.log(line);
    }
    return 0;
  },
};

const OPS_SNAPSHOT_USAGE = 'ops-snapshot [--dry-run]';
const SNAPSHOT_ROSTERS_USAGE =
  'snapshot-rosters [--period <YYYY-MM-DD>] [--state <ST,ST|all>] [--dry-run]';

function isIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Copies every stored local roster read across the 50 states and DC (or `--state`) to immutable
 * dated keys under `pipeline-state/local-rosters-snapshots/<YYYY-MM-DD>/<ST>/<source>.json`.
 * Refuses if any stored read is dated after `--period`, and lists states that lack any copy.
 */
const snapshotRostersCommand: Command = {
  name: 'snapshot-rosters',
  usage: SNAPSHOT_ROSTERS_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    const unknownFlags = [...args.flags.keys()].filter((k) => k !== 'period');
    const period = args.flags.get('period');
    const badState = args.states !== null && args.states !== 'all' && args.states.includes('US');
    if (
      unknownFlags.length > 0 ||
      badState ||
      (period !== undefined && !isIsoCalendarDate(period))
    ) {
      console.error(`usage: pnpm run pipeline ${SNAPSHOT_ROSTERS_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const period = args.flags.get('period') ?? ctx.today;
    if (period > ctx.today) {
      console.error(
        `snapshot-rosters refused: period ${period} is in the future (today=${ctx.today})`,
      );
      return 1;
    }
    const states =
      args.states === null || args.states === 'all' ? sortedStateCodes() : [...args.states];
    const readAfterPeriod: string[] = [];
    const refusedSources = new Set<string>();
    const statesWithLiveOrExisting = new Set<string>();

    for (const state of states) {
      for (const source of ROSTER_SOURCES) {
        const snapKey = rosterSnapshotKey(period, state, source);
        const alreadySnapshotted = (await ctx.bucket.head(snapKey)) !== null;
        if (alreadySnapshotted) {
          statesWithLiveOrExisting.add(state);
          continue;
        }
        const bytes = await ctx.bucket.getBytes(rosterStateKey(state, source));
        if (bytes === null) continue;
        let refused = false;
        try {
          const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { read_on?: unknown };
          if (typeof parsed.read_on === 'string' && parsed.read_on > period) {
            readAfterPeriod.push(`${state}/${source} (read_on=${parsed.read_on})`);
            refusedSources.add(`${state}/${source}`);
            refused = true;
          }
        } catch {
          // Non-JSON payloads are still copied verbatim by snapshotAllRosterStates.
        }
        if (!refused) {
          statesWithLiveOrExisting.add(state);
        }
      }
    }

    if (readAfterPeriod.length > 0) {
      console.error(
        `snapshot-rosters refused: stored roster reads dated after ${period}: ${readAfterPeriod.join(', ')}`,
      );
    }

    const counts = await snapshotAllRosterStates(ctx, states, period, {
      skipSources: refusedSources,
    });
    if (!args.dryRun) {
      await snapshotHolderBaselines(ctx, states, period);
    }
    const statesWithoutCopy = states.filter((state) => !statesWithLiveOrExisting.has(state));
    const refusedSegment =
      readAfterPeriod.length > 0 ? ` refused=${String(readAfterPeriod.length)}` : '';
    const line =
      `snapshot-rosters period=${period} states=${String(states.length)} ` +
      `copied=${String(counts.copied)} skipped=${String(counts.skipped)} missing=${String(counts.missing)}` +
      `${refusedSegment} ` +
      `states_without_copy=${statesWithoutCopy.length > 0 ? statesWithoutCopy.join(',') : 'none'}`;
    console.log(args.dryRun ? `dry run ${line}` : line);
    return readAfterPeriod.length > 0 ? 1 : 0;
  },
};

/**
 * PIPE-ops-snapshot: what runs, what is stale, what is blocked and what each state has, from the
 * home and the checkout alone (no request), written to `reports/ops/<stamp>.json` and
 * `reports/ops/latest.json`. Exit 2 for a usage error.
 */
const opsSnapshotCommand: Command = {
  name: 'ops-snapshot',
  usage: OPS_SNAPSHOT_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (args.states !== null || args.flags.size > 0) {
      console.error(`usage: pnpm run pipeline ${OPS_SNAPSHOT_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const result = await runOpsSnapshot(ctx, { repoRoot: repoRoot() });
    const summaryPath = ctx.env.GITHUB_STEP_SUMMARY;
    const jobAlarms = result.jobAlarms ?? [];
    const fullEditionAlarm = result.fullEditionAlarm ?? null;
    let failed = false;
    if (!args.dryRun && summaryPath && ctx.env.GITHUB_JOB === 'ops') {
      const report = await deliverySummary(ctx.bucket, result.snapshot, {
        jobAlarms,
        jobAlarmsNotChecked: result.jobAlarmsStatus === 'not_checked',
        aiSubmitAlarm: result.aiSubmitAlarm ?? null,
        fullEditionAlarm,
      });
      appendFileSync(summaryPath, report.markdown);
      for (const warning of report.warnings)
        console.log('::warning title=Data delivery::' + warning);
      // This runs in the scheduled operations job and on an explicit operations refresh.
      const coverage = result.snapshot.coverage;
      const planOutcome = await runProtectedPriorityPlan(ctx, {
        snapshotCoverageVersion: coverage?.version ?? null,
        publish: publishPriorities,
      });
      if (planOutcome.ok) {
        if (planOutcome.monitoredMode === 'fallback_active') {
          console.log(
            `::warning title=Office inventory::Monitoring last active edition ${planOutcome.monitoredVersion} while waiting on loading edition ${planOutcome.waitingOnVersion ?? 'pending'}`,
          );
        }
        appendFileSync(summaryPath, '\n' + planOutcome.priorities.markdown);
        if (planOutcome.priorities.missing.length) {
          console.log('::warning title=Office inventory::Missing state inventory');
        }
        if (
          !planOutcome.alarmClearance.cleared &&
          planOutcome.alarmClearance.errorCode === 'missing_receipt'
        ) {
          console.log(
            `::warning title=Office inventory::[${planOutcome.alarmClearance.errorCode}] Zero-work report retained prior alarm (${planOutcome.alarmClearance.reason})`,
          );
        }
      } else if (planOutcome.monitoredMode === 'none') {
        console.log(
          '::warning title=Office inventory::No publication available for crawl priorities',
        );
      } else {
        console.error(
          `::error title=Office inventory::[${planOutcome.errorCode}] Could not verify edition ${planOutcome.monitoredVersion ?? 'unknown'} (pending checks preserved)`,
        );
        failed = true;
      }
    }
    if (result.jobAlarmsStatus === 'not_checked') {
      console.warn('::warning title=Job alarms::not checked');
    }
    for (const alarm of jobAlarms) {
      console.error('::error title=Job alarm::' + formatJobAlarm(alarm));
    }
    if (fullEditionAlarm !== null && !fullEditionAlarm.ok) {
      console.error(
        '::error title=Full edition age::' + formatFullEditionAgeAlarm(fullEditionAlarm),
      );
    }
    for (const line of snapshotLines(result)) {
      console.log(args.dryRun ? `dry run ${line}` : line);
    }
    if (
      failed ||
      (!args.dryRun &&
        (jobAlarms.length > 0 || (fullEditionAlarm !== null && !fullEditionAlarm.ok)))
    ) {
      return 1;
    }
    return 0;
  },
};

const JOB_ALARMS_USAGE = 'job-alarms [--lookback-hours <n>] [--dry-run]';

/**
 * Lightweight hourly job-alarms check: inspects recent GitHub Actions job conclusions (default
 * 3 hours), reports root/blocking failures first, and writes `reports/ops/job-alarms.json`.
 */
const jobAlarmsCommand: Command = {
  name: 'job-alarms',
  usage: JOB_ALARMS_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (args.states !== null) {
      console.error(`usage: pnpm run pipeline ${JOB_ALARMS_USAGE}`);
      return Promise.resolve(2);
    }
    for (const flag of args.flags.keys()) {
      if (flag !== 'lookback-hours') {
        console.error(`usage: pnpm run pipeline ${JOB_ALARMS_USAGE}`);
        return Promise.resolve(2);
      }
    }
    const rawLookback = args.flags.get('lookback-hours');
    if (rawLookback !== undefined) {
      const parsed = Number(rawLookback);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 168) {
        console.error(`usage: pnpm run pipeline ${JOB_ALARMS_USAGE}`);
        return Promise.resolve(2);
      }
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const rawLookback = args.flags.get('lookback-hours');
    const lookbackHours =
      rawLookback === undefined ? HOURLY_JOB_ALARM_LOOKBACK_HOURS : Number(rawLookback);
    const result = await runHourlyJobAlarms(ctx, { lookbackHours });
    if (result.status === 'not_checked') {
      console.warn('::warning title=Job alarms::not checked');
    }
    for (const alarm of result.alarms) {
      console.error('::error title=Job alarm::' + formatJobAlarm(alarm));
    }
    if (!result.fullEditionAlarm.ok) {
      console.error(
        '::error title=Full edition age::' + formatFullEditionAgeAlarm(result.fullEditionAlarm),
      );
    }
    const summary = `job-alarms: status=${result.status} alarms=${String(result.alarms.length)} lookback_hours=${String(lookbackHours)}`;
    console.log(args.dryRun ? `dry run ${summary}` : summary);
    if (!args.dryRun && (result.alarms.length > 0 || !result.fullEditionAlarm.ok)) {
      return 1;
    }
    return 0;
  },
};

const OPS_RECONCILE_USAGE = 'ops-reconcile [--dry-run]';

/**
 * Small daily reconciliation scheduled in `pipeline-ops.yml`: verifies the loaded edition via
 * post-load readback, checks the independent missing-report wall-clock alarm, and compares any
 * post-cutoff stage arrivals against the frozen cutoff manifest to identify dependent scopes.
 */
const opsReconcileCommand: Command = {
  name: 'ops-reconcile',
  usage: OPS_RECONCILE_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (args.states !== null || args.flags.size > 0) {
      console.error(`usage: pnpm run pipeline ${OPS_RECONCILE_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const readback = await verifyLoadedEditionFromBucket(ctx.bucket, {
      now: ctx.now,
      write: !args.dryRun,
    });
    const clockAlarm = await checkReportClockFromBucket(ctx.bucket, ctx.now);
    const cutoff = await readCutoffManifest(ctx.bucket);
    let lateScopes = 0;
    let lateSuperseded = 0;
    if (cutoff !== null) {
      const stagesToCheck = [
        's01-base',
        's02-known',
        's03-templates',
        's04-expand',
        's05-deadlines',
        's06-crawl',
        's07-results',
        's09-people',
        's12-forms',
      ] as const;
      const arrivals: StageArrival[] = [];
      for (const state of cutoff.expected_states) {
        for (const stage of stagesToCheck) {
          const meta = await readStageMeta(ctx.bucket, stage, state);
          if (meta !== null) {
            arrivals.push(arrivalFromStageMeta(meta, ctx.now));
          }
        }
      }
      const report = reconcileLateArrivals({ cutoff, arrivals, now: ctx.now });
      lateScopes = report.scopes.length;
      lateSuperseded = report.superseded.length;
      if (!args.dryRun) {
        await writeLateArrivalReport(ctx.bucket, report);
      }
    }
    const [tableConfigs, snapshots, crawlRegistries, sources, recordedHostModes, stage2States] =
      await Promise.all([
        loadTableAdapterConfigs(),
        loadSnapshotSources(),
        loadCrawlRegistries(),
        loadSources(),
        readRecordedHostModes(ctx.bucket),
        listStageStates(ctx, 's02-known'),
      ]);
    const filingRegistry = buildFilingRegistry(tableConfigs);
    const electionAuthorities = crawlRegistries.entries
      .filter((item) => item.category === 'election_authority')
      .map((item) => item.entry);
    const localOnly = localOnlySources(filingRegistry.adapters, sources, recordedHostModes);
    const filingCoverage = reconcileFilingAuthorityCoverage({
      adapters: filingRegistry.adapters,
      snapshots,
      electionAuthorities,
      sources,
      localOnly,
    });
    const resultsRoutes = reconcileResultsRoutes({
      stage2States,
      sourcesByState: STATE_RESULTS_SOURCES,
    });
    ctx.log.info('ops.reconcile', {
      readbackPassed: readback?.passed ?? null,
      readbackEdition: readback?.loaded_edition ?? null,
      clockAlarmOk: clockAlarm.ok,
      clockAlarmReasons: clockAlarm.reasons,
      lateScopes,
      lateSuperseded,
      filingMissingElectionAuthorities: filingCoverage.missingElectionAuthorityStates,
      filingUncoveredDirectStates: filingCoverage.uncoveredDirectAdapterJurisdictions,
      filingUnscheduledHourlySources: filingCoverage.unscheduledHourlySources.map((g) => g.id),
      resultsRobotsOnlyStates: resultsRoutes.robotsOnlyStates,
      resultsTermsOnlyStates: resultsRoutes.termsOnlyStates,
      resultsMissingRouteStates: resultsRoutes.missingRouteStates,
      resultsMissingStage2States: resultsRoutes.missingStage2States,
    });
    console.log(
      `ops_reconcile readback=${readback === null ? 'none' : readback.passed ? 'ok' : 'failed'} clock_alarm=${clockAlarm.ok ? 'ok' : clockAlarm.reasons.join(',')} late_scopes=${String(lateScopes)} superseded=${String(lateSuperseded)} filing_uncovered=${String(filingCoverage.uncoveredDirectAdapterJurisdictions.length)} results_robots_only=${resultsRoutes.robotsOnlyStates.join(',') || 'none'}`,
    );
    return 0;
  },
};

const AI_FORECAST_USAGE = 'ai-forecast';

/**
 * `ai-forecast` (D-283, D-942): prints the AI queue's worst-case and expected cost, this month's
 * ledger and the months the backlog takes to drain at the budget, as one JSON object. It spends
 * nothing and needs no key, so it is not an AI command for PIPE-env's skip rule. Exit 2 for a
 * usage error.
 */
const aiForecastCommand: Command = {
  name: 'ai-forecast',
  usage: AI_FORECAST_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (args.states !== null || args.flags.size > 0) {
      console.error(`usage: pnpm run pipeline ${AI_FORECAST_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx) {
    console.log(JSON.stringify(forecastReport(await runForecast(ctx))));
    return 0;
  },
};

// --- the records ingest (PIPE-records-congress, PIPE-records-openstates) ---

const RECORDS_CONGRESS_USAGE = 'records-congress [--today] [--dry-run]';
const RECORDS_DAILY_PLAN_USAGE = 'records-daily-plan';
const RECORDS_LOCAL_USAGE =
  'records-local --state <ST,ST|all> [--with-discovery] [--dry-run], records-local --plan, records-local --daily [--dry-run], records-local --socrata-catalog [--dry-run], records-local --discover --out <dir> [--names-file <path>], or records-local --intake --client <slug> --out <dir> [--save-fixtures]';
const RECORDS_LOCAL = 'records-local';
/** `records-local --discover`, `--intake` and `--save-fixtures`, renamed before parseArgs. */
const LOCAL_DISCOVER = 'local-discover';
const LOCAL_INTAKE = 'local-intake';
const LOCAL_SAVE_FIXTURES = 'local-save-fixtures';
/** `records-local --with-discovery` and `--socrata-catalog`, renamed before parseArgs (D-945). */
const LOCAL_WITH_DISCOVERY = 'local-with-discovery';
const LOCAL_SOCRATA_CATALOG = 'local-socrata-catalog';
const LOCAL_TOOL_SWITCHES: ReadonlyMap<string, string> = new Map([
  ['--discover', LOCAL_DISCOVER],
  ['--intake', LOCAL_INTAKE],
  ['--save-fixtures', LOCAL_SAVE_FIXTURES],
  ['--with-discovery', LOCAL_WITH_DISCOVERY],
  ['--socrata-catalog', LOCAL_SOCRATA_CATALOG],
]);
const NAMES_FILE = 'names-file';
const CLIENT = 'client';
/** `records-local --state <v>` and `--plan`, renamed before parseArgs (any two-letter code passes). */
const LOCAL_STATES = 'local-states';
const LOCAL_PLAN = 'local-plan';
const LOCAL_STATE_VALUE = /^(all|[A-Z]{2}(,[A-Z]{2})*)$/;
/** `records-congress --today` and `records-openstates --daily`, `records-local --daily` (D-945). */
const TODAY = 'today';
const DAILY = 'daily';
const RECORDS_OPENSTATES_USAGE =
  'records-openstates --state <ST,ST|pilots> [--from-restore <dir> --month <YYYY-MM>] [--dry-run] [--plan-out <path>], or records-openstates --daily --state <ST> [--dry-run], or records-openstates --scope <CA|CO|FL|GA|IA|MA|MD|MS|NH|NM|OK|VA|VT> [--dry-run]';
const RECORDS_OPENSTATES = 'records-openstates';
const FROM_RESTORE = 'from-restore';
const MONTH = 'month';
const RECORDS_OPENSTATES_FLAGS: ReadonlySet<string> = new Set([
  'scope',
  FROM_RESTORE,
  MONTH,
  PLAN_OUT,
  DAILY,
]);
const RESTORE_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * The records files, validated; null after logging `records.bodies_missing` when
 * `bodies.yaml` is absent. A broken file prints its problems and is null too.
 */
function recordsFilesOrNull(log: Logger): RecordsFiles | null {
  let files: RecordsFiles;
  try {
    files = loadRecordsFiles(repoRoot());
  } catch (error) {
    if (error instanceof DataFileError) {
      for (const problem of error.problems) {
        console.error(problem);
      }
      return null;
    }
    throw error;
  }
  if (files.bodies === null) {
    log.error('records.bodies_missing', {});
    return null;
  }
  return files;
}

/** The repository's ingest stages: the records files and the rubric, composed into the method. */
function defaultRecordsStages(openstates: OpenstatesStageOptions): RecordsStages {
  return recordsIngestStages(
    loadRecordsFiles(repoRoot()),
    loadRubricFilesSync(dataDir()),
    openstates,
  );
}

/** A dry run's line per state: its status and each file's rows (counts only). */
function printDryRunSummaries(summaries: Awaited<ReturnType<typeof runStage>>['summaries']): void {
  for (const summary of summaries) {
    const files = summary.files.map((file) => `${file.name} ${String(file.rows)}`).join(', ');
    console.log(`dry run ${summary.state}: ${summary.status}; ${files}`);
  }
}

/** The records method of the repository's files, for the same-day and daily commands. */
function repositoryRecordsMethod(): ReturnType<typeof createRecordsMethod> {
  return createRecordsMethod(loadRecordsFiles(repoRoot()), loadRubricFilesSync(dataDir()));
}

/**
 * `records-congress [--dry-run]`: stage `s13-records-congress` for scope `US`. With `--today`
 * (PIPE-records-congress step 7): the same-day read, printing `changed=true` or
 * `changed=false` for the workflow, and the poll of each source it reached (D-945).
 */
function recordsCongressCommand(deps: CliDeps): Command {
  return {
    name: 'records-congress',
    usage: RECORDS_CONGRESS_USAGE,
    needsFetcher: () => true,
    beforeEnv(args) {
      const flags = [...args.flags.entries()];
      if (
        args.states !== null ||
        flags.some(([flag, value]) => flag !== TODAY || value !== SWITCH_ON)
      ) {
        console.error(`usage: pnpm run pipeline ${RECORDS_CONGRESS_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(recordsFilesOrNull(deps.makeLogger('info')) === null ? 1 : null);
    },
    async run(ctx, args) {
      if (args.flags.has(TODAY)) {
        const outcome = await congressToday(ctx, {
          method: repositoryRecordsMethod(),
          dryRun: args.dryRun,
        });
        console.log(`changed=${String(outcome.changed)}`);
        console.log(`alarm=${String(outcome.alarm === true)}`);
        console.log(
          `house=${String(outcome.house)} senate=${outcome.senate === 'refused' ? 'refused' : String(outcome.senate)}`,
        );
        if (outcome.exitCode === 0) {
          await notePolls(ctx, [
            'house-clerk-votes',
            'govinfo-billstatus-bill',
            ...(outcome.senate === 'refused' ? [] : ['senate-list', 'senate-lis-votes']),
          ]);
        }
        return outcome.exitCode;
      }
      const stages = (deps.recordsStages ?? defaultRecordsStages)({});
      const { exitCode, summaries } = await runStage(stages.congress, ctx, ['US'], {
        dryRun: args.dryRun,
      });
      if (args.dryRun) {
        printDryRunSummaries(summaries);
      }
      return exitCode;
    },
  };
}

/** The checked `--state` list of `records-openstates`, or the exit code of its refusal. */
function openstatesStates(
  args: ParsedArgs,
  bodies: readonly RecordsBodyEntry[],
  log: Logger,
): readonly string[] | 2 {
  const scope = args.flags.get('scope');
  if (
    scope !== undefined &&
    (!isReaderScope(scope) || args.states !== null || args.flags.size !== 1)
  ) {
    console.error(`usage: pnpm run pipeline ${RECORDS_OPENSTATES_USAGE}`);
    return 2;
  }
  const states = isReaderScope(scope) ? [scope] : args.states;
  if (states === null) {
    console.error(`usage: pnpm run pipeline ${RECORDS_OPENSTATES_USAGE}`);
    return 2;
  }
  try {
    return parseStateArg(states === 'all' ? 'all' : states.join(','), bodies);
  } catch (error) {
    if (error instanceof BadStateError) {
      log.error('cli.bad_state', {});
      return 2;
    }
    throw error;
  }
}

/**
 * `records-openstates --state <ST,ST|pilots> [--from-restore <dir> --month <YYYY-MM>]`: stage
 * `s13-records-openstates` for those states, the dump read once for all of them. `--from-restore`
 * without `--month` exits 2 (`cli.missing_month`); with `--plan-out` it writes the states only.
 */
function recordsOpenstatesCommand(deps: CliDeps): Command {
  const usageExit = (): 2 => {
    console.error(`usage: pnpm run pipeline ${RECORDS_OPENSTATES_USAGE}`);
    return 2;
  };
  return {
    name: RECORDS_OPENSTATES,
    usage: RECORDS_OPENSTATES_USAGE,
    needsFetcher: (args) => !args.flags.has(FROM_RESTORE) && !args.flags.has(PLAN_OUT),
    beforeEnv(args) {
      const log = deps.makeLogger('info');
      if ([...args.flags.keys()].some((flag) => !RECORDS_OPENSTATES_FLAGS.has(flag))) {
        return Promise.resolve(usageExit());
      }
      const restore = args.flags.get(FROM_RESTORE);
      const month = args.flags.get(MONTH);
      if (args.flags.has(DAILY)) {
        // `--daily` reads one state and takes no other option.
        if (
          args.flags.get(DAILY) !== SWITCH_ON ||
          args.flags.size !== 1 ||
          args.states === null ||
          args.states === 'all' ||
          args.states.length !== 1
        ) {
          return Promise.resolve(usageExit());
        }
        return Promise.resolve(recordsFilesOrNull(log) === null ? 1 : null);
      }
      if (restore !== undefined && month === undefined) {
        log.error('cli.missing_month', {});
        return Promise.resolve(2);
      }
      if (
        (month !== undefined && (restore === undefined || !RESTORE_MONTH.test(month))) ||
        (restore !== undefined && args.flags.has(PLAN_OUT))
      ) {
        return Promise.resolve(usageExit());
      }
      const files = recordsFilesOrNull(log);
      if (files === null) {
        return Promise.resolve(1);
      }
      const states = openstatesStates(args, files.bodies ?? [], log);
      if (states === 2) {
        return Promise.resolve(2);
      }
      const planOut = args.flags.get(PLAN_OUT);
      if (planOut !== undefined) {
        writeFileSync(planOut, `${JSON.stringify({ states })}\n`);
        return Promise.resolve(0);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args) {
      const files = recordsFilesOrNull(ctx.log);
      if (files === null) {
        return 1;
      }
      if (args.flags.has(DAILY)) {
        return recordsOpenstatesDaily(ctx, args);
      }
      const states = openstatesStates(args, files.bodies ?? [], ctx.log);
      if (states === 2) {
        return 2;
      }
      const dir = args.flags.get(FROM_RESTORE);
      const month = args.flags.get(MONTH);
      const restore = dir === undefined || month === undefined ? null : { dir, month };
      const repairScope = args.flags.get('scope');
      const stages = (deps.recordsStages ?? defaultRecordsStages)({
        states,
        restore,
        ...(isReaderScope(repairScope) ? { repairScope } : {}),
      });
      const { exitCode, summaries } = await runStage(stages.openstates, ctx, states, {
        dryRun: args.dryRun,
      });
      if (args.dryRun) {
        printDryRunSummaries(summaries);
      }
      return exitCode;
    },
  };
}

// --- the records intake (records-intake) ---

const RECORDS_INTAKE = 'records-intake';

/** True when git ignores `path` in the checkout at `root` (`git -C <root> check-ignore -q <path>` exits 0). */
function gitIgnores(root: string, path: string): Promise<boolean> {
  const result = spawnSync('git', ['-C', root, 'check-ignore', '-q', path], { stdio: 'ignore' });
  return Promise.resolve(result.status === 0);
}

/**
 * `records-intake`: listed in the usage text; `main` hands its words to `recordsIntakeMain` before
 * the shared parser, since the command takes a switch (`--with-text`) and checks its own states.
 */
function recordsIntakeCommand(): Command {
  return {
    name: RECORDS_INTAKE,
    usage: `${RECORDS_INTAKE_USAGE}\n  ${RECORDS_INTAKE_FIXTURES_USAGE}`,
    description:
      "read a state's Open States records into a git-ignored folder for its package; writes nothing to the bucket",
    needsFetcher: () => false,
    // Reached only through `--help` routing; `main` runs the command before the shared parser.
    run: () => Promise.resolve(2),
    runWithoutEnv: () => Promise.resolve(2),
  };
}

/**
 * Runs `records-intake` with its own words: a usage error exits 2 before anything is read; a
 * restore source runs with no environment, bucket or fetcher; the dump is read through the run
 * context the other commands build, whose fetcher is closed at the end. No run record is written:
 * the command leaves nothing in the bucket but the fetcher's own state.
 */
async function recordsIntakeMain(argv: readonly string[], deps: CliDeps): Promise<number> {
  const early = deps.makeLogger('info');
  const print = (line: string): void => {
    console.log(line);
  };
  const printError = (line: string): void => {
    console.error(line);
  };
  const root = repoRoot();
  const parsed = parseIntakeArgs(argv, root);
  if ('error' in parsed) {
    return intakeUsageExit(parsed.error, { log: early, printError }, intakeUsageLine(argv));
  }
  const isIgnored = (path: string) => gitIgnores(root, path);
  const refusal = await intakeOutRefusal(parsed, root, isIgnored);
  if (refusal !== null) {
    return intakeUsageExit(refusal, { log: early, printError }, intakeUsageLine(argv));
  }
  if (parsed.fromRestore !== null) {
    return runRecordsIntake(parsed, {
      repoRoot: root,
      now: new Date(),
      ctx: null,
      isIgnored,
      log: early,
      print,
      printError,
    });
  }
  let made: CommandContext;
  try {
    made = await commandContext(deps, { dryRun: false, fetcher: true });
  } catch (error) {
    if (error instanceof EnvError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  }
  try {
    return await runRecordsIntake(parsed, {
      repoRoot: root,
      now: made.started,
      ctx: made.ctx,
      isIgnored,
      log: made.log,
      print,
      printError,
    });
  } finally {
    if (made.fetcher !== null) {
      try {
        await made.fetcher.close();
      } catch (error) {
        made.log.warn('fetch.close_failed', {
          error: error instanceof Error ? error.name : 'Error',
        });
      }
    }
  }
}

/**
 * Before `parseArgs`: the `--state` value of `records-openstates` (`--state <v>` or `--state=<v>`)
 * is checked against `bodies.yaml`, and `pilots` becomes the pilot states in `sort` order. Returns
 * the words, or an exit code: 1 when there is no bodies file (`records.bodies_missing`), 2 for a
 * state with no Open States body (`cli.bad_state`). Any other command's words are unchanged.
 */
function recordsStatesBeforeParse(argv: readonly string[], log: Logger): readonly string[] | 1 | 2 {
  if (argv[0] !== RECORDS_OPENSTATES) {
    return argv;
  }
  const at = argv.findIndex(
    (arg) =>
      arg === '--state' ||
      arg === '--states' ||
      arg.startsWith('--state=') ||
      arg.startsWith('--states='),
  );
  const word = at === -1 ? '' : (argv[at] ?? '');
  const inline = word.includes('=');
  const value = inline ? word.slice(word.indexOf('=') + 1) : argv[at + 1];
  if (at === -1 || value === undefined || value === '' || value.startsWith('--')) {
    // parseArgs and the command refuse a missing value.
    return argv;
  }
  const files = recordsFilesOrNull(log);
  if (files === null) {
    return 1;
  }
  let states: string;
  try {
    states = parseStateArg(value, files.bodies ?? []).join(',');
  } catch (error) {
    if (error instanceof BadStateError) {
      log.error('cli.bad_state', {});
      return 2;
    }
    throw error;
  }
  return inline
    ? [
        ...argv.slice(0, at),
        `${word.slice(0, word.indexOf('=') + 1)}${states}`,
        ...argv.slice(at + 1),
      ]
    : [...argv.slice(0, at + 1), states, ...argv.slice(at + 2)];
}

/**
 * `records-openstates --daily --state <ST>` (PIPE-records-openstates step 0): the state's daily rows from the API with the key
 * (OI-openstates-key), else from its own site where its parser exists, else nothing; prints one
 * line `daily=<source|skipped reason> roll_calls=<n> added=<n> conflicts=<n>` (counts only).
 */
async function recordsOpenstatesDaily(ctx: RunContext, args: ParsedArgs): Promise<number> {
  const state = args.states === null || args.states === 'all' ? '' : (args.states[0] ?? '');
  // The key (OI-openstates-key) reaches the run through its env, as `OPENSTATES_API_KEY`; while
  // it is unset, nothing is requested from the API.
  const outcome = await runOpenstatesDaily(ctx, repositoryRecordsMethod(), state);
  console.log(
    `daily=${outcome.source ?? outcome.skipped ?? 'none'} roll_calls=${String(outcome.rollCalls)} added=${String(outcome.added)} conflicts=${String(outcome.conflicts)}`,
  );
  if (outcome.source !== null) {
    await notePolls(ctx, [outcome.source === 'api' ? 'openstates-api' : outcome.source]);
  }
  return 0;
}

/** `records-daily-plan` (PIPE-wf-records, D-945): prints separate state retrieval and rebuild lists. */
function recordsDailyPlanCommand(deps: CliDeps): Command {
  return {
    name: 'records-daily-plan',
    usage: RECORDS_DAILY_PLAN_USAGE,
    description:
      'print states=<JSON array>: the states with a daily records file in session or whose roll-call listing changed',
    needsFetcher: () => false,
    beforeEnv(args) {
      if (args.states !== null || args.flags.size > 0) {
        console.error(`usage: pnpm run pipeline ${RECORDS_DAILY_PLAN_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(recordsFilesOrNull(deps.makeLogger('info')) === null ? 1 : null);
    },
    async run(ctx) {
      const files = recordsFilesOrNull(ctx.log);
      if (files === null) return 1;
      const plan = await runDailyPlan(ctx, loadDailyFiles(repoRoot()), files.bodies ?? [], {
        calendar: calendarSessionsMap(SESSION_CALENDAR_2027),
      });
      console.log(plan.line);
      console.log(`build=${JSON.stringify(plan.build)}`);
      return 0;
    },
  };
}

/**
 * Before `parseArgs`: `records-local --state <v>` (or `--state=<v>`) is checked against
 * `^(all|[A-Z]{2}(,[A-Z]{2})*)$` and handed on as the flag `local-states`, so a state code the
 * pipeline's own list lacks reaches the stage, which refuses one with no local body; `--plan`
 * becomes the flag `local-plan`. A missing or malformed value, or a word naming either inner
 * flag, prints the usage and returns 2. Any other command's words are unchanged.
 */
function recordsLocalBeforeParse(argv: readonly string[]): readonly string[] | 2 {
  if (argv[0] !== RECORDS_LOCAL) {
    return argv;
  }
  const usageCode = (): 2 => {
    console.error(`usage: pnpm run pipeline ${RECORDS_LOCAL_USAGE}`);
    return 2;
  };
  const out: string[] = [];
  for (let at = 0; at < argv.length; at += 1) {
    const word = argv[at] ?? '';
    if (word === '--plan') {
      out.push(`--${LOCAL_PLAN}=on`);
      continue;
    }
    if (word.startsWith(`--${LOCAL_STATES}`) || word.startsWith(`--${LOCAL_PLAN}`)) {
      return usageCode();
    }
    const named = /^--states?(=|$)/.exec(word);
    if (named === null) {
      out.push(word);
      continue;
    }
    const inline = named[1] === '=';
    const value = inline ? word.slice(word.indexOf('=') + 1) : argv[at + 1];
    if (value === undefined || !LOCAL_STATE_VALUE.test(value)) {
      return usageCode();
    }
    out.push(`--${LOCAL_STATES}=${value}`);
    if (!inline) at += 1;
  }
  return out;
}

/**
 * Before `parseArgs`: `records-local`'s switches `--discover`, `--intake` and `--save-fixtures`
 * take no value and become the flags `local-discover`, `local-intake` and `local-save-fixtures`;
 * a word naming one of those inner flags prints the usage and returns 2. Any other command's
 * words are unchanged.
 */
function recordsLocalToolsBeforeParse(argv: readonly string[]): readonly string[] | 2 {
  if (argv[0] !== RECORDS_LOCAL) {
    return argv;
  }
  const out: string[] = [];
  for (const word of argv) {
    const inner = LOCAL_TOOL_SWITCHES.get(word);
    if (inner !== undefined) {
      out.push(`--${inner}=on`);
      continue;
    }
    if ([...LOCAL_TOOL_SWITCHES.values()].some((name) => word.startsWith(`--${name}`))) {
      console.error(`usage: pnpm run pipeline ${RECORDS_LOCAL_USAGE}`);
      return 2;
    }
    out.push(word);
  }
  return out;
}

/** A path option of `records-local`: absolute, or relative to the repository root. */
function repoPath(value: string): string {
  return isAbsolute(value) ? value : resolve(repoRoot(), value);
}

/**
 * True when `path` is outside the repository, or inside it at a path git ignores
 * (`git check-ignore -q`), such as a git-ignored scratch folder. Discovery and
 * intake write what the sources publish, which never belongs in a commit unread.
 */
function outIgnored(path: string): boolean {
  const root = realpathSync(repoRoot());
  const rel = relative(root, realPathOf(path));
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return true;
  }
  if (rel === '') {
    return false;
  }
  const checked = spawnSync('git', ['check-ignore', '-q', '--', rel.split(sep).join('/')], {
    cwd: root,
    stdio: 'ignore',
  });
  return checked.status === 0;
}

/**
 * `records-local --discover` and `--intake` before the environment is read: exactly one of the
 * four forms with only its own options, `--out` git-ignored inside the repository
 * (`out_not_ignored`), and `--client` a client slug; else exit 2. Null goes on to `run`.
 */
function localToolBeforeEnv(args: ParsedArgs): number | null {
  const discover = args.flags.has(LOCAL_DISCOVER);
  const allowed: ReadonlySet<string> = discover
    ? new Set([LOCAL_DISCOVER, 'out', NAMES_FILE])
    : new Set([LOCAL_INTAKE, 'out', CLIENT, LOCAL_SAVE_FIXTURES]);
  const out = args.flags.get('out');
  const client = args.flags.get(CLIENT);
  if (
    args.states !== null ||
    args.dryRun ||
    [...args.flags.keys()].some((flag) => !allowed.has(flag)) ||
    out === undefined ||
    (!discover && (client === undefined || !ClientSlugSchema.safeParse(client).success))
  ) {
    console.error(`usage: pnpm run pipeline ${RECORDS_LOCAL_USAGE}`);
    return 2;
  }
  if (!outIgnored(repoPath(out))) {
    console.error(`${RECORDS_LOCAL}: out_not_ignored`);
    return 2;
  }
  return null;
}

/**
 * `records-local --discover --out <dir> [--names-file <path>]` and `records-local --intake
 * --client <slug> --out <dir> [--save-fixtures]` (PIPE-records-legistar step 1): each writes only
 * to `--out` (and intake, with `--save-fixtures`, to the client's fixture folder). Intake's last
 * line with `--save-fixtures` is `fixtures_saved=<n> privacy_read=pending`.
 */
async function runLocalTool(deps: CliDeps, ctx: RunContext, args: ParsedArgs): Promise<number> {
  const out = repoPath(args.flags.get('out') ?? '');
  if (args.flags.has(LOCAL_DISCOVER)) {
    const namesFile = args.flags.get(NAMES_FILE);
    const result = await (deps.runLocalDiscover ?? runLocalDiscoverWithResult)(ctx, {
      out,
      namesFile: namesFile === undefined ? null : repoPath(namesFile),
    });
    const line = discoverLine(result);
    if (result.exitCode === 0) {
      console.log(line);
    } else {
      console.error(line);
    }
    return result.exitCode;
  }
  const saveFixtures = args.flags.has(LOCAL_SAVE_FIXTURES);
  const result = await (deps.runLocalIntake ?? runLocalIntakeWithResult)(ctx, {
    client: args.flags.get(CLIENT) ?? '',
    out,
    saveFixtures,
    repoRoot: repoRoot(),
  });
  for (const line of intakeLines(result, saveFixtures)) {
    if (result.report === null) {
      console.error(line);
    } else {
      console.log(line);
    }
  }
  return result.exitCode;
}

/**
 * `records-local --state <ST,ST|all>` (PIPE-records-legistar steps 2 to 5): stage
 * `s13-records-local` for those states in one process and one request budget; exit 2 for a state
 * with no local body (`records.unknown_scope`), 1 with no published full bundle
 * (`full_bundle_missing`) or when a state's output failed to write. `records-local --plan`: one
 * line `states=<JSON array>`, the states of the local bodies in body `sort` order; no request,
 * nothing written. `records-local --daily` (D-945): never on a Saturday (UTC); the Legistar events
 * changed since each client's cursor when the local adapter exists, and the minutes and agenda
 * change events since the last run, written as the run report
 * `pipeline-state/records/local-daily/<day>.json`, then the cursor. Prints `states=<JSON array>`,
 * the states whose local output changed.
 */
function recordsLocalCommand(deps: CliDeps): Command {
  const filesOf = (): LoadedRecordsFiles | null => {
    if (deps.recordsLocalFiles !== undefined) return deps.recordsLocalFiles();
    try {
      return loadRecordsFiles(repoRoot());
    } catch (error) {
      if (error instanceof DataFileError) {
        for (const problem of error.problems) console.error(problem);
        return null;
      }
      throw error;
    }
  };
  const statesOf = (args: ParsedArgs): readonly string[] | 'all' => {
    const value = args.flags.get(LOCAL_STATES) ?? '';
    return value === 'all' ? 'all' : value.split(',');
  };
  return {
    name: RECORDS_LOCAL,
    usage: RECORDS_LOCAL_USAGE,
    description:
      "read every local body of the states asked into the local stage output (--state, continuing the month's Legistar discovery with --with-discovery), print the states with local bodies (--plan), read the day's changed Legistar events and minutes (--daily), list the Socrata catalog's council vote sets (--socrata-catalog), probe for Legistar clients into a folder (--discover), or report one client's actions and save its fixtures (--intake)",
    needsFetcher: (args) => !args.flags.has(LOCAL_PLAN),
    beforeEnv(args) {
      if (args.flags.has(LOCAL_DISCOVER) || args.flags.has(LOCAL_INTAKE)) {
        if (args.flags.has(LOCAL_WITH_DISCOVERY) || args.flags.has(LOCAL_SOCRATA_CATALOG)) {
          return usageExit(RECORDS_LOCAL_USAGE);
        }
        return Promise.resolve(localToolBeforeEnv(args));
      }
      const usageCode = () => usageExit(RECORDS_LOCAL_USAGE);
      const withDiscovery = args.flags.has(LOCAL_WITH_DISCOVERY);
      if (args.states !== null || args.flags.size !== (withDiscovery ? 2 : 1)) {
        return usageCode();
      }
      if (withDiscovery && !args.flags.has(LOCAL_STATES)) {
        return usageCode();
      }
      if (args.flags.has(LOCAL_SOCRATA_CATALOG)) {
        return Promise.resolve(null);
      }
      if (args.flags.has(LOCAL_PLAN)) {
        if (args.dryRun) return usageCode();
        const files = filesOf();
        if (files === null) return Promise.resolve(1);
        console.log(`states=${JSON.stringify(localPlanStates(files))}`);
        return Promise.resolve(0);
      }
      if (args.flags.has(LOCAL_STATES)) {
        return Promise.resolve(filesOf() === null ? 1 : null);
      }
      if (args.flags.get(DAILY) !== SWITCH_ON) {
        return usageCode();
      }
      return Promise.resolve(null);
    },
    async run(ctx, args) {
      if (args.flags.has(LOCAL_DISCOVER) || args.flags.has(LOCAL_INTAKE)) {
        return runLocalTool(deps, ctx, args);
      }
      if (args.flags.has(LOCAL_STATES)) {
        const files = filesOf();
        if (files === null) return 1;
        try {
          const result = await (deps.runRecordsLocal ?? runRecordsLocal)(ctx, {
            states: statesOf(args),
            files,
            ...(args.flags.has(LOCAL_WITH_DISCOVERY) ? { withDiscovery: true } : {}),
          });
          if (args.dryRun) {
            console.log(
              `dry run ${RECORDS_LOCAL}: ${result.files.length.toString()} files; ${result.checks.map((check) => `${check.name}=${check.detail}`).join(' ')}`,
            );
          }
          return result.checks.some((check) => !check.passed) ? 1 : 0;
        } catch (error) {
          if (error instanceof LocalScopeError) {
            ctx.log.error('records.unknown_scope', {});
            return 2;
          }
          return fullBundleMissing(ctx, error);
        }
      }
      if (args.flags.has(LOCAL_SOCRATA_CATALOG)) {
        return runSocrataCatalog(deps, ctx);
      }
      const result = await localDaily(ctx, ctx.now);
      if (result.skipped !== null) {
        console.log('states=[]');
        return 0;
      }
      await writeRecordsState(
        ctx,
        `pipeline-state/records/local-daily/${ctx.today}.json`,
        [result.report],
        LocalDailyReportSchema,
      );
      await commitLocalDaily(ctx, result);
      if (result.report.votes.status !== 'not_available') {
        await notePolls(ctx, ['legistar']);
      }
      console.log(`states=${JSON.stringify(result.states)}`);
      return 0;
    },
  };
}

// --- the records build, bundle, audit, own words, notice lists and dump check (PIPE-records) ---

const RECORDS_AUDIT = 'records-audit';
const RECORDS_BUILD_USAGE =
  'records-build --scope <US|ST>[,...] [--dry-run] [--labels-plan | --label-review empty]';
const LABELS_PLAN = 'labels-plan';
const LABEL_REVIEW = 'label-review';
const RECORDS_BUNDLE_USAGE = 'records-bundle [--exports-dir <dir>] [--artifact-dir <dir>]';
const OWN_WORDS_USAGE = 'own-words [--state <ST>]';
const RECORDS_NOTICE_LIST_USAGE = 'records-notice-list --body <key>';
const MONEY_NOTICE_LIST_USAGE = 'money-notice-list';
const RECORDS_DUMP_CHECK_USAGE = 'records-dump-check [--scope <ST[,ST...]>]';
const RECORDS_DOCUMENTS_USAGE =
  'records-documents --scope <US|ST[,ST...]|all> [--if-changed] [--dry-run]';
const RECORDS_EXECUTIVE_USAGE =
  'records-executive --scope <US|ST[,ST...]|all> [--daily] [--checks-only] [--dry-run]';
const CHECKS_ONLY = 'checks-only';
const RECORDS_COMMITTEES_USAGE = 'records-committees --scope <US|ST[,ST...]|all> [--dry-run]';
const SCOPE_CODE = /^(US|[A-Z]{2})$/;
const AUDIT_DRAWS: readonly NonNullable<AuditCommand['draw']>[] = [
  'golive',
  'monthly',
  'recall',
  'fairness',
  'minutes',
];

/** The usage line on standard error and exit 2. */
function usageExit(line: string): Promise<number> {
  console.error(`usage: pnpm run pipeline ${line}`);
  return Promise.resolve(2);
}

/** Only the given flags, no `--state` unless `states` is true. */
function onlyFlags(args: ParsedArgs, flags: readonly string[], states = false): boolean {
  return (
    (states || args.states === null) && [...args.flags.keys()].every((flag) => flags.includes(flag))
  );
}

/** A `--body` value that is a body key, or null when the flag is absent; undefined when not valid. */
function bodyFlag(args: ParsedArgs): string | null | undefined {
  const value = args.flags.get('body');
  if (value === undefined) return null;
  return BodyKeySchema.safeParse(value).success ? value : undefined;
}

/** The scope codes of `bodies.yaml`; null after printing why when the file is absent or broken. */
function recordScopes(log: Logger): ReadonlySet<string> | null {
  const files = recordsFilesOrNull(log);
  return files === null ? null : new Set((files.bodies ?? []).map((body) => body.scope));
}

/**
 * The `--scope` of `records-documents`: `all`, or a comma list of distinct scopes with readers;
 * undefined when absent or not valid, `unknown` when a code is well formed but has no readers.
 */
function documentScopes(args: ParsedArgs): readonly string[] | 'all' | 'unknown' | undefined {
  const value = args.flags.get('scope');
  if (value === undefined) return undefined;
  if (value === 'all') return 'all';
  const codes = value.split(',');
  if (codes.some((code) => !SCOPE_CODE.test(code)) || new Set(codes).size !== codes.length) {
    return undefined;
  }
  return codes.every((code) => isDocumentScope(code)) ? codes : 'unknown';
}

/** The `--scope` of `records-executive`: its scopes in order, `unknown`, or undefined when not valid. */
function executiveScopes(args: ParsedArgs): readonly string[] | 'unknown' | undefined {
  const value = args.flags.get('scope');
  if (value === undefined) return undefined;
  if (value === 'all') return EXECUTIVE_SCOPES;
  const codes = value.split(',');
  if (codes.some((code) => !SCOPE_CODE.test(code)) || new Set(codes).size !== codes.length) {
    return undefined;
  }
  return codes.every((code) => EXECUTIVE_SCOPES.includes(code)) ? codes : 'unknown';
}

/** One line per scope the run built: its rows, then its rows of each kind, as `kind=<n>`. */
function executiveCountLines(stage: RecordsExecutiveStage): string[] {
  return [...stage.reports.entries()].map(([scope, report]) => {
    const kinds = Object.entries(report.by_kind)
      .filter(([, count]) => count > 0)
      .map(([kind, count]) => `${kind}=${String(count)}`);
    return [`scope=${scope}`, `rows=${String(report.rows)}`, ...kinds].join(' ');
  });
}

/** The `--scope` of `records-committees`: `all`, or a comma list of distinct scope codes; undefined when absent or not valid. */
function committeeScopes(args: ParsedArgs): readonly string[] | 'all' | undefined {
  const value = args.flags.get('scope');
  if (value === undefined) return undefined;
  if (value === 'all') return 'all';
  const codes = value.split(',');
  return codes.some((code) => !SCOPE_CODE.test(code)) || new Set(codes).size !== codes.length
    ? undefined
    : codes;
}

/** The `--state` of `own-words`: one state code, or null for scope `US`; undefined when not valid. */
function ownWordsScope(args: ParsedArgs): string | null | undefined {
  if (args.states === null) return null;
  if (args.states === 'all' || args.states.length !== 1) return undefined;
  const [state] = args.states;
  return state !== undefined && /^[A-Z]{2}$/.test(state) ? state : undefined;
}

/** The parsed flags of `records-audit`; null when a value is not one the command takes. */
function auditCommandOf(args: ParsedArgs): AuditCommand | null {
  const body = bodyFlag(args);
  const draw = args.flags.get('draw');
  const check = args.flags.get(CHECK);
  if (
    body === undefined ||
    (draw !== undefined && !(AUDIT_DRAWS as readonly string[]).includes(draw)) ||
    (check !== undefined && check !== SWITCH_ON)
  ) {
    return null;
  }
  // `--state <ST>`: the minutes draw and its check take one state code (D-942 O-Q).
  let state: string | null = null;
  if (args.states !== null) {
    if (args.states === 'all' || args.states.length !== 1) return null;
    state = args.states[0] ?? null;
  }
  return {
    body,
    draw: draw === undefined ? null : (draw as AuditCommand['draw']),
    check: check !== undefined,
    ...(state === null ? {} : { state }),
  };
}

/** The command's exit when the people facts are missing: `full_bundle_missing`, exit 1. */
function fullBundleMissing(ctx: RunContext, error: unknown): number {
  if (!(error instanceof FullBundleMissingError)) throw error;
  ctx.log.error('full_bundle_missing', {});
  return 1;
}

// --- the Socrata catalog check of records-local (DATA-records-socrata-vote-sets) ---

const SocrataCatalogReportSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  searched_at: z.string(),
  candidates: z
    .array(
      z.strictObject({
        domain: z.string(),
        dataset_id: z.string(),
        name: z.string(),
        attribution: z.string().nullable(),
        licence: z.string().nullable(),
        updated_at: z.string().nullable(),
        resource_url: z.string(),
        fields: z.array(z.string()),
        roles: z.strictObject({
          member: z.array(z.string()),
          vote: z.array(z.string()),
          date: z.array(z.string()),
        }),
        government: z.enum(['gov', 'us', 'census_website']),
        queries: z.array(z.string()),
        listed: z.boolean(),
      }),
    )
    .max(10_000),
});

/** `reports/records/discovery/<YYYY-MM>/socrata.json`: the month's catalog candidates. */
export function socrataCatalogReportKey(month: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new RangeError('not a month');
  return `reports/records/discovery/${month}/socrata.json`;
}

/**
 * `records-local --socrata-catalog` (DATA-records-socrata-vote-sets): the catalog's searches only,
 * written as the month's candidates; no data request is made to any set. A refused or failed
 * search exits 1.
 */
async function runSocrataCatalog(deps: CliDeps, ctx: RunContext): Promise<number> {
  let candidates: readonly VoteSetCandidate[];
  try {
    candidates = await (deps.searchVoteSets ?? ((c: RunContext) => searchVoteSets(c)))(ctx);
  } catch (error) {
    ctx.log.error('socrata_catalog.failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return 1;
  }
  const month = ctx.today.slice(0, 7);
  const report = SocrataCatalogReportSchema.parse({
    month,
    searched_at: ctx.now.toISOString(),
    candidates: candidates.map((candidate) => ({
      domain: candidate.domain,
      dataset_id: candidate.datasetId,
      name: candidate.name,
      attribution: candidate.attribution,
      licence: candidate.licence,
      updated_at: candidate.updatedAt,
      resource_url: candidate.resourceUrl,
      fields: [...candidate.fields],
      roles: {
        member: [...candidate.roles.member],
        vote: [...candidate.roles.vote],
        date: [...candidate.roles.date],
      },
      government: candidate.government,
      queries: [...candidate.queries],
      listed: candidate.listed,
    })),
  });
  await ctx.bucket.putJson(socrataCatalogReportKey(month), report, SocrataCatalogReportSchema);
  console.log(
    `${ctx.bucket.dryRun ? 'dry run ' : ''}socrata catalog ${month}: ${String(report.candidates.length)} candidates`,
  );
  return 0;
}

// --- records-minutes (PIPE-records-minutes, D-942 O-Q) ---

const RECORDS_MINUTES = 'records-minutes';
const RECORDS_MINUTES_USAGE =
  'records-minutes --state <ST,ST|all> [--dry-run], or records-minutes --discover --state <ST,ST|all> [--max-units <n>] [--dry-run]';
/** `records-minutes --state <v>` and `--discover`, renamed before parseArgs (any two-letter code passes). */
const MINUTES_STATES = 'minutes-states';
const MINUTES_DISCOVER = 'minutes-discover';
const MAX_UNITS = 'max-units';

/**
 * Before `parseArgs`: `records-minutes --state <v>` (or `--state=<v>`) is checked against
 * `^(all|[A-Z]{2}(,[A-Z]{2})*)$` and handed on as the flag `minutes-states`; `--discover` becomes
 * the flag `minutes-discover`. A missing or malformed value, or a word naming an inner flag,
 * prints the usage and returns 2. Any other command's words are unchanged.
 */
function recordsMinutesBeforeParse(argv: readonly string[]): readonly string[] | 2 {
  if (argv[0] !== RECORDS_MINUTES) {
    return argv;
  }
  const usageCode = (): 2 => {
    console.error(`usage: pnpm run pipeline ${RECORDS_MINUTES_USAGE}`);
    return 2;
  };
  const out: string[] = [];
  for (let at = 0; at < argv.length; at += 1) {
    const word = argv[at] ?? '';
    if (word === '--discover') {
      out.push(`--${MINUTES_DISCOVER}=on`);
      continue;
    }
    if (word.startsWith(`--${MINUTES_STATES}`) || word.startsWith(`--${MINUTES_DISCOVER}`)) {
      return usageCode();
    }
    const named = /^--states?(=|$)/.exec(word);
    if (named === null) {
      out.push(word);
      continue;
    }
    const inline = named[1] === '=';
    const value = inline ? word.slice(word.indexOf('=') + 1) : argv[at + 1];
    if (value === undefined || !LOCAL_STATE_VALUE.test(value)) {
      return usageCode();
    }
    out.push(`--${MINUTES_STATES}=${value}`);
    if (!inline) at += 1;
  }
  return out;
}

/** The `--max-units` of `records-minutes --discover`: 1 to 100,000; undefined when not valid. */
function maxUnitsOf(args: ParsedArgs): number | undefined {
  const value = args.flags.get(MAX_UNITS);
  if (value === undefined) return MINUTES_DISCOVERY_MAX_UNITS;
  if (!/^[1-9]\d{0,5}$/.test(value)) return undefined;
  const n = Number(value);
  return n <= 100_000 ? n : undefined;
}

/**
 * `records-minutes --state <ST,ST|all>` (PIPE-records-minutes steps 3 to 8): stage
 * `s13-records-minutes` for those states; a state with no minutes bodies file has nothing to do.
 * Exit 1 with no published full bundle when a text is to be linked (`full_bundle_missing`) or when
 * a state's output failed to write. `records-minutes --discover --state <...> [--max-units <n>]`
 * (step 2): the states whose discovery is older than 30 days first, at most `--max-units` units
 * (400 when absent) in the run; prints one line per state.
 */
function recordsMinutesCommand(deps: CliDeps): Command {
  const filesOf = (): LoadedRecordsFiles | null => {
    if (deps.recordsLocalFiles !== undefined) return deps.recordsLocalFiles();
    try {
      return loadRecordsFiles(repoRoot());
    } catch (error) {
      if (error instanceof DataFileError) {
        for (const problem of error.problems) console.error(problem);
        return null;
      }
      throw error;
    }
  };
  const statesOf = (args: ParsedArgs): readonly string[] | 'all' => {
    const value = args.flags.get(MINUTES_STATES) ?? '';
    return value === 'all' ? 'all' : value.split(',');
  };
  return {
    name: RECORDS_MINUTES,
    usage: RECORDS_MINUTES_USAGE,
    description:
      "check each minutes body's index page and read its new minutes into the minutes stage output (--state), or find the minutes bodies of the states' governments on their own sites (--discover)",
    needsFetcher: () => true,
    beforeEnv(args) {
      const discover = args.flags.has(MINUTES_DISCOVER);
      const allowed = discover ? [MINUTES_STATES, MINUTES_DISCOVER, MAX_UNITS] : [MINUTES_STATES];
      if (
        args.states !== null ||
        !args.flags.has(MINUTES_STATES) ||
        [...args.flags.keys()].some((flag) => !allowed.includes(flag)) ||
        (discover && maxUnitsOf(args) === undefined)
      ) {
        return usageExit(RECORDS_MINUTES_USAGE);
      }
      return Promise.resolve(filesOf() === null ? 1 : null);
    },
    async run(ctx, args) {
      const files = filesOf();
      if (files === null) return 1;
      try {
        if (args.flags.has(MINUTES_DISCOVER)) {
          const results = await (deps.runMinutesDiscovery ?? runMinutesDiscovery)(ctx, {
            states: statesOf(args),
            maxUnits: maxUnitsOf(args) ?? MINUTES_DISCOVERY_MAX_UNITS,
            files,
          });
          for (const result of results) {
            console.log(
              `${ctx.bucket.dryRun ? 'dry run ' : ''}state=${result.state} crawled=${String(result.crawled)} found=${String(result.found)} bodies=${String(result.file.bodies.length)} completed=${String(result.completed)}`,
            );
          }
          return 0;
        }
        const result = await (deps.runRecordsMinutes ?? runRecordsMinutes)(ctx, {
          states: statesOf(args),
          files,
        });
        if (args.dryRun) {
          console.log(
            `dry run ${RECORDS_MINUTES}: ${result.files.length.toString()} files; ${result.checks.map((check) => `${check.name}=${check.detail}`).join(' ')}`,
          );
        }
        // The states whose output was written and that records-build knows (a scope of
        // bodies.yaml), for the daily job's builds (12b 8.3).
        const scopes = new Set((files.bodies ?? []).map((body) => body.scope));
        const written = result.checks
          .filter((check) => check.passed && check.name.startsWith('minutes_output:'))
          .map((check) => check.name.slice('minutes_output:'.length))
          .filter((state) => scopes.has(state));
        console.log(`states=${JSON.stringify(written)}`);
        return result.checks.some((check) => !check.passed) ? 1 : 0;
      } catch (error) {
        return fullBundleMissing(ctx, error);
      }
    },
  };
}

/**
 * The commands of the records family: the build, the bundle, the audit, own words, the
 * two notice lists (run only by the owner's choice, D-588) and the read-only dump check. Each
 * checks its arguments before the environment is read.
 */
function recordsCommands(deps: CliDeps): Command[] {
  return [
    {
      name: 'records-build',
      usage: RECORDS_BUILD_USAGE,
      description:
        'build distinct scopes in order against one full edition without fetching from sources. With --labels-plan, print the labels queue by kind and tier with what it would reserve, and write nothing. With --dry-run --label-review empty, summarize independent review candidates for one state',
      needsFetcher: () => false,
      beforeEnv(args) {
        const scope = args.flags.get('scope');
        const plan = args.flags.get(LABELS_PLAN);
        const review = args.flags.get(LABEL_REVIEW);
        const codes = scope?.split(',') ?? [];
        if (
          !onlyFlags(args, ['scope', LABELS_PLAN, LABEL_REVIEW]) ||
          (review !== undefined &&
            (review !== 'empty' || scope === 'US' || !args.dryRun || plan !== undefined)) ||
          codes.length === 0 ||
          codes.some((code) => !SCOPE_CODE.test(code)) ||
          new Set(codes).size !== codes.length ||
          (codes.length > 1 && (plan !== undefined || review !== undefined)) ||
          (plan !== undefined && plan !== SWITCH_ON)
        ) {
          return usageExit(RECORDS_BUILD_USAGE);
        }
        const log = deps.makeLogger('info');
        const scopes = recordScopes(log);
        if (scopes === null) return Promise.resolve(1);
        if (codes.some((code) => !scopes.has(code))) {
          log.error('records.unknown_scope', {});
          return Promise.resolve(2);
        }
        return Promise.resolve(null);
      },
      async run(ctx, args) {
        const scope = args.flags.get('scope') ?? '';
        if (args.flags.has(LABEL_REVIEW)) {
          try {
            const plan = await emptyLabelReview(ctx, scope);
            if (plan) {
              console.log(JSON.stringify(plan.summary));
              return 0;
            }
          } catch {
            // A schema error can include archived answer content. Report only the scope.
          }
          ctx.log.error('records.label_review.unavailable', { scope });
          return 1;
        }
        if (args.flags.get(LABELS_PLAN) === SWITCH_ON) {
          // The plan reads the one labels queue every scope shares; it reserves and writes nothing.
          const plan = await labelsPlan(ctx, await repositoryPlanInputs());
          for (const line of labelsPlanLines(plan)) console.log(line);
          return 0;
        }
        try {
          const results = await runRecordsBatch(ctx, scope.split(','));
          return results.some((result) => result.checks.some((check) => !check.passed)) ? 1 : 0;
        } catch (error) {
          if (error instanceof RecordsScopeError) {
            ctx.log.error('records.unknown_scope', {});
            return 2;
          }
          return fullBundleMissing(ctx, error);
        }
      },
    },
    {
      name: 'records-bundle',
      usage: RECORDS_BUNDLE_USAGE,
      description: 'publish one complete records bundle from every scope output',
      // The dispute loop fetches the official pages a report cites (PIPE-dispute-loop).
      needsFetcher: () => true,
      beforeEnv: (args) =>
        onlyFlags(args, ['exports-dir', 'artifact-dir']) &&
        folderFlag(args, 'exports-dir') !== undefined &&
        folderFlag(args, 'artifact-dir') !== undefined
          ? Promise.resolve(null)
          : usageExit(RECORDS_BUNDLE_USAGE),
      async run(ctx, args) {
        const outcome = await (deps.recordsBundle ?? runRecordsBundle)(ctx, {
          exportsDir: folderFlag(args, 'exports-dir') ?? null,
          artifactDir: folderFlag(args, 'artifact-dir') ?? null,
        });
        return recordsBundleExitCode(outcome);
      },
    },
    {
      name: RECORDS_AUDIT,
      usage: RECORDS_AUDIT_USAGE,
      description: "draw an audit worksheet, or check a body's committed audits file",
      needsFetcher: () => false,
      beforeEnv(args) {
        const cmd = onlyFlags(args, ['body', 'draw', CHECK], true) ? auditCommandOf(args) : null;
        if (cmd === null || auditCommandProblem(cmd) !== null) {
          return usageExit(RECORDS_AUDIT_USAGE);
        }
        if (cmd.check && cmd.state !== undefined && cmd.state !== null) {
          // The minutes check reads the repository only, as the body check does.
          return Promise.resolve(
            runMinutesAuditCheck(
              cmd.state,
              dataDir(),
              new Date().toISOString().slice(0, 10),
              (line) => {
                console.log(line);
              },
              (line) => {
                console.error(line);
              },
            ),
          );
        }
        if (cmd.check && cmd.body !== null) {
          // The check reads the repository only: no environment and no bucket.
          return Promise.resolve(
            runAuditCheck(
              cmd.body,
              dataDir(),
              (line) => {
                console.log(line);
              },
              (line) => {
                console.error(line);
              },
            ),
          );
        }
        return Promise.resolve(null);
      },
      async run(ctx, args) {
        const cmd = auditCommandOf(args);
        if (cmd === null) return usageExit(RECORDS_AUDIT_USAGE);
        try {
          return await runRecordsAudit(ctx, cmd, {
            print: (line) => {
              console.log(line);
            },
            printError: (line) => {
              console.error(line);
            },
          });
        } catch (error) {
          return fullBundleMissing(ctx, error);
        }
      },
    },
    {
      name: 'own-words',
      usage: OWN_WORDS_USAGE,
      description: "read each covered person's official pages for their own dated words",
      needsFetcher: () => true,
      beforeEnv(args) {
        const scope = ownWordsScope(args);
        if (!onlyFlags(args, [], true) || scope === undefined) {
          return usageExit(OWN_WORDS_USAGE);
        }
        const log = deps.makeLogger('info');
        const scopes = recordScopes(log);
        if (scopes === null) return Promise.resolve(1);
        if (!scopes.has(scope ?? 'US')) {
          log.error('records.unknown_scope', {});
          return Promise.resolve(2);
        }
        return Promise.resolve(null);
      },
      async run(ctx, args) {
        try {
          const result = await runOwnWords(ctx, ownWordsScope(args) ?? 'US');
          return result.checks.some((check) => !check.passed) ? 1 : 0;
        } catch (error) {
          if (error instanceof OwnWordsScopeError) {
            ctx.log.error('records.unknown_scope', {});
            return 2;
          }
          return fullBundleMissing(ctx, error);
        }
      },
    },
    {
      name: 'records-notice-list',
      usage: RECORDS_NOTICE_LIST_USAGE,
      description: "write a body's go-live notice list under notices-private/ (the owner's choice)",
      needsFetcher: () => false,
      beforeEnv: (args) =>
        onlyFlags(args, ['body']) && typeof bodyFlag(args) === 'string'
          ? Promise.resolve(null)
          : usageExit(RECORDS_NOTICE_LIST_USAGE),
      async run(ctx, args) {
        try {
          await runRecordsNoticeList(ctx, args.flags.get('body') ?? '');
          return 0;
        } catch (error) {
          if (!(error instanceof NoticeListError)) throw error;
          ctx.log.error('notice_list.refused', { reason: error.code });
          return error.exitCode;
        }
      },
    },
    {
      name: 'money-notice-list',
      usage: MONEY_NOTICE_LIST_USAGE,
      description:
        "write the listed committees' notice list under notices-private/ (the owner's choice)",
      needsFetcher: () => false,
      beforeEnv: (args) =>
        onlyFlags(args, []) ? Promise.resolve(null) : usageExit(MONEY_NOTICE_LIST_USAGE),
      async run(ctx) {
        try {
          await runMoneyNoticeList(ctx);
          return 0;
        } catch (error) {
          if (!(error instanceof NoticeListError)) throw error;
          ctx.log.error('notice_list.refused', { reason: error.code });
          return error.exitCode;
        }
      },
    },
    {
      name: 'records-documents',
      usage: RECORDS_DOCUMENTS_USAGE,
      description:
        'read financial disclosure filings and ethics documents for the scopes and match them to people; prints changed=<true|false>',
      needsFetcher: () => true,
      beforeEnv(args) {
        const ifChanged = args.flags.get(IF_CHANGED);
        const scopes = documentScopes(args);
        if (
          !onlyFlags(args, ['scope', IF_CHANGED]) ||
          scopes === undefined ||
          (ifChanged !== undefined && ifChanged !== SWITCH_ON)
        ) {
          return usageExit(RECORDS_DOCUMENTS_USAGE);
        }
        if (scopes === 'unknown') {
          deps.makeLogger('info').error('records.unknown_scope', {});
          return Promise.resolve(2);
        }
        return Promise.resolve(null);
      },
      async run(ctx, args) {
        const scopes = documentScopes(args);
        const list =
          scopes === 'all' || scopes === undefined || scopes === 'unknown'
            ? DOCUMENT_SCOPES
            : scopes;
        const module = (deps.recordsDocuments ?? documentsStage)({
          ifChanged: args.flags.get(IF_CHANGED) === SWITCH_ON,
        });
        const { exitCode, summaries } = await runStage(module, ctx, list, {
          dryRun: args.dryRun,
        });
        if (args.dryRun) {
          printDryRunSummaries(summaries);
        }
        const changed = summaries.some((summary) => summary.status === 'done');
        console.log(`changed=${String(changed)}`);
        return exitCode;
      },
    },
    {
      name: 'records-executive',
      usage: RECORDS_EXECUTIVE_USAGE,
      description:
        "read the President's, Vice President's, governors', sheriffs', mayors' and county executives' actions for the scopes; prints counts per kind, and with --checks-only changed=<true|false>, scopes=<JSON array> and build=<JSON array>",
      needsFetcher: () => true,
      beforeEnv(args) {
        const scopes = executiveScopes(args);
        const daily = args.flags.get(DAILY);
        const checksOnly = args.flags.get(CHECKS_ONLY);
        if (
          !onlyFlags(args, ['scope', DAILY, CHECKS_ONLY]) ||
          scopes === undefined ||
          (daily !== undefined && daily !== SWITCH_ON) ||
          (checksOnly !== undefined && checksOnly !== SWITCH_ON) ||
          (daily !== undefined && checksOnly !== undefined)
        ) {
          return usageExit(RECORDS_EXECUTIVE_USAGE);
        }
        if (scopes === 'unknown') {
          deps.makeLogger('info').error('records.unknown_scope', {});
          return Promise.resolve(2);
        }
        return Promise.resolve(null);
      },
      async run(ctx, args) {
        const scopes = executiveScopes(args);
        const list = scopes === undefined || scopes === 'unknown' ? EXECUTIVE_SCOPES : scopes;
        const checksOnly = args.flags.get(CHECKS_ONLY) === SWITCH_ON;
        const stage = (deps.recordsExecutive ?? createRecordsExecutiveStage)({
          scopes: list,
          daily: args.flags.get(DAILY) === SWITCH_ON,
          checksOnly,
        });
        const { exitCode, summaries } = await runStage(stage, ctx, list, { dryRun: args.dryRun });
        if (args.dryRun) {
          printDryRunSummaries(summaries);
        }
        for (const line of executiveCountLines(stage)) {
          console.log(line);
        }
        for (const summary of summaries) {
          if (summary.status !== 'done') console.log(`scope=${summary.state} ${summary.status}`);
        }
        if (!args.dryRun) {
          await stage.commitChecks(ctx);
          await notePolls(ctx, [...stage.polled].sort());
        }
        if (!args.dryRun && !checksOnly) {
          // The executive orders' texts for the label passes (PIPE-ai-label 5.3): read
          // here, where the fetcher is, so that records-build fetches nothing.
          const blockChars = repositoryRecordsMethod().labelBlockChars();
          for (const summary of summaries) {
            if (summary.status !== 'done') continue;
            await fetchExecutiveDocumentTexts(ctx, summary.state, blockChars);
          }
        }
        if (checksOnly) {
          // build= lists the written scopes that have records bodies: records-build copies their
          // part; the bundle reads every other scope's part itself.
          const written = summaries
            .filter((summary) => summary.status === 'done')
            .map((summary) => summary.state);
          const built = recordScopes(ctx.log) ?? new Set<string>();
          console.log(`changed=${String(written.length > 0)}`);
          console.log(`scopes=${JSON.stringify(written)}`);
          console.log(`build=${JSON.stringify(written.filter((scope) => built.has(scope)))}`);
        } else if (args.flags.get(DAILY) === SWITCH_ON && !args.dryRun) {
          const changed = summaries.some((summary) => summary.status === 'done');
          console.log(`changed=${String(changed)}`);
        }
        return exitCode;
      },
    },
    {
      name: 'records-committees',
      usage: RECORDS_COMMITTEES_USAGE,
      description:
        'read the committees and their members of Congress and of each state; a dry run prints the counts',
      needsFetcher: () => true,
      beforeEnv: (args) =>
        onlyFlags(args, ['scope']) && committeeScopes(args) !== undefined
          ? Promise.resolve(null)
          : usageExit(RECORDS_COMMITTEES_USAGE),
      async run(ctx, args) {
        const scopes = committeeScopes(args);
        if (scopes === undefined) return usageExit(RECORDS_COMMITTEES_USAGE);
        const module = (deps.recordsCommittees ?? committeesStage)();
        const { exitCode, summaries } = await runStage(module, ctx, scopes, {
          dryRun: args.dryRun,
        });
        if (args.dryRun) {
          printDryRunSummaries(summaries);
        }
        return exitCode;
      },
    },
    {
      name: 'records-dump-check',
      usage: RECORDS_DUMP_CHECK_USAGE,
      description: 'print new=<true|false> and states=<JSON array> for the weekly states job',
      // The one request: the located dump's range request.
      needsFetcher: () => true,
      beforeEnv(args) {
        if (!onlyFlags(args, ['scope'])) return usageExit(RECORDS_DUMP_CHECK_USAGE);
        const scope = args.flags.get('scope');
        if (scope === undefined) return Promise.resolve(null);
        const files = recordsFilesOrNull(deps.makeLogger('info'));
        if (files === null) return Promise.resolve(1);
        try {
          dumpStates(files.bodies ?? [], scope);
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
          return usageExit(RECORDS_DUMP_CHECK_USAGE);
        }
        return Promise.resolve(null);
      },
      async run(ctx, args) {
        const scope = args.flags.get('scope');
        for (const line of dumpCheckLines(
          await runDumpCheck(ctx, scope === undefined ? {} : { scope }),
        )) {
          console.log(line);
        }
        return 0;
      },
    },
  ];
}

/**
 * The label source of `ai-submit --kind label`: an open spike run's resolver and held set for the
 * entries that run submits itself, the records label source for every other entry.
 */
async function recordsAndSpikeLabelSource(ctx: RunContext): ReturnType<LabelCommandDeps['labels']> {
  const spike = await spikeLabelSource(ctx);
  const records = await recordsLabelSource(ctx);
  if (spike === null) {
    return records;
  }
  return {
    resolve: (entry, cache) =>
      spike.held.has(labelQueueKey(entry))
        ? spike.resolve(entry, cache)
        : records.resolve(entry, cache),
    vocabulary: records.vocabulary,
    held: spike.held,
  };
}

const FROM_REGISTER = 'from-register';
const BROWSER_PROBE_USAGE =
  'browser-probe (--hosts <h,h> | --from-register) [--capture <url> [--local-out <dir>]] [--out <path>]';

type BrowserProbeArgs =
  | { readonly mode: 'hosts'; readonly hosts: readonly string[]; readonly out: string | null }
  | { readonly mode: 'register'; readonly out: string | null }
  | { readonly mode: 'capture'; readonly url: string; readonly localOut: string | null };

/**
 * The probe's arguments: `--hosts` or `--from-register`, with `--out`; or `--capture <url>` alone,
 * with `--local-out`. Null for anything else.
 */
function browserProbeArgs(args: ParsedArgs): BrowserProbeArgs | null {
  const allowed = new Set(['hosts', FROM_REGISTER, 'capture', 'local-out', 'out']);
  if (args.states !== null || args.dryRun || [...args.flags.keys()].some((f) => !allowed.has(f))) {
    return null;
  }
  const hosts = args.flags.get('hosts');
  const fromRegister = args.flags.get(FROM_REGISTER);
  const capture = args.flags.get('capture');
  const localOut = args.flags.get('local-out') ?? null;
  const out = args.flags.get('out') ?? null;
  if (fromRegister !== undefined && fromRegister !== SWITCH_ON) {
    return null;
  }
  const modes = [hosts, fromRegister, capture].filter((value) => value !== undefined);
  if (modes.length !== 1) {
    return null;
  }
  if (capture !== undefined) {
    if (out !== null || !SafeUrlSchema.safeParse(capture).success) {
      return null;
    }
    return { mode: 'capture', url: capture, localOut };
  }
  if (localOut !== null) {
    return null;
  }
  if (hosts !== undefined) {
    const parsed = parseHosts(hosts);
    return parsed === null ? null : { mode: 'hosts', hosts: parsed, out };
  }
  return { mode: 'register', out };
}

/**
 * `browser-probe` (D-1005): per host, what the plain client and an honest headless browser get. A
 * capture renders one page into a scratch folder for a fixture, or into `fixtures-capture/` in a run.
 */
function browserProbeCommand(): Command {
  return {
    name: 'browser-probe',
    usage: BROWSER_PROBE_USAGE,
    needsFetcher: () => true,
    beforeEnv(args) {
      if (browserProbeArgs(args) === null) {
        console.error(`usage: pnpm run pipeline ${BROWSER_PROBE_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args, fetcher) {
      const parsed = browserProbeArgs(args);
      if (parsed === null) {
        console.error(`usage: pnpm run pipeline ${BROWSER_PROBE_USAGE}`);
        return 2;
      }
      const live = requireFetcher(fetcher);
      const browser: { opened: Promise<PageLoader> | null } = { opened: null };
      const loader = (): Promise<PageLoader> => {
        browser.opened ??= openProbeBrowser(live.userAgent).then((opened) =>
          createLoader(opened, live, ctx.log),
        );
        return browser.opened;
      };
      try {
        if (parsed.mode === 'capture') {
          const captured = await captureUrl(
            {
              loader: await loader(),
              bucket: ctx.bucket,
              runId: ctx.runId,
              localOut: parsed.localOut,
            },
            parsed.url,
          );
          if (captured.kind === 'not_saved') {
            console.error(`browser-probe --capture: ${captured.result}`);
            return 1;
          }
          console.log(
            `browser-probe --capture: sha256=${captured.sha256} bytes=${String(captured.bytes)} saved=${captured.where}`,
          );
          return 0;
        }
        const sources = await loadSources();
        const hosts =
          parsed.mode === 'hosts'
            ? parsed.hosts
            : registerHosts(sources, await readHostModes(ctx.bucket));
        const report = await probeHosts(
          {
            fetcher: live,
            bucket: ctx.bucket,
            log: ctx.log,
            loader,
            date: ctx.today,
            isCi: ctx.isCi,
          },
          targetsForHosts(hosts, sources, (host) => live.isForbidden(host)),
        );
        const json = `${JSON.stringify(report, null, 2)}\n`;
        process.stdout.write(json);
        if (parsed.out !== null) {
          writeFileSync(parsed.out, json);
        }
        return 0;
      } finally {
        if (browser.opened !== null) {
          try {
            await (await browser.opened).close();
          } catch {
            // A browser that failed to open has nothing to close.
          }
        }
      }
    },
  };
}

const COLLECT_LOCAL_USAGE = 'collect-local [--state <ST>] [--item <id>] [--source <id>]';
const LOCAL_FETCH_USAGE = 'fetch --hosts blocked [--state <ST>]';
/** An owner item's or a source's id, as `--item` and `--source` take it. */
const LOCAL_ID = /^[a-z0-9][a-z0-9-]{1,99}$/;

/** The one `--state` of collect-local, null when none is given; undefined when the value is not one state. */
function localState(args: ParsedArgs): string | null | undefined {
  if (args.states === null) {
    return null;
  }
  return args.states !== 'all' && args.states.length === 1 ? args.states[0] : undefined;
}

/** collect-local's arguments, or null for a usage error. */
function collectLocalArgs(args: ParsedArgs): CollectLocalArgs | null {
  const state = localState(args);
  const item = args.flags.get('item') ?? null;
  const source = args.flags.get('source') ?? null;
  if (
    state === undefined ||
    args.dryRun ||
    [...args.flags.keys()].some((flag) => flag !== 'item' && flag !== 'source') ||
    (item !== null && source !== null) ||
    (item !== null && !LOCAL_ID.test(item)) ||
    (source !== null && !LOCAL_ID.test(source))
  ) {
    return null;
  }
  return { state, item, source };
}

/** `fetch --hosts blocked`'s arguments, the alias of collect-local; null for a usage error. */
function localFetchArgs(args: ParsedArgs): CollectLocalArgs | null {
  // The alias keeps its earlier reading of `--state all`: every state.
  const state = args.states === 'all' ? null : localState(args);
  if (
    state === undefined ||
    args.dryRun ||
    args.flags.get('hosts') !== 'blocked' ||
    args.flags.size !== 1
  ) {
    return null;
  }
  return { state, item: null, source: null };
}

/**
 * collect-local's options over the repository's data files: the owner's folder from
 * OWNER_SAVES_DIR, and every collect recipe, which runs through the visible window (A9).
 */
export function collectLocalRepoOptions(
  ctx: RunContext,
  local: CollectLocalArgs,
  fetcher: PipelineFetcher,
  data: Pick<CollectLocalOptions, 'items' | 'sources' | 'snapshots' | 'browser'>,
): CollectLocalOptions {
  return {
    fetcher,
    ...local,
    dir: ctx.env.OWNER_SAVES_DIR ?? null,
    ...data,
    recipes: COLLECT_RECIPES,
    print: (line) => {
      console.log(line);
    },
    printError: (line) => {
      console.error(line);
    },
  };
}

/** collect-local over the repository's data files, with the owner's folder from OWNER_SAVES_DIR. */
const collectLocalFromRepo: CollectLocalRunner = async (ctx, local, fetcher) => {
  const [items, sources, snapshots] = await Promise.all([
    loadOwnerSaves(),
    loadSources(),
    loadSnapshotSources(),
  ]);
  const browser = lazyBrowser(fetcher, ctx.log);
  try {
    const result = await runCollectLocal(
      ctx,
      collectLocalRepoOptions(ctx, local, fetcher, {
        items,
        sources,
        snapshots,
        browser: browser.open,
      }),
    );
    return result.exitCode;
  } finally {
    await browser.close();
  }
};

/**
 * collect-local (A9), run by both its own name and `fetch --hosts blocked`. It is the owner's
 * command: in CI it exits 2 before any request.
 */
function collectLocalCommand(
  deps: CliDeps,
  name: string,
  usage: string,
  parse: (args: ParsedArgs) => CollectLocalArgs | null,
): Command {
  return {
    name,
    usage,
    needsFetcher: () => true,
    beforeEnv(args) {
      if (parse(args) === null) {
        console.error(`usage: pnpm run pipeline ${usage}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args, fetcher) {
      const local = parse(args);
      if (local === null) {
        console.error(`usage: pnpm run pipeline ${usage}`);
        return 2;
      }
      if (ctx.isCi) {
        ctx.log.error('collect_local.ci_refused');
        return 2;
      }
      return (deps.collectLocal ?? collectLocalFromRepo)(ctx, local, requireFetcher(fetcher));
    },
  };
}

const COLLECT_USAGE =
  'collect [--state <ST,ST|all>] [--source <id>] [--plan-out <path>] [--shard <n>] [--dry-run]';
const COLLECT_FLAGS: ReadonlySet<string> = new Set(['source', PLAN_OUT, 'shard']);
/** A register row's id, as `--source` takes it. */
const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,99}$/;

/** What `collect` is asked to do (PIPE-collect). */
type CollectArgs =
  | { readonly mode: 'plan'; readonly out: string; readonly source: string | null }
  | { readonly mode: 'shard'; readonly shard: number }
  | { readonly mode: 'all'; readonly source: string | null };

/** collect's arguments, or null for a usage error. `--shard` takes no other selection. */
function collectArgs(args: ParsedArgs): CollectArgs | null {
  if ([...args.flags.keys()].some((flag) => !COLLECT_FLAGS.has(flag))) {
    return null;
  }
  const source = args.flags.get('source') ?? null;
  const out = args.flags.get(PLAN_OUT);
  const shard = args.flags.get('shard');
  if (source !== null && !SOURCE_ID.test(source)) {
    return null;
  }
  if (shard !== undefined) {
    if (
      out !== undefined ||
      source !== null ||
      args.states !== null ||
      !/^\d{1,2}$/.test(shard) ||
      Number(shard) >= MAX_COLLECT_SHARDS
    ) {
      return null;
    }
    return { mode: 'shard', shard: Number(shard) };
  }
  if (out !== undefined) {
    return out === '' ? null : { mode: 'plan', out, source };
  }
  return { mode: 'all', source };
}

/** The plan's inputs: the register's rows and rules, the hosts' recorded modes and the recipes. */
async function collectInputs(ctx: RunContext, rows: readonly SourceEntry[]): Promise<PlanInputs> {
  const registries = await loadCrawlRegistries();
  return {
    rows,
    rules: sourceHostRules(rows).modeRules ?? NO_MODE_RULES,
    hostModes: await readRecordedHostModes(ctx.bucket),
    recipes: recipesById(COLLECT_RECIPES),
    termsDecisions: new Map(
      registries.termsDecisions.map((entry) => [entry.host, entry.decision] as const),
    ),
  };
}

/**
 * `collect` (PIPE-collect): with `--plan-out`, plans the sources and writes the shards to the
 * file and to the run's plan in the bucket, collecting nothing; with `--shard <n>`, collects that
 * shard of the run's plan (planned again when the run has none); otherwise collects every planned
 * source in this process. `--dry-run` prints the shards and collects nothing.
 */
function collectCommand(deps: CliDeps): Command {
  return {
    name: 'collect',
    usage: COLLECT_USAGE,
    needsFetcher: (args) => !args.dryRun && !args.flags.has(PLAN_OUT),
    beforeEnv(args) {
      if (collectArgs(args) === null) {
        console.error(`usage: pnpm run pipeline ${COLLECT_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args, fetcher) {
      const parsed = collectArgs(args);
      if (parsed === null) {
        console.error(`usage: pnpm run pipeline ${COLLECT_USAGE}`);
        return 2;
      }
      const rows = await (deps.collectSources ?? loadSources)();
      const inputs = await collectInputs(ctx, rows);
      const filter = {
        states: args.states ?? ('all' as const),
        source: parsed.mode === 'shard' ? null : parsed.source,
      };
      if (parsed.mode === 'plan') {
        const plan = planCollect(inputs, filter);
        const path = isAbsolute(parsed.out) ? parsed.out : resolve(repoRoot(), parsed.out);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, `${JSON.stringify({ shards: plan.shards })}\n`);
        await writeCollectPlan(ctx.bucket, {
          run_id: ctx.runId,
          made_at: ctx.now.toISOString(),
          shards: plan.shards.map((ids) => [...ids]),
        });
        console.log(`shards=${String(plan.shards.length)} sources=${String(plan.entries.length)}`);
        // The rows the plan leaves out, by reason (terms_unread: no terms reading yet, ruling R2).
        const { dropped } = plan.summary;
        console.log(
          `dropped local_only=${String(dropped.local_only)} terms_forbid=${String(dropped.terms_forbid)} ` +
            `terms_unread=${String(dropped.terms_unread)} not_planned=${String(dropped.not_planned)}`,
        );
        ctx.log.info('collect.plan', {
          shards: plan.shards.length,
          planned: plan.summary.planned,
          localOnly: dropped.local_only,
          termsForbid: dropped.terms_forbid,
          termsUnread: dropped.terms_unread,
          notPlanned: dropped.not_planned,
        });
        return 0;
      }
      // The shards this process collects: one of the run's plan, or the whole plan.
      let shards: readonly (readonly string[])[];
      let first = 0;
      if (parsed.mode === 'shard') {
        const stored = await readCollectPlan(ctx.bucket, ctx.runId);
        if (stored === null) {
          ctx.log.warn('collect.plan_recomputed', { shard: parsed.shard });
        }
        const shard = (stored?.shards ?? planCollect(inputs, filter).shards)[parsed.shard];
        if (shard === undefined) {
          console.error(`the plan has no shard ${String(parsed.shard)}`);
          return 1;
        }
        shards = [shard];
        first = parsed.shard;
      } else {
        shards = planCollect(inputs, filter).shards;
      }
      if (args.dryRun) {
        shards.forEach((ids, index) => {
          console.log(`shard ${String(first + index)}: ${ids.join(' ')}`);
        });
        return 0;
      }
      const live = requireFetcher(fetcher);
      const selected = entriesForIds(shards.flat(), inputs);
      const result = await runCollect(ctx, selected, {
        // Keep the common run id for the stored plan and every provenance row.
        ...(parsed.mode === 'shard'
          ? { manifest: createManifestWriter(ctx.bucket, ctx.runId, parsed.shard) }
          : {}),
        fetcher: live,
        rows,
        recipes: inputs.recipes,
        openBrowser:
          ctx.env.PIPELINE_BROWSER === true
            ? (manifest) =>
                openBrowserPath(live, ctx.log, {
                  bucket: ctx.bucket,
                  manifest,
                  hostCap: ctx.env.PIPELINE_BROWSER_HOST_CAP ?? 0,
                  runId: ctx.runId,
                  refusePath: refusePathFromRows(rows),
                  sourceIdFor: (url) => effectiveMode(url, inputs.rules, {}).sourceId,
                })
            : null,
      });
      console.log(collectSummaryLine(result));
      return result.exitCode;
    },
  };
}

const COVERAGE_DIFF_USAGE = 'coverage-diff --before <version> --after <version> [--out <path>]';
const COVERAGE_DIFF_FLAGS: ReadonlySet<string> = new Set(['before', 'after', 'out']);

/** True when both versions make a coverage-diff key. */
function isDiffPair(before: string, after: string): boolean {
  try {
    bucketKeys.coverageDiff(before, after);
    return isBundleVersion(before) && isBundleVersion(after);
  } catch {
    return false;
  }
}

/**
 * `coverage-diff` (D-1005): the per-state, per-level difference of two coverage reports, written to
 * `reports/coverage-diff/<before>..<after>.json` and, with `--out`, a local file (a relative path
 * from the repository root). Exit 1 when either report is missing, 2 on a usage error.
 */
const coverageDiffCommand: Command = {
  name: 'coverage-diff',
  usage: COVERAGE_DIFF_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    const before = args.flags.get('before');
    const after = args.flags.get('after');
    const out = args.flags.get('out');
    if (
      [...args.flags.keys()].some((flag) => !COVERAGE_DIFF_FLAGS.has(flag)) ||
      args.states !== null ||
      before === undefined ||
      after === undefined ||
      out === '' ||
      !isDiffPair(before, after)
    ) {
      console.error(`usage: pnpm run pipeline ${COVERAGE_DIFF_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const out = args.flags.get('out');
    try {
      const result = await runCoverageDiff(ctx, {
        before: args.flags.get('before') ?? '',
        after: args.flags.get('after') ?? '',
        ...(out === undefined ? {} : { out: isAbsolute(out) ? out : resolve(repoRoot(), out) }),
      });
      for (const line of coverageDiffLines(result)) {
        console.log(line);
      }
      return 0;
    } catch (error) {
      if (error instanceof CoverageReportMissing) {
        console.error(error.message);
        return 1;
      }
      throw error;
    }
  },
};

const OFFICE_COVERAGE_USAGE =
  'office-coverage --full <version|latest> --state <ST,ST> [--filings <version|latest>] [--records <version>] [--money <version>] [--jurisdictions <key,key>] [--as-of <instant>] [--baseline <report id>] [--out <dir>] [--dry-run]';
const OFFICE_COVERAGE_FLAGS: ReadonlySet<string> = new Set([
  'full',
  'filings',
  'records',
  'money',
  'jurisdictions',
  'as-of',
  'baseline',
  'out',
]);
const LATEST = 'latest';
const AS_OF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** A kind's flag as a request: a version of that kind, `latest` where a pointer may resolve it, or absent. */
function kindRequest(
  value: string | undefined,
  kind: 'full' | 'filings' | 'records' | 'money',
): KindRequest | null {
  if (value === undefined) {
    return kind === 'full' ? null : { from: 'absent' };
  }
  if (value === LATEST) {
    return kind === 'full' || kind === 'filings' ? { from: 'pointer' } : null;
  }
  return new RegExp(`^\\d{8}T\\d{6}Z-${kind}$`).test(value)
    ? { from: 'version', version: value }
    : null;
}

/** The flags of `office-coverage` read, or null for a usage error. An empty or `all` scope is refused. */
function officeCoverageArgs(args: ParsedArgs): {
  kinds: Record<'full' | 'filings' | 'records' | 'money', KindRequest>;
  states: string[];
  jurisdictions: string[] | null;
  asOf: string | undefined;
  baseline: string | undefined;
  out: string | undefined;
} | null {
  if ([...args.flags.keys()].some((flag) => !OFFICE_COVERAGE_FLAGS.has(flag))) return null;
  const { states } = args;
  if (states === null || states === 'all' || states.includes('US')) return null;
  const full = kindRequest(args.flags.get('full'), 'full');
  const filings = kindRequest(args.flags.get('filings'), 'filings');
  const records = kindRequest(args.flags.get('records'), 'records');
  const money = kindRequest(args.flags.get('money'), 'money');
  if (full === null || filings === null || records === null || money === null) return null;
  const asOf = args.flags.get('as-of');
  if (asOf !== undefined && !AS_OF.test(asOf)) return null;
  const baseline = args.flags.get('baseline');
  if (baseline !== undefined && !ReportIdSchema.safeParse(baseline).success) return null;
  const listed = args.flags.get('jurisdictions');
  const jurisdictions = listed === undefined ? null : listed.split(',');
  if (jurisdictions !== null && jurisdictions.some((key) => key === '' || key.length > 600)) {
    return null;
  }
  return {
    kinds: { full, filings, records, money },
    states: [...states],
    jurisdictions,
    asOf,
    baseline,
    out: args.flags.get('out'),
  };
}

/**
 * `office-coverage`: the counts-only coverage report of one pinned edition, state by state, written
 * under `reports/office-coverage/<report id>/` and, with `--out`, a local folder (a relative path
 * from the repository root). Reads immutable bundle versions only; loads, seeds and publishes
 * nothing. Exit 1 when the report is incomplete or the edition's kinds do not read together, 2 on a
 * usage error.
 */
const officeCoverageCommand: Command = {
  name: 'office-coverage',
  usage: OFFICE_COVERAGE_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (officeCoverageArgs(args) === null) {
      console.error(`usage: pnpm run pipeline ${OFFICE_COVERAGE_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const parsed = officeCoverageArgs(args);
    if (parsed === null) {
      console.error(`usage: pnpm run pipeline ${OFFICE_COVERAGE_USAGE}`);
      return 2;
    }
    try {
      const result = await runOfficeCoverageReport(ctx, {
        kinds: parsed.kinds,
        scope: { states: parsed.states, jurisdictions: parsed.jurisdictions },
        ...(parsed.asOf === undefined ? {} : { asOf: parsed.asOf }),
        ...(parsed.baseline === undefined ? {} : { baseline: parsed.baseline }),
        ...(parsed.out === undefined
          ? {}
          : { out: isAbsolute(parsed.out) ? parsed.out : resolve(repoRoot(), parsed.out) }),
      });
      for (const line of officeCoverageLines(result)) {
        console.log(args.dryRun ? `dry run ${line}` : line);
      }
      return result.summary.status === 'complete' ? 0 : 1;
    } catch (error) {
      if (error instanceof EditionIncompatible) {
        console.error(error.message);
        return 1;
      }
      throw error;
    }
  },
};

// --- recovery of due work (the replay ledger) ---

const REPLAY_PLAN_USAGE =
  'replay plan --state <ST,ST> [--partitions <id,id>] [--repair <route[@period],...>] [--as-of <instant>] [--days <n>]';
const REPLAY_SHADOW_USAGE =
  'replay shadow --state <ST,ST> [--partitions <id,id>] [--repair <route[@period],...>] [--days <n>] [--cycle normal|interruption]';
const REPLAY_EXECUTE_USAGE =
  'replay execute --plan <id> --target staging [--max <1-3>] [--dispatch manual|gh]';
const REPLAY_STOP_USAGE =
  'replay stop --state <ST,ST|all> [--lanes <lane,lane>] [--partitions <id,id>]';
const REPLAY_RESUME_USAGE = 'replay resume --state <ST,ST|all>';
const REPLAY_SCOPE_FLAGS: ReadonlySet<string> = new Set(['partitions', 'repair', 'as-of', 'days']);
const REPLAY_DEFAULT_DAYS = 8;
const REPAIR_ROUTE = /^([a-z]+\.[a-z]+)(?:@([a-z0-9-]{1,40}))?$/;

function replayPartitions(value: string | undefined): PartitionId[] | null {
  if (value === undefined) return [];
  const known: readonly string[] = PARTITION_IDS;
  const list = value.split(',');
  return list.every((entry) => known.includes(entry)) ? (list as PartitionId[]) : null;
}

/** The scope flags of `replay plan` and `replay shadow`, or null for a usage error. Never all. */
function replayScopeArgs(
  args: ParsedArgs,
  allowed: ReadonlySet<string>,
): {
  states: string[];
  partitions: PartitionId[];
  repairs: Repair[];
  asOf: string | undefined;
  days: number;
} | null {
  if ([...args.flags.keys()].some((flag) => !allowed.has(flag))) return null;
  const { states } = args;
  if (states === null || states === 'all' || states.includes('US') || states.length > 20)
    return null;
  const partitions = replayPartitions(args.flags.get('partitions'));
  if (partitions === null) return null;
  const repairs: Repair[] = [];
  const listed = args.flags.get('repair');
  for (const entry of listed === undefined ? [] : listed.split(',')) {
    const match = REPAIR_ROUTE.exec(entry);
    if (match === null || !routeIds().includes(match[1] ?? '')) return null;
    repairs.push({ route: match[1] ?? '', period: match[2] ?? null });
  }
  const asOf = args.flags.get('as-of');
  if (asOf !== undefined && !AS_OF.test(asOf)) return null;
  const daysText = args.flags.get('days') ?? String(REPLAY_DEFAULT_DAYS);
  if (!/^\d{1,2}$/.test(daysText)) return null;
  const days = Number(daysText);
  if (days < 1 || days > MAX_WINDOW_DAYS) return null;
  return { states: [...states], partitions, repairs, asOf, days };
}

/** A replay failure the command reports by its message: exit 2 for a scope, 1 otherwise. */
function replayFailure(error: unknown): number | null {
  if (error instanceof ReplayScopeError) {
    console.error(error.message);
    return 2;
  }
  if (error instanceof ImmutableConflict || error instanceof ReplayPlanMissing) {
    console.error(error.message);
    return 1;
  }
  return null;
}

/**
 * `replay plan`: the dry recovery plan of named states. Reads the replay ledger, the run records
 * and the checkout; writes nothing and leaves no run record (always dry). Deterministic for a given
 * `--as-of`. Exit 2 on a usage error or an empty, `all` or unknown scope.
 */
const replayPlanCommand: Command = {
  name: 'replay plan',
  usage: REPLAY_PLAN_USAGE,
  needsFetcher: () => false,
  dryOnly: true,
  beforeEnv(args) {
    if (replayScopeArgs(args, REPLAY_SCOPE_FLAGS) === null) {
      console.error(`usage: pnpm run pipeline ${REPLAY_PLAN_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const parsed = replayScopeArgs(args, REPLAY_SCOPE_FLAGS);
    if (parsed === null) return 2;
    try {
      const plan = await runReplayPlan(ctx, {
        states: parsed.states,
        partitions: parsed.partitions,
        repairs: parsed.repairs,
        ...(parsed.asOf === undefined ? {} : { asOf: parsed.asOf }),
        windowDays: parsed.days,
        repoRoot: repoRoot(),
      });
      for (const line of replayPlanLines(plan)) console.log(line);
      return 0;
    } catch (error) {
      const code = replayFailure(error);
      if (code !== null) return code;
      throw error;
    }
  },
};

const REPLAY_SHADOW_FLAGS: ReadonlySet<string> = new Set(['partitions', 'repair', 'days', 'cycle']);

/**
 * `replay shadow`: persists the plan of named states and its expected work under reports/replay/,
 * sends nothing, and checks the cycle (`interruption` stops halfway and resumes). Exit 1 when a
 * check fails, 2 on a usage error.
 */
const replayShadowCommand: Command = {
  name: 'replay shadow',
  usage: REPLAY_SHADOW_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    const cycle = args.flags.get('cycle') ?? 'normal';
    if (
      args.dryRun ||
      replayScopeArgs(args, REPLAY_SHADOW_FLAGS) === null ||
      (cycle !== 'normal' && cycle !== 'interruption')
    ) {
      console.error(`usage: pnpm run pipeline ${REPLAY_SHADOW_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const parsed = replayScopeArgs(args, REPLAY_SHADOW_FLAGS);
    if (parsed === null) return 2;
    const cycle = args.flags.get('cycle') === 'interruption' ? 'interruption' : 'normal';
    try {
      const result = await runReplayShadow(ctx, {
        states: parsed.states,
        partitions: parsed.partitions,
        repairs: parsed.repairs,
        windowDays: parsed.days,
        repoRoot: repoRoot(),
        cycle,
      });
      for (const line of replayShadowLines(result)) console.log(line);
      return result.shadow.passed ? 0 : 1;
    } catch (error) {
      const code = replayFailure(error);
      if (code !== null) return code;
      throw error;
    }
  },
};

const REPLAY_EXECUTE_FLAGS: ReadonlySet<string> = new Set(['plan', 'target', 'max', 'dispatch']);
const REPLAY_PLAN_ID = /^rp-\d{8}T\d{6}Z-[0-9a-f]{12}$/;

function replayExecuteArgs(
  args: ParsedArgs,
): { plan: string; max: number; dispatch: 'manual' | 'gh' } | null {
  if ([...args.flags.keys()].some((flag) => !REPLAY_EXECUTE_FLAGS.has(flag))) return null;
  if (args.states !== null || args.dryRun) return null;
  const plan = args.flags.get('plan');
  if (plan === undefined || !REPLAY_PLAN_ID.test(plan)) return null;
  // The executor sends to the staging Environment's workflows only.
  if (args.flags.get('target') !== 'staging') return null;
  const max = args.flags.get('max') ?? '1';
  if (!/^[1-3]$/.test(max)) return null;
  const dispatch = args.flags.get('dispatch') ?? 'manual';
  if (dispatch !== 'manual' && dispatch !== 'gh') return null;
  return { plan, max: Number(max), dispatch };
}

/**
 * `replay execute`: sends at most `--max` dispatches of a shadowed plan, after shadow parity, when
 * planning again decides the same. `--dispatch manual` (the default) prints them and sends and
 * writes nothing; `gh` runs them on main through this machine's GitHub command line. Exit 1 when
 * the plan is refused or a dispatch is refused, 2 on a usage error.
 */
const replayExecuteCommand: Command = {
  name: 'replay execute',
  usage: REPLAY_EXECUTE_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (replayExecuteArgs(args) === null) {
      console.error(`usage: pnpm run pipeline ${REPLAY_EXECUTE_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const parsed = replayExecuteArgs(args);
    if (parsed === null) return 2;
    try {
      const result = await runReplayExecute(ctx, {
        plan: parsed.plan,
        max: parsed.max,
        dispatcher: parsed.dispatch === 'gh' ? ghDispatcher() : MANUAL_DISPATCHER,
        repoRoot: repoRoot(),
      });
      for (const line of replayExecuteLines(result)) console.log(line);
      return result.refused.length > 0 ||
        result.sent.some((entry) => entry.result.result !== 'sent')
        ? 1
        : 0;
    } catch (error) {
      const code = replayFailure(error);
      if (code !== null) return code;
      throw error;
    }
  },
};

const REPLAY_STOP_FLAGS: ReadonlySet<string> = new Set(['lanes', 'partitions']);

function replayStopArgs(args: ParsedArgs): {
  states: string[] | null;
  lanes: ReturnType<typeof readLanes>;
  partitions: PartitionId[] | null;
} | null {
  if ([...args.flags.keys()].some((flag) => !REPLAY_STOP_FLAGS.has(flag))) return null;
  if (args.states === null || args.dryRun) return null;
  if (args.states !== 'all' && args.states.includes('US')) return null;
  const laneText = args.flags.get('lanes');
  const lanes = laneText === undefined ? null : readLanes(laneText);
  if (laneText !== undefined && lanes === null) return null;
  const partitions = replayPartitions(args.flags.get('partitions'));
  if (partitions === null) return null;
  return {
    states: args.states === 'all' ? null : [...args.states].sort(),
    lanes,
    partitions: partitions.length === 0 ? null : partitions,
  };
}

/** `replay stop`: holds every planned operation of the scope until `replay resume` lifts it. */
const replayStopCommand: Command = {
  name: 'replay stop',
  usage: REPLAY_STOP_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (replayStopArgs(args) === null) {
      console.error(`usage: pnpm run pipeline ${REPLAY_STOP_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const parsed = replayStopArgs(args);
    if (parsed === null) return 2;
    const stop = await runReplayStop(ctx, {
      states: parsed.states,
      lanes: parsed.lanes,
      partitions: parsed.partitions,
    });
    console.log(`stop ${stop.id} states ${stop.scope.states?.join(',') ?? 'all'}`);
    return 0;
  },
};

/** `replay resume`: lifts the stops whose states are exactly the ones named (`all`: every state's). */
const replayResumeCommand: Command = {
  name: 'replay resume',
  usage: REPLAY_RESUME_USAGE,
  needsFetcher: () => false,
  beforeEnv(args) {
    if (
      args.flags.size > 0 ||
      args.dryRun ||
      args.states === null ||
      (args.states !== 'all' && args.states.includes('US'))
    ) {
      console.error(`usage: pnpm run pipeline ${REPLAY_RESUME_USAGE}`);
      return Promise.resolve(2);
    }
    return Promise.resolve(null);
  },
  async run(ctx, args) {
    const lifted = await runReplayResume(
      ctx,
      args.states === 'all' || args.states === null ? null : args.states,
    );
    for (const id of lifted) console.log(`lifted ${id}`);
    console.log(`lifted ${String(lifted.length)}`);
    return 0;
  },
};

function buildCommands(deps: CliDeps): readonly Command[] {
  const { stages } = deps;
  return [
    stageCommand({
      name: 'base',
      states: 'ST,ST|all|US',
      needsFetcher: true,
      module: stages.base,
      refresh: REFRESH_PARTS,
      parts: BASE_PARTS,
      planChanged: (ctx, states) => planChangedBaseStates(ctx, states),
    }),
    stageCommand({ name: 'known', states: 'ST,ST|all', needsFetcher: true, module: stages.known }),
    stageCommand({ name: 'coops', states: 'ST,ST|all', needsFetcher: true, module: stages.coops }),
    stageCommand({
      name: 'templates',
      states: 'ST,ST|all',
      needsFetcher: true,
      module: stages.templates,
    }),
    contestsCommand(stages.contests),
    stageCommand({
      name: 'expand',
      states: 'ST,ST|all',
      needsFetcher: false,
      module: stages.expand,
    }),
    stageCommand({
      name: 'deadlines',
      states: 'ST,ST|all',
      needsFetcher: false,
      module: stages.deadlines,
    }),
    // PIPE-finance-reports: the report deadlines, with a conditional request of each statute and
    // calendar page; PIPE-campaign-links: the campaign websites and their own links.
    stageCommand({
      name: 'finance-reports',
      states: 'ST,ST|all',
      needsFetcher: true,
      module: stages['finance-reports'],
    }),
    stageCommand({
      name: 'contacts',
      states: 'ST,ST|all',
      needsFetcher: true,
      module: stages.contacts,
    }),
    stageCommand({
      name: 'campaign-links',
      states: 'ST,ST|all',
      needsFetcher: true,
      module: stages['campaign-links'],
    }),
    stageCommand({
      name: 'people',
      states: 'ST,ST|all|US',
      needsFetcher: true,
      module: stages.people,
    }),
    localBodiesCommand(stages['local-bodies']),
    bodiesDiscoverCommand(),
    resultsCommand(stages.results, deps.resultsForDate),
    {
      name: 'clarity-discover',
      usage: 'clarity-discover [--state <ST,ST|all>] [--dry-run]',
      needsFetcher: () => true,
      async run(ctx, args) {
        if (args.flags.size > 0) {
          console.error(
            'usage: pnpm run pipeline clarity-discover [--state <ST,ST|all>] [--dry-run]',
          );
          return 2;
        }
        const states = args.states === null || args.states === 'all' ? 'all' : args.states;
        const result = await runClarityDiscover(ctx, { states, dryRun: args.dryRun });
        console.log(
          `clarity-discover: ${String(result.total)} total (${String(result.added)} added), ${String(result.problems.length)} problems`,
        );
        return 0;
      },
    },
    {
      name: 'nj-nonpartisan-calendar',
      usage: 'nj-nonpartisan-calendar [--dry-run]',
      needsFetcher: () => true,
      async run(ctx, args) {
        if (args.states !== null || args.flags.size > 0) {
          console.error('usage: pnpm run pipeline nj-nonpartisan-calendar [--dry-run]');
          return 2;
        }
        const result = await fetchNjNonpartisanCalendar(ctx);
        console.log(
          `nj-nonpartisan-calendar: ${String(result.may.length)} may, ${String(result.november.length)} november, ${String(result.held.length)} held`,
        );
        return 0;
      },
    },
    {
      name: 'fac-audits',
      usage: 'fac-audits [--state <ST,ST|all>] [--dry-run]',
      needsFetcher: () => true,
      async run(ctx, args) {
        if (args.flags.size > 0) {
          console.error('usage: pnpm run pipeline fac-audits [--state <ST,ST|all>] [--dry-run]');
          return 2;
        }
        const state =
          args.states !== null && args.states !== 'all' && args.states.length === 1
            ? args.states[0]
            : undefined;
        const result = await readFacSingleAudits(ctx, {
          ...(state !== undefined ? { state } : {}),
          resolveLastElectionDate: () => null,
        });
        console.log(
          result.kind === 'ok'
            ? `fac-audits: ${String(result.rows.length)} rows from ${String(result.counts.documents)} reports`
            : `fac-audits: ${result.kind}`,
        );
        return result.kind === 'ok' ? 0 : 1;
      },
    },
    {
      name: 'tribal-leaders',
      usage: 'tribal-leaders [--dry-run]',
      needsFetcher: () => true,
      async run(ctx, args) {
        if (args.states !== null || args.flags.size > 0) {
          console.error('usage: pnpm run pipeline tribal-leaders [--dry-run]');
          return 2;
        }
        const result = await readWeeklyTribalLeadership(ctx);
        console.log(
          result.kind === 'ok'
            ? `tribal-leaders: ${String(result.nations.length)} nations, ${String(result.councilsProvenCount)} proven councils`
            : `tribal-leaders: ${result.kind}`,
        );
        return result.kind === 'ok' ? 0 : 1;
      },
    },
    wardsDiscoverCommand(deps),
    moneyCommand(stages.money, deps.moneyDue ?? s07MoneyDue),
    stageCommand({
      name: 'lean',
      states: 'ST,ST|all',
      needsFetcher: true,
      module: stages.lean,
    }),
    registrationCommand(deps),
    crawlCommand(),
    formsCommand(stages.forms),
    formsSeedCommand,
    formsFieldsCommand,
    deriveCommand(deps.derive ?? s10Derive),
    bundleCommand(deps),
    sampleCommand(deps),
    recordsCongressCommand(deps),
    recordsOpenstatesCommand(deps),
    recordsIntakeCommand(),
    recordsDailyPlanCommand(deps),
    recordsLocalCommand(deps),
    recordsMinutesCommand(deps),
    ...recordsCommands(deps),
    ...aiCommands({
      aiFor: createPipelineAi,
      // The spike's open runs hold their own entries (PIPE-spike-labels); the records label
      // source resolves every other entry.
      labels: recordsAndSpikeLabelSource,
      // The minutes passes read the minutes bodies files and the text cache (D-942 O-Q).
      minutes: minutesResolver,
    }),
    spikeLabelsCommand({ aiFor: createPipelineAi }),
    summaryMeasureCommand({ aiFor: createPipelineAi }),
    summariesDueCommand(),
    spikeDonorsCommand({ aiFor: createPipelineAi }),
    spikeFecSelftestCommand(),
    ...moneyCommands(),
    moneyLobbyingCommand(deps),
    promoteCommand(),
    weeklySweepCommand(),
    engineDispatchCommand(),
    exaPilotCommand(),
    phrasesDraftCommand({ aiFor: createPipelineAi }),
    {
      name: 'datasets seed',
      usage: SEED_LINE,
      needsFetcher: () => false,
      async run(ctx, args) {
        const flag = (name: string) => args.flags.get(name);
        const dataset = flag('dataset');
        const edition = flag('edition');
        const file = flag('file');
        const sourceUrl = flag('source-url');
        if (
          args.states !== null ||
          [...args.flags.keys()].some((name) => !SEED_FLAGS.has(name)) ||
          dataset === undefined ||
          edition === undefined ||
          file === undefined ||
          sourceUrl === undefined
        ) {
          console.error(SEED_USAGE);
          return 2;
        }
        const outcome = await seedDataset(ctx, { dataset, edition, file, sourceUrl });
        if (outcome.exitCode === 2) {
          console.error(outcome.usage);
          console.error(SEED_USAGE);
          return 2;
        }
        console.log(
          `seeded ${outcome.key}: ${String(outcome.bytes)} bytes, sha256 ${outcome.sha256}`,
        );
        return 0;
      },
    },
    {
      name: 'housekeeping',
      usage: 'housekeeping [--dry-run]',
      needsFetcher: () => false,
      async run(ctx) {
        await housekeeping(ctx.bucket, ctx.now, ctx.log);
        return 0;
      },
    },
    dailyPlanCommand(deps),
    adapterHealthCommand(deps),
    dailyExceptionReportCommand(deps),
    officeWatchCheckCommand(),
    {
      // One time: the shared results sources' stored exports move under their states' keys.
      name: 'results-rekey',
      usage: 'results-rekey [--dry-run]',
      needsFetcher: () => false,
      async run(ctx) {
        const { left } = await rekeySharedExports(ctx.bucket, ctx.log);
        return left > 0 ? 1 : 0;
      },
    },
    {
      name: 'home-copy',
      usage: 'home-copy [--dry-run]',
      needsFetcher: () => false,
      async run(ctx, args) {
        try {
          assertRemoteTarget(HOME_COPY_SOURCE, dataBucketConfig(ctx.env));
          const source = createDataBucket(HOME_COPY_SOURCE, { dryRun: args.dryRun, log: ctx.log });
          await homeCopy(source, ctx.bucket, { dryRun: args.dryRun, log: ctx.log });
          return 0;
        } catch (error) {
          if (!(error instanceof HomeCopyError)) {
            throw error;
          }
          if (error.errorCode === 'home_copy.bad_target') {
            ctx.log.error('home_copy.bad_target');
            return 2;
          }
          return 1;
        }
      },
    },
    collectLocalCommand(deps, 'fetch', LOCAL_FETCH_USAGE, localFetchArgs),
    collectLocalCommand(deps, 'collect-local', COLLECT_LOCAL_USAGE, collectLocalArgs),
    {
      name: 'snapshots',
      usage:
        'snapshots [--state <ST,ST|all>] [--hourly] [--dry-run] | snapshots --plan-out <path> [--plan-id <id>] [--state <ST,ST|all>] | snapshots --shard <n> --plan-id <id> [--dry-run] | snapshots --reconcile --plan-id <id>',
      needsFetcher: (args) => !args.flags.has(PLAN_OUT) && !args.flags.has(RECONCILE),
      async run(ctx, args, fetcher) {
        const hourly = args.flags.get(HOURLY);
        const planOut = args.flags.get(PLAN_OUT);
        const planIdFlag = args.flags.get(PLAN_ID);
        const shardFlag = args.flags.get(SHARD_FLAG);
        const sourceFlag = args.flags.get('source');
        const reconcileFlag = args.flags.get(RECONCILE);
        const allowed = new Set([HOURLY, PLAN_OUT, PLAN_ID, SHARD_FLAG, 'source', RECONCILE]);
        if (
          [...args.flags.keys()].some((flag) => !allowed.has(flag)) ||
          (hourly !== undefined && hourly !== SWITCH_ON) ||
          (reconcileFlag !== undefined && reconcileFlag !== SWITCH_ON) ||
          (shardFlag !== undefined && !/^\d{1,3}$/.test(shardFlag))
        ) {
          console.error(
            'usage: pnpm run pipeline snapshots [--state <ST,ST|all>] [--hourly] [--plan-out <path>] [--plan-id <id>] [--shard <n>] [--reconcile]',
          );
          return 2;
        }
        const planId = planIdFlag ?? ctx.runId;
        let entries = await loadSnapshotSources();

        if (planOut !== undefined) {
          const inventory = buildSnapshotInventory(entries, {
            planId,
            today: ctx.today,
            now: ctx.now,
            states: args.states ?? 'all',
          });
          if (!args.dryRun) {
            await writeSnapshotInventoryPlan(ctx.bucket, inventory);
          }
          const outPath = isAbsolute(planOut) ? planOut : resolve(repoRoot(), planOut);
          mkdirSync(dirname(outPath), { recursive: true });
          writeFileSync(
            outPath,
            `${JSON.stringify({
              plan_id: inventory.plan_id,
              shards: inventory.shards.map((s) => s.index),
              eligible_sources: inventory.eligible_sources,
              restricted_count: inventory.restricted.length,
            })}\n`,
          );
          console.log(
            `snapshots_inventory plan=${inventory.plan_id} eligible=${String(inventory.eligible_sources.length)} restricted=${String(inventory.restricted.length)} shards=${String(inventory.shards.length)}`,
          );
          return 0;
        }

        if (reconcileFlag === SWITCH_ON) {
          const plan = await readSnapshotInventoryPlan(ctx.bucket, planId);
          if (plan === null) {
            ctx.log.error('snapshots.reconcile_plan_missing', { planId });
            console.error(`snapshot plan not found for ${planId}`);
            return 1;
          }
          const registry = await filingRegistry(deps);
          const hourlyExpected = hourlyEntries(entries, {
            adapterIds: new Set(registry.adapters.map((adapter) => adapter.id)),
            open: await openWindows(ctx, ctx.now),
            now: ctx.now,
            today: ctx.today,
          }).map((entry) => entry.source);
          const summary = await reconcileSnapshotRun(ctx.bucket, plan, {
            hourlyExpectedSourceIds: hourlyExpected,
          });
          ctx.log.info('snapshots.disposition', {
            planId: summary.planId,
            ok: summary.ok,
            expected: summary.expectedCount,
            eligible: summary.eligibleCount,
            restricted: summary.restrictedCount,
            byCategory: summary.countsByCategory,
            missingEligible: summary.missingEligibleSources.length,
            failed: summary.failedSources.length,
            hourlyOverlapCount: summary.hourlyOverlap.expectedHourlyIds.length,
            hourlyMissingFromDaily: summary.hourlyOverlap.missingFromDailyInventory.length,
          });
          console.log(
            `snapshots_disposition plan=${summary.planId} expected=${String(summary.expectedCount)} saved=${String(summary.countsByCategory.saved)} unchanged=${String(summary.countsByCategory.unchanged)} restriction=${String(summary.countsByCategory.restriction)} missing_dep=${String(summary.countsByCategory.missing_dependency)} parser_error=${String(summary.countsByCategory.parser_error)} transport_error=${String(summary.countsByCategory.transport_error)} missing=${String(summary.missingEligibleSources.length)}`,
          );
          return summary.ok ? 0 : 1;
        }

        let sourceFilter: readonly string[] | undefined;
        if (shardFlag !== undefined) {
          const shardIndex = Number(shardFlag);
          const plan = await readSnapshotInventoryPlan(ctx.bucket, planId);
          if (plan === null) {
            ctx.log.error('snapshots.shard_plan_missing', { planId, shard: shardIndex });
            console.error(`snapshot plan not found for ${planId}`);
            return 1;
          }
          const shard = plan.shards.find((s) => s.index === shardIndex);
          if (shard === undefined) {
            ctx.log.error('snapshots.shard_not_found', { planId, shard: shardIndex });
            console.error(`snapshot plan ${planId} has no shard ${String(shardIndex)}`);
            return 1;
          }
          sourceFilter = shard.sources;
        } else if (sourceFlag !== undefined) {
          sourceFilter = sourceFlag
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        }

        if (hourly !== undefined) {
          // PIPE-snapshot-archiver: the lists no adapter reads, due this hour, or exactly the run's planned ones.
          const plan = await readRunPlan(ctx.bucket, ctx.runId);
          if (plan === null) {
            const registry = await filingRegistry(deps);
            entries = hourlyEntries(entries, {
              adapterIds: new Set(registry.adapters.map((adapter) => adapter.id)),
              open: await openWindows(ctx, ctx.now),
              now: ctx.now,
              today: ctx.today,
            });
          } else {
            entries = entries.filter(
              (entry) => plan.snapshot_sources[entry.state]?.includes(entry.source) === true,
            );
          }
        }
        const browser = lazyBrowser(requireFetcher(fetcher), ctx.log);
        try {
          const outcomes = await runSnapshots(ctx, entries, {
            includeBlocked: false,
            states: args.states ?? 'all',
            ...(sourceFilter === undefined ? {} : { sources: sourceFilter }),
            browser: browser.open,
          });
          if (!args.dryRun && (shardFlag !== undefined || planIdFlag !== undefined)) {
            await recordSnapshotOutcomes(ctx, planId, outcomes);
          }
          if (hourly !== undefined && !args.dryRun) {
            // Each changed copy is the run's `registration_list_changed`, by state (PIPE-snapshot-archiver).
            for (const state of [...new Set(outcomes.map((outcome) => outcome.state))].sort()) {
              const changed = changedSources(outcomes.filter((outcome) => outcome.state === state));
              if (changed.length > 0) {
                await mergeRunRecord(ctx.bucket, ctx.runId, state, { listChanged: changed });
              }
            }
          }
          return snapshotsExitCode(outcomes);
        } finally {
          await browser.close();
        }
      },
    },
    {
      name: 'year-end-snapshots',
      usage: 'year-end-snapshots [--state <ST,ST|all>] [--entry <id,id>] [--force] [--dry-run]',
      needsFetcher: () => true,
      async run(ctx, args) {
        const entryRaw = args.flags.get('entry');
        const forceFlag = args.flags.get('force');
        const allowed = new Set(['entry', 'force']);
        if (
          [...args.flags.keys()].some((flag) => !allowed.has(flag)) ||
          (forceFlag !== undefined && forceFlag !== SWITCH_ON)
        ) {
          console.error(
            'usage: pnpm run pipeline year-end-snapshots [--state <ST,ST|all>] [--entry <id,id>] [--force] [--dry-run]',
          );
          return 2;
        }
        const onlyEntries =
          entryRaw !== undefined && entryRaw !== ''
            ? entryRaw
                .split(',')
                .map((s) => s.trim())
                .filter((s) => s !== '')
            : null;
        const entries = await loadYearEndSaves();
        const outcomes = await runYearEndSaves(ctx, entries, {
          states: args.states ?? 'all',
          onlyEntries,
          force: forceFlag === SWITCH_ON,
          missedSince: missedSince({ MISSED_SINCE: ctx.env.MISSED_SINCE }),
        });
        const saved = outcomes.filter((o) => o.result === 'saved').length;
        const unchanged = outcomes.filter((o) => o.result === 'unchanged').length;
        const refused = outcomes.filter(
          (o) => o.result === 'refused' || o.result === 'challenge' || o.result === 'disallowed',
        ).length;
        const errors = outcomes.filter((o) => o.result === 'error').length;
        const failedEntries = failedYearEndEntries(outcomes);
        ctx.log.info('year_end_snapshots.done', {
          parts: outcomes.length,
          saved,
          unchanged,
          refused,
          errors,
          failedEntries,
        });
        const lostEntries = lostYearEndEntries(outcomes);
        if (lostEntries.length > 0) {
          console.error(`year-end-snapshots could not make up: ${lostEntries.join(', ')}`);
        }
        if (failedEntries.length > 0) {
          console.error(`year-end-snapshots failed entries: ${failedEntries.join(', ')}`);
          return 1;
        }
        return 0;
      },
    },
    {
      name: 'reachability',
      usage: 'reachability --states <ST,ST|all> [--out <path>]',
      needsFetcher: () => true,
      async run(ctx, args, fetcher) {
        const out = args.flags.get('out');
        const extra = [...args.flags.keys()].filter((flag) => flag !== 'out');
        if (args.states === null || extra.length > 0 || out === '') {
          console.error(
            'usage: pnpm run pipeline reachability --states <ST,ST|all> [--out <path>]',
          );
          return 2;
        }
        const states = args.states;
        const entries = (await loadSnapshotSources()).filter(
          (entry) =>
            (states === 'all' || states.includes(entry.state)) &&
            entry.always &&
            entry.blocked !== true,
        );
        const targets: ReachabilityTarget[] = [];
        const markers: SnapshotSource[] = [];
        for (const entry of entries) {
          // A collect entry's pages are its recipe's (PIPE-collect); like a marker, it is not requested.
          if (hasMarker(entry) || entry.recipe.kind === 'collect') {
            markers.push(entry);
            continue;
          }
          targets.push(reachabilityTarget(entry));
        }
        const report = await probeReachability(
          requireFetcher(fetcher),
          ctx.bucket,
          targets,
          ctx.now.toISOString(),
        );
        // An entry still holding a marker was not requested; the report row says so.
        const full = ReachabilityReportSchema.parse({
          ...report,
          results: [
            ...report.results,
            ...markers.map((entry) => {
              ctx.log.info('reachability.marker', {
                source: entry.source,
                state: entry.state,
                kind: entry.recipe.kind,
              });
              return {
                state: entry.state,
                source: entry.source,
                kind: entry.recipe.kind,
                target: markerTarget(entry),
                host: '',
                robots_status: null,
                robots: 'unavailable' as const,
                result: 'error' as const,
                status: null,
                challenge: false,
                etag_present: false,
                last_modified_present: false,
                discovered: null,
              };
            }),
          ],
        });
        await ctx.bucket.putJson(
          bucketKeys.reachability(ctx.today),
          full,
          ReachabilityReportSchema,
        );
        const json = `${JSON.stringify(full, null, 2)}\n`;
        process.stdout.write(json);
        if (out !== undefined) {
          writeFileSync(isAbsolute(out) ? out : resolve(repoRoot(), out), json);
        }
        return 0;
      },
    },
    browserProbeCommand(),
    collectCommand(deps),
    wavesCommand,
    freshnessCommand,
    contestsMeasureCommand,
    filingsCommand(deps),
    filingsPublishCommand,
    filingsSpecialWatchCommand,
    filingsOfficeWatchCommand,
    replayCommand(deps),
    filingsSeedCommand(deps),
    coverageCommand,
    coverageDiffCommand,
    officeCoverageCommand,
    replayPlanCommand,
    replayShadowCommand,
    replayExecuteCommand,
    replayStopCommand,
    replayResumeCommand,
    crawlSizeCommand,
    crawlInventoryCommand,
    crawlRegistryCommand,
    crawlDailyCommand,
    payDiscoverCommand,
    payCommand(),
    templatesRegroundCommand,
    lawWatchCommand,
    moFilingNoticesCommand(deps),
    mnFilingNoticesCommand(deps),
    arCountiesLocalCommand(deps),
    localCyclesCommand,
    secondPassCommand,
    fieldReportsCommand,
    fieldReportsPullCommand,
    fieldReportsPushCommand,
    fieldReportsFetchCommand,
    legistarDiscoverCommand(),
    ownerSavesLoadCommand,
    ownerSavesListCommand,
    opsSnapshotCommand,
    jobAlarmsCommand,
    opsReconcileCommand,
    snapshotRostersCommand,
    aiForecastCommand,
  ];
}

const BACKFILL = 'backfill';
const SPENDING_ONLY = 'spending-only';
/** `money-raw --own-spending` and `money-build --own-spending-only` (D-942 O-O, D-945); no value. */
const OWN_SPENDING = 'own-spending';
const OWN_SPENDING_ONLY = 'own-spending-only';
/** `money-raw --notices`: the day's Form 6 and Form 24 notices (D-945); no value. */
const NOTICES = 'notices';
/** `money-conduits --force`: bypass closed-cycle reuse and stream every cycle; no value. */
const FORCE = 'force';
/** `exa-pilot --verify`: live CitizenRunBot verification of candidate URLs; no value (or =true|false). */
const VERIFY = 'verify';
const MONEY_BULK_USAGE = 'money-bulk [--datasets <id,id>] [--cycle <yyyy>] [--dry-run]';
const MONEY_LINKS_USAGE = 'money-links [--dry-run]';
const MONEY_CONDUITS_USAGE = 'money-conduits [--force] [--dry-run]';
const MONEY_RAW_USAGE =
  'money-raw [--committee <id>] [--backfill] [--dry-run] | money-raw --own-spending [--dry-run] | money-raw --notices [--dry-run]';
const MONEY_BUILD_USAGE = 'money-build [--spending-only | --own-spending-only] [--dry-run]';
const MONEY_SPENDING_PURPOSES_USAGE = 'money-spending-purposes --draft --out <dir>';
const MONEY_BUNDLE_USAGE =
  'money-bundle [--exports-dir <dir>] [--artifact-dir <dir>] [--form-recovery backfill] [--dry-run]';
const MONEY_WINDOW_USAGE = 'money-window --days <n>';
const MONEY_EXPORTS_USAGE = 'money-exports pull --out <dir>';
const MONEY_EXPORTS_PUSH_USAGE = 'money-exports push --from <dir>';
const MONEY_EXPORTS_FETCH_USAGE = 'money-exports fetch --out <dir>';
// `<ST>` is a state code or a local scope `<ST>-<LOCAL>` (money-state reads either).
const MONEY_STATE_USAGE = 'money-state --state <ST|all>';
const MONEY_STATE_DRAFT_USAGE = 'money-state --state <ST> --draft --out <dir>';
const MONEY_STATE_DUE_USAGE = 'money-state-due --days <n>';
/**
 * The switch of `money-state` (the draft donor table and link proposals) and of `money-lobbying`
 * (the draft employer table); it takes no value.
 */
const DRAFT = 'draft';
/** `ai-submit --urgent` (PIPE-extract-on-change) takes no value; `ai-submit` reads it as a flag. */
const URGENT = 'urgent';
/** The largest `--days` of `money-window`. */
const MONEY_WINDOW_MAX_DAYS = 366;

/** A money command's argument check: only its own flags, never `--state`; else the usage and exit 2. */
function moneyUsage(
  args: ParsedArgs,
  usageLine: string,
  flags: readonly string[],
  valid: () => boolean = () => true,
): Promise<number | null> {
  if (
    args.states !== null ||
    [...args.flags.keys()].some((flag) => !flags.includes(flag)) ||
    !valid()
  ) {
    console.error(`usage: pnpm run pipeline ${usageLine}`);
    return Promise.resolve(2);
  }
  return Promise.resolve(null);
}

/** The `--datasets` list of `money-bulk`, or null when it is not given; undefined when it is not valid. */
function moneyDatasets(args: ParsedArgs): string[] | null | undefined {
  const value = args.flags.get('datasets');
  if (value === undefined) {
    return null;
  }
  const ids = value.split(',');
  const known: ReadonlySet<string> = new Set(MONEY_BULK_DATASETS);
  return ids.every((id) => known.has(id)) && new Set(ids).size === ids.length ? ids : undefined;
}

/** The `--cycle` of `money-bulk`: one loaded even year; null when not given, undefined when not valid. */
function moneyCycle(args: ParsedArgs): number | null | undefined {
  const value = args.flags.get('cycle');
  if (value === undefined) {
    return null;
  }
  if (!/^\d{4}$/.test(value)) {
    return undefined;
  }
  const cycle = Number(value);
  return federalCycles(loadFundingFiles(repoRoot())).includes(cycle) ? cycle : undefined;
}

/** The `--committee` of `money-raw`: one `C` and eight digits; null when not given, undefined when not valid. */
function moneyCommittee(args: ParsedArgs): string | null | undefined {
  const value = args.flags.get('committee');
  if (value === undefined) {
    return null;
  }
  return /^C\d{8}$/.test(value) ? value : undefined;
}

/** A folder option: absolute, or relative to the repository root; null when absent, undefined when empty. */
function folderFlag(args: ParsedArgs, name: string): string | null | undefined {
  const value = args.flags.get(name);
  if (value === undefined) {
    return null;
  }
  if (value === '') {
    return undefined;
  }
  return isAbsolute(value) ? value : resolve(repoRoot(), value);
}

/**
 * The `--state` of `money-state`: `all`, one two-letter code or one local scope `<ST>-<LOCAL>`;
 * undefined when absent or not valid.
 */
function moneyStateScope(args: ParsedArgs): string | undefined {
  if (args.states === 'all') {
    return 'all';
  }
  if (args.states === null || args.states.length !== 1) {
    return undefined;
  }
  const [state] = args.states;
  return state !== undefined && /^[A-Z]{2}(-[A-Z0-9]{2,8})?$/.test(state) ? state : undefined;
}

/** A local money scope `<ST>-<LOCAL>`, which `money-state --state` takes beside a state code. */
const LOCAL_MONEY_SCOPE = /^[A-Z]{2}-[A-Z0-9]{2,8}$/;

/**
 * `money-state`'s `--state` when it names a local scope, taken out before the arguments are read
 * (the shared reader takes state codes only) and handed on as the one state; every other command
 * line is returned as it is.
 */
function takeLocalMoneyScope(argv: readonly string[]): { argv: string[]; scope: string | null } {
  if (argv[0] !== 'money-state') {
    return { argv: [...argv], scope: null };
  }
  const rest: string[] = [];
  let scope: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const next = argv[i + 1];
    if (scope === null && arg === '--state' && next !== undefined && LOCAL_MONEY_SCOPE.test(next)) {
      scope = next;
      i += 1;
      continue;
    }
    const value = arg.startsWith('--state=') ? arg.slice('--state='.length) : null;
    if (scope === null && value !== null && LOCAL_MONEY_SCOPE.test(value)) {
      scope = value;
      continue;
    }
    rest.push(arg);
  }
  return { argv: rest, scope };
}

/**
 * `money-state`'s arguments: `--state <ST|all>` alone, or `--state <ST> --draft --out <dir>`
 * (never `all`); undefined for any other form, `--out` without `--draft` among them.
 */
function moneyStateArgs(
  args: ParsedArgs,
): { state: string; draft: null } | { state: string; draft: { out: string } } | undefined {
  const state = moneyStateScope(args);
  if (args.dryRun || state === undefined) {
    return undefined;
  }
  if (args.flags.size === 0) {
    return { state, draft: null };
  }
  const out = folderFlag(args, 'out');
  if (
    args.flags.get(DRAFT) !== SWITCH_ON ||
    typeof out !== 'string' ||
    args.flags.size !== 2 ||
    state === 'all'
  ) {
    return undefined;
  }
  return { state, draft: { out } };
}

/**
 * `money-categories`' arguments with `--out` resolved against the repository root; null when they
 * are not valid (PIPE-money-categories).
 */
function moneyCategoriesCliArgs(args: ParsedArgs) {
  const parsed = moneyCategoriesArgs(args, () => loadedFederalCycles(repoRoot()));
  if (parsed === null || parsed.draft === null) {
    return parsed;
  }
  const out = folderFlag(args, 'out');
  return typeof out === 'string' ? { ...parsed, draft: { out } } : null;
}

/** The `--days` of `money-window`: an integer from 0 to 366; undefined when absent or not valid. */
function moneyWindowDays(args: ParsedArgs): number | undefined {
  const value = args.flags.get('days');
  if (value === undefined || !/^\d{1,3}$/.test(value)) {
    return undefined;
  }
  const days = Number(value);
  return days <= MONEY_WINDOW_MAX_DAYS ? days : undefined;
}

/** The money commands: the six that write stage outputs, the bundle, the window test and the exports pull. */
function moneyCommands(): Command[] {
  return [
    {
      name: 'money-bulk',
      usage: MONEY_BULK_USAGE,
      needsFetcher: () => true,
      beforeEnv: (args) =>
        moneyUsage(
          args,
          MONEY_BULK_USAGE,
          ['datasets', 'cycle'],
          () => moneyDatasets(args) !== undefined && moneyCycle(args) !== undefined,
        ),
      run: (ctx, args) =>
        moneyBulkCommand(ctx, {
          datasets: moneyDatasets(args) ?? null,
          cycle: moneyCycle(args) ?? null,
        }),
    },
    {
      name: 'money-links',
      usage: MONEY_LINKS_USAGE,
      // Leadership PAC sponsor proposals read the FEC API and Form 1 (PIPE-money-links).
      needsFetcher: () => true,
      beforeEnv: (args) => moneyUsage(args, MONEY_LINKS_USAGE, []),
      run: (ctx) => moneyLinksCommand(ctx),
    },
    {
      name: 'money-conduits',
      usage: MONEY_CONDUITS_USAGE,
      needsFetcher: () => true,
      beforeEnv: (args) =>
        moneyUsage(
          args,
          MONEY_CONDUITS_USAGE,
          [FORCE],
          () => (args.flags.get(FORCE) ?? SWITCH_ON) === SWITCH_ON,
        ),
      run: (ctx, args) => moneyConduitsCommand(ctx, { force: args.flags.has(FORCE) }),
    },
    {
      name: 'money-raw',
      usage: MONEY_RAW_USAGE,
      needsFetcher: () => true,
      beforeEnv: (args) =>
        moneyUsage(
          args,
          MONEY_RAW_USAGE,
          ['committee', BACKFILL, OWN_SPENDING, NOTICES],
          () =>
            moneyCommittee(args) !== undefined &&
            (args.flags.get(BACKFILL) ?? SWITCH_ON) === SWITCH_ON &&
            (args.flags.get(OWN_SPENDING) ?? SWITCH_ON) === SWITCH_ON &&
            (args.flags.get(NOTICES) ?? SWITCH_ON) === SWITCH_ON &&
            (!args.flags.has(OWN_SPENDING) || args.flags.size === 1) &&
            (!args.flags.has(NOTICES) || args.flags.size === 1),
        ),
      async run(ctx, args) {
        if (args.flags.has(NOTICES)) {
          return runNoticesRaw(ctx);
        }
        if (args.flags.has(OWN_SPENDING)) {
          const result = await runOwnSpendingRaw(ctx);
          return result.checks.some((check) => !check.passed && check.name.startsWith('input:'))
            ? 1
            : 0;
        }
        return moneyRawCommand(ctx, {
          committee: moneyCommittee(args) ?? null,
          backfill: args.flags.has(BACKFILL),
        });
      },
    },
    {
      name: 'money-build',
      usage: MONEY_BUILD_USAGE,
      needsFetcher: () => true,
      beforeEnv: (args) =>
        moneyUsage(
          args,
          MONEY_BUILD_USAGE,
          [SPENDING_ONLY, OWN_SPENDING_ONLY],
          () =>
            (args.flags.get(SPENDING_ONLY) ?? SWITCH_ON) === SWITCH_ON &&
            (args.flags.get(OWN_SPENDING_ONLY) ?? SWITCH_ON) === SWITCH_ON &&
            args.flags.size <= 1,
        ),
      async run(ctx, args) {
        if (args.flags.has(OWN_SPENDING_ONLY)) {
          return moneyBuildExitCode(
            await runMoneyBuild(ctx, { spendingOnly: false, ownSpendingOnly: true }),
          );
        }
        return moneyBuildCommand(ctx, { spendingOnly: args.flags.has(SPENDING_ONLY) });
      },
    },
    {
      name: 'money-spending-purposes',
      usage: MONEY_SPENDING_PURPOSES_USAGE,
      description:
        "draft the purpose map of campaigns' own spending for the owner, to a git-ignored folder",
      // Reads the stored operating expenditures files in the data bucket; no request.
      needsFetcher: () => false,
      beforeEnv: (args) =>
        moneyUsage(
          args,
          MONEY_SPENDING_PURPOSES_USAGE,
          [DRAFT, 'out'],
          () =>
            !args.dryRun &&
            args.flags.get(DRAFT) === SWITCH_ON &&
            typeof folderFlag(args, 'out') === 'string',
        ),
      run(ctx, args) {
        const out = folderFlag(args, 'out');
        return typeof out === 'string' ? runSpendingPurposesDraft(ctx, out) : Promise.resolve(2);
      },
    },
    {
      name: 'money-bundle',
      usage: MONEY_BUNDLE_USAGE,
      // The dispute loop fetches the pages a report cites (PIPE-dispute-loop).
      needsFetcher: () => true,
      beforeEnv: (args) =>
        moneyUsage(
          args,
          MONEY_BUNDLE_USAGE,
          ['exports-dir', 'artifact-dir', 'form-recovery'],
          () =>
            folderFlag(args, 'exports-dir') !== undefined &&
            folderFlag(args, 'artifact-dir') !== undefined &&
            (!args.flags.has('form-recovery') || args.flags.get('form-recovery') === 'backfill'),
        ),
      async run(ctx, args) {
        const outcome = await runMoneyBundle(ctx, {
          ...(args.flags.has('form-recovery') ? { backfillForms: true } : {}),
          exportsDir: folderFlag(args, 'exports-dir') ?? null,
          artifactDir: folderFlag(args, 'artifact-dir') ?? null,
        });
        return moneyBundleExitCode(outcome);
      },
    },
    {
      name: 'money-window',
      usage: MONEY_WINDOW_USAGE,
      needsFetcher: () => false,
      beforeEnv: (args) =>
        moneyUsage(args, MONEY_WINDOW_USAGE, ['days'], () => moneyWindowDays(args) !== undefined),
      // One line, `near=true` or `near=false`, on standard output; never through the logger.
      run: (ctx, args) => moneyWindowCommand(ctx, moneyWindowDays(args) ?? 0),
    },
    {
      name: 'money-state-due',
      usage: MONEY_STATE_DUE_USAGE,
      description:
        'print states= and the reviewed states with a campaign report due in the last n days (the deadline runs)',
      // Reads local data files only and writes nothing (PIPE-wf-money).
      needsFetcher: () => false,
      dryOnly: true,
      beforeEnv: (args) =>
        moneyUsage(
          args,
          MONEY_STATE_DUE_USAGE,
          ['days'],
          () => moneyWindowDays(args) !== undefined,
        ),
      // One line, `states=[...]`, on standard output; never through the logger.
      run: (ctx, args) => moneyStateDueCommand(ctx, { days: moneyWindowDays(args) ?? 0 }),
    },
    {
      name: 'money-state',
      usage: `${MONEY_STATE_USAGE} [--draft --out <dir>]`,
      description:
        "build one state's funding scope, or every state whose donor table is reviewed; with --draft, write one state's draft donor table and link proposals to a git-ignored folder",
      // A state's adapter reads its agency's datasets through the fetcher (PIPE-fetch).
      needsFetcher: () => true,
      beforeEnv: (args) =>
        moneyStateArgs(args) !== undefined
          ? Promise.resolve(null)
          : usageExit(
              args.flags.has(DRAFT) || args.flags.has('out')
                ? MONEY_STATE_DRAFT_USAGE
                : MONEY_STATE_USAGE,
            ),
      run(ctx, args) {
        const parsed = moneyStateArgs(args);
        if (parsed === undefined) {
          return Promise.resolve(2);
        }
        return parsed.draft === null
          ? moneyStateCommand(ctx, { state: parsed.state })
          : runMoneyStateDraft(ctx, parsed.state, parsed.draft.out);
      },
    },
    {
      name: MONEY_CATEGORIES,
      usage: MONEY_CATEGORIES_USAGE,
      description:
        "classify the givers of federal money by category: read new electronic filings, re-stream the FEC's individual contributions file, build the breakdowns, ground the scheme's quotes, or draft the committee category proposals to a git-ignored folder",
      // The feed, the posted filings and the bulk file are read through the fetcher (PIPE-fetch).
      needsFetcher: (args) =>
        args.flags.has(CATEGORY_SWITCHES.increments) || args.flags.has(CATEGORY_SWITCHES.bulk),
      beforeEnv: (args) =>
        moneyCategoriesCliArgs(args) === null
          ? usageExit(MONEY_CATEGORIES_USAGE)
          : Promise.resolve(null),
      run(ctx, args) {
        const parsed = moneyCategoriesCliArgs(args);
        return parsed === null ? Promise.resolve(2) : moneyCategoriesCommand(ctx, parsed);
      },
    },
    {
      name: 'money-exports pull',
      usage: MONEY_EXPORTS_USAGE,
      needsFetcher: () => false,
      leavesNoRecord: () => true,
      beforeEnv: (args) =>
        moneyUsage(
          args,
          MONEY_EXPORTS_USAGE,
          ['out'],
          () => typeof folderFlag(args, 'out') === 'string',
        ),
      async run(ctx, args) {
        const out = folderFlag(args, 'out');
        if (typeof out !== 'string') {
          return 2;
        }
        await pullMoneyExports(ctx, { out });
        return 0;
      },
    },
    {
      name: 'money-exports push',
      usage: MONEY_EXPORTS_PUSH_USAGE,
      needsFetcher: () => false,
      beforeEnv: (args) =>
        moneyUsage(
          args,
          MONEY_EXPORTS_PUSH_USAGE,
          ['from'],
          () => typeof folderFlag(args, 'from') === 'string',
        ),
      async run(ctx, args) {
        const from = folderFlag(args, 'from');
        if (typeof from !== 'string') {
          return 2;
        }
        await pushMoneyExports(ctx, { from });
        return 0;
      },
    },
    {
      name: 'money-exports fetch',
      usage: MONEY_EXPORTS_FETCH_USAGE,
      needsFetcher: () => false,
      beforeEnv: (args) =>
        moneyUsage(
          args,
          MONEY_EXPORTS_FETCH_USAGE,
          ['out'],
          () => typeof folderFlag(args, 'out') === 'string',
        ),
      async run(ctx, args) {
        const out = folderFlag(args, 'out');
        if (typeof out !== 'string') {
          return 2;
        }
        await fetchMoneyExports(ctx, { out });
        return 0;
      },
    },
  ];
}

const MONEY_LOBBYING_USAGE =
  'money-lobbying --state <ST[,ST...]|all> [--if-changed] [--dry-run] | money-lobbying --state <ST> --draft --out <dir>';

/** What `money-lobbying` was asked to do (PIPE-money-lobbying-state). */
export type MoneyLobbyingArgs =
  | {
      readonly mode: 'run';
      readonly states: readonly string[] | 'all';
      readonly ifChanged: boolean;
      readonly dryRun: boolean;
    }
  | { readonly mode: 'draft'; readonly state: string; readonly out: string };

/**
 * The arguments of `money-lobbying`, or null when they are not valid: `--state` with state codes
 * (never `US`) or `all`; `--draft` with exactly one state and `--out`, and neither `--if-changed`
 * nor `--dry-run`; `--out` only with `--draft`.
 */
export function moneyLobbyingArgs(args: ParsedArgs): MoneyLobbyingArgs | null {
  const { states } = args;
  const flags = [...args.flags.keys()];
  if (
    states === null ||
    (states !== 'all' && states.includes('US')) ||
    flags.some((flag) => ![DRAFT, 'out', IF_CHANGED].includes(flag)) ||
    [DRAFT, IF_CHANGED].some((flag) => (args.flags.get(flag) ?? SWITCH_ON) !== SWITCH_ON)
  ) {
    return null;
  }
  if (args.flags.has(DRAFT)) {
    const out = folderFlag(args, 'out');
    const state = states === 'all' || states.length !== 1 ? undefined : states[0];
    if (
      state === undefined ||
      typeof out !== 'string' ||
      args.flags.has(IF_CHANGED) ||
      args.dryRun
    ) {
      return null;
    }
    return { mode: 'draft', state, out };
  }
  if (args.flags.has('out')) {
    return null;
  }
  return { mode: 'run', states, ifChanged: args.flags.has(IF_CHANGED), dryRun: args.dryRun };
}

/** The stage module of `s07-lobbying-state` over `deps`. */
export function stateLobbyingModule(deps: StateLobbyingDeps): StageModule {
  return { id: STATE_LOBBYING_STAGE, milestone: 16, ...makeStateLobbyingStage(deps) };
}

/**
 * `--if-changed`: the states whose adapter reports a changed source (D-945). A refused state is
 * left out with no request; a change test that throws counts as changed, so the run itself fails
 * that state and keeps its last good output.
 */
async function changedLobbyingStates(
  ctx: RunContext,
  states: readonly string[],
  deps: StateLobbyingDeps,
): Promise<string[]> {
  const out: string[] = [];
  for (const state of states) {
    const pre = lobbyingPrecondition(state, deps);
    if ('refused' in pre) {
      ctx.log.info('money_lobbying.refused', { state, reason: pre.refused });
      continue;
    }
    let changed: boolean;
    try {
      changed = await pre.entry.create().changed(ctx);
    } catch (error) {
      ctx.log.warn('money_lobbying.change_test_failed', {
        state,
        error: error instanceof Error ? error.name : 'unknown',
      });
      changed = true;
    }
    ctx.log.info('money_lobbying.change_test', { state, changed });
    if (changed) {
      out.push(state);
    }
  }
  return out;
}

/**
 * `money-lobbying` (PIPE-money-lobbying-state, stage `s07-lobbying-state`): each state's run, one
 * after another; `all` is every registered adapter whose state has a reviewed table, ascending, and
 * none reviewed writes nothing and exits 0. One state's failure never stops another; exit 1 when
 * any failed. With `--if-changed` a state runs only when a source changed, and the last line is
 * `changed=true` when any state's output was replaced, else `changed=false`. With `--draft` the
 * state's review package goes to `--out` only.
 */
function moneyLobbyingCommand(deps: CliDeps): Command {
  return {
    name: 'money-lobbying',
    usage: MONEY_LOBBYING_USAGE,
    description:
      "read the states' lobbying records into stage s07-lobbying-state, or draft one state's review package",
    needsFetcher: () => true,
    beforeEnv: (args) =>
      moneyLobbyingArgs(args) === null ? usageExit(MONEY_LOBBYING_USAGE) : Promise.resolve(null),
    async run(ctx, args) {
      const parsed = moneyLobbyingArgs(args);
      if (parsed === null) {
        return usageExit(MONEY_LOBBYING_USAGE);
      }
      if (parsed.mode === 'draft') {
        const draftDeps = (deps.lobbyingDraft ?? defaultLobbyingDraftDeps)();
        const result = await draftStateLobbying(ctx, parsed.state, parsed.out, draftDeps);
        if ('refused' in result) {
          console.error(`money-lobbying --draft ${parsed.state}: refused ${result.refused}`);
          return result.refused === 'out_not_ignored' ? 2 : 1;
        }
        if ('failed' in result) {
          console.error(
            `money-lobbying --draft ${parsed.state}: ${result.failed.dataset} failed (${result.failed.reason})`,
          );
          return 1;
        }
        const { summary } = result;
        console.log(
          `money-lobbying --draft ${parsed.state}: ${String(result.written.length)} files; employers ${String(summary.employer_keys)}, officials listed ${String(summary.officials_listed)}, counted ${String(summary.officials_counted)}, not organisation ${String(summary.not_organisation)}`,
        );
        return 0;
      }
      const runDeps = (deps.stateLobbying ?? defaultStateLobbyingDeps)();
      const named = parsed.states === 'all' ? lobbyingStates(runDeps) : parsed.states;
      const list = parsed.ifChanged ? await changedLobbyingStates(ctx, named, runDeps) : named;
      const { exitCode, summaries } = await runStage(stateLobbyingModule(runDeps), ctx, list, {
        dryRun: parsed.dryRun,
      });
      if (parsed.dryRun) {
        printDryRunSummaries(summaries);
      }
      if (parsed.ifChanged) {
        const changed = summaries.some((summary) => summary.status === 'done');
        console.log(`changed=${String(changed)}`);
      }
      return exitCode;
    },
  };
}

const PROMOTE_USAGE = 'promote --version <v> (--from <dir> | --pack <dir> [--all]) [--dry-run]';

function promoteSummary(version: string, result: PromoteResult): string {
  switch (result.status) {
    case 'promoted':
      return `promote ${version}: promoted uploaded=${String(result.uploaded)} present=${String(result.present)} pointers=${result.pointers.join(',') || 'none'} total=${String(result.totalCopied)}`;
    case 'skipped':
      return `promote ${version}: skipped ${result.reason}`;
    case 'refused': {
      const missing =
        result.missing === null
          ? ''
          : ` missing assets=${String(result.missing.assets)} geometry=${String(result.missing.geometry)} bundle=${String(result.missing.bundle)}`;
      return `promote ${version}: refused ${result.reason}${missing}`;
    }
  }
}

function packSummary(version: string, result: PackResult): string {
  return result.status === 'packed'
    ? `promote ${version}: packed files=${String(result.files)} bytes=${String(result.bytes)} complete=${String(result.complete)}`
    : `promote ${version}: refused ${result.reason}`;
}

/** `promote --pack --all`: the complete artifact in place of the incremental one. */
const PACK_ALL = 'all';

/**
 * `promote --version <v> (--from <dir> | --pack <dir> [--all])`: exactly one of
 * `--from` and `--pack`. `--from` promotes an artifact of any kind to the `DATA_*` bucket, leaving
 * no run record in it; `--pack` writes the artifact of a published full, filings, money or records
 * version. `--dry-run` runs steps 1 to 7 and prints the keys step 8 would upload, or counts what
 * `--pack` would write.
 */
function promoteCommand(): Command {
  const usageError = (message: string): Promise<number> => {
    console.error(message);
    console.error(`usage: pnpm run pipeline ${PROMOTE_USAGE}`);
    return Promise.resolve(2);
  };
  return {
    name: 'promote',
    usage: PROMOTE_USAGE,
    needsFetcher: () => false,
    leavesNoRecord: (args) => args.flags.has('from'),
    beforeEnv(args) {
      const version = args.flags.get('version');
      const from = args.flags.get('from');
      const pack = args.flags.get('pack');
      const unknown = [...args.flags.keys()].filter(
        (flag) => !['version', 'from', 'pack', PACK_ALL].includes(flag),
      );
      if (args.states !== null || unknown.length > 0) {
        return usageError('promote takes --version, --from or --pack, --all and --dry-run only');
      }
      if (version === undefined || !PromotableVersionSchema.safeParse(version).success) {
        return usageError('promote needs --version <v> naming a published version');
      }
      if ((from === undefined) === (pack === undefined)) {
        return usageError('promote needs exactly one of --from <dir> and --pack <dir>');
      }
      const all = args.flags.get(PACK_ALL);
      if (all !== undefined && (all !== SWITCH_ON || pack === undefined)) {
        return usageError('--all takes no value and is an option of --pack only');
      }
      return Promise.resolve(null);
    },
    async run(ctx, args) {
      const version = args.flags.get('version') ?? '';
      const packDir = folderFlag(args, 'pack');
      if (typeof packDir === 'string') {
        const packed = await packFromBucket(ctx, {
          version,
          dir: packDir,
          all: args.flags.has(PACK_ALL),
          dryRun: args.dryRun,
        });
        console.log(packSummary(version, packed));
        return packed.status === 'refused' ? 1 : 0;
      }
      const dir = folderFlag(args, 'from');
      if (typeof dir !== 'string') {
        return 2;
      }
      const result = await promoteFromDir(ctx, {
        version,
        dir,
        dryRun: args.dryRun,
        onPlan: (plan) => {
          for (const key of [...plan.uploads, ...plan.pointers, ...plan.totals]) {
            console.log(`would upload ${key}`);
          }
        },
      });
      console.log(promoteSummary(version, result));
      return result.status === 'refused' ? 1 : 0;
    },
  };
}

const SPIKE_FEC_SELFTEST_USAGE = 'spike-fec-selftest [--dry-run]';

/**
 * `spike-fec-selftest` (PIPE-spike-fec-selftest): no arguments. `--dry-run` builds the filing lists
 * and the over-itemised pick and prints their counts, fetching no filing and writing nothing.
 */
function spikeFecSelftestCommand(): Command {
  return {
    name: 'spike-fec-selftest',
    usage: SPIKE_FEC_SELFTEST_USAGE,
    needsFetcher: () => true,
    async run(ctx, args, fetcher) {
      if (args.states !== null || args.flags.size > 0) {
        console.error(`usage: pnpm run pipeline ${SPIKE_FEC_SELFTEST_USAGE}`);
        return 2;
      }
      const result = await runFecSelftest(
        ctx,
        {
          repoRoot: repoRoot(),
          ...(fetcher === null ? {} : { stoppedHosts: () => fetcher.stoppedHosts() }),
        },
        { dryRun: args.dryRun },
      );
      if (result.lists !== null) {
        for (const file of result.lists.bulkFiles) {
          console.log(
            `dry run ${file.file}: ${file.read ? 'read' : `not read (${file.reason ?? 'unknown'})`}`,
          );
        }
        for (const list of result.lists.lists) {
          console.log(
            `dry run ${list.committeeId} ${String(list.cycle)}: ${list.source}, ${String(list.fileNumbers.length)} filings`,
          );
        }
        const pick = result.lists.pick;
        console.log(
          pick === null
            ? 'dry run over-itemised: none'
            : `dry run over-itemised: ${pick.committeeId}, rows ${String(pick.rowsCents)} cents, summary ${String(pick.summaryCents)} cents`,
        );
      }
      return result.exitCode;
    },
  };
}

const WEEKLY_SWEEP_USAGE =
  'weekly-sweep (--input <csv> | --discovered | --county-docs | --vacancy-rss) [--new-input <csv>] [--shard <0-6>] [--day <YYYY-MM-DD>] [--state <ST>] [--execute] [--limit <n>] [--probe]';

async function boundedLiveSweepFetch(url: string): Promise<SweepFetchResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, 15_000);
  try {
    const res = await nodeTransport.send({
      url,
      method: 'GET',
      signal: controller.signal,
      headers: {
        'user-agent': userAgent('0.1'),
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
    });
    let html = '';
    if (res.status >= 200 && res.status < 300 && res.body !== null) {
      const chunks: Uint8Array[] = [];
      let total = 0;
      const maxBytes = 2 * 1024 * 1024;
      for await (const chunk of res.body) {
        total += chunk.byteLength;
        if (total > maxBytes) break;
        chunks.push(chunk);
      }
      html = Buffer.concat(chunks).toString('utf8');
    }
    const contentType = res.headers.get('content-type');
    return {
      status: res.status,
      html,
      ...(contentType !== null ? { contentType } : {}),
      accessRefused: res.status === 403 || res.status === 429,
    };
  } catch {
    return { status: 0, html: '' };
  } finally {
    clearTimeout(timer);
  }
}

async function boundedCountyDocFetch(url: string): Promise<CountyDocWalkResponse> {
  const res = await boundedLiveSweepFetch(url);
  return { status: res.status, body: res.html, finalUrl: url };
}

function tryOpenOptionalBucket(dryRun: boolean): DataBucket | null {
  const log = createLogger({ service: 'pipeline', level: 'info' });
  const env = tryLoadBucketEnv(undefined, log);
  if (env === null) return null;
  return createDataBucket(dataBucketConfig(env), { dryRun, log });
}

async function boundedVacancyRssFetch(url: string): Promise<FeedProbeResponse> {
  const res = await boundedLiveSweepFetch(url);
  return {
    status: res.status,
    body: res.html,
    ...(res.contentType !== undefined ? { contentType: res.contentType } : {}),
    finalUrl: url,
  };
}

function weeklySweepCommand(): Command {
  return {
    name: 'weekly-sweep',
    usage: WEEKLY_SWEEP_USAGE,
    needsFetcher: () => false,
    run: () => Promise.resolve(0),
    async runWithoutEnv(args) {
      const inputPath = args.flags.get('input');
      const newInputPath = args.flags.get('new-input');
      const discovered = args.flags.get('discovered') === SWITCH_ON;
      const countyDocs = args.flags.get('county-docs') === SWITCH_ON;
      const vacancyRss = args.flags.get('vacancy-rss') === SWITCH_ON;
      const probe = args.flags.get('probe') === SWITCH_ON;
      const day = args.flags.get('day') ?? new Date().toISOString().slice(0, 10);
      const shardRaw = args.flags.get('shard');
      const execute = args.flags.get('execute') === SWITCH_ON;
      const limitRaw = args.flags.get('limit');
      const limit = limitRaw === undefined ? 25 : Number.parseInt(limitRaw, 10);
      const shard =
        shardRaw === undefined
          ? new Date(`${day}T00:00:00.000Z`).getUTCDay()
          : Number.parseInt(shardRaw, 10);
      const hasCsvInput = inputPath !== undefined && existsSync(inputPath);
      if (
        (!hasCsvInput && !discovered && !countyDocs && !vacancyRss) ||
        (inputPath !== undefined && !existsSync(inputPath)) ||
        !Number.isInteger(shard) ||
        shard < 0 ||
        shard >= WEEKLY_SWEEP_SHARD_COUNT ||
        !Number.isInteger(limit) ||
        limit < 1
      ) {
        console.error(`usage: pnpm run pipeline ${WEEKLY_SWEEP_USAGE}`);
        return 2;
      }

      if (vacancyRss) {
        const targetState =
          args.states !== null && args.states.length === 1 ? args.states[0] : undefined;
        const inventory = loadVacancyMonitorInventory(
          targetState !== undefined ? { state: targetState } : {},
        );
        if (execute) {
          const result = await runWeeklySweepVacancyRss({
            ...(targetState !== undefined ? { state: targetState } : {}),
            fetchFn: boundedVacancyRssFetch,
            probeUntestedHosts: probe,
            maxProbes: limit,
          });
          console.log(
            `weekly-sweep vacancy-rss day=${day} newspapers=${String(result.totalNewspapers)} feeds=${String(result.report.hostsAttempted)} ok=${String(result.report.hostsSucceeded)} failed=${String(result.report.hostsIsolatedErrors)} triggers=${String(result.report.triggers.length)} probes=${String(result.probes.length)}`,
          );
          return 0;
        }
        console.log(
          `weekly-sweep vacancy-rss day=${day} newspapers=${String(inventory.totalNewspapers)} working_feeds=${String(inventory.workingFeeds.length)} candidate_hosts=${String(inventory.candidateHostsToProbe.length)}`,
        );
        return 0;
      }

      if (countyDocs) {
        const stateSet = args.states !== null ? new Set(args.states) : null;
        const bucket = execute ? tryOpenOptionalBucket(args.dryRun) : null;
        const previousSnapshots = execute
          ? await loadCountyDocSnapshotsFromBucket(bucket)
          : new Map<string, CountyDocCenterSnapshot>();
        const lastWalkedByHost = new Map<string, string>();
        for (const [host, snap] of previousSnapshots) {
          lastWalkedByHost.set(host, snap.walkedOn);
        }
        const plan = planCountyDocCenterWalks({
          today: day,
          ...(lastWalkedByHost.size > 0 ? { lastWalkedByHost } : {}),
        });
        const dueFiltered = plan.dueSites.filter(
          (site) => stateSet === null || stateSet.has(site.state),
        );
        const shardSites = dueFiltered.filter(
          (site) =>
            shardIndexForFetchUrl(`https://${site.host}`, WEEKLY_SWEEP_SHARD_COUNT) === shard,
        );
        if (execute) {
          const checkedAt = new Date().toISOString();
          const bounded = shardSites.slice(0, limit);
          const outcomes = await walkCountyDocCenters(bounded, boundedCountyDocFetch, {
            today: day,
            ...(previousSnapshots.size > 0 ? { previousSnapshots } : {}),
          });
          const report = buildWeeklySweepCountyDocsReport({
            day,
            shard,
            shardCount: WEEKLY_SWEEP_SHARD_COUNT,
            checkedAt,
            heldSites: plan.totalHeldSites,
            dueSites: dueFiltered.length,
            shardSites: shardSites.length,
            outcomes,
          });
          const saved = await persistWeeklySweepCountyDocsReport({
            bucket,
            report,
            outcomes,
            previousSnapshots,
            logJson: (line) => {
              console.log(line);
            },
          });
          console.log(
            `weekly-sweep county-docs day=${day} shard=${String(shard)}/${String(WEEKLY_SWEEP_SHARD_COUNT)} held_sites=${String(plan.totalHeldSites)} due=${String(dueFiltered.length)} shard_sites=${String(shardSites.length)} walked=${String(outcomes.length)} ok=${String(report.counts.ok)} refused=${String(report.counts.refused)} files=${String(report.counts.filesFound)} persisted=${saved.persisted ? 'bucket' : 'stdout'}`,
          );
          return 0;
        }
        console.log(
          `weekly-sweep county-docs day=${day} shard=${String(shard)}/${String(WEEKLY_SWEEP_SHARD_COUNT)} held_sites=${String(plan.totalHeldSites)} due=${String(dueFiltered.length)} shard_sites=${String(shardSites.length)}`,
        );
        return 0;
      }

      const knownIngest = hasCsvInput
        ? parseKnownSweepAddressesCsv(readFileSync(inputPath, 'utf8'), { day })
        : null;
      const newIngest =
        newInputPath !== undefined && existsSync(newInputPath)
          ? parseNewSweepAddressesCsv(readFileSync(newInputPath, 'utf8'), { day })
          : null;
      const discoveredIngest = discovered
        ? ingestSweepAddressRows(
            heldDiscoverySweepTargets({
              includeCivicWebPortals: true,
              includeRssFeeds: true,
            }).map((target, idx): RawSweepAddressRow => ({
              rowId: `discovered:${String(idx)}`,
              address: target.url,
              state: target.state,
              unitKey: target.unitKey,
              addressClass: target.addressClass,
              turn: target.turn,
              openSeats: target.openSeats,
              hostInCode: target.hostInCode,
              ...(target.officeFamily !== undefined ? { officeFamily: target.officeFamily } : {}),
              ...(target.newAddressKind !== undefined
                ? { newAddressKind: target.newAddressKind }
                : {}),
              requiresSiteCheck: target.requiresSiteCheck,
            })),
            { day },
          )
        : null;

      const allScopes = [
        ...(knownIngest?.scopeLinks ?? []),
        ...(newIngest?.scopeLinks ?? []),
        ...(discoveredIngest?.scopeLinks ?? []),
      ].filter((scope) => args.states === null || args.states.includes(scope.state));
      const needsStateId =
        (knownIngest?.needsStateIdentification.length ?? 0) +
        (newIngest?.needsStateIdentification.length ?? 0) +
        (discoveredIngest?.needsStateIdentification.length ?? 0);
      const splitMultiState =
        (knownIngest?.splitMultiStateInputCount ?? 0) +
        (newIngest?.splitMultiStateInputCount ?? 0) +
        (discoveredIngest?.splitMultiStateInputCount ?? 0);
      const excluded =
        (knownIngest?.excluded.length ?? 0) +
        (newIngest?.excluded.length ?? 0) +
        (discoveredIngest?.excluded.length ?? 0);

      const plan = planWeeklySweepShard({ day, shard, scopeLinks: allScopes });
      if (execute) {
        const checkedAt = new Date().toISOString();
        const boundedJobs = plan.jobs.slice(0, limit);
        const scopeMetaByUrl = new Map<string, { state: string; unitKey: string | null }>();
        for (const job of boundedJobs) {
          const first = job.scopeLinks[0];
          if (first !== undefined) {
            scopeMetaByUrl.set(job.normalizedFetchUrl, {
              state: first.state,
              unitKey: first.unitKey,
            });
          }
        }
        const discoveredLinks: WeeklySweepDiscoveredLink[] = [];
        const seenLinkKeys = new Set<string>();
        const capturingFetch = async (url: string): Promise<SweepFetchResponse> => {
          const res = await boundedLiveSweepFetch(url);
          if (res.status >= 200 && res.status < 300 && res.html !== '') {
            const meta = scopeMetaByUrl.get(url);
            if (meta !== undefined) {
              for (const link of extractSanitizedSweepLinks(res.html, url)) {
                const key = `${url}|${link.url}`;
                if (seenLinkKeys.has(key)) continue;
                seenLinkKeys.add(key);
                discoveredLinks.push({
                  sourceUrl: url,
                  linkUrl: link.url,
                  label: link.label,
                  kind: link.kind,
                  state: meta.state,
                  unitKey: meta.unitKey,
                });
              }
            }
          }
          return res;
        };
        const execResult = await executeWeeklySweepFanOut({
          jobs: boundedJobs,
          fetcher: capturingFetch,
          checkedAt,
        });
        const report = buildWeeklySweepDiscoveredReport({
          day: plan.day,
          shard: plan.shard,
          shardCount: plan.shardCount,
          checkedAt,
          jobs: plan.jobs.length,
          scopeLinks: plan.totalScopeLinks,
          needsStateId,
          splitMultiState,
          excluded,
          fetchesExecuted: execResult.fetchesExecuted,
          skippedRefusedHosts: execResult.skippedRefusedHosts,
          receipts: execResult.receipts,
          outcomes: execResult.outcomes,
          discoveredLinks,
        });
        const bucket = tryOpenOptionalBucket(args.dryRun);
        const saved = await persistWeeklySweepDiscoveredReport({
          bucket,
          report,
          logJson: (line) => {
            console.log(line);
          },
        });
        console.log(
          `weekly-sweep day=${plan.day} shard=${String(plan.shard)}/${String(plan.shardCount)} jobs=${String(plan.jobs.length)} scope_links=${String(plan.totalScopeLinks)} needs_state_id=${String(needsStateId)} split_multi_state=${String(splitMultiState)} excluded=${String(excluded)} fetched=${String(execResult.fetchesExecuted)} verified=${String(report.counts.verified)} skipped_refused=${String(execResult.skippedRefusedHosts)} discovered_links=${String(report.counts.discoveredLinks)} persisted=${saved.persisted ? 'bucket' : 'stdout'}`,
        );
        return 0;
      }
      console.log(
        `weekly-sweep day=${plan.day} shard=${String(plan.shard)}/${String(plan.shardCount)} jobs=${String(plan.jobs.length)} scope_links=${String(plan.totalScopeLinks)} needs_state_id=${String(needsStateId)} split_multi_state=${String(splitMultiState)} excluded=${String(excluded)}`,
      );
      return 0;
    },
  };
}

const OFFICE_WATCH_CHECK_USAGE =
  'office-watch-check --input <json> [--today <YYYY-MM-DD>] [--out <json>]';

function officeWatchCheckCommand(): Command {
  return {
    name: 'office-watch-check',
    usage: OFFICE_WATCH_CHECK_USAGE,
    description:
      'Verify office watch serving boundaries across evidence, placement, accepted edition, and page receipts.',
    needsFetcher: () => false,
    run: () => Promise.resolve(0),
    runWithoutEnv(args) {
      const inputPath = args.flags.get('input');
      const outPath = args.flags.get('out');
      if (inputPath === undefined || !existsSync(inputPath)) {
        console.error(`usage: pnpm run pipeline ${OFFICE_WATCH_CHECK_USAGE}`);
        return Promise.resolve(2);
      }
      let payload: VerifyOfficeWatchBoundaryInput;
      try {
        const raw = JSON.parse(
          readFileSync(inputPath, 'utf8'),
        ) as Partial<VerifyOfficeWatchBoundaryInput>;
        const now = raw.now ?? new Date().toISOString();
        const today = args.flags.get('today') ?? raw.today ?? now.slice(0, 10);
        payload = {
          ...raw,
          now,
          today,
          records: raw.records ?? [],
        };
      } catch (error) {
        const name = error instanceof Error ? error.name : 'Error';
        console.error(`office-watch-check: invalid input (${name})`);
        return Promise.resolve(2);
      }
      const report = verifyOfficeWatchBoundary(payload);
      const check = toBoundaryCheckResult(report);
      if (outPath !== undefined) {
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      }
      console.log(`office-watch-check passed=${String(check.passed)} ${check.detail}`);
      return Promise.resolve(check.passed ? 0 : 1);
    },
  };
}

const ENGINE_DISPATCH_USAGE =
  'engine-dispatch [--watches <json>] [--site-health <json>] [--day <YYYY-MM-DD>] [--state <ST>] [--summary]';
const ENGINE_DISPATCH_FLAGS = new Set([SUMMARY_SWITCH, 'watches', 'site-health', 'day']);

function engineDispatchCommand(): Command {
  return {
    name: 'engine-dispatch',
    usage: ENGINE_DISPATCH_USAGE,
    description:
      'Plan daily self-updating engine dispatches, fallback promotions, and post-turnover checks.',
    needsFetcher: () => false,
    run: () => Promise.resolve(0),
    runWithoutEnv(args) {
      const summaryFlag = args.flags.get(SUMMARY_SWITCH);
      if (
        args.dryRun ||
        [...args.flags.keys()].some((flag) => !ENGINE_DISPATCH_FLAGS.has(flag)) ||
        (summaryFlag !== undefined && summaryFlag !== SWITCH_ON)
      ) {
        console.error(`usage: pnpm run pipeline ${ENGINE_DISPATCH_USAGE}`);
        return Promise.resolve(2);
      }
      const day = args.flags.get('day') ?? new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) {
        console.error(`usage: pnpm run pipeline ${ENGINE_DISPATCH_USAGE}`);
        return Promise.resolve(2);
      }
      const watchesPath =
        args.flags.get('watches') ?? join(repoRoot(), 'pipeline-state', 'engine-watches.json');
      let watches: ReturnType<typeof OfficeSpineWatchSchema.parse>[] = [];
      if (existsSync(watchesPath)) {
        try {
          const parsed: unknown = JSON.parse(readFileSync(watchesPath, 'utf8'));
          watches = z.array(OfficeSpineWatchSchema).parse(parsed);
        } catch (error) {
          const errorCode = error instanceof Error ? error.name : 'Error';
          console.error(`engine-dispatch: invalid watches input (${errorCode})`);
          return Promise.resolve(2);
        }
      } else if (args.flags.has('watches')) {
        console.error(`engine-dispatch: watches file not found: ${watchesPath}`);
        return Promise.resolve(2);
      }
      if (args.states !== null) {
        const stateSet = new Set(args.states);
        watches = watches.filter((w) => stateSet.has(w.state));
      }
      const siteHealthPath = args.flags.get('site-health');
      let siteHealth: SiteHealthSnapshot | null = null;
      if (siteHealthPath !== undefined) {
        if (!existsSync(siteHealthPath)) {
          console.error(`engine-dispatch: site-health file not found: ${siteHealthPath}`);
          return Promise.resolve(2);
        }
        try {
          siteHealth = JSON.parse(readFileSync(siteHealthPath, 'utf8')) as SiteHealthSnapshot;
        } catch (error) {
          const errorCode = error instanceof Error ? error.name : 'Error';
          console.error(`engine-dispatch: invalid site-health input (${errorCode})`);
          return Promise.resolve(2);
        }
      }
      const plan = planWeeklySweepEngineDispatch({ watches, siteHealth, today: day });
      if (summaryFlag !== undefined) {
        const s = plan.summary;
        console.log(
          `engine-dispatch day=${plan.day} offices=${String(s.total_offices)} dispatches=${String(s.total_dispatches)} fallbacks=${String(s.promoted_fallbacks)} recovery=${String(s.site_health_recoveries)} turnover_due=${String(s.post_turnover_checks_due_today)} latch_recoveries=${String(s.gap_latch_recoveries)}`,
        );
      } else {
        console.log(JSON.stringify(plan, null, 2));
      }
      return Promise.resolve(0);
    },
  };
}

const EXA_PILOT_USAGE =
  'exa-pilot [--dry-run] [--state <ST,ST|all>] [--gap-classes <list|all>] [--max-requests <n>] [--max-dollars <usd>] [--verify]';
const EXA_PILOT_FLAGS: ReadonlySet<string> = new Set([
  'gap-classes',
  'max-requests',
  'max-dollars',
  VERIFY,
]);

function parseExaPilotArgs(args: ParsedArgs):
  | {
      readonly ok: true;
      readonly states: readonly string[] | 'all';
      readonly gapClasses: ReturnType<typeof parseGapClasses>;
      readonly maxRequests: number | undefined;
      readonly maxDollars: number | undefined;
      readonly verifyLive: boolean;
    }
  | { readonly ok: false } {
  for (const key of args.flags.keys()) {
    if (!EXA_PILOT_FLAGS.has(key)) return { ok: false };
  }
  const gapClasses = parseGapClasses(args.flags.get('gap-classes'));
  if (gapClasses === null) return { ok: false };

  let maxRequests: number | undefined;
  const maxReqRaw = args.flags.get('max-requests');
  if (maxReqRaw !== undefined) {
    if (!/^\d{1,3}$/.test(maxReqRaw)) return { ok: false };
    maxRequests = Number(maxReqRaw);
    if (maxRequests > EXA_MAX_REQUESTS_PER_RUN_MAX) return { ok: false };
  }

  let maxDollars: number | undefined;
  const maxUsdRaw = args.flags.get('max-dollars');
  if (maxUsdRaw !== undefined) {
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(maxUsdRaw)) return { ok: false };
    maxDollars = Number(maxUsdRaw);
    if (maxDollars > EXA_MAX_DOLLARS_PER_RUN_MAX) return { ok: false };
  }

  const verifyRaw = args.flags.get(VERIFY);
  let verifyLive = false;
  if (verifyRaw === SWITCH_ON || verifyRaw === 'true') {
    verifyLive = true;
  } else if (verifyRaw === undefined || verifyRaw === 'false') {
    verifyLive = false;
  } else {
    return { ok: false };
  }

  return {
    ok: true,
    states: args.states ?? 'all',
    gapClasses,
    maxRequests,
    maxDollars,
    verifyLive,
  };
}

function exaPilotCommand(): Command {
  return {
    name: 'exa-pilot',
    usage: EXA_PILOT_USAGE,
    needsFetcher(args) {
      const parsed = parseExaPilotArgs(args);
      return !args.dryRun && parsed.ok && parsed.verifyLive;
    },
    beforeEnv(args) {
      if (!parseExaPilotArgs(args).ok) {
        console.error(`usage: pnpm run pipeline ${EXA_PILOT_USAGE}`);
        return Promise.resolve(2);
      }
      return Promise.resolve(null);
    },
    async run(ctx, args, fetcher) {
      const parsed = parseExaPilotArgs(args);
      if (!parsed.ok || parsed.gapClasses === null) {
        console.error(`usage: pnpm run pipeline ${EXA_PILOT_USAGE}`);
        return 2;
      }
      const outcome = await runExaPilot(ctx, {
        states: parsed.states,
        gapClasses: parsed.gapClasses,
        ...(parsed.maxRequests !== undefined ? { maxRequests: parsed.maxRequests } : {}),
        ...(parsed.maxDollars !== undefined ? { maxDollars: parsed.maxDollars } : {}),
        verifyLive: parsed.verifyLive,
        dryRun: args.dryRun,
        fetcher,
      });
      console.log(outcome.markdown.trimEnd());
      if (ctx.env.GITHUB_STEP_SUMMARY) {
        try {
          appendFileSync(ctx.env.GITHUB_STEP_SUMMARY, `${outcome.markdown}\n`);
        } catch {
          // Summary write failure never replaces the command's own result.
        }
      }
      return 0;
    },
  };
}

const TEMPLATES_CHECK_USAGE = 'templates --check';
/** The paths a failed `templates.check` line names. */
const CHECK_PATHS = 5;

/** The repository's command line: the registered stages, the bundle writer and the real fetcher. */
export function defaultCliDeps(): CliDeps {
  return {
    stages: {
      base: s01Base,
      known: s02Known,
      coops: s02Coops,
      templates: s03Templates,
      contests: s03Contests,
      expand: s04Expand,
      deadlines: s05Deadlines,
      'finance-reports': s05FinanceReports,
      contacts: s06Contacts,
      'campaign-links': s08CampaignLinks,
      people: s09People,
      'local-bodies': s09Local,
      results: s07Results,
      money: s07Money,
      lean: s11Lean,
      forms: s12Forms,
    },
    templates: {
      templatesDir: defaultTemplatesDir(),
      rulesFor,
      loadReference: () => loadReferenceIds(repoRoot()),
    },
    runBundle,
    bundleDeps: defaultBundleDeps,
    buildSample,
    buildSampleKinds,
    loadEnv: () => loadEnv(),
    makeLogger: (level) => createLogger({ service: 'pipeline', level }),
    validateDataFiles: () => validateDataFiles(),
    async makeFetcher(env, bucket, log) {
      // Every outside request goes through the fetcher, which refuses to start without the policy.
      // The registers it enforces are loaded once per command run.
      const sources = await loadSources();
      const register = await loadTimezoneRegister();
      const hostRules = sourceHostRules(sources);
      return createFetcher({
        transport: nyOpenLegTransport(
          nycLegistarTransport(nodeTransport, nycLegistarToken(env)),
          nyOpenLegKey(env),
        ),
        clock: systemClock,
        bucket,
        log,
        isCi: env.isCi,
        userAgent: userAgent(pipelineVersion()),
        repoRoot: repoRoot(),
        hostRules,
        apiKeys: {
          FEC_API_KEY: env.FEC_API_KEY,
          CORPUS_LAW_KEY: env.CORPUS_LAW_KEY ?? null,
          GITHUB_TOKEN: env.GITHUB_TOKEN ?? null,
        },
        zoneForState: (st) => zoneForState(register, st),
        // no source is marked results_host yet
        electionDatesForState: () => [],
        stateDir: fetchStateDir(),
        hostDailyCap: env.PIPELINE_HOST_DAILY_CAP,
        browser: env.PIPELINE_BROWSER === true,
        browserHostCap: env.PIPELINE_BROWSER_HOST_CAP ?? 0,
        modeRules: hostRules.modeRules,
        termsUnreadSources: termsUnreadSourceIds(sources),
      });
    },
    filingAdapters: FILING_ADAPTERS,
    tableAdapterConfigs: () => loadTableAdapterConfigs(),
    derive: s10Derive,
  };
}

/** The names of the registered commands, in `--help` order. */
export function commandNames(deps: CliDeps = defaultCliDeps()): readonly string[] {
  return buildCommands(deps).map((command) => command.name);
}

function usage(commands: readonly Command[]): string {
  return [
    'usage: pnpm run pipeline <command> [--state <ST,ST|all>] [--dry-run] [--plan-out <path>]',
    'commands:',
    ...commands.map((command) =>
      command.name === 'templates'
        ? `  ${command.usage}\n  ${TEMPLATES_CHECK_USAGE}`
        : command.description === undefined
          ? `  ${command.usage}`
          : `  ${command.usage}\n      ${command.description}`,
    ),
  ].join('\n');
}

function printDryRunCounts(bucket: DataBucket): void {
  for (const [prefix, count] of [...bucket.dryRunCounts()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    console.log(
      `dry run ${prefix}/: ${String(count.objects)} objects, ${String(count.bytes)} bytes`,
    );
  }
}

/** Removes every `--<name>` word, which takes no value; null when it is given more than once. */
function takeSwitch(argv: readonly string[], name: string): { argv: string[]; on: boolean } | null {
  const word = `--${name}`;
  const rest = argv.filter((arg) => arg !== word);
  const count = argv.length - rest.length;
  return count > 1 ? null : { argv: rest, on: count === 1 };
}

/**
 * `templates --check`: every file of the template folder validated with its registered module,
 * one `templates.check` line each; no environment, no bucket and no fetch. Exit 1 when any failed.
 */
async function templatesCheck(deps: CliDeps): Promise<number> {
  const log = deps.makeLogger('info');
  const lines = await checkTemplates(deps.templates);
  for (const line of lines) {
    const fields = {
      state: line.state,
      ok: line.ok,
      errorCount: line.errors.length,
      paths: line.errors.slice(0, CHECK_PATHS).map((error) => error.path),
    };
    if (line.ok) {
      log.info('templates.check', fields);
    } else {
      log.warn('templates.check', fields);
    }
  }
  return lines.every((line) => line.ok) ? 0 : 1;
}

/**
 * For `filings replay`, takes its `--state <value>` (or `--state=<value>`) out of `argv`, so the
 * command checks the code itself; null when it is given twice or has no value.
 */
function takeReplayState(argv: readonly string[]): { argv: string[]; state: string | null } | null {
  if (argv[0] !== 'filings' || argv[1] !== 'replay') {
    return { argv: [...argv], state: null };
  }
  const rest: string[] = [];
  let state: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    let value: string | undefined;
    if (arg === '--state') {
      value = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--state=')) {
      value = arg.slice('--state='.length);
    } else {
      rest.push(arg);
      continue;
    }
    if (value === undefined || value === '' || value.startsWith('--') || state !== null) {
      return null;
    }
    state = value;
  }
  return { argv: rest, state };
}

export type CommandContext = {
  readonly ctx: RunContext;
  readonly env: PipelineEnv;
  readonly log: Logger;
  readonly bucket: DataBucket;
  readonly fetcher: PipelineFetcher | null;
  readonly started: Date;
};

/**
 * The run context a command runs in: the environment, the home bucket, the fetcher when the
 * command makes requests (every request then goes through PIPE-fetch) and the run's clock.
 * Throws EnvError when the environment is invalid.
 */
export async function commandContext(
  deps: CliDeps,
  opts: { readonly dryRun: boolean; readonly fetcher: boolean },
): Promise<CommandContext> {
  const env = deps.loadEnv(deps.makeLogger('info'));
  const log = deps.makeLogger(env.LOG_LEVEL);
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: opts.dryRun, log });
  const fetcher = opts.fetcher ? await deps.makeFetcher(env, bucket, log) : null;
  const started = new Date();
  const ctx = createRunContext({ env, now: started, bucket, fetcher: fetcher ?? NO_FETCHER, log });
  return { ctx, env, log, bucket, fetcher, started };
}

/** Runs one command and returns its exit code: 0 done, 1 failed, 2 usage or environment. */
export async function main(
  argv: readonly string[],
  deps: CliDeps = defaultCliDeps(),
): Promise<number> {
  const commands = buildCommands(deps);
  // A broken data file stops every command, help included, with every problem listed.
  try {
    await deps.validateDataFiles();
  } catch (error) {
    if (error instanceof DataFileError) {
      for (const problem of error.problems) {
        console.error(problem);
      }
      return 1;
    }
    throw error;
  }
  if (argv[0] === RECORDS_INTAKE && !argv.includes('--help')) {
    return recordsIntakeMain(argv.slice(1), deps);
  }
  const local = recordsLocalBeforeParse(argv);
  if (local === 2) {
    return local;
  }
  const localTools = recordsLocalToolsBeforeParse(local);
  if (localTools === 2) {
    return localTools;
  }
  const minutesWords = recordsMinutesBeforeParse(localTools);
  if (minutesWords === 2) {
    return minutesWords;
  }
  const expanded = recordsStatesBeforeParse(minutesWords, deps.makeLogger('info'));
  if (expanded === 1 || expanded === 2) {
    return expanded;
  }
  const help = takeSwitch(expanded, 'help');
  const check = help === null ? null : takeSwitch(help.argv, 'check');
  const due = check === null ? null : takeSwitch(check.argv, DUE);
  const json = due === null ? null : takeSwitch(due.argv, JSON_SWITCH);
  const weekly = json === null ? null : takeSwitch(json.argv, WEEKLY);
  const recoverForms = weekly === null ? null : takeSwitch(weekly.argv, RECOVER_FORMS);
  const saveFixture = recoverForms === null ? null : takeSwitch(recoverForms.argv, SAVE_FIXTURE);
  const linkOnly =
    saveFixture === null ? null : takeSwitch(saveFixture.argv, ALLOW_LINK_ONLY_FORMS);
  const archive = linkOnly === null ? null : takeSwitch(linkOnly.argv, FROM_ARCHIVE);
  const publish = archive === null ? null : takeSwitch(archive.argv, PUBLISH);
  const backfill = publish === null ? null : takeSwitch(publish.argv, BACKFILL);
  const spendingOnly = backfill === null ? null : takeSwitch(backfill.argv, SPENDING_ONLY);
  const resume = spendingOnly === null ? null : takeSwitch(spendingOnly.argv, RESUME);
  const merge = resume === null ? null : takeSwitch(resume.argv, MERGE);
  const fetchSwitch = merge === null ? null : takeSwitch(merge.argv, FETCH_SWITCH);
  const noPublish = fetchSwitch === null ? null : takeSwitch(fetchSwitch.argv, NO_PUBLISH);
  const openWindowAlarmSwitch =
    noPublish === null ? null : takeSwitch(noPublish.argv, OPEN_WINDOW_ALARM);
  const hourlySwitch =
    openWindowAlarmSwitch === null ? null : takeSwitch(openWindowAlarmSwitch.argv, HOURLY);
  const ifChangedSwitch = hourlySwitch === null ? null : takeSwitch(hourlySwitch.argv, IF_CHANGED);
  const fromRegister =
    ifChangedSwitch === null ? null : takeSwitch(ifChangedSwitch.argv, FROM_REGISTER);
  const todaySwitch = fromRegister === null ? null : takeSwitch(fromRegister.argv, TODAY);
  const dailySwitch = todaySwitch === null ? null : takeSwitch(todaySwitch.argv, DAILY);
  const checksOnlySwitch = dailySwitch === null ? null : takeSwitch(dailySwitch.argv, CHECKS_ONLY);
  const draftSwitch = checksOnlySwitch === null ? null : takeSwitch(checksOnlySwitch.argv, DRAFT);
  const labelsPlanSwitch = draftSwitch === null ? null : takeSwitch(draftSwitch.argv, LABELS_PLAN);
  const urgentSwitch = labelsPlanSwitch === null ? null : takeSwitch(labelsPlanSwitch.argv, URGENT);
  const incrementsSwitch =
    urgentSwitch === null ? null : takeSwitch(urgentSwitch.argv, CATEGORY_SWITCHES.increments);
  const bulkSwitch =
    incrementsSwitch === null ? null : takeSwitch(incrementsSwitch.argv, CATEGORY_SWITCHES.bulk);
  const buildSwitch =
    bulkSwitch === null ? null : takeSwitch(bulkSwitch.argv, CATEGORY_SWITCHES.build);
  const ownSpendingSwitch =
    buildSwitch === null ? null : takeSwitch(buildSwitch.argv, OWN_SPENDING);
  const ownSpendingOnlySwitch =
    ownSpendingSwitch === null ? null : takeSwitch(ownSpendingSwitch.argv, OWN_SPENDING_ONLY);
  const chartersOnly =
    ownSpendingOnlySwitch === null ? null : takeSwitch(ownSpendingOnlySwitch.argv, CHARTERS_ONLY);
  const noticesSwitch = chartersOnly === null ? null : takeSwitch(chartersOnly.argv, NOTICES);
  const summarySwitch =
    noticesSwitch === null ? null : takeSwitch(noticesSwitch.argv, SUMMARY_SWITCH);
  const fromBucketSwitch =
    summarySwitch === null ? null : takeSwitch(summarySwitch.argv, FROM_BUCKET);
  const requireInputSwitch =
    fromBucketSwitch === null ? null : takeSwitch(fromBucketSwitch.argv, REQUIRE_INPUT);
  const artifactAll =
    requireInputSwitch === null ? null : takeSwitch(requireInputSwitch.argv, ARTIFACT_ALL);
  const packAll = artifactAll === null ? null : takeSwitch(artifactAll.argv, PACK_ALL);
  const forceSwitch = packAll === null ? null : takeSwitch(packAll.argv, FORCE);
  const verifySwitch = forceSwitch === null ? null : takeSwitch(forceSwitch.argv, VERIFY);
  const reconcileSwitch = verifySwitch === null ? null : takeSwitch(verifySwitch.argv, RECONCILE);
  const unfinishedOnlySwitch =
    reconcileSwitch === null ? null : takeSwitch(reconcileSwitch.argv, UNFINISHED_ONLY);
  const executeSwitch =
    unfinishedOnlySwitch === null ? null : takeSwitch(unfinishedOnlySwitch.argv, 'execute');
  const discoveredSwitch =
    executeSwitch === null ? null : takeSwitch(executeSwitch.argv, 'discovered');
  const countyDocsSwitch =
    discoveredSwitch === null ? null : takeSwitch(discoveredSwitch.argv, 'county-docs');
  const vacancyRssSwitch =
    countyDocsSwitch === null ? null : takeSwitch(countyDocsSwitch.argv, 'vacancy-rss');
  const probeSwitch = vacancyRssSwitch === null ? null : takeSwitch(vacancyRssSwitch.argv, 'probe');
  const replayState = probeSwitch === null ? null : takeReplayState(probeSwitch.argv);
  if (
    help === null ||
    check === null ||
    due === null ||
    json === null ||
    weekly === null ||
    recoverForms === null ||
    saveFixture === null ||
    linkOnly === null ||
    archive === null ||
    publish === null ||
    backfill === null ||
    spendingOnly === null ||
    resume === null ||
    merge === null ||
    fetchSwitch === null ||
    noPublish === null ||
    openWindowAlarmSwitch === null ||
    hourlySwitch === null ||
    ifChangedSwitch === null ||
    fromRegister === null ||
    todaySwitch === null ||
    dailySwitch === null ||
    checksOnlySwitch === null ||
    draftSwitch === null ||
    labelsPlanSwitch === null ||
    urgentSwitch === null ||
    incrementsSwitch === null ||
    bulkSwitch === null ||
    buildSwitch === null ||
    ownSpendingSwitch === null ||
    ownSpendingOnlySwitch === null ||
    chartersOnly === null ||
    noticesSwitch === null ||
    summarySwitch === null ||
    fromBucketSwitch === null ||
    requireInputSwitch === null ||
    artifactAll === null ||
    packAll === null ||
    forceSwitch === null ||
    verifySwitch === null ||
    reconcileSwitch === null ||
    unfinishedOnlySwitch === null ||
    executeSwitch === null ||
    discoveredSwitch === null ||
    countyDocsSwitch === null ||
    vacancyRssSwitch === null ||
    probeSwitch === null ||
    replayState === null
  ) {
    console.error(usage(commands));
    return 2;
  }
  if (help.on) {
    console.log(usage(commands));
    return 0;
  }
  let args: ParsedArgs;
  try {
    const localScope = takeLocalMoneyScope(replayState.argv);
    args = parseArgs(localScope.argv);
    if (localScope.scope !== null) {
      if (args.states !== null) {
        throw new UsageError('--state is given twice');
      }
      args = { ...args, states: [localScope.scope] };
    }
    if (replayState.state !== null) {
      // `filings replay` reads its one `--state` itself (any two-letter archive folder).
      args = { ...args, flags: new Map([...args.flags, ['state', replayState.state]]) };
    }
    if (due.on) {
      // `--due` takes no value; the crawl reads it as the flag `due` with the switch's value.
      if (args.flags.has(DUE)) {
        throw new UsageError('--due is given twice');
      }
      args = { ...args, flags: new Map([...args.flags, [DUE, SWITCH_ON]]) };
    }
    // `--json` takes no value, so it is taken out before parsing and handed on as a flag.
    if (json.on) {
      args = { ...args, flags: new Map([...args.flags, [JSON_SWITCH, 'on']]) };
    }
    // `--weekly`, `--save-fixture` and `--allow-link-only-forms` take no value either; their
    // commands read them as flags.
    for (const [on, name] of [
      [weekly.on, WEEKLY],
      [recoverForms.on, RECOVER_FORMS],
      [saveFixture.on, SAVE_FIXTURE],
      [linkOnly.on, ALLOW_LINK_ONLY_FORMS],
      [archive.on, FROM_ARCHIVE],
      [publish.on, PUBLISH],
      [backfill.on, BACKFILL],
      [spendingOnly.on, SPENDING_ONLY],
      [resume.on, RESUME],
      [merge.on, MERGE],
      [fetchSwitch.on, FETCH_SWITCH],
      [noPublish.on, NO_PUBLISH],
      [openWindowAlarmSwitch.on, OPEN_WINDOW_ALARM],
      [hourlySwitch.on, HOURLY],
      [ifChangedSwitch.on, IF_CHANGED],
      [fromRegister.on, FROM_REGISTER],
      [todaySwitch.on, TODAY],
      [dailySwitch.on, DAILY],
      [checksOnlySwitch.on, CHECKS_ONLY],
      [draftSwitch.on, DRAFT],
      [labelsPlanSwitch.on, LABELS_PLAN],
      [urgentSwitch.on, URGENT],
      [incrementsSwitch.on, CATEGORY_SWITCHES.increments],
      [bulkSwitch.on, CATEGORY_SWITCHES.bulk],
      [buildSwitch.on, CATEGORY_SWITCHES.build],
      [ownSpendingSwitch.on, OWN_SPENDING],
      [ownSpendingOnlySwitch.on, OWN_SPENDING_ONLY],
      [chartersOnly.on, CHARTERS_ONLY],
      [noticesSwitch.on, NOTICES],
      [summarySwitch.on, SUMMARY_SWITCH],
      [fromBucketSwitch.on, FROM_BUCKET],
      [requireInputSwitch.on, REQUIRE_INPUT],
      [artifactAll.on, ARTIFACT_ALL],
      [packAll.on, PACK_ALL],
      [forceSwitch.on, FORCE],
      [verifySwitch.on, VERIFY],
      [reconcileSwitch.on, RECONCILE],
      [unfinishedOnlySwitch.on, UNFINISHED_ONLY],
      [executeSwitch.on, 'execute'],
      [discoveredSwitch.on, 'discovered'],
      [countyDocsSwitch.on, 'county-docs'],
      [vacancyRssSwitch.on, 'vacancy-rss'],
      [probeSwitch.on, 'probe'],
    ] as const) {
      if (on) {
        if (args.flags.has(name)) {
          throw new UsageError(`--${name} is given twice`);
        }
        args = { ...args, flags: new Map([...args.flags, [name, SWITCH_ON]]) };
      }
    }
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      console.error(usage(commands));
      return 2;
    }
    throw error;
  }
  const name = args.command.join(' ');
  if (
    check.on &&
    (name === FRESHNESS ||
      name === RECORDS_AUDIT ||
      name === LOCAL_CYCLES ||
      name === MONEY_CATEGORIES)
  ) {
    // `freshness --check`, `records-audit --check`, `local-cycles --check` and
    // `money-categories --check` read the switch as their flag `check`.
    args = { ...args, flags: new Map([...args.flags, [CHECK, SWITCH_ON]]) };
  } else if (check.on) {
    if (name !== 'templates' || args.states !== null || args.dryRun || args.flags.size > 0) {
      console.error(`usage: pnpm run pipeline ${TEMPLATES_CHECK_USAGE}`);
      return 2;
    }
    return templatesCheck(deps);
  }
  const command = commands.find((entry) => entry.name === name);
  if (command === undefined) {
    console.error(usage(commands));
    return 2;
  }
  if (args.flags.has(PART) && !PART_COMMANDS.has(name)) {
    console.error(`--part is an option of base, results, spike-labels and spike-donors only`);
    console.error(`usage: pnpm run pipeline ${command.usage}`);
    return 2;
  }
  if (command.runWithoutEnv !== undefined) {
    return command.runWithoutEnv(args);
  }
  if (command.beforeEnv !== undefined) {
    const early = await command.beforeEnv(args);
    if (early !== null) {
      return early;
    }
  }

  if (command.dryOnly === true) {
    args = { ...args, dryRun: true };
  }
  let made: CommandContext;
  try {
    made = await commandContext(deps, {
      dryRun: args.dryRun,
      fetcher: command.needsFetcher(args),
    });
  } catch (error) {
    if (error instanceof EnvError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  }
  const { ctx, env, log, bucket, fetcher, started } = made;
  log.info('cli.start', { command: name, runId: ctx.runId, dryRun: args.dryRun });
  // PIPE-run-records: every run but a dry run leaves one record, written after the command
  // returns or throws; writing it never changes the exit code.
  resetRunCounts();
  let exitCode = 1;
  let thrown: { error: unknown } | null = null;
  try {
    exitCode = await command.run(ctx, args, fetcher);
  } catch (error) {
    thrown = { error };
    throw error;
  } finally {
    if (!args.dryRun && command.leavesNoRecord?.(args) !== true) {
      await writeRunRecord(
        ctx,
        buildRunRecord({
          runId: ctx.runId,
          env,
          command: name,
          args,
          startedAt: started,
          finishedAt: new Date(),
          exitCode,
          thrown,
          counts: runCounts(),
          gitSha: checkoutSha(),
        }),
      );
    }
    // An open browser never keeps the process alive, and a failure to close never replaces the
    // command's own result.
    if (fetcher !== null) {
      try {
        await fetcher.close();
      } catch (error) {
        log.warn('fetch.close_failed', { error: error instanceof Error ? error.name : 'Error' });
      }
    }
  }
  log.info('cli.done', {
    command: name,
    runId: ctx.runId,
    durationMs: Date.now() - started.getTime(),
    exitCode,
  });
  if (args.dryRun) {
    printDryRunCounts(bucket);
  }
  return exitCode;
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    // The error's class and message only: never a stack, which can carry values.
    const name = error instanceof Error ? error.name : 'Error';
    const reason = error instanceof Error ? error.message : 'unknown error';
    console.error(`${name}: ${reason}`);
    process.exitCode = 1;
  }
}
