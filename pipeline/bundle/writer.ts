// Stage 10, the bundle writer (PIPE-bundle-writer): files, ATTRIBUTION.md and coverage, then the
// manifest, then the pointers, then the carried filing sources in published.json. Nothing is
// written on any stop.
import { loadFormsLibrary } from '../stages/s12-forms.ts';
import { distributableForms } from '../forms/publication.ts';
import { adviseOnShrink, currentLoads, isWithholdable } from './load-status.ts';
import type { WithholdableFile } from './load-status.ts';
import { spawn } from 'node:child_process';
import {
  BDistrictFallbackSchema,
  BCampaignLinkSchema,
  BCommitteeMembershipSchema,
  BContactPointSchema,
  BDistrictRegistrationSchema,
  BDistrictSchema,
  BElectionSchema,
  BElectorContestSchema,
  BFinanceReportDeadlineSchema,
  BFilingSchema,
  BFilingTrackSchema,
  BFormSchema,
  BGivenNameAliasSchema,
  BJurisdictionSchema,
  BLegislativeCommitteeSchema,
  BOfficePayYearSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPartySchema,
  BPersonAliasSchema,
  BPersonMergeSchema,
  BPersonSchema,
  BPowerPhrasesSchema,
  BResultSchema,
  BSearchSynonymSchema,
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  BFieldReportResolutionSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  COUNTY_SITE_REVISION,
  FILE_FIRST_REVISION,
  looksPersonal,
  partBehindCheck,
  personalHits,
} from '@citizenrun/shared';
import type {
  BElectorContest,
  BFieldReportResolution,
  BGeometry,
  BPerson,
  BResult,
  BZipCentroid,
  BundleManifest,
  BundlePointer,
} from '@citizenrun/shared';
import { rulesFor as registeredRules } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import {
  activeBundleWithholds,
  loadBundleWithholds,
  loadPrecinctMaps,
  loadPrecinctRollout,
  loadSources,
} from '../lib/data-files.ts';
import type { BundleWithhold, PartiesFile } from '../lib/data-files.ts';
import type { PartyAliases } from '../lib/party.ts';
import { FILING_ADAPTERS } from '../filings/adapters/index.ts';
import { filterContactPoints } from '../contacts/filter.ts';
import { readPublished, rowsSha256, writePublished } from '../filings/state-files.ts';
import type { PublishedFile } from '../filings/state-files.ts';
import { repoRoot } from '../lib/paths.ts';
import { runStage as runnerRunStage } from '../lib/runner.ts';
import type { RunContext, StageId, StageMeta, StageModule, StageResult } from '../lib/runner.ts';
import { keepRegisteredSlugs, loadSlugRegistry } from '../lib/slug.ts';
import { LISTING_DATASET } from '../sources/census-gus.ts';
import { s01Base } from '../stages/s01-base.ts';
import { s02Coops } from '../stages/s02-coops.ts';
import { s02Known } from '../stages/s02-known.ts';
import { s03Templates } from '../stages/s03-templates.ts';
import { s04Expand } from '../stages/s04-expand.ts';
import { s05Deadlines } from '../stages/s05-deadlines.ts';
import { s07Money } from '../stages/s07-money.ts';
import { s07Registration } from '../stages/s07-registration.ts';
import { s07Results } from '../stages/s07-results.ts';
import { s09People } from '../stages/s09-people.ts';
import { extractBaselineHoldersByState, writeHolderBaseline } from '../stages/derive/baseline.ts';
import { s10Derive } from '../stages/s10-derive.ts';
import { s11Lean } from '../stages/s11-lean.ts';
import { loadReferenceIds } from '../stages/shared/reference.ts';
import { rulesFixtureInfo } from '../stages/shared/rules-fixtures.ts';
import { defaultTemplatesDir, listTemplateFiles } from '../templates/load.ts';
import {
  FULL_FILES,
  combineRows,
  createBundleAssembler,
  emptyRows,
  partyKeys,
  partyRows,
  statePartyLabels,
} from './assemble.ts';
import type {
  AssembledRows,
  AssembledState,
  DatedPartyLabel,
  FullFileName,
  OriginIndex,
} from './assemble.ts';
import { renderBundleAttribution, usedHosts, usedRegisterDatasets } from './attribution.ts';
import {
  clashFields,
  clashesToLeaveOut,
  copyStage1Checks,
  failureCounts,
  integrityCheck,
  manifestCheck,
  personalDataCheck,
  precinctRampCheck,
  updateSlugRegistries,
} from './checks.ts';
import type { CheckResult, ManifestCheck } from './checks.ts';
import { withCountySites } from './county-sites.ts';
import { withNoDates } from './no-date.ts';
import {
  CoverageStatsSchema,
  coverageStats,
  bundleWindows,
  extractStateRowCoverage,
  loadFilingCoverageInputs,
  conflictCounts,
  recordsAsOf,
} from './coverage.ts';
import type { StateRowCoverage } from './coverage.ts';
import {
  doublePeople,
  doublePeopleManifestCheck,
  doublePeopleSummary,
  parseSameSeatFromDetail,
} from './double-people.ts';
import type { DoublePeople } from './double-people.ts';
import {
  checkGenerationCompatibility,
  freezeCutoffManifest,
  writeCutoffManifest,
} from './cutoff-manifest.ts';
import type { StateCutoffInput } from './cutoff-manifest.ts';
import {
  emptyEditionGuardState,
  evaluateEditionPromotion,
  readEditionGuardState,
  writeEditionGuardState,
} from './late-arrival.ts';
import {
  acceptedFullVersion,
  applyAdditiveFallbacks,
  applyStateFallbacks,
  evaluateFallbackPolicy,
  hasFallbacks,
  MAX_CONSECUTIVE_FALLBACK_DAYS,
  partAges,
  readAcceptedEdition,
  noteUnseated,
  readFallbackHistory,
  settledHistory,
  soundAcceptedRows,
  unseatedOfState,
  writeFallbackHistory,
} from './fallback.ts';
import type { AcceptedEdition, StateFallbackHistory, StateTableName } from './fallback.ts';
import { isOfMap, restoreHeldMaps } from './held-maps.ts';
import type { HeldPrecinctMap } from './held-maps.ts';
import { revisionWritesFilings } from './filings-bundle.ts';
import { filingAdapterCoverage, readStateFilings } from './filings-inputs.ts';
import type { CarriedSource } from './filings-inputs.ts';
import { encodeFileAsync } from './files.ts';
import { incompleteSources } from './incomplete-sources.ts';
import { fullArtifactKeys, writeArtifact } from './promote-artifact.ts';
import { calendarSnapshots, staleCalendar } from './stage-plan.ts';
import type { NoticeRow } from '../extract/stage6-files.ts';
import { readFieldReportState } from '../extract/field-reports.ts';
import type { DirectoryFunnelRow } from './directory-funnel.ts';
import type { BoundarySource } from '../lib/data-files.ts';
import {
  baseStates,
  mergeRecordActivityScopes,
  readBlockedHostsByState,
  readBundleNationalTables,
  readBundleStaticInputs,
  readNation,
  readOneState,
  readRecordActivityScope,
} from './inputs.ts';
import type {
  AssetRow,
  BundleInputs,
  NationInputs,
  StageFailure,
  StageFileHeld,
  StateInputs,
} from './inputs.ts';
import {
  applyDeadlineNotices,
  applyPlausibility,
  applyPrecinctRamp,
  countOneKnownSeatMultiHolderOffices,
  deriveFitsDayJob,
  directoryReaderAlarmChecks,
  emitBundleDirectoryFunnelLogs,
  freshenRows,
  mergeFacts,
  mergedValueOf,
  previousPrecincts,
  previousStateHolderCounts,
  splitFieldReportMerge,
  stateHolderDropAlarmChecks,
  summarizeBundleDirectoryFunnel,
} from './merge.ts';
import { RECORD_ACTIVITY_ON } from './record-activity.ts';
import { BundleSpillStore } from './spill.ts';
import type { PreviousPrecincts } from './merge.ts';
import {
  detectUnexplainedHolderDropFallbacks,
  type PreviousStateHolderCountsResult,
} from './directory-funnel.ts';
import { resolutionRows } from './field-report-resolutions.ts';
import {
  buildPersonMerges,
  combinePersonMergeCandidates,
  personMergesCheck,
} from './person-merges.ts';
import type { PersonMergeCandidate } from './person-merges.ts';
import { checkoutGitSha, readLoader, versionStamp } from './publish.ts';
import {
  goneWith,
  holdInvalidStateRows,
  rowCounts,
  schemaRule,
  settleDropped,
  settleScopes,
  withoutOffices,
} from './row-hold.ts';
import type { DroppedKeys, DroppedRowRef, HeldRow, HeldScope } from './row-hold.ts';
import { addCuts, rowCutsCheck } from './row-repair.ts';
import type { RowCuts } from './row-repair.ts';
import { soundRows } from './row-values.ts';
import { checkWriterRevisionParity, evaluateReplacementFile } from './replacement-guard.ts';
import type { ReplacementFileName, ReplacementReadiness } from './replacement-guard.ts';

export { versionStamp } from './publish.ts';

export type BundleDeps = {
  /** default: `pnpm --filter @citizenrun/rules test` in the repository root; exit code only, output not logged */
  readonly runRulesFixtures: (root: string) => Promise<{ passed: boolean; detail: string }>;
  /** default: `git rev-parse HEAD`, 40 hex or throw */
  readonly gitSha: (root: string) => Promise<string>;
  readonly runStage: (
    ctx: RunContext,
    stage: StageModule,
    state: string,
    dryRun: boolean,
  ) => Promise<{ readonly failedChecks: readonly string[] }>;
  readonly stages: {
    readonly s03: StageModule;
    readonly s04: StageModule;
    readonly s05: StageModule;
    /** PIPE-derived, run after stages 3 to 5 of each state (D-945); a writer without it derives nothing. */
    readonly s10?: StageModule;
  };
  /** states with a data/templates/<st>.yaml file */
  readonly templateStates: () => Promise<readonly string[]>;
  readonly rulesFor: (state: string) => StateRules | null;
  /** BUNDLE_SCHEMA_REVISION; tests change it */
  readonly writerRevision: number;
  /** The registered filing adapters, for the coverage's `filing_adapter`; default FILING_ADAPTERS. */
  readonly filingAdapters?: readonly { readonly id: string; readonly state: string }[];
  /** Committed bundle file withholds; default reads `data/bundle-withholds.yaml`. */
  readonly withholds?: () => Promise<readonly BundleWithhold[]>;
  /** Wall clock for validating worker load status freshness; default `() => new Date()`. */
  readonly clock?: () => Date;
  /** Optional provider of candidate person merge pairs evaluated by the proof gate. */
  readonly personMerges?: () => Promise<readonly PersonMergeCandidate[]>;
};

export type BundleRunResult =
  | {
      readonly status: 'published';
      readonly fullVersion: string | null;
      readonly geometryVersion: string | null;
    }
  | { readonly status: 'unchanged' }
  | {
      readonly status: 'stopped';
      readonly reason:
        | 'rules_fixtures'
        | 'loader_missing'
        | 'loader_too_old'
        | 'checks_failed'
        | 'form_asset_missing';
      readonly failed: readonly string[];
    };

const GZIP_TYPE = 'application/gzip';
const MARKDOWN_TYPE = 'text/markdown; charset=utf-8';
const ATTRIBUTION_FILE = 'ATTRIBUTION.md';
const MANIFEST_FILE = 'manifest.json';

const FILE_SCHEMAS: Readonly<Record<FullFileName, z.ZodType>> = {
  jurisdictions: BJurisdictionSchema,
  districts: BDistrictSchema,
  district_fallbacks: BDistrictFallbackSchema,
  offices: BOfficeSchema,
  office_powers: BOfficePowerSchema,
  elections: BElectionSchema,
  filing_tracks: BFilingTrackSchema,
  people: BPersonSchema,
  person_aliases: BPersonAliasSchema,
  officeholders: BOfficeholderSchema,
  given_name_aliases: BGivenNameAliasSchema,
  results: BResultSchema,
  power_phrases: BPowerPhrasesSchema,
  search_synonyms: BSearchSynonymSchema,
  forms: BFormSchema,
};

const RESULTS_WITHOUT_OFFICE = 'results_without_office';
/** The writer's count of the party keys a state's rows name that have no sourced name (B-parties). */
const PARTY_NAME_MISSING = 'party_name_missing';
/** A register with no entry: the parties file is then built from the printed labels alone. */
const NO_PARTIES = { aliases: {}, nonpartisan: [], names: {} } as const;

/**
 * A state's results kept for this bundle (PIPE-bundle-writer): only those whose office is
 * in the bundle's offices, each with `election_key` its own key when the bundle has that election
 * and null otherwise. `dropped` counts the rest.
 */
export function keepResults(
  results: readonly BResult[],
  rows: Pick<AssembledRows, 'offices' | 'elections'>,
): { results: BResult[]; dropped: number } {
  const offices = new Set(rows.offices.map((office) => office.slug));
  const elections = new Set(rows.elections.map((election) => election.source_key));
  const kept: BResult[] = [];
  for (const result of results) {
    if (!offices.has(result.office_key)) continue;
    kept.push({
      ...result,
      election_key: elections.has(result.source_key) ? result.source_key : null,
    });
  }
  return { results: kept, dropped: results.length - kept.length };
}

/**
 * The elector contests kept for this bundle (B-elector_contests): only those whose office is in
 * the bundle's offices, each with `election_key` kept when the bundle has that election and null
 * otherwise (a past year's contests outlive its election rows). `dropped` counts the rest.
 */
export function keepElectorContests(
  contests: readonly BElectorContest[],
  rows: Pick<AssembledRows, 'offices' | 'elections'>,
): { contests: BElectorContest[]; dropped: number } {
  const offices = new Set(rows.offices.map((office) => office.slug));
  const elections = new Set(rows.elections.map((election) => election.source_key));
  const kept: BElectorContest[] = [];
  for (const contest of contests) {
    if (!offices.has(contest.office_key)) continue;
    kept.push(
      contest.election_key !== null && !elections.has(contest.election_key)
        ? { ...contest, election_key: null }
        : contest,
    );
  }
  return { contests: kept, dropped: contests.length - kept.length };
}

/** The check `elector_contests_personal_data`: no candidate name of a contest looks personal (D-084). */
function electorContestsPersonalCheck(contests: readonly BElectorContest[]): CheckResult {
  const matches = contests
    .filter((contest) => personalHits('elector_contests', contest).length > 0)
    .map((contest) => contest.source_key);
  return {
    name: 'elector_contests_personal_data',
    passed: matches.length === 0,
    detail: matches.length === 0 ? 'none' : matches.slice(0, 20).join(' ').slice(0, 2000),
    ...(matches.length === 0 ? {} : { failures: { elector_contests: matches.length } }),
  };
}

/** The nation's stage 1 check `geometry_valid:US`, as copyStage1Checks writes a state's. */
function nationGeometryCheck(inputs: BundleInputs): CheckResult | null {
  const nation = inputs.nation ?? null;
  if (nation === null) return null;
  const { meta, failure } = nation.base;
  const failing =
    failure !== null && failure.finishedAt > meta.finished_at
      ? failure.failedChecks
      : meta.checks.filter((check) => !check.passed).map((check) => check.name);
  const bad = failing.some(
    (name) => name === 'geometry_valid' || name.startsWith('geometry_valid:'),
  );
  return {
    name: `geometry_valid:${nation.state}`,
    passed: !bad,
    detail: bad ? 'the newest stage 1 run failed geometry_valid' : 'passed',
    ...(bad ? { failures: { stage1_runs: 1 } } : {}),
  };
}

/** The non-blocking check `results_without_office`: the count per state with a stage 7 output. */
function resultsWithoutOfficeCheck(counts: ReadonlyMap<string, number>): ManifestCheck {
  const detail = [...counts.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([state, n]) => `${state}=${String(n)}`)
    .join(' ');
  return { name: RESULTS_WITHOUT_OFFICE, passed: true, detail: detail === '' ? 'none' : detail };
}

const TRACK_ACT_ON = [
  'opens_on',
  'closes_on',
  'closes_time',
  'petition_opens',
  'petition_due',
  'fee_cents',
  'signatures',
  'where_to_file',
] as const;
const OFFICE_ACT_ON = [
  'pay_annual_cents',
  'pay_amount_cents',
  'filing_fee_cents',
  'signatures_required',
  'where_to_file',
] as const;

