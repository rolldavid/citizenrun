// Stage 7, results (PIPE-results-money): MEDSL precinct returns of the 2018 to
// 2024 general elections as B-results rows for federal, statewide and legislative offices, and for
// the local contests the contest inventory places (D-942 O-B). Stage 7 owns `results` and writes no
// facts. The district overlap runs in a scratch PostGIS database. The state part adds the official
// results exports of every registered state source (PIPE-results-state, D-322) to the same file,
// keeping the other part's rows; a key both give is merged and a disagreement listed (D-944).
import { join } from 'node:path';
import {
  BDistrictSchema,
  BElectionSchema,
  BElectorContestSchema,
  BGeometrySchema,
  BJurisdictionSchema,
  BOfficeSchema,
  RefIdSchema,
  text,
} from '@citizenrun/shared';
import { BResultSchema } from '@citizenrun/shared';
import { PartySchema, nameKey } from '@citizenrun/shared';
import type {
  BDistrict,
  BElectorContest,
  BResult,
  ElectionKind,
  TurnoutClass,
} from '@citizenrun/shared';
import { classifyTurnout, rulesFor } from '@citizenrun/rules';
import { z } from 'zod';
import { loadParseContext } from '../filings/context.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { ConflictRowSchema, writeConflicts } from '../lib/conflicts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import {
  loadElectoralVotes,
  loadMedslOfficeMap,
  loadParties,
  loadSources,
  sourceHostRules,
} from '../lib/data-files.ts';
import type { PartiesFile } from '../lib/data-files.ts';
import { normaliseParty } from '../lib/party.ts';
import { dataDir } from '../lib/paths.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import {
  ARCHIVES_ELECTORAL_DATASET,
  loadArchivesElectoral,
  parseElectoralResults,
} from '../sources/archives-electoral.ts';
import { DatasetFileMissingError, DatasetUnavailableError } from '../sources/dataset.ts';
import { readStageMeta, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { scratchServerUrl, withScratchDb } from '../lib/scratch-db.ts';
import { readYamlFile } from '../lib/yaml.ts';
import { readTemplateOutput } from '../templates/output.ts';
import { datasetEntry } from '../sources/dataset.ts';
import { MEDSL_LOCAL_DATAVERSE, readMedslLocalRows, readsAsLocal } from '../sources/medsl-local.ts';
import type { MedslLocalRow } from '../sources/medsl-local.ts';
import {
  MEDSL_LOCAL_2018,
  MEDSL_PRIMARY_2018,
  SOURCE_IDS as MEDSL_HISTORY_IDS,
  loadMedslHistorySources,
  medslPrimaryKind,
} from '../sources/medsl-primary.ts';
import type { MedslHistorySource } from '../sources/medsl-primary.ts';
import {
  MEDSL_READ_DATAVERSES,
  MEDSL_YEARS,
  MedslFormatError,
  MedslHeaderError,
  MedslTruncatedError,
  loadMedslYear,
  readMedslRows,
} from '../sources/medsl.ts';
import type { MedslRow, MedslYear, MedslYearSource } from '../sources/medsl.ts';
import { choiceRole } from '../sources/state-results/aggregate.ts';
import {
  DEFAULT_DISCOVERED_CANVASS_STATE_TIMEOUT_MS,
  emitUnverifiedElectionReviewLeads,
  ingestDiscoveredCountyCanvassesForState,
} from '../sources/state-results/discovered-county-canvasses.ts';
import {
  RESULTS_STATES,
  ResultsFormatError,
  STATE_RESULTS_SOURCES,
  isStateExportRow,
  mergeResultRows,
  runStateResults,
} from '../sources/state-results/index.ts';
import { computeStateLocalMatchReport } from '../sources/state-results/contest-accounting.ts';
import {
  listReadableExports,
  readDateTallies,
  readTallies,
} from '../sources/state-results/store.ts';
import type {
  ArchivedContest,
  InventoryResolveContext,
  ResultsState,
} from '../sources/state-results/index.ts';
import { HistoryDateRefusedError, runHistory } from '../sources/state-results/history.ts';
import { loadPastLayer, pastDataset } from '../sources/tiger-past.ts';
import type { PastLayer } from '../sources/tiger-past.ts';
import {
  ContestTally,
  ModeCheck,
  StateFileFederalAccumulator,
  TOTAL_MODE,
  assessStateFileCompleteness,
  buildContestResult,
  candidatesCut,
  contestMagnitude,
  countedVotes,
  dropDuplicateContests,
  dropSpecialsWonByRegularWinner,
  markIncompleteFileContests,
  medslCandidateParty,
  medslKind,
  resultKey,
} from './s07-results-aggregate.ts';
import type {
  BuiltContest,
  HouseClerkBenchmark,
  ModeConflict,
  ModeSums,
  StateFileCompleteness,
  StateFileFederalSummary,
} from './s07-results-aggregate.ts';
import { medslLabelRule } from '../sources/medsl-labels/index.ts';
import type { LabelFeature } from '../sources/medsl-labels/index.ts';
import {
  concurrentTopOffice,
  contestKind,
  emptyDateOffices,
  noteDateOffice,
  positionOfSlug,
  resolveOffice,
  retentionOffices,
  retentionRuleOf,
  senateClassOfSlug,
} from './s07-results-map.ts';
import type {
  DateOffices,
  MapContext,
  MapOffice,
  RetentionOffice,
  Unmapped,
} from './s07-results-map.ts';
import { computeOverlap } from './s07-results-overlap.ts';
import { IndianaTrusteeReturns, inventoryOffices, localOfficeLookup } from './s07-results-local.ts';
import type { InventoryOfficeMetadata } from './s07-results-local.ts';
import type { LocalMapContext, LocalOffice, LocalUnmapped } from './s07-results-local.ts';
import { ContestsInputMissing, DEFAULT_S03_CONTESTS_DEPS } from './s03-contests.ts';
import type { HistoryStageModule } from './s03-contests.ts';
import { loadLocalContestRules } from './contests/rules.ts';
import type { LocalContestRule } from './contests/rules.ts';
import type { UnitIndexEntry } from './contests/resolve.ts';
import {
  ELECTOR_RESULTS_FILE,
  PRESIDENT_DATAVERSE,
  PRESIDENT_SLUG,
  aggregatePresident,
  electorContests,
  electorYearSummary,
  joinElectoral,
} from './s07-results-president.ts';
import type { ArchivesRead, ElectorConflictRow, PopularContest } from './s07-results-president.ts';
import type { CurrentShape, PastShape } from './s07-results-overlap.ts';
import { CERTIFICATION_FILE, CertificationRowSchema } from './deadlines/certification.ts';
import { loadStateElections } from './shared/elections-io.ts';
import {
  OFFICE_REFS_FILE,
  OfficeRefRowSchema,
  OfficeRefUnscheduled,
  toRulesOfficeRef,
} from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';
import {
  DISTRICT_HISTORY,
  districtHistory,
  geometryDigest,
  type DistrictHistory,
} from './shared/district-history.ts';
import { CONTEST_TERMS, loadContestTerms, type ContestTermRow } from './shared/contest-terms.ts';
import { SEAT_VOTES, SeatVotes, loadSeatVotes, type SeatVoteRow } from './shared/seat-votes.ts';
import {
  buildJurisdictionMatchMap,
  loadUncontestedWinnersForState,
} from './derive/unopposed-holders.ts';
import { mergeUnifiedWinnersIntoResults } from './derive/winner-writer.ts';
import { writeResultsPartCompletion } from './s07-results-plan.ts';

/** The files this stage writes, by their `writeRows` names. */
export const S07_RESULTS_FILES = Object.freeze({
  results: 'results',
  unmapped: 'unmapped',
  coverage: 'coverage',
});

/** The blocking check: at least one MEDSL year was read for the state. */
export const MEDSL_YEARS_CHECK = 'medsl_years';

/** The blocking check of the state part: the export could be read in the stored format. */
export const RESULTS_EXPORT_FORMAT_CHECK = 'results_export_format';

/** The blocking check: the state's total results did not drop past the shrink threshold. */
export const RESULTS_SHRINK_CHECK = 'results_shrink';
export const RESULTS_SHRINK_MAX_PCT = 5;
export const RESULTS_SHRINK_MIN_ROWS = 25;

/** The check of the state part, with the export's counts as JSON (PIPE-results-state). */
export const RESULTS_EXPORT_CHECK = 'results_export';

/** Which part a run makes: `medsl`, `state` (the state results exports) or `all` (MEDSL first). */
export type ResultsPart = NonNullable<StageOptions['part']>;

export type S07ResultsDeps = {
  readonly withScratchDb: typeof withScratchDb;
  /** The MEDSL year loader; loadMedslYear unless a test gives another. */
  readonly loadMedslYear?: typeof loadMedslYear;
  /** The state exports' run; runStateResults unless a test gives another. */
  readonly runStateResults?: typeof runStateResults;
  /** The hosts of data/sources.yaml entries with `results_host: true`. */
  readonly resultsHosts?: () => Promise<ReadonlySet<string>>;
  /** Reads the newest stored export of the state; rejects with ResultsFormatError when it is not of its format. */
  readonly readNewestExport?: (ctx: RunContext, state: ResultsState) => Promise<void>;
  /** data/local-contests.yaml; loadLocalContestRules unless a test gives others. */
  readonly loadLocalRules?: () => Promise<readonly LocalContestRule[]>;
  /** The state's units for the inventory resolver; stage 1's jurisdictions and the Census listing by default. */
  readonly loadUnits?: (ctx: RunContext, state: string) => Promise<readonly UnitIndexEntry[]>;
  /**
   * History mode (`results --from <year>`): the state part also asks for every archived election
   * from 1 January of the year on. The run still reads every MEDSL year and every stored export,
   * so the state's output gains the new elections and keeps every older row.
   */
  readonly fromYear?: number;
  /**
   * `results --part state --date <YYYY-MM-DD>` (PIPE-results-state rule 7): the state part reads
   * this one past election of every source of the state instead of its due dates.
   */
  readonly historyDate?: string;
  /** One source's past election; runHistory unless a test gives another. */
  readonly runHistory?: typeof runHistory;
  /** Optional supplier of verified off-ballot unopposed winners merged with ballot precedence. */
  readonly loadUnopposedWinners?: typeof loadUncontestedWinnersForState;
  /** Optional official House Clerk top federal contest benchmarks for precinct file completeness checks. */
  readonly houseClerkBenchmarks?: readonly HouseClerkBenchmark[];
  /** Optional bounded rotating discovered county canvass PDF ingestion hook. */
  readonly ingestDiscoveredCanvasses?: typeof ingestDiscoveredCountyCanvassesForState;
  /** Optional zero-PII unverified election review-lead emitter (`off_ballot_cancel` / `special_election_vacancy`). */
  readonly emitDiscoveredElectionLeads?: typeof emitUnverifiedElectionReviewLeads;
  /** Optional per-state timeout budget (ms) for discovered county canvass PDF ingestion. */
  readonly discoveredCanvassTimeoutMs?: number;
};

/** The check of a history run, with its counts as JSON (`results_history:<ST>` and per source). */
export const RESULTS_HISTORY_CHECK = 'results_history';

/**
 * Reads the newest stored export's tallies (the cache, or a fresh parse). Unreadable county files
 * and unreadable individual sources are logged and held so readable sources for the same state
 * still publish; a ResultsFormatError fails the state only when none of its stored sources can be
 * read.
 */
export async function readNewestExport(ctx: RunContext, state: ResultsState): Promise<void> {
  let readableSources = 0;
  let failedSources = 0;
  let firstFailure: ResultsFormatError | null = null;
  let anyExportFound = false;

  for (const source of STATE_RESULTS_SOURCES[state] ?? []) {
    const sorted = [...(await listReadableExports(ctx, source))].sort((a, b) =>
      byteOrder(b.date, a.date),
    );
    const newest = sorted[0];
    if (newest === undefined) continue;
    anyExportFound = true;
    if (source.severalPerDate === true) {
      const sameDate = sorted.filter((item) => item.date === newest.date);
      const { read, failed } = await readDateTallies(ctx, source, newest.date, sameDate, false);
      for (const problem of failed) {
        const file = problem.stored.objectKey.split('/').at(-1) ?? problem.stored.objectKey;
        const countyFips = /^(\d{5})(?:[-_.]|$)/u.exec(file)?.[1] ?? null;
        ctx.log.warn('results_export.county_held', {
          state,
          source: source.id,
          date: newest.date,
          file,
          ...(countyFips === null ? {} : { county_fips: countyFips }),
          detail: problem.error.message,
        });
      }
      if (read.length > 0 || source.id === 'wi-county-canvass') {
        readableSources += 1;
      } else if (failed.length > 0) {
        failedSources += 1;
        const [first] = failed;
        if (first !== undefined && firstFailure === null) {
          firstFailure = first.error;
        }
        ctx.log.warn('results_export.source_held', {
          state,
          source: source.id,
          date: newest.date,
          detail: first?.error.message ?? 'no county files readable',
        });
      }
      continue;
    }
    try {
      await readTallies(ctx, source, newest);
      readableSources += 1;
    } catch (error) {
      if (!(error instanceof ResultsFormatError)) throw error;
      failedSources += 1;
      if (firstFailure === null) firstFailure = error;
      const file = newest.objectKey.split('/').at(-1) ?? newest.objectKey;
      ctx.log.warn('results_export.source_held', {
        state,
        source: source.id,
        date: newest.date,
        file,
        detail: error.message,
      });
    }
  }

  if (anyExportFound && readableSources === 0 && failedSources > 0 && firstFailure !== null) {
    throw firstFailure;
  }
}

export const UnmappedRowSchema = z.strictObject({
  source_key: z.string().min(1).max(4500),
  year: z.int().min(1900).max(2100),
  dataverse: text(40),
  // A ballot question's text is its office string; MEDSL writes some at over 500 characters. Some
  // files write rows with a blank office (Indiana's 2018), which no office map entry names.
  office: z.union([z.literal(''), text(4000)]),
  district: z.string().max(400),
  reason: z.enum([
    'office_string',
    'district_code',
    'district_overlap',
    'position',
    'senate_special_ambiguous',
    'statewide_ambiguous',
    'no_office',
    // A legislative district string the state's MEDSL label rule cannot place.
    'label',
    // A LOCAL row whose contest the inventory's rules do not place (D-942 O-B).
    'local_unplaced',
  ]),
  rows: z.int().min(1),
});
export type UnmappedRow = z.infer<typeof UnmappedRowSchema>;

export const CoverageRowSchema = z.strictObject({
  name: z.string().min(1).max(200),
  value: z.int().min(0),
});

const OfficeTypeRowSchema = z.looseObject({ id: RefIdSchema, level: z.string().min(1).max(20) });
const READ_DATAVERSES: ReadonlySet<string> = new Set(MEDSL_READ_DATAVERSES);
const HISTORY_DATASETS: ReadonlySet<string> = new Set(MEDSL_HISTORY_IDS);
const CANDIDATE_NAME = text(200);
const PAST_LAYERS: readonly PastLayer[] = ['cd', 'sldu', 'sldl'];
const CURRENT_KEY = /^tiger:(cd|sldu|sldl):/;
const STATE_KEY = /^tiger:state:(\d{2})$/;

/** A state with no complete stage 1 output to find its FIPS code and current districts in. */
export class ResultsInputMissing extends Error {
  override readonly name = 'ResultsInputMissing';

  constructor(state: string, what: string) {
    super(`the state ${state} has no complete ${what}`);
  }
}

type Accumulator = {
  tally: ContestTally;
  datasetId: string;
  sourceUrl: string;
  origin: BuiltContest['origin'];
};

type YearRead = {
  contests: Map<string, Accumulator>;
  unmapped: Map<string, UnmappedRow>;
  counts: Map<string, number>;
  dates: Map<string, DateOffices>;
  /** The precincts whose modes sum to more than their TOTAL, each skipping its contest. */
  modeConflicts: readonly ModeConflict[];
  /** Who won the seats of the legislature, by the district numbers of the year. */
  seats: SeatVotes;
  /** Summed top federal contest totals and distinct county count for this state-year file. */
  federal: StateFileFederalSummary;
  rows: number;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Map<string, number>, name: string, by = 1): void {
  counts.set(name, (counts.get(name) ?? 0) + by);
}

/** A party_simplified label as a party key; OTHER and an empty value are null. */
function partyKey(label: string, parties: PartiesFile): string | null {
  const trimmed = label.trim();
  return trimmed === '' || trimmed.toUpperCase() === 'OTHER'
    ? null
    : normaliseParty(trimmed, parties);
}

function unmappedKey(
  row: Pick<UnmappedRow, 'year' | 'dataverse' | 'office' | 'district' | 'reason'>,
): string {
  return `${String(row.year)}|${row.dataverse}|${row.office}|${row.district}|${row.reason}`;
}

function addUnmapped(
  into: Map<string, UnmappedRow>,
  where: { year: number; dataverse: string; office: string; district: string },
  reason: Unmapped | LocalUnmapped,
  rows: number,
): void {
  const fields = {
    year: where.year,
    dataverse: where.dataverse,
    office: where.office,
    district: where.district,
    reason,
  };
  const key = unmappedKey(fields);
  const known = into.get(key);
  if (known === undefined) {
    into.set(key, UnmappedRowSchema.parse({ source_key: key, ...fields, rows }));
  } else {
    known.rows += rows;
  }
}

/** The map context of a state from its offices and the overlap. */
function mapContext(input: {
  state: string;
  stateFips: string;
  refs: readonly OfficeRefRow[];
  titles: ReadonlyMap<string, string>;
  officeMap: ReadonlyMap<string, string>;
  overlap: ReadonlyMap<string, string>;
  pastFeatures: ReadonlyMap<string, readonly string[]>;
  pastNames: ReadonlyMap<string, readonly LabelFeature[]>;
}): MapContext {
  const senateByClass = new Map<1 | 2 | 3, string>();
  const officesByDistrict = new Map<string, MapOffice[]>();
  const statewideByType = new Map<string, { slug: string; title: string }[]>();
  const seen = new Set<string>();
  for (const ref of input.refs) {
    if (seen.has(ref.slug)) {
      continue;
    }
    seen.add(ref.slug);
    if (ref.office_type_id === 'us-senate') {
      const senateClass = senateClassOfSlug(ref.slug);
      if (senateClass !== null) {
        senateByClass.set(senateClass, ref.slug);
      }
    }
    const inDistrict = officesByDistrict.get(ref.district_key) ?? [];
    inDistrict.push({
      slug: ref.slug,
      officeTypeId: ref.office_type_id,
      position: positionOfSlug(ref.slug),
    });
    officesByDistrict.set(ref.district_key, inDistrict);
    if (ref.jurisdiction_key === `state:${input.state}`) {
      const ofType = statewideByType.get(ref.office_type_id) ?? [];
      ofType.push({ slug: ref.slug, title: input.titles.get(ref.slug) ?? '' });
      statewideByType.set(ref.office_type_id, ofType);
    }
  }
  return {
    state: input.state,
    stateFips: input.stateFips,
    senateByClass,
    officesByDistrict,
    statewideByType,
    officeMap: input.officeMap,
    overlap: input.overlap,
    pastFeatures: input.pastFeatures,
    pastNames: input.pastNames,
    labelRule: medslLabelRule(input.state),
  };
}

/** A precinct name that names a sum of precincts: `District 1 Totals`, `COUNTY TOTALS`, `TOTAL`. */
const AGGREGATE_PRECINCT = /\btotals?\b/i;
/**
 * How far a precinct's count may stand from the sum of the precincts named after it and still be
 * their subtotal: two votes, or one in a hundred of its own count when that is more.
 */
const SUBTOTAL_SLACK_VOTES = 2;
const SUBTOTAL_SLACK_SHARE = 100;
/**
 * The fewest votes a subtotal holds over its county's contests: a few votes in a small precinct
 * match the precincts named after it by chance.
 */
const SUBTOTAL_MIN_VOTES = 100;

/** The contest fields a precinct's rows share with every other precinct of the contest. */
function contestOf(item: MedslRow): string {
  return [
    item.dataverse,
    item.office,
    item.district,
    // Parties can report different modes for the same precinct and candidate (e.g. WRITE-IN).
    ...(medslPrimaryKind(item.stage) === null ? [] : [item.partySimplified.toUpperCase()]),
    item.stage,
    String(item.special),
    item.date,
  ].join('|');
}

/** A precinct's row of one candidate in one contest, whatever its mode; null without a precinct. */
function precinctRowKey(item: MedslRow): string | null {
  if (item.precinctKey === null) {
    return null;
  }
  return `${item.precinctKey}|${contestOf(item)}|${item.candidate}`;
}

/** The end of the county and jurisdiction part of a key (the second `|`). */
function placeEnd(key: string): number {
  return key.indexOf('|', key.indexOf('|') + 1);
}

/** Why a row of the read dataverses is left out of the sums, or `count`. */
export type PrecinctVerdict =
  'count' | 'mode_breakdown' | 'mode_conflict' | 'aggregate_precinct' | 'subtotal_precinct';

export type PrecinctScan = {
  /** The mode rule's judgement of the file: partial breakdowns, and the conflicts that skip a contest. */
  readonly modes: ModeCheck;
  /** What the second pass does with a row of the read dataverses. */
  verdict(item: MedslRow): PrecinctVerdict;
};

/** How a precinct compared with the precincts named after it in one contest. */
type SubtotalMatch = { matched: boolean; votes: number };

/**
 * The precincts of one contest in one county and jurisdiction whose name followed by a space
 * starts other precinct names (`Allendale` beside `Allendale 1` and `Allendale Provisional`), each
 * with whether its count for every candidate is the sum of theirs within the slack. A precinct
 * with no votes says nothing and is left out. Names are judged longest first, so a subtotal inside
 * another (`Englewood Cliffs` inside `Englewood`) is taken out with its precincts before the outer
 * one is summed.
 */
function subtotalMatches(
  precincts: ReadonlyMap<string, ReadonlyMap<string, ModeSums>>,
): ReadonlyMap<string, SubtotalMatch> {
  const names = [...precincts.keys()]
    .filter((name) => !AGGREGATE_PRECINCT.test(name))
    .sort(byteOrder);
  const matches = new Map<string, SubtotalMatch>();
  const subtotals = new Set<string>();
  const longestFirst = names
    .map((name, index) => ({ name, index }))
    .sort((a, b) => b.name.length - a.name.length);
  for (const { name, index } of longestFirst) {
    const parts: string[] = [];
    // Every name that starts with this one sorts right after it.
    for (let next = index + 1; next < names.length; next += 1) {
      const other = names[next] ?? '';
      if (!other.startsWith(name)) {
        break;
      }
      if (other.startsWith(`${name} `)) {
        parts.push(other);
      }
    }
    const inner = parts.filter((part) => subtotals.has(part));
    const summed = parts.filter(
      (part) => !subtotals.has(part) && !inner.some((sub) => part.startsWith(`${sub} `)),
    );
    if (summed.length === 0) {
      continue;
    }
    const own = precincts.get(name);
    const candidates = new Set(own?.keys());
    for (const part of summed) {
      for (const candidate of precincts.get(part)?.keys() ?? []) {
        candidates.add(candidate);
      }
    }
    let ownVotes = 0;
    let within = true;
    for (const candidate of candidates) {
      const votes = countedVotes(own?.get(candidate));
      const sum = summed.reduce(
        (acc, part) => acc + countedVotes(precincts.get(part)?.get(candidate)),
        0,
      );
      ownVotes += votes;
      if (
        Math.abs(votes - sum) >
        Math.max(SUBTOTAL_SLACK_VOTES, Math.floor(votes / SUBTOTAL_SLACK_SHARE))
      ) {
        within = false;
      }
    }
    if (within && ownVotes === 0) {
      continue;
    }
    matches.set(name, { matched: within, votes: ownVotes });
    if (within) {
      subtotals.add(name);
    }
  }
  return matches;
}

/**
 * The subtotal precincts of one county and jurisdiction: a precinct is one when it is its parts'
 * sum in every contest where it has parts and holds at least SUBTOTAL_MIN_VOTES votes over them. A
 * precinct that only shares the start of its name with others (`Wilton` beside `Wilton City`) has
 * its own votes, and matches in no more than a contest or two by chance, so it is kept.
 */
function placeSubtotals(
  contests: ReadonlyMap<string, ReadonlyMap<string, ReadonlyMap<string, ModeSums>>>,
): ReadonlySet<string> {
  const judged = new Map<string, { matched: boolean; votes: number }>();
  for (const precincts of contests.values()) {
    for (const [name, match] of subtotalMatches(precincts)) {
      const seen = judged.get(name) ?? { matched: true, votes: 0 };
      seen.matched &&= match.matched;
      seen.votes += match.votes;
      judged.set(name, seen);
    }
  }
  const out = new Set<string>();
  for (const [name, seen] of judged) {
    if (seen.matched && seen.votes >= SUBTOTAL_MIN_VOTES) {
      out.add(name);
    }
  }
  return out;
}

/**
 * First pass over a year's file: the rows that are not counted, because PIPE-results-money step 4
 * sums votes over precincts and a sum of precincts is not one.
 * - Some files write a precinct's votes once per mode and again as a TOTAL row. Where the other
 *   modes sum to at most the TOTAL they are a breakdown of it, and the TOTAL alone is counted
 *   (`mode_breakdown`, counted `mode_partial`); where they sum to more, the file does not say which
 *   is the count, so every row of that contest is left out (`mode_conflict`) and the precinct listed.
 * - Some write the sum of a county, a district or a jurisdiction as a precinct named for it
 *   (`Camden Totals`, `District 1 Totals`, `TOTAL`); such a row is left out when the same county,
 *   contest and candidate also has precinct rows (`aggregate_precinct`). A county that reports
 *   only its total keeps it.
 * - Some write a municipality's sum under its bare name beside its precincts (`Allendale` beside
 *   `Allendale 1`); such a row is left out when its counts are its precincts' sums
 *   (`subtotal_precinct`).
 */
export async function scanPrecincts(
  lines: AsyncIterable<string>,
  state: string,
  dataverses: ReadonlySet<string> = READ_DATAVERSES,
): Promise<PrecinctScan> {
  // County and jurisdiction, then the contest, then the precinct, then the candidate.
  const places = new Map<string, Map<string, Map<string, Map<string, ModeSums>>>>();
  for await (const raw of readMedslRows(lines, state)) {
    // A row the LOCAL reader yields is scanned under LOCAL, as that reader names it (D-982).
    const item =
      'skip' in raw || raw.dataverse === MEDSL_LOCAL_DATAVERSE || !readsAsLocal(raw)
        ? raw
        : { ...raw, dataverse: MEDSL_LOCAL_DATAVERSE };
    if ('skip' in item || !dataverses.has(item.dataverse) || item.precinctKey === null) {
      continue;
    }
    const end = placeEnd(item.precinctKey);
    const place = item.precinctKey.slice(0, end);
    const name = item.precinctKey.slice(end + 1);
    const contests = places.get(place) ?? new Map<string, Map<string, Map<string, ModeSums>>>();
    places.set(place, contests);
    const contest = contestOf(item);
    const precincts = contests.get(contest) ?? new Map<string, Map<string, ModeSums>>();
    contests.set(contest, precincts);
    const candidates = precincts.get(name) ?? new Map<string, ModeSums>();
    precincts.set(name, candidates);
    const sums = candidates.get(item.candidate) ?? { total: null, other: null };
    candidates.set(item.candidate, sums);
    if (item.mode === TOTAL_MODE) {
      sums.total = (sums.total ?? 0) + item.votes;
    } else {
      sums.other = (sums.other ?? 0) + item.votes;
    }
  }
  const totals = new Set<string>();
  const dropped = new Map<string, 'aggregate_precinct' | 'subtotal_precinct'>();
  const modes = new ModeCheck();
  for (const [place, contests] of places) {
    const subtotals = placeSubtotals(contests);
    for (const [contest, precincts] of contests) {
      const keyOf = (name: string, candidate: string): string =>
        `${place}|${name}|${contest}|${candidate}`;
      const withPrecincts = new Set<string>();
      for (const [name, candidates] of precincts) {
        if (!AGGREGATE_PRECINCT.test(name)) {
          for (const candidate of candidates.keys()) {
            withPrecincts.add(candidate);
          }
        }
      }
      for (const [name, candidates] of precincts) {
        const aggregate = AGGREGATE_PRECINCT.test(name);
        for (const [candidate, sums] of candidates) {
          if (modes.judge(contest, `${place}|${name}`, sums) !== 'one_mode') {
            totals.add(keyOf(name, candidate));
          }
          if (aggregate && withPrecincts.has(candidate)) {
            dropped.set(keyOf(name, candidate), 'aggregate_precinct');
          }
        }
      }
      if (subtotals.size === 0) {
        continue;
      }
      for (const [name, match] of subtotalMatches(precincts)) {
        if (match.matched && subtotals.has(name)) {
          for (const candidate of precincts.get(name)?.keys() ?? []) {
            dropped.set(keyOf(name, candidate), 'subtotal_precinct');
          }
        }
      }
    }
  }
  return {
    modes,
    verdict(item) {
      if (modes.skips(contestOf(item))) {
        return 'mode_conflict';
      }
      const key = precinctRowKey(item);
      if (key === null) {
        return 'count';
      }
      return (
        dropped.get(key) ??
        (item.mode !== TOTAL_MODE && totals.has(key) ? 'mode_breakdown' : 'count')
      );
    },
  };
}

/** The date of a regular (not special) Senate contest key of the mode rule, else null. */
function regularSenateDate(contest: string): string | null {
  const fields = contest.split('|');
  const date = fields[fields.length - 1];
  return fields[0] === 'SENATE' && fields[fields.length - 2] === 'false' && date !== undefined
    ? date
    : null;
}

/** The primary archive labels its runoffs separately from a general runoff. */
function sourceKind(datasetId: string, item: MedslRow): ElectionKind | null {
  if (datasetId === MEDSL_PRIMARY_2018.datasetId) {
    return item.special ? null : medslPrimaryKind(item.stage);
  }
  if (datasetId === MEDSL_LOCAL_2018.datasetId && item.stage !== 'GEN') return null;
  return medslKind(item.stage, item.special);
}

/** Streams one file into contests, unmapped groups and counts. */
async function readYear(
  source: Extract<MedslYearSource, { status: 'ok' }>,
  x: {
    year: MedslYear;
    state: string;
    map: MapContext;
    levels: ReadonlyMap<string, string>;
    parties: PartiesFile;
    seats: ReadonlyMap<string, number>;
    retention: ReadonlyMap<string, RetentionOffice>;
    /** The office of a LOCAL row through the contest inventory (D-942 O-B). */
    local: (row: MedslLocalRow) => LocalOffice;
    /** True when a presidential completeness benchmark is active for this state and year. */
    scanPresident?: boolean;
  },
): Promise<YearRead> {
  const scan = await scanPrecincts(source.lines(), x.state);
  const presidentScan =
    x.scanPresident === true
      ? await scanPrecincts(source.lines(), x.state, PRESIDENT_DATAVERSES)
      : null;
  const federalAcc = new StateFileFederalAccumulator(x.state, x.year);
  const read: YearRead = {
    contests: new Map(),
    unmapped: new Map(),
    counts: new Map(),
    dates: new Map(),
    modeConflicts: scan.modes.conflicts,
    seats: new SeatVotes(),
    federal: federalAcc.summary(),
    rows: 0,
  };
  // A1: the year is read whatever its modes; a conflicting contest alone is skipped.
  bump(read.counts, 'mode_partial', scan.modes.partial);
  bump(read.counts, 'mode_conflict', scan.modes.conflicts.length);
  bump(read.counts, 'mode_conflict_contests', scan.modes.skippedContests);
  // The national local file has no federal or state ballot to scan a second time.
  if (source.datasetId === MEDSL_LOCAL_2018.datasetId) {
    await readLocalRows(source, scan, x, read);
    read.federal = federalAcc.summary();
    return read;
  }
  let hasLocal = false;
  for await (const item of readMedslRows(source.lines(), x.state)) {
    read.rows += 1;
    if ('skip' in item) {
      bump(read.counts, `rows_skipped:${item.skip}`);
      continue;
    }
    if (item.precinctKey !== null) {
      federalAcc.noteCounty(item.precinctKey.split('|')[0]);
    }
    const seen = read.dates.get(item.date) ?? emptyDateOffices();
    noteDateOffice(seen, item, x.map.officeMap, x.levels);
    read.dates.set(item.date, seen);
    if (
      presidentScan !== null &&
      item.dataverse === PRESIDENT_DATAVERSE &&
      presidentScan.verdict(item) === 'count'
    ) {
      federalAcc.addRow(item);
    }
    // LOCAL rows are read below, with their place columns.
    if (!READ_DATAVERSES.has(item.dataverse) || item.dataverse === MEDSL_LOCAL_DATAVERSE) {
      hasLocal ||= readsAsLocal(item);
      continue;
    }
    const verdict = scan.verdict(item);
    if (verdict !== 'count') {
      bump(read.counts, `rows_skipped:${verdict}`);
      continue;
    }
    federalAcc.addRow(item);
    const medsl = sourceKind(source.datasetId, item);
    if (medsl === null) {
      bump(read.counts, `rows_skipped:stage:${item.stage}`);
      continue;
    }
    // Where a state's districts are written as names, the string gives no number to keep.
    if (item.dataverse === 'STATE' && !HISTORY_DATASETS.has(source.datasetId) && !x.map.labelRule) {
      read.seats.add(item, x.map.officeMap.get(item.office), medsl, source.sourceUrl);
    }
    const resolved = resolveOffice(item, x.map);
    if ('unmapped' in resolved) {
      addUnmapped(read.unmapped, item, resolved.unmapped, 1);
      continue;
    }
    // O-E: a contest on the date of its office's retention election is that retention election.
    const kind = contestKind(medsl, resolved.slug, item.date, x.retention);
    accumulate(read, item, kind, resolved.slug, source, x);
  }
  if (hasLocal) await readLocalRows(source, scan, x, read);
  read.federal = federalAcc.summary();
  return read;
}

/**
 * The LOCAL rows of one year's file (D-942 O-B): each counted row's contest is placed by the
 * inventory's rules and counts towards that office, aggregated as every other contest is; a row
 * with no office is reported. A file without the place columns gives no LOCAL row.
 */
async function readLocalRows(
  source: Extract<MedslYearSource, { status: 'ok' }>,
  scan: PrecinctScan,
  x: Parameters<typeof readYear>[1],
  read: YearRead,
): Promise<void> {
  const trustees =
    x.state === 'IN' && source.datasetId === 'medsl-precinct-2022'
      ? new IndianaTrusteeReturns()
      : null;
  try {
    for await (const item of readMedslLocalRows(source.lines(), x.state)) {
      if (source.datasetId === MEDSL_LOCAL_2018.datasetId) {
        read.rows += 1;
        if ('skip' in item) bump(read.counts, `rows_skipped:${item.skip}`);
      }
      if ('skip' in item) {
        continue;
      }
      bump(read.counts, 'local_rows');
      const verdict = scan.verdict(item);
      if (verdict !== 'count') {
        bump(read.counts, `rows_skipped:${verdict}`);
        continue;
      }
      const medsl = sourceKind(source.datasetId, item);
      if (medsl === null) {
        bump(read.counts, `rows_skipped:stage:${item.stage}`);
        continue;
      }
      const found = x.local(item);
      if ('unmapped' in found) {
        trustees?.reject(item);
        bump(read.counts, found.unmapped === 'no_office' ? 'local_no_office' : 'local_unplaced');
        addUnmapped(read.unmapped, item, found.unmapped, 1);
        continue;
      }
      const kind = contestKind(medsl, found.slug, item.date, x.retention);
      accumulate(read, item, kind, found.slug, source, x);
    }
    if (trustees !== null) {
      for (const [key, acc] of read.contests) {
        if (acc.origin.dataverse !== MEDSL_LOCAL_DATAVERSE) continue;
        const reason = trustees.hold(acc.origin.office, acc.tally);
        if (reason === null) continue;
        bump(read.counts, 'skipped:' + reason);
        read.contests.delete(key);
      }
    }
  } catch (error) {
    if (!(error instanceof MedslHeaderError) || source.datasetId === MEDSL_LOCAL_2018.datasetId) {
      throw error;
    }
    // The file lacks a place column the LOCAL reader needs: its federal, state and legislative
    // rows stand; its local contests are not read.
    bump(read.counts, 'local_header_missing');
  }
}

function accumulate(
  read: YearRead,
  item: MedslRow,
  kind: ElectionKind,
  slug: string,
  source: Extract<MedslYearSource, { status: 'ok' }>,
  { parties, seats }: Parameters<typeof readYear>[1],
): void {
  const primary = kind === 'primary' || kind === 'primary_runoff';
  const party = primary ? partyKey(item.partySimplified, parties) : null;
  // Two office strings mapped to one office stay two contests, so the duplicate check sees them.
  // Indiana county commissioners elect staggered districts onto one whole-board office; keep each
  // district separate during accumulation so every district winner is elected independently.
  const districtSuffix =
    item.statePo === 'IN' &&
    item.dataverse === MEDSL_LOCAL_DATAVERSE &&
    /\bCOUNTY COMMISSIONER\b/iu.test(item.office) &&
    item.district.trim() !== ''
      ? `|${item.district.trim()}`
      : '';
  const key = `${resultKey({ slug, date: item.date, kind, party })}|${item.dataverse}|${item.office}${districtSuffix}`;
  let acc = read.contests.get(key);
  if (acc === undefined) {
    acc = {
      tally: new ContestTally(slug, item.date, kind, party),
      datasetId: source.datasetId,
      sourceUrl: source.sourceUrl,
      origin: {
        year: item.year,
        dataverse: item.dataverse,
        office: item.office,
        district: item.district,
        rows: 0,
      },
    };
    read.contests.set(key, acc);
  }
  acc.tally.add({
    candidate: item.candidate,
    votes: item.votes,
    writein: item.writein,
    // Only the primary archive omits the column. A missing general magnitude stays unknown.
    magnitude:
      item.magnitude ??
      (primary && source.datasetId === MEDSL_PRIMARY_2018.datasetId
        ? (seats.get(slug) ?? null)
        : null),
    party: medslCandidateParty(item, parties),
  });
  acc.origin.rows = acc.tally.rows;
}

/** Each office's district's voting-age population, where stage 1 knows it. */
export function adultsByOffice(
  refs: readonly Pick<OfficeRefRow, 'slug' | 'district_key'>[],
  districts: readonly Pick<BDistrict, 'source_key' | 'population_18'>[],
): ReadonlyMap<string, number> {
  const byDistrict = new Map<string, number>();
  for (const row of districts) {
    if (row.population_18 !== null) {
      byDistrict.set(row.source_key, row.population_18);
    }
  }
  const out = new Map<string, number>();
  for (const ref of refs) {
    const adults = byDistrict.get(ref.district_key);
    if (adults !== undefined && !out.has(ref.slug)) {
      out.set(ref.slug, adults);
    }
  }
  return out;
}

/**
 * True when a contest counts more votes than its district's voting-age population allows.
 * Multi-seat contests allow each voter up to `seatsUp` votes, so the cap scales by `seatsUp` when
 * `seatsUp > 1`; single-seat and unknown-magnitude contests stay strictly capped at one vote per adult.
 */
export function overAdults(
  row: Pick<BResult, 'office_key' | 'total_votes'>,
  adults: ReadonlyMap<string, number>,
  seatsUp?: number | null,
): boolean {
  const limit = adults.get(row.office_key);
  const multiplier = seatsUp !== undefined && seatsUp !== null && seatsUp > 1 ? seatsUp : 1;
  return limit !== undefined && row.total_votes !== null && row.total_votes > limit * multiplier;
}

function turnoutClass(
  tally: ContestTally,
  state: string,
  dates: ReadonlyMap<string, DateOffices>,
): TurnoutClass | null {
  try {
    return classifyTurnout({
      date: tally.date,
      state,
      kind: tally.kind,
      party: tally.party,
      concurrentTopOffice: concurrentTopOffice(dates.get(tally.date) ?? emptyDateOffices()),
    });
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }
    throw error;
  }
}

