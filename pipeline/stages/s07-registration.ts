// Stage 7c, registered voters (PIPE-registration, D-942 O-G): one row per district, as-of date and
// basis, from the EAC's survey (counties and county subdivisions) and from each state's own
// published statistics; where the two count one district within 7 days of each other and differ by
// more than 2%, both rows are kept and the disagreement is a conflict row (D-944). Where a state's
// file gives registration by party for a county, the county party committee offices take that
// party's count as their `electorate`, as facts. Counts only: no voter file is ever read
// (D-084).
import { BDistrictRegistrationSchema } from '@citizenrun/shared';
import type { BDistrictRegistration } from '@citizenrun/shared';
import { z } from 'zod';
import { writeConflicts } from '../lib/conflicts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { CT_CROSSWALK, loadCtCrosswalk } from '../sources/ct-cousub-crosswalk.ts';
import type { CtCrosswalk } from '../sources/ct-cousub-crosswalk.ts';
import {
  EAVS_SPLIT_COUNTY_KEYS,
  eavsAsOf,
  eavsDistrictKey,
  eavsSplitBoardCountyKey,
  eavsSplitBoardsForCounty,
  loadEavs,
} from '../sources/eavs.ts';
import type { EavsEditionRows, EavsRow, EavsUnavailable } from '../sources/eavs.ts';
import { STATE_STATISTICS_READERS } from '../sources/registration/index.ts';
import type { StateStatisticsReader, StateStatisticsRow } from '../sources/registration/index.ts';
import {
  isRefusedNcVoterFilePath,
  joinNcVipElectorate,
  parseNcVipFeed,
  parseNcVipZip,
  parseNcVoterStats,
  type NcVipFeed,
  type NcVipFeedTextFiles,
  type NcVoterStatsTable,
  type NcWholePrecinctElectorateRow,
} from '../sources/registration/nc-vip.ts';
import { REGISTRATION_LEVELS, loadStateStatistics } from '../sources/registration/schema.ts';
import type { StateStatisticsFile } from '../sources/registration/schema.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { listStageStates, loadStageRows } from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';

/** The files this stage writes, by their `writeRows` names. */
export const S07_REGISTRATION_FILES = Object.freeze({
  registrations: 'district_registrations',
  coverage: 'coverage',
  facts: 'facts',
});

/** Blocking: the state has a complete stage 1 output with its state district. */
export const BASE_DISTRICTS_CHECK = 'base_districts';
/** Blocking, per edition (`eavs_file:<dataset>`): the edition's file was read. */
export const EAVS_FILE_CHECK = 'eavs_file';
/** The state's counters as `name=count` pairs, for the coverage report. */
export const REGISTRATION_COUNTS_CHECK = 'registration';

/** Two counts of one district are compared when their dates are at most this many days apart. */
export const AGREEMENT_DAYS = 7;
/** Two compared counts disagree when they differ by more than 1/50 (2%) of the larger. */
const AGREEMENT_PARTS = 50;

const QUOTE_MAX = 500;
const DAY_MS = 86_400_000;
const NATION = 'US';
const STATE_DISTRICT = 'tiger:state:';
const PLACE_DISTRICT = 'tiger:place:';
const COUSUB_DISTRICT = 'tiger:cousub:';
const COUNTY_DISTRICT = 'tiger:county:';
/** The office types whose electorate a county's registration by party gives. */
const PARTY_COMMITTEE_TYPE = 'party-committee';

const CoverageRowSchema = z.strictObject({
  name: z.string().min(1).max(200),
  value: z.int().min(0),
});

const DistrictKeySchema = z.object({ source_key: z.string() });

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / DAY_MS;
}

/** `'<label>: <count> registered as of <date>'`, cut to the bundle's quote length. */
export function registrationQuote(label: string, count: string, asOf: string): string {
  return `${label}: ${count} registered as of ${asOf}`.slice(0, QUOTE_MAX);
}

/**
 * The disagreements of A2 step 5 over a state's rows: every pair of an EAVS row and a state
 * statistics row of one district whose dates are at most AGREEMENT_DAYS apart is compared, and a
 * pair whose counts differ by more than 2% of the larger is one conflict row (field `registered`,
 * keyed by the district; the state's count chosen, the survey's the other). `compared` counts the
 * pairs.
 */