function hasHighCodeUnit(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) >= 0xd800) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  if (a === b) return 0;
  if (!hasHighCodeUnit(a) && !hasHighCodeUnit(b)) {
    return a < b ? -1 : 1;
  }
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The default `runStage`: the runner with run semantics, the failed blocking checks returned. */
export async function runStageForBundle(
  ctx: RunContext,
  stage: StageModule,
  state: string,
  dryRun: boolean,
): Promise<{ readonly failedChecks: readonly string[] }> {
  const seen: { result: StageResult | null; threw: boolean } = { result: null, threw: false };
  const wrapped: StageModule = {
    id: stage.id,
    milestone: stage.milestone,
    blockingChecks: stage.blockingChecks,
    states: (c) => stage.states(c),
    async run(c, st, opts) {
      try {
        seen.result = await stage.run(c, st, opts);
        return seen.result;
      } catch (error) {
        seen.threw = true;
        throw error;
      }
    },
  };
  await runnerRunStage(wrapped, ctx, [state], { dryRun });
  if (seen.threw) return { failedChecks: ['stage_error'] };
  const checks = seen.result?.checks ?? [];
  return {
    failedChecks: checks
      .filter(
        (check) =>
          !check.passed &&
          stage.blockingChecks.some(
            (name) => check.name === name || check.name.startsWith(`${name}:`),
          ),
      )
      .map((check) => check.name),
  };
}

/** The repository's default deps: the registered rules, the three stages and the real commands. */
export function defaultBundleDeps(): BundleDeps {
  return {
    runRulesFixtures: (root) =>
      new Promise((resolve) => {
        const child = spawn('pnpm', ['--filter', '@citizenrun/rules', 'test'], {
          cwd: root,
          stdio: 'ignore',
        });
        child.on('error', () => {
          resolve({ passed: false, detail: 'the rules tests did not start' });
        });
        child.on('exit', (code) => {
          resolve({ passed: code === 0, detail: `exit=${String(code)}` });
        });
      }),
    gitSha: (root) => {
      const sha = checkoutGitSha(root);
      if (sha === null) {
        return Promise.reject(new Error('git rev-parse HEAD gave no commit'));
      }
      return Promise.resolve(sha);
    },
    runStage: runStageForBundle,
    stages: { s03: s03Templates, s04: s04Expand, s05: s05Deadlines, s10: s10Derive },
    templateStates: async () =>
      (await listTemplateFiles(defaultTemplatesDir())).map((file) => file.state),
    rulesFor: registeredRules,
    writerRevision: BUNDLE_SCHEMA_REVISION,
    withholds: () => loadBundleWithholds(),
  };
}

/** The manifest the pointer of `kind` names; null when the pointer or it is absent or invalid. */
async function currentManifest(
  ctx: RunContext,
  kind: 'full' | 'geometry',
): Promise<BundleManifest | null> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer(kind), BundlePointerSchema);
  if (pointer === null) return null;
  try {
    return await ctx.bucket.getJson(pointer.manifest, BundleManifestSchema);
  } catch {
    return null;
  }
}

/** Reads each state's prior `double_people:<ST>` manifest check and `sameSeat` count from the accepted edition. */
async function previousDoublePeople(
  ctx: Pick<RunContext, 'bucket'>,
  acceptedLoads: Awaited<ReturnType<typeof currentLoads>>,
): Promise<{
  readonly sameSeat: ReadonlyMap<string, number>;
  readonly checks: ReadonlyMap<string, ManifestCheck>;
}> {
  const sameSeat = new Map<string, number>();
  const checks = new Map<string, ManifestCheck>();
  const version = acceptedFullVersion(acceptedLoads);
  if (version === null) return { sameSeat, checks };
  let manifest: BundleManifest | null = null;
  try {
    manifest = await ctx.bucket.getJson(
      bucketKeys.bundleFile(version, MANIFEST_FILE),
      BundleManifestSchema,
    );
  } catch {
    return { sameSeat, checks };
  }
  if (manifest === null) return { sameSeat, checks };
  for (const check of manifest.checks) {
    if (!check.name.startsWith('double_people:')) continue;
    const state = check.name.slice('double_people:'.length);
    if (state === '') continue;
    checks.set(state, check);
    const count = parseSameSeatFromDetail(check.detail);
    if (count !== null) sameSeat.set(state, count);
  }
  return { sameSeat, checks };
}

/** The geometry manifest a full bundle names; the writer published or read it in this run. */
async function geometryManifest(ctx: RunContext, version: string | null): Promise<BundleManifest> {
  const manifest =
    version === null
      ? null
      : await ctx.bucket.getJson(
          bucketKeys.bundleFile(version, MANIFEST_FILE),
          BundleManifestSchema,
        );
  if (manifest === null) {
    throw new Error('the geometry bundle the full bundle names is not in the bucket');
  }
  return manifest;
}

type DatasetEntry = BundleManifest['datasets'][string];

function newer(a: DatasetEntry, b: DatasetEntry): boolean {
  if (a.downloaded_on !== b.downloaded_on) return a.downloaded_on > b.downloaded_on;
  if (a.edition !== b.edition) return byteOrder(a.edition, b.edition) > 0;
  return byteOrder(a.source_url, b.source_url) > 0;
}

function unionDatasets(metas: readonly (StageMeta | null)[], only?: ReadonlySet<string>) {
  const out: Record<string, DatasetEntry> = {};
  for (const meta of metas) {
    if (meta === null) continue;
    for (const [id, entry] of Object.entries(meta.datasets)) {
      if (only !== undefined && !only.has(id)) continue;
      const before = out[id];
      // The manifest names the download; a stage's `confirmed_on` stays in its _meta.json.
      const used = {
        edition: entry.edition,
        downloaded_on: entry.downloaded_on,
        source_url: entry.source_url,
      };
      if (before === undefined || newer(used, before)) out[id] = used;
    }
  }
  const sorted: Record<string, DatasetEntry> = {};
  for (const id of Object.keys(out).sort(byteOrder)) {
    const entry = out[id];
    if (entry !== undefined) sorted[id] = entry;
  }
  return sorted;
}

function stageMetas(inputs: BundleInputs): (StageMeta | null)[] {
  const nation = inputs.nation ?? null;
  return [
    ...(nation === null
      ? []
      : [nation.base.meta, nation.known.meta, nation.people.meta, nation.electorResults.meta]),
    ...inputs.states.flatMap((s) => [
      s.base.meta,
      s.known.meta,
      s.coops.meta,
      s.templates.meta,
      s.expand.meta,
      s.deadlines.meta,
      s.people.meta,
      s.results?.meta ?? null,
      s.money?.meta ?? null,
      s.lean?.meta ?? null,
      s.registration?.meta ?? null,
      s.contactPoints?.meta ?? null,
    ]),
    inputs.zipMeta,
    inputs.givenNameMeta,
  ];
}

function twoSourceFields(rows: AssembledRows): number {
  let count = 0;
  for (const office of rows.offices) {
    for (const field of OFFICE_ACT_ON) {
      if (office[field] !== null && office.field_meta[field]?.confidence === 'high') count += 1;
    }
  }
  for (const track of rows.filing_tracks) {
    for (const field of TRACK_ACT_ON) {
      if (track[field] === null) continue;
      if ((track.field_meta[field]?.confidence ?? track.confidence) === 'high') count += 1;
    }
  }
  return count;
}

type FormAsset = { readonly sha256: string; readonly bytes: number };

/** The length of every distinct form PDF the rows name, from the home's `assets/forms/`; `missing` lists the hashes not stored. */
async function formAssets(
  ctx: RunContext,
  forms: AssembledRows['forms'],
): Promise<{ found: FormAsset[]; missing: string[] }> {
  const found: FormAsset[] = [];
  const missing: string[] = [];
  for (const sha256 of [...new Set(forms.map((form) => form.sha256))].sort(byteOrder)) {
    const info = await ctx.bucket.head(bucketKeys.asset('forms', sha256, 'pdf'));
    if (info === null || info.size < 1) missing.push(sha256);
    else found.push({ sha256, bytes: info.size });
  }
  return { found, missing };
}

/** The first characters of a hash: all a log line names of a form asset. */
function hashPrefix(sha256: string): string {
  return sha256.slice(0, 12);
}

function pointer(kind: 'full' | 'geometry', version: string): BundlePointer {
  return {
    kind,
    version,
    manifest: `bundles/${version}/${MANIFEST_FILE}`,
    published_at: new Date().toISOString(),
  };
}