function yearDetail(source: MedslYearSource): string {
  return source.status === 'ok' ? 'ok' : `${source.status}:${source.detail}`;
}

export type ResultsShrinkCheck = {
  readonly state: string;
  readonly previous: number;
  readonly current: number;
  readonly drop: number;
  readonly passed: boolean;
};

/**
 * Evaluates whether a state's total results fell by more than 5% and more than 25 rows compared
 * to its previous stored output. Passes when there is no previous output or when results grow.
 */
export function checkResultsShrink(
  state: string,
  current: number,
  previous: number | null,
): ResultsShrinkCheck {
  if (previous === null || previous <= 0) {
    return { state, previous: previous ?? 0, current, drop: 0, passed: true };
  }
  const drop = previous - current;
  const shrunk = drop > RESULTS_SHRINK_MIN_ROWS && drop * 100 > RESULTS_SHRINK_MAX_PCT * previous;
  return { state, previous, current, drop: Math.max(0, drop), passed: !shrunk };
}

export type RefusedShrinkCredit = {
  /** Source keys withheld by the suspicious-winner guard in this run. */
  readonly refusedKeys: readonly string[];
  /** Source keys present in the new output (never credited as dropped). */
  readonly currentKeys: ReadonlySet<string>;
  /** Rows held by the previous output; only refused or non-candidate rows held here are credited. */
  readonly previousRows: readonly Pick<BResult, 'source_key' | 'candidates'>[];
};

