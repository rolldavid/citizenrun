// Stage 10a (PIPE-derived, D-945: with every bundle): facts derived from sourced rows by stated
// rules (D-942 O-A): holders from certified results, "not running" from complete candidate lists,
// "term-limited" from role histories, and stated vacancies. It reads stage outputs and the files
// earlier stages stored; it makes no request and never reads the app database.
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  BElectionSchema,
  BFilingTrackSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BResultSchema,
  RefIdSchema,
  nameKeyReadings,
  parseName,
} from '@citizenrun/shared';
import type {
  BElection,
  BFilingTrack,
  BOffice,
  BOfficeholder,
  BPerson,
  BResult,
  NameParts,
} from '@citizenrun/shared';
import { z } from 'zod';
import {
  OfficialPartyRowSchema,
  normalizedSurname,
  samePersonByKnownNickname,
  suffixesConflict,
} from '../sources/state-local-rosters/party-table.ts';
import { readStateFilings } from '../bundle/filings-inputs.ts';
import type { StateFilings } from '../bundle/filings-inputs.ts';
import { S06_EXTRACT_FILES } from '../extract/stage6-files.ts';
import { FILING_ADAPTERS } from '../filings/adapters/index.ts';
import { FILINGS_STAGE } from '../filings/state-files.ts';
import { writeConflicts } from '../lib/conflicts.ts';
import { loadPartisanByLaw } from '../lib/partisan-by-law.ts';
import type { PartisanByLawFile } from '../lib/partisan-by-law.ts';
import { enforcePartisanByLawOnDerivedHolders } from '../people/party.ts';
import { derivePrecinctCommitteeNoWinnerSeats } from './derive/precinct-no-winner.ts';
import {
  loadSpecialElections,
  loadVerifiedHolderChanges,
  loadWinnerHolds,
} from '../lib/data-files.ts';
import type {
  SpecialElectionEntry,
  VerifiedHolderChangeEntry,
  WinnerHoldEntry,
} from '../lib/data-files.ts';
import { FactSchema, factKey } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { dataDir } from '../lib/paths.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { StageId, StageMeta, StageModule, StageResult } from '../lib/runner.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { CONGRESS_DATASET } from '../sources/congress.ts';
import { OPENSTATES_PEOPLE_DATASET } from '../sources/openstates-executive.ts';
import { parseContestTerm } from '../sources/state-results/contest-term.ts';
import { readTemplateOutput } from '../templates/output.ts';
import { priorYearEndPeriod, readHolderBaseline } from './derive/baseline.ts';
import type { ContestTermOverride, HoldersInput } from './derive/holders.ts';
import type { OfficialPartyFilingInput } from './derive/party-table.ts';
import type { OfficeGeo } from './derive/promoted-vacancies.ts';
import { legistarClientOf, loadHistories, termHistory } from './derive/histories.ts';
import { notRunning } from './derive/not-running.ts';
import type { CoverageLevel, FilingSourceView } from './derive/not-running.ts';
import {
  DERIVE_CHECK,
  DERIVE_COUNTS,
  DERIVE_STAGE,
  DerivedFactSchema,
  PromotedReviewRowSchema,
  S10_DERIVE_FILES,
  SeatStateRowSchema,
  TurnoverEvidenceRowSchema,
  byteOrder,
  bump,
  emptyCounts,
  isCurrentHolder,
} from './derive/output.ts';
import type { Counts, DerivedFact, TurnoverEvidenceRow } from './derive/output.ts';
import { deriveHoldersWithOpenSeats } from './derive/open-seats.ts';
import {
  readPreviousOfficeWatchShadow,
  runOfficeWatchShadowWithPreservation,
} from './derive/office-watch-shadow.ts';
import { seatVotesOf, termLimited, winsByName, wonByAnother } from './derive/term-limited.ts';
import {
  SeatStateInputSchema,
  evaluateSeatStates,
  vacancies,
  vacancyClient,
  vacancyQuote,
} from './derive/vacancies.ts';
import type { SeatStateInput, SpecialVacancyNotice } from './derive/vacancies.ts';
import { KnownSeatVacancyRowSchema, S02_KNOWN_FILES } from './s02-known.ts';
import { RI_NEW_TERM_WATCH_DATE, detectRiCrossOfficeMovers } from './derive/ri-movers.ts';
import type { RiContinuingHolder, RiIncomingWinner } from './derive/ri-movers.ts';
import {
  mergeVerifiedHolderPlacements,
  prepareVerifiedHolderChanges,
} from './derive/holder-changes.ts';
import { applyWinnerHolds } from './derive/winner-holds.ts';
import { matchSpecialElectionRef } from './expand/special-elections.ts';
import {
  buildJurisdictionMatchMap,
  loadUncontestedWinnersForState,
} from './derive/unopposed-holders.ts';
import type { UncontestedLoaderContext } from './derive/unopposed-holders.ts';
import { mergeUnifiedWinnersIntoResults } from './derive/winner-writer.ts';
import type { UnifiedWinnerInput } from './derive/winner-writer.ts';
import { resolveTermStarts } from './shared/term-starts.ts';
import type { TermStartTemplate } from './shared/term-starts.ts';
export { resolveTermStarts };
export type { TermStartTemplate };
import { VacancyRowSchema } from './local/holders.ts';
import {
  LaterVoteRowSchema,
  ListDayRowSchema,
  ListedNameSchema,
  OLDER_THAN_VOTE,
  REPLACED,
  TERM_OVER,
} from './local/later-vote-rows.ts';
import {
  StoredDirectoriesSchema,
  StoredJudgesSchema,
  readRosterSnapshot,
  readRosterState,
} from './local/state.ts';
import type {
  DirectoryHolder,
  RosterRead,
  StoredDirectories,
  StoredJudges,
} from './local/state.ts';
import { S09_LOCAL_FILES } from './s09-local.ts';
import { loadContestTerms, toContestTermRow } from './shared/contest-terms.ts';
import { stateElections } from './shared/elections-io.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { loadSeatVotes } from './shared/seat-votes.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';
import { isDynamicPrintedDate } from './shared/turnover.ts';
import type { EvidenceDateInput } from './shared/turnover.ts';
import { appendAll } from '../lib/arrays.ts';
import type { RunContext } from '../lib/runner.ts';

/** A registered filings source, as far as the not-running rule reads it. */
export type DeriveFilingAdapter = {
  readonly id: string;
  readonly state: string;
  readonly coversLocalOffices: boolean;
};

export type TurnoverInputs = {
  readonly baselineHolderNames?: ReadonlyMap<string, ReadonlySet<string>>;
  readonly turnoverEvidence?: ReadonlyMap<string, EvidenceDateInput>;
};

export type S10Deps = {
  readonly filingAdapters: readonly DeriveFilingAdapter[];
  /** `data/office-types.yaml`: each office type's level. */
  readonly officeLevels: () => Promise<ReadonlyMap<string, string>>;
  /** Optional verified off-ballot / uncontested winners (for example NY § 6-160 party winners or AZ cancellation resolutions) merged before `deriveHolders`. */
  readonly uncontestedWinners?: (
    ctx: RunContext,
    state: string,
    context?: UncontestedLoaderContext,
  ) => Promise<readonly UnifiedWinnerInput[]>;
  /** Optional verified person-level winner holds (`data/winner-holds.yaml`) filtered out before `deriveHolders`. */
  readonly winnerHolds?: () => Promise<readonly WinnerHoldEntry[]>;
  /** Optional explicit seat-state events (`empty_since`, `leaves_on`, `suspended`) for the state. */
  readonly seatEvents?: (ctx: RunContext, state: string) => Promise<readonly SeatStateInput[]>;
  /** Optional pre-turnover baseline names and freshness proof merged with stored roster snapshots. */
  readonly turnoverInputs?: (ctx: RunContext, state: string) => Promise<TurnoverInputs>;
  /** Optional verified special elections (`data/special-elections.yaml`) for vacancy propagation. */
  readonly specialElections?: () => Promise<readonly SpecialElectionEntry[]>;
  /** Optional verified appointments, special winners, and vacancies (`data/verified-holder-changes.yaml`). */
  readonly verifiedHolderChanges?: () => Promise<readonly VerifiedHolderChangeEntry[]>;
  /** Optional partisan-by-law table (`data/partisan-by-law.yaml`) for party-rule enforcement. */
  readonly partisanByLaw?: () => Promise<PartisanByLawFile>;
};

const NATION = 'US';
/** A result whose dataset the results output does not name. */
const RESULTS_DATASET = 'results';

const OfficeTypeLevelSchema = z.looseObject({ id: RefIdSchema, level: z.string().min(1).max(20) });