export function registrationConflicts(rows: readonly BDistrictRegistration[]): {
  conflicts: ConflictRow[];
  compared: number;
} {
  const byDistrict = new Map<string, BDistrictRegistration[]>();
  for (const row of rows) {
    const list = byDistrict.get(row.district_key) ?? [];
    list.push(row);
    byDistrict.set(row.district_key, list);
  }
  const conflicts: ConflictRow[] = [];
  let compared = 0;
  for (const [district, list] of [...byDistrict.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    const states = list.filter((row) => row.basis === 'state_statistics');
    const surveys = list.filter((row) => row.basis === 'eavs');
    for (const state of states) {
      for (const survey of surveys) {
        if (Math.abs(dayNumber(state.as_of) - dayNumber(survey.as_of)) > AGREEMENT_DAYS) {
          continue;
        }
        compared += 1;
        const larger = Math.max(state.registered, survey.registered);
        if (AGREEMENT_PARTS * Math.abs(state.registered - survey.registered) <= larger) {
          continue;
        }
        conflicts.push({
          table: 'districts',
          row_key: district,
          field: 'registered',
          chosen: {
            value: String(state.registered),
            source_url: state.source_url,
            checked_at: state.checked_at,
          },
          others: [
            {
              value: String(survey.registered),
              source_url: survey.source_url,
              quote: survey.quote,
              checked_at: survey.checked_at,
            },
          ],
        });
      }
    }
  }
  return { conflicts, compared };
}

/**
 * The five-digit municipal codes of a state's EAVS rows to stage 1's districts. The survey numbers
 * each Wisconsin municipality by its FIPS place or county subdivision code (the City of Abbotsford
 * is `00100`, the place 5500100; the Town of Abrams is `00175`, a county subdivision of Oconto
 * County), so no outside crosswalk is needed: a code that is a place stage 1 wrote
 * (`tiger:place:<state><code>`, a city or village) maps to it; otherwise a code that is exactly one
 * county subdivision stage 1 wrote (`tiger:cousub:<state><county><code>`, a town) maps to that. A
 * code of two county subdivisions, or of none, maps to nothing.
 */
export function municipalIndex(
  districts: ReadonlySet<string>,
  stateFips: string,
): ReadonlyMap<string, string | null> {
  const places = new Map<string, string>();
  const cousubs = new Map<string, string | null>();
  for (const key of districts) {
    if (key.startsWith(PLACE_DISTRICT)) {
      const geoid = key.slice(PLACE_DISTRICT.length);
      if (/^\d{7}$/.test(geoid) && geoid.startsWith(stateFips)) places.set(geoid.slice(2), key);
    } else if (key.startsWith(COUSUB_DISTRICT)) {
      const geoid = key.slice(COUSUB_DISTRICT.length);
      if (/^\d{10}$/.test(geoid) && geoid.startsWith(stateFips)) {
        const code = geoid.slice(5);
        cousubs.set(code, cousubs.has(code) ? null : key);
      }
    }
  }
  const out = new Map<string, string | null>(cousubs);
  for (const [code, key] of places) out.set(code, key);
  return out;
}

/** The stage 1 district of a five-digit EAVS municipal code, or null (see `municipalIndex`). */
export function municipalDistrictKey(
  code: string,
  index: ReadonlyMap<string, string | null>,
): string | null {
  return /^\d{5}$/.test(code) ? (index.get(code) ?? null) : null;
}

type Counts = Record<string, number>;

function emptyCounts(): Counts {
  const counts: Counts = {
    eavs_rows: 0,
    eavs_unmapped: 0,
    eavs_missing: 0,
    eavs_duplicate: 0,
    state_stats_duplicate: 0,
    registration_conflict: 0,
  };
  for (const level of REGISTRATION_LEVELS) {
    counts[`state_stats_rows:${level}`] = 0;
    counts[`state_stats_unmapped:${level}`] = 0;
  }
  return counts;
}

/**
 * The registration rows of one EAVS edition for a state: each row whose code maps to a district
 * stage 1 wrote and whose A1a is a count. Unmapped codes, missing counts and a second row for one
 * district are counted, never guessed.
 */
export function eavsRegistrations(input: {
  edition: EavsEditionRows;
  state: string;
  stateFips: string;
  districts: ReadonlySet<string>;
  counts: Counts;
  /** Connecticut's former-county codes to its planning-region codes (CT only). */
  crosswalk?: ReadonlyMap<string, string> | undefined;
  /** Five-digit municipal codes to districts (`municipalIndex`); absent: none map. */
  municipal?: ReadonlyMap<string, string | null> | undefined;
}): BDistrictRegistration[] {
  const { edition, counts } = input;
  const asOf = eavsAsOf(edition.edition);
  const checkedAt = `${edition.dataset.confirmed_on ?? edition.dataset.downloaded_on}T00:00:00.000Z`;
  const out = new Map<string, BDistrictRegistration>();
  const splitCounties = new Map<
    string,
    { county: EavsRow | null; boards: Map<string, EavsRow>; missing: boolean }
  >();
  const ensureSplit = (countyKey: string) => {
    let bucket = splitCounties.get(countyKey);
    if (bucket === undefined) {
      bucket = { county: null, boards: new Map(), missing: false };
      splitCounties.set(countyKey, bucket);
    }
    return bucket;
  };
  for (const row of edition.byState.get(input.state) ?? []) {
    const splitCountyKey = eavsSplitBoardCountyKey(row.code, input.stateFips);
    if (splitCountyKey !== null) {
      if (!input.districts.has(splitCountyKey)) {
        counts['eavs_unmapped'] = (counts['eavs_unmapped'] ?? 0) + 1;
        continue;
      }
      const paddedCode = /^\d{9}$/.test(row.code) ? `0${row.code}` : row.code;
      const bucket = ensureSplit(splitCountyKey);
      if (bucket.boards.has(paddedCode)) {
        counts['eavs_duplicate'] = (counts['eavs_duplicate'] ?? 0) + 1;
        continue;
      }
      if (row.registered === null) {
        counts['eavs_missing'] = (counts['eavs_missing'] ?? 0) + 1;
        bucket.missing = true;
        continue;
      }
      bucket.boards.set(paddedCode, row);
      continue;
    }
    const key =
      eavsDistrictKey(row.code, input.stateFips, input.crosswalk) ??
      (input.municipal === undefined ? null : municipalDistrictKey(row.code, input.municipal));
    if (key === null || !input.districts.has(key)) {
      counts['eavs_unmapped'] = (counts['eavs_unmapped'] ?? 0) + 1;
      continue;
    }
    if (EAVS_SPLIT_COUNTY_KEYS.has(key)) {
      const bucket = ensureSplit(key);
      if (bucket.county !== null) {
        counts['eavs_duplicate'] = (counts['eavs_duplicate'] ?? 0) + 1;
        continue;
      }
      if (row.registered === null) {
        counts['eavs_missing'] = (counts['eavs_missing'] ?? 0) + 1;
        bucket.missing = true;
        continue;
      }
      bucket.county = row;
      continue;
    }
    if (row.registered === null) {
      counts['eavs_missing'] = (counts['eavs_missing'] ?? 0) + 1;
      continue;
    }
    const sourceKey = `${key}|${asOf}|eavs`;
    if (out.has(sourceKey)) {
      counts['eavs_duplicate'] = (counts['eavs_duplicate'] ?? 0) + 1;
      continue;
    }
    out.set(
      sourceKey,
      BDistrictRegistrationSchema.parse({
        source_key: sourceKey,
        district_key: key,
        as_of: asOf,
        registered: row.registered,
        // An active count above the total is not the total's part; it is left unknown.
        active: row.active !== null && row.active <= row.registered ? row.active : null,
        basis: 'eavs',
        source_url: edition.dataset.source_url,
        quote: registrationQuote(row.name, row.registeredText, asOf),
        checked_at: checkedAt,
      }),
    );
  }
  for (const [countyKey, bucket] of splitCounties) {
    const expectedBoards = eavsSplitBoardsForCounty(countyKey);
    const boardRows = expectedBoards
      .map((code) => bucket.boards.get(code))
      .filter((row): row is EavsRow => row !== undefined);
    const complete =
      !bucket.missing && bucket.county !== null && boardRows.length === expectedBoards.length;
    if (!complete || bucket.county === null || bucket.county.registered === null) {
      // Never emit a partial county count when either the county remainder or city board is absent.
      const partialParts = (bucket.county === null ? 0 : 1) + bucket.boards.size;
      if (partialParts > 0) {
        counts['eavs_unmapped'] = (counts['eavs_unmapped'] ?? 0) + partialParts;
      }
      continue;
    }
    const parts: EavsRow[] = [bucket.county, ...boardRows];
    const registered = parts.reduce((sum, part) => sum + (part.registered ?? 0), 0);
    const allActiveValid = parts.every(
      (part) => part.active !== null && part.registered !== null && part.active <= part.registered,
    );
    const active = allActiveValid ? parts.reduce((sum, part) => sum + (part.active ?? 0), 0) : null;
    const label = parts.map((part) => part.name).join(' + ');
    const sourceKey = `${countyKey}|${asOf}|eavs`;
    out.set(
      sourceKey,
      BDistrictRegistrationSchema.parse({
        source_key: sourceKey,
        district_key: countyKey,
        as_of: asOf,
        registered,
        active,
        basis: 'eavs',
        source_url: edition.dataset.source_url,
        quote: registrationQuote(label, String(registered), asOf),
        checked_at: checkedAt,
      }),
    );
  }
  counts['eavs_rows'] = (counts['eavs_rows'] ?? 0) + out.size;
  return [...out.values()];
}

/** The registration rows of a state statistics reader's rows; a second row for one key is counted. */
export function stateRegistrations(
  rows: readonly StateStatisticsRow[],
  counts: Counts,
): BDistrictRegistration[] {
  const out = new Map<string, BDistrictRegistration>();
  for (const row of rows) {
    const sourceKey = `${row.districtKey}|${row.asOf}|state_statistics`;
    if (out.has(sourceKey)) {
      counts['state_stats_duplicate'] = (counts['state_stats_duplicate'] ?? 0) + 1;
      continue;
    }
    out.set(
      sourceKey,
      BDistrictRegistrationSchema.parse({
        source_key: sourceKey,
        district_key: row.districtKey,
        as_of: row.asOf,
        registered: row.registered,
        active: row.active !== null && row.active <= row.registered ? row.active : null,
        basis: 'state_statistics',
        source_url: row.sourceUrl,
        quote: registrationQuote(row.label, String(row.registered), row.asOf),
        checked_at: row.checkedAt,
      }),
    );
    const name = `state_stats_rows:${row.level}`;
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return [...out.values()];
}

/** `'<label> <party>: <count> registered as of <date>'`, cut to the bundle's quote length. */
export function partyQuote(label: string, party: string, count: number, asOf: string): string {
  return `${label} ${party}: ${String(count)} registered as of ${asOf}`.slice(0, QUOTE_MAX);
}

/** The county a party committee office's area is, as `tiger:county:<geoid>`, or null. */
function committeeCounty(ref: OfficeRefRow): string | null {
  if (ref.county_geoid === null) return null;
  const county = `${COUNTY_DISTRICT}${ref.county_geoid}`;
  // The committee of a county's party: its own county-wide area, or the county itself.
  const ownArea =
    ref.party !== null &&
    ref.district_key.startsWith('county_approx:party:') &&
    ref.district_key.endsWith(`:${ref.county_geoid}:${ref.party}`);
  return ownArea || ref.district_key === county ? county : null;
}

/**
 * The `electorate` of each county party committee office (the party's registered voters in
 * its area) from the state's registration by party: an office of type `party-committee` whose
 * area is one county takes its party's count in that county's newest county row, with the file as
 * its source. An office whose county or party the file does not count stays without one, never
 * estimated. A precinct committee is elected in its precinct, which no county count describes, so
 * it is never given one here.
 */
export function partyElectorateFacts(input: {
  readonly rows: readonly StateStatisticsRow[];
  readonly refs: readonly OfficeRefRow[];
}): { facts: Fact[]; set: number; unknown: number } {
  const newest = new Map<string, { row: StateStatisticsRow; count: number }>();
  for (const row of input.rows) {
    if (row.level !== 'county' || row.parties === undefined) continue;
    for (const [party, count] of Object.entries(row.parties)) {
      const key = `${row.districtKey}|${party}`;
      const seen = newest.get(key);
      if (seen === undefined || row.asOf > seen.row.asOf) newest.set(key, { row, count });
    }
  }
  const facts: Fact[] = [];
  let unknown = 0;
  for (const ref of input.refs) {
    if (ref.office_type_id !== PARTY_COMMITTEE_TYPE || ref.party === null) continue;
    const county = committeeCounty(ref);
    const found = county === null ? undefined : newest.get(`${county}|${ref.party}`);
    if (found === undefined) {
      unknown += 1;
      continue;
    }
    const { row, count } = found;
    facts.push(
      FactSchema.parse({
        table: 'offices',
        key: ref.slug,
        field: 'electorate',
        value: count,
        evidence: {
          kind: 'dataset',
          value: count,
          source_url: row.sourceUrl,
          quote: partyQuote(row.label, ref.party, count, row.asOf),
          rule_citation: null,
          checked_at: row.checkedAt,
        },
        origin: 's07-registration',
      }),
    );
  }
  facts.sort((a, b) => byteOrder(a.key, b.key));
  return { facts, set: facts.length, unknown };
}

export type NcVipStageInput = {
  readonly feed?: NcVipFeed;
  readonly vipFiles?: NcVipFeedTextFiles;
  readonly vipZip?: {
    readonly bytes: Uint8Array;
    readonly year: number;
    readonly asOf: string;
    readonly sourceUrl: string;
  };
  readonly voterStats?: NcVoterStatsTable;
  readonly voterStatsRaw?: Uint8Array | string;
  readonly voterStatsUrl?: string;
  readonly checkedAt: string;
  /** Maps an NC VIP whole-precinct district row to a stage 1 `districts` key, or null to skip. */
  readonly resolveDistrictKey: (row: NcWholePrecinctElectorateRow) => string | null;
};

/**
 * Joins a North Carolina VIP ballot feed with aggregate `voter_stats` precinct counts into
 * stage 7 `BDistrictRegistration` rows. Refuses individual voter-file paths, skips all municipal
 * and split-precinct districts, and emits only stage-1-matched whole-precinct counts.
 */
export async function ncVipWholePrecinctRegistrations(input: {
  readonly ncVip: NcVipStageInput;
  readonly districts: ReadonlySet<string>;
}): Promise<{
  readonly rows: readonly BDistrictRegistration[];
  readonly skippedMunicipal: number;
  readonly skippedSplitDistricts: number;
  readonly unmapped: number;
}> {
  const { ncVip, districts } = input;
  if (ncVip.voterStatsUrl !== undefined && isRefusedNcVoterFilePath(ncVip.voterStatsUrl)) {
    throw new Error('nc-vip: individual voter files are forbidden');
  }
  const feed: NcVipFeed | null =
    ncVip.feed ??
    (ncVip.vipZip !== undefined
      ? await parseNcVipZip(ncVip.vipZip.bytes, {
          year: ncVip.vipZip.year,
          asOf: ncVip.vipZip.asOf,
          sourceUrl: ncVip.vipZip.sourceUrl,
        })
      : ncVip.vipFiles !== undefined
        ? parseNcVipFeed(ncVip.vipFiles)
        : null);
  const voterStats: NcVoterStatsTable | null =
    ncVip.voterStats ??
    (ncVip.voterStatsRaw !== undefined ? parseNcVoterStats(ncVip.voterStatsRaw) : null);

  if (feed === null || voterStats === null) {
    return { rows: [], skippedMunicipal: 0, skippedSplitDistricts: 0, unmapped: 0 };
  }

  const joined = joinNcVipElectorate(feed, voterStats);
  const rows: BDistrictRegistration[] = [];
  const seen = new Set<string>();
  let unmapped = 0;

  for (const row of joined.districts) {
    const districtKey = ncVip.resolveDistrictKey(row);
    if (districtKey === null || !districts.has(districtKey)) {
      unmapped += 1;
      continue;
    }
    const sourceKey = `${districtKey}|${row.asOf}|state_statistics`;
    if (seen.has(sourceKey)) continue;
    seen.add(sourceKey);
    rows.push(
      BDistrictRegistrationSchema.parse({
        source_key: sourceKey,
        district_key: districtKey,
        registered: row.registered,
        active: null,
        as_of: row.asOf,
        basis: 'state_statistics',
        source_url: row.sourceUrl,
        quote: registrationQuote(row.districtName, String(row.registered), row.asOf),
        checked_at: ncVip.checkedAt,
      }),
    );
  }

  return {
    rows,
    skippedMunicipal: joined.skippedMunicipal,
    skippedSplitDistricts: joined.skippedSplitDistricts,
    unmapped,
  };
}

export type S07RegistrationDeps = {
  /** `--fetch`: conditional requests of every file the state's sources name (A2 step 1). */
  readonly fetch: boolean;
  readonly loadEavs?: (
    ctx: RunContext,
    fetch: boolean,
  ) => Promise<readonly (EavsEditionRows | EavsUnavailable)[]>;
  readonly loadCtCrosswalk?: (
    ctx: RunContext,
    fetch: boolean,
  ) => Promise<CtCrosswalk | { reason: string }>;
  readonly loadStateStatistics?: () => Promise<StateStatisticsFile>;
  /** The registered readers; STATE_STATISTICS_READERS unless a test gives others. */
  readonly readers?: Readonly<Record<string, StateStatisticsReader>>;
  /** The state's office refs of stage 4; absent: read from its `s04-expand` output. */
  readonly loadOfficeRefs?: (ctx: RunContext, state: string) => Promise<readonly OfficeRefRow[]>;
  /** Optional NC VIP whole-precinct feed + aggregate voter_stats loader for NC. */
  readonly loadNcVip?: (ctx: RunContext, fetch: boolean) => Promise<NcVipStageInput | null>;
};

/** The state's office refs of stage 4 (where party committee offices are made); none without. */
async function expandOfficeRefs(ctx: RunContext, state: string): Promise<readonly OfficeRefRow[]> {
  return (
    (await loadStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? []
  );
}

/** Stage 7's registration step; `fetch` is the command's `--fetch`. */
export function makeS07Registration(deps: S07RegistrationDeps): StageModule {
  return {
    id: 's07-registration',
    milestone: 4,
    blockingChecks: [BASE_DISTRICTS_CHECK, EAVS_FILE_CHECK],
    async states(ctx) {
      return (await listStageStates(ctx, 's01-base')).filter((state) => state !== NATION);
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const keys = await loadStageRows(ctx, 's01-base', state, 'districts', DistrictKeySchema);
      const districts = new Set((keys ?? []).map((row) => row.source_key));
      const stateKey = [...districts].find((key) => key.startsWith(STATE_DISTRICT));
      if (keys === null || stateKey === undefined) {
        return {
          files: [],
          checks: [
            {
              name: BASE_DISTRICTS_CHECK,
              passed: false,
              detail: keys === null ? 'no stage 1 output' : 'no state district',
            },
          ],
          datasets: {},
        };
      }
      const stateFips = stateKey.slice(STATE_DISTRICT.length);
      const counts = emptyCounts();
      const checks: StageResult['checks'][number][] = [
        { name: BASE_DISTRICTS_CHECK, passed: true, detail: `districts=${String(districts.size)}` },
      ];
      const datasets: Record<string, StageResult['datasets'][string]> = {};
      const rows: BDistrictRegistration[] = [];
      // Wisconsin's municipalities are coded by their FIPS place or county subdivision code.
      const municipal = municipalIndex(districts, stateFips);
      let municipalRows = 0;

      // EAVS (A2 step 2). Connecticut's towns are coded by the former counties: the Census
      // Bureau's crosswalk gives their planning-region codes; without it they stay unmapped.
      let crosswalk: ReadonlyMap<string, string> | undefined;
      if (state === CT_CROSSWALK.state) {
        const read = await (deps.loadCtCrosswalk ?? loadCtCrosswalk)(ctx, deps.fetch);
        if ('codes' in read) {
          crosswalk = read.codes;
          datasets[CT_CROSSWALK.dataset] = read.dataset;
        }
      }
      for (const edition of await (deps.loadEavs ?? loadEavs)(ctx, deps.fetch)) {
        const name = `${EAVS_FILE_CHECK}:${edition.edition.dataset}`;
        if ('reason' in edition) {
          checks.push({ name, passed: false, detail: edition.reason });
          continue;
        }
        checks.push({ name, passed: true, detail: `edition ${edition.dataset.edition}` });
        datasets[edition.edition.dataset] = edition.dataset;
        const read = eavsRegistrations({
          edition,
          state,
          stateFips,
          districts,
          counts,
          crosswalk,
          municipal,
        });
        municipalRows += (edition.byState.get(state) ?? []).filter(
          (row) => municipalDistrictKey(row.code, municipal) !== null,
        ).length;
        appendAll(rows, read);
      }
      if (checks.some((check) => !check.passed)) {
        // A blocking check failed: the state's last good output and conflicts stay as they are.
        return { files: [], checks, datasets };
      }

      // The state's own statistics (A2 step 3), through each entry's registered reader.
      const register = await (deps.loadStateStatistics ?? loadStateStatistics)();
      const readers = deps.readers ?? STATE_STATISTICS_READERS;
      const stateRows: StateStatisticsRow[] = [];
      for (const entry of register.states.filter((item) => item.state === state)) {
        const reader = readers[entry.id];
        if (reader === undefined) {
          ctx.log.warn('registration.no_reader', { state, entry: entry.id });
          continue;
        }
        const read = await reader(ctx, entry, { districts, stateFips, fetch: deps.fetch });
        for (const [level, value] of Object.entries(read.unmapped)) {
          const counter = `state_stats_unmapped:${level}`;
          counts[counter] = (counts[counter] ?? 0) + value;
        }
        Object.assign(datasets, read.datasets);
        appendAll(stateRows, read.rows);
        appendAll(rows, stateRegistrations(read.rows, counts));
      }

      if (state === 'NC' && deps.loadNcVip !== undefined) {
        const ncVip = await deps.loadNcVip(ctx, deps.fetch);
        if (ncVip !== null) {
          const ncJoined = await ncVipWholePrecinctRegistrations({ ncVip, districts });
          appendAll(rows, ncJoined.rows);
        }
      }

      // Party committee offices' electorate from the registration by party.
      const party = stateRows.some((row) => row.parties !== undefined)
        ? partyElectorateFacts({
            rows: stateRows,
            refs: await (deps.loadOfficeRefs ?? expandOfficeRefs)(ctx, state),
          })
        : { facts: [], set: 0, unknown: 0 };

      // Agreement (A2 step 5): both rows are kept; each disagreement is a conflict row.
      const { conflicts, compared } = registrationConflicts(rows);
      counts['registration_conflict'] = conflicts.length;
      await writeConflicts(ctx, 's07-registration', state, conflicts);

      rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
      const coverage = Object.entries(counts)
        .map(([name, value]) => CoverageRowSchema.parse({ name, value }))
        .sort((a, b) => byteOrder(a.name, b.name));
      checks.push({
        name: `${REGISTRATION_COUNTS_CHECK}:${state}`,
        passed: true,
        detail: coverage.map((row) => `${row.name}=${String(row.value)}`).join(' '),
      });
      ctx.log.info('registration.state', {
        state,
        rows: rows.length,
        compared,
        eavs_municipal: municipalRows,
        party_electorate: party.set,
        party_electorate_unknown: party.unknown,
        ...counts,
      });
      const files = [
        await opts.out.writeRows(S07_REGISTRATION_FILES.registrations, rows),
        await opts.out.writeRows(S07_REGISTRATION_FILES.coverage, coverage),
        await opts.out.writeRows(S07_REGISTRATION_FILES.facts, party.facts),
      ];
      return { files, checks, datasets };
    },
  };
}

/** Stage 7's registration step over the stored files (no `--fetch`). */
export const s07Registration: StageModule = makeS07Registration({ fetch: false });