function previouslyHeldNonCandidateRow(row: Pick<BResult, 'candidates'>): boolean {
  if (row.candidates === null || row.candidates.length === 0) return false;
  const winners = row.candidates.filter((candidate) => candidate.winner);
  if (winners.length > 0) {
    return winners.some((candidate) => choiceRole(candidate.name) !== 'candidate');
  }
  return row.candidates.every((candidate) => choiceRole(candidate.name) !== 'candidate');
}

/**
 * Counts previous-output rows absent from the new output because this run's winner guard refused
 * their source key or because the previous output held a non-candidate label row.
 */
export function countPreviouslyHeldRefused(credit: RefusedShrinkCredit): number {
  const refused = new Set(credit.refusedKeys);
  let count = 0;
  for (const row of credit.previousRows) {
    if (credit.currentKeys.has(row.source_key)) continue;
    if (refused.has(row.source_key) || previouslyHeldNonCandidateRow(row)) {
      count += 1;
    }
  }
  return count;
}

/**
 * The blocking `results_shrink` check for one state. Credits only refused or filtered non-candidate
 * rows that the previous output actually held and the new output omits, so genuine drops in later
 * runs cannot hide behind repeated refusals.
 */
export function resultsShrinkCheck(
  state: string,
  current: number,
  previous: number | null,
  refused?: RefusedShrinkCredit,
): Check {
  const credited =
    previous === null || refused === undefined ? 0 : countPreviouslyHeldRefused(refused);
  const checked = checkResultsShrink(state, current + credited, previous);
  return {
    name: RESULTS_SHRINK_CHECK,
    passed: checked.passed,
    detail:
      previous === null
        ? `rows=${String(current)} previous=none`
        : credited > 0
          ? `state=${state} rows=${String(current)} refused_by_guard=${String(credited)} previous=${String(previous)} drop=${String(checked.drop)}`
          : `state=${state} rows=${String(current)} previous=${String(previous)} drop=${String(checked.drop)}`,
  };
}

/** Minimum states losing popular-vote counts in a US president run to block on shrink. */
const ELECTOR_SHRINK_MIN_STATES = 3;

function popularCountsByYear(
  rows: readonly Pick<BElectorContest, 'office_key' | 'unit' | 'election_date' | 'total_votes'>[],
): Map<string, number> {
  const byYear = new Map<string, number>();
  for (const row of rows) {
    if (row.office_key !== PRESIDENT_SLUG || row.unit !== 'state' || row.total_votes === null) {
      continue;
    }
    const year = row.election_date.slice(0, 4);
    byYear.set(year, (byYear.get(year) ?? 0) + 1);
  }
  return byYear;
}

/**
 * The blocking `results_shrink` check for the national `US` president run: compares how many
 * states carry a popular vote against the previous `US` output (both per presidential year and in
 * total), because state rows stay present even when popular votes go empty.
 */
export function electorPopularShrinkCheck(
  currentRows: readonly Pick<
    BElectorContest,
    'office_key' | 'unit' | 'election_date' | 'total_votes'
  >[],
  previousRows:
    | readonly Pick<BElectorContest, 'office_key' | 'unit' | 'election_date' | 'total_votes'>[]
    | null,
): Check {
  const currentByYear = popularCountsByYear(currentRows);
  const currentTotal = [...currentByYear.values()].reduce((sum, n) => sum + n, 0);
  if (previousRows === null) {
    return {
      name: RESULTS_SHRINK_CHECK,
      passed: true,
      detail: `state=US popular_states=${String(currentTotal)} previous=none`,
    };
  }
  const previousByYear = popularCountsByYear(previousRows);
  const previousTotal = [...previousByYear.values()].reduce((sum, n) => sum + n, 0);
  const exceeds = (previous: number, current: number): boolean => {
    if (previous <= 0) return false;
    const drop = previous - current;
    return (
      drop > 0 &&
      (drop >= ELECTOR_SHRINK_MIN_STATES || drop * 100 > RESULTS_SHRINK_MAX_PCT * previous)
    );
  };
  const failedYears: string[] = [];
  for (const [year, prev] of [...previousByYear.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    const curr = currentByYear.get(year) ?? 0;
    if (exceeds(prev, curr)) {
      failedYears.push(`${year}:${String(prev)}->${String(curr)}`);
    }
  }
  const totalShrunk = exceeds(previousTotal, currentTotal);
  const passed = failedYears.length === 0 && !totalShrunk;
  const totalDrop = Math.max(0, previousTotal - currentTotal);
  const suffix = failedYears.length === 0 ? '' : ` years=${failedYears.join(',')}`;
  return {
    name: RESULTS_SHRINK_CHECK,
    passed,
    detail: `state=US popular_states=${String(currentTotal)} previous=${String(previousTotal)} drop=${String(totalDrop)}${suffix}`,
  };
}

const IN_COMMISSIONER_SHORT_TERM_RE = /\b(?:unexpired|short|partial|vacancy|remainder)\b/iu;

function normalizeDistrictToken(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  const digits = /^(?:(?:district|dist\.?)\s*)?0*(\d{1,2})$/iu.exec(trimmed)?.[1];
  return digits ?? trimmed.toUpperCase();
}

/**
 * Combines 2–3 distinct-district Indiana county commissioner contests on the same election day
 * that map to one whole-board `county-executive` office (`Board of Commissioners`) into a single
 * result row carrying every district's winner so none are dropped as duplicate source keys.
 */
export function combineDistinctDistrictContests(
  built: readonly BuiltContest[],
  state: string,
  refs: readonly Pick<OfficeRefRow, 'slug' | 'office_type_id'>[],
): readonly BuiltContest[] {
  if (state !== 'IN') return built;
  const officeTypeBySlug = new Map(refs.map((ref) => [ref.slug, ref.office_type_id] as const));
  const groups = new Map<string, BuiltContest[]>();
  for (const item of built) {
    const list = groups.get(item.row.source_key) ?? [];
    list.push(item);
    groups.set(item.row.source_key, list);
  }
  const out: BuiltContest[] = [];
  for (const list of groups.values()) {
    const first = list[0];
    if (
      first === undefined ||
      list.length < 2 ||
      list.length > 3 ||
      officeTypeBySlug.get(first.row.office_key) !== 'county-executive'
    ) {
      appendAll(out, list);
      continue;
    }
    const districts = list.map((item) => normalizeDistrictToken(item.origin.district));
    const eligible =
      list.every(
        (item) =>
          item.origin.dataverse === MEDSL_LOCAL_DATAVERSE &&
          item.row.kind !== 'special' &&
          !IN_COMMISSIONER_SHORT_TERM_RE.test(item.origin.office),
      ) &&
      districts.every((d) => d !== '') &&
      new Set(districts).size === list.length;
    if (!eligible) {
      appendAll(out, list);
      continue;
    }
    const candidates = list
      .flatMap((item) => item.row.candidates ?? [])
      .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));
    if (candidates.length === 0 || candidates.length > 50) {
      appendAll(out, list);
      continue;
    }
    const totals = list.map((item) => item.row.total_votes);
    const totalVotes = totals.every((v): v is number => v !== null)
      ? totals.reduce((sum, v) => sum + v, 0)
      : null;
    const winnerVotesList = list.map((item) => item.row.winner_votes);
    const winnerVotes = winnerVotesList.every((v): v is number => v !== null)
      ? Math.min(...winnerVotesList)
      : null;
    const mergedRow = BResultSchema.parse({
      ...first.row,
      total_votes: totalVotes,
      winner_votes: winnerVotes,
      margin_votes: null,
      contested: list.some((item) => item.row.contested === true),
      candidates,
      certified: list.every((item) => item.row.certified),
    });
    out.push({
      row: mergedRow,
      origin: {
        ...first.origin,
        rows: list.reduce((sum, item) => sum + item.origin.rows, 0),
      },
    });
  }
  return out;
}