/** The level of every office type of `data/office-types.yaml`. */
export async function loadOfficeLevels(): Promise<ReadonlyMap<string, string>> {
  const rows = await readYamlFile(
    join(dataDir(), 'office-types.yaml'),
    z.array(OfficeTypeLevelSchema),
  );
  return new Map(rows.map((row) => [row.id, row.level]));
}

/** The level a list must cover for the office: federal, state, else local. */
function coverageLevel(level: string | undefined): CoverageLevel {
  return level === 'federal' || level === 'state' ? level : 'local';
}

function hostOf(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** The dataset of the results output a result was read from: the one with its URL, else its host. */
function datasetOf(meta: StageMeta | null): (result: BResult) => string {
  const entries = Object.entries(meta?.datasets ?? {}).sort(([a], [b]) => byteOrder(a, b));
  const exactUrlMap = new Map<string | null, string>();
  const hostMap = new Map<string, string>();
  for (const [name, entry] of entries) {
    const dataset = name.slice(0, 60);
    if (!exactUrlMap.has(entry.source_url)) {
      exactUrlMap.set(entry.source_url, dataset);
    }
    const host = hostOf(entry.source_url);
    if (host !== null && !hostMap.has(host)) {
      hostMap.set(host, dataset);
    }
  }
  return (result) => {
    const exact = exactUrlMap.get(result.source_url);
    if (exact !== undefined) return exact;
    const host = hostOf(result.source_url);
    if (host !== null) {
      const sameHost = hostMap.get(host);
      if (sameHost !== undefined) return sameHost;
    }
    return RESULTS_DATASET;
  };
}

/**
 * The registered filings sources of the state (the national ones included), each with its newest
 * full snapshot and whether a failure is newer; carried snapshots of unregistered sources cover no
 * level but their rows still name candidates.
 */
function filingSources(
  state: string,
  filings: StateFilings,
  nationFailures: StateFilings['failures'],
  adapters: readonly DeriveFilingAdapter[],
): FilingSourceView[] {
  const failures = [...filings.failures, ...nationFailures];
  const views: FilingSourceView[] = [];
  const registered = adapters.filter(
    (adapter) => adapter.state === state || adapter.state === NATION,
  );
  for (const adapter of registered) {
    const carried = filings.sources.find((source) => source.snapshot.source === adapter.id);
    const newestFailure = failures
      .filter((failure) => failure.source === adapter.id)
      .map((failure) => failure.attempted_at)
      .sort()
      .at(-1);
    const full =
      carried !== undefined &&
      (newestFailure === undefined || newestFailure <= carried.snapshot.fetched_at);
    const covers = new Set<CoverageLevel>(
      adapter.state === NATION
        ? ['federal']
        : ['federal', 'state', ...(adapter.coversLocalOffices ? (['local'] as const) : [])],
    );
    views.push({
      id: adapter.id,
      covers,
      full,
      rowErrors: carried?.snapshot.parse_errors ?? 0,
      url: carried?.snapshot.url ?? null,
      fetchedAt: carried?.snapshot.fetched_at ?? null,
      rows: carried?.rows ?? [],
    });
  }
  for (const carried of filings.sources) {
    if (registered.some((adapter) => adapter.id === carried.snapshot.source)) continue;
    views.push({
      id: carried.snapshot.source,
      covers: new Set(),
      full: true,
      rowErrors: carried.snapshot.parse_errors,
      url: carried.snapshot.url,
      fetchedAt: carried.snapshot.fetched_at,
      rows: carried.rows,
    });
  }
  return views;
}

function sortFacts(facts: readonly DerivedFact[]): DerivedFact[] {
  return [...facts].sort((a, b) => byteOrder(factKey(a), factKey(b)));
}

const OPENSTATES_STALE_CHECKS: ReadonlySet<string> = new Set([
  'openstates_csv_freshness',
  `holder_dates:${OPENSTATES_PEOPLE_DATASET}`,
]);

/** True when a verified roster covers all but at most 10% (or 1 seat) of the body's offices. */
function isCompleteCoverage(total: number, covered: number): boolean {
  if (total === 0 || covered === 0) return false;
  return total - covered <= Math.max(1, Math.floor(total * 0.1));
}

/**
 * Offices covered by a verified complete current roster read for the state:
 * - Congressional seats only when `congress-legislators` is present in `knownDatasets` and current
 *   `bioguide:` holders cover all but at most 10% (or 1 seat) of the state's congressional seats
 * - State legislative chambers only when `openstates-people` is present in `knownDatasets` without
 *   a failed OpenStates freshness/archive check and current `openstates:` holders cover all but at
 *   most 10% (or 1 seat) of the chamber's offices
 * - Any office explicitly marked complete by its reader via `explicitFullRosterOffices`
 *
 * Multi-district local bodies are never inferred from sibling seats having a sourced holder.
 */
export function resolveFullRosterOffices(input: {
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly sourced: readonly BOfficeholder[];
  readonly knownDatasets: Readonly<Record<string, unknown>> | null;
  readonly knownChecks?: readonly { readonly name: string; readonly passed: boolean }[] | null;
  readonly explicitFullRosterOffices?: ReadonlySet<string>;
}): ReadonlySet<string> {
  const out = new Set<string>(input.explicitFullRosterOffices ?? []);

  if (input.knownDatasets?.[CONGRESS_DATASET] !== undefined) {
    const congressOffices = input.offices.filter(
      (o) => o.office_type_id === 'us-house' || o.office_type_id === 'us-senate',
    );
    const congressCurrentSlugs = new Set(
      input.sourced
        .filter((h) => isCurrentHolder(h, input.today) && h.person_key.startsWith('bioguide:'))
        .map((h) => h.office_key),
    );
    const covered = congressOffices.filter((o) => congressCurrentSlugs.has(o.slug)).length;
    if (isCompleteCoverage(congressOffices.length, covered)) {
      for (const office of congressOffices) out.add(office.slug);
    }
  }

  const openStatesCheckFailed =
    input.knownChecks?.some((check) => !check.passed && OPENSTATES_STALE_CHECKS.has(check.name)) ??
    false;
  if (input.knownDatasets?.[OPENSTATES_PEOPLE_DATASET] !== undefined && !openStatesCheckFailed) {
    const openStatesCurrentSlugs = new Set(
      input.sourced
        .filter((h) => isCurrentHolder(h, input.today) && h.person_key.startsWith('openstates:'))
        .map((h) => h.office_key),
    );
    for (const chamber of ['state-senate', 'state-house'] as const) {
      const chamberOffices = input.offices.filter((o) => o.office_type_id === chamber);
      const covered = chamberOffices.filter((o) => openStatesCurrentSlugs.has(o.slug)).length;
      if (isCompleteCoverage(chamberOffices.length, covered)) {
        for (const office of chamberOffices) out.add(office.slug);
      }
    }
  }

  return out;
}

type LoadedTurnover = {
  readonly baselineHolderNames: ReadonlyMap<string, ReadonlySet<string>>;
  readonly turnoverEvidence: ReadonlyMap<string, EvidenceDateInput>;
  readonly rows: readonly TurnoverEvidenceRow[];
};

type UnitBaselineBucket = {
  readonly names: ReadonlySet<string>;
  readonly parts: readonly NameParts[];
};

type SnapshotUrlSummary = {
  readonly hash: string;
  readonly names: ReadonlySet<string>;
  readonly parts: readonly NameParts[];
  readonly partsByReading: ReadonlyMap<string, readonly NameParts[]>;
  readonly partsBySurname: ReadonlyMap<string, readonly NameParts[]>;
  readonly byUnitKey?: ReadonlyMap<string, UnitBaselineBucket>;
  readonly isMultiUnit: boolean;
  readonly capturedOn: string;
};

type CurrentSummaryRow = {
  readonly index: number;
  readonly parts: NameParts | null;
  readonly printedDate: string | null;
  readonly firstSeenOn: string | null;
  readonly readOn: string;
};

type CurrentUrlSummary = {
  readonly hash: string;
  readonly readOn: string;
  readonly printedDate: string | null;
  readonly rows: readonly CurrentSummaryRow[];
  readonly rowsByReading: ReadonlyMap<string, readonly CurrentSummaryRow[]>;
  readonly rowsBySurname: ReadonlyMap<string, readonly CurrentSummaryRow[]>;
};

const MULTI_UNIT_NAME_THRESHOLD = 200;

function pushToIndex<K, V>(index: Map<K, V[]>, key: K, value: V): void {
  let bucket = index.get(key);
  if (bucket === undefined) {
    bucket = [];
    index.set(key, bucket);
  }
  bucket.push(value);
}

function hashSortedLines(lines: readonly string[]): string {
  const digest = createHash('sha256')
    .update([...lines].sort(byteOrder).join('\n'))
    .digest('hex');
  return `sha256:${digest}`;
}

function directoryRowParts(row: DirectoryHolder): NameParts | null {
  if (row.first !== null || row.last !== null) {
    return {
      first: row.first,
      middle: row.middle,
      last: row.last,
      suffix: row.suffix,
      nickname: row.name === null ? null : parseName(row.name, 'auto').nickname,
    };
  }
  return row.name === null ? null : parseName(row.name, 'auto');
}

function summarizeDirectoryBaseline(
  read: RosterRead<StoredDirectories>,
  period: string,
  out: Map<string, SnapshotUrlSummary>,
): void {
  const byUrl = new Map<string, DirectoryHolder[]>();
  for (const row of read.payload.rows) {
    pushToIndex(byUrl, row.source_url, row);
  }
  const capturedOn = period.length === 10 ? period : read.read_on;
  for (const [url, list] of byUrl) {
    if (out.has(url)) continue;
    const names = new Set<string>();
    const parts: NameParts[] = [];
    const partsByReading = new Map<string, NameParts[]>();
    const partsBySurname = new Map<string, NameParts[]>();
    const distinctUnits = new Set<string>();
    const unitBuckets = new Map<string, { names: Set<string>; parts: NameParts[] }>();
    const lines: string[] = [];
    for (const row of list) {
      lines.push(
        [
          row.directory,
          row.unit_name,
          row.office_title ?? '',
          row.seat ?? '',
          row.name ?? '',
          row.quote,
        ].join('|'),
      );
      const unitId = row.unit_key ?? `${row.unit_kind ?? ''}|${row.unit_name.trim().toLowerCase()}`;
      distinctUnits.add(unitId);
      const parsed = directoryRowParts(row);
      if (parsed !== null) {
        parts.push(parsed);
        const readings = nameKeyReadings(parsed);
        for (const reading of readings) {
          names.add(reading);
          pushToIndex(partsByReading, reading, parsed);
        }
        const surname = normalizedSurname(parsed);
        if (surname !== null) pushToIndex(partsBySurname, surname, parsed);
        if (row.unit_key !== undefined && row.unit_key !== null) {
          let unitBucket = unitBuckets.get(row.unit_key);
          if (unitBucket === undefined) {
            unitBucket = { names: new Set<string>(), parts: [] };
            unitBuckets.set(row.unit_key, unitBucket);
          }
          unitBucket.parts.push(parsed);
          for (const reading of readings) unitBucket.names.add(reading);
        }
      }
    }
    out.set(url, {
      hash: hashSortedLines(lines),
      names,
      parts,
      partsByReading,
      partsBySurname,
      ...(unitBuckets.size > 0 ? { byUnitKey: unitBuckets } : {}),
      isMultiUnit: distinctUnits.size > 1 || names.size > MULTI_UNIT_NAME_THRESHOLD,
      capturedOn,
    });
  }
}

function summarizeDirectoryCurrent(
  read: RosterRead<StoredDirectories>,
  out: Map<string, CurrentUrlSummary>,
): void {
  const byUrl = new Map<string, DirectoryHolder[]>();
  for (const row of read.payload.rows) {
    pushToIndex(byUrl, row.source_url, row);
  }
  for (const [url, list] of byUrl) {
    const lines: string[] = [];
    const distinctAsOf = new Set<string>();
    const rows: CurrentSummaryRow[] = [];
    const rowsByReading = new Map<string, CurrentSummaryRow[]>();
    const rowsBySurname = new Map<string, CurrentSummaryRow[]>();
    for (const row of list) {
      lines.push(
        [
          row.directory,
          row.unit_name,
          row.office_title ?? '',
          row.seat ?? '',
          row.name ?? '',
          row.quote,
        ].join('|'),
      );
      if (row.as_of !== undefined) distinctAsOf.add(row.as_of);
      const parsed = directoryRowParts(row);
      const entry: CurrentSummaryRow = {
        index: rows.length,
        parts: parsed,
        printedDate: row.as_of ?? null,
        firstSeenOn: row.first_seen_on ?? null,
        readOn: row.read_on,
      };
      rows.push(entry);
      if (parsed !== null) {
        for (const reading of nameKeyReadings(parsed)) {
          pushToIndex(rowsByReading, reading, entry);
        }
        const surname = normalizedSurname(parsed);
        if (surname !== null) pushToIndex(rowsBySurname, surname, entry);
      }
    }
    out.set(url, {
      hash: hashSortedLines(lines),
      readOn: read.read_on,
      printedDate: distinctAsOf.size === 1 ? ([...distinctAsOf][0] ?? null) : null,
      rows,
      rowsByReading,
      rowsBySurname,
    });
  }
}

function summarizeJudgesBaseline(
  read: RosterRead<StoredJudges>,
  period: string,
  out: Map<string, SnapshotUrlSummary>,
): void {
  const byUrl = new Map<string, StoredJudges['entries'][number]['judge'][]>();
  for (const entry of read.payload.entries) {
    pushToIndex(byUrl, entry.judge.sourceUrl, entry.judge);
  }
  const capturedOn = period.length === 10 ? period : read.read_on;
  for (const [url, list] of byUrl) {
    if (out.has(url)) continue;
    const names = new Set<string>();
    const parts: NameParts[] = [];
    const partsByReading = new Map<string, NameParts[]>();
    const partsBySurname = new Map<string, NameParts[]>();
    const distinctCourts = new Set<string>();
    const lines: string[] = [];
    for (const judge of list) {
      lines.push([judge.court, judge.seatLabel ?? '', judge.name, judge.quote].join('|'));
      distinctCourts.add(judge.court.trim().toLowerCase());
      const parsed =
        judge.first !== null || judge.last !== null
          ? {
              first: judge.first,
              middle: judge.middle,
              last: judge.last,
              suffix: parseName(`X ${judge.suffix ?? ''}`, 'auto').suffix,
              nickname: parseName(judge.name, 'auto').nickname,
            }
          : parseName(judge.name, 'auto');
      parts.push(parsed);
      for (const reading of nameKeyReadings(parsed)) {
        names.add(reading);
        pushToIndex(partsByReading, reading, parsed);
      }
      const surname = normalizedSurname(parsed);
      if (surname !== null) pushToIndex(partsBySurname, surname, parsed);
    }
    out.set(url, {
      hash: hashSortedLines(lines),
      names,
      parts,
      partsByReading,
      partsBySurname,
      isMultiUnit: distinctCourts.size > 1 || names.size > MULTI_UNIT_NAME_THRESHOLD,
      capturedOn,
    });
  }
}

function summarizeJudgesCurrent(
  read: RosterRead<StoredJudges>,
  out: Map<string, CurrentUrlSummary>,
): void {
  const byUrl = new Map<string, StoredJudges['entries'][number]['judge'][]>();
  for (const entry of read.payload.entries) {
    pushToIndex(byUrl, entry.judge.sourceUrl, entry.judge);
  }
  for (const [url, list] of byUrl) {
    const lines: string[] = [];
    const rows: CurrentSummaryRow[] = [];
    const rowsByReading = new Map<string, CurrentSummaryRow[]>();
    const rowsBySurname = new Map<string, CurrentSummaryRow[]>();
    for (const judge of list) {
      lines.push([judge.court, judge.seatLabel ?? '', judge.name, judge.quote].join('|'));
      const parsed =
        judge.first !== null || judge.last !== null
          ? {
              first: judge.first,
              middle: judge.middle,
              last: judge.last,
              suffix: parseName(`X ${judge.suffix ?? ''}`, 'auto').suffix,
              nickname: parseName(judge.name, 'auto').nickname,
            }
          : parseName(judge.name, 'auto');
      const entry: CurrentSummaryRow = {
        index: rows.length,
        parts: parsed,
        printedDate: null,
        firstSeenOn: null,
        readOn: read.read_on,
      };
      rows.push(entry);
      for (const reading of nameKeyReadings(parsed)) {
        pushToIndex(rowsByReading, reading, entry);
      }
      const surname = normalizedSurname(parsed);
      if (surname !== null) pushToIndex(rowsBySurname, surname, entry);
    }
    out.set(url, {
      hash: hashSortedLines(lines),
      readOn: read.read_on,
      printedDate: null,
      rows,
      rowsByReading,
      rowsBySurname,
    });
  }
}

function findMatchedCurrentRow(
  cur: CurrentUrlSummary,
  hParts: NameParts,
  hReadings: readonly string[],
  hSurname: string | null,
): CurrentSummaryRow | undefined {
  let best: CurrentSummaryRow | undefined;
  for (const reading of hReadings) {
    const bucket = cur.rowsByReading.get(reading);
    if (bucket === undefined) continue;
    for (const row of bucket) {
      if (best !== undefined && row.index >= best.index) break;
      if (row.parts !== null && !suffixesConflict(hParts.suffix, row.parts.suffix)) {
        best = row;
        break;
      }
    }
  }
  if (hSurname !== null) {
    const bucket = cur.rowsBySurname.get(hSurname);
    if (bucket !== undefined) {
      for (const row of bucket) {
        if (best !== undefined && row.index >= best.index) break;
        if (row.parts !== null && samePersonByKnownNickname(hParts, row.parts)) {
          best = row;
          break;
        }
      }
    }
  }
  return best;
}

function holderNameParts(person: BPerson | undefined): NameParts | null {
  if (person === undefined) return null;
  const trimmed = person.name.trim().replace(/\s+/gu, ' ').toLowerCase();
  if (
    person.first_name !== null &&
    person.last_name !== null &&
    trimmed.includes(person.last_name.trim().toLowerCase())
  ) {
    return {
      first: person.first_name,
      middle: person.middle_name,
      last: person.last_name,
      suffix: parseName(`X ${person.suffix ?? ''}`, 'auto').suffix,
      nickname: parseName(person.name, 'auto').nickname,
    };
  }
  return parseName(person.name, 'auto');
}

/**
 * Loads pre-turnover baseline holder names and freshness evidence for a state from immutable
 * year-end roster snapshots (`pipeline-state/local-rosters-snapshots/<YYYY-12-31|YYYY-12>/...`)
 * and current stored roster reads, merged with any explicit `extra` turnover inputs.
 */
async function loadTurnoverEvidence(
  ctx: RunContext,
  state: string,
  sourced: readonly BOfficeholder[],
  people: ReadonlyMap<string, BPerson>,
  extra?: TurnoverInputs,
  officeJurisdictionBySlug?: ReadonlyMap<string, string>,
): Promise<LoadedTurnover> {
  const baselineHolderNames = new Map<string, Set<string>>();
  const turnoverEvidence = new Map<string, EvidenceDateInput>();
  const evidenceOfficeByTarget = new Map<string, string>();

  const year = Number(ctx.today.slice(0, 4));
  const candidatePeriods = [`${String(year - 1)}-12-31`, `${String(year - 1)}-12`];
  const baselineByUrl = new Map<string, SnapshotUrlSummary>();
  const currentByUrl = new Map<string, CurrentUrlSummary>();

  for (const period of candidatePeriods) {
    const dirSnap = await readRosterSnapshot(
      ctx,
      period,
      state,
      'directories',
      StoredDirectoriesSchema,
    );
    if (dirSnap !== null) {
      summarizeDirectoryBaseline(dirSnap, period, baselineByUrl);
      break;
    }
  }
  for (const period of candidatePeriods) {
    const judgeSnap = await readRosterSnapshot(ctx, period, state, 'judges', StoredJudgesSchema);
    if (judgeSnap !== null) {
      summarizeJudgesBaseline(judgeSnap, period, baselineByUrl);
      break;
    }
  }
  const dirCurrent = await readRosterState(ctx, state, 'directories', StoredDirectoriesSchema);
  if (dirCurrent !== null) summarizeDirectoryCurrent(dirCurrent, currentByUrl);
  const judgeCurrent = await readRosterState(ctx, state, 'judges', StoredJudgesSchema);
  if (judgeCurrent !== null) summarizeJudgesCurrent(judgeCurrent, currentByUrl);

  for (const holder of sourced) {
    if (!isCurrentHolder(holder, ctx.today)) continue;
    const url = holder.field_meta['person']?.source_url ?? null;
    if (url === null) continue;
    const base = baselineByUrl.get(url);
    const cur = currentByUrl.get(url);
    if (base === undefined && cur === undefined) continue;

    const hParts = holderNameParts(people.get(holder.person_key));
    const hReadings = hParts === null ? [] : nameKeyReadings(hParts);
    const hSurname = hParts === null ? null : normalizedSurname(hParts);

    const holderUnitKey = officeJurisdictionBySlug?.get(holder.office_key);
    const unitBucket =
      base !== undefined && base.isMultiUnit && holderUnitKey !== undefined
        ? base.byUnitKey?.get(holderUnitKey)
        : undefined;
    const scopedUnitBucket =
      unitBucket !== undefined && unitBucket.names.size <= MULTI_UNIT_NAME_THRESHOLD
        ? unitBucket
        : undefined;

    let inBaseline = false;
    let matchedBaselinePart: NameParts | undefined;
    if (base !== undefined && hParts !== null) {
      if (scopedUnitBucket !== undefined) {
        inBaseline =
          hReadings.some((k) => scopedUnitBucket.names.has(k)) ||
          scopedUnitBucket.parts.some((p) => samePersonByKnownNickname(hParts, p));
      } else {
        for (const reading of hReadings) {
          const bucket = base.partsByReading.get(reading);
          if (bucket !== undefined && bucket.length > 0) {
            inBaseline = true;
            matchedBaselinePart = bucket[0];
            break;
          }
        }
        if (!inBaseline && hSurname !== null) {
          const bucket = base.partsBySurname.get(hSurname);
          if (bucket !== undefined) {
            matchedBaselinePart = bucket.find((p) => samePersonByKnownNickname(hParts, p));
            inBaseline = matchedBaselinePart !== undefined;
          }
        }
      }
    }

    if (base !== undefined && base.names.size > 0) {
      if (!base.isMultiUnit) {
        const set = baselineHolderNames.get(holder.office_key) ?? new Set<string>();
        for (const name of base.names) set.add(name);
        baselineHolderNames.set(holder.office_key, set);
      } else if (scopedUnitBucket !== undefined && scopedUnitBucket.names.size > 0) {
        const set = baselineHolderNames.get(holder.office_key) ?? new Set<string>();
        for (const name of scopedUnitBucket.names) set.add(name);
        baselineHolderNames.set(holder.office_key, set);
      } else if (matchedBaselinePart !== undefined) {
        const set = baselineHolderNames.get(holder.office_key) ?? new Set<string>();
        for (const reading of nameKeyReadings(matchedBaselinePart)) set.add(reading);
        baselineHolderNames.set(holder.office_key, set);
      }
    }

    const matchedCurrentRow =
      cur !== undefined && hParts !== null
        ? findMatchedCurrentRow(cur, hParts, hReadings, hSurname)
        : undefined;
    const rawPrintedDate = matchedCurrentRow?.printedDate ?? cur?.printedDate ?? null;
    const rowReadOn = matchedCurrentRow?.readOn ?? cur?.readOn ?? null;
    const printedDate = isDynamicPrintedDate(rawPrintedDate, rowReadOn) ? null : rawPrintedDate;
    const unchanged = base !== undefined && cur !== undefined && base.hash === cur.hash;
    const changedToNewPerson =
      base !== undefined && cur !== undefined && base.hash !== cur.hash && !inBaseline;
    const textChangedOn = unchanged
      ? null
      : changedToNewPerson
        ? (matchedCurrentRow?.firstSeenOn ?? cur.readOn)
        : null;

    if (base !== undefined || printedDate !== null) {
      turnoverEvidence.set(holder.source_key, {
        printedDate,
        readOn: rowReadOn,
        textChangedOn,
        baselineTextHash: base?.hash ?? null,
        currentTextHash: cur?.hash ?? null,
        baselineCapturedOn: base?.capturedOn ?? null,
      });
      evidenceOfficeByTarget.set(holder.source_key, holder.office_key);
    }
  }

  if (extra?.baselineHolderNames !== undefined) {
    for (const [slug, names] of extra.baselineHolderNames) {
      const set = baselineHolderNames.get(slug) ?? new Set<string>();
      for (const name of names) set.add(name);
      baselineHolderNames.set(slug, set);
    }
  }
  const holderOfficeByKey = new Map(sourced.map((h) => [h.source_key, h.office_key]));
  if (extra?.turnoverEvidence !== undefined) {
    for (const [targetKey, evidence] of extra.turnoverEvidence) {
      turnoverEvidence.set(targetKey, evidence);
      evidenceOfficeByTarget.set(targetKey, holderOfficeByKey.get(targetKey) ?? targetKey);
    }
  }

  const sortedNamesByOffice = new Map<string, string[]>();
  const getSortedBaselineNames = (officeKey: string): string[] => {
    const cached = sortedNamesByOffice.get(officeKey);
    if (cached !== undefined) return cached;
    const set = baselineHolderNames.get(officeKey);
    const sorted =
      set === undefined || set.size === 0 ? [] : [...set].sort(byteOrder).slice(0, 200);
    sortedNamesByOffice.set(officeKey, sorted);
    return sorted;
  };

  const rows: TurnoverEvidenceRow[] = [];
  const emittedTargets = new Set<string>();
  const emittedOffices = new Set<string>();
  for (const targetKey of [...turnoverEvidence.keys()].sort(byteOrder)) {
    const ev = turnoverEvidence.get(targetKey);
    const officeKey = evidenceOfficeByTarget.get(targetKey);
    if (ev === undefined || officeKey === undefined) continue;
    rows.push(
      TurnoverEvidenceRowSchema.parse({
        target_key: targetKey,
        office_key: officeKey,
        printed_date: ev.printedDate ?? null,
        text_changed_on: ev.textChangedOn ?? null,
        baseline_text_hash: ev.baselineTextHash ?? null,
        current_text_hash: ev.currentTextHash ?? null,
        baseline_captured_on: ev.baselineCapturedOn ?? null,
        baseline_holder_names: getSortedBaselineNames(officeKey),
      }),
    );
    emittedTargets.add(targetKey);
    emittedOffices.add(officeKey);
  }
  for (const slug of [...baselineHolderNames.keys()].sort(byteOrder)) {
    if (emittedOffices.has(slug) || emittedTargets.has(slug)) continue;
    const names = getSortedBaselineNames(slug);
    if (names.length === 0) continue;
    rows.push(
      TurnoverEvidenceRowSchema.parse({
        target_key: slug,
        office_key: slug,
        printed_date: null,
        text_changed_on: null,
        baseline_text_hash: null,
        current_text_hash: null,
        baseline_captured_on: null,
        baseline_holder_names: names,
      }),
    );
    emittedOffices.add(slug);
  }

  return { baselineHolderNames, turnoverEvidence, rows };
}

/** Stage 10a with the filings sources and office levels `deps` gives. */
export function makeS10Derive(deps: S10Deps): StageModule {
  return {
    id: DERIVE_STAGE,
    milestone: 11,
    blockingChecks: [],
    async states(ctx) {
      const states = new Set([
        ...(await listStageStates(ctx, 's02-known')),
        ...(await listStageStates(ctx, 's04-expand')),
      ]);
      states.delete(NATION);
      return [...states].sort();
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const counts: Counts = emptyCounts();
      const absent = new Set<string>();
      const rows = async <T>(
        stage: StageId,
        file: string,
        schema: z.ZodType<T>,
      ): Promise<readonly T[]> => {
        const found = await loadStageRows(ctx, stage, state, file, schema);
        if (found === null) {
          absent.add(stage);
          return [];
        }
        return found;
      };

      const offices: BOffice[] = [
        ...(await rows('s02-known', 'offices', BOfficeSchema)),
        ...(await rows('s02-coops', 'offices', BOfficeSchema)),
        ...(await rows('s04-expand', 'offices', BOfficeSchema)),
      ];
      const officeRefs: OfficeRefRow[] = [
        ...((await loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
          []),
        ...((await loadStageRows(ctx, 's02-coops', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
          []),
        ...((await loadStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
          []),
      ];
      const templateOutput = await readTemplateOutput(ctx, state);
      const termStarts = resolveTermStarts(offices, officeRefs, templateOutput?.template ?? null);
      const sourced: BOfficeholder[] = [];
      const people = new Map<string, BPerson>();
      for (const stage of ['s02-known', 's02-coops', 's09-people', 's09-local'] as const) {
        appendAll(sourced, await rows(stage, 'officeholders', BOfficeholderSchema));
        for (const person of await rows(stage, 'people', BPersonSchema)) {
          people.set(person.source_key, person);
        }
      }
      const elections: BElection[] = stateElections(
        await rows('s02-known', 'elections', BElectionSchema),
        await rows('s04-expand', 'elections', BElectionSchema),
      ).elections;
      const tracks: readonly BFilingTrack[] = await rows(
        's05-deadlines',
        'filing_tracks',
        BFilingTrackSchema,
      );
      const results = await rows('s07-results', 'results', BResultSchema);
      const contestTermRows = await loadContestTerms(ctx, state);
      const contestTerms = new Map<string, ContestTermOverride>(
        contestTermRows.map((row) => [row.result_key, row] as const),
      );
      const resultsMeta = await readStageMeta(ctx.bucket, 's07-results', state);
      const knownMeta = await readStageMeta(ctx.bucket, 's02-known', state);
      const officialPartyRows =
        (await loadStageRows(
          ctx,
          's09-local',
          state,
          'official_party_table',
          OfficialPartyRowSchema,
        )) ?? [];
      const jurisdictions =
        (await loadStageRows(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema)) ?? [];
      const jurisdictionByKey = new Map(jurisdictions.map((j) => [j.source_key, j]));
      const officeRefBySlug = new Map(officeRefs.map((ref) => [ref.slug, ref]));
      const officeGeo = new Map<string, OfficeGeo>();
      for (const office of offices) {
        const ref = officeRefBySlug.get(office.slug);
        const j = jurisdictionByKey.get(office.jurisdiction_key);
        const parentKey = j?.parent_key ?? null;
        const countyFromKey = /^county:(\d{5})$/.exec(office.jurisdiction_key)?.[1] ?? null;
        const countyFromParent =
          parentKey !== null ? (/^county:(\d{5})$/.exec(parentKey)?.[1] ?? null) : null;
        officeGeo.set(office.slug, {
          state,
          jurisdictionKey: office.jurisdiction_key,
          jurisdictionKind: ref?.jurisdiction_kind ?? j?.kind ?? null,
          countyGeoid: ref?.county_geoid ?? countyFromKey ?? countyFromParent,
          parentJurisdictionKey: parentKey,
        });
      }
      const jurisdictionMatchMap = buildJurisdictionMatchMap(jurisdictions, officeRefs);
      const jurisdictionNames = new Map<string, string>();
      const jurisdictionCounties = new Map<string, string>();
      for (const [key, info] of jurisdictionMatchMap) {
        jurisdictionNames.set(key, info.name);
        if (info.county !== undefined && info.county !== null && info.county !== '') {
          jurisdictionCounties.set(key, info.county);
        }
      }
      const uncontestedInputs =
        deps.uncontestedWinners === undefined
          ? []
          : await deps.uncontestedWinners(ctx, state, {
              offices,
              officeRefs,
              jurisdictions,
              sourced,
              people,
            });
      const mergedWinners = mergeUnifiedWinnersIntoResults({
        state,
        offices,
        results,
        winners: uncontestedInputs,
        checkedAt: ctx.now.toISOString(),
        ...(jurisdictionNames.size > 0 ? { jurisdictionNames } : {}),
        ...(jurisdictionCounties.size > 0 ? { jurisdictionCounties } : {}),
      });
      if (mergedWinners.added.length > 0) {
        bump(counts, 'uncontested_winners_merged', mergedWinners.added.length);
        for (const item of uncontestedInputs) {
          const parsed = parseContestTerm(item.winner.officeTitle, {
            electionDate: item.winner.electionDate,
          });
          if (parsed === null || item.winner.electionDate === null) continue;
          const matching = mergedWinners.added.find(
            (addedRow) =>
              addedRow.election_date === item.winner.electionDate &&
              (item.officeSlug === undefined ||
                item.officeSlug === null ||
                addedRow.office_key === item.officeSlug) &&
              (addedRow.candidates ?? []).some((c) => c.name === item.winner.candidateName),
          );
          if (matching !== undefined && !contestTerms.has(matching.source_key)) {
            contestTerms.set(matching.source_key, toContestTermRow(matching.source_key, parsed));
          }
        }
      }
      if (mergedWinners.skipped.length > 0) {
        bump(counts, 'uncontested_winners_skipped', mergedWinners.skipped.length);
      }
      const extractFacts: readonly Fact[] = await rows(
        's06-extract',
        S06_EXTRACT_FILES.facts,
        FactSchema,
      );
      const stated = await rows('s09-local', S09_LOCAL_FILES.vacancies, VacancyRowSchema);
      const localSeatEvents =
        (await loadStageRows(ctx, 's09-local', state, 'seat_events', SeatStateInputSchema)) ?? [];
      const extraSeatEvents =
        deps.seatEvents === undefined ? [] : await deps.seatEvents(ctx, state);
      const seatEvents = [...localSeatEvents, ...extraSeatEvents];
      const knownVacancies =
        (await loadStageRows(
          ctx,
          's02-known',
          state,
          S02_KNOWN_FILES.vacancies,
          KnownSeatVacancyRowSchema,
        )) ?? [];
      const clients = sourced
        .map((holder) => legistarClientOf(holder.person_key))
        .filter((client): client is string => client !== null);
      const vacancyClients = stated
        .map((row) => vacancyClient(row))
        .filter((client): client is string => client !== null);
      const histories = await loadHistories(ctx, state, [...clients, ...vacancyClients]);
      for (const name of histories.absent) absent.add(name);
      const legistarStated = stated.map((row) => ({
        row,
        quote: vacancyQuote(row, histories.sources.legistar, ctx.today),
      }));
      const seatVacancies = evaluateSeatStates({
        today: ctx.today,
        offices,
        knownVacancies,
        legistarVacancies: legistarStated,
        stage6Vacancies: extractFacts,
        seatEvents,
        currentHolders: sourced,
        people,
      });
      if (seatVacancies.reviewQuestions.length > 0) {
        ctx.log.warn('derive.vacancy_review_due', {
          state,
          count: seatVacancies.reviewQuestions.length,
          offices: seatVacancies.reviewQuestions.map((q) => ({
            office_key: q.office_key,
            vacant_until: q.vacant_until,
          })),
        });
      }
      const extraTurnover =
        deps.turnoverInputs === undefined ? undefined : await deps.turnoverInputs(ctx, state);
      const officeJurisdictionBySlug = new Map(offices.map((o) => [o.slug, o.jurisdiction_key]));
      const turnover = await loadTurnoverEvidence(
        ctx,
        state,
        sourced,
        people,
        extraTurnover,
        officeJurisdictionBySlug,
      );
      const fullRosterOffices = resolveFullRosterOffices({
        today: ctx.today,
        offices,
        sourced,
        knownDatasets: knownMeta?.datasets ?? null,
        knownChecks: knownMeta?.checks ?? null,
      });
      const filingsMeta = await readStageMeta(ctx.bucket, FILINGS_STAGE, state);
      if (filingsMeta === null) absent.add(FILINGS_STAGE);
      const filings = await readStateFilings(ctx, state);
      const nationFailures = (await readStateFilings(ctx, NATION)).failures;
      const levels = await deps.officeLevels();
      const candidateFilings: OfficialPartyFilingInput[] = filings.sources.flatMap((source) =>
        source.rows.map((row) => ({ row, checkedAt: source.snapshot.fetched_at })),
      );

      const jurisdictionInfo = new Map<
        string,
        { readonly county: string | null; readonly place: string | null }
      >();
      if (officialPartyRows.length > 0 || candidateFilings.length > 0) {
        const byKey = new Map(jurisdictions.map((j) => [j.source_key, j]));
        for (const j of jurisdictions) {
          if (j.kind === 'county') {
            jurisdictionInfo.set(j.source_key, { county: j.name, place: null });
          } else {
            const parent = j.parent_key === null ? undefined : byKey.get(j.parent_key);
            jurisdictionInfo.set(j.source_key, {
              county: parent?.kind === 'county' ? parent.name : null,
              place: j.name,
            });
          }
        }
      }

      // The Idaho primary elects the precinct officer outright. A missing
      // source stage cannot prove the absence of a replacement or vacancy.
      const idaho =
        state === 'ID' &&
        !['s04-expand', 's06-extract', 's07-results', 's09-local', 's09-people'].some((s) =>
          absent.has(s),
        )
          ? {
              elections,
              blocked: new Set([
                ...stated.map((row) => row.office_key),
                ...extractFacts
                  .filter(
                    (f) =>
                      f.table === 'offices' && f.field === 'vacant_seats_up_next' && f.value !== 0,
                  )
                  .map((f) => f.key),
              ]),
            }
          : undefined;

      const winnerHoldEntries = deps.winnerHolds === undefined ? [] : await deps.winnerHolds();
      const heldWinners = applyWinnerHolds({
        state,
        today: ctx.today,
        offices,
        results: mergedWinners.results,
        holds: winnerHoldEntries,
      });
      if (heldWinners.heldCount > 0) {
        bump(counts, 'winner_holds_applied', heldWinners.heldCount);
      }

      const verifiedChangeEntries =
        deps.verifiedHolderChanges === undefined ? [] : await deps.verifiedHolderChanges();
      const preparedChanges = prepareVerifiedHolderChanges({
        state,
        today: ctx.today,
        offices,
        officeRefs,
        sourced,
        changes: verifiedChangeEntries,
      });
      if (preparedChanges.vacancyCount > 0) {
        bump(counts, 'verified_vacancies_applied', preparedChanges.vacancyCount);
      }

      const baselinePeriod = priorYearEndPeriod(ctx.today);
      const baselineHolderNames = await readHolderBaseline(ctx, baselinePeriod, state);
      if (baselineHolderNames === null) {
        ctx.log.warn('derive.baseline_missing', { state, period: baselinePeriod });
      }

      // The holders of lists that stage 9b found to be of the new term, and the offices whose list is
      // older than the last vote.
      const listDays =
        (await loadStageRows(
          ctx,
          's09-local',
          state,
          S09_LOCAL_FILES.listDays,
          ListDayRowSchema,
        )) ?? [];
      const laterVotes =
        (await loadStageRows(
          ctx,
          's09-local',
          state,
          S09_LOCAL_FILES.laterVotes,
          LaterVoteRowSchema,
        )) ?? [];
      // The names stage 9b holds back: of officers whom others replaced, and of officers whose term
      // is only over, who are often the older winners themselves.
      const replacedOffices = new Set<string>();
      const endedNames = new Map<string, string[]>();
      for (const row of (await loadStageRows(
        ctx,
        's09-local',
        state,
        S09_LOCAL_FILES.listedHolders,
        ListedNameSchema,
      )) ?? []) {
        if (row.office_key === null) continue;
        if (row.reason === REPLACED || row.reason === OLDER_THAN_VOTE) {
          replacedOffices.add(row.office_key);
        } else if (row.reason === TERM_OVER) {
          const names = endedNames.get(row.office_key) ?? [];
          names.push(row.name);
          endedNames.set(row.office_key, names);
        }
      }

      // Merge year-end baseline names from both the holder baseline file and the roster snapshot,
      // and merge turnover evidence from both roster snapshot comparison and stage 9b list_days.
      const mergedBaselineHolderNames = new Map<string, Set<string>>();
      for (const sourceMap of [baselineHolderNames, turnover.baselineHolderNames]) {
        if (sourceMap === null) continue;
        for (const [officeKey, names] of sourceMap) {
          const set = mergedBaselineHolderNames.get(officeKey) ?? new Set<string>();
          for (const name of names) set.add(name);
          mergedBaselineHolderNames.set(officeKey, set);
        }
      }
      const mergedTurnoverEvidence = new Map(turnover.turnoverEvidence);
      for (const row of listDays) {
        const existing = mergedTurnoverEvidence.get(row.holder_key);
        if (existing === undefined) {
          mergedTurnoverEvidence.set(row.holder_key, { textChangedOn: row.listed_on });
        } else if (existing.textChangedOn === null || existing.textChangedOn === undefined) {
          mergedTurnoverEvidence.set(row.holder_key, {
            ...existing,
            textChangedOn: row.listed_on,
          });
        }
      }

      // Step 1: derived holders.
      const holdersInput: HoldersInput = {
        ...(idaho ? { idaho } : {}),
        today: ctx.today,
        state,
        elections,
        offices,
        officeRefs,
        termStarts,
        results: heldWinners.results,
        resultsCheckedAt: resultsMeta?.finished_at ?? ctx.now.toISOString(),
        datasetOf: datasetOf(resultsMeta),
        holders: preparedChanges.sourced,
        people,
        ...(mergedBaselineHolderNames.size > 0
          ? { baselineHolderNames: mergedBaselineHolderNames, baselinePeriod }
          : {}),
        ...(mergedTurnoverEvidence.size > 0 ? { turnoverEvidence: mergedTurnoverEvidence } : {}),
        ...(seatVacancies.vacantOfficeSlugs.size > 0 || preparedChanges.vacantOffices.size > 0
          ? {
              vacantOffices: new Set([
                ...seatVacancies.vacantOfficeSlugs,
                ...preparedChanges.vacantOffices,
              ]),
            }
          : {}),
        ...(seatVacancies.emptySeatByOffice.size > 0
          ? { emptySeatByOffice: seatVacancies.emptySeatByOffice }
          : {}),
        ...(seatVacancies.vacantSeatsByBoard.size > 0
          ? { vacantSeatsByBoard: seatVacancies.vacantSeatsByBoard }
          : {}),
        fullRosterOffices,
        ...(replacedOffices.size > 0 ? { replacedOffices } : {}),
        ...(endedNames.size > 0 ? { endedNames } : {}),
        officeGeo,
        ...(officialPartyRows.length > 0 ? { officialPartyRows } : {}),
        ...(candidateFilings.length > 0 ? { candidateFilings } : {}),
        ...(jurisdictionInfo.size > 0 ? { jurisdictionInfo } : {}),
        ...(contestTerms.size > 0 ? { contestTerms } : {}),
      };
      const holders = deriveHoldersWithOpenSeats(holdersInput, laterVotes);
      if (holders.unresolvedPartialBoards.length > 0) {
        ctx.log.warn('derive.partial_board_unresolved', {
          state,
          count: holders.unresolvedPartialBoards.length,
          boards: holders.unresolvedPartialBoards.map((board) => ({
            office_key: board.officeKey,
            office_title: board.officeTitle,
            seats: board.seats,
            winner_count: board.winnerCount,
            sitting_count: board.sittingCount,
            reason: board.reason,
          })),
        });
      }
      const mergedChanges = mergeVerifiedHolderPlacements({
        today: ctx.today,
        placements: preparedChanges.activePlacements,
        sourced: preparedChanges.sourced,
        sourcedPeople: people,
        derivedPeople: holders.people,
        derivedAliases: holders.aliases,
        derivedHolders: holders.officeholders,
      });
      if (mergedChanges.appliedCount > 0) {
        bump(counts, 'verified_holder_changes_applied', mergedChanges.appliedCount);
      }

      // Enforce partisan-by-law rule across derived holder party facts and derived people:
      // strip any party inferred for nonpartisan or unmarked offices (unless supported by an
      // explicit official appointment proof) and log structured summary counts when any clear.
      const partisanByLawFile = await (deps.partisanByLaw ?? loadPartisanByLaw)();
      const jurisdictionsByKey = new Map(
        jurisdictions.map((j) => [j.source_key, { name: j.name, kind: j.kind }]),
      );
      const templateKeysBySlug = new Map<string, string>();
      for (const ref of officeRefs) {
        if (ref.template_key !== null) templateKeysBySlug.set(ref.slug, ref.template_key);
      }
      const enforcedParty = enforcePartisanByLawOnDerivedHolders({
        state,
        today: ctx.today,
        offices,
        jurisdictions: jurisdictionsByKey,
        templateKeysBySlug,
        holders: [...preparedChanges.sourced, ...mergedChanges.officeholders],
        people: mergedChanges.people,
        partyFacts: holders.partyFacts,
        partyFusionLines: holders.partyFusionLines,
        partyDisagreements: holders.partyDisagreements,
        partisanByLaw: partisanByLawFile,
      });
      if (holders.partyDisagreements.length > 0) {
        bump(counts, 'party_disagreements_logged', holders.partyDisagreements.length);
        ctx.log.warn('derive.party_disagreements', {
          state,
          count: holders.partyDisagreements.length,
          disagreements: holders.partyDisagreements.map((d) => ({
            person_key: d.personKey,
            office_key: d.officeKey,
            parties: d.parties,
            sources: d.sources,
          })),
        });
      }
      if (enforcedParty.summary.total_cleared > 0) {
        bump(counts, 'party_cleared_by_law', enforcedParty.summary.total_cleared);
        ctx.log.info('derive.party_by_law_enforcement', {
          state,
          ...enforcedParty.summary,
          cleared_holders: enforcedParty.clearedHolders.map((h) => ({
            person_key: h.personKey,
            office_keys: h.officeKeys,
            previous_party: h.previousParty,
            reason: h.reason,
          })),
        });
      }

      // DN-27: Emit per-state and per-office-kind seat vote-outcome & holder-status summary.
      if (holders.seatStatusSummary.totals.total > 0) {
        for (const [outcomeKey, n] of Object.entries(
          holders.seatStatusSummary.totals.vote_outcome,
        )) {
          if (n > 0) bump(counts, `seat_vote_${outcomeKey}`, n);
        }
        for (const [statusKey, n] of Object.entries(
          holders.seatStatusSummary.totals.holder_status,
        )) {
          if (n > 0) bump(counts, `seat_holder_${statusKey}`, n);
        }
        ctx.log.info('derive.seat_outcome_summary', {
          state,
          totals: holders.seatStatusSummary.totals,
          by_state: holders.seatStatusSummary.byState,
          by_office_kind: holders.seatStatusSummary.byOfficeKind,
        });
      }

      // Derive precinct-committee "No one won this seat" rows for PA, WA, and OR (never "vacant").
      const precinctNoWinner = derivePrecinctCommitteeNoWinnerSeats({
        state,
        today: ctx.today,
        offices,
        results: heldWinners.results,
        currentHolders: [...preparedChanges.sourced, ...mergedChanges.officeholders],
        resultsCheckedAt: resultsMeta?.finished_at ?? ctx.now.toISOString(),
      });
      if (precinctNoWinner.count > 0) {
        bump(counts, 'precinct_no_winner_seats', precinctNoWinner.count);
      }

      // Exclude sourced holders vacated by winning a different incompatible office from
      // downstream not-running and term-limited evaluations.
      const vacatedSourcedKeys = new Set(holders.untilFacts.map((fact) => fact.key));
      const activeSourced =
        vacatedSourcedKeys.size === 0
          ? preparedChanges.sourced
          : preparedChanges.sourced.filter((holder) => !vacatedSourcedKeys.has(holder.source_key));

      // Step 2: not running, over every current holder.
      const allPeople = new Map(people);
      for (const person of enforcedParty.people) allPeople.set(person.source_key, person);
      const unflagged = new Map(
        filings.facts
          .filter((fact) => fact.table === 'officeholders' && fact.field === 'not_running')
          .map(({ key, evidence }) => [
            key,
            { url: evidence.source_url, checkedAt: evidence.checked_at },
          ]),
      );
      const running = notRunning({
        today: ctx.today,
        offices,
        levelOf: (office) => coverageLevel(levels.get(office.office_type_id)),
        elections,
        tracks,
        holders: [...activeSourced, ...mergedChanges.officeholders],
        people: allPeople,
        sources: filingSources(state, filings, nationFailures, deps.filingAdapters),
        unflagged,
      });

      // Step 3: term-limited, from the histories the holders' keys name.
      const choiceDays = new Map<string, Set<string>>();
      for (const held of [...elections, ...results]) {
        if (held.kind !== 'general') continue;
        const days = choiceDays.get(held.office_key) ?? new Set();
        choiceDays.set(held.office_key, days.add(held.election_date));
      }
      const winsOf = winsByName(
        mergedWinners.results,
        offices.filter((office) => coverageLevel(levels.get(office.office_type_id)) !== 'local'),
      );
      const lostBy = wonByAnother(
        seatVotesOf(await loadSeatVotes(ctx, state), mergedWinners.results, offices),
      );
      const limited = termLimited(
        {
          today: ctx.today,
          offices,
          choiceDays: (office) => [...(choiceDays.get(office.slug) ?? [])],
          termStarts,
          holders: activeSourced,
          state,
          history: (holder, asked) =>
            termHistory(
              { personKey: holder.person_key, today: ctx.today, ...asked },
              histories.sources,
            ),
          wins: (holder) => winsOf(people.get(holder.person_key)),
          wonByAnother: (holder) => lostBy(people.get(holder.person_key)),
        },
        ctx.now,
      );

      // Step 4: stated vacancies (Legistar, Stage 6 notices, and verified vacant special elections).
      const specialEntries =
        deps.specialElections === undefined ? [] : await deps.specialElections();
      const specialVacancies: SpecialVacancyNotice[] = [];
      const stateVacantSpecials = specialEntries.filter(
        (entry) =>
          entry.state === state &&
          entry.vacant === true &&
          entry.election_date !== null &&
          entry.election_date >= ctx.today,
      );
      if (stateVacantSpecials.length > 0) {
        const officesBySlug = new Map(offices.map((o) => [o.slug, o]));
        const unitsByKey = new Map(
          jurisdictions.map((j) => [
            j.source_key,
            { key: j.source_key, name: j.name, kind: j.kind },
          ]),
        );
        for (const entry of stateVacantSpecials) {
          const ref = matchSpecialElectionRef(entry, officeRefs, officesBySlug, unitsByKey);
          if (ref !== null) {
            specialVacancies.push({
              office_key: ref.slug,
              source_url: entry.source_url,
              quote: entry.quote,
              verified_on: entry.verified_on,
              seats: entry.seats,
            });
          }
        }
      }
      const vacant = vacancies({
        offices,
        legistar: legistarStated,
        stage6: extractFacts,
        ...(specialVacancies.length > 0 ? { specialVacancies } : {}),
      });

      // Observational Rhode Island cross-office mover watch (never vacates or closes any seat).
      if (state === 'RI') {
        const officeBySlug = new Map(offices.map((o) => [o.slug, o]));
        const unitByKey = new Map(jurisdictions.map((j) => [j.source_key, j]));
        const continuing: RiContinuingHolder[] = [];
        for (const holder of [...sourced, ...holders.officeholders]) {
          if (!isCurrentHolder(holder, ctx.today)) continue;
          const office = officeBySlug.get(holder.office_key);
          const unit = office ? unitByKey.get(office.jurisdiction_key) : undefined;
          const person = allPeople.get(holder.person_key);
          if (!office || !unit || !person || unit.kind === 'state') continue;
          continuing.push({
            officeKey: office.slug,
            officeTypeId: office.office_type_id,
            seatLabel: holder.seat_label,
            municipality: unit.name,
            personKey: holder.person_key,
            personName: person.name,
            electedOn: holder.since,
            termEnd: holder.term_end,
          });
        }
        const incoming: RiIncomingWinner[] = [];
        for (const elect of holders.elects) {
          const office = officeBySlug.get(elect.office_key);
          const unit = office ? unitByKey.get(office.jurisdiction_key) : undefined;
          if (!office || !unit || unit.kind === 'state') continue;
          incoming.push({
            officeKey: office.slug,
            officeTypeId: office.office_type_id,
            seatLabel: null,
            municipalities: [unit.name],
            personKey: elect.person_key,
            personName: elect.name,
            electionDate: elect.election_date,
            takesOfficeOn: elect.takes_office_on ?? RI_NEW_TERM_WATCH_DATE,
          });
        }
        const watches = detectRiCrossOfficeMovers({ continuing, winners: incoming });
        if (watches.length > 0) {
          bump(counts, 'ri_mover_watches', watches.length);
        }
      }

      for (const step of [
        holders.counts,
        running.counts,
        limited.counts,
        vacant.counts,
        seatVacancies.counts,
      ]) {
        for (const [name, value] of Object.entries(step)) bump(counts, name, value);
      }
      for (const name of [...absent].sort()) counts[`input_absent:${name}`] = 1;
      const facts = sortFacts([
        ...enforcedParty.partyFacts,
        ...holders.termEndFacts,
        ...holders.termEndedFacts,
        ...holders.untilFacts,
        ...running.facts,
        ...limited.facts,
        ...vacant.facts,
      ]).map((fact) => DerivedFactSchema.parse(fact));

      if (!opts.dryRun) {
        await writeConflicts(ctx, DERIVE_STAGE, state, holders.conflicts);
      }
      const extra = Object.keys(counts)
        .filter((name) => !(DERIVE_COUNTS as readonly string[]).includes(name))
        .sort();
      const detail = [...DERIVE_COUNTS, ...extra]
        .map((name) => `${name}=${String(counts[name] ?? 0)}`)
        .join(' ')
        .slice(0, 2000);
      ctx.log.info('derive.state', { state, ...counts });
      const seatStates = [...seatVacancies.seatStates, ...precinctNoWinner.seatStates]
        .map((row) => SeatStateRowSchema.parse(row))
        .sort(
          (a, b) =>
            byteOrder(a.office_key, b.office_key) ||
            byteOrder(a.seat_label ?? '', b.seat_label ?? '') ||
            byteOrder(a.state, b.state) ||
            byteOrder(a.effective_on ?? '', b.effective_on ?? ''),
        );

      // Shadow-mode office watch upsert and daily due-check generation (non-blocking, preserves
      // prior valid generation on error or failed invariant audit).
      const previousShadow = await readPreviousOfficeWatchShadow(ctx.bucket, state);
      const supersededKeySet = new Set(preparedChanges.supersededSourcedKeys);
      const editionOfficeholders: BOfficeholder[] = [
        ...sourced.filter((row) => !supersededKeySet.has(row.source_key)),
        ...mergedChanges.officeholders,
      ];
      const watchVacancies = seatStates
        .filter(
          (row): row is typeof row & { readonly source_url: string } =>
            row.state === 'empty_since' && row.vacant_as_of !== null && row.source_url !== null,
        )
        .map((row) => ({
          office_key: row.office_key,
          seat_label: row.seat_label,
          start: row.vacant_as_of ?? ctx.today,
          end: null,
          source_url: row.source_url,
          checked_at: row.checked_at,
        }));
      const shadowTransitionKeys = new Set<string>();
      const shadowOverdueKeys = new Set<string>();
      for (const row of seatStates) {
        if (row.state === 'leaves_on' && row.effective_on !== null) {
          shadowTransitionKeys.add(row.office_key);
          if (row.effective_on <= ctx.today) {
            shadowOverdueKeys.add(row.office_key);
          }
        }
      }
      const shadowEditionVersion = `${ctx.today.replaceAll('-', '')}T${ctx.now
        .toISOString()
        .slice(11, 19)
        .replaceAll(':', '')}Z-derive`;
      const shadowGeneration = runOfficeWatchShadowWithPreservation({
        state,
        now: ctx.now.toISOString(),
        today: ctx.today,
        editionVersion: shadowEditionVersion,
        offices,
        officeRefs,
        officeholders: editionOfficeholders,
        elections,
        elects: holders.elects,
        vacancies: watchVacancies,
        previousRecords: previousShadow.records,
        previousMigrations: previousShadow.migrations,
        previousDueChecks: previousShadow.dueChecks,
        previousMeta: previousShadow.meta,
        transitionKeys: shadowTransitionKeys,
        overdueKeys: shadowOverdueKeys,
      });
      if (shadowGeneration.preservedPrevious) {
        ctx.log.warn('derive.office_watch_shadow_preserved_previous', {
          state,
          reason: shadowGeneration.failureReason ?? 'unknown',
          preservedRecords: shadowGeneration.records.length,
        });
      } else if (shadowGeneration.audit !== null && shadowGeneration.dueSummary !== null) {
        ctx.log.info('derive.office_watch_shadow', {
          state,
          active_offices: shadowGeneration.audit.summary.active_offices,
          filled_active_offices: shadowGeneration.audit.summary.filled_active_offices,
          due_offices: shadowGeneration.dueSummary.total_due_offices,
          open_seat_offices: shadowGeneration.dueSummary.open_seat_offices,
          vacancy_followup_offices: shadowGeneration.dueSummary.vacancy_followup_offices,
          unknown_size_offices: shadowGeneration.dueSummary.unknown_size_offices,
          filled_without_route_offices: shadowGeneration.dueSummary.filled_without_route_offices,
          duplicate_watch_keys: shadowGeneration.audit.summary.duplicate_watch_keys,
          slots_balanced: shadowGeneration.audit.summary.slots_balanced,
          dependency_rechecks: shadowGeneration.dependencyPlans?.length ?? 0,
          audit_passed: shadowGeneration.audit.passed,
        });
      }

      const files = [
        await opts.out.writeRows(S10_DERIVE_FILES.people, enforcedParty.people),
        await opts.out.writeRows(S10_DERIVE_FILES.personAliases, mergedChanges.aliases),
        await opts.out.writeRows(S10_DERIVE_FILES.officeholders, mergedChanges.officeholders),
        await opts.out.writeRows(S10_DERIVE_FILES.elects, holders.elects),
        await opts.out.writeRows(S10_DERIVE_FILES.resultStarts, holders.resultStarts),
        await opts.out.writeRows(S10_DERIVE_FILES.facts, facts),
        await opts.out.writeRows(
          S10_DERIVE_FILES.supersededSourced,
          preparedChanges.supersededSourcedKeys.map((holder_key) => ({ holder_key })),
        ),
        await opts.out.writeRows(S10_DERIVE_FILES.seatStates, seatStates),
        await opts.out.writeRows(S10_DERIVE_FILES.turnoverEvidence, turnover.rows),
        await opts.out.writeRows(
          S10_DERIVE_FILES.promotedReview,
          holders.promotedReview.map((item) =>
            PromotedReviewRowSchema.parse({
              old_office_key: item.oldOfficeKey,
              old_office_type_id: item.oldOfficeTypeId,
              new_office_key: item.newOfficeKey,
              new_office_type_id: item.newOfficeTypeId,
              old_holder_key: item.oldHolderKey,
              old_person_key: item.oldPersonKey,
              new_person_key: item.newPersonKey,
              person_name: item.personName,
              effective_date: item.effectiveDate,
              reason: item.reason,
              source_url: item.sourceUrl,
              checked_at: item.checkedAt,
            }),
          ),
        ),
        await opts.out.writeRows(S10_DERIVE_FILES.officeWatch, shadowGeneration.records),
        await opts.out.writeRows(
          S10_DERIVE_FILES.officeWatchMigrations,
          shadowGeneration.migrations,
        ),
        await opts.out.writeRows(S10_DERIVE_FILES.officeWatchDueChecks, shadowGeneration.dueChecks),
        await opts.out.writeRows(
          S10_DERIVE_FILES.officeWatchMeta,
          shadowGeneration.meta === null ? [] : [shadowGeneration.meta],
        ),
      ];
      return {
        files,
        checks: [{ name: DERIVE_CHECK, passed: true, detail }],
        datasets: {},
      };
    },
  };
}

/** Stage 10a with the registered filings adapters, office types, winner holds, and uncontested winners supplier. */
export const s10Derive: StageModule = makeS10Derive({
  filingAdapters: FILING_ADAPTERS,
  officeLevels: loadOfficeLevels,
  uncontestedWinners: loadUncontestedWinnersForState,
  winnerHolds: loadWinnerHolds,
  specialElections: loadSpecialElections,
  verifiedHolderChanges: loadVerifiedHolderChanges,
});
