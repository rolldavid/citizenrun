// Illinois county ElectionStats CSV results reader (`il-electionstats-results`):
// streams official county ElectionStats v1 CSV feeds
// (`/eng/contests/search/date:<YYYY-MM-DD>/show_granularity_dt_id:7.csv`) for Madison County and
// Hancock County consolidated elections (April 2023 and April 2025).
//
// Key safeguards:
// - Streams CSV rows incrementally via `csv-parse` so multi-megabyte county exports (such as
//   Madison's ~10 MB precinct CSV) never expand into a giant in-memory row matrix.
// - Derives seat counts (`magnitude`) from the contest ballot identity
//   `(Total Votes Cast + Overvotes + Undervotes) / Total Ballots Cast` when ballots are positive;
//   leaves `magnitude: null` when a contest prints 0 ballots (as in 54 of 204 Hancock 2025
//   contests) so `allowOfficeSizeFallback` supplies the office's seat count.
// - Strictly refuses county PDF URLs (especially Hancock's April 2025 PDF, which was printed on
//   election night and differs from the official ElectionStats feed on 132 of 149 contests).
import { Readable } from 'node:stream';
import { parse as parseCsvStream } from 'csv-parse';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { cleanCell, countCell, parseSeatCountFromTitle, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['il-electionstats-results'] as const;
const SOURCE_ID = SOURCE_IDS[0];

export type IlElectionStatsCountyConfig = {
  readonly slug: string;
  readonly county: string;
  readonly countyFips: string;
  readonly host: string;
  readonly dates: readonly string[];
  /** True when the feed prints 0 ballots on many contests and must fall back to office size. */
  readonly allowOfficeSizeFallback: boolean;
};

/**
 * Verified Illinois counties publishing official consolidated election results as ElectionStats
 * v1 CSV feeds. Hancock County MUST be read exclusively from this feed and never from its April
 * 2025 election-night PDF.
 */
export const IL_ELECTIONSTATS_COUNTIES: readonly IlElectionStatsCountyConfig[] = Object.freeze([
  {
    slug: 'madison',
    county: 'Madison County',
    countyFips: '17119',
    host: 'electionhistory.madisoncountyil.gov',
    dates: ['2023-04-04', '2025-04-01'],
    allowOfficeSizeFallback: false,
  },
  {
    slug: 'hancock',
    county: 'Hancock County',
    countyFips: '17067',
    host: 'electionstats.hancockcounty-il.gov',
    dates: ['2023-04-04', '2025-04-01'],
    allowOfficeSizeFallback: false,
  },
]);

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(
  IL_ELECTIONSTATS_COUNTIES.map((entry) => entry.host.toLowerCase()),
);
const COUNTY_BY_FIPS: ReadonlyMap<string, IlElectionStatsCountyConfig> = new Map(
  IL_ELECTIONSTATS_COUNTIES.map((entry) => [entry.countyFips, entry]),
);
const COUNTY_BY_HOST: ReadonlyMap<string, IlElectionStatsCountyConfig> = new Map(
  IL_ELECTIONSTATS_COUNTIES.map((entry) => [entry.host.toLowerCase(), entry]),
);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

/** Builds the verified ElectionStats v1 CSV download URL for an Illinois county and election date. */
export function buildIlElectionStatsCsvUrl(host: string, date: string): string {
  const normalizedHost = host.trim().toLowerCase();
  if (!ALLOWED_HOSTS.has(normalizedHost)) {
    throw new ResultsFormatError(
      SOURCE_ID,
      `unverified Illinois ElectionStats host: ${normalizedHost}`,
    );
  }
  if (!ISO_DATE_RE.test(date)) {
    throw new ResultsFormatError(SOURCE_ID, `invalid election date: ${date}`);
  }
  return `https://${normalizedHost}/eng/contests/search/date:${date}/show_granularity_dt_id:7.csv`;
}

/** Validates that a URL targets an allowed Illinois ElectionStats CSV feed and never a county PDF. */
export function assertIlElectionStatsCsvUrl(url: string): IlElectionStatsCountyConfig {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ResultsFormatError(SOURCE_ID, `invalid ElectionStats URL: ${url}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new ResultsFormatError(SOURCE_ID, `ElectionStats URL must use https: ${url}`);
  }
  if (parsed.pathname.toLowerCase().endsWith('.pdf')) {
    throw new ResultsFormatError(
      SOURCE_ID,
      `PDF URLs are forbidden on the ElectionStats CSV source: ${url}`,
    );
  }
  const config = COUNTY_BY_HOST.get(parsed.hostname.toLowerCase());
  if (config === undefined || !parsed.pathname.toLowerCase().endsWith('.csv')) {
    throw new ResultsFormatError(SOURCE_ID, `unrecognized ElectionStats CSV URL: ${url}`);
  }
  return config;
}

/** Resolves the configured Illinois ElectionStats county from a stored export's FIPS prefix or URL. */
export function ilElectionStatsCountyFromStored(
  stored: Pick<StoredExport, 'objectKey' | 'url'>,
): IlElectionStatsCountyConfig | null {
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(\d{5})-/u.exec(base)?.[1];
  if (fips !== undefined) {
    const byFips = COUNTY_BY_FIPS.get(fips);
    if (byFips !== undefined) return byFips;
  }
  try {
    const parsed = new URL(stored.url);
    return COUNTY_BY_HOST.get(parsed.hostname.toLowerCase()) ?? null;
  } catch {
    return null;
  }
}

const REQUIRED_V1_CSV_COLUMNS = [
  'contest_id',
  'election_date',
  'office_name',
  'candidate_name',
  'is_pseudocandidate',
  'votes',
] as const;

const AGGREGATE_WRITEIN_RE =
  /^(?:write[- ]?ins?|write[- ]?in\s+(?:votes?|totals?)|all\s+other(?:\s+votes|s)?|others|scattered|scattering|unresolved\s+write[- ]?ins?|unqualified\s+write[- ]?ins?)$/iu;
const NAMED_WRITEIN_RE = /^(?<name>.+?)\s*\(write[- ]?in\)$/iu;
const NON_CANDIDATE_LABEL_RE =
  /^(?:over\s*votes?|under\s*votes?|total\s+votes\s+cast|total\s+ballots\s+cast|total\s+votes|ballots\s+cast|registered\s+voters?|blanks?|blank\s+votes?|no\s+candidate|none(?:\s+of\s+the\s+above)?|times\s+(?:cast|counted)|turnout|voter\s+turnout)$/iu;
const QUESTION_CHOICE_RE =
  /^(?:yes|no|for|against|retain|do\s+not\s+retain|approve|reject|in\s+favor|opposed)$/iu;

const MUNICIPAL_DISTRICT_TYPE_RE = /^(?:city|village|town)$/iu;
const TOWNSHIP_DISTRICT_TYPE_RE = /^township$/iu;
const SCHOOL_DISTRICT_TYPE_RE =
  /^(?:school\s+district|community\s+unit\s+school\s+district|community\s+consolidated\s+school\s+district|community\s+high\s+school\s+district|township\s+high\s+school\s+district|elementary\s+school\s+district|high\s+school\s+district|unit\s+school\s+district|community\s+college(?:\s+district)?)$/iu;
const SPECIAL_DISTRICT_TYPE_RE =
  /^(?:(?:public\s+)?library\s+district|park\s+district|fire\s+protection\s+district)$/iu;

/**
 * Combines ElectionStats v1 `office_name`, `district_type`, and `district_name` columns into a
 * canonical Illinois contest title suitable for `contest-maps/il.ts` and the contest inventory.
 */
export function composeIlElectionStatsContestName(
  officeName: string,
  districtType: string,
  districtName: string,
): string {
  const office = cleanCell(officeName).replace(/\s+/gu, ' ');
  const dType = cleanCell(districtType).replace(/\s+/gu, ' ');
  const dName = cleanCell(districtName).replace(/\s+/gu, ' ');
  if (office === '') return '';
  if (dName === '' || /^(?:county|state|statewide|countywide)$/iu.test(dType)) {
    return office;
  }
  const officeLower = office.toLowerCase();
  const dNameLower = dName.toLowerCase();
  if (officeLower.includes(dNameLower)) {
    return office;
  }
  if (MUNICIPAL_DISTRICT_TYPE_RE.test(dType)) {
    const prefixed = /^(?:city|village|town)\s+of\s+/iu.test(dName)
      ? dName
      : `${dType} of ${dName}`;
    return `${prefixed} ${office}`;
  }
  if (TOWNSHIP_DISTRICT_TYPE_RE.test(dType)) {
    const twp = /\btownship\b/iu.test(dName) ? dName : `${dName} Township`;
    return `${twp} ${office}`;
  }
  if (SCHOOL_DISTRICT_TYPE_RE.test(dType)) {
    const hasUnitWord =
      /\b(?:school|cusd|ccsd|chsd|thsd|esd|hsd|csd|usd|sd|district|dist\.?|college|ccd)\b/iu.test(
        dName,
      );
    const fullDistrict = hasUnitWord ? dName : `${dName} ${dType}`;
    return `${fullDistrict} ${office}`;
  }
  if (SPECIAL_DISTRICT_TYPE_RE.test(dType)) {
    const hasDistrictWord =
      /\b(?:library\s+district|park\s+district|fire\s+protection\s+district|fpd|pld)\b/iu.test(
        dName,
      );
    const fullDistrict = hasDistrictWord ? dName : `${dName} ${dType}`;
    return `${office} of ${fullDistrict}`;
  }
  return `${dName} ${office}`;
}

type PrecinctStats = {
  totalVotesCast: number;
  overvotes: number;
  undervotes: number;
  totalBallotsCast: number;
};

type ContestBucket = {
  readonly contestName: string;
  readonly districtText: string | null;
  readonly partyText: string | null;
  readonly electionLabel: string | null;
  readonly candidates: Map<string, { votes: number; partyText: string | null; writeIn: boolean }>;
  writeInTotal: number;
  totalVotesCast: number;
  overvotes: number;
  undervotes: number;
  totalBallotsCast: number;
  readonly precincts: Map<string, PrecinctStats>;
  readonly rawChoices: Set<string>;
};

const MAX_DERIVED_SEATS = 25;

/**
 * Derives a contest's seat count (`voteFor`) from ElectionStats v1 ballot accounting:
 * `(Total Votes Cast + Overvotes + Undervotes) / Total Ballots Cast`.
 * Returns `null` when `totalBallotsCast === 0` or the ratio is not a clean positive integer.
 */
export function deriveVoteForFromBallotCounts(input: {
  readonly totalVotesCast: number;
  readonly overvotes: number;
  readonly undervotes: number;
  readonly totalBallotsCast: number;
  readonly precincts?: ReadonlyMap<string, PrecinctStats>;
}): number | null {
  if (input.totalBallotsCast > 0) {
    const totalSlots = input.totalVotesCast + input.overvotes + input.undervotes;
    if (totalSlots > 0 && totalSlots % input.totalBallotsCast === 0) {
      const seats = totalSlots / input.totalBallotsCast;
      if (Number.isInteger(seats) && seats >= 1 && seats <= MAX_DERIVED_SEATS) {
        return seats;
      }
    }
  }
  if (input.precincts !== undefined && input.precincts.size > 0) {
    let consensus: number | null = null;
    for (const pct of input.precincts.values()) {
      if (pct.totalBallotsCast <= 0) continue;
      const slots = pct.totalVotesCast + pct.overvotes + pct.undervotes;
      if (slots <= 0 || slots % pct.totalBallotsCast !== 0) return null;
      const seats = slots / pct.totalBallotsCast;
      if (!Number.isInteger(seats) || seats < 1 || seats > MAX_DERIVED_SEATS) return null;
      if (consensus === null) consensus = seats;
      else if (consensus !== seats) return null;
    }
    return consensus;
  }
  return null;
}

export type IlElectionStatsParseOptions = {
  readonly county: string;
  readonly date?: string | undefined;
  readonly sourceId?: string | undefined;
};

function normalizeHeader(raw: readonly string[]): string[] {
  return raw.map((col, idx) =>
    cleanCell(idx === 0 ? col.replace(/^\uFEFF/u, '') : col).toLowerCase(),
  );
}

/**
 * Streams an Illinois ElectionStats v1 CSV export (`show_granularity_dt_id:7.csv`) into canonical
 * `ContestTally` rows. Uses `csv-parse`'s streaming parser so large county files (10+ MB) are
 * processed incrementally without holding the full raw CSV row array in memory.
 */
export async function parseIlElectionStatsCsvStream(
  input: Uint8Array | string | AsyncIterable<Uint8Array | string>,
  options: IlElectionStatsParseOptions,
): Promise<readonly ContestTally[]> {
  const sourceId = options.sourceId ?? SOURCE_ID;
  const sourceStream =
    typeof input === 'string'
      ? Readable.from([input])
      : input instanceof Uint8Array
        ? Readable.from([Buffer.from(input)])
        : Readable.from(input);

  const parser = sourceStream.pipe(
    parseCsvStream({
      delimiter: ',',
      relax_column_count: true,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    }),
  );

  let header: string[] | null = null;
  let idxContestId = -1;
  let idxElectionDate = -1;
  let idxElectionType = -1;
  let idxPrimaryParty = -1;
  let idxVoterStats = -1;
  let idxQuestionNum = -1;
  let idxQuestionText = -1;
  let idxOfficeName = -1;
  let idxDistrictType = -1;
  let idxDistrictName = -1;
  let idxCandidateName = -1;
  let idxIsPseudo = -1;
  let idxCandidateParty = -1;
  let idxGranularName = -1;
  let idxVotes = -1;

  const contests = new Map<string, ContestBucket>();

  try {
    for await (const rawRow of parser as AsyncIterable<readonly string[]>) {
      if (header === null) {
        header = normalizeHeader(rawRow);
        for (const required of REQUIRED_V1_CSV_COLUMNS) {
          if (!header.includes(required)) {
            throw new ResultsFormatError(
              sourceId,
              `Illinois ElectionStats CSV is missing required column "${required}"`,
            );
          }
        }
        idxContestId = header.indexOf('contest_id');
        idxElectionDate = header.indexOf('election_date');
        idxElectionType = header.indexOf('election_type');
        idxPrimaryParty = header.indexOf('primary_party');
        idxVoterStats = header.indexOf('is_voter_statistics');
        idxQuestionNum = header.indexOf('question_number');
        idxQuestionText = header.indexOf('question_text');
        idxOfficeName = header.indexOf('office_name');
        idxDistrictType = header.indexOf('district_type');
        idxDistrictName = header.indexOf('district_name');
        idxCandidateName = header.indexOf('candidate_name');
        idxIsPseudo = header.indexOf('is_pseudocandidate');
        idxCandidateParty = header.indexOf('candidate_party');
        idxGranularName = header.indexOf('granular_division_name');
        idxVotes = header.indexOf('votes');
        continue;
      }

      const cell = (idx: number): string => (idx >= 0 ? cleanCell(rawRow[idx]) : '');

      if (cell(idxVoterStats) === '1') continue;
      if (cell(idxQuestionText) !== '' || cell(idxQuestionNum) !== '') continue;

      const officeName = cell(idxOfficeName);
      if (officeName === '') continue;

      const rawDate = cell(idxElectionDate);
      const isoDate = rawDate.slice(0, 10);
      if (options.date !== undefined && isoDate !== options.date) continue;

      const contestId = cell(idxContestId);
      if (contestId === '') continue;

      const districtType = cell(idxDistrictType);
      const districtName = cell(idxDistrictName);
      const primaryParty = cell(idxPrimaryParty) || null;
      const electionType = cell(idxElectionType) || null;
      const year = isoDate.slice(0, 4);
      const electionLabel =
        electionType !== null
          ? /^\d{4}$/u.test(year)
            ? `${year} ${electionType}`
            : electionType
          : null;

      let bucket = contests.get(contestId);
      if (bucket === undefined) {
        const contestName = composeIlElectionStatsContestName(
          officeName,
          districtType,
          districtName,
        );
        if (contestName === '') continue;
        bucket = {
          contestName,
          districtText:
            districtName === '' || /^(?:county|state|statewide|countywide)$/iu.test(districtType)
              ? null
              : districtName,
          partyText: primaryParty,
          electionLabel,
          candidates: new Map(),
          writeInTotal: 0,
          totalVotesCast: 0,
          overvotes: 0,
          undervotes: 0,
          totalBallotsCast: 0,
          precincts: new Map(),
          rawChoices: new Set(),
        };
        contests.set(contestId, bucket);
      }

      const candidateRaw = cell(idxCandidateName).replace(/\s+/gu, ' ');
      if (candidateRaw === '') continue;
      const rawVotes = cell(idxVotes).replaceAll(',', '');
      if (rawVotes === '' || rawVotes === '*') continue;
      const votes = countCell(sourceId, rawVotes);
      if (votes === null) continue;

      const isPseudo = cell(idxIsPseudo) === '1';
      const upperCand = candidateRaw.toUpperCase();
      const precinctKey = cell(idxGranularName) || '__all__';

      const bumpPrecinct = (field: keyof PrecinctStats): void => {
        let pct = bucket.precincts.get(precinctKey);
        if (pct === undefined) {
          pct = { totalVotesCast: 0, overvotes: 0, undervotes: 0, totalBallotsCast: 0 };
          bucket.precincts.set(precinctKey, pct);
        }
        pct[field] += votes;
      };

      if (upperCand === 'TOTAL VOTES CAST') {
        bucket.totalVotesCast += votes;
        bumpPrecinct('totalVotesCast');
        continue;
      }
      if (upperCand === 'OVERVOTES' || upperCand === 'OVER VOTES') {
        bucket.overvotes += votes;
        bumpPrecinct('overvotes');
        continue;
      }
      if (upperCand === 'UNDERVOTES' || upperCand === 'UNDER VOTES') {
        bucket.undervotes += votes;
        bumpPrecinct('undervotes');
        continue;
      }
      if (upperCand === 'TOTAL BALLOTS CAST') {
        bucket.totalBallotsCast += votes;
        bumpPrecinct('totalBallotsCast');
        continue;
      }
      if (AGGREGATE_WRITEIN_RE.test(candidateRaw)) {
        bucket.writeInTotal += votes;
        continue;
      }
      if (isPseudo || NON_CANDIDATE_LABEL_RE.test(candidateRaw)) {
        continue;
      }

      bucket.rawChoices.add(candidateRaw);
      const rawParty = cell(idxCandidateParty) || null;
      const wiMatch = NAMED_WRITEIN_RE.exec(candidateRaw);
      const isNamedWriteIn =
        wiMatch !== null || (rawParty !== null && /^write[- ]?in$/iu.test(rawParty));
      const cleanName =
        wiMatch?.groups?.['name'] !== undefined ? cleanCell(wiMatch.groups['name']) : candidateRaw;
      if (cleanName === '' || looksPersonal(cleanName)) continue;

      const partyText =
        rawParty === null || /^(?:non-?partisan|np|write[- ]?in)$/iu.test(rawParty)
          ? null
          : rawParty;

      const existing = bucket.candidates.get(cleanName);
      if (existing === undefined) {
        bucket.candidates.set(cleanName, {
          votes,
          partyText,
          writeIn: isNamedWriteIn,
        });
      } else {
        existing.votes += votes;
        if (existing.partyText === null && partyText !== null) {
          existing.partyText = partyText;
        }
        existing.writeIn = existing.writeIn && isNamedWriteIn;
      }
    }
  } catch (error) {
    if (error instanceof ResultsFormatError) throw error;
    throw new ResultsFormatError(sourceId, 'Illinois ElectionStats export is not valid CSV');
  }

  if (header === null) {
    throw new ResultsFormatError(sourceId, 'Illinois ElectionStats CSV export is empty');
  }

  const tallies: ContestTally[] = [];
  for (const bucket of contests.values()) {
    if (
      bucket.rawChoices.size > 0 &&
      [...bucket.rawChoices].every((choice) => QUESTION_CHOICE_RE.test(choice))
    ) {
      continue;
    }

    const candidates = [...bucket.candidates.entries()]
      .map(([name, info]) => ({
        name,
        partyText: info.partyText,
        votes: info.votes,
        writeIn: info.writeIn,
      }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    if (candidates.length === 0 && bucket.writeInTotal === 0) continue;

    // Hold Madison County district contests until multi-county Census tables supply all counties
    // to unitIndex (e.g. Collinsville CUSD 10 shared with St. Clair County).
    if (
      options.county === 'Madison County' &&
      /\b(?:cusd|esd|hsd|school|community\s+unit|fire\s+protection|park\s+district|library\s+district|sanitary|water\s+district|conservation|levee|drainage|college\s+district)\b/iu.test(
        bucket.contestName,
      )
    ) {
      continue;
    }

    const derivedMag = deriveVoteForFromBallotCounts({
      totalVotesCast: bucket.totalVotesCast,
      overvotes: bucket.overvotes,
      undervotes: bucket.undervotes,
      totalBallotsCast: bucket.totalBallotsCast,
      precincts: bucket.precincts,
    });
    const magnitude = derivedMag ?? parseSeatCountFromTitle(bucket.contestName);

    tallies.push({
      contestName: bucket.contestName,
      jurisdictionText: options.county,
      districtText: bucket.districtText,
      partyText: bucket.partyText,
      electionLabel: bucket.electionLabel,
      magnitude,
      candidates,
      writeInTotal: bucket.writeInTotal,
    });
  }

  return sortTallies(tallies);
}

const ALL_DATES: readonly string[] = Object.freeze(
  [...new Set(IL_ELECTIONSTATS_COUNTIES.flatMap((entry) => entry.dates))].sort(),
);

const FALLBACK_COUNTIES: ReadonlySet<string> = new Set(
  IL_ELECTIONSTATS_COUNTIES.filter((entry) => entry.allowOfficeSizeFallback).map(
    (entry) => entry.county,
  ),
);

function countiesForDate(date: string): readonly IlElectionStatsCountyConfig[] {
  return IL_ELECTIONSTATS_COUNTIES.filter((entry) => entry.dates.includes(date));
}

export const ilElectionStatsResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IL',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  allowOfficeSizeFallback: (tally) =>
    tally.jurisdictionText !== null && FALLBACK_COUNTIES.has(tally.jurisdictionText),
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(ALL_DATES);
  },

  expectedExportUrls(date: string): readonly string[] {
    return countiesForDate(date).map((entry) => buildIlElectionStatsCsvUrl(entry.host, date));
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const entries = countiesForDate(date);
    if (entries.length === 0) return null;
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const entry of entries) {
      const url = buildIlElectionStatsCsvUrl(entry.host, date);
      try {
        const stored = await downloadExport(ctx, ilElectionStatsResults, {
          date,
          url,
          fileName: `${entry.countyFips}-${entry.slug}-${date}.csv`,
          previous,
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ResultsFetchError) {
          lastError = error;
          continue;
        }
        throw error;
      }
    }
    if (first === null && lastError !== null) {
      throw lastError;
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const county = assertIlElectionStatsCsvUrl(stored.url);
    return parseIlElectionStatsCsvStream(raw, {
      county: county.county,
      date: stored.date,
      sourceId: SOURCE_ID,
    });
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return parseIlElectionStatsCsvStream(raw, {
      county: 'Madison County',
      date,
      sourceId: SOURCE_ID,
    });
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const county = assertIlElectionStatsCsvUrl(stored.url);
      if (!county.dates.includes(stored.date)) return false;
      const tallies = await parseIlElectionStatsCsvStream(raw, {
        county: county.county,
        date: stored.date,
        sourceId: SOURCE_ID,
      });
      return tallies.length > 0;
    } catch {
      return false;
    }
  },
};

export const SOURCE: StateResultsSource = ilElectionStatsResults;