/** Stage 7's results step with the scratch database `deps.withScratchDb` gives. */
export function makeS07Results(deps: S07ResultsDeps): HistoryStageModule {
  const pendingPartByRun = new Map<string, ResultsPart>();
  return {
    id: 's07-results',
    milestone: 3,
    blockingChecks: [MEDSL_YEARS_CHECK, RESULTS_EXPORT_FORMAT_CHECK, RESULTS_SHRINK_CHECK],
    async states(ctx) {
      // The national run (`US`, PIPE-results-money step 8) comes after the states stage 2 wrote.
      const states = await listStageStates(ctx, 's02-known');
      const withoutUs = states.filter((state) => state !== 'US');
      return withoutUs.length === states.length ? withoutUs : [...withoutUs, 'US'];
    },
    async run(ctx, state, opts): Promise<StageResult> {
      pendingPartByRun.set(`${ctx.runId}:${state}`, opts.part ?? 'all');
      return runPart(ctx, state, opts, deps);
    },
    async afterCommit(ctx, state): Promise<void> {
      const key = `${ctx.runId}:${state}`;
      const part = pendingPartByRun.get(key) ?? 'all';
      pendingPartByRun.delete(key);
      if (part === 'state' || part === 'all' || part === 'medsl') {
        await writeResultsPartCompletion(ctx, state, part, ctx.now.toISOString());
      }
    },
    withFrom(fromYear: number): StageModule {
      return makeS07Results({ ...deps, fromYear });
    },
  };
}

/**
 * Amendment A1's rule date for an archived contest: the certification date the state's rules
 * module computes for the office's contest, or null when the state has no module, the office no
 * schedule, or the module serves no rule for that year (a RangeError, or a rule whose citation is
 * not in force on the date).
 */
export function archivedCertificationOf(
  state: string,
  refs: readonly OfficeRefRow[],
  rules = rulesFor(state),
): (contest: ArchivedContest) => string | null {
  const bySlug = new Map<string, OfficeRefRow>();
  for (const ref of refs) {
    if (!bySlug.has(ref.slug)) bySlug.set(ref.slug, ref);
  }
  return (contest) => {
    const ref = bySlug.get(contest.officeSlug);
    if (rules === null || ref === undefined) return null;
    let computed: ReturnType<NonNullable<typeof rules>['certificationDate']>;
    try {
      computed = rules.certificationDate({
        office: toRulesOfficeRef(ref, state),
        contest: { date: contest.date, kind: contest.kind, party: contest.party },
      });
    } catch (error) {
      if (error instanceof OfficeRefUnscheduled || error instanceof RangeError) return null;
      throw error;
    }
    if (computed === null) return null;
    const { validFrom, validTo } = computed.citation;
    if (contest.date < validFrom || (validTo !== null && contest.date > validTo)) return null;
    return computed.value;
  };
}

/** True for a state with a results export. */
export function isResultsState(state: string): state is ResultsState {
  return (RESULTS_STATES as readonly string[]).includes(state);
}

/**
 * Runs the results stage over `states` for one part. The state part runs only for the results
 * states: any other state is skipped with a `stage.done` line and no file, its output untouched.
 */
export async function runResults(
  module: StageModule,
  ctx: RunContext,
  states: readonly string[] | 'all',
  opts: { dryRun: boolean; part: ResultsPart },
): ReturnType<typeof runStage> {
  if (opts.part !== 'state') {
    return runStage(module, ctx, states, opts);
  }
  const list = states === 'all' ? await module.states(ctx) : states;
  for (const state of list.filter((code) => !isResultsState(code))) {
    ctx.log.info('stage.done', {
      stage: module.id,
      state,
      runId: ctx.runId,
      durationMs: 0,
      fileRows: {},
      dryRun: opts.dryRun,
      part: opts.part,
    });
  }
  const selected = list.filter((code) => isResultsState(code));
  if (selected.length === 0) {
    return { exitCode: 0, summaries: [] };
  }
  return runStage(module, ctx, selected, opts);
}

type Check = { name: string; passed: boolean; detail: string };
type Datasets = Record<string, { edition: string; downloaded_on: string; source_url: string }>;
/** A row of the previous output as stored, with its parsed form for decisions. */
type StoredRow = { readonly raw: Readonly<Record<string, unknown>>; readonly row: BResult };

const StoredRowSchema = z.record(z.string(), z.unknown());

/** The previous complete output of the state: its results as stored, its other files, checks and datasets. */
async function previousOutput(ctx: RunContext, state: string) {
  const meta = await readStageMeta(ctx.bucket, 's07-results', state);
  const stored = (await loadStageRows(ctx, 's07-results', state, 'results', StoredRowSchema)) ?? [];
  const results: StoredRow[] = stored.map((raw) => ({ raw, row: BResultSchema.parse(raw) }));
  return {
    hasPrevious: meta !== null,
    results,
    unmapped: (await loadStageRows(ctx, 's07-results', state, 'unmapped', StoredRowSchema)) ?? [],
    coverage: (await loadStageRows(ctx, 's07-results', state, 'coverage', StoredRowSchema)) ?? [],
    checks: meta?.checks ?? [],
    datasets: meta?.datasets ?? {},
  };
}

async function defaultResultsHosts(): Promise<ReadonlySet<string>> {
  return new Set(sourceHostRules(await loadSources()).resultsHosts);
}

/** The state-export source ids, whose `datasets` entries belong to the state part. */
const STATE_EXPORT_DATASETS: ReadonlySet<string> = new Set(
  Object.values(STATE_RESULTS_SOURCES).flatMap((list) => list.map((source) => source.id)),
);

function isExportCheck(name: string): boolean {
  return (
    name === RESULTS_EXPORT_CHECK ||
    name.startsWith(`${RESULTS_EXPORT_CHECK}:`) ||
    name.startsWith(`${RESULTS_EXPORT_FORMAT_CHECK}:`)
  );
}

function isHistoryCheck(name: string): boolean {
  return name === RESULTS_HISTORY_CHECK || name.startsWith(`${RESULTS_HISTORY_CHECK}:`);
}

/**
 * The fresh state-export rows, except that a key whose previous state-export row is certified and
 * whose fresh row is not keeps the previous row as stored: a canvass the authority labelled
 * certified (PIPE-results-state rule 3 as amended, rule 7) is not undone by a later read that
 * cannot see the label.
 */
export function keepCertifiedRows(
  previous: readonly StoredRow[],
  fresh: readonly BResult[],
): (StoredRow | BResult)[] {
  const certified = new Map(
    previous.filter((item) => item.row.certified).map((item) => [item.row.source_key, item]),
  );
  return fresh.map((row) => (row.certified ? row : (certified.get(row.source_key) ?? row)));
}

function parsedRows(list: readonly (StoredRow | BResult)[]): BResult[] {
  return list.map((item) => ('raw' in item && 'row' in item ? item.row : item));
}

/**
 * Merges MEDSL rows with state-export rows on one key (a certified state row wins) and gives each
 * row back as it was stored when it came from the previous output, so a kept row is byte for byte.
 */
function mergeStored(
  medsl: readonly (StoredRow | BResult)[],
  state: readonly (StoredRow | BResult)[],
): Readonly<Record<string, unknown>>[] {
  const raw = new Map<BResult, Readonly<Record<string, unknown>>>();
  for (const item of [...medsl, ...state]) {
    if ('raw' in item && 'row' in item) {
      raw.set(item.row, item.raw);
    }
  }
  return mergeResultRows(parsedRows(medsl), parsedRows(state)).map((row) => raw.get(row) ?? row);
}

/** The coverage counts of the two-source comparison (D-944). */
const CONFLICT_COUNTS = [
  'results_conflict',
  'results_conflict:total_votes',
  'results_conflict:winners',
  'results_conflict_unreported',
  'results_two_sources',
] as const;

export type ResultConflicts = {
  /** Keys both sources give. */
  readonly twoSources: number;
  /** Keys whose winner set or total votes differ, and per field. */
  readonly conflicts: number;
  readonly winners: number;
  readonly totalVotes: number;
  /** The conflicts report's rows: a disagreement its schema can hold (a value is a date or a party key). */
  readonly rows: readonly ConflictRow[];
  /** Disagreements the report cannot hold: a total, or winners not told apart by one party key each. */
  readonly unreported: number;
};

/** The winners of a row as a sorted set of name keys; null for a row without candidates (a retention row). */
function winnerKeys(row: BResult): readonly string[] | null {
  if (row.candidates === null) return null;
  return [
    ...new Set(
      row.candidates
        .filter((candidate) => candidate.winner)
        .map((candidate) => nameKey(candidate.name, null) ?? ''),
    ),
  ].sort();
}

/** The one winner's party key of a row with one winner, else null. */
function soleWinnerParty(row: BResult): string | null {
  const winners = (row.candidates ?? []).filter((candidate) => candidate.winner);
  const [only] = winners;
  if (winners.length !== 1 || only === undefined) return null;
  return PartySchema.safeParse(only.party).success ? only.party : null;
}

/**
 * Two-source conflicts (D-944): on every key a MEDSL row and a state-export row both give, the
 * merged row stands; when their winner sets (by name key) or their total votes differ the key is a
 * conflict, and the disagreement is listed in the conflicts report where its schema can hold it.
 */
export function resultConflicts(
  medsl: readonly BResult[],
  exported: readonly BResult[],
  merged: readonly BResult[],
): ResultConflicts {
  const fromMedsl = new Map(medsl.map((row) => [row.source_key, row]));
  const kept = new Map(merged.map((row) => [row.source_key, row]));
  let twoSources = 0;
  let conflicts = 0;
  let winners = 0;
  let totalVotes = 0;
  let unreported = 0;
  const rows: ConflictRow[] = [];
  for (const other of exported) {
    const base = fromMedsl.get(other.source_key);
    if (base === undefined) continue;
    twoSources += 1;
    const chosen = kept.get(other.source_key) ?? base;
    const lost = chosen === other ? base : other;
    const [chosenWinners, lostWinners] = [winnerKeys(chosen), winnerKeys(lost)];
    const winnersDiffer =
      chosenWinners !== null &&
      lostWinners !== null &&
      chosenWinners.join('|') !== lostWinners.join('|');
    const totalsDiffer = chosen.total_votes !== lost.total_votes;
    if (!winnersDiffer && !totalsDiffer) continue;
    conflicts += 1;
    if (totalsDiffer) {
      totalVotes += 1;
      // A total is not a value the conflicts report holds.
      unreported += 1;
    }
    if (!winnersDiffer) continue;
    winners += 1;
    const chosenParty = soleWinnerParty(chosen);
    const lostParty = soleWinnerParty(lost);
    if (
      chosenParty === null ||
      lostParty === null ||
      chosenParty === lostParty ||
      chosen.checked_at === null ||
      lost.checked_at === null
    ) {
      // The report holds party keys, never names: winners it cannot tell apart are counted only.
      unreported += 1;
      continue;
    }
    const row = ConflictRowSchema.safeParse({
      table: 'results',
      row_key: chosen.source_key,
      field: 'winners',
      chosen: { value: chosenParty, source_url: chosen.source_url, checked_at: chosen.checked_at },
      others: [
        {
          value: lostParty,
          source_url: lost.source_url,
          quote: null,
          checked_at: lost.checked_at,
        },
      ],
    });
    if (row.success) {
      rows.push(row.data);
    } else {
      unreported += 1;
    }
  }
  return { twoSources, conflicts, winners, totalVotes, rows, unreported };
}

/**
 * The field of a conflicts row that lists a precinct whose modes sum to more than its TOTAL (A1):
 * `chosen` holds the TOTAL, `others` the sum of the other modes; the contest has no result.
 */
export const MODE_CONFLICT_FIELD = 'mode_total';

/** A contest's key in the conflicts report: year, contest fields and precinct, within its length. */
function modeConflictKey(year: number, conflict: ModeConflict): string {
  const key = `${String(year)}|${conflict.contest}|${conflict.precinct}`;
  return key.length <= MODE_CONFLICT_KEY_MAX ? key : key.slice(0, MODE_CONFLICT_KEY_MAX);
}
const MODE_CONFLICT_KEY_MAX = 600;

/** One mode conflict as a conflicts report row; null when the row's schema cannot hold it. */
export function modeConflictRow(
  year: number,
  conflict: ModeConflict,
  sourceUrl: string,
  checkedAt: string,
): ConflictRow | null {
  const parsed = ConflictRowSchema.safeParse({
    table: 'results',
    row_key: modeConflictKey(year, conflict),
    field: MODE_CONFLICT_FIELD,
    chosen: { value: String(conflict.total), source_url: sourceUrl, checked_at: checkedAt },
    others: [
      { value: String(conflict.modes), source_url: sourceUrl, quote: null, checked_at: checkedAt },
    ],
  });
  return parsed.success ? parsed.data : null;
}

/** The previous conflicts report's mode conflict rows of the state, which the state part keeps. */
async function previousModeConflicts(
  ctx: RunContext,
  state: string,
): Promise<readonly ConflictRow[]> {
  const found = await ctx.bucket.getStream(bucketKeys.conflictsReport('s07-results', state));
  if (found === null) {
    return [];
  }
  const out: ConflictRow[] = [];
  for await (const row of readNdjsonGz(found.body, ConflictRowSchema)) {
    if (row.field === MODE_CONFLICT_FIELD) {
      out.push(row);
    }
  }
  return out;
}

/** The coverage rows with the two-source counts set to `found`'s, sorted by name. */
function withConflictCounts(
  coverage: readonly Readonly<Record<string, unknown>>[],
  found: ResultConflicts,
): Readonly<Record<string, unknown>>[] {
  const values: Readonly<Record<(typeof CONFLICT_COUNTS)[number], number>> = {
    results_conflict: found.conflicts,
    'results_conflict:total_votes': found.totalVotes,
    'results_conflict:winners': found.winners,
    results_conflict_unreported: found.unreported,
    results_two_sources: found.twoSources,
  };
  const names: ReadonlySet<string> = new Set(CONFLICT_COUNTS);
  return [
    ...coverage.filter((row) => !names.has(String(row['name']))),
    ...CONFLICT_COUNTS.map((name) => CoverageRowSchema.parse({ name, value: values[name] })),
  ].sort((a, b) => byteOrder(String(a['name']), String(b['name'])));
}