function text(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/**
 * Strips heavy row and geometry arrays from a state's raw inputs once assembly and checks have
 * finished, keeping only the stage metadata, counters and filing snapshots needed for coverage
 * statistics and the manifest.
 */
export function stripStateInputsForCoverage(state: StateInputs): StateInputs {
  return {
    state: state.state,
    fips: state.fips,
    base: {
      meta: state.base.meta,
      failure: state.base.failure,
      jurisdictions: [],
      districts: [],
      district_fallbacks: [],
      geometry: [],
      coverage: state.base.coverage,
    },
    known: {
      meta: state.known.meta,
      offices: [],
      office_powers: [],
      people: [],
      officeholders: [],
      office_refs: [],
      elections: [],
    },
    coops: {
      meta: state.coops.meta,
      jurisdictions: [],
      districts: [],
      district_fallbacks: [],
      geometry: [],
      offices: [],
      office_powers: [],
      people: [],
      officeholders: [],
      office_refs: [],
      facts: [],
    },
    templates: {
      meta: state.templates.meta,
      failure: state.templates.failure,
      output:
        state.templates.output === null
          ? null
          : ({} as NonNullable<StateInputs['templates']['output']>),
      quotes: state.templates.quotes,
    },
    expand: {
      meta: state.expand.meta,
      offices: [],
      office_powers: [],
      elections: [],
      jurisdictions: [],
      districts: [],
      district_fallbacks: [],
      geometry: [],
      office_refs: [],
    },
    deadlines: {
      meta: state.deadlines.meta,
      filing_tracks: [],
      facts: [],
    },
    people: {
      meta: state.people.meta,
      people: [],
      person_aliases: [],
      officeholders: [],
      assets: [],
    },
    blockedHosts: state.blockedHosts,
    ...(state.extraction !== undefined ? { extraction: state.extraction } : {}),
    ...(state.results !== undefined ? { results: { meta: state.results.meta, results: [] } } : {}),
    ...(state.money !== undefined ? { money: { meta: state.money.meta, facts: [] } } : {}),
    ...(state.lean !== undefined ? { lean: { meta: state.lean.meta, facts: [] } } : {}),
    ...(state.registration !== undefined
      ? {
          registration: {
            meta: state.registration.meta,
            district_registrations: [],
            coverage: state.registration.coverage,
          },
        }
      : {}),
    ...(state.contactPoints !== undefined
      ? { contactPoints: { meta: state.contactPoints.meta, contact_points: [] } }
      : {}),
    ...(state.filings !== undefined
      ? {
          filings: {
            sources: state.filings.sources.map((source) => ({ ...source, rows: [] })),
            facts: [],
            failures: state.filings.failures,
          },
        }
      : {}),
  };
}

/** `rows` without what refers to a row of `dropped`, the rows that went with one counted in `cuts`. */
function withoutDropped(
  rows: AssembledRows,
  dropped: readonly DroppedKeys[],
  cuts: RowCuts,
): AssembledRows {
  const before = rowCounts(rows);
  const [whole = rows] = settleDropped([rows], dropped);
  addCuts(cuts, goneWith(before, whole));
  return whole;
}

/**
 * State tables (including parent lookup tables required by `splitEditionByState`) needed when
 * reading the accepted edition for each additive stage.
 */
const ADDITIVE_STAGE_TABLES: Readonly<Partial<Record<StageId, readonly StateTableName[]>>> = {
  's07-results': ['jurisdictions', 'offices', 'results'],
  's08-campaign-links': [
    'jurisdictions',
    'offices',
    'officeholders',
    'legislative_committees',
    'committee_memberships',
    'campaign_links',
  ],
  's05-finance-reports': ['finance_report_deadlines'],
  's06-contacts': ['jurisdictions', 'offices', 'contact_points'],
  's12-forms': ['forms'],
  's07-registration': ['jurisdictions', 'districts', 'district_registrations'],
  's07-money': ['jurisdictions', 'offices', 'officeholders'],
  's11-lean': ['jurisdictions', 'districts'],
};

/** The assets with the photos of people whose rows, and so their photos, are the accepted edition's. */
function withAcceptedPhotos(
  assets: readonly AssetRow[],
  people: AssembledRows['people'],
  accepted: AcceptedEdition['photoAssets'],
): AssetRow[] {
  const byPath = new Map(assets.map((asset) => [asset.path, asset]));
  for (const person of people) {
    const assetRel = person.photo?.asset;
    if (assetRel === undefined) continue;
    const path = assetRel.startsWith('../../') ? assetRel.slice('../../'.length) : assetRel;
    const asset = byPath.has(path) ? undefined : accepted.get(path);
    if (asset !== undefined) byPath.set(path, asset);
  }
  return [...byPath.values()].sort((a, b) => byteOrder(a.path, b.path));
}

/** The keys of the people more than one state has a row of. */
function sharedPeople(states: readonly (AssembledState | undefined)[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const state of states) {
    for (const { source_key: key } of state?.rows.people ?? []) {
      (seen.has(key) ? shared : seen).add(key);
    }
  }
  return shared;
}

type PartyRegister = PartyAliases & Pick<PartiesFile, 'names'>;

type AssemblyMetadata = {
  readonly missingHistoryStates: string[];
  readonly expandFinishedByState: Map<string, string>;
  readonly noticesByState: Map<string, readonly NoticeRow[]>;
  readonly hasResultsMeta: Set<string>;
  nationStateCode: string | undefined;
  readonly directoryFunnelByState: Map<string, readonly DirectoryFunnelRow[]>;
  readonly jurisdictionKeysByState: Map<string, readonly string[]>;
  readonly partyRegister: PartyRegister;
  datedPartyLabels: DatedPartyLabel[];
  readonly boundarySources: readonly BoundarySource[];
};

function createAssemblyMetadata(
  partyRegister: PartyRegister,
  boundarySources: readonly BoundarySource[],
  nationStateCode?: string,
): AssemblyMetadata {
  return {
    missingHistoryStates: [],
    expandFinishedByState: new Map(),
    noticesByState: new Map(),
    hasResultsMeta: new Set(),
    nationStateCode,
    directoryFunnelByState: new Map(),
    jurisdictionKeysByState: new Map(),
    partyRegister,
    datedPartyLabels: [],
    boundarySources,
  };
}

function collectStateAssemblyMetadata(
  meta: AssemblyMetadata,
  state: StateInputs,
  opts: { readonly full: boolean; readonly withParties: boolean },
): void {
  if (state.expand.office_pay_years === undefined) {
    meta.missingHistoryStates.push(state.state);
  }
  const finished = state.expand.meta?.finished_at;
  if (finished !== undefined) {
    meta.expandFinishedByState.set(state.state, finished);
  }
  if ((state.notices?.length ?? 0) > 0 && state.notices !== undefined) {
    meta.noticesByState.set(state.state, state.notices);
  }
  if (state.results?.meta !== null && state.results?.meta !== undefined) {
    meta.hasResultsMeta.add(state.state);
  }
  if (opts.full) {
    const funnel = state.local?.directory_funnel;
    if (funnel !== undefined && funnel.length > 0) {
      meta.directoryFunnelByState.set(state.state, funnel);
    }
    meta.jurisdictionKeysByState.set(state.state, [
      ...state.base.jurisdictions.map((j) => j.source_key),
      ...state.coops.jurisdictions.map((j) => j.source_key),
      ...state.expand.jurisdictions.map((j) => j.source_key),
    ]);
  }
  if (opts.withParties) {
    for (const label of statePartyLabels(state, meta.partyRegister)) {
      meta.datedPartyLabels.push(label);
    }
  }
}

/**
 * Extracts the lightweight per-state metadata and party labels needed after `assemble()` so the
 * heavy raw stage inputs (geometry, rows, facts, filings) can be released before per-state merge.
 */
export function extractAssemblyMetadata(
  inputs: BundleInputs,
  opts: { readonly full: boolean; readonly withParties: boolean },
): AssemblyMetadata {
  const meta = createAssemblyMetadata(
    inputs.parties ?? NO_PARTIES,
    inputs.boundarySources,
    inputs.nation?.state,
  );
  for (const state of inputs.states) {
    collectStateAssemblyMetadata(meta, state, opts);
  }
  return meta;
}

const ORIGIN_META_TABLES: ReadonlySet<string> = new Set([
  'jurisdictions',
  'districts',
  'offices',
  'elections',
  'filing_tracks',
]);

/**
 * Retains only the `origins` entries that `mergeFacts` can ever consult (meta tables with at least
 * one fact, placeholder offices, and offices targeted by a field report), releasing millions of
 * unused `origins` map entries before holding states across precinct ramp.
 */
function pruneOriginsForMerge(
  state: AssembledState,
  fieldReportOfficeKeys: ReadonlySet<string>,
): OriginIndex {
  const needed = new Set<string>();
  for (const fact of state.facts) {
    if (ORIGIN_META_TABLES.has(fact.table)) {
      needed.add(`${fact.table}|${fact.key}`);
    }
  }
  for (const office of state.rows.offices) {
    if (office.placeholder || fieldReportOfficeKeys.has(office.source_key)) {
      needed.add(`offices|${office.source_key}`);
    }
  }
  const pruned = new Map<string, { readonly origin: StageId; readonly finishedAt: string }>();
  for (const key of needed) {
    const entry = state.origins.get(key);
    if (entry !== undefined) pruned.set(key, entry);
  }
  return pruned;
}

/**
 * Clears per-state row tables that are never read by coverage statistics, filing-window checks,
 * or slug-clash office removal once combined bundle tables have been built.
 */
function trimStateRowsForCoverage(
  rows: AssembledRows,
  opts: { readonly keepForms?: boolean } = {},
): AssembledRows {
  return {
    ...rows,
    district_fallbacks: [],
    office_powers: [],
    office_pay_years: [],
    person_aliases: [],
    given_name_aliases: [],
    power_phrases: [],
    search_synonyms: [],
    forms: opts.keepForms === true ? rows.forms : [],
    finance_report_deadlines: [],
    campaign_links: [],
    legislative_committees: [],
    committee_memberships: [],
    contact_points: [],
  };
}

export type BundleRunOptions = {
  readonly kind: 'full' | 'geometry';
  readonly dryRun: boolean;
  readonly states: readonly string[] | 'all';
  /** The folder a published full bundle's promotion artifact is written to; default none. */
  readonly artifactDir?: string | null;
  /** The complete artifact in place of the incremental one; default false. */
  readonly artifactAll?: boolean;
  /** Explicit leaf files to withhold from the full manifest in addition to active committed config. */
  readonly withhold?: readonly WithholdableFile[];
  /** `<stage>:<ST>` pairs that did not complete in the matrix run and should fall back per state. */
  readonly failedStages?: readonly string[];
  /** States with a planned turnover/change list that should not trigger holder-drop fallback. */
  readonly expectedTurnoverStates?: ReadonlySet<string>;
  /** Override the calendar switch for unexplained holder-drop fallback (defaults to active from Feb 1). */
  readonly enforceHolderDropFallback?: boolean;
  /** Explicit readiness overrides for optional replacement files; unready or failed files are omitted. */
  readonly replacementStates?: Partial<Record<ReplacementFileName, ReplacementReadiness>>;
};

/** Runs stage 10; see PIPE-bundle-writer for the order of its steps. */
export async function runBundle(
  ctx: RunContext,
  opts: BundleRunOptions,
  deps: BundleDeps,
): Promise<BundleRunResult> {
  const spillHolder: { current: BundleSpillStore | null } = { current: null };
  const getSpill = (): BundleSpillStore => {
    spillHolder.current ??= new BundleSpillStore();
    return spillHolder.current;
  };
  try {
    return await runBundleWithSpill(ctx, opts, deps, getSpill);
  } finally {
    await spillHolder.current?.cleanup();
  }
}

async function runBundleWithSpill(
  ctx: RunContext,
  opts: BundleRunOptions,
  deps: BundleDeps,
  getSpill: () => BundleSpillStore,
): Promise<BundleRunResult> {
  const stamp = versionStamp(ctx.now);
  const fullVersion = `${stamp}-full`;
  const newGeometryVersion = `${stamp}-geometry`;
  const root = repoRoot();
  const stop = (
    reason: Extract<BundleRunResult, { status: 'stopped' }>['reason'],
    failed: readonly string[],
    results: readonly CheckResult[] = [],
  ): BundleRunResult => {
    ctx.log.error('bundle.stopped', {
      reason,
      failed: [...failed],
      failedCount: failed.length,
      ...(results.length === 0 ? {} : { checks: failureCounts(failed, results) }),
    });
    return { status: 'stopped', reason, failed };
  };
  const checks: ManifestCheck[] = [];
  // The step the run is in, so a run that ends on a bare error still says where it was.
  const enter = (step: string): void => {
    ctx.log.info('bundle.step', { step });
  };

  // Validate any explicit --withhold list strictly against WITHHOLDABLE before doing work.
  const cliWithhold: WithholdableFile[] = [];
  for (const name of opts.withhold ?? []) {
    if (!isWithholdable(name)) {
      throw new Error(`Cannot withhold bundle file: ${String(name)}`);
    }
    cliWithhold.push(name);
  }
  const activeWithholds = new Map<WithholdableFile, string | null>();
  if (opts.kind === 'full') {
    const committed = await (deps.withholds ?? loadBundleWithholds)();
    for (const entry of activeBundleWithholds(committed, ctx.today)) {
      activeWithholds.set(entry.file, entry.expires_on);
    }
    for (const name of cliWithhold) {
      if (!activeWithholds.has(name)) {
        activeWithholds.set(name, null);
      }
    }
  }

  // 1. Rules fixtures.
  enter('rules_fixtures');
  if (opts.kind === 'full') {
    const rules = await deps.runRulesFixtures(root);
    if (!rules.passed) return stop('rules_fixtures', ['rules_fixtures']);
    checks.push({
      name: 'rules_fixtures',
      passed: true,
      detail: rules.detail === '' ? 'passed' : rules.detail,
    });
  }

  // 2. The deployed loader's revision.
  enter('loader');
  const loader = await readLoader(ctx, deps.writerRevision);
  if (loader.kind === 'missing') return stop('loader_missing', []);
  if (loader.kind === 'too_old') return stop('loader_too_old', []);

  // 3. Stages 3, 4 and 5 for every state with a template, then derived outputs; then the inputs.
  enter('state_stages');
  const stateFailures = new Map<string, string[]>();
  const addStateFailure = (state: string, reason: string): void => {
    const list = stateFailures.get(state) ?? [];
    if (!list.includes(reason)) list.push(reason);
    stateFailures.set(state, list);
  };
  for (const entry of opts.failedStages ?? []) {
    const colon = entry.lastIndexOf(':');
    const state = colon >= 0 ? entry.slice(colon + 1) : '';
    if (state !== '') addStateFailure(state, `stage_not_run:${entry}`);
  }
  const flattenStateFailures = (): string[] =>
    [...stateFailures.keys()].sort(byteOrder).flatMap((state) => stateFailures.get(state) ?? []);
  const recoverStateCalendar = async (
    state: string,
    reasons: readonly string[],
  ): Promise<readonly string[]> => {
    ctx.log.warn('bundle.state_calendar_recovery', { state, reasons: [...reasons] });
    const recoveryFailed: string[] = [];
    for (const stage of [deps.stages.s04, deps.stages.s05]) {
      const result = await deps.runStage(ctx, stage, state, opts.dryRun);
      for (const name of result.failedChecks) recoveryFailed.push(`${name}:${state}`);
    }
    const derive = deps.stages.s10;
    if (derive !== undefined) {
      const derived = await deps.runStage(ctx, derive, state, opts.dryRun);
      if (derived.failedChecks.length > 0) {
        ctx.log.warn('bundle.derive_failed', { state, failed: [...derived.failedChecks] });
      }
    }
    return recoveryFailed;
  };
  const templateStates = await deps.templateStates();
  if (opts.kind === 'full') {
    const wanted = opts.states === 'all' ? null : new Set(opts.states);
    for (const state of [...templateStates].sort(byteOrder)) {
      if (wanted !== null && !wanted.has(state)) continue;
      const stateFailed = new Set<string>();
      for (const stage of [deps.stages.s03, deps.stages.s04, deps.stages.s05]) {
        const result = await deps.runStage(ctx, stage, state, opts.dryRun);
        for (const name of result.failedChecks) stateFailed.add(`${name}:${state}`);
      }
      for (const name of stateFailed) addStateFailure(state, name);
      // A state whose derivation fails keeps its last good derived output; the bundle goes on.
      const derive = deps.stages.s10;
      if (derive !== undefined) {
        const derived = await deps.runStage(ctx, derive, state, opts.dryRun);
        if (derived.failedChecks.length > 0) {
          ctx.log.warn('bundle.derive_failed', { state, failed: [...derived.failedChecks] });
        }
      }
      for (const name of ['template_valid', 'rules_plausible']) {
        if (![...stateFailed].some((f) => f.startsWith(`${name}:`))) {
          checks.push({ name: `${name}:${state}`, passed: true, detail: 'passed' });
        }
      }
    }
  }
  const baseScopes = await baseStates(ctx);
  const recoveryAttempted = new Set<string>();
  if (opts.kind === 'full') {
    const snapshots = await calendarSnapshots(ctx.bucket, baseScopes);
    for (const snapshot of snapshots) {
      if (stateFailures.has(snapshot.state)) continue;
      const reasons = staleCalendar(snapshot);
      if (reasons.length === 0) continue;
      recoveryAttempted.add(snapshot.state);
      const recoveryFailed = await recoverStateCalendar(snapshot.state, reasons);
      const [rechecked] = await calendarSnapshots(ctx.bucket, [snapshot.state]);
      const remaining = rechecked === undefined ? reasons : staleCalendar(rechecked);
      if (remaining.length === 0 && recoveryFailed.length === 0) {
        ctx.log.info('bundle.state_calendar_recovered', { state: snapshot.state, reasons });
        checks.push({
          name: `calendar_recovered:${snapshot.state}`,
          passed: true,
          detail: reasons.join(','),
        });
      } else {
        for (const name of recoveryFailed) addStateFailure(snapshot.state, name);
        for (const reason of remaining) {
          addStateFailure(snapshot.state, `calendar_stale:${snapshot.state}:${reason}`);
        }
      }
    }
  }
  const acceptedLoads = opts.kind === 'full' ? await currentLoads(ctx.bucket, deps.clock) : null;
  const storedHistory: StateFallbackHistory =
    opts.kind === 'full' ? await readFallbackHistory(ctx.bucket) : { states: {} };
  // A part is no longer behind once the loader has taken an edition with it fresh.
  const fallbackHistory = settledHistory(storedHistory, acceptedFullVersion(acceptedLoads));
  if (opts.kind === 'full' && stateFailures.size > 0) {
    const prePolicy = evaluateFallbackPolicy(fallbackHistory, stateFailures, ctx.today);
    const acceptedVer = acceptedFullVersion(acceptedLoads);
    if (!prePolicy.allowed) {
      ctx.log.error('bundle.state_fallback_refused', {
        failedStates: [...stateFailures.keys()].sort(byteOrder),
        tooManyStates: prePolicy.tooManyStates,
        exceededStates: [...prePolicy.exceededStates],
      });
      return stop('checks_failed', flattenStateFailures());
    }
    if (acceptedVer === null) {
      ctx.log.error('bundle.state_fallback_unavailable', {
        failedStates: [...stateFailures.keys()].sort(byteOrder),
        reason: acceptedLoads?.status ?? 'no_accepted_full',
      });
      return stop('checks_failed', flattenStateFailures());
    }
  }
  // 4. Stream one state at a time through stage loading, filings, assembly, and disk spilling so
  // the V8 heap never holds more than one state's raw stage outputs or uncompressed WKB geometry.
  enter('assembly');
  const spill = getSpill();
  const nationFailures: string[] = [];
  const addNationFailure = (reason: string): void => {
    if (!nationFailures.includes(reason)) nationFailures.push(reason);
  };
  const additiveHeldByState = new Map<string, Set<StageId>>();
  const recordHeldStageFiles = (heldList: readonly StageFileHeld[] | undefined): void => {
    for (const held of heldList ?? []) {
      if (held.kind === 'core') {
        if (held.state === 'US') {
          addNationFailure(`stage_file_held:${held.stage}:${held.file}`);
        } else {
          addStateFailure(held.state, `stage_file_held:${held.stage}:${held.file}`);
        }
      } else {
        const set = additiveHeldByState.get(held.state) ?? new Set<StageId>();
        set.add(held.stage);
        additiveHeldByState.set(held.state, set);
        checks.push({
          name: `stage_file_held:${held.state}:${held.stage}`,
          passed: true,
          detail: `file=${held.file} line=${held.lineNumber === null ? 'mismatch' : String(held.lineNumber)}`,
        });
      }
    }
  };
  // Stage 8's carried sources, only at a revision whose files include filings.
  const withFilings = opts.kind === 'full' && revisionWritesFilings(deps.writerRevision);
  // From revision 8, one parties row per key the people, results and filings name (B-parties).
  const withParties = opts.kind === 'full' && FILE_FIRST_REVISION.parties <= deps.writerRevision;
  // From revision 5, the correction loop's evidence joins the merge (PIPE-field-report-loop).
  const withResolutions =
    opts.kind === 'full' && FILE_FIRST_REVISION.field_report_resolutions <= deps.writerRevision;

  const blockedByState = await readBlockedHostsByState(ctx);
  const staticInputs = await readBundleStaticInputs(ctx);
  let nationRecordScope = await readRecordActivityScope(ctx, 'US');
  const preloadedFieldReportState = withResolutions ? await readFieldReportState(ctx.bucket) : null;
  const fieldReportOfficeKeys = new Set<string>();
  if (preloadedFieldReportState !== null) {
    for (const record of Object.values(preloadedFieldReportState.reports)) {
      for (const entry of record.evidence) {
        if (entry.table === 'offices') fieldReportOfficeKeys.add(entry.key);
      }
    }
  }

  // Read the accepted edition's compact per-state holder counts and active local mayor keys once
  // up front so mayor reconciliation preserves live person IDs and holder-drop detection reuses
  // the same baseline without downloading the accepted edition twice.
  let previousHolders: PreviousStateHolderCountsResult | null =
    opts.kind === 'full'
      ? await previousStateHolderCounts(ctx, {
          loads: acceptedLoads,
          today: ctx.today,
          includeLocalMayorKeys: true,
        })
      : null;
  const previousMayorKeys =
    previousHolders?.status === 'ok' ? previousHolders.activeLocalMayorKeys : undefined;

  // What is taken out of a row, or left out, before the upload: counts only (D-084).
  const cuts: RowCuts = new Map();
  const assemblyMeta = createAssemblyMetadata(staticInputs.parties, staticInputs.boundarySources);
  const assembler = createBundleAssembler(ctx.today, {
    retainStates: false,
    retainGeometry: false,
    ...(previousMayorKeys !== undefined && previousMayorKeys.size > 0 ? { previousMayorKeys } : {}),
  });
  const streamedStates: AssembledState[] = [];
  const geometrySummaries = new Map<string, readonly BGeometry[]>();
  const strippedStates: StateInputs[] = [];
  const missing: { state: string; failure: StageFailure }[] = [];
  const editions = new Set<string>();
  const carriedSources: (CarriedSource & { readonly listed: number })[] = [];

  for (const state of [...new Set(baseScopes)].sort(byteOrder)) {
    const stateBlocked = blockedByState.get(state) ?? new Set<string>();
    const one = await readOneState(ctx, state, stateBlocked);
    recordHeldStageFiles(one.held);
    if (one.input === null) {
      if (one.held.length === 0 && one.failure !== null) {
        missing.push({ state: one.state, failure: one.failure });
      }
      continue;
    }
    let stateInput: StateInputs = one.input;
    // The known offices can refresh while the stage matrix runs. Recover or fall back per state.
    if (opts.kind === 'full' && !stateFailures.has(stateInput.state)) {
      const reasons = staleCalendar({
        known: stateInput.known.meta,
        templates: stateInput.templates.meta,
        expand: stateInput.expand.meta,
        deadlines: stateInput.deadlines.meta,
      });
      if (reasons.length > 0) {
        if (recoveryAttempted.has(stateInput.state)) {
          for (const reason of reasons) {
            addStateFailure(stateInput.state, `calendar_stale:${stateInput.state}:${reason}`);
          }
        } else {
          recoveryAttempted.add(stateInput.state);
          const recoveryFailed = await recoverStateCalendar(stateInput.state, reasons);
          const reread = await readOneState(ctx, stateInput.state, stateBlocked);
          recordHeldStageFiles(reread.held);
          const updated = reread.input;
          if (updated !== null) {
            stateInput = updated;
          }
          const remaining =
            updated === null
              ? reasons
              : staleCalendar({
                  known: updated.known.meta,
                  templates: updated.templates.meta,
                  expand: updated.expand.meta,
                  deadlines: updated.deadlines.meta,
                });
          if (remaining.length === 0 && recoveryFailed.length === 0) {
            ctx.log.info('bundle.state_calendar_recovered', {
              state: stateInput.state,
              reasons,
            });
            checks.push({
              name: `calendar_recovered:${stateInput.state}`,
              passed: true,
              detail: reasons.join(','),
            });
          } else {
            for (const name of recoveryFailed) addStateFailure(stateInput.state, name);
            for (const reason of remaining) {
              addStateFailure(stateInput.state, `calendar_stale:${stateInput.state}:${reason}`);
            }
          }
        }
      }
    }
    const edition = stateInput.base.meta.datasets[LISTING_DATASET]?.edition;
    if (edition !== undefined) {
      editions.add(edition);
    }
    if (withFilings) {
      const stateFilings = await readStateFilings(ctx, stateInput.state);
      // A row left out of a source's list is not a withdrawal: such a source is written as not read
      // in full, so nothing is inferred from what it lacks (D-328).
      for (const source of stateFilings.sources) {
        carriedSources.push({
          ...source,
          listed: source.rows.length,
          rows: soundRows('filings', source.rows, cuts),
        });
      }
      // Raw filing rows are held in `carriedSources`; clear duplicate copies from per-state inputs
      // while preserving source snapshots and facts needed by metadata extraction and assembly.
      stateInput = {
        ...stateInput,
        filings: {
          sources: stateFilings.sources.map((source) => ({ ...source, rows: [] })),
          facts: stateFilings.facts,
          failures: stateFilings.failures,
        },
      };
    }
    collectStateAssemblyMetadata(assemblyMeta, stateInput, {
      full: opts.kind === 'full',
      withParties,
    });
    const stateRecordScope = await readRecordActivityScope(ctx, stateInput.state);
    const mergedRecords = mergeRecordActivityScopes(ctx.today, [
      nationRecordScope,
      stateRecordScope,
    ]);
    const stateActivity =
      RECORD_ACTIVITY_ON && mergedRecords !== null
        ? { records: mergedRecords, powers: staticInputs.powers }
        : null;
    const built = assembler.addState(stateInput, stateActivity);
    const prunedOrigins = pruneOriginsForMerge(built.state, fieldReportOfficeKeys);
    await spill.spillFacts(stateInput.state, built.state.facts);
    const summaryGeometry = await spill.spillGeometry(stateInput.state, built.geometry);
    geometrySummaries.set(stateInput.state, summaryGeometry);
    streamedStates.push({ ...built.state, facts: [], origins: prunedOrigins });
    strippedStates.push(stripStateInputsForCoverage(stateInput));
  }

  let strippedNation: NationInputs | null = null;
  {
    const nationInput = await readNation(ctx, (entry) => {
      recordHeldStageFiles([entry]);
    });
    if (nationInput !== null) {
      assemblyMeta.nationStateCode = nationInput.state;
      const nationRecords = mergeRecordActivityScopes(ctx.today, [nationRecordScope]);
      const nationActivity =
        RECORD_ACTIVITY_ON && nationRecords !== null
          ? { records: nationRecords, powers: staticInputs.powers }
          : null;
      const builtNation = assembler.addNation(nationInput, nationActivity);
      const prunedOrigins = pruneOriginsForMerge(builtNation.state, fieldReportOfficeKeys);
      await spill.spillFacts(nationInput.state, builtNation.state.facts);
      const summaryGeometry = await spill.spillGeometry(nationInput.state, builtNation.geometry);
      geometrySummaries.set(nationInput.state, summaryGeometry);
      streamedStates.push({ ...builtNation.state, facts: [], origins: prunedOrigins });
      strippedNation = {
        ...stripStateInputsForCoverage(nationInput),
        electorContests: [],
        electorResults: { meta: nationInput.electorResults.meta, rows: [] },
      };
    }
  }
  nationRecordScope = null;
  fieldReportOfficeKeys.clear();
  if (previousHolders?.status === 'ok' && previousHolders.activeLocalMayorKeys !== undefined) {
    previousHolders = {
      status: 'ok',
      version: previousHolders.version,
      counts: previousHolders.counts,
      ...(previousHolders.termEndedByState !== undefined
        ? { termEndedByState: previousHolders.termEndedByState }
        : {}),
      ...(previousHolders.termEndedKeysByState !== undefined
        ? { termEndedKeysByState: previousHolders.termEndedKeysByState }
        : {}),
    };
  }

  if (opts.kind !== 'full' && (stateFailures.size > 0 || nationFailures.length > 0)) {
    return stop('checks_failed', [...flattenStateFailures(), ...nationFailures]);
  }

  carriedSources.sort(
    (a, b) =>
      byteOrder(a.snapshot.source, b.snapshot.source) ||
      byteOrder(a.snapshot.state, b.snapshot.state),
  );
  let filingRows = carriedSources.flatMap((source) => source.rows);
  const carried = carriedSources.map((source) => ({
    snapshot: source.snapshot,
    readAt: source.readAt,
    proven: source.proven,
    listed: source.listed,
    rowsCount: source.rows.length,
  }));
  carriedSources.length = 0;

  const nationalTables = await readBundleNationalTables(ctx, editions);
  let preRamp: ReturnType<typeof assembler.finish> | null = assembler.finish({
    givenNameAliases: nationalTables.givenNameAliases,
    powerPhrases: staticInputs.powerPhrases,
    searchSynonyms: staticInputs.searchSynonyms,
    zipCentroids: nationalTables.zipCentroids,
    states: streamedStates,
    geometry: geometrySummaries,
  });
  streamedStates.length = 0;
  const inputs: BundleInputs = {
    states: strippedStates,
    missing,
    zipCentroids: [],
    zipMeta: nationalTables.zipMeta,
    givenNameAliases: [],
    givenNameMeta: nationalTables.givenNameMeta,
    listingWebsites: nationalTables.listingWebsites,
    boundarySources: [],
    aiStopped: staticInputs.aiStopped,
    nation: strippedNation,
  };
  let precinctRollout: string[] = (await loadPrecinctRollout()).map((row) => row.state);
  let prevPrecincts: PreviousPrecincts | null = await previousPrecincts(ctx);
  let precinctMaps: Awaited<ReturnType<typeof loadPrecinctMaps>> = await loadPrecinctMaps();
  // The precinct ramp first (PIPE-precincts): each state's precinct or county form of its seats.
  const rampGoneByState = new Map<string, Readonly<Record<string, ReadonlySet<string>>>>();
  let ramped: ReturnType<typeof applyPrecinctRamp> | null = applyPrecinctRamp(
    preRamp,
    precinctRollout,
    prevPrecincts,
    undefined,
    precinctMaps,
    {
      holdFailedMaps: opts.kind === 'full',
      consumeAssembled: true,
      onStateDroppedKeys: (state, gone) => {
        rampGoneByState.set(state, gone);
      },
    },
  );
  preRamp = null;
  precinctRollout = [];
  prevPrecincts = null;
  precinctMaps = [];
  const heldMaps = ramped.heldMaps;
  let assembledStates: (AssembledState | undefined)[] = [...ramped.assembled.states];
  // The nation's rows of the people a state also has: a few, kept until the last state is held.
  let nationPeople: ReadonlyMap<string, BPerson> = ramped.assembled.nationPeople;
  let assembledGivenNameAliases = ramped.assembled.givenNameAliases;
  let assembledPowerPhrases = ramped.assembled.powerPhrases;
  let assembledSearchSynonyms = ramped.assembled.searchSynonyms;
  const assembledPersonMergeCandidates = ramped.assembled.personMergeCandidates ?? [];
  let assembledElectorContests = ramped.assembled.electorContests;
  const geometryByState = new Map<string, readonly BGeometry[]>(ramped.assembled.geometry);
  for (const [state, summaryRows] of geometryByState) {
    const spilled = spill.geometryMeta(state);
    if (spilled !== undefined && summaryRows.length < spilled.rows) {
      await spill.filterGeometry(state, new Set(summaryRows.map((row) => row.source_key)));
    }
  }
  let zipCentroids: readonly BZipCentroid[] = ramped.assembled.zipCentroids;
  let bundleAssets = [...ramped.assembled.assets];
  let bundleOfficeRefs = new Map(ramped.assembled.officeRefs);
  const rampCheck = precinctRampCheck(ramped.ramp);
  let rampDroppedOffices: ReadonlySet<string> | null = ramped.droppedOffices;
  ctx.log.info('bundle.precinct_ramp', {
    check: rampCheck.name,
    detail: rampCheck.detail,
    admitted: [...ramped.ramp.admitted],
  });
  ramped = null;
  // From revision 11 a full bundle carries the registered voters; below it they are left out.
  const withRegistrations =
    opts.kind === 'full' && FILE_FIRST_REVISION.district_registrations <= deps.writerRevision;
  // A present file replaces each included office's entire history. Withhold the file
  // during a mixed rollout or when a state expanded without its register input.
  const wantsHistory =
    opts.kind === 'full' && FILE_FIRST_REVISION.office_pay_years <= deps.writerRevision;
  const withHistory = wantsHistory && assemblyMeta.missingHistoryStates.length === 0;
  if (wantsHistory && !withHistory) {
    ctx.log.warn('bundle.pay_history_incomplete', {
      states: [...assemblyMeta.missingHistoryStates],
    });
  }
  const wantsContactPoints =
    opts.kind === 'full' && FILE_FIRST_REVISION.contact_points <= deps.writerRevision;
  const wantsPersonMerges =
    opts.kind === 'full' && FILE_FIRST_REVISION.person_merges <= deps.writerRevision;
  let reports = withResolutions
    ? splitFieldReportMerge(preloadedFieldReportState, assembledStates as AssembledState[])
    : null;
  const withoutOffice = new Map<string, number>();
  const nationState = assemblyMeta.nationStateCode;
  const logHeld = (rows: readonly HeldRow[]) => {
    for (const { file, state, source_key, rule } of rows) {
      ctx.log.warn('bundle.row_held', { file, state, source_key, rule });
    }
  };
  const logCleared = (rows: readonly HeldRow[]) => {
    for (const { file, state, source_key, rule } of rows) {
      ctx.log.warn('bundle.value_cleared', { file, state, source_key, rule });
    }
  };
  const shared = sharedPeople(assembledStates);
  const statePreHold = new Map<
    string,
    {
      readonly candidateRows: AssembledRows;
      readonly preMerge: AssembledRows;
      readonly noticedHeld: readonly HeldRow[];
      readonly droppedKeys: readonly DroppedRowRef[];
    }
  >();
  // One entry per state: its rows after the merge, the keys of what is gone, and of the rows before
  // it only how many there were.
  const held: (HeldScope & { readonly counts: Record<string, number> })[] = [];
  for (let i = 0; i < assembledStates.length; i += 1) {
    const state = assembledStates[i];
    assembledStates[i] = undefined;
    if (state === undefined) continue;
    const finished = assemblyMeta.expandFinishedByState.get(state.state);
    const stateNotices = assemblyMeta.noticesByState.get(state.state) ?? [];
    assemblyMeta.noticesByState.delete(state.state);
    const reportNotices = reports?.notices.get(state.state) ?? [];
    const noticed = applyDeadlineNotices(
      state.rows,
      reportNotices.length === 0 ? stateNotices : [...stateNotices, ...reportNotices],
      ctx.today,
      ctx.now,
      new Map(finished === undefined ? [] : [[state.state, finished]]),
    );
    let stateFacts = await spill.takeFacts(state.state);
    const rampGone = rampGoneByState.get(state.state);
    rampGoneByState.delete(state.state);
    if (rampGone !== undefined && stateFacts.length > 0) {
      stateFacts = stateFacts.filter((fact) => rampGone[fact.table]?.has(fact.key) !== true);
    }
    const reportFacts = reports?.facts.get(state.state) ?? [];
    const facts = reportFacts.length === 0 ? stateFacts : [...stateFacts, ...reportFacts];
    const merged = mergeFacts(noticed.rows, facts, state.origins, ctx.now);
    const fresh = freshenRows(merged.rows, facts, ctx.now, noticed.settled);
    const derived = { ...fresh, offices: fresh.offices.map(deriveFitsDayJob) };
    const plausible = applyPlausibility(derived, bundleOfficeRefs, ctx.today);
    const kept = keepResults(plausible.rows.results, plausible.rows);
    const counts: Record<string, number> = {
      ...state.counts,
      ...merged.dropped,
      ...plausible.dropped,
    };
    if (assemblyMeta.hasResultsMeta.has(state.state)) {
      withoutOffice.set(state.state, kept.dropped);
      counts[RESULTS_WITHOUT_OFFICE] = kept.dropped;
    }
    for (const [name, value] of Object.entries(noticed.counts)) {
      counts[name] = (counts[name] ?? 0) + value;
    }
    counts.confidence_conflict = merged.conflicts;
    const candidateRows = {
      ...plausible.rows,
      results: kept.results,
      ...(withHistory ? {} : { office_pay_years: [] }),
      ...(withRegistrations ? {} : { district_registrations: [] }),
      ...(wantsContactPoints ? {} : { contact_points: [] }),
    };
    const validated = holdInvalidStateRows(
      state.state,
      candidateRows,
      state.rows,
      noticed.heldRows,
      state.state === nationState ? {} : { otherPeople: nationPeople, shared },
    );
    if (validated.droppedKeys.length > 0) {
      statePreHold.set(state.state, {
        candidateRows,
        preMerge: state.rows,
        noticedHeld: noticed.heldRows,
        droppedKeys: validated.droppedKeys,
      });
    }
    logHeld(validated.heldRows);
    logCleared(validated.clearedRows);
    if (validated.heldRows.length > 0) {
      counts['rows_held'] = (counts['rows_held'] ?? 0) + validated.heldRows.length;
    }
    addCuts(cuts, validated.cuts);
    for (const file of validated.exceededFiles) {
      addStateFailure(state.state, `rows_held_exceeded:${file}:${state.state}`);
    }
    held.push({
      state: state.state,
      before: rowCounts(candidateRows),
      rows: validated.rows,
      dropped: validated.dropped,
      left: validated.left,
      cleared: validated.cleared,
      ownUnitLeft: validated.ownUnitLeft,
      counts,
    });
  }
  assembledStates = [];
  // When any non-failed state had a bad row that pre-merge could not recover, try restoring its
  // last accepted row from the previous full edition so the loader never retires an existing entity.
  // Only read the exact dropped tables and keys (skipping geometry, filings, elector contests, and
  // untouched tables) so a single held row never loads gigabytes of prior-edition data.
  const recoverableStates = [...statePreHold.keys()].filter((st) => !stateFailures.has(st));
  if (opts.kind === 'full' && recoverableStates.length > 0) {
    const acceptedVer = acceptedFullVersion(acceptedLoads);
    if (acceptedVer !== null) {
      const recoverableTables = new Set<StateTableName>();
      const keepKeysByTable = new Map<StateTableName, Set<string>>();
      for (const st of recoverableStates) {
        for (const ref of statePreHold.get(st)?.droppedKeys ?? []) {
          const table: StateTableName = ref.file;
          recoverableTables.add(table);
          let set = keepKeysByTable.get(table);
          if (set === undefined) {
            set = new Set();
            keepKeysByTable.set(table, set);
          }
          set.add(ref.source_key);
        }
      }
      const loadedForRows = await readAcceptedEdition(
        ctx,
        acceptedVer,
        new Set(recoverableStates),
        {
          includeGeometry: false,
          includeFilings: false,
          includeElectorContests: false,
          includePhotoAssets: false,
          tables: recoverableTables,
          keepKeysByTable,
        },
      );
      if (loadedForRows.ok) {
        for (let i = 0; i < held.length; i += 1) {
          const entry = held[i];
          if (entry === undefined) continue;
          const pending = statePreHold.get(entry.state);
          if (pending === undefined || stateFailures.has(entry.state)) continue;
          const recovered = holdInvalidStateRows(
            entry.state,
            pending.candidateRows,
            pending.preMerge,
            pending.noticedHeld,
            {
              ...(entry.state === nationState ? {} : { otherPeople: nationPeople, shared }),
              acceptedRows: loadedForRows.edition.rows,
              today: ctx.today,
            },
          );
          if (recovered.droppedKeys.length < pending.droppedKeys.length) {
            ctx.log.info('bundle.rows_restored_from_accepted', {
              state: entry.state,
              restored: pending.droppedKeys.length - recovered.droppedKeys.length,
            });
            held[i] = {
              ...entry,
              rows: recovered.rows,
              dropped: recovered.dropped,
              left: recovered.left,
              cleared: recovered.cleared,
              ownUnitLeft: recovered.ownUnitLeft,
            };
          }
        }
      }
    }
  }
  statePreHold.clear();
  let reportState = reports?.state ?? null;
  reports = null;
  nationPeople = new Map();
  assemblyMeta.expandFinishedByState.clear();
  assemblyMeta.noticesByState.clear();
  assemblyMeta.hasResultsMeta.clear();
  // What one of them left out, another may still name; one that loses too much by it falls back.
  const settled = settleScopes(held, new Set(stateFailures.keys()));
  for (const { state, reason } of settled.failures) addStateFailure(state, reason);
  addCuts(cuts, settled.cuts);
  const dropped: DroppedKeys[] = held.map((state) => state.dropped);
  let states: { state: string; rows: AssembledRows; counts: Record<string, number> }[] = held.map(
    ({ state, rows: own, counts }, at) => ({ state, rows: settled.rows[at] ?? own, counts }),
  );
  // Only `states` holds the rows of each state from here on.
  held.length = 0;
  settled.rows.length = 0;
  // A precinct map that failed its check comes back alone from the accepted edition (step 5b); when it
  // cannot, its state falls back whole. Keep only the version string and photo asset index after
  // restoring maps so accepted geometry and tables are released immediately.
  let restoredMapsVersion: string | null = null;
  let restoredMapPhotoAssets: AcceptedEdition['photoAssets'] | null = null;
  const restoredMaps: HeldPrecinctMap[] = [];
  const unseatedOfMaps = new Map<string, readonly string[]>();
  const mapsBack = heldMaps.filter((held) => held.restore && !stateFailures.has(held.state));
  if (mapsBack.length > 0) {
    const version = acceptedFullVersion(acceptedLoads);
    const mapStates = new Set(mapsBack.map((held) => held.state));
    const loaded =
      version === null
        ? null
        : await readAcceptedEdition(ctx, version, mapStates, {
            includeFilings: false,
            includeElectorContests: false,
          });
    const people = new Set<string>();
    for (const state of states) {
      for (const person of state.rows.people) people.add(person.source_key);
    }
    for (const state of [...mapStates].sort(byteOrder)) {
      const own = mapsBack.filter((held) => held.state === state);
      const at = states.findIndex((entry) => entry.state === state);
      const entry = states[at];
      if (entry === undefined) continue;
      const freshGeometry = await spill.readGeometry(state);
      const back =
        loaded?.ok === true
          ? restoreHeldMaps(
              { rows: entry.rows, geometry: freshGeometry },
              loaded.edition,
              own.map((held) => held.map),
              people,
              ctx.today,
              (map) => new Set(fallbackHistory.maps?.[map]?.people),
            )
          : null;
      if (back?.ok !== true) {
        const reason = back?.reason ?? (loaded?.ok === false ? loaded.reason : 'no_accepted_full');
        ctx.log.warn('bundle.precinct_map_not_restored', { state, reason });
        for (const held of own) addStateFailure(state, `precinct_map_held:${held.map.name}`);
        continue;
      }
      logHeld(back.heldRows);
      logCleared(back.clearedRows);
      addCuts(cuts, back.cuts);
      dropped.push(...back.dropped);
      states[at] = { ...entry, rows: back.rows };
      for (const person of back.rows.people) people.add(person.source_key);
      geometryByState.set(state, await spill.spillGeometry(state, back.geometry));
      restoredMaps.push(...own);
      for (const [map, lost] of back.people) unseatedOfMaps.set(map, lost);
    }
    if (loaded?.ok === true) {
      restoredMapsVersion = loaded.edition.version;
      restoredMapPhotoAssets = loaded.edition.photoAssets;
    }
  }
  if (restoredMaps.length > 0) {
    for (const [slug, ref] of bundleOfficeRefs) {
      if (restoredMaps.some((held) => isOfMap(held.map, ref))) bundleOfficeRefs.delete(slug);
    }
  }
  // Check each state for one person standing twice before fallback decisions: counts and office
  // slugs only (never person names). A rise in sameSeat stops only that state.
  const doublePeopleByState = new Map<string, DoublePeople>();
  const prevDoubles =
    opts.kind === 'full' && acceptedLoads !== null
      ? await previousDoublePeople(ctx, acceptedLoads)
      : { sameSeat: new Map<string, number>(), checks: new Map<string, ManifestCheck>() };
  if (opts.kind === 'full') {
    for (const entry of states) {
      if (entry.state === nationState || stateFailures.has(entry.state)) continue;
      const doubles = doublePeople(entry.rows);
      doublePeopleByState.set(entry.state, doubles);
      const summary = doublePeopleSummary(doubles);
      ctx.log.info('bundle.double_people', {
        state: entry.state,
        ...summary.counts,
        offices: summary.offices,
      });
      const prev = prevDoubles.sameSeat.get(entry.state);
      if (prev !== undefined && summary.counts.sameSeat > prev) {
        ctx.log.warn('bundle.double_people_rise', {
          state: entry.state,
          previous: prev,
          current: summary.counts.sameSeat,
          offices: summary.offices.sameSeat,
        });
        addStateFailure(entry.state, `double_people_same_seat:${entry.state}`);
      }
    }
  }
  // Run holder-drop detection before `combineRows` so every fallback state is known up front,
  // avoiding combining and then splitting out failed states' rows, and reuse the compact per-state
  // baseline counts already read before assembly without downloading the accepted edition twice.
  let termEndedDroppedByState: ReadonlyMap<string, number> = new Map();
  const holderDropFallbackStates = new Set<string>();
  if (opts.kind === 'full') {
    const dropPlan = detectUnexplainedHolderDropFallbacks({
      states: states
        .filter((state) => !stateFailures.has(state.state))
        .map((state) => ({
          state: state.state,
          officeholders: state.rows.officeholders,
        })),
      previousHolders,
      today: ctx.today,
      ...(opts.expectedTurnoverStates !== undefined
        ? { expectedTurnoverStates: opts.expectedTurnoverStates }
        : {}),
      ...(opts.enforceHolderDropFallback !== undefined
        ? { enforceFallback: opts.enforceHolderDropFallback }
        : {}),
    });
    // Release `termEndedKeysByState` Sets immediately; only the 51-state counts map is needed later.
    if (previousHolders !== null && previousHolders.status === 'ok') {
      previousHolders = {
        status: 'ok',
        version: previousHolders.version,
        counts: previousHolders.counts,
      };
    }
    termEndedDroppedByState = dropPlan.termEndedDroppedByState;
    for (const [state, reasons] of dropPlan.fallbackStates) {
      holderDropFallbackStates.add(state);
      for (const reason of reasons) addStateFailure(state, reason);
      const drop = dropPlan.drops.find((d) => d.state === state);
      ctx.log.warn('bundle.state_holder_drop_fallback', {
        state,
        previous: drop?.previous ?? 0,
        current: drop?.current ?? 0,
        dropped: drop?.dropped ?? 0,
        term_ended_dropped: drop?.term_ended_dropped ?? 0,
        unexplained_dropped: drop?.unexplained_dropped ?? drop?.dropped ?? 0,
        ...(previousHolders?.status === 'ok' ? { baseline_version: previousHolders.version } : {}),
      });
    }
  }
  const fallenBackStates = new Set<string>();
  // A state this edition does not carry keeps the first day of its fallback.
  const carriedStates = new Set(states.map(({ state }) => state));
  const policy = evaluateFallbackPolicy(fallbackHistory, stateFailures, ctx.today, {
    version: fullVersion,
    as: (state) => (carriedStates.has(state) ? 'fresh' : 'absent'),
  });
  // The maps of a state that falls back whole are as they were.
  const maps = partAges(
    fallbackHistory.maps ?? {},
    new Map(
      heldMaps
        .filter((held) => !stateFailures.has(held.state))
        .map((held) => [held.map.name, [held.rule]]),
    ),
    ctx.today,
    {
      version: fullVersion,
      as: (name) => {
        const state = name.slice(0, 2);
        if (stateFailures.has(state)) return 'older';
        return carriedStates.has(state) ? 'fresh' : 'absent';
      },
    },
  );
  noteUnseated(maps.entries, unseatedOfMaps);
  const nextFallbackHistory: StateFallbackHistory = {
    ...policy.nextHistory,
    ...(Object.keys(maps.entries).length === 0 ? {} : { maps: maps.entries }),
  };
  for (const { map, rule, state } of heldMaps) {
    const days = maps.days.get(map.name);
    if (days === undefined) continue; // its state falls back whole
    const back = restoredMaps.some((held) => held.map === map);
    const version = (back ? restoredMapsVersion : null) ?? 'none';
    ctx.log.warn('bundle.precinct_map_held', { state, map: map.name, rule, version, days });
    checks.push({
      name: `precinct_map_held:${map.name}`,
      passed: true,
      detail: `version=${version} days=${String(days)} rule=${rule}`.slice(0, 2000),
    });
    if (back && days >= MAX_CONSECUTIVE_FALLBACK_DAYS) {
      const since = maps.entries[map.name]?.first_day ?? ctx.today;
      ctx.log.warn('bundle.precinct_map_alarm', { state, map: map.name, days });
      checks.push(partBehindCheck({ kind: 'map', name: map.name, since, days, version }));
    }
  }

  const needsFullFallback =
    opts.kind === 'full' && (stateFailures.size > 0 || nationFailures.length > 0);
  if (needsFullFallback) {
    if (stateFailures.size > 0 && !policy.allowed) {
      ctx.log.error('bundle.state_fallback_refused', {
        failedStates: [...stateFailures.keys()].sort(byteOrder),
        tooManyStates: policy.tooManyStates,
        exceededStates: [...policy.exceededStates],
      });
      return stop('checks_failed', [...flattenStateFailures(), ...nationFailures]);
    }
    const acceptedVer = acceptedFullVersion(acceptedLoads);
    if (acceptedVer === null) {
      if (stateFailures.size > 0) {
        ctx.log.error('bundle.state_fallback_unavailable', {
          failedStates: [...stateFailures.keys()].sort(byteOrder),
          reason: acceptedLoads?.status ?? 'no_accepted_full',
        });
      }
      if (nationFailures.length > 0) {
        ctx.log.error('bundle.nation_fallback_unavailable', {
          reasons: nationFailures,
          reason: acceptedLoads?.status ?? 'no_accepted_full',
        });
      }
      return stop('checks_failed', [...flattenStateFailures(), ...nationFailures]);
    }
  }

  const failedSet = needsFullFallback ? new Set(stateFailures.keys()) : new Set<string>();
  const fallbackScopes = needsFullFallback
    ? new Set([...failedSet, ...(nationFailures.length > 0 ? ['US'] : [])])
    : new Set<string>();

  // Before combining or loading the accepted edition, extract the compact coverage/window/party
  // summaries for states that are about to fall back and release their discarded fresh row arrays
  // so the heap never retains both failed-state fresh rows and accepted-edition rows at once.
  let cachedSources: Awaited<ReturnType<typeof loadSources>> | null = null;
  const precomputedRowCoverage = new Map<string, StateRowCoverage>();
  const precomputedPartyKeys = new Map<string, ReadonlySet<string>>();
  const precomputedOpenWindows: { states: Set<string>; jurisdictions: Set<string> } = {
    states: new Set(),
    jurisdictions: new Set(),
  };
  let failedFreshPeople: BPerson[] = [];
  let msFallbackInventory: Pick<AssembledRows, 'offices' | 'jurisdictions' | 'forms'> | null = null;
  if (needsFullFallback && fallbackScopes.size > 0) {
    cachedSources = await loadSources();
    const stateInputsByCode = new Map<string, StateInputs>(inputs.states.map((s) => [s.state, s]));
    if (inputs.nation !== null && inputs.nation !== undefined) {
      stateInputsByCode.set(inputs.nation.state, inputs.nation);
    }
    const fallbackEntries = states.filter((entry) => fallbackScopes.has(entry.state));
    const fallbackOpen = await bundleWindows(fallbackEntries, ctx.now);
    for (const st of fallbackOpen.states) precomputedOpenWindows.states.add(st);
    for (const j of fallbackOpen.jurisdictions) precomputedOpenWindows.jurisdictions.add(j);
    for (const entry of fallbackEntries) {
      const stateInput = stateInputsByCode.get(entry.state);
      if (stateInput !== undefined) {
        precomputedRowCoverage.set(
          entry.state,
          extractStateRowCoverage(stateInput, entry.rows, {
            now: ctx.now,
            today: ctx.today,
            sources: cachedSources,
          }),
        );
      }
      if (withParties) {
        precomputedPartyKeys.set(entry.state, partyKeys(entry.rows, []));
      }
      if (entry.state === 'MS') {
        msFallbackInventory = {
          offices: entry.rows.offices,
          jurisdictions: entry.rows.jurisdictions,
          forms: entry.rows.forms,
        };
      }
      for (const person of entry.rows.people) failedFreshPeople.push(person);
      // Preserve any unseated people (and their aliases/campaign links) from the state's fresh
      // rows so `applyStateFallbacks` keeps the exact same unseated-person semantics while still
      // releasing 99.9% of the fallen-back state's heavy tables before `combineRows` & fallback.
      const seatedInEntry = new Set<string>();
      for (const holder of entry.rows.officeholders) seatedInEntry.add(holder.person_key);
      for (const member of entry.rows.committee_memberships ?? []) {
        seatedInEntry.add(member.person_key);
      }
      const unseatedPeople = entry.rows.people.filter((p) => !seatedInEntry.has(p.source_key));
      const unseatedAliases = entry.rows.person_aliases.filter(
        (a) => !seatedInEntry.has(a.person_key),
      );
      const unseatedLinks = (entry.rows.campaign_links ?? []).filter(
        (l) => !seatedInEntry.has(l.subject_key),
      );
      entry.rows = {
        ...emptyRows(),
        people: unseatedPeople,
        person_aliases: unseatedAliases,
        campaign_links: unseatedLinks,
      };
    }
  }

  let rows = combineRows(states, assembledGivenNameAliases, {
    powerPhrases: assembledPowerPhrases,
    searchSynonyms: assembledSearchSynonyms,
  });
  assembledGivenNameAliases = [];
  assembledPowerPhrases = [];
  assembledSearchSynonyms = [];
  for (const state of states) {
    if (fallbackScopes.has(state.state)) {
      state.rows = emptyRows();
    } else {
      state.rows = trimStateRowsForCoverage(state.rows, { keepForms: state.state === 'MS' });
    }
  }
  if (restoredMapPhotoAssets !== null) {
    bundleAssets = withAcceptedPhotos(bundleAssets, rows.people, restoredMapPhotoAssets);
    restoredMapPhotoAssets = null;
  }

  if (needsFullFallback) {
    const acceptedVer = acceptedFullVersion(acceptedLoads);
    if (acceptedVer === null) {
      return stop('checks_failed', [...flattenStateFailures(), ...nationFailures]);
    }
    if (acceptedLoads?.status === 'stale') {
      ctx.log.warn('bundle.state_fallback_stale_receipt', {
        acceptedVersion: acceptedVer,
        failedStates: [...stateFailures.keys(), ...(nationFailures.length > 0 ? ['US'] : [])].sort(
          byteOrder,
        ),
      });
    }
    const pendingFallbackGeometry = new Map<string, readonly BGeometry[]>();
    let loaded: Awaited<ReturnType<typeof readAcceptedEdition>> | null = await readAcceptedEdition(
      ctx,
      acceptedVer,
      fallbackScopes,
      {
        includeFilings: withFilings && failedSet.size > 0,
        includeElectorContests: nationFailures.length > 0,
        onGeometryState: async (scope, bytes, expectedSha256) => {
          const summary = await spill.spillVerifiedGeometryBytes(scope, bytes, expectedSha256);
          if (summary === null) return false;
          pendingFallbackGeometry.set(scope, summary);
          return true;
        },
      },
    );
    if (!loaded.ok) {
      if (stateFailures.size > 0) {
        ctx.log.error('bundle.state_fallback_unavailable', {
          failedStates: [...failedSet].sort(byteOrder),
          acceptedVersion: acceptedVer,
          reason: loaded.reason,
        });
      }
      if (nationFailures.length > 0) {
        ctx.log.error('bundle.nation_fallback_unavailable', {
          reasons: nationFailures,
          acceptedVersion: acceptedVer,
          reason: loaded.reason,
        });
      }
      return stop('checks_failed', [...flattenStateFailures(), ...nationFailures]);
    }
    const targetDatasets = unionDatasets(
      inputs.states.map((s) => s.base.meta),
      new Set(['tiger']),
    );
    const targetVintage = targetDatasets['tiger']?.edition ?? null;
    const generationCheck = checkGenerationCompatibility({
      target: {
        schemaVersion: BUNDLE_SCHEMA_VERSION,
        schemaRevision: deps.writerRevision,
        districtMapVintage: targetVintage,
      },
      reused: {
        schemaVersion: loaded.edition.manifest.schema_version,
        schemaRevision: loaded.edition.manifest.schema_revision,
        districtMapVintage: loaded.edition.manifest.tiger_vintage,
      },
      reusedStates: [...failedSet],
    });
    if (!generationCheck.compatible) {
      ctx.log.error('bundle.generation_incompatible', {
        failedStates: [...failedSet].sort(byteOrder),
        acceptedVersion: acceptedVer,
        reasons: generationCheck.reasons,
      });
      return stop('checks_failed', [...flattenStateFailures(), ...generationCheck.reasons]);
    }
    const accepted = soundAcceptedRows(
      loaded.edition.rows,
      fallbackScopes,
      {
        people:
          failedFreshPeople.length === 0 ? rows.people : [...rows.people, ...failedFreshPeople],
      },
      ctx.today,
      (state) => unseatedOfState(fallbackHistory, state),
      { strictEndedTermStates: holderDropFallbackStates },
    );
    failedFreshPeople = [];
    logHeld(accepted.heldRows);
    logCleared(accepted.clearedRows);
    addCuts(cuts, accepted.cuts);
    if (accepted.failures.length > 0) {
      const reasons = accepted.failures.map(({ reason }) => reason);
      ctx.log.error('bundle.state_fallback_unavailable', {
        failedStates: [...fallbackScopes].sort(byteOrder),
        acceptedVersion: acceptedVer,
        reason: reasons.join(','),
      });
      return stop('checks_failed', [...flattenStateFailures(), ...nationFailures, ...reasons]);
    }
    noteUnseated(nextFallbackHistory.states, accepted.people);
    dropped.push(...accepted.dropped);
    const loadedVersion = loaded.edition.version;
    let loadedFilings = loaded.edition.filings;
    let loadedElectorContests = loaded.edition.electorContests;
    let loadedPhotoAssets: AcceptedEdition['photoAssets'] | null = loaded.edition.photoAssets;
    // Release raw accepted edition tables before splicing `accepted.rows` into `rows`.
    loaded = null;
    rows = applyStateFallbacks(rows, accepted.rows, fallbackScopes, { consumeInputs: true });
    for (const [scope, summary] of pendingFallbackGeometry) {
      geometryByState.set(scope, summary);
    }
    pendingFallbackGeometry.clear();
    if (withFilings && failedSet.size > 0) {
      filingRows = [
        ...filingRows.filter((row) => !failedSet.has(row.state)),
        ...soundRows(
          'filings',
          loadedFilings.filter((row) => failedSet.has(row.state)),
          cuts,
        ),
      ];
    }
    loadedFilings = [];
    if (nationFailures.length > 0) {
      assembledElectorContests = [...loadedElectorContests];
      ctx.log.warn('bundle.nation_fallback_used', {
        state: 'US',
        acceptedVersion: loadedVersion,
        reasons: nationFailures,
      });
      checks.push({
        name: 'nation_fallback_alarm:US',
        passed: true,
        detail: `warning version=${loadedVersion} reasons=${nationFailures.join(',')}`,
      });
    }
    loadedElectorContests = [];
    bundleAssets = withAcceptedPhotos(bundleAssets, rows.people, loadedPhotoAssets);
    loadedPhotoAssets = null;
    if (failedSet.size > 0) {
      // Exclude failed states' fresh office refs so broken runs cannot collide with registered slugs.
      const failedJurisdictions = new Set<string>();
      for (const state of failedSet) {
        for (const key of assemblyMeta.jurisdictionKeysByState.get(state) ?? []) {
          failedJurisdictions.add(key);
        }
      }
      bundleOfficeRefs = new Map(
        [...bundleOfficeRefs].filter(([, ref]) => !failedJurisdictions.has(ref.jurisdiction_key)),
      );
      const exceededSet = new Set(policy.exceededStates);
      for (const state of [...failedSet].sort(byteOrder)) {
        fallenBackStates.add(state);
        const streak = policy.streaks.get(state) ?? 1;
        const reasons = stateFailures.get(state) ?? [];
        ctx.log.warn('bundle.state_fallback_used', {
          state,
          acceptedVersion: loadedVersion,
          consecutiveDays: streak,
          reasons,
        });
        checks.push({
          name: `state_fallback:${state}`,
          passed: true,
          detail: `version=${loadedVersion} consecutive_days=${String(streak)} reasons=${reasons.join(',')}`,
        });
        if (exceededSet.has(state) || holderDropFallbackStates.has(state)) {
          ctx.log.warn('bundle.state_fallback_streak_alarm', {
            state,
            acceptedVersion: loadedVersion,
            consecutiveDays: streak,
            reasons,
          });
          checks.push(
            partBehindCheck({
              kind: 'state',
              name: state,
              since: nextFallbackHistory.states[state]?.first_day ?? ctx.today,
              days: streak,
              version: loadedVersion,
            }),
          );
        }
      }
    }
  }
  if (opts.kind === 'full' && additiveHeldByState.size > 0) {
    const activeAdditiveHeld = new Map<string, ReadonlySet<StageId>>();
    for (const [state, stages] of additiveHeldByState) {
      if (!fallenBackStates.has(state)) {
        activeAdditiveHeld.set(state, stages);
      }
    }
    if (activeAdditiveHeld.size > 0) {
      const flattenAdditiveHeld = (): string[] =>
        [...activeAdditiveHeld.keys()]
          .sort(byteOrder)
          .flatMap((state) =>
            [...(activeAdditiveHeld.get(state) ?? [])]
              .sort(byteOrder)
              .map((stage) => `stage_file_held:${state}:${stage}`),
          );
      const acceptedVer = acceptedFullVersion(acceptedLoads);
      if (acceptedVer === null) {
        ctx.log.error('bundle.additive_fallback_unavailable', {
          heldStates: [...activeAdditiveHeld.keys()].sort(byteOrder),
          reason: acceptedLoads?.status ?? 'no_accepted_full',
        });
        return stop('checks_failed', flattenAdditiveHeld());
      }
      const neededAdditiveTables = new Set<StateTableName>();
      for (const stages of activeAdditiveHeld.values()) {
        for (const stage of stages) {
          for (const table of ADDITIVE_STAGE_TABLES[stage] ?? []) {
            neededAdditiveTables.add(table);
          }
        }
      }
      const loaded = await readAcceptedEdition(
        ctx,
        acceptedVer,
        new Set(activeAdditiveHeld.keys()),
        {
          includeGeometry: false,
          includeFilings: false,
          includeElectorContests: false,
          includePhotoAssets: false,
          ...(neededAdditiveTables.size > 0 ? { tables: neededAdditiveTables } : {}),
        },
      );
      if (!loaded.ok) {
        ctx.log.error('bundle.additive_fallback_unavailable', {
          heldStates: [...activeAdditiveHeld.keys()].sort(byteOrder),
          acceptedVersion: acceptedVer,
          reason: loaded.reason,
        });
        return stop('checks_failed', flattenAdditiveHeld());
      }
      const applied = applyAdditiveFallbacks(rows, loaded.edition.rows, activeAdditiveHeld, {
        consumeAccepted: true,
      });
      rows = applied.rows;
      for (const item of applied.carried) {
        ctx.log.warn('bundle.additive_stage_carried_forward', {
          state: item.state,
          stage: item.stage,
          acceptedVersion: loaded.edition.version,
          count: item.count,
        });
      }
    }
  }
  assemblyMeta.jurisdictionKeysByState.clear();
  // What a state that fell back left out may still be named by the others.
  rows = withoutDropped(rows, dropped, cuts);
  // The nation's elector contests, kept against its offices and elections after step 4
  // and a fallback.
  const nation = states.find((state) => state.state === nationState);
  let electorContests = keepElectorContests(
    soundRows('elector_contests', assembledElectorContests, cuts),
    rows,
  );
  assembledElectorContests = [];
  if (nation !== undefined) {
    nation.counts['elector_contests_without_office'] = electorContests.dropped;
    nation.counts['elector_contests'] = electorContests.contests.length;
  }
  if (opts.kind === 'full') {
    for (const entry of [...states].sort((a, b) => byteOrder(a.state, b.state))) {
      if (entry.state === nationState) continue;
      if (fallenBackStates.has(entry.state)) {
        const prior = prevDoubles.checks.get(entry.state);
        if (prior !== undefined) checks.push(prior);
        continue;
      }
      const doubles = doublePeopleByState.get(entry.state) ?? doublePeople(entry.rows);
      checks.push(doublePeopleManifestCheck(entry.state, doubles));
    }
    doublePeopleByState.clear();
    const bundleFunnel = summarizeBundleDirectoryFunnel({
      states: states
        .filter((state) => !fallenBackStates.has(state.state))
        .map((state) => ({
          state: state.state,
          offices: state.rows.offices,
          officeholders: state.rows.officeholders,
          directoryFunnel: assemblyMeta.directoryFunnelByState.get(state.state) ?? [],
        })),
      rampDroppedOffices,
      previousHolders,
      termEndedDroppedByState,
      ...(fallenBackStates.size > 0 ? { excludedStates: fallenBackStates } : {}),
      ...(opts.expectedTurnoverStates !== undefined
        ? { expectedTurnoverStates: opts.expectedTurnoverStates }
        : {}),
    });
    previousHolders = null;
    termEndedDroppedByState = new Map();
    emitBundleDirectoryFunnelLogs(ctx.log, bundleFunnel);
    checks.push(...stateHolderDropAlarmChecks(bundleFunnel));
    checks.push(...directoryReaderAlarmChecks(bundleFunnel));
  }
  assemblyMeta.directoryFunnelByState.clear();
  rampDroppedOffices = null;
  // The photos of the people in the edition, and no other: a photo may have been taken from its person.
  const photos = new Set(rows.people.map((person) => person.photo?.asset));
  bundleAssets = bundleAssets.filter(({ path }) => photos.has(`../../${path}`) || photos.has(path));
  // The rows of a state that fell back are older than its list: they prove nothing gone (D-1140).
  // Of such a state the edition carries the older list: by its digest, taken while the rows are still
  // held, the next filings run sees that the newer one is still to publish.
  const olderDigests = new Map<string, string>();
  const filingSources = carried.map(({ snapshot, rowsCount, listed, readAt }) => {
    const older = fallenBackStates.has(snapshot.state)
      ? filingRows.filter((row) => row.source === snapshot.source && row.state === snapshot.state)
      : null;
    if (older !== null) olderDigests.set(snapshot.source, rowsSha256(older));
    return {
      source: snapshot.source,
      state: snapshot.state,
      snapshot: older !== null || rowsCount < listed ? ('none' as const) : ('full' as const),
      fetched_at: readAt,
      rows: older?.length ?? rowsCount,
    };
  });
  const incomplete = await incompleteSources(
    ctx,
    filingSources,
    carried.map(({ snapshot, rowsCount, listed, proven }) => ({
      proven,
      cut: fallenBackStates.has(snapshot.state) ? 0 : listed - rowsCount,
    })),
  );
  checks.push(...incomplete.checks);
  const ms = msFallbackInventory ?? states.find((state) => state.state === 'MS')?.rows;
  const uploadable = distributableForms(
    rows.forms,
    ms,
    ms?.forms.length ? (await loadFormsLibrary('MS', root)).entries : [],
  );
  msFallbackInventory = null;
  if (uploadable.length < rows.forms.length) {
    ctx.log.info('bundle.forms_source_only', { withheld: rows.forms.length - uploadable.length });
    rows.forms = uploadable;
  }
  // The files this writer's revision declares.
  const fullFiles = FULL_FILES.filter((name) => FILE_FIRST_REVISION[name] <= deps.writerRevision);

  // From revision 8, one parties row per key the people, results and filings name (B-parties);
  // each state counts the keys of its rows left out for want of a sourced name.
  const named = withParties
    ? partyRows(
        partyKeys(rows, filingRows),
        assemblyMeta.partyRegister,
        assemblyMeta.datedPartyLabels,
      )
    : { parties: [], missing: [] };
  assemblyMeta.datedPartyLabels = [];
  let parties = { ...named, parties: soundRows('parties', named.parties, cuts) };
  if (withParties) {
    const missing = new Set(parties.missing);
    const filingsByState = new Map<string, typeof filingRows>();
    for (const row of filingRows) {
      const list = filingsByState.get(row.state);
      if (list === undefined) filingsByState.set(row.state, [row]);
      else list.push(row);
    }
    for (const state of states) {
      const baseKeys = precomputedPartyKeys.get(state.state);
      const stateFilings = filingsByState.get(state.state) ?? [];
      const keys =
        baseKeys !== undefined
          ? new Set([...baseKeys, ...partyKeys(emptyRows(), stateFilings)])
          : partyKeys(state.rows, stateFilings);
      state.counts[PARTY_NAME_MISSING] = [...keys].filter((key) => missing.has(key)).length;
    }
    precomputedPartyKeys.clear();
    ctx.log.info('bundle.party_names', {
      named: parties.parties.length,
      missing: parties.missing.length,
    });
  }
  if (opts.kind === 'geometry') {
    states = [];
  } else {
    for (const state of states) {
      state.rows = trimStateRowsForCoverage(state.rows);
    }
  }

  rows.offices = withNoDates(rows.offices, rows.elections, ctx.today, deps.writerRevision);

  // 5. Personal data, integrity and stage 1's checks.
  enter('checks');
  // Before the contact points are judged: the loader judges them by the same site (D-1140).
  if (opts.kind === 'full' && COUNTY_SITE_REVISION <= deps.writerRevision) {
    const listings = inputs.states.flatMap(
      (state) => state.base.meta.datasets[LISTING_DATASET]?.edition ?? [],
    );
    rows.jurisdictions = await withCountySites(ctx, rows.jurisdictions, new Set(listings));
  }
  rows.contact_points = soundRows('contact_points', rows.contact_points ?? [], cuts);
  if (cuts.size > 0) {
    ctx.log.warn('bundle.rows_cut', { cuts: Object.fromEntries([...cuts].sort()) });
    checks.push(rowCutsCheck(cuts));
  }
  const geometryIndex = new Map<string, BGeometry>();
  for (const list of geometryByState.values()) {
    for (const row of list) geometryIndex.set(row.source_key, row);
  }
  const withForms = opts.kind === 'full' && fullFiles.includes('forms');
  const officeTypeIds =
    withForms || wantsContactPoints ? (await loadReferenceIds(root)).officeTypeIds : null;
  if (wantsContactPoints && rows.contact_points.length > 0) {
    const candidateCount = rows.contact_points.length;
    const filtered = filterContactPoints(rows.contact_points, {
      today: ctx.today,
      jurisdictions: rows.jurisdictions,
      offices: rows.offices,
      people: rows.people,
      officeholders: rows.officeholders,
      results: rows.results,
      electorContests: electorContests.contests,
      officeTypeIds,
    });
    rows.contact_points = filtered.kept;
    ctx.log.info('bundle.contact_points_filtered', {
      candidates: candidateCount,
      kept: filtered.kept.length,
      refused: filtered.refusedCount,
      refusedByReason: filtered.refusedByReason,
    });
  } else {
    rows.contact_points = [];
  }
  const extraMergeCandidates =
    opts.kind === 'full' && deps.personMerges !== undefined ? await deps.personMerges() : [];
  const allMergeCandidates = combinePersonMergeCandidates(
    assembledPersonMergeCandidates,
    extraMergeCandidates,
  );
  if (opts.kind === 'full' && allMergeCandidates.length > 0) {
    const builtMerges = buildPersonMerges(allMergeCandidates, {
      people: rows.people,
      offices: rows.offices,
      officeholders: rows.officeholders,
    });
    rows.person_merges = wantsPersonMerges ? [...builtMerges.rows] : [];
    ctx.log.info('bundle.person_merges', {
      candidates: allMergeCandidates.length,
      emitted: rows.person_merges.length,
      verified: builtMerges.rows.length,
      refused: builtMerges.refusedCount,
      refusedByReason: builtMerges.refusedByReason,
    });
    checks.push(personMergesCheck(builtMerges));
  } else {
    rows.person_merges = [];
  }
  const withElectorContests = FILE_FIRST_REVISION.elector_contests <= deps.writerRevision;
  const nationCheck = nationGeometryCheck(inputs);
  const stage1Checks = copyStage1Checks(inputs).filter((check) => {
    const colon = check.name.lastIndexOf(':');
    const state = colon >= 0 ? check.name.slice(colon + 1) : '';
    return !fallenBackStates.has(state);
  });
  const stepChecks = [
    personalDataCheck(withFilings ? { ...rows, filings: filingRows } : rows),
    integrityCheck(rows, geometryIndex, officeTypeIds),
    ...stage1Checks,
    ...(nationCheck === null ? [] : [nationCheck]),
    ...(withElectorContests ? [electorContestsPersonalCheck(electorContests.contests)] : []),
  ];
  const stepFailed = stepChecks.filter((c) => !c.passed).map((c) => c.name);
  if (stepFailed.length > 0) return stop('checks_failed', stepFailed, stepChecks);
  checks.push(...stepChecks.map(manifestCheck));
  checks.push(rampCheck);
  if (fullFiles.includes('results')) {
    checks.push(resultsWithoutOfficeCheck(withoutOffice));
  }

  // The form PDFs the forms file names, each stored once under assets/forms/ (B-assets).
  const forms = withForms ? await formAssets(ctx, rows.forms) : { found: [], missing: [] };
  if (forms.missing.length > 0) {
    for (const sha256 of forms.missing) {
      ctx.log.error('form_asset_missing', { sha256Prefix: hashPrefix(sha256) });
    }
    return stop('form_asset_missing', forms.missing.map(hashPrefix));
  }

  const boundarySources = assemblyMeta.boundarySources;

  // 6. Slugs. A person the registry holds keeps its registered slug whatever its name now gives
  // (PIPE-slugs); then the check. A geometry bundle publishes no office, so it registers no slug.
  enter('slugs');
  const registered = keepRegisteredSlugs(rows.people, await loadSlugRegistry(ctx.bucket, 'people'));
  rows.people = registered.rows;
  ctx.log.info('bundle.person_slugs_kept', { kept: registered.kept });
  const checkSlugs = () =>
    updateSlugRegistries(
      ctx,
      bundleOfficeRefs,
      rows.people,
      opts.dryRun || opts.kind === 'geometry',
      { offices: rows.offices, jurisdictions: rows.jurisdictions },
    );
  let slugs = await checkSlugs();
  // A few clashing offices are left out of the bundle, each with an alarm that says how many
  // officeholders go with it; then what is left is checked again.
  const clashes = clashesToLeaveOut(slugs);
  if (clashes.length > 0) {
    const leftOut = new Set(clashes.map((clash) => clash.slug));
    const holders = new Map<string, number>();
    for (const { office_key: slug } of rows.officeholders) {
      if (leftOut.has(slug)) holders.set(slug, (holders.get(slug) ?? 0) + 1);
    }
    for (const clash of clashes) {
      ctx.log.warn('bundle.office_left_out_alarm', {
        ...clashFields(clash),
        officeholders: holders.get(clash.slug) ?? 0,
      });
    }
    rows = withoutOffices(rows, leftOut);
    for (const state of states) {
      const count = state.rows.offices.filter((office) => leftOut.has(office.slug)).length;
      if (count === 0) continue;
      state.rows = withoutOffices(state.rows, leftOut);
      state.counts['offices_left_out'] = count;
    }
    bundleOfficeRefs = new Map([...bundleOfficeRefs].filter(([slug]) => !leftOut.has(slug)));
    const integrity = integrityCheck(rows, geometryIndex, officeTypeIds);
    if (!integrity.passed) return stop('checks_failed', [integrity.name], [integrity]);
    checks.push({
      name: 'offices_left_out_alarm',
      passed: true,
      detail: `warning offices=${String(leftOut.size)} with_officeholder=${String(holders.size)}`,
    });
    slugs = await checkSlugs();
  }
  if (!slugs.passed) return stop('checks_failed', [slugs.name], [slugs]);
  checks.push(manifestCheck(slugs));

  const sha = await deps.gitSha(root);
  const sources = cachedSources ?? (await loadSources());
  cachedSources = null;
  const hosts = usedHosts(rows, boundarySources);
  const write = async (key: string, body: Uint8Array, type: string) => {
    if (!opts.dryRun) await ctx.bucket.putBytes(key, body, type);
  };

  geometryIndex.clear();
  bundleOfficeRefs.clear();

  // 7. Geometry.
  enter('geometry');
  let geometryVersion: string | null = null;
  let geometryWritten = false;
  {
    const current = await currentManifest(ctx, 'geometry');
    const geometryStates = spill.geometryStates();
    const plan = await spill.planGeometry(zipCentroids, current);
    zipCentroids = [];
    geometryVersion = current?.version ?? null;
    if (plan.changed) {
      const datasets = unionDatasets(
        inputs.states.map((s) => s.base.meta),
        new Set(['tiger', 'cb-state']),
      );
      const vintage = datasets['tiger']?.edition ?? '';
      const manifest = BundleManifestSchema.parse({
        format: 'citizenrun-bundle',
        kind: 'geometry',
        version: newGeometryVersion,
        schema_version: BUNDLE_SCHEMA_VERSION,
        schema_revision: deps.writerRevision,
        created_at: ctx.now.toISOString(),
        git_sha: sha,
        geometry_version: null,
        tiger_vintage: /^\d{4}$/.test(vintage) ? vintage : null,
        states: geometryStates,
        files: plan.files.map(({ name, state, path, sha256, bytes, rows: count }) => ({
          name,
          state,
          path,
          sha256,
          bytes,
          rows: count,
        })),
        assets: [],
        datasets,
        checks: checks.filter((check) => check.name.startsWith('geometry_valid:')),
        filing_sources: [],
        two_source_fields: 0,
        coverage_path: null,
        attribution_path: ATTRIBUTION_FILE,
      });
      for (const file of plan.files) {
        if (file.data !== null) {
          await write(bucketKeys.bundleFile(newGeometryVersion, file.path), file.data, GZIP_TYPE);
        } else if (file.filePath !== null) {
          await write(
            bucketKeys.bundleFile(newGeometryVersion, file.path),
            await spill.readSpilledBytes(file.filePath),
            GZIP_TYPE,
          );
        }
      }
      await write(
        bucketKeys.bundleFile(newGeometryVersion, ATTRIBUTION_FILE),
        text(renderBundleAttribution(manifest, sources, hosts)),
        MARKDOWN_TYPE,
      );
      if (!opts.dryRun) {
        await ctx.bucket.putJson(
          bucketKeys.bundleFile(newGeometryVersion, MANIFEST_FILE),
          manifest,
          BundleManifestSchema,
        );
      }
      geometryVersion = newGeometryVersion;
      geometryWritten = true;
    } else if (opts.kind === 'geometry') {
      ctx.log.info('bundle.unchanged', { kind: 'geometry', geometryVersion });
      return { status: 'unchanged' };
    }
  }
  geometryByState.clear();
  zipCentroids = [];
  await spill.cleanup();

  // 8 and 9. The full bundle's files, ATTRIBUTION.md, coverage, then its manifest.
  enter('files');
  const fileRows: Record<string, number> = {};
  let fullManifest: BundleManifest | null = null;
  const yearEndBaselines =
    opts.kind === 'full' && !opts.dryRun && ctx.today.endsWith('-12-31')
      ? extractBaselineHoldersByState({
          officeholders: rows.officeholders,
          people: new Map(rows.people.map((person) => [person.source_key, person])),
        })
      : null;
  if (opts.kind === 'full') {
    // Compute coverage, attribution summaries and field-report resolutions before streaming tables
    // so per-state row copies (`states`) and each encoded table can be released immediately.
    let resolutions: readonly BFieldReportResolution[] = [];
    if (withResolutions && reportState != null && Object.keys(reportState.reports).length > 0) {
      const neededOffices = new Set<string>();
      const neededElections = new Set<string>();
      const neededTracks = new Set<string>();
      const reportOfficeSlugs = new Set<string>();
      for (const record of Object.values(reportState.reports)) {
        reportOfficeSlugs.add(record.office_slug);
        for (const entry of record.evidence) {
          if (entry.table === 'offices') neededOffices.add(entry.key);
          else if (entry.table === 'elections') neededElections.add(entry.key);
          else neededTracks.add(entry.key);
        }
      }
      const existingReportSlugs = new Set<string>();
      for (const office of rows.offices) {
        if (reportOfficeSlugs.has(office.slug)) existingReportSlugs.add(office.slug);
      }
      resolutions = resolutionRows(
        reportState,
        mergedValueOf(rows, {
          offices: neededOffices,
          elections: neededElections,
          filing_tracks: neededTracks,
        }),
        existingReportSlugs,
      );
    }
    reportState = null;
    const twoSourceCount = twoSourceFields(rows);
    const registerDatasets = usedRegisterDatasets(rows, sources);
    const rules = new Map<
      string,
      { fixtures: number; passing: boolean; newest_source: string | null } | null
    >();
    for (const state of inputs.states) {
      if (deps.rulesFor(state.state) === null) {
        rules.set(state.state, null);
        continue;
      }
      const info = await rulesFixtureInfo(root, state.state);
      rules.set(state.state, {
        fixtures: info.files,
        passing: true,
        newest_source: info.newestRetrievedOn,
      });
    }
    // These diagnostics are independent. An unavailable report must neither block
    // publication nor turn a missing measurement into a confirmed zero.
    const scopes = states.map((s) => s.state);
    const diagnostic = async <T>(name: string, readDiag: () => Promise<T>) => {
      try {
        return await readDiag();
      } catch {
        ctx.log.warn('coverage.input_unavailable', { name });
        return undefined;
      }
    };
    const [filingCoverage, records, conflicts] = await Promise.all([
      withFilings
        ? diagnostic('filings', async () => {
            const open = await bundleWindows(states, ctx.now);
            for (const st of precomputedOpenWindows.states) open.states.add(st);
            for (const j of precomputedOpenWindows.jurisdictions) open.jurisdictions.add(j);
            return loadFilingCoverageInputs(ctx, deps.filingAdapters ?? FILING_ADAPTERS, open);
          })
        : undefined,
      diagnostic('records', () => recordsAsOf(ctx, scopes)),
      diagnostic('conflicts', () => conflictCounts(ctx, scopes)),
    ]);
    const coverage = coverageStats({
      ...(filingCoverage ? { filingCoverage } : {}),
      ...(records ? { records } : {}),
      ...(conflicts ? { conflicts } : {}),
      ...(precomputedRowCoverage.size > 0 ? { precomputedRowCoverage } : {}),
      version: fullVersion,
      now: ctx.now,
      today: ctx.today,
      inputs,
      states,
      templateStates: new Set(templateStates),
      rules,
      blockingChecks: {
        's01-base': s01Base.blockingChecks,
        's02-known': s02Known.blockingChecks,
        's02-coops': s02Coops.blockingChecks,
        's03-templates': deps.stages.s03.blockingChecks,
        's04-expand': deps.stages.s04.blockingChecks,
        's05-deadlines': deps.stages.s05.blockingChecks,
        's09-people': s09People.blockingChecks,
        's07-results': s07Results.blockingChecks,
        's07-money': s07Money.blockingChecks,
        's11-lean': s11Lean.blockingChecks,
        's07-registration': s07Registration.blockingChecks,
      },
      ...(withFilings
        ? {
            filingAdapters: new Map(
              inputs.states.map((state) => [
                state.state,
                filingAdapterCoverage(
                  state.state,
                  deps.filingAdapters ?? FILING_ADAPTERS,
                  state.filings,
                ),
              ]),
            ),
          }
        : {}),
    });
    states = [];
    precomputedRowCoverage.clear();
    precomputedOpenWindows.states.clear();
    precomputedOpenWindows.jurisdictions.clear();

    const clearRowTable = (key: keyof AssembledRows): void => {
      (rows as unknown as Record<string, unknown>)[key] = [];
    };
    const hasOfficeNoDate = rows.offices.some((office) => office.no_date !== undefined);
    const omittedOrFailedReplacements: ReplacementFileName[] = [];
    const shouldEmitReplacement = (
      name: ReplacementFileName,
      rowsCount: number,
      options: {
        readonly readiness?: ReplacementReadiness;
        readonly incompleteStates?: readonly string[];
        readonly allowConfirmedEmpty?: boolean;
      } = {},
    ): boolean => {
      const decision = evaluateReplacementFile({
        name,
        writerRevision: deps.writerRevision,
        readiness: opts.replacementStates?.[name] ?? options.readiness ?? 'ready',
        rowsCount,
        ...(options.incompleteStates !== undefined
          ? { incompleteStates: options.incompleteStates }
          : {}),
        ...(options.allowConfirmedEmpty !== undefined
          ? { allowConfirmedEmpty: options.allowConfirmedEmpty }
          : {}),
      });
      if (decision.emit) return true;
      if (decision.reason !== 'below_writer_revision') {
        omittedOrFailedReplacements.push(name);
        if (decision.check !== null) checks.push(decision.check);
        ctx.log.warn('bundle.replacement_file_omitted', {
          file: name,
          reason: decision.reason,
          rows: rowsCount,
        });
      }
      return false;
    };
    const encodeResilient = async <T>(
      list: readonly T[],
      schema: z.ZodType<T>,
      name: string,
    ): Promise<{ bytes: Uint8Array; sha256: string; rows: number }> =>
      encodeFileAsync(list, schema, name, {
        onInvalidRow: (row, error) => {
          const rawKey = (row as { source_key?: unknown } | null | undefined)?.source_key;
          const key = typeof rawKey === 'string' && rawKey !== '' ? rawKey : '(no key)';
          ctx.log.warn('bundle.row_held', {
            file: name,
            state: 'US',
            source_key: looksPersonal(key) ? '(no key)' : key,
            rule: schemaRule(error),
          });
        },
      });
    const files: BundleManifest['files'] = [];
    for (const name of fullFiles) {
      const list = rows[name] as readonly unknown[];
      clearRowTable(name);
      const encoded = await encodeResilient(list, FILE_SCHEMAS[name], name);
      const path = `${name}.ndjson.gz`;
      await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
      if (isWithholdable(name) && activeWithholds.has(name)) {
        const expires = activeWithholds.get(name) ?? 'none';
        checks.push({
          name: `withheld:${name}`,
          passed: true,
          detail: `rows=${String(encoded.rows)},expires=${expires}`,
        });
        ctx.log.warn('bundle.file_withheld', { name, rows: encoded.rows, expires });
        continue;
      }
      files.push({
        name,
        state: null,
        path,
        sha256: encoded.sha256,
        bytes: encoded.bytes.byteLength,
        rows: encoded.rows,
      });
      fileRows[name] = encoded.rows;
    }
    // Every carried source's rows in one file, after the files of revision 2 (B-filings).
    if (
      withFilings &&
      shouldEmitReplacement('filings', filingRows.length, { allowConfirmedEmpty: true })
    ) {
      const list = filingRows;
      filingRows = [];
      const encoded = await encodeResilient(list, BFilingSchema, 'filings');
      const path = 'filings.ndjson.gz';
      await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
      files.push({
        name: 'filings',
        state: null,
        path,
        sha256: encoded.sha256,
        bytes: encoded.bytes.byteLength,
        rows: encoded.rows,
      });
      fileRows['filings'] = encoded.rows;
    } else {
      filingRows = [];
    }
    // From revision 5, the reports this bundle resolves (B-field_report_resolutions), after
    // filings: every report whose values the merged rows hold; with no state file it has no row.
    if (
      withResolutions &&
      shouldEmitReplacement('field_report_resolutions', resolutions.length, {
        allowConfirmedEmpty: true,
      })
    ) {
      const list = resolutions;
      resolutions = [];
      const encoded = await encodeResilient(
        list,
        BFieldReportResolutionSchema,
        'field_report_resolutions',
      );
      const path = 'field_report_resolutions.ndjson.gz';
      await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
      files.push({
        name: 'field_report_resolutions',
        state: null,
        path,
        sha256: encoded.sha256,
        bytes: encoded.bytes.byteLength,
        rows: encoded.rows,
      });
      fileRows['field_report_resolutions'] = encoded.rows;
    } else {
      resolutions = [];
    }
    // From revision 8, the party names (B-parties), after the resolutions.
    if (
      withParties &&
      shouldEmitReplacement('parties', parties.parties.length, { allowConfirmedEmpty: true })
    ) {
      const list = parties.parties;
      parties = { parties: [], missing: [] };
      const encoded = await encodeResilient(list, BPartySchema, 'parties');
      const path = 'parties.ndjson.gz';
      await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
      files.push({
        name: 'parties',
        state: null,
        path,
        sha256: encoded.sha256,
        bytes: encoded.bytes.byteLength,
        rows: encoded.rows,
      });
      fileRows['parties'] = encoded.rows;
    } else {
      parties = { parties: [], missing: [] };
    }
    // From revision 9, the nation's elector contests (B-elector_contests), after the resolutions.
    if (
      withElectorContests &&
      shouldEmitReplacement('elector_contests', electorContests.contests.length, {
        allowConfirmedEmpty: true,
      })
    ) {
      const list = electorContests.contests;
      electorContests = { contests: [], dropped: 0 };
      const encoded = await encodeResilient(list, BElectorContestSchema, 'elector_contests');
      const path = 'elector_contests.ndjson.gz';
      await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
      files.push({
        name: 'elector_contests',
        state: null,
        path,
        sha256: encoded.sha256,
        bytes: encoded.bytes.byteLength,
        rows: encoded.rows,
      });
      fileRows['elector_contests'] = encoded.rows;
    } else {
      electorContests = { contests: [], dropped: 0 };
    }
    // From revision 11, the registered voters of the districts (B-district_registrations).
    if (
      withRegistrations &&
      shouldEmitReplacement('district_registrations', (rows.district_registrations ?? []).length, {
        allowConfirmedEmpty: true,
      })
    ) {
      const list = rows.district_registrations ?? [];
      clearRowTable('district_registrations');
      const encoded = await encodeResilient(
        list,
        BDistrictRegistrationSchema,
        'district_registrations',
      );
      const path = 'district_registrations.ndjson.gz';
      await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
      files.push({
        name: 'district_registrations',
        state: null,
        path,
        sha256: encoded.sha256,
        bytes: encoded.bytes.byteLength,
        rows: encoded.rows,
      });
      fileRows['district_registrations'] = encoded.rows;
    } else {
      clearRowTable('district_registrations');
    }
    // From revision 15, the report deadlines and the campaign links (B-finance_report_deadlines,
    // B-campaign_links), after the registered voters.
    if (FILE_FIRST_REVISION.finance_report_deadlines <= deps.writerRevision) {
      for (const [name, list, schema] of [
        [
          'finance_report_deadlines',
          rows.finance_report_deadlines ?? [],
          BFinanceReportDeadlineSchema,
        ],
        ['campaign_links', rows.campaign_links ?? [], BCampaignLinkSchema],
      ] as const) {
        if (!shouldEmitReplacement(name, list.length, { allowConfirmedEmpty: true })) {
          clearRowTable(name);
          continue;
        }
        clearRowTable(name);
        const encoded = await encodeResilient(list as readonly unknown[], schema, name);
        const path = `${name}.ndjson.gz`;
        await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
        files.push({
          name,
          state: null,
          path,
          sha256: encoded.sha256,
          bytes: encoded.bytes.byteLength,
          rows: encoded.rows,
        });
        fileRows[name] = encoded.rows;
      }
    }
    // From revision 17, legislative committees and memberships from Open States people data.
    if (FILE_FIRST_REVISION.legislative_committees <= deps.writerRevision) {
      for (const [name, list, schema] of [
        ['legislative_committees', rows.legislative_committees ?? [], BLegislativeCommitteeSchema],
        ['committee_memberships', rows.committee_memberships ?? [], BCommitteeMembershipSchema],
      ] as const) {
        if (!shouldEmitReplacement(name, list.length, { allowConfirmedEmpty: true })) {
          clearRowTable(name);
          continue;
        }
        clearRowTable(name);
        const encoded = await encodeResilient(list as readonly unknown[], schema, name);
        const path = `${name}.ndjson.gz`;
        await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
        files.push({
          name,
          state: null,
          path,
          sha256: encoded.sha256,
          bytes: encoded.bytes.byteLength,
          rows: encoded.rows,
        });
        fileRows[name] = encoded.rows;
      }
    }
    if (
      wantsHistory &&
      shouldEmitReplacement('office_pay_years', rows.office_pay_years.length, {
        readiness: withHistory ? 'ready' : 'partial_input',
        incompleteStates: assemblyMeta.missingHistoryStates,
        allowConfirmedEmpty: true,
      })
    ) {
      const name = 'office_pay_years';
      const list = rows.office_pay_years;
      clearRowTable('office_pay_years');
      const encoded = await encodeResilient(list, BOfficePayYearSchema, name);
      const path = 'office_pay_years.ndjson.gz';
      await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
      files.push({
        name,
        state: null,
        path,
        sha256: encoded.sha256,
        bytes: encoded.bytes.byteLength,
        rows: encoded.rows,
      });
      fileRows[name] = encoded.rows;
    } else {
      clearRowTable('office_pay_years');
    }
    // From revision 35, official contact points; omit cleanly when no rows exist or unready so an
    // empty file is never written.
    const contactPoints = rows.contact_points ?? [];
    clearRowTable('contact_points');
    if (
      wantsContactPoints &&
      shouldEmitReplacement('contact_points', contactPoints.length, { allowConfirmedEmpty: false })
    ) {
      const name = 'contact_points';
      const encoded = await encodeResilient(contactPoints, BContactPointSchema, name);
      const path = 'contact_points.ndjson.gz';
      await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
      files.push({
        name,
        state: null,
        path,
        sha256: encoded.sha256,
        bytes: encoded.bytes.byteLength,
        rows: encoded.rows,
      });
      fileRows[name] = encoded.rows;
    } else {
      clearRowTable('contact_points');
    }
    const revisionParity = checkWriterRevisionParity({
      writerRevision: deps.writerRevision,
      emittedFiles: files.map((file) => ({ name: file.name, rows: file.rows })),
      hasOfficeNoDate,
      omittedOrFailedReplacements,
    });
    if (!revisionParity.compatible) {
      return stop('checks_failed', ['writer_revision_parity']);
    }
    // From revision 42, proof-gated person merges; omit cleanly when no verified pairs exist.
    const personMerges = rows.person_merges ?? [];
    if (wantsPersonMerges && personMerges.length > 0) {
      const name = 'person_merges';
      const encoded = await encodeFileAsync(personMerges, BPersonMergeSchema, name);
      const path = 'person_merges.ndjson.gz';
      await write(bucketKeys.bundleFile(fullVersion, path), encoded.bytes, GZIP_TYPE);
      clearRowTable('person_merges');
      files.push({
        name,
        state: null,
        path,
        sha256: encoded.sha256,
        bytes: encoded.bytes.byteLength,
        rows: encoded.rows,
      });
      fileRows[name] = encoded.rows;
    }
    const manifest = BundleManifestSchema.parse({
      format: 'citizenrun-bundle',
      kind: 'full',
      version: fullVersion,
      schema_version: BUNDLE_SCHEMA_VERSION,
      schema_revision: deps.writerRevision,
      created_at: ctx.now.toISOString(),
      git_sha: sha,
      geometry_version: geometryVersion,
      tiger_vintage: null,
      states: [...new Set([...inputs.states.map((s) => s.state), ...fallenBackStates])].sort(
        byteOrder,
      ),
      files,
      assets: [
        ...bundleAssets.map((asset) => ({
          path: `../../${asset.path}`,
          sha256: asset.sha256,
          kind: 'photo' as const,
          bytes: asset.bytes,
          content_type: 'image/jpeg' as const,
        })),
        ...forms.found.map((asset) => ({
          path: `../../${bucketKeys.asset('forms', asset.sha256, 'pdf')}`,
          sha256: asset.sha256,
          kind: 'form' as const,
          bytes: asset.bytes,
          content_type: 'application/pdf' as const,
        })),
      ].sort((a, b) => byteOrder(a.path, b.path)),
      datasets: unionDatasets(stageMetas(inputs)),
      checks,
      filing_sources: filingSources,
      two_source_fields: twoSourceCount,
      coverage_path: `../../${bucketKeys.coverage(fullVersion)}`,
      attribution_path: ATTRIBUTION_FILE,
    });
    fullManifest = manifest;
    if (!opts.dryRun) {
      adviseOnShrink(ctx, acceptedLoads, manifest.files);
    }
    await write(
      bucketKeys.bundleFile(fullVersion, ATTRIBUTION_FILE),
      text(renderBundleAttribution(manifest, sources, hosts, registerDatasets)),
      MARKDOWN_TYPE,
    );
    if (!opts.dryRun) {
      await ctx.bucket.putJson(bucketKeys.coverage(fullVersion), coverage, CoverageStatsSchema);
      await ctx.bucket.putJson(
        bucketKeys.bundleFile(fullVersion, MANIFEST_FILE),
        manifest,
        BundleManifestSchema,
      );
    }
  }

  // The published full manifest an incremental artifact is measured against, read before the
  // pointer moves.
  const artifactDir = opts.dryRun ? null : (opts.artifactDir ?? null);
  const previousFull =
    artifactDir === null || fullManifest === null ? null : await currentManifest(ctx, 'full');

  // Freeze the immutable cutoff manifest and check the monotonic edition guard BEFORE moving the
  // full pointer so an older full edition can never overwrite a later narrowly scoped update.
  let frozenCutoffManifest: ReturnType<typeof freezeCutoffManifest> | null = null;
  let nextGuardState: ReturnType<typeof emptyEditionGuardState> | null = null;
  if (opts.kind === 'full' && fullManifest !== null) {
    const previousValidRevision = acceptedFullVersion(acceptedLoads);
    const expectedStates = [
      ...new Set([...templateStates, ...inputs.states.map((s) => s.state)]),
    ].sort(byteOrder);
    const cutoffStateInputs: StateCutoffInput[] = inputs.states.map((stateInput) => {
      const reused = fallenBackStates.has(stateInput.state);
      return {
        state: stateInput.state,
        stageMetas: {
          's01-base': stateInput.base.meta,
          's02-known': stateInput.known.meta,
          's02-coops': stateInput.coops.meta,
          's03-templates': stateInput.templates.meta,
          's04-expand': stateInput.expand.meta,
          's05-deadlines': stateInput.deadlines.meta,
          's09-people': stateInput.people.meta,
          ...(stateInput.results ? { 's07-results': stateInput.results.meta } : {}),
          ...(stateInput.money ? { 's07-money': stateInput.money.meta } : {}),
          ...(stateInput.lean ? { 's11-lean': stateInput.lean.meta } : {}),
          ...(stateInput.registration ? { 's07-registration': stateInput.registration.meta } : {}),
        },
        completeness: reused ? 'reused' : 'complete',
        reuseAgeDays: reused ? (policy.streaks.get(stateInput.state) ?? 1) : 0,
        previousValidRevision,
        reason: reused
          ? (stateFailures.get(stateInput.state) ?? ['fallback_reused']).join(',')
          : 'fresh',
      };
    });
    const cutoffTiger = unionDatasets(
      inputs.states.map((s) => s.base.meta),
      new Set(['tiger']),
    )['tiger']?.edition;
    frozenCutoffManifest = freezeCutoffManifest({
      editionVersion: fullVersion,
      day: ctx.today,
      cutoffAt: ctx.now,
      schemaVersion: BUNDLE_SCHEMA_VERSION,
      schemaRevision: deps.writerRevision,
      geometryVersion,
      districtMapVintage: cutoffTiger ?? null,
      scope: { kind: 'full' },
      expectedStates,
      stateInputs: cutoffStateInputs,
      previousValidRevision,
    });
    if (!opts.dryRun) {
      const currentGuard =
        (await readEditionGuardState(ctx.bucket)) ?? emptyEditionGuardState(ctx.now);
      const includedDigests = new Map<string, string>();
      for (const [st, entry] of Object.entries(frozenCutoffManifest.states)) {
        for (const [stageId, dig] of Object.entries(entry.stage_digests)) {
          includedDigests.set(`${st}|${stageId}`, dig.sha256);
        }
      }
      const guardDecision = evaluateEditionPromotion(
        currentGuard,
        {
          kind: 'full',
          version: fullVersion,
          cutoffAt: frozenCutoffManifest.cutoff_at,
          publishedAt: ctx.now.toISOString(),
          cutoffManifestDigest: frozenCutoffManifest.manifest_digest,
          includedDigests,
        },
        ctx.now,
      );
      if (!guardDecision.allowed) {
        ctx.log.error('bundle.monotonic_guard_refused', {
          version: fullVersion,
          reason: guardDecision.reason,
          conflictingVersions: guardDecision.conflictingVersions,
        });
        return stop('checks_failed', [guardDecision.reason, ...guardDecision.conflictingVersions]);
      }
      nextGuardState = guardDecision.nextState;
    }
  }

  // 10. Pointers last: geometry first, then full.
  enter('pointers');
  if (!opts.dryRun) {
    if (geometryWritten && geometryVersion !== null) {
      await ctx.bucket.putJson(
        bucketKeys.pointer('geometry'),
        pointer('geometry', geometryVersion),
        BundlePointerSchema,
      );
    }
    if (opts.kind === 'full') {
      if (frozenCutoffManifest !== null) {
        await writeCutoffManifest(ctx.bucket, frozenCutoffManifest);
      }
      if (nextGuardState !== null) {
        await writeEditionGuardState(ctx.bucket, nextGuardState);
      }
      const fullPointer = pointer('full', fullVersion);
      await ctx.bucket.putJson(bucketKeys.pointer('full'), fullPointer, BundlePointerSchema);
      // After the pointer, each carried source with this version, so an hourly filings run that
      // finds the same rows publishes nothing (PIPE-bundle-writer step 12).
      if (carried.length > 0) {
        const published: PublishedFile = { ...(await readPublished(ctx.bucket)) };
        for (const source of carried) {
          // The rows of the newer list, also where a state that fell back carries the older one.
          published[source.snapshot.source] = {
            state: source.snapshot.state,
            rows: source.listed,
            rows_sha256: olderDigests.get(source.snapshot.source) ?? source.snapshot.rows_sha256,
            version: fullVersion,
            published_at: fullPointer.published_at,
          };
        }
        await writePublished(ctx.bucket, published);
      }
      await incomplete.save();
      if (hasFallbacks(nextFallbackHistory) || hasFallbacks(storedHistory)) {
        await writeFallbackHistory(ctx.bucket, nextFallbackHistory);
      }
      if (yearEndBaselines !== null && yearEndBaselines.size > 0) {
        let savedOffices = 0;
        for (const [state, holders] of yearEndBaselines) {
          await writeHolderBaseline(ctx, {
            period: ctx.today,
            state,
            holders,
            source: 'bundle',
            bundleVersion: fullVersion,
            overwrite: true,
          });
          savedOffices += Object.keys(holders).length;
        }
        ctx.log.info('bundle.holder_baselines_saved', {
          period: ctx.today,
          states: yearEndBaselines.size,
          offices: savedOffices,
          version: fullVersion,
        });
      }
    }
  }
  const oneKnownSeatMultiHolders = countOneKnownSeatMultiHolderOffices(
    rows.offices,
    rows.officeholders,
  );
  ctx.log.info('bundle.one_known_seat_multi_holders', {
    nonPlaceholder: oneKnownSeatMultiHolders.nonPlaceholder,
    placeholder: oneKnownSeatMultiHolders.placeholder,
    total: oneKnownSeatMultiHolders.total,
  });
  const published = {
    status: 'published' as const,
    fullVersion: opts.kind === 'full' ? fullVersion : null,
    geometryVersion: geometryWritten ? geometryVersion : null,
  };
  ctx.log.info('bundle.published', {
    fullVersion: published.fullVersion,
    geometryVersion: published.geometryVersion,
    fileRows,
    assets: bundleAssets.length,
    formAssets: forms.found.length,
    oneKnownSeatMultiHolders: oneKnownSeatMultiHolders.nonPlaceholder,
    dryRun: opts.dryRun,
  });
  // The promotion artifact, after everything is published: a failure here fails the run, and the
  // next run publishes and packs again.
  if (artifactDir !== null && fullManifest !== null) {
    const geometry = await geometryManifest(ctx, fullManifest.geometry_version);
    const { keys, complete } = fullArtifactKeys({
      manifest: fullManifest,
      geometry,
      previous: previousFull,
      all: opts.artifactAll ?? false,
    });
    const written = await writeArtifact(ctx, {
      dir: artifactDir,
      kind: 'full',
      version: fullManifest.version,
      keys,
      complete,
    });
    ctx.log.info('bundle.artifact', { version: fullManifest.version, complete, ...written });
  }
  return published;
}