/**
 * Merges the two parts' rows, lists their conflicts with the MEDSL part's mode conflicts (outside a
 * dry run) and counts them.
 */
async function mergeParts(
  ctx: RunContext,
  state: string,
  opts: StageOptions,
  medsl: readonly (StoredRow | BResult)[],
  exported: readonly (StoredRow | BResult)[],
  coverage: readonly Readonly<Record<string, unknown>>[],
  modeConflicts: readonly ConflictRow[],
): Promise<{
  results: Readonly<Record<string, unknown>>[];
  coverage: Readonly<Record<string, unknown>>[];
}> {
  const results = mergeStored(medsl, exported);
  const found = resultConflicts(
    parsedRows(medsl),
    parsedRows(exported),
    mergeResultRows(parsedRows(medsl), parsedRows(exported)),
  );
  if (found.conflicts > 0) {
    ctx.log.info('s07_results.conflicts', {
      state,
      results_conflict: found.conflicts,
      listed: found.rows.length,
      unreported: found.unreported,
    });
  }
  if (!opts.dryRun) {
    const key = bucketKeys.conflictsReport('s07-results', state);
    const listed = [...found.rows, ...modeConflicts];
    if (listed.length > 0 || (await ctx.bucket.head(key)) !== null) {
      await writeConflicts(ctx, 's07-results', state, listed);
    }
  }
  return { results, coverage: withConflictCounts(coverage, found) };
}

/** Minimum contest count parsed with zero canonical placements before flagging a reader alarm. */
export const RESULTS_ZERO_PLACED_CONTEST_THRESHOLD = 50;

export type ResultsUnplacedReasons = {
  readonly empty: number;
  readonly writeInOnly: number;
  readonly unresolved: number;
  readonly magnitude: number;
  readonly turnout: number;
  readonly sharedKey: number;
};

export type ResultsZeroPlacedAlarm = {
  readonly sourceId: string;
  readonly state: string;
  readonly contests: number;
  readonly placed: number;
  readonly reasons?: ResultsUnplacedReasons | undefined;
};

function parseUnplacedReasons(raw: unknown): ResultsUnplacedReasons | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const num = (key: string): number => (typeof r[key] === 'number' ? r[key] : 0);
  if (
    typeof r['unresolved'] !== 'number' &&
    typeof r['sharedKey'] !== 'number' &&
    typeof r['turnout'] !== 'number' &&
    typeof r['empty'] !== 'number' &&
    typeof r['writeInOnly'] !== 'number' &&
    typeof r['magnitude'] !== 'number'
  ) {
    return undefined;
  }
  return {
    empty: num('empty'),
    writeInOnly: num('writeInOnly'),
    unresolved: num('unresolved'),
    magnitude: num('magnitude'),
    turnout: num('turnout'),
    sharedKey: num('sharedKey'),
  };
}

/**
 * Flags a results reader that parsed more than `RESULTS_ZERO_PLACED_CONTEST_THRESHOLD` contests
 * and placed zero into canonical offices, unless explicitly documented in `knownReasons`.
 */
export function evaluateResultsZeroPlacedAlarm(input: {
  readonly sourceId: string;
  readonly state: string;
  readonly contests: number;
  readonly placed: number;
  readonly reasons?: ResultsUnplacedReasons | undefined;
  readonly knownReasons?: Readonly<Record<string, string>>;
}): ResultsZeroPlacedAlarm | null {
  if (input.contests <= RESULTS_ZERO_PLACED_CONTEST_THRESHOLD || input.placed > 0) {
    return null;
  }
  if (input.knownReasons !== undefined && Object.hasOwn(input.knownReasons, input.sourceId)) {
    return null;
  }
  return {
    sourceId: input.sourceId,
    state: input.state,
    contests: input.contests,
    placed: input.placed,
    ...(input.reasons === undefined ? {} : { reasons: input.reasons }),
  };
}

/** Minimum contest count before flagging a low-placement reader warning. */
export const RESULTS_LOW_PLACEMENT_MIN_CONTESTS = 50;

/** Minimum fraction of contests placed before flagging a low-placement reader warning (20%). */
export const RESULTS_LOW_PLACEMENT_MIN_RATE = 0.2;

export type ResultsLowPlacementAlarm = {
  readonly sourceId: string;
  readonly state: string;
  readonly contests: number;
  readonly placed: number;
  readonly placementRate: number;
  readonly placementPercent: number;
  readonly reasons?: ResultsUnplacedReasons | undefined;
};

/**
 * Flags a results reader with at least `RESULTS_LOW_PLACEMENT_MIN_CONTESTS` contests that places
 * strictly less than `RESULTS_LOW_PLACEMENT_MIN_RATE` (20%) of its contests, unless documented in
 * `knownReasons`.
 */
export function evaluateResultsLowPlacementAlarm(input: {
  readonly sourceId: string;
  readonly state: string;
  readonly contests: number;
  readonly placed: number;
  readonly reasons?: ResultsUnplacedReasons | undefined;
  readonly knownReasons?: Readonly<Record<string, string>>;
}): ResultsLowPlacementAlarm | null {
  if (input.contests < RESULTS_LOW_PLACEMENT_MIN_CONTESTS) {
    return null;
  }
  const placementRate = input.placed / input.contests;
  if (placementRate >= RESULTS_LOW_PLACEMENT_MIN_RATE) {
    return null;
  }
  if (input.knownReasons !== undefined && Object.hasOwn(input.knownReasons, input.sourceId)) {
    return null;
  }
  return {
    sourceId: input.sourceId,
    state: input.state,
    contests: input.contests,
    placed: input.placed,
    placementRate,
    placementPercent: Number((placementRate * 100).toFixed(1)),
    ...(input.reasons === undefined ? {} : { reasons: input.reasons }),
  };
}

/**
 * Evaluates per-source `results_export:<ST>:<source>` checks and returns structured low-placement
 * warnings for any reader with >= 50 contests placing < 20%, without mutating check pass/fail state.
 */
export function evaluateResultsExportChecksForLowPlacement(
  state: string,
  checks: readonly Check[],
  knownReasons?: Readonly<Record<string, string>>,
): { readonly alarms: readonly ResultsLowPlacementAlarm[] } {
  const prefix = `results_export:${state}:`;
  const alarms: ResultsLowPlacementAlarm[] = [];
  for (const check of checks) {
    if (!check.name.startsWith(prefix)) continue;
    const suffix = check.name.slice(prefix.length);
    if (/^\d{4}(?:-\d{2}-\d{2})?$/u.test(suffix)) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(check.detail);
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null) continue;
    const record = parsed as Record<string, unknown>;
    const contests = typeof record['contests'] === 'number' ? record['contests'] : 0;
    const mapped = typeof record['mapped'] === 'number' ? record['mapped'] : 0;
    const sourceId = typeof record['source'] === 'string' ? record['source'] : suffix;
    const reasons = parseUnplacedReasons(record['reasons']);
    const alarm = evaluateResultsLowPlacementAlarm({
      sourceId,
      state,
      contests,
      placed: mapped,
      ...(reasons === undefined ? {} : { reasons }),
      ...(knownReasons === undefined ? {} : { knownReasons }),
    });
    if (alarm !== null) {
      alarms.push(alarm);
    }
  }
  return { alarms };
}

/**
 * Evaluates per-source `results_export:<ST>:<source>` checks and marks any reader that parsed
 * over 50 contests with zero canonical placements as failed (`passed: false`).
 */
export function evaluateResultsExportChecksForSilentZeroPlaced(
  state: string,
  checks: readonly Check[],
  knownReasons?: Readonly<Record<string, string>>,
): { readonly checks: Check[]; readonly alarms: readonly ResultsZeroPlacedAlarm[] } {
  const prefix = `results_export:${state}:`;
  const alarms: ResultsZeroPlacedAlarm[] = [];
  const nextChecks = checks.map((check) => {
    if (!check.name.startsWith(prefix)) return check;
    const suffix = check.name.slice(prefix.length);
    // Skip per-year (`YYYY`) and per-vote-day (`YYYY-MM-DD`) summary checks.
    if (/^\d{4}(?:-\d{2}-\d{2})?$/u.test(suffix)) return check;
    let parsed: unknown;
    try {
      parsed = JSON.parse(check.detail);
    } catch {
      return check;
    }
    if (typeof parsed !== 'object' || parsed === null) return check;
    const record = parsed as Record<string, unknown>;
    const contests = typeof record['contests'] === 'number' ? record['contests'] : 0;
    const mapped = typeof record['mapped'] === 'number' ? record['mapped'] : 0;
    const sourceId = typeof record['source'] === 'string' ? record['source'] : suffix;
    const reasons = parseUnplacedReasons(record['reasons']);
    const alarm = evaluateResultsZeroPlacedAlarm({
      sourceId,
      state,
      contests,
      placed: mapped,
      ...(reasons === undefined ? {} : { reasons }),
      ...(knownReasons === undefined ? {} : { knownReasons }),
    });
    if (alarm === null) return check;
    alarms.push(alarm);
    return {
      ...check,
      passed: false,
      detail: JSON.stringify({ ...record, zero_placed_alarm: true }),
    };
  });
  return { checks: nextChecks, alarms };
}

/** The state part of one results state (PIPE-results-state): its rows, checks and datasets. */
async function statePart(
  ctx: RunContext,
  state: ResultsState,
  deps: S07ResultsDeps,
  inventory: InventoryResolveContext,
  refs: readonly OfficeRefRow[],
): Promise<
  | { kind: 'failed'; check: Check }
  | {
      kind: 'rows';
      rows: readonly BResult[];
      contestTerms: readonly ContestTermRow[];
      checks: Check[];
      datasets: Datasets;
      refusedByGuardKeys: readonly string[];
    }
> {
  const certification = new Map(
    (
      (await loadStageRows(
        ctx,
        's05-deadlines',
        state,
        CERTIFICATION_FILE,
        CertificationRowSchema,
      )) ?? []
    ).map((row) => [row.election_key, row.date] as const),
  );
  try {
    const parseContext = await loadParseContext(ctx, state, ctx.today);
    const archivedCertification = archivedCertificationOf(state, refs);
    const outcome = await (deps.runStateResults ?? runStateResults)(ctx, state, {
      parseContext,
      certificationByElectionKey: certification,
      inventory,
      archivedCertification,
      ...(deps.fromYear === undefined ? {} : { history: { fromYear: deps.fromYear } }),
    });
    await (deps.readNewestExport ?? readNewestExport)(ctx, state);
    try {
      await (deps.emitDiscoveredElectionLeads ?? emitUnverifiedElectionReviewLeads)(ctx, state);
    } catch (error) {
      ctx.log.warn('s07_results.discovered_election_leads_failed', {
        state,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    const existingSourceKeys = new Set(outcome.rows.map((row) => row.source_key));
    let supplementalRows: readonly BResult[] = [];
    let supplementalTerms: readonly ContestTermRow[] = [];
    try {
      const discovered = await (
        deps.ingestDiscoveredCanvasses ?? ingestDiscoveredCountyCanvassesForState
      )(ctx, state, {
        parseContext,
        inventory,
        certificationByElectionKey: certification,
        archivedCertification,
        existingSourceKeys,
        timeoutMs: deps.discoveredCanvassTimeoutMs ?? DEFAULT_DISCOVERED_CANVASS_STATE_TIMEOUT_MS,
      });
      supplementalRows = discovered.resolvedRows.filter(
        (row) => !existingSourceKeys.has(row.source_key),
      );
      const addedKeys = new Set(supplementalRows.map((row) => row.source_key));
      supplementalTerms = discovered.contestTerms.filter((term) => addedKeys.has(term.result_key));
    } catch (error) {
      ctx.log.warn('s07_results.discovered_county_canvasses_failed', {
        state,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    const combinedRows =
      supplementalRows.length === 0
        ? outcome.rows
        : [...outcome.rows, ...supplementalRows].sort((a, b) =>
            byteOrder(a.source_key, b.source_key),
          );
    const combinedContestTerms =
      supplementalTerms.length === 0
        ? (outcome.contestTerms ?? [])
        : [...(outcome.contestTerms ?? []), ...supplementalTerms].sort((a, b) =>
            byteOrder(a.result_key, b.result_key),
          );
    const localMatchReport = computeStateLocalMatchReport({
      state,
      contests: combinedRows.map((row) => ({
        contestName: row.office_key,
        choices: (row.candidates ?? []).map((c) => c.name),
        matchedOfficeKey: row.office_key,
      })),
    });
    ctx.log.info('results_export.contest_accounting', {
      state,
      local_total: localMatchReport.localTotal,
      matched: localMatchReport.matched,
      unmatched: localMatchReport.unmatched,
      excluded_non_local: localMatchReport.excludedNonLocal,
      match_percent: localMatchReport.matchPercent,
    });
    if (localMatchReport.warnBelowThreshold) {
      ctx.log.warn('results_export.local_match_below_threshold', {
        state,
        local_total: localMatchReport.localTotal,
        matched: localMatchReport.matched,
        match_percent: localMatchReport.matchPercent,
        top_unmatched_count: localMatchReport.topUnmatchedTitles.length,
      });
    }
    const evaluatedSourceChecks = evaluateResultsExportChecksForSilentZeroPlaced(
      state,
      outcome.checks ?? [],
    );
    for (const alarm of evaluatedSourceChecks.alarms) {
      ctx.log.warn('s07_results.reader_zero_placed_alarm', {
        state: alarm.state,
        source: alarm.sourceId,
        contests: alarm.contests,
        placed: alarm.placed,
        ...(alarm.reasons === undefined
          ? {}
          : {
              unresolved: alarm.reasons.unresolved,
              shared_key: alarm.reasons.sharedKey,
              turnout: alarm.reasons.turnout,
              empty: alarm.reasons.empty,
              write_in_only: alarm.reasons.writeInOnly,
              magnitude: alarm.reasons.magnitude,
            }),
      });
    }
    const lowPlacement = evaluateResultsExportChecksForLowPlacement(
      state,
      evaluatedSourceChecks.checks,
    );
    for (const alarm of lowPlacement.alarms) {
      ctx.log.warn('s07_results.reader_low_placement_alarm', {
        state: alarm.state,
        source: alarm.sourceId,
        contests: alarm.contests,
        placed: alarm.placed,
        placement_percent: alarm.placementPercent,
        ...(alarm.reasons === undefined
          ? {}
          : {
              unresolved: alarm.reasons.unresolved,
              shared_key: alarm.reasons.sharedKey,
              turnout: alarm.reasons.turnout,
              empty: alarm.reasons.empty,
              write_in_only: alarm.reasons.writeInOnly,
              magnitude: alarm.reasons.magnitude,
            }),
      });
    }
    const overallCheck =
      evaluatedSourceChecks.alarms.length > 0 ? { ...outcome.check, passed: false } : outcome.check;
    return {
      kind: 'rows',
      rows: combinedRows,
      contestTerms: combinedContestTerms,
      checks: [
        overallCheck,
        // One check per source of the state (`results_export:<ST>:<source id>`).
        ...evaluatedSourceChecks.checks,
        // One check per year read (`results_export:<ST>:<YYYY>`, A1's counts).
        ...(outcome.yearChecks ?? []),
        { name: `${RESULTS_EXPORT_FORMAT_CHECK}:${state}`, passed: true, detail: 'read' },
      ],
      datasets: { ...outcome.datasets },
      refusedByGuardKeys: outcome.refusedByGuardKeys ?? [],
    };
  } catch (error) {
    if (!(error instanceof ResultsFormatError)) {
      throw error;
    }
    ctx.log.warn('results_export.format', { state, source: error.source });
    return {
      kind: 'failed',
      check: { name: `${RESULTS_EXPORT_FORMAT_CHECK}:${state}`, passed: false, detail: 'format' },
    };
  }
}

/**
 * PIPE-results-state rule 7 for one state: every source of the state reads its export of `date`
 * (runHistory), one source after another; a key two sources give keeps the first source's row. A
 * date refused for now (not past, or its election night) makes no request and fails the check.
 */
async function historyPart(
  ctx: RunContext,
  state: ResultsState,
  date: string,
  deps: S07ResultsDeps,
  inventory: InventoryResolveContext,
): Promise<{
  rows: BResult[];
  contestTerms: ContestTermRow[];
  checks: Check[];
  datasets: Datasets;
}> {
  const certification = new Map(
    (
      (await loadStageRows(
        ctx,
        's05-deadlines',
        state,
        CERTIFICATION_FILE,
        CertificationRowSchema,
      )) ?? []
    ).map((row) => [row.election_key, row.date] as const),
  );
  const parseContext = await loadParseContext(ctx, state, ctx.today);
  const rows = new Map<string, BResult>();
  const contestTerms = new Map<string, ContestTermRow>();
  const checks: Check[] = [];
  const datasets: Datasets = {};
  let passed = true;
  const details: Record<string, unknown>[] = [];
  for (const source of STATE_RESULTS_SOURCES[state] ?? []) {
    try {
      const outcome = await (deps.runHistory ?? runHistory)(
        ctx,
        source,
        date,
        parseContext,
        certification,
        { inventory },
      );
      const termsByKey = new Map(
        (outcome.contestTerms ?? []).map((term) => [term.result_key, term] as const),
      );
      for (const row of outcome.rows) {
        if (!rows.has(row.source_key)) {
          rows.set(row.source_key, row);
          const term = termsByKey.get(row.source_key);
          if (term !== undefined) contestTerms.set(row.source_key, term);
        }
      }
      Object.assign(datasets, outcome.datasets);
      passed &&= outcome.check.passed;
      checks.push({ ...outcome.check, name: `${RESULTS_HISTORY_CHECK}:${state}:${source.id}` });
      details.push(JSON.parse(outcome.check.detail) as Record<string, unknown>);
    } catch (error) {
      if (!(error instanceof HistoryDateRefusedError)) throw error;
      ctx.log.info('results_history.refused', { state, source: source.id, reason: error.reason });
      passed = false;
      const detail = { source: source.id, date, refused: error.reason };
      checks.push({
        name: `${RESULTS_HISTORY_CHECK}:${state}:${source.id}`,
        passed: false,
        detail: JSON.stringify(detail),
      });
      details.push(detail);
    }
  }
  return {
    rows: [...rows.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    contestTerms: [...contestTerms.values()].sort((a, b) => byteOrder(a.result_key, b.result_key)),
    checks: [
      {
        name: `${RESULTS_HISTORY_CHECK}:${state}`,
        passed,
        detail: JSON.stringify({ date, sources: details }).slice(0, 2000),
      },
      ...checks,
    ],
    datasets,
  };
}

async function runPart(
  ctx: RunContext,
  state: string,
  opts: StageOptions,
  deps: S07ResultsDeps,
): Promise<StageResult> {
  const part = opts.part ?? 'all';
  if (state === 'US') {
    return part === 'state' ? keepElectorOutput(ctx, opts) : electorPart(ctx, opts, deps);
  }
  const hosts = await (deps.resultsHosts ?? defaultResultsHosts)();
  let crosswalk: readonly DistrictHistory[] = [];
  let seatVotes: readonly SeatVoteRow[] = await loadSeatVotes(ctx, state);
  const contestTermsByKey = new Map<string, ContestTermRow>(
    (await loadContestTerms(ctx, state)).map((row) => [row.result_key, row] as const),
  );
  const mergeContestTerms = (freshTerms: readonly ContestTermRow[]): void => {
    for (const term of freshTerms) {
      contestTermsByKey.set(term.result_key, term);
    }
  };
  const write = async (
    results: readonly Readonly<Record<string, unknown>>[],
    unmapped: readonly Readonly<Record<string, unknown>>[],
    coverage: readonly Readonly<Record<string, unknown>>[],
    checks: readonly Check[],
    datasets: Datasets,
  ): Promise<StageResult> => {
    const activeKeys = new Set(
      results.flatMap((row) => (typeof row['source_key'] === 'string' ? [row['source_key']] : [])),
    );
    const contestTerms = [...contestTermsByKey.values()]
      .filter((term) => activeKeys.has(term.result_key))
      .sort((a, b) => byteOrder(a.result_key, b.result_key));
    return {
      files: [
        await opts.out.writeRows(S07_RESULTS_FILES.results, results),
        await opts.out.writeRows(S07_RESULTS_FILES.unmapped, unmapped),
        await opts.out.writeRows(S07_RESULTS_FILES.coverage, coverage),
        ...(crosswalk.length === 0 ? [] : [await opts.out.writeRows(DISTRICT_HISTORY, crosswalk)]),
        ...(seatVotes.length === 0 ? [] : [await opts.out.writeRows(SEAT_VOTES, seatVotes)]),
        ...(contestTerms.length === 0
          ? []
          : [await opts.out.writeRows(CONTEST_TERMS, contestTerms)]),
      ],
      checks,
      datasets,
    };
  };

  const appendUnopposedResults = async (
    rows: readonly Readonly<Record<string, unknown>>[],
    coverage: readonly Readonly<Record<string, unknown>>[],
  ): Promise<{
    readonly results: readonly Readonly<Record<string, unknown>>[];
    readonly coverage: readonly Readonly<Record<string, unknown>>[];
  }> => {
    const loader = deps.loadUnopposedWinners ?? loadUncontestedWinnersForState;
    const winners = await loader(ctx, state);
    if (winners.length === 0) {
      return { results: rows, coverage };
    }
    const allOffices = [
      ...((await loadStageRows(ctx, 's02-known', state, 'offices', BOfficeSchema)) ?? []),
      ...((await loadStageRows(ctx, 's02-coops', state, 'offices', BOfficeSchema)) ?? []),
      ...((await loadStageRows(ctx, 's04-expand', state, 'offices', BOfficeSchema)) ?? []),
    ];
    if (allOffices.length === 0) {
      return { results: rows, coverage };
    }
    const allRefs = [
      ...((await loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
        []),
      ...((await loadStageRows(ctx, 's02-coops', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
        []),
      ...((await loadStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
        []),
    ];
    const jurisdictions =
      (await loadStageRows(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema)) ?? [];
    const jMap = buildJurisdictionMatchMap(jurisdictions, allRefs);
    const jurisdictionNames = new Map<string, string>();
    const jurisdictionCounties = new Map<string, string>();
    for (const [key, info] of jMap) {
      jurisdictionNames.set(key, info.name);
      if (info.county !== undefined && info.county !== null && info.county !== '') {
        jurisdictionCounties.set(key, info.county);
      }
    }
    const parsedExisting: BResult[] = [];
    for (const row of rows) {
      const check = BResultSchema.safeParse(row);
      if (check.success) parsedExisting.push(check.data);
    }
    const merged = mergeUnifiedWinnersIntoResults({
      state,
      offices: allOffices,
      results: parsedExisting,
      winners,
      checkedAt: ctx.now.toISOString(),
      ...(jurisdictionNames.size > 0 ? { jurisdictionNames } : {}),
      ...(jurisdictionCounties.size > 0 ? { jurisdictionCounties } : {}),
    });
    if (merged.added.length === 0) {
      return { results: rows, coverage };
    }
    const combined = [...rows, ...merged.added].sort((a, b) =>
      byteOrder(
        typeof a['source_key'] === 'string' ? a['source_key'] : '',
        typeof b['source_key'] === 'string' ? b['source_key'] : '',
      ),
    );
    const nextCoverage = [
      ...coverage,
      CoverageRowSchema.parse({ name: 'unopposed_results_merged', value: merged.added.length }),
      ...(merged.skipped.length > 0
        ? [
            CoverageRowSchema.parse({
              name: 'unopposed_results_skipped',
              value: merged.skipped.length,
            }),
          ]
        : []),
    ];
    return { results: combined, coverage: nextCoverage };
  };

  const writeChecked = async (
    results: readonly Readonly<Record<string, unknown>>[],
    unmapped: readonly Readonly<Record<string, unknown>>[],
    coverage: readonly Readonly<Record<string, unknown>>[],
    checks: readonly Check[],
    datasets: Datasets,
    previous: {
      readonly hasPrevious: boolean;
      readonly results: readonly StoredRow[];
    },
    refusedKeys: readonly string[] = [],
  ): Promise<StageResult> => {
    const withUnopposed = await appendUnopposedResults(results, coverage);
    const finalResults = withUnopposed.results;
    const finalCoverage = withUnopposed.coverage;
    const previousCount = previous.hasPrevious ? previous.results.length : null;
    const currentKeys = new Set(
      finalResults.flatMap((row) =>
        typeof row['source_key'] === 'string' ? [row['source_key']] : [],
      ),
    );
    const shrink = resultsShrinkCheck(
      state,
      finalResults.length,
      previousCount,
      previous.hasPrevious
        ? {
            refusedKeys,
            currentKeys,
            previousRows: previous.results.map((item) => item.row),
          }
        : undefined,
    );
    const allChecks = [...checks, shrink];
    if (!shrink.passed) {
      return { files: [], checks: allChecks, datasets };
    }
    return write(finalResults, unmapped, finalCoverage, allChecks, datasets);
  };

  if (part === 'state') {
    crosswalk = await districtHistory(ctx, state);
    // Never the MEDSL path: the previous output's MEDSL rows, files and checks are kept.
    const previous = await previousOutput(ctx, state);
    const medsl = previous.results.filter((item) => !isStateExportRow(item.row, hosts));
    const keptChecks = previous.checks.filter(
      (check) => !isExportCheck(check.name) && check.name !== RESULTS_SHRINK_CHECK,
    );
    const keptDatasets = Object.fromEntries(
      Object.entries(previous.datasets).filter(([id]) => !STATE_EXPORT_DATASETS.has(id)),
    );
    if (!isResultsState(state)) {
      return write(
        previous.results.map((item) => item.raw),
        previous.unmapped,
        previous.coverage,
        previous.checks,
        { ...previous.datasets },
      );
    }
    const offices = await stateOffices(ctx, state);
    const previousExport = previous.results.filter((item) => isStateExportRow(item.row, hosts));
    if (deps.historyDate !== undefined) {
      // One past election: its rows replace the previous rows of their keys, and every other
      // state-export row, the checks and the datasets are kept, so the run adds and never
      // narrows (D-1029 ruling 1).
      const date = deps.historyDate;
      const history = await historyPart(
        ctx,
        state,
        date,
        deps,
        await localContext(ctx, state, offices, deps),
      );
      mergeContestTerms(history.contestTerms);
      const historyKeys = new Set(history.rows.map((row) => row.source_key));
      const exportRows = [
        ...previousExport.filter((item) => !historyKeys.has(item.row.source_key)),
        ...keepCertifiedRows(previousExport, history.rows),
      ];
      const merged = await mergeParts(
        ctx,
        state,
        opts,
        medsl,
        exportRows,
        previous.coverage,
        await previousModeConflicts(ctx, state),
      );
      return writeChecked(
        merged.results,
        previous.unmapped,
        merged.coverage,
        [
          ...previous.checks.filter(
            (check) => !isHistoryCheck(check.name) && check.name !== RESULTS_SHRINK_CHECK,
          ),
          ...history.checks,
        ],
        { ...history.datasets, ...previous.datasets },
        previous,
      );
    }
    const exported = await statePart(
      ctx,
      state,
      deps,
      await localContext(ctx, state, offices, deps),
      offices.refs,
    );
    if (exported.kind === 'failed') {
      return { files: [], checks: [...keptChecks, exported.check], datasets: keptDatasets };
    }
    mergeContestTerms(exported.contestTerms);
    const merged = await mergeParts(
      ctx,
      state,
      opts,
      medsl,
      keepCertifiedRows(previousExport, exported.rows),
      previous.coverage,
      await previousModeConflicts(ctx, state),
    );
    return writeChecked(
      merged.results,
      previous.unmapped,
      merged.coverage,
      [...keptChecks, ...exported.checks],
      { ...keptDatasets, ...exported.datasets },
      previous,
      exported.refusedByGuardKeys,
    );
  }

  const offices = await stateOffices(ctx, state);
  const local = await localContext(ctx, state, offices, deps);
  const fresh = await medslPart(ctx, state, deps, { offices, local });
  if (fresh.kind === 'failed') {
    return fresh.result;
  }
  crosswalk = fresh.crosswalk;
  // The rows of a year that was not read in this run are kept.
  const yearOf = (row: SeatVoteRow): string => row.election_date.slice(0, 4);
  const seatYears = new Set(fresh.seatVotes.map(yearOf));
  seatVotes = [...seatVotes.filter((row) => !seatYears.has(yearOf(row))), ...fresh.seatVotes];
  const previous = await previousOutput(ctx, state);
  const previousExport = previous.results.filter((item) => isStateExportRow(item.row, hosts));
  const medsl: (StoredRow | BResult)[] = [...fresh.results];
  const current = new Set(offices.refs.map((ref) => ref.slug));
  const keys = new Set(fresh.results.map((row) => row.source_key));
  // Keep previous rows of any MEDSL year that failed to read so an upstream outage cannot drop it.
  for (const id of fresh.failedMedslDatasets) {
    const dataset = previous.datasets[id];
    if (dataset === undefined) continue;
    const retained = previous.results.filter(
      ({ row }) =>
        !isStateExportRow(row, hosts) &&
        row.source_url === dataset.source_url &&
        current.has(row.office_key) &&
        !keys.has(row.source_key),
    );
    if (retained.length === 0) continue;
    appendAll(medsl, retained);
    for (const { row } of retained) keys.add(row.source_key);
    fresh.datasets[id] = dataset;
    fresh.coverage.push({ name: `retained:${id}`, value: retained.length });
    ctx.log.warn('s07_results.medsl_year_retained', {
      state,
      dataset: id,
      rows: retained.length,
    });
  }
  // Weekly and later-window runs do not reopen the national files. Keep their rows for
  // offices still present, with their original provenance, unless a fresh release covers them.
  if (deps.fromYear === undefined || deps.fromYear > 2018) {
    for (const id of MEDSL_HISTORY_IDS) {
      const dataset = previous.datasets[id];
      if (dataset === undefined) continue;
      const retained = previous.results.filter(
        ({ row }) =>
          row.source_url === dataset.source_url &&
          current.has(row.office_key) &&
          !keys.has(row.source_key),
      );
      if (retained.length === 0) continue;
      appendAll(medsl, retained);
      for (const { row } of retained) keys.add(row.source_key);
      fresh.datasets[id] = dataset;
      fresh.coverage.push({ name: `retained:${id}`, value: retained.length });
    }
  }
  if (part === 'medsl' || !isResultsState(state)) {
    // The previous output's state-export rows, their check and dataset are kept.
    const merged = await mergeParts(
      ctx,
      state,
      opts,
      medsl,
      previousExport,
      fresh.coverage,
      fresh.modeConflicts,
    );
    return writeChecked(
      merged.results,
      fresh.unmapped,
      merged.coverage,
      [...fresh.checks, ...previous.checks.filter((check) => isExportCheck(check.name))],
      {
        ...fresh.datasets,
        ...Object.fromEntries(
          Object.entries(previous.datasets).filter(([id]) => STATE_EXPORT_DATASETS.has(id)),
        ),
      },
      previous,
    );
  }
  // `all`: MEDSL first, then the state part on the fresh MEDSL rows.
  const exported = await statePart(ctx, state, deps, local, offices.refs);
  if (exported.kind === 'failed') {
    return { files: [], checks: [...fresh.checks, exported.check], datasets: fresh.datasets };
  }
  mergeContestTerms(exported.contestTerms);
  const exportRows = keepCertifiedRows(previousExport, exported.rows);
  // An archive missing from this run can still cover a supplemental contest in the last output.
  if (fresh.historyKeys.size > 0) {
    const refreshed = new Set(exported.rows.map((row) => row.source_key));
    const retained = previousExport.filter(
      ({ row }) =>
        row.certified && fresh.historyKeys.has(row.source_key) && !refreshed.has(row.source_key),
    );
    if (retained.length > 0) {
      appendAll(exportRows, retained);
      for (const [id, dataset] of Object.entries(previous.datasets)) {
        if (STATE_EXPORT_DATASETS.has(id)) exported.datasets[id] ??= dataset;
      }
      fresh.coverage.push({ name: 'history_archive_retained', value: retained.length });
    }
  }
  const merged = await mergeParts(
    ctx,
    state,
    opts,
    medsl,
    exportRows,
    fresh.coverage,
    fresh.modeConflicts,
  );
  return writeChecked(
    merged.results,
    fresh.unmapped,
    merged.coverage,
    [...fresh.checks, ...exported.checks],
    { ...fresh.datasets, ...exported.datasets },
    previous,
    exported.refusedByGuardKeys,
  );
}

type MedslPart =
  | { kind: 'failed'; result: StageResult }
  | {
      kind: 'rows';
      results: readonly BResult[];
      historyKeys: ReadonlySet<string>;
      crosswalk: readonly DistrictHistory[];
      seatVotes: readonly SeatVoteRow[];
      unmapped: readonly UnmappedRow[];
      coverage: z.infer<typeof CoverageRowSchema>[];
      /** The conflicts report's rows of the precincts whose modes sum to more than their TOTAL. */
      modeConflicts: readonly ConflictRow[];
      checks: Check[];
      datasets: Datasets;
      /** By-state MEDSL dataset ids that failed to read in this run. */
      failedMedslDatasets: readonly string[];
    };

/** The state's offices from stage 2 and stage 4: their references, titles, and resolution metadata. */
type StateOffices = {
  readonly refs: readonly OfficeRefRow[];
  readonly titles: ReadonlyMap<string, string>;
  readonly metadata: ReadonlyMap<string, InventoryOfficeMetadata>;
};

async function stateOffices(ctx: RunContext, state: string): Promise<StateOffices> {
  const refs = [
    ...((await loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? []),
    ...((await loadStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
      []),
  ];
  const refBySlug = new Map(refs.map((ref) => [ref.slug, ref]));
  const titles = new Map<string, string>();
  const metadata = new Map<string, InventoryOfficeMetadata>();
  for (const stage of ['s02-known', 's04-expand'] as const) {
    for (const office of (await loadStageRows(ctx, stage, state, 'offices', BOfficeSchema)) ?? []) {
      titles.set(office.slug, office.title);
      const ref = refBySlug.get(office.slug);
      const seatCountKnown =
        !office.placeholder &&
        office.seats_known !== false &&
        office.seat_count_known !== false &&
        ref?.seat_count_known !== false;
      const nonElected = office.unnamed_seats?.some(
        (seat) => seat.reason === 'not_elected' || seat.reason === 'chosen_by_landowners',
      );
      const chosenBy = nonElected
        ? 'not_elected'
        : ref !== undefined &&
            (ref.origin === 's02-known' ||
              ref.identity.startsWith('contest:') ||
              ref.schedule !== null ||
              ref.track_set !== null ||
              (ref.derived_cycle ?? null) !== null ||
              ref.elected_in_part === true ||
              ref.template_key !== null)
          ? ref.elected_in_part === true
            ? 'elected_in_part'
            : 'elected'
          : 'unknown';
      metadata.set(office.slug, {
        placeholder: office.placeholder,
        seat_count_known: seatCountKnown,
        chosen_by: chosenBy,
      });
    }
  }
  return { refs, titles, metadata };
}

/**
 * What the contest inventory's resolver reads for the state (D-942 O-B): its placing rules, its
 * units and its offices. A state with no stage 1 jurisdictions has no unit, so no contest is placed.
 */
async function localContext(
  ctx: RunContext,
  state: string,
  offices: StateOffices,
  deps: S07ResultsDeps,
): Promise<LocalMapContext> {
  const rules = (await (deps.loadLocalRules ?? loadLocalContestRules)()).filter(
    (rule) => rule.state === state,
  );
  let units: readonly UnitIndexEntry[] = [];
  try {
    units = await (deps.loadUnits ?? DEFAULT_S03_CONTESTS_DEPS.loadUnits)(ctx, state);
  } catch (error) {
    if (!(error instanceof ContestsInputMissing)) {
      throw error;
    }
    ctx.log.warn('s07_results.local_units_missing', { state });
  }
  return {
    state,
    rules,
    units,
    offices: inventoryOffices(offices.refs, offices.titles, offices.metadata),
  };
}

/** The MEDSL part (PIPE-results-money): the rows of the state's MEDSL years, not yet written. */
async function medslPart(
  ctx: RunContext,
  state: string,
  deps: S07ResultsDeps,
  inputs: { readonly offices: StateOffices; readonly local: LocalMapContext },
): Promise<MedslPart> {
  // 1. Inputs.
  const { refs, titles } = inputs.offices;
  const elections = await loadStateElections(ctx, state);
  const electionKeys: ReadonlySet<string> = new Set(elections.map((row) => row.source_key));
  const retention = retentionOffices({
    elections,
    refs,
    template: (await readTemplateOutput(ctx, state))?.template ?? null,
  });
  const districts = await loadStageRows(ctx, 's01-base', state, 'districts', BDistrictSchema);
  const stateFips = (districts ?? [])
    .map((row) => STATE_KEY.exec(row.source_key)?.[1])
    .find((fips) => fips !== undefined);
  if (stateFips === undefined) {
    throw new ResultsInputMissing(state, 's01-base districts output with the state district');
  }
  const geometrySha256 = await geometryDigest(ctx, state);
  const geometry = await loadStageRows(ctx, 's01-base', state, 'geometry', BGeometrySchema);
  if (geometry === null) {
    throw new ResultsInputMissing(state, 's01-base geometry output');
  }
  const current: CurrentShape[] = geometry.flatMap((row) => {
    const layer = CURRENT_KEY.exec(row.source_key)?.[1] as PastLayer | undefined;
    return layer === undefined || row.lookup_wkb === null
      ? []
      : [{ layer, key: row.source_key, wkbHex: row.lookup_wkb }];
  });
  const officeMap = new Map(
    (await loadMedslOfficeMap())
      .filter((row) => row.state === state)
      .map((row) => [row.office, row.office_type_id] as const),
  );
  const levels = new Map(
    (await readYamlFile(join(dataDir(), 'office-types.yaml'), z.array(OfficeTypeRowSchema))).map(
      (row) => [row.id, row.level] as const,
    ),
  );
  const parties = await loadParties();

  // 2. Years.
  const checks: { name: string; passed: boolean; detail: string }[] = [];
  const datasets: Record<string, { edition: string; downloaded_on: string; source_url: string }> =
    {};
  const sources: { year: MedslYear; source: MedslHistorySource }[] = [];
  // The by-state releases are always read. The two national files supplement 2018 independently.
  const readMedslYear = deps.loadMedslYear ?? loadMedslYear;
  for (const year of MEDSL_YEARS) {
    sources.push({ year, source: await readMedslYear(ctx, year, state) });
  }
  if (deps.fromYear !== undefined && deps.fromYear <= 2018) {
    for (const source of await loadMedslHistorySources(ctx, state, deps.fromYear)) {
      sources.push({ year: 2018, source });
    }
  }
  const okYears = new Set<MedslYear>();
  for (const { year, source } of sources) {
    if (source.status === 'ok') {
      datasets[source.datasetId] = datasetEntry(ctx, source.datasetId, source.edition);
      if (source.datasetId !== MEDSL_LOCAL_2018.datasetId) okYears.add(year);
    }
  }

  // 3. Past layers and the overlap.
  const past: PastShape[] = [];
  const layers: { year: number; layer: PastLayer; file: string; pastSha256: string }[] = [];
  const pastFeatures = new Map<string, string[]>();
  // The names a label rule reads (D-313), of the legislative layers.
  const pastNames = new Map<string, LabelFeature[]>();
  for (const year of okYears) {
    for (const layer of PAST_LAYERS) {
      const loaded = await loadPastLayer(ctx, year, layer, stateFips);
      if (loaded.status !== 'ok') {
        checks.push({
          name: `tiger_past:${String(year)}:${layer}`,
          passed: false,
          detail: `${loaded.status}:${loaded.detail}`.slice(0, 2000),
        });
        continue;
      }
      layers.push({ year, layer, file: loaded.file, pastSha256: loaded.sha256 });
      const dataset = loaded.dataset ?? pastDataset(layer);
      datasets[`${dataset}:${String(year)}`] = datasetEntry(ctx, dataset, String(year));
      pastFeatures.set(
        `${String(year)}|${layer}`,
        loaded.features.map((feature) => feature.geoid),
      );
      if (layer !== 'cd') {
        pastNames.set(
          `${String(year)}|${layer}`,
          loaded.features.map((feature) => ({ geoid: feature.geoid, name: feature.name })),
        );
      }
      for (const feature of loaded.features) {
        past.push({ year, layer, geoid: feature.geoid, wkbHex: feature.wkbHex });
      }
    }
  }
  const overlap =
    past.length === 0 || current.length === 0
      ? new Map<string, string>()
      : await deps.withScratchDb(
          'results',
          state,
          ctx.runId,
          (db) => computeOverlap(db, past, current),
          {
            server: scratchServerUrl(ctx.env),
            log: ctx.log,
          },
        );
  const crosswalk = await districtHistory(ctx, state, {
    stateFips,
    geometrySha256,
    layers,
    overlap,
  });
  const map = mapContext({
    state,
    stateFips,
    refs,
    titles,
    officeMap,
    overlap,
    pastFeatures,
    pastNames,
  });
  const titleMismatches = new Map<
    string,
    { readonly contestRole: string; readonly officeRole: string; readonly officeSlug: string }
  >();
  const local = localOfficeLookup({
    ...inputs.local,
    onTitleMismatch: (mismatch) => {
      const id = `${mismatch.key}|${mismatch.officeSlug}|${mismatch.contestRole}|${mismatch.officeRole}`;
      if (!titleMismatches.has(id)) {
        titleMismatches.set(id, {
          contestRole: mismatch.contestRole,
          officeRole: mismatch.officeRole,
          officeSlug: mismatch.officeSlug,
        });
      }
    },
  });
  const seats = new Map(refs.map((ref) => [ref.slug, ref.seats]));

  // 4 to 8. Rows per year, aggregated by contest.
  const counts = new Map<string, number>();
  const unmapped = new Map<string, UnmappedRow>();
  const dates = new Map<string, DateOffices>();
  const contests: Accumulator[] = [];
  const seatVotes: SeatVoteRow[] = [];
  const modeConflicts: ConflictRow[] = [];
  // The dates of regular Senate contests the mode rule skipped: a special on such a date cannot be
  // told from the regular seat's term (dropSpecialsWonByRegularWinner needs the regular winner).
  const skippedRegularSenateDates = new Set<string>();
  const checkedAt = ctx.now.toISOString();
  const yearsRead = new Set<MedslYear>();
  const failedMedslDatasets: string[] = [];
  const federalSummaries = new Map<MedslYear, StateFileFederalSummary>();
  const presidentBenchmarkYears = new Set(
    (deps.houseClerkBenchmarks ?? [])
      .filter((b) => b.state === state && b.contest === 'president')
      .map((b) => b.year),
  );
  for (const { year, source } of sources) {
    const history = HISTORY_DATASETS.has(source.datasetId);
    let detail = yearDetail(source);
    let passed = source.status === 'ok';
    if (source.status === 'ok') {
      try {
        const read = await readYear(source, {
          year,
          state,
          map,
          levels,
          parties,
          retention,
          local,
          seats,
          scanPresident: !history && presidentBenchmarkYears.has(year),
        });
        if (!history) {
          federalSummaries.set(year, read.federal);
        }
        bump(counts, `rows_read:${String(year)}`, read.rows);
        if (history) {
          bump(counts, `rows_read:${source.datasetId}`, read.rows);
          bump(counts, `contests:${source.datasetId}`, read.contests.size);
          for (const [reason, rows] of source.skipped ?? []) {
            bump(counts, `rows_skipped:${source.datasetId}:${reason}`, rows);
          }
          if (read.rows === 0) {
            passed = false;
            detail = 'no_rows';
          }
        }
        if (passed) yearsRead.add(year);
        for (const conflict of read.modeConflicts) {
          const date = regularSenateDate(conflict.contest);
          if (date !== null) {
            skippedRegularSenateDates.add(date);
          }
          const row = modeConflictRow(year, conflict, source.sourceUrl, checkedAt);
          if (row === null) {
            bump(counts, 'mode_conflict_unreported');
          } else {
            modeConflicts.push(row);
          }
        }
        if (read.modeConflicts.length > 0) {
          ctx.log.info('s07_results.mode_conflict', {
            state,
            year,
            mode_conflict: read.modeConflicts.length,
            contests: new Set(read.modeConflicts.map((conflict) => conflict.contest)).size,
          });
        }
        appendAll(contests, read.contests.values());
        appendAll(seatVotes, read.seats.rows(checkedAt));
        for (const [name, value] of read.counts) {
          bump(counts, name, value);
        }
        for (const row of read.unmapped.values()) {
          addUnmapped(unmapped, row, row.reason, row.rows);
        }
        for (const [date, seen] of read.dates) {
          const into = dates.get(date) ?? emptyDateOffices();
          for (const field of Object.keys(seen) as (keyof DateOffices)[]) {
            into[field] = into[field] || seen[field];
          }
          dates.set(date, into);
        }
      } catch (error) {
        if (error instanceof MedslHeaderError) {
          checks.push({
            name: `medsl_header:${history ? source.datasetId : String(year)}`,
            passed: false,
            detail: error.missing.join(','),
          });
          detail = `header:${error.missing.join(',')}`;
          passed = false;
        } else if (error instanceof MedslTruncatedError) {
          detail = `failed:truncated:${String(error.line)}`;
          passed = false;
        } else if (error instanceof MedslFormatError) {
          detail = `failed:malformed${error.line === null ? '' : `:${String(error.line)}`}`;
          passed = false;
        } else {
          throw error;
        }
      }
    }
    if (history && !passed) bump(counts, `missing:${source.datasetId}`);
    if (!history && !passed && (source.status === 'failed' || source.status === 'ok')) {
      failedMedslDatasets.push(source.datasetId);
    }
    ctx.log.info('s07_results.year', {
      state,
      year,
      dataset: source.datasetId,
      status: source.status,
      passed,
    });
    checks.push({
      name: `dataset:${source.datasetId}`,
      passed,
      detail: detail.slice(0, 2000),
    });
  }
  checks.push({
    name: MEDSL_YEARS_CHECK,
    passed: yearsRead.size > 0,
    detail:
      yearsRead.size === 0 ? 'none' : MEDSL_YEARS.filter((year) => yearsRead.has(year)).join(','),
  });
  if (titleMismatches.size > 0) {
    bump(counts, 'local_title_mismatch', titleMismatches.size);
    ctx.log.info('s07_results.local_title_mismatch', {
      state,
      mismatches: titleMismatches.size,
      sample: [...titleMismatches.values()]
        .slice(0, 10)
        .map((m) => `${m.officeSlug}:${m.contestRole}!=${m.officeRole}`),
    });
  }
  if (yearsRead.size === 0) {
    // The state keeps its last good output.
    return { kind: 'failed', result: { files: [], checks, datasets } };
  }

  // Building each contest's row.
  const adults = adultsByOffice(refs, districts ?? []);
  const built: BuiltContest[] = [];
  const byStateKeys = new Set<string>();
  for (const acc of contests) {
    const turnout = turnoutClass(acc.tally, state, dates);
    if (turnout === null) {
      bump(counts, 'skipped:date');
      continue;
    }
    const input = acc.tally.input();
    const history = HISTORY_DATASETS.has(acc.datasetId);
    if (history) {
      // Never sum two releases or let a supplemental copy suppress a by-state result.
      if (byStateKeys.has(resultKey(input))) {
        bump(counts, 'history_already_covered');
        continue;
      }
      if (input.candidates.size === 0) {
        bump(counts, 'skipped:no_candidates');
        continue;
      }
      // An unusable label cannot be a winner, and dropping its votes could change the winner.
      if (
        [...input.candidates.keys()].some(
          (name) => !/\p{L}/u.test(name) || !CANDIDATE_NAME.safeParse(name).success,
        )
      ) {
        bump(counts, 'skipped:candidate_name');
        continue;
      }
    }
    const result = buildContestResult(input, retentionRuleOf(input.slug, retention), {
      turnoutClass: turnout,
      sourceUrl: acc.sourceUrl,
      checkedAt,
      electionKeys,
    });
    if ('skip' in result) {
      bump(counts, `skipped:${result.skip}`);
      continue;
    }
    const seatsUp = input.kind === 'retention' ? 1 : contestMagnitude(input);
    if (overAdults(result.row, adults, seatsUp)) {
      // More votes than the district has adults: the file counted something twice.
      bump(counts, 'skipped:votes_over_population');
      ctx.log.warn('s07_results.votes_over_population', {
        state,
        office: result.row.office_key,
        date: result.row.election_date,
      });
      continue;
    }
    if (candidatesCut(input)) {
      bump(counts, 'candidates_cut');
    }
    if (!history) byStateKeys.add(result.row.source_key);
    built.push({ row: result.row, origin: acc.origin });
  }
  const senateSlugs: ReadonlySet<string> = new Set(map.senateByClass.values());
  const judged = dropSpecialsWonByRegularWinner(built, senateSlugs);
  const unjudged = (contest: BuiltContest): boolean =>
    contest.row.kind === 'special' &&
    senateSlugs.has(contest.row.office_key) &&
    skippedRegularSenateDates.has(contest.row.election_date);
  const kept = judged.kept.filter((contest) => !unjudged(contest));
  const unmatched = [...judged.unmatched, ...judged.kept.filter(unjudged)];
  for (const contest of unmatched) {
    addUnmapped(unmapped, contest.origin, 'senate_special_ambiguous', contest.origin.rows);
  }
  const combined = combineDistinctDistrictContests(kept, state, refs);
  const unique = dropDuplicateContests(combined);
  bump(counts, 'duplicate_contest', unique.dropped);
  const completenessAssessments: StateFileCompleteness[] = [];
  for (const benchmark of deps.houseClerkBenchmarks ?? []) {
    if (benchmark.state !== state) continue;
    const summary = federalSummaries.get(benchmark.year as MedslYear);
    if (summary === undefined) continue;
    const assessed = assessStateFileCompleteness(summary, benchmark);
    if (assessed === null) continue;
    completenessAssessments.push(assessed);
    checks.push({
      name: `precinct_file_completeness:${String(assessed.year)}`,
      passed: assessed.complete,
      detail: JSON.stringify({
        contest: assessed.contest,
        share_pct: assessed.sharePct,
        file_votes: assessed.fileVotes,
        benchmark_votes: assessed.benchmarkVotes,
        county_count: assessed.countyCount,
        expected_counties: assessed.expectedCounties,
        complete: assessed.complete,
      }),
    });
  }
  const completenessApplied = markIncompleteFileContests(unique.kept, completenessAssessments);
  if (completenessApplied.marked > 0) {
    bump(counts, 'incomplete_file_rows', completenessApplied.marked);
    ctx.log.warn('s07_results.incomplete_file', {
      state,
      years: completenessApplied.incompleteYears,
      marked: completenessApplied.marked,
    });
  }
  const results = completenessApplied.contests
    .map(({ row }) => row)
    .sort((a, b) => byteOrder(a.source_key, b.source_key));
  const historyKeys = new Set(
    results.filter((row) => !byStateKeys.has(row.source_key)).map((row) => row.source_key),
  );
  const unmappedRows = [...unmapped.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
  bump(counts, 'contests', contests.length);
  bump(counts, 'results', results.length);
  bump(counts, 'candidates_cut', 0);
  bump(counts, 'mode_partial', 0);
  bump(counts, 'mode_conflict', 0);
  bump(counts, 'mode_conflict_contests', 0);
  // The local contests (D-942 O-B): rows read, contests aggregated, results kept, rows unplaced.
  const isLocal = (origin: BuiltContest['origin']): boolean =>
    origin.dataverse === MEDSL_LOCAL_DATAVERSE;
  bump(counts, 'local_rows', 0);
  bump(counts, 'local_contests', contests.filter((acc) => isLocal(acc.origin)).length);
  bump(counts, 'local_results', unique.kept.filter((item) => isLocal(item.origin)).length);
  bump(counts, 'local_unplaced', 0);
  bump(counts, 'local_no_office', 0);
  ctx.log.info('s07_results.local', {
    state,
    local_rows: counts.get('local_rows') ?? 0,
    local_contests: counts.get('local_contests') ?? 0,
    local_results: counts.get('local_results') ?? 0,
    local_unplaced: counts.get('local_unplaced') ?? 0,
    local_no_office: counts.get('local_no_office') ?? 0,
  });
  for (const row of unmappedRows) {
    bump(counts, `unmapped:${row.reason}`);
  }
  const coverage = [...counts.entries()]
    .map(([name, value]) => CoverageRowSchema.parse({ name, value }))
    .sort((a, b) => byteOrder(a.name, b.name));

  const failedSet = new Set(failedMedslDatasets);
  const keptDatasets = Object.fromEntries(
    Object.entries(datasets).filter(([id]) => !failedSet.has(id)),
  );

  // 10. Written by the part's caller.
  return {
    kind: 'rows',
    results,
    historyKeys,
    crosswalk,
    seatVotes,
    unmapped: unmappedRows,
    coverage,
    modeConflicts,
    checks,
    datasets: keptDatasets,
    failedMedslDatasets,
  };
}

/** The presidential general elections among the MEDSL years. */
const PRESIDENTIAL_YEARS: readonly MedslYear[] = MEDSL_YEARS.filter((year) => year % 4 === 0);
const PRESIDENT_DATAVERSES: ReadonlySet<string> = new Set([PRESIDENT_DATAVERSE]);

/** The national run's `--part state`: nothing to read, so its last output is written again. */
async function keepElectorOutput(ctx: RunContext, opts: StageOptions): Promise<StageResult> {
  const meta = await readStageMeta(ctx.bucket, 's07-results', 'US');
  const load = async (name: string) =>
    (await loadStageRows(ctx, 's07-results', 'US', name, StoredRowSchema)) ?? [];
  return {
    files: [
      await opts.out.writeRows(ELECTOR_RESULTS_FILE, await load(ELECTOR_RESULTS_FILE)),
      await opts.out.writeRows(S07_RESULTS_FILES.coverage, await load(S07_RESULTS_FILES.coverage)),
    ],
    checks: meta?.checks ?? [],
    datasets: { ...(meta?.datasets ?? {}) },
  };
}

/** One State's popular vote for President from its file of `year`, under the precinct rules. */
async function readStatePresident(
  source: Extract<MedslYearSource, { status: 'ok' }>,
  state: string,
  year: number,
  x: { parties: PartiesFile; checkedAt: string; counts: Map<string, number> },
): Promise<Awaited<ReturnType<typeof aggregatePresident>>> {
  const scan = await scanPrecincts(source.lines(), state, PRESIDENT_DATAVERSES);
  async function* rows(): AsyncIterable<MedslRow> {
    for await (const item of readMedslRows(source.lines(), state)) {
      if ('skip' in item || item.dataverse !== PRESIDENT_DATAVERSE) {
        continue;
      }
      const verdict = scan.verdict(item);
      if (verdict !== 'count') {
        bump(x.counts, `president_rows_skipped:${verdict}`);
        continue;
      }
      yield item;
    }
  }
  return aggregatePresident(
    new Map([[state, { rows: rows(), sourceUrl: source.sourceUrl }]]),
    year,
    {
      parties: x.parties,
      checkedAt: x.checkedAt,
    },
  );
}

/** The Archives' Electoral College results of `year`, or the failed check that says why not. */
async function readArchives(
  ctx: RunContext,
  year: number,
): Promise<{ archives: ArchivesRead | null; check: Check }> {
  const name = `archives_electoral:${String(year)}`;
  try {
    const page = await loadArchivesElectoral(ctx, year);
    const parsed = parseElectoralResults(page.html, year);
    if (!parsed.ok) {
      return {
        archives: null,
        check: { name, passed: false, detail: `${parsed.reason}:${parsed.detail}`.slice(0, 2000) },
      };
    }
    return {
      archives: { results: parsed.results, checkedAt: ctx.now.toISOString() },
      check: { name, passed: true, detail: 'read' },
    };
  } catch (error) {
    if (error instanceof DatasetUnavailableError) {
      return {
        archives: null,
        check: { name, passed: false, detail: `unavailable:${error.reason}` },
      };
    }
    if (error instanceof DatasetFileMissingError) {
      return { archives: null, check: { name, passed: false, detail: 'unavailable:missing' } };
    }
    throw error;
  }
}

/**
 * The national run (PIPE-results-money step 8): for each presidential year whose MEDSL files are
 * present (2024; 2020 once seeded), each State's popular vote for President, the Archives' electoral
 * votes of that year and their agreement, written as `elector_results` keyed by elector contest
 * source key, with `coverage` and, outside a dry run, the conflicts report. A year with no State's
 * file read is skipped and reported; with none read, the last good output is kept.
 */
async function electorPart(
  ctx: RunContext,
  opts: StageOptions,
  deps: S07ResultsDeps,
): Promise<StageResult> {
  const loadYear = deps.loadMedslYear ?? loadMedslYear;
  const register = await loadElectoralVotes();
  const parties = await loadParties();
  const electionKeys: ReadonlySet<string> = new Set(
    ((await loadStageRows(ctx, 's02-known', 'US', 'elections', BElectionSchema)) ?? []).map(
      (row) => row.source_key,
    ),
  );
  const checkedAt = ctx.now.toISOString();
  const checks: Check[] = [];
  const datasets: Datasets = {};
  const counts = new Map<string, number>();
  const rows: BElectorContest[] = [];
  const conflicts: ElectorConflictRow[] = [];
  const yearsRead: number[] = [];
  const addCounts = (from: ReadonlyMap<string, number>, year: number): void => {
    for (const [name, value] of from) {
      bump(counts, `${name}:${String(year)}`, value);
      bump(counts, name, value);
    }
  };
  for (const year of PRESIDENTIAL_YEARS) {
    const popular = new Map<string, PopularContest>();
    const statuses = new Map<string, number>();
    const yearCounts = new Map<string, number>();
    for (const { code } of PIPELINE_STATES) {
      const source = await loadYear(ctx, year, code);
      if (source.status !== 'ok') {
        bump(statuses, source.status);
        continue;
      }
      try {
        const read = await readStatePresident(source, code, year, {
          parties,
          checkedAt,
          counts: yearCounts,
        });
        for (const [state, contest] of read.popular) {
          popular.set(state, contest);
        }
        for (const [name, value] of read.counts) {
          bump(yearCounts, name, value);
        }
        bump(statuses, 'read');
        datasets[source.datasetId] = datasetEntry(ctx, source.datasetId, source.edition);
      } catch (error) {
        if (!(error instanceof MedslHeaderError) && !(error instanceof MedslFormatError)) {
          throw error;
        }
        bump(statuses, 'failed_read');
      }
    }
    const statesRead = statuses.get('read') ?? 0;
    checks.push({
      name: `dataset:medsl-precinct-${String(year)}:president`,
      passed: statesRead > 0,
      detail: [...statuses.entries()]
        .sort(([a], [b]) => byteOrder(a, b))
        .map(([status, n]) => `${status}=${String(n)}`)
        .join(' '),
    });
    if (statesRead === 0) {
      continue;
    }
    yearsRead.push(year);
    const { archives, check } = await readArchives(ctx, year);
    checks.push(check);
    if (archives !== null) {
      datasets[`${ARCHIVES_ELECTORAL_DATASET}:${String(year)}`] = datasetEntry(
        ctx,
        ARCHIVES_ELECTORAL_DATASET,
        String(year),
      );
    }
    const frames = electorContests({ year, register, archives, electionKeys, now: ctx.now });
    const joined = joinElectoral(popular, archives, frames.contests, ctx.now);
    const summary = electorYearSummary(year, joined.rows, joined.outcomes);
    const statesWithResults = new Set([...summary.popular, ...summary.electoral]).size;
    for (const from of [frames.counts, joined.counts]) {
      for (const [name, value] of from) {
        bump(yearCounts, name, value);
      }
    }
    bump(yearCounts, 'elector_results', statesWithResults);
    bump(yearCounts, 'elector_rows', joined.rows.length);
    bump(yearCounts, 'elector_popular', summary.popular.length);
    bump(yearCounts, 'elector_electoral', summary.electoral.length);
    addCounts(yearCounts, year);
    appendAll(rows, joined.rows);
    appendAll(conflicts, joined.conflicts);
    ctx.log.info('s07_results.electors', {
      state: 'US',
      year,
      elector_results: statesWithResults,
      elector_rows: joined.rows.length,
      popular: summary.popular.length,
      electoral: summary.electoral.length,
      agreeing: summary.agreeing.length,
      conflicting: summary.conflicting,
      president_rows_unmatched: joined.counts.get('president_rows_unmatched') ?? 0,
    });
  }
  checks.push({
    name: MEDSL_YEARS_CHECK,
    passed: yearsRead.length > 0,
    detail: yearsRead.length === 0 ? 'none' : yearsRead.join(','),
  });
  if (yearsRead.length === 0) {
    // The national run keeps its last good output.
    return { files: [], checks, datasets };
  }
  const previousElectorRows = await loadStageRows(
    ctx,
    's07-results',
    'US',
    ELECTOR_RESULTS_FILE,
    BElectorContestSchema,
  );
  const shrink = electorPopularShrinkCheck(rows, previousElectorRows);
  checks.push(shrink);
  if (!shrink.passed) {
    return { files: [], checks, datasets };
  }
  // A conflicts row the report's schema refuses stays in the contest's field_meta only.
  const reported = conflicts.flatMap((row) => {
    const parsed = ConflictRowSchema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
  bump(counts, 'elector_conflicts_unreported', conflicts.length - reported.length);
  bump(counts, 'elector_conflicts', 0);
  bump(counts, 'elector_results', 0);
  bump(counts, 'president_rows_unmatched', 0);
  if (!opts.dryRun) {
    const key = bucketKeys.conflictsReport('s07-results', 'US');
    if (reported.length > 0 || (await ctx.bucket.head(key)) !== null) {
      await writeConflicts(ctx, 's07-results', 'US', reported);
    }
  }
  const coverage = [...counts.entries()]
    .map(([name, value]) => CoverageRowSchema.parse({ name, value }))
    .sort((a, b) => byteOrder(a.name, b.name));
  return {
    files: [
      await opts.out.writeRows(
        ELECTOR_RESULTS_FILE,
        [...rows].sort((a, b) => byteOrder(a.source_key, b.source_key)),
      ),
      await opts.out.writeRows(S07_RESULTS_FILES.coverage, coverage),
    ],
    checks,
    datasets,
  };
}

/** Stage 7's results step with the scratch PostGIS database. */
export const s07Results: StageModule = makeS07Results({ withScratchDb });
