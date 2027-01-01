// Indiana Election Division official ENR results reader (`in-results`):
// parses official Indiana Election Night Reporting (`enr.indianavoters.in.gov`) election packages
// (`settings.json` + `AllOfficeResults.csv` or `OffCatC_*_A.json` category files) into
// `ContestTally` rows, including the certified 2022, 2023, and 2024 general election archives.
//
// Certification policy:
// - State-certified offices under IC 3-12-5 (federal, statewide, General Assembly, judges, and
//   prosecuting attorneys) strictly require `Root.Certified === 'T'` in `settings.json`.
// - After county canvass completes (IC 3-12-4-9), if `settings.json` still carries
//   `Root.Certified === 'F'`, county, city, town, township, and school local contests may be read
//   with an explicit county-declared / state-mark-pending note while daily checks continue until
//   `Certified` flips to `'T'` and clears the note automatically.
import { Readable } from 'node:stream';
import { crc32, deflateRawSync } from 'node:zlib';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { readDelimited } from '../../lib/csv.ts';
import type { RunContext } from '../../lib/runner.ts';
import { choiceRole } from './aggregate.ts';
import {
  ContestAccumulator,
  assertCertifiedElection,
  cleanCell,
  fetchPage,
  parseJsonPayload,
  sortTallies,
  withZip,
} from './read.ts';
import { EXPORT_MAX_BYTES, ExportSidecarSchema, exportKey } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['in-results'] as const;
const SOURCE_ID = SOURCE_IDS[0];

export const IN_ENR_BASE_URL = 'https://enr.indianavoters.in.gov';
export const IN_CERTIFIED_LABEL = 'Certified=T';
export const IN_COUNTY_DECLARED_NOTE =
  'declared by the county board, state mark not yet given' as const;
export const IN_UNOPPOSED_PRIMARY_NOTE =
  'unopposed municipal primary nominee, no November general contest (IC 3-10-6-7.5)' as const;
export const IN_2022_GENERAL_DATE = '2022-11-08';
export const IN_2023_GENERAL_DATE = '2023-11-07';
export const IN_2024_GENERAL_DATE = '2024-11-05';
export const IN_2022_GENERAL_SETTINGS_URL =
  'https://enr.indianavoters.in.gov/archive/2022General/data/settings.json';
export const IN_2022_GENERAL_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2022General/download/AllOfficeResults.csv';
export const IN_2023_PRIMARY_SETTINGS_URL =
  'https://enr.indianavoters.in.gov/archive/2023Primary/data/settings.json';
export const IN_2023_PRIMARY_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2023Primary/download/AllOfficeResults.csv';
export const IN_2023_GENERAL_SETTINGS_URL =
  'https://enr.indianavoters.in.gov/archive/2023General/data/settings.json';
export const IN_2023_GENERAL_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2023General/download/AllOfficeResults.csv';
export const IN_2024_GENERAL_SETTINGS_URL =
  'https://enr.indianavoters.in.gov/archive/2024General/data/settings.json';
export const IN_2024_GENERAL_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2024General/download/AllOfficeResults.csv';
export const IN_LIVE_SETTINGS_URL = 'https://enr.indianavoters.in.gov/site/data/settings.json';
export const IN_LIVE_CSV_URL =
  'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv';
export const IN_2024_PRIMARY_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2024Primary/download/AllOfficeResults.csv';
export const IN_2026_PRIMARY_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2026Primary/download/AllOfficeResults.csv';
export const IN_2024_PRIMARY_SETTINGS_URL =
  'https://enr.indianavoters.in.gov/archive/2024Primary/data/settings.json';
export const IN_2026_PRIMARY_SETTINGS_URL =
  'https://enr.indianavoters.in.gov/archive/2026Primary/data/settings.json';
export const IN_2026_GENERAL_SETTINGS_URL =
  'https://enr.indianavoters.in.gov/site/data/settings.json';

/** Minimum calendar days after election day before county canvass (IC 3-12-4-9 / IC 3-12-5-1, 2nd Monday). */
const IN_COUNTY_CANVASS_DAYS = 13;

export type InArchiveFeed = {
  readonly date: string;
  readonly slug: string;
  readonly settingsUrl: string;
  readonly csvUrl: string;
};

/** Official certified Indiana general election archive feeds backfilled once by the results timer. */
export const IN_ARCHIVE_GENERAL_FEEDS: readonly InArchiveFeed[] = Object.freeze([
  {
    date: IN_2022_GENERAL_DATE,
    slug: '2022General',
    settingsUrl: IN_2022_GENERAL_SETTINGS_URL,
    csvUrl: IN_2022_GENERAL_CSV_URL,
  },
  {
    date: IN_2023_GENERAL_DATE,
    slug: '2023General',
    settingsUrl: IN_2023_GENERAL_SETTINGS_URL,
    csvUrl: IN_2023_GENERAL_CSV_URL,
  },
  {
    date: IN_2024_GENERAL_DATE,
    slug: '2024General',
    settingsUrl: IN_2024_GENERAL_SETTINGS_URL,
    csvUrl: IN_2024_GENERAL_CSV_URL,
  },
]);

/** Returns the known official Indiana archive feed for `date`, or null for other election dates. */
export function inArchiveFeedForDate(date: string): InArchiveFeed | null {
  return IN_ARCHIVE_GENERAL_FEEDS.find((feed) => feed.date === date) ?? null;
}

/** Lists official certified Indiana archive dates strictly prior to `today`. */
export function inListedArchiveDates(today: string): readonly string[] {
  if (!IsoDateSchema.safeParse(today).success) return [];
  return IN_ARCHIVE_GENERAL_FEEDS.map((feed) => feed.date)
    .filter((date) => date < today)
    .sort();
}

const NAMED_WRITE_IN = /^(.+?)\s*\(W\/I\)$/iu;
const NON_PARTY_ABBREV: ReadonlySet<string> = new Set(['', 'N', 'NP', 'NONPARTISAN', 'O']);

type RawPolParty = {
  readonly POLITICALPARTYID?: string;
  readonly PARTY_NAME?: string;
  readonly PARTY_ABBREV?: string;
};

export type InEnrSettingsDoc = {
  readonly Root?: {
    readonly WriteTime?: string;
    readonly CurrentElection?: string;
    readonly ElectionType?: string;
    readonly Certified?: unknown;
    readonly PolParties?: {
      readonly PolParty?: RawPolParty | readonly RawPolParty[];
    };
  };
};

type RawCandidate = {
  readonly NAME_ON_BALLOT?: string;
  readonly POLITICALPARTYID?: string;
  readonly PARTY?: string;
  readonly PARTY_ABBREV?: string;
  readonly TOTAL?: number | string;
  readonly TOTAL_VOTES?: number | string;
  readonly isWinner?: boolean | string;
  readonly IsWinner?: boolean | string;
  readonly IS_WINNER?: boolean | string;
  readonly Winner?: boolean | string;
};

type RawRace = {
  readonly OFFICEID?: string;
  readonly OFFICE_TITLE?: string;
  readonly NumofSeats?: number | string;
  readonly Candidates?: {
    readonly Candidate?: RawCandidate | readonly RawCandidate[];
  };
  readonly Jurisdiction?: {
    readonly JURISDICTION_TYPE?: string;
    readonly JURISDICTION_NAME?: string;
  };
};

type RawRegion = {
  readonly MAP_JURISDICTION_TYPE?: string;
  readonly MAP_JURISDICTION_NAME?: string;
  readonly Races?: {
    readonly Race?: RawRace | readonly RawRace[];
  };
};

export type InEnrCategoryDoc = {
  readonly Root?: {
    readonly StatewideSummary?: {
      readonly Race?: RawRace | readonly RawRace[];
    };
    readonly OfficeCategory?: {
      readonly OFFICECATEGORYID?: string;
      readonly OFFICE_CATEGORY_NAME?: string;
      readonly Regions?: {
        readonly Region?: RawRegion | readonly RawRegion[];
      };
    };
  };
};

/** Self-contained single-file Indiana ENR JSON bundle carrying settings + category files. */
export type InEnrBundleDoc = {
  readonly settings: InEnrSettingsDoc;
  readonly categories: readonly InEnrCategoryDoc[];
};

export type InCertificationStatus = 'state_certified' | 'county_declared_pending_state_mark';

export type ValidatedInSettings = {
  readonly electionDate: string;
  readonly electionType: 'G' | 'P' | 'S';
  readonly electionLabel: string;
  readonly certified: boolean;
  readonly certificationStatus: InCertificationStatus;
  readonly writeTime: string | null;
  readonly partyById: ReadonlyMap<string, string>;
  readonly partyByAbbrev: ReadonlyMap<string, string>;
};

export type ValidateInSettingsOptions = {
  /**
   * When true, permits `Root.Certified === 'F'` after county canvass (IC 3-12-4-9) so county,
   * city, town, township, and school local contests can be read with an explicit county-declared
   * note while keeping strict `Certified === 'T'` for state-certified offices (IC 3-12-5).
   */
  readonly allowCountyDeclaredLocal?: boolean;
};

/** Parses an ISO date prefix (`YYYY-MM-DD`) from an Indiana ENR `WriteTime` timestamp. */
function parseWriteTimeIsoDate(raw: string | undefined): string | null {
  const text = cleanCell(raw);
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T|\s)/iu.exec(text);
  if (match?.[1] === undefined) return null;
  return IsoDateSchema.safeParse(match[1]).success ? match[1] : null;
}

function isoDayNumber(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.floor(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) / 86_400_000);
}

/**
 * True when an Indiana ENR `WriteTime` is on or after completion of the county canvass window
 * (13 days after election day under IC 3-12-4-9 / IC 3-12-5-1). Returns false when `WriteTime`
 * is missing or precedes canvass completion so election-night files are never treated as county-declared.
 */
export function isAfterInCountyCanvass(electionDate: string, writeTime: string | null): boolean {
  if (writeTime === null) return false;
  const writeDate = parseWriteTimeIsoDate(writeTime);
  if (writeDate === null) return false;
  return isoDayNumber(writeDate) - isoDayNumber(electionDate) >= IN_COUNTY_CANVASS_DAYS;
}

/**
 * True when `settings.json` should continue to be checked daily because the state `Certified`
 * mark has not yet flipped to `'T'`. Clears automatically once `Certified === 'T'`.
 */
export function shouldRecheckInCertification(settings: ValidatedInSettings): boolean {
  return !settings.certified;
}

export type InCertificationScope = 'state' | 'local' | 'unknown';

const IN_CLERK_OF_CIRCUIT_COURT_RE =
  /\b(?:clerk\s+of\s+(?:the\s+)?circuit\s+court|circuit\s+court\s+clerk)\b/iu;

const IN_STATE_CERTIFIED_RE =
  /\b(?:president|vice\s+president|u\.?s\.?\s+senat(?:or|e)|united\s+states\s+senat(?:or|e)|u\.?s\.?\s+rep(?:resentative)?|united\s+states\s+rep(?:resentative)?|representative\s+in\s+congress|congressional\s+district|governor|lieutenant\s+governor|lt\.?\s+governor|attorney\s+general|secretary\s+of\s+state|state\s+comptroller|auditor\s+of\s+state|state\s+auditor|treasurer\s+of\s+state|state\s+treasurer|state\s+senat(?:or|e)|state\s+rep(?:resentative)?|state\s+house|supreme\s+court|court\s+of\s+appeals|tax\s+court|prosecuting\s+attorney|judge|justice|circuit\s+court|superior\s+court|probate\s+court|small\s+claims\s+court|city\s+court|town\s+court|precinct\s+committeem(?:an|en|ember)|convention\s+delegate|public\s+question|constitutional\s+amendment|referendum)\b/iu;

const IN_LOCAL_COUNTY_DECLARED_RE =
  /\b(?:county\s+commiss?ion|board\s+of\s+(?:county\s+)?commissioners|commissioner\b|county\s+council|county\s+auditor|\bauditor\b|county\s+recorder|\brecorder\b|county\s+treasurer|\btreasurer\b|county\s+sheriff|\bsheriff\b|county\s+coroner|\bcoroner\b|county\s+surveyor|\bsurveyor\b|county\s+assessor|\bassessor\b|county\s+clerk|clerk\s+of\s+(?:the\s+)?circuit\s+court|circuit\s+court\s+clerk|\bmayor\b|common\s+council|city[- ]county\s+council|city\s+council|town\s+council|town\s+board|city\s+clerk|town\s+clerk|clerk[- ]?treasurer|township\s+trustee|\btrustee\b|township\s+(?:advisory\s+|adivosry\s+)?board|advisory\s+board|township\s+assessor|township\s+constable|school\s+board|board\s+of\s+school\s+trustees|board\s+of\s+education|school\s+corp(?:oration)?|community\s+schools?)\b/iu;

const IN_LOCAL_CATEGORY_RE =
  /\b(?:county\s+(?:commissioner|council|auditor|recorder|treasurer|sheriff|coroner|surveyor|assessor)|clerk\s+of\s+the\s+circuit\s+court|mayor|city[- ]county|city\s+common\s+council|city\s+clerk|town\s+council|town\s+clerk|township\s+(?:trustee|board|assessor|constable)|school\s+board)\b/iu;

/**
 * Classifies an Indiana ENR contest under Indiana certification law:
 * - `'state'`: state-certified offices under IC 3-12-5 (federal, statewide, General Assembly,
 *   all judges, and prosecuting attorneys) plus party/referendum items — strictly gated on `Certified === 'T'`.
 * - `'local'`: county, city, town, township, and school contests declared by county election
 *   boards under IC 3-12-4-9.
 * - `'unknown'`: unrecognized titles, held back under `Certified === 'F'` (fail-closed).
 */
export function classifyInCertificationScope(
  contestName: string,
  categoryName?: string | null,
): InCertificationScope {
  const title = cleanCell(contestName);
  const category = cleanCell(categoryName ?? '');
  const combined = category !== '' ? `${title} ${category}` : title;
  if (combined === '') return 'unknown';

  // Clerk of the Circuit Court is a county office under IC 3-12-4-9, not a judicial office.
  if (IN_CLERK_OF_CIRCUIT_COURT_RE.test(combined) && !/\bjudge\b/iu.test(combined)) {
    return 'local';
  }
  if (IN_STATE_CERTIFIED_RE.test(combined)) {
    return 'state';
  }
  if (IN_LOCAL_CATEGORY_RE.test(category) || IN_LOCAL_COUNTY_DECLARED_RE.test(title)) {
    return 'local';
  }
  return 'unknown';
}

function asArray<T>(value: T | readonly T[] | null | undefined): readonly T[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? (value as readonly T[]) : [value as T];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses an Indiana ENR `MM/DD/YYYY` election date string into ISO `YYYY-MM-DD`. */
export function parseInElectionDate(raw: string | undefined): string | null {
  const text = cleanCell(raw);
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(text);
  if (match === null) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) return null;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Validates an Indiana ENR `settings.json` payload. By default strictly requires
 * `Root.Certified === 'T'` and (when provided) matching `expectedDate`. When
 * `options.allowCountyDeclaredLocal` is true, also accepts `Root.Certified === 'F'` after county
 * canvass (`WriteTime` >= 13 days after election day) so county-declared local contests (IC 3-12-4-9)
 * can be read with an explicit pending-state-mark note while keeping state-certified offices gated.
 */
export function validateInSettings(
  input: string | Uint8Array | InEnrSettingsDoc,
  expectedDate?: string,
  options?: ValidateInSettingsOptions,
): ValidatedInSettings {
  const rawDoc: unknown =
    typeof input === 'string' || input instanceof Uint8Array
      ? parseJsonPayload(SOURCE_ID, input)
      : input;
  if (!isRecord(rawDoc) || !isRecord(rawDoc['Root'])) {
    throw new ResultsFormatError(SOURCE_ID, 'Indiana ENR settings.json is missing Root');
  }
  const root = rawDoc['Root'] as NonNullable<InEnrSettingsDoc['Root']>;

  const electionDate = parseInElectionDate(root.CurrentElection);
  if (electionDate === null) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'Indiana ENR settings.json has a missing or invalid CurrentElection date',
    );
  }

  const writeTime = cleanCell(root.WriteTime) || null;
  const rawCert = typeof root.Certified === 'string' ? root.Certified.trim() : null;
  const allowLocalFallback =
    options?.allowCountyDeclaredLocal === true &&
    rawCert === 'F' &&
    isAfterInCountyCanvass(electionDate, writeTime);

  if (allowLocalFallback) {
    if (expectedDate !== undefined && electionDate !== expectedDate) {
      throw new ResultsFormatError(
        SOURCE_ID,
        `election payload date ${electionDate} does not match expected ${expectedDate}`,
      );
    }
  } else {
    // Strict Certified === 'T' guard: never accept uncertified ('F'), empty, or missing payloads.
    assertCertifiedElection(SOURCE_ID, {
      flag: root.Certified,
      accepted: ['T'],
      expectedDate,
      actualDate: electionDate,
      label: 'Root.Certified',
    });
  }

  const certified = rawCert === 'T';
  const certificationStatus: InCertificationStatus = certified
    ? 'state_certified'
    : 'county_declared_pending_state_mark';

  const rawType = cleanCell(root.ElectionType).toUpperCase();
  const electionType: 'G' | 'P' | 'S' =
    rawType === 'P' ? 'P' : rawType === 'S' ? 'S' : rawType === 'G' ? 'G' : 'G';
  const year = electionDate.slice(0, 4);
  const electionLabel =
    electionType === 'P'
      ? `${year} Primary Election`
      : electionType === 'S'
        ? `${year} Special Election`
        : `${year} General Election`;

  const partyById = new Map<string, string>();
  const partyByAbbrev = new Map<string, string>();
  for (const party of asArray(root.PolParties?.PolParty)) {
    const id = cleanCell(party.POLITICALPARTYID);
    const name = cleanCell(party.PARTY_NAME);
    const abbrev = cleanCell(party.PARTY_ABBREV).toUpperCase();
    if (name !== '') {
      if (id !== '') partyById.set(id, name);
      if (abbrev !== '') partyByAbbrev.set(abbrev, name);
    }
  }

  return {
    electionDate,
    electionType,
    electionLabel,
    certified,
    certificationStatus,
    writeTime,
    partyById,
    partyByAbbrev,
  };
}

function resolvePartyName(candidate: RawCandidate, settings: ValidatedInSettings): string | null {
  const id = cleanCell(candidate.POLITICALPARTYID);
  const abbrev = cleanCell(candidate.PARTY ?? candidate.PARTY_ABBREV).toUpperCase();
  if (NON_PARTY_ABBREV.has(abbrev) && id === '') return null;
  const fromId = id !== '' ? settings.partyById.get(id) : undefined;
  const resolved =
    fromId ?? (abbrev !== '' ? settings.partyByAbbrev.get(abbrev) : undefined) ?? (abbrev || null);
  if (resolved === null) return null;
  if (/^non[\s-]*partisan$/iu.test(resolved)) return null;
  return resolved;
}

function parseVoteCount(value: number | string | undefined): number {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0) {
      throw new ResultsFormatError(SOURCE_ID, 'an Indiana ENR vote total is not a whole number');
    }
    return value;
  }
  const text = cleanCell(value);
  if (text === '') return 0;
  if (!/^\d{1,12}$/u.test(text)) {
    throw new ResultsFormatError(SOURCE_ID, 'an Indiana ENR vote total is not a whole number');
  }
  return Number(text);
}

function parseSeats(value: number | string | undefined): number | null {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  const text = cleanCell(value);
  if (text === '' || !/^\d{1,4}$/u.test(text)) return null;
  const n = Number(text);
  return n > 0 ? n : null;
}

function parseIsWinner(candidate: RawCandidate): boolean | undefined {
  const raw = candidate.isWinner ?? candidate.IsWinner ?? candidate.IS_WINNER ?? candidate.Winner;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw !== 'string') return undefined;
  const norm = cleanCell(raw).toLowerCase();
  if (norm === 't' || norm === 'y' || norm === 'yes' || norm === 'true' || norm === '1') {
    return true;
  }
  if (norm === 'f' || norm === 'n' || norm === 'no' || norm === 'false' || norm === '0') {
    return false;
  }
  return undefined;
}

function writeInName(choice: string): string | null {
  return NAMED_WRITE_IN.exec(choice.trim())?.[1]?.trim() ?? null;
}

/**
 * True when an ENR race carries explicit candidate `isWinner` flags that contradict the vote
 * counts (e.g. a lower-vote or tied candidate is marked winner over an unmarked candidate with
 * equal/more votes, more winners are marked than seats, or all candidates are explicitly marked
 * non-winners despite positive votes). Such contests are held (`holdWinner: true`).
 */
export function hasInWinnerMarkVoteConflict(
  candidates: readonly ContestTally['candidates'][number][],
  magnitude: number | null,
): boolean {
  const withFlag = candidates.filter((c) => c.isWinner !== undefined);
  if (withFlag.length === 0) return false;
  const markedWinners = candidates.filter((c) => c.isWinner === true);
  const nonWinners = candidates.filter((c) => c.isWinner !== true);
  if (markedWinners.length === 0) {
    // Explicit `isWinner: false` on every candidate despite positive votes contradicts vote counts.
    return (
      withFlag.length === candidates.length && candidates.some((c) => !c.writeIn && c.votes > 0)
    );
  }
  if (magnitude !== null && markedWinners.length > magnitude) {
    return true;
  }
  const minWinnerVotes = Math.min(...markedWinners.map((c) => c.votes));
  const maxNonWinnerVotes = nonWinners.reduce((max, c) => Math.max(max, c.votes), -1);
  if (maxNonWinnerVotes > minWinnerVotes) return true;
  if (maxNonWinnerVotes === minWinnerVotes && maxNonWinnerVotes > 0) return true;
  return false;
}

function isPersonAsTitleRace(contestName: string, candidates: readonly RawCandidate[]): boolean {
  const normTitle = cleanCell(contestName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  if (normTitle === '') return false;
  return candidates.some((candidate) => {
    const normCand = cleanCell(candidate.NAME_ON_BALLOT)
      .replace(NAMED_WRITE_IN, '$1')
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim();
    return normCand !== '' && normCand === normTitle;
  });
}

function decorateInTally(tally: ContestTally, settings: ValidatedInSettings): ContestTally {
  const holdWinner =
    tally.holdWinner === true || hasInWinnerMarkVoteConflict(tally.candidates, tally.magnitude);
  const certificationNote = settings.certified ? undefined : IN_COUNTY_DECLARED_NOTE;
  if (!holdWinner && certificationNote === undefined) return tally;
  return {
    ...tally,
    ...(holdWinner ? { holdWinner: true } : {}),
    ...(certificationNote !== undefined ? { certificationNote } : {}),
  };
}

/** Maps each `OFFICEID` to the set of counties (`Locality` regions) where it appears on the ballot. */
function officeCountiesOf(doc: InEnrCategoryDoc): ReadonlyMap<string, ReadonlySet<string>> {
  const map = new Map<string, Set<string>>();
  for (const region of asArray(doc.Root?.OfficeCategory?.Regions?.Region)) {
    const regionCounty =
      cleanCell(region.MAP_JURISDICTION_TYPE).toLowerCase() === 'locality'
        ? cleanCell(region.MAP_JURISDICTION_NAME)
        : '';
    for (const race of asArray(region.Races?.Race)) {
      const officeId = cleanCell(race.OFFICEID);
      if (officeId === '') continue;
      const raceCounty =
        cleanCell(race.Jurisdiction?.JURISDICTION_TYPE).toLowerCase() === 'locality'
          ? cleanCell(race.Jurisdiction?.JURISDICTION_NAME)
          : '';
      const county = raceCounty || regionCounty;
      if (county === '') continue;
      const set = map.get(officeId) ?? new Set<string>();
      set.add(county);
      map.set(officeId, set);
    }
  }
  return map;
}

const BARE_TOWNSHIP_TITLE = /^(?<name>[a-z .'-]+?\s+(?:township|twp\.?))(?<tail>,\s*.+)?$/iu;
const HAS_OFFICE_ROLE =
  /\b(?:trustee|board|advisory|assessor|constable|council|judge|court|clerk|mayor|school|commissioner|sheriff|auditor|treasurer|coroner|recorder|surveyor|prosecut)\b/iu;

/**
 * Qualifies a bare Indiana township title (such as Porter County's "Union Township") using the
 * enclosing ENR `OFFICE_CATEGORY_NAME` when the title itself omits the office role. Leaves all
 * already-qualified titles and unrecognized categories unchanged.
 */
export function qualifyInTownshipTitle(title: string, categoryName: string | undefined): string {
  if (HAS_OFFICE_ROLE.test(title)) return title;
  const match = BARE_TOWNSHIP_TITLE.exec(title);
  if (match?.groups?.['name'] === undefined) return title;
  const cat = cleanCell(categoryName).toLowerCase();
  if (cat === '') return title;
  let role: string | null = null;
  if (/\btownship\s+(?:advisory\s+)?board\b/u.test(cat)) {
    role = 'Board';
  } else if (/\btownship\s+trustee\b/u.test(cat)) {
    role = 'Trustee';
  } else if (/\btownship\s+assessor\b/u.test(cat)) {
    role = 'Assessor';
  }
  if (role === null) return title;
  const tail = match.groups['tail'] ?? '';
  return `${match.groups['name']} ${role}${tail}`;
}

/**
 * Parses one Indiana ENR `OffCatC_*_A.json` category document using previously validated
 * `settings.json` metadata (which already enforced `Certified === 'T'`).
 */
export function parseInCategoryJson(
  input: string | Uint8Array | InEnrCategoryDoc,
  settings: ValidatedInSettings,
): readonly ContestTally[] {
  const rawDoc: unknown =
    typeof input === 'string' || input instanceof Uint8Array
      ? parseJsonPayload(SOURCE_ID, input)
      : input;
  if (!isRecord(rawDoc) || !isRecord(rawDoc['Root'])) {
    throw new ResultsFormatError(SOURCE_ID, 'Indiana ENR category JSON is missing Root');
  }
  const doc = rawDoc as InEnrCategoryDoc;
  const races = asArray(doc.Root?.StatewideSummary?.Race);
  if (races.length === 0) return [];

  const categoryName = cleanCell(doc.Root?.OfficeCategory?.OFFICE_CATEGORY_NAME);
  const countiesByOffice = officeCountiesOf(doc);
  const tallies: ContestTally[] = [];

  for (const race of races) {
    const rawContestName = cleanCell(race.OFFICE_TITLE).replace(/\s+/gu, ' ');
    if (rawContestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'an Indiana ENR race has no OFFICE_TITLE');
    }
    const contestName = qualifyInTownshipTitle(rawContestName, categoryName);
    const candidates = asArray(race.Candidates?.Candidate);
    if (candidates.length === 0) continue;
    // Skip malformed races where a county clerk entered a candidate's name as OFFICE_TITLE
    // (e.g. Jay County assessor person-title quirk).
    if (isPersonAsTitleRace(contestName, candidates)) continue;
    // When Certified === 'F' (post-canvass local fallback), keep state-certified offices
    // (IC 3-12-5: federal, statewide, legislature, judges, prosecutors) strictly gated.
    if (
      !settings.certified &&
      classifyInCertificationScope(contestName, categoryName) !== 'local'
    ) {
      continue;
    }
    const officeId = cleanCell(race.OFFICEID);
    const counties = officeId !== '' ? countiesByOffice.get(officeId) : undefined;
    const singleCounty =
      counties !== undefined && counties.size === 1 ? ([...counties][0] ?? null) : null;
    const magnitude = parseSeats(race.NumofSeats);

    if (settings.electionType === 'P') {
      // Indiana primary ENR combines all parties under one Race; split by candidate party.
      const byParty = new Map<string, ContestAccumulator>();
      for (const candidate of candidates) {
        const ballotName = cleanCell(candidate.NAME_ON_BALLOT).replace(/\s+/gu, ' ');
        if (ballotName === '') continue;
        const partyText = resolvePartyName(candidate, settings);
        const key = partyText ?? '';
        let acc = byParty.get(key);
        if (acc === undefined) {
          acc = new ContestAccumulator(contestName, {
            districtText: null,
            partyText,
            electionLabel: settings.electionLabel,
          });
          byParty.set(key, acc);
        }
        acc.add({
          choice: ballotName,
          namedWriteIn: writeInName(ballotName),
          partyText,
          votes: parseVoteCount(candidate.TOTAL ?? candidate.TOTAL_VOTES),
          place: singleCounty,
          magnitude,
          isWinner: parseIsWinner(candidate),
        });
      }
      for (const acc of byParty.values()) {
        const built = acc.tally(SOURCE_ID, singleCounty);
        if (built.candidates.length > 0 || built.writeInTotal > 0) {
          tallies.push(decorateInTally(built, settings));
        }
      }
    } else {
      const acc = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: null,
        electionLabel: settings.electionLabel,
      });
      for (const candidate of candidates) {
        const ballotName = cleanCell(candidate.NAME_ON_BALLOT).replace(/\s+/gu, ' ');
        if (ballotName === '') continue;
        acc.add({
          choice: ballotName,
          namedWriteIn: writeInName(ballotName),
          partyText: resolvePartyName(candidate, settings),
          votes: parseVoteCount(candidate.TOTAL ?? candidate.TOTAL_VOTES),
          place: singleCounty,
          magnitude,
          isWinner: parseIsWinner(candidate),
        });
      }
      const built = acc.tally(SOURCE_ID, singleCounty);
      if (built.candidates.length > 0 || built.writeInTotal > 0) {
        tallies.push(decorateInTally(built, settings));
      }
    }
  }

  tallies.sort((a, b) => byteOrder(a.partyText ?? '', b.partyText ?? ''));
  return sortTallies(tallies);
}

/**
 * Parses a JSON bundle `{ settings, categories }`. Accepts `Certified === 'T'` for all contests,
 * or `Certified === 'F'` after county canvass strictly for county-declared local contests
 * (IC 3-12-4-9) while keeping state-certified offices (IC 3-12-5) gated.
 */
export function parseInEnrBundle(
  input: string | Uint8Array | InEnrBundleDoc,
  expectedDate?: string,
  options?: ValidateInSettingsOptions,
): { readonly settings: ValidatedInSettings; readonly tallies: readonly ContestTally[] } {
  const rawBundle: unknown =
    typeof input === 'string' || input instanceof Uint8Array
      ? parseJsonPayload(SOURCE_ID, input)
      : input;

  if (
    !isRecord(rawBundle) ||
    !isRecord(rawBundle['settings']) ||
    !Array.isArray(rawBundle['categories'])
  ) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'Indiana ENR bundle must contain settings and a categories array',
    );
  }

  const allowCountyDeclaredLocal = options?.allowCountyDeclaredLocal ?? true;
  const settings = validateInSettings(rawBundle['settings'], expectedDate, {
    allowCountyDeclaredLocal,
  });
  const all: ContestTally[] = [];
  for (const category of rawBundle['categories'] as readonly unknown[]) {
    if (!isRecord(category)) {
      throw new ResultsFormatError(SOURCE_ID, 'Indiana ENR bundle contains a non-object category');
    }
    all.push(...parseInCategoryJson(category, settings));
  }
  if (!settings.certified && all.length === 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'Indiana ENR payload is not state-certified (Certified=F) and has no county-declared local contests',
    );
  }
  all.sort((a, b) => byteOrder(a.partyText ?? '', b.partyText ?? ''));
  return { settings, tallies: sortTallies(all) };
}

const ALL_OFFICE_REQUIRED_COLUMNS = [
  'JurisdictionName',
  'ReportingCountyName',
  'Office',
  'OfficeCategory',
  'NameonBallot',
  'PoliticalParty',
  'Winner',
  'NumberofOfficeSeats',
  'TotalVotes',
] as const;

/** Party-office categories excluded from public-seat `ContestTally` output. */
const SKIPPED_ALL_OFFICE_CATEGORIES: ReadonlySet<string> = new Set([
  'precinct committeeman',
  'state convention delegate',
]);

/**
 * Office categories strictly scoped to a single Indiana county so identical local office titles
 * across different counties (for example, `Center Township Trustee` or `County Council Of 3rd
 * District`) never collide when grouping rows from `AllOfficeResults.csv`.
 */
const SINGLE_COUNTY_CATEGORIES: ReadonlySet<string> = new Set([
  'county council member',
  'county commissioner',
  'county sheriff',
  'county assessor',
  'county auditor',
  'clerk of the circuit court',
  'county recorder',
  'county surveyor',
  'county coroner',
  'county treasurer',
  'township trustee',
  'township board member',
  'township assessor',
  'judge, small claims court',
  'constable of small claims court',
  'judge, superior court',
  'judge, probate court',
]);

const BARE_NUMERIC_JURISDICTION = /^(?:\d+|[a-z]?\d{1,3}|w\d+|d\d+)$/iu;

function cleanMunicipalJurisdiction(raw: string): string {
  return cleanCell(raw)
    .replace(/^(?:the\s+)?(?:city|town)\s+of\s+/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Enriches bare or punctuated `Office` strings from `AllOfficeResults.csv` (such as `'Mayor'`,
 * `'.'`, `'City Judge'`, `'Clerk'`, `'Coroner'`, `'Town Council'`) using `OfficeCategory`,
 * `JurisdictionName`, or `ReportingCountyName`. Leaves descriptive office headings (including
 * `'City-County Council, District 1'` and `'Mayor Of Indianapolis'`) untouched so numeric district
 * codes (`001`..`025`) or `'Marion'` never overwrite them.
 */
export function resolveInCsvContestName(
  officeCategory: string,
  jurisdictionName: string,
  reportingCounty: string,
  rawOffice: string,
): string {
  const office = cleanCell(rawOffice).replace(/\s+/gu, ' ');
  const cat = cleanCell(officeCategory).toLowerCase();
  const county = cleanCell(reportingCounty)
    .replace(/\s+county$/iu, '')
    .trim();
  const jPlace = cleanMunicipalJurisdiction(jurisdictionName);
  const hasUsablePlace =
    jPlace !== '' && !jPlace.includes(',') && !BARE_NUMERIC_JURISDICTION.test(jPlace);
  const norm = office.toLowerCase().replace(/^[.\-,\s]+|[.\-,\s]+$/gu, '');

  if (cat === 'clerk of the circuit court' && (norm === '' || norm === 'clerk')) {
    return county !== '' ? `${county} County Clerk of the Circuit Court` : office;
  }
  if (cat === 'county coroner' && (norm === '' || norm === 'coroner')) {
    return county !== '' ? `${county} County Coroner` : office;
  }
  if (cat === 'mayor' && (norm === '' || norm === 'mayor')) {
    return hasUsablePlace ? `Mayor Of ${jPlace}` : office;
  }
  if (
    cat === 'city clerk or clerk/treasurer' &&
    (norm === '' ||
      norm === 'city clerk' ||
      norm === 'city clerk treasurer' ||
      norm === 'city clerk-treasurer' ||
      norm === 'clerk-treasurer' ||
      norm === 'clerk treasurer' ||
      norm === 'clerk')
  ) {
    if (hasUsablePlace) {
      return norm === 'city clerk' ? `${jPlace} City Clerk` : `${jPlace} City Clerk-Treasurer`;
    }
    return office;
  }
  if (
    cat === 'town clerk-treasurer' &&
    (norm === '' ||
      norm === 'town clerk-treasurer' ||
      norm === 'town clerk treasurer' ||
      norm === 'clerk-treasurer' ||
      norm === 'clerk treasurer' ||
      norm === 'town clerk')
  ) {
    return hasUsablePlace ? `${jPlace} Town Clerk-Treasurer` : office;
  }
  if (cat === 'judge, city court' && (norm === '' || norm === 'city judge' || norm === 'judge')) {
    return hasUsablePlace ? `${jPlace} City Judge` : office;
  }
  if (cat === 'judge, town court') {
    if (norm === '' || norm === 'town judge' || norm === 'judge') {
      return hasUsablePlace ? `${jPlace} Town Judge` : office;
    }
    const bareTownJudge = /^([a-z .'-]+?)\s+judge$/iu.exec(office);
    if (bareTownJudge?.[1] !== undefined && !/\b(?:town|city|court)\b/iu.test(bareTownJudge[1])) {
      return `${bareTownJudge[1].trim()} Town Judge`;
    }
  }
  if (
    cat === 'town council member' &&
    (norm === '' || norm === 'town council' || norm === 'town council member')
  ) {
    return hasUsablePlace ? `${jPlace} Town Council` : office;
  }
  return office;
}

function resolveCsvParty(raw: string | undefined, settings: ValidatedInSettings): string | null {
  const cleaned = cleanCell(raw);
  if (cleaned === '') return null;
  const upper = cleaned.toUpperCase();
  if (NON_PARTY_ABBREV.has(upper) || /^non[\s-]*partisan$/iu.test(cleaned)) return null;
  const mapped = settings.partyByAbbrev.get(upper) ?? cleaned;
  return /^non[\s-]*partisan$/iu.test(mapped) ? null : mapped;
}

type MutableCsvCandidate = {
  votes: number;
  readonly parties: Set<string>;
  writeIn: boolean;
  hasYes: boolean;
  hasNo: boolean;
};

type MutableCsvContest = {
  readonly contestName: string;
  readonly partyText: string | null;
  readonly counties: Set<string>;
  readonly seats: Set<number>;
  readonly candidates: Map<string, MutableCsvCandidate>;
  writeInTotal: number;
};

/**
 * Streams an official certified Indiana `AllOfficeResults.csv` file into `ContestTally` rows
 * using previously validated `settings.json` metadata (`Root.Certified === 'T'`).
 *
 * Winner policy:
 * - Honors explicit official `Winner === 'Yes'` flags (including 0-vote unopposed municipal
 *   winners and tie-broken official winners).
 * - Holds any contest where an unmarked non-write-in candidate received strictly more votes than
 *   a marked winner (`holdWinner: true`).
 * - When a certified contest has zero `Winner === 'Yes'` rows: accepts a sole named candidate with
 *   positive votes and no write-in total as winner (`isWinner: true`), and holds every contested
 *   no-winner race (`holdWinner: true`) rather than guessing.
 */
export async function parseInAllOfficeResultsCsvStream(
  body: Readable,
  settings: ValidatedInSettings,
): Promise<readonly ContestTally[]> {
  let colIndex: Record<(typeof ALL_OFFICE_REQUIRED_COLUMNS)[number], number> | null = null;
  const contests = new Map<string, MutableCsvContest>();

  for await (const { record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (colIndex === null) {
      const headerMap = new Map<string, number>();
      record.forEach((col, i) => {
        headerMap.set(cleanCell(col), i);
      });
      const resolved = {} as Record<(typeof ALL_OFFICE_REQUIRED_COLUMNS)[number], number>;
      for (const req of ALL_OFFICE_REQUIRED_COLUMNS) {
        const idx = headerMap.get(req);
        if (idx === undefined) {
          throw new ResultsFormatError(
            SOURCE_ID,
            `Indiana AllOfficeResults.csv is missing required column ${req}`,
          );
        }
        resolved[req] = idx;
      }
      colIndex = resolved;
      continue;
    }

    const rawCategory = cleanCell(record[colIndex.OfficeCategory]);
    const categoryKey = rawCategory.toLowerCase();
    if (SKIPPED_ALL_OFFICE_CATEGORIES.has(categoryKey)) continue;

    const rawJurisdiction = cleanCell(record[colIndex.JurisdictionName]);
    const rawCounty = cleanCell(record[colIndex.ReportingCountyName]);
    const rawOffice = cleanCell(record[colIndex.Office]);
    if (rawOffice === '') continue;

    const rawName = cleanCell(record[colIndex.NameonBallot]).replace(/\s+/gu, ' ');
    if (rawName === '' || looksPersonal(rawName)) continue;

    const partyText = resolveCsvParty(record[colIndex.PoliticalParty], settings);
    const votes = parseCsvVotes(record[colIndex.TotalVotes]);
    const seats = parseSeats(record[colIndex.NumberofOfficeSeats]);
    const winnerFlag = cleanCell(record[colIndex.Winner]).toLowerCase();
    const isYes = winnerFlag === 'yes' || winnerFlag === 'y' || winnerFlag === 'true';
    const isNo = winnerFlag === 'no' || winnerFlag === 'n' || winnerFlag === 'false';

    const contestName = resolveInCsvContestName(rawCategory, rawJurisdiction, rawCounty, rawOffice);
    if (contestName === '' || contestName === '.') continue;
    if (!settings.certified && classifyInCertificationScope(contestName, rawCategory) !== 'local') {
      continue;
    }

    const keyCounty = SINGLE_COUNTY_CATEGORIES.has(categoryKey) ? rawCounty.toLowerCase() : '';
    const primaryPartyKey = settings.electionType === 'P' ? (partyText ?? '') : '';
    const contestKey = [
      categoryKey,
      rawJurisdiction.toLowerCase(),
      rawOffice.toLowerCase(),
      keyCounty,
      primaryPartyKey,
    ].join('\u0000');

    let contest = contests.get(contestKey);
    if (contest === undefined) {
      contest = {
        contestName,
        partyText: settings.electionType === 'P' ? partyText : null,
        counties: new Set<string>(),
        seats: new Set<number>(),
        candidates: new Map<string, MutableCsvCandidate>(),
        writeInTotal: 0,
      };
      contests.set(contestKey, contest);
    }

    if (rawCounty !== '') contest.counties.add(rawCounty);
    if (seats !== null) contest.seats.add(seats);

    const namedWi = writeInName(rawName);
    if (namedWi === null) {
      const role = choiceRole(rawName);
      if (role === 'non_vote') continue;
      if (role === 'aggregate_writein') {
        contest.writeInTotal += votes;
        continue;
      }
    }

    const candName = cleanCell(namedWi ?? rawName);
    if (candName === '' || looksPersonal(candName)) continue;

    const existing = contest.candidates.get(candName) ?? {
      votes: 0,
      parties: new Set<string>(),
      writeIn: true,
      hasYes: false,
      hasNo: false,
    };
    existing.votes += votes;
    existing.writeIn = existing.writeIn && namedWi !== null;
    if (isYes) existing.hasYes = true;
    if (isNo) existing.hasNo = true;
    if (partyText !== null) existing.parties.add(partyText);
    contest.candidates.set(candName, existing);
  }

  const tallies: ContestTally[] = [];
  for (const contest of contests.values()) {
    if (contest.candidates.size === 0 && contest.writeInTotal === 0) continue;

    const [onlyCounty] = contest.counties;
    const jurisdictionText =
      contest.counties.size === 1 && onlyCounty !== undefined ? onlyCounty : null;
    const [onlySeat] = contest.seats;
    const magnitude = contest.seats.size === 1 && onlySeat !== undefined ? onlySeat : null;

    const entries = [...contest.candidates.entries()].sort(([a], [b]) => byteOrder(a, b));
    const yesEntries = entries.filter(([, cand]) => cand.hasYes);
    const unmarkedNamed = entries.filter(([, cand]) => !cand.hasYes && !cand.writeIn);

    let holdWinner = false;
    let promoteLoneCandidate = false;
    if (yesEntries.length > 0) {
      const minYesVotes = Math.min(...yesEntries.map(([, cand]) => cand.votes));
      const maxUnmarkedVotes =
        unmarkedNamed.length > 0 ? Math.max(...unmarkedNamed.map(([, cand]) => cand.votes)) : -1;
      if (maxUnmarkedVotes > minYesVotes) {
        holdWinner = true;
      }
    } else if (
      entries.length === 1 &&
      entries[0] !== undefined &&
      !entries[0][1].writeIn &&
      entries[0][1].votes > 0 &&
      contest.writeInTotal === 0
    ) {
      promoteLoneCandidate = true;
    } else {
      holdWinner = true;
    }

    const candidates = entries.map(([name, cand]) => {
      const [onlyParty] = cand.parties;
      const isWinner = holdWinner
        ? undefined
        : yesEntries.length > 0
          ? cand.hasYes
          : promoteLoneCandidate
            ? true
            : undefined;
      return {
        name,
        partyText: cand.parties.size === 1 && onlyParty !== undefined ? onlyParty : null,
        votes: cand.votes,
        writeIn: cand.writeIn,
        ...(isWinner !== undefined ? { isWinner } : {}),
      };
    });

    tallies.push({
      contestName: contest.contestName,
      jurisdictionText,
      districtText: null,
      partyText: contest.partyText,
      electionLabel: settings.electionLabel,
      magnitude,
      candidates,
      writeInTotal: contest.writeInTotal,
      ...(holdWinner ? { holdWinner: true } : {}),
      ...(settings.certified ? {} : { certificationNote: IN_COUNTY_DECLARED_NOTE }),
    });
  }

  tallies.sort((a, b) => byteOrder(a.partyText ?? '', b.partyText ?? ''));
  return sortTallies(tallies);
}

/** Convenience wrapper parsing an in-memory `AllOfficeResults.csv` string or buffer. */
export function parseInAllOfficeResultsCsv(
  input: string | Uint8Array,
  settings: ValidatedInSettings,
): Promise<readonly ContestTally[]> {
  return parseInAllOfficeResultsCsvStream(Readable.from([input]), settings);
}

const ZIP_LOCAL_HEADER = 0x04034b50;
const ZIP_CENTRAL_HEADER = 0x02014b50;
const ZIP_END_OF_CENTRAL = 0x06054b50;
const ZIP_VERSION = 20;
const ZIP_UTF8_FLAG = 0x0800;
const ZIP_DEFLATE = 8;
const ZIP_DOS_DATE = 0x0021;

/** Packs named byte entries into a standard DEFLATE-compressed ZIP archive. */
export function packDeflateZip(
  entries: readonly { readonly name: string; readonly data: Uint8Array }[],
): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.from(entry.data);
    const compressed = deflateRawSync(raw);
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(ZIP_LOCAL_HEADER, 0);
    local.writeUInt16LE(ZIP_VERSION, 4);
    local.writeUInt16LE(ZIP_UTF8_FLAG, 6);
    local.writeUInt16LE(ZIP_DEFLATE, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(ZIP_DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(ZIP_CENTRAL_HEADER, 0);
    central.writeUInt16LE(ZIP_VERSION, 4);
    central.writeUInt16LE(ZIP_VERSION, 6);
    central.writeUInt16LE(ZIP_UTF8_FLAG, 8);
    central.writeUInt16LE(ZIP_DEFLATE, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(ZIP_DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + compressed.length;
  }

  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(ZIP_END_OF_CENTRAL, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, directory, end]);
}

function isZipBytes(raw: Uint8Array): boolean {
  return (
    raw.length >= 4 && raw[0] === 0x50 && raw[1] === 0x4b && raw[2] === 0x03 && raw[3] === 0x04
  );
}

/**
 * Parses a stored Indiana ENR export — a ZIP archive containing `settings.json` plus either
 * `AllOfficeResults.csv` or `OffCatC_*_A.json` files, or a single JSON bundle
 * `{ settings, categories }`. State-certified offices strictly require `Certified === 'T'`;
 * county-declared local contests may be read after county canvass when `Certified === 'F'`
 * with an explicit pending-state-mark note.
 */
export async function parseInExport(
  raw: Uint8Array,
  expectedDate?: string,
  options?: ValidateInSettingsOptions,
): Promise<{ readonly settings: ValidatedInSettings; readonly tallies: readonly ContestTally[] }> {
  if (!isZipBytes(raw)) {
    return parseInEnrBundle(raw, expectedDate, options);
  }
  const allowCountyDeclaredLocal = options?.allowCountyDeclaredLocal ?? true;
  return withZip(SOURCE_ID, raw, async (zip) => {
    const settingsEntry = zip.names.find(
      (name) => (name.split('/').at(-1) ?? '').toLowerCase() === 'settings.json',
    );
    if (settingsEntry === undefined) {
      throw new ResultsFormatError(SOURCE_ID, 'Indiana ENR archive is missing settings.json');
    }
    const settings = validateInSettings(await zip.read(settingsEntry), expectedDate, {
      allowCountyDeclaredLocal,
    });
    const csvEntry = zip.names.find(
      (name) => (name.split('/').at(-1) ?? '').toLowerCase() === 'allofficeresults.csv',
    );
    if (csvEntry !== undefined) {
      const csvBytes = await zip.read(csvEntry);
      const tallies = await parseInAllOfficeResultsCsvStream(Readable.from([csvBytes]), settings);
      if (!settings.certified && tallies.length === 0) {
        throw new ResultsFormatError(
          SOURCE_ID,
          'Indiana ENR archive is not state-certified (Certified=F) and has no county-declared local contests',
        );
      }
      return { settings, tallies };
    }
    const categoryEntries = zip.names
      .filter((name) => /^OffCatC_\d+_A\.json$/iu.test(name.split('/').at(-1) ?? ''))
      .sort(byteOrder);
    if (categoryEntries.length === 0) {
      throw new ResultsFormatError(
        SOURCE_ID,
        'Indiana ENR archive contains no AllOfficeResults.csv or OffCatC_*_A.json category files',
      );
    }
    const all: ContestTally[] = [];
    for (const entry of categoryEntries) {
      all.push(...parseInCategoryJson(await zip.read(entry), settings));
    }
    if (!settings.certified && all.length === 0) {
      throw new ResultsFormatError(
        SOURCE_ID,
        'Indiana ENR archive is not state-certified (Certified=F) and has no county-declared local contests',
      );
    }
    all.sort((a, b) => byteOrder(a.partyText ?? '', b.partyText ?? ''));
    return { settings, tallies: sortTallies(all) };
  });
}

function candidateFeedsForDate(date: string): readonly InArchiveFeed[] {
  const archived = inArchiveFeedForDate(date);
  if (archived !== null) return [archived];
  if (!IsoDateSchema.safeParse(date).success) return [];
  const year = date.slice(0, 4);
  const month = date.slice(5, 7);
  const slug = month === '05' ? `${year}Primary` : `${year}General`;
  return [
    {
      date,
      slug,
      settingsUrl: `${IN_ENR_BASE_URL}/archive/${slug}/data/settings.json`,
      csvUrl: `${IN_ENR_BASE_URL}/archive/${slug}/download/AllOfficeResults.csv`,
    },
    {
      date,
      slug: `site-${date}`,
      settingsUrl: IN_LIVE_SETTINGS_URL,
      csvUrl: IN_LIVE_CSV_URL,
    },
  ];
}

const IN_MUNICIPAL_PRIMARY_OFFICE_RE =
  /\b(?:mayor|common\s+council|city[- ]county\s+council|city\s+council|town\s+council|town\s+board|city\s+clerk|town\s+clerk|clerk[- ]?treasurer|city\s+(?:court\s+)?judge|town\s+(?:court\s+)?judge)\b/iu;

function defaultInContestKey(tally: ContestTally): string {
  const county = cleanCell(tally.jurisdictionText ?? '').toLowerCase();
  const name = cleanCell(tally.contestName)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return `${county}|${name}`;
}

/**
 * Selects unopposed municipal primary nominees (e.g. from the certified May 2, 2023 municipal
 * primary under IC 3-10-6-7.5) ONLY for offices that have NO contest in the corresponding
 * November municipal general election file and where only one party fielded primary candidates.
 * Any office present in the November general file, contested across multiple parties, or held
 * for a winner-mark conflict is excluded.
 */
export function selectInUnopposedMunicipalPrimaryWinners(input: {
  readonly primaryTallies: readonly ContestTally[];
  readonly generalTallies: readonly ContestTally[];
  /** Optional office-slug resolver; falls back to normalized `(county, contestName)`. */
  readonly resolveOfficeKey?: (tally: ContestTally) => string | null;
}): readonly ContestTally[] {
  const keyOf = (tally: ContestTally): string | null =>
    input.resolveOfficeKey ? input.resolveOfficeKey(tally) : defaultInContestKey(tally);

  const generalKeys = new Set<string>();
  for (const tally of input.generalTallies) {
    const key = keyOf(tally);
    if (key !== null) generalKeys.add(key);
  }

  const primaryByOffice = new Map<string, ContestTally[]>();
  for (const tally of input.primaryTallies) {
    if (!IN_MUNICIPAL_PRIMARY_OFFICE_RE.test(tally.contestName)) continue;
    const key = keyOf(tally);
    if (key === null || generalKeys.has(key)) continue;
    const list = primaryByOffice.get(key) ?? [];
    list.push(tally);
    primaryByOffice.set(key, list);
  }

  const selected: ContestTally[] = [];
  for (const group of primaryByOffice.values()) {
    // Only take nominees when a single party fielded candidates (no opposing-party rival).
    const activeParties = new Set(
      group
        .filter((t) => t.candidates.some((c) => !c.writeIn))
        .map((t) => (t.partyText ?? '').trim().toLowerCase()),
    );
    if (activeParties.size !== 1) continue;
    if (group.length !== 1) continue;
    const [sole] = group;
    if (sole === undefined || sole.holdWinner === true) continue;
    const nonWriteIns = sole.candidates.filter((c) => !c.writeIn);
    if (nonWriteIns.length === 0) continue;
    const hasWinner =
      nonWriteIns.some((c) => c.isWinner === true) || nonWriteIns.some((c) => c.votes > 0);
    if (!hasWinner) continue;
    selected.push({
      ...sole,
      certificationNote: IN_UNOPPOSED_PRIMARY_NOTE,
    });
  }

  return sortTallies(selected);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IN',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: IN_CERTIFIED_LABEL,
  backfillListedDates: true,
  parserVersion: 2,

  listDates(ctx: RunContext): Promise<readonly string[] | null> {
    return Promise.resolve(inListedArchiveDates(ctx.today));
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (!IsoDateSchema.safeParse(date).success) return null;

    for (const feed of candidateFeedsForDate(date)) {
      const settingsPage = await fetchPage(ctx, SOURCE, feed.settingsUrl);
      if (settingsPage === null) continue;

      // Accept Certified === 'T', or Certified === 'F' after county canvass (IC 3-12-4-9) so
      // county-declared local contests can be stored while state-certified offices (IC 3-12-5)
      // stay strictly gated during parsing and certifiedStored stays false for daily re-checks.
      try {
        validateInSettings(settingsPage.bytes, date, { allowCountyDeclaredLocal: true });
      } catch (error) {
        if (error instanceof ResultsFormatError) continue;
        throw error;
      }

      const prevSameUrl = previous !== null && previous.url === feed.csvUrl ? previous : null;
      const fetched = await ctx.fetcher.fetch({
        url: feed.csvUrl,
        class: 'adapter',
        state: 'IN',
        maxBytes: EXPORT_MAX_BYTES,
        ...(prevSameUrl === null
          ? {}
          : { conditional: { etag: prevSameUrl.etag, lastModified: prevSameUrl.lastModified } }),
      });

      if (fetched.kind === 'not_modified') {
        if (prevSameUrl !== null) {
          const verifiedAt = ctx.now.toISOString();
          const sidecarKey = `${prevSameUrl.objectKey}.json`;
          const existingSidecar = await ctx.bucket.getJson(sidecarKey, ExportSidecarSchema);
          if (existingSidecar !== null) {
            await ctx.bucket.putJson(
              sidecarKey,
              { ...existingSidecar, verified_at: verifiedAt },
              ExportSidecarSchema,
            );
          }
        }
        return null;
      }

      if (fetched.kind === 'error') {
        if (fetched.status === 404) continue;
        throw new ResultsFetchError(SOURCE_ID, fetched.reason);
      }
      if (fetched.kind === 'disallowed') {
        throw new ResultsFetchError(SOURCE_ID, fetched.reason);
      }
      if (fetched.kind === 'challenge') {
        throw new ResultsFetchError(SOURCE_ID, 'challenge');
      }

      const csvBytes = await ctx.bucket.getBytes(fetched.cacheKey);
      if (csvBytes === null) {
        throw new ResultsFetchError(SOURCE_ID, 'not_cached');
      }

      const archiveBytes = packDeflateZip([
        { name: `${feed.slug}/settings.json`, data: settingsPage.bytes },
        { name: `${feed.slug}/AllOfficeResults.csv`, data: csvBytes },
      ]);
      const objectKey = exportKey(SOURCE, date, ctx.today, `${feed.slug}.zip`);
      const fetchedAt = ctx.now.toISOString();
      const written = await ctx.bucket.putBytes(objectKey, archiveBytes, 'application/zip');
      await ctx.bucket.putJson(
        `${objectKey}.json`,
        {
          url: feed.csvUrl,
          fetched_at: fetchedAt,
          sha256: written.sha256,
          etag: fetched.etag,
          last_modified: fetched.lastModified,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
      return {
        date,
        objectKey,
        url: feed.csvUrl,
        sha256: written.sha256,
        etag: fetched.etag,
        lastModified: fetched.lastModified,
        fetchedAt,
      };
    }

    return null;
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseInExport(raw, date)).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const parsed = await parseInExport(raw, stored.date);
      // Only return true once the statewide `Certified === 'T'` mark has been posted so daily
      // re-checks keep running while local results carry the county-declared note.
      return parsed.settings.certified && parsed.tallies.length > 0;
    } catch {
      return false;
    }
  },
};

// ---------------------------------------------------------------------------------------------
// Streaming certified primary AllOfficeResults.csv parser for Indiana Precinct Committeemen.
// Indiana elects Republican precinct committeemen in presidential-year primaries (2024, 2028)
// and Democratic precinct committeemen in midterm primaries (2022, 2026). The full statewide
// AllOfficeResults.csv files are ~33-43 MB (~200k rows), so rows are streamed line-by-line and
// only `OfficeCategory === 'Precinct Committeeman'` contests are retained in memory.

const IN_COMMITTEEMAN_CATEGORY = 'precinct committeeman';
const IN_WRITE_IN_CHOICE = /^(?:write[- ]?in|scattered|none)$/iu;

const IN_PARTY_MAP: Readonly<Record<string, 'Democratic' | 'Republican'>> = Object.freeze({
  d: 'Democratic',
  dem: 'Democratic',
  democrat: 'Democratic',
  democratic: 'Democratic',
  democractic: 'Democratic',
  r: 'Republican',
  rep: 'Republican',
  republican: 'Republican',
  repubilcan: 'Republican',
});

/** Normalizes an Indiana major-party label to `'Democratic'` or `'Republican'`, or null. */
export function normalizeInMajorParty(raw: string | undefined): 'Democratic' | 'Republican' | null {
  const norm = cleanCell(raw)
    .toLowerCase()
    .replace(/[^a-z]/gu, '');
  return IN_PARTY_MAP[norm] ?? null;
}

function normalizeInCountyKey(county: string): string {
  return cleanCell(county)
    .toLowerCase()
    .replace(/\bcounty\b/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/[^a-z]/gu, '');
}

function normalizeInPrecinctKey(label: string): string {
  return cleanCell(label)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’`]/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .replace(/\b0+(\d+[a-z]?)\b/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeInCandidateKey(name: string): string {
  return cleanCell(name)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z]/gu, '');
}

/** Normalized deduplication/comparison key for one `(county, party, precinct)` committeeman contest. */
export function inCommitteemanContestKey(
  county: string,
  party: 'Democratic' | 'Republican',
  precinctLabel: string,
): string {
  return `${normalizeInCountyKey(county)}|${party.toLowerCase()}|${normalizeInPrecinctKey(precinctLabel)}`;
}

/** Normalized comparison key for one `(county, party, candidate)` committeeman filing/ballot entry. */
export function inCommitteemanCandidateKey(
  county: string,
  party: 'Democratic' | 'Republican',
  candidateName: string,
): string {
  return `${normalizeInCountyKey(county)}|${party.toLowerCase()}|${normalizeInCandidateKey(candidateName)}`;
}

export type ParsedInCommitteemanOffice = {
  readonly county: string;
  readonly precinctLabel: string;
  readonly altPrecinctLabel: string | null;
};

const IN_COMMITTEEMAN_TITLE_RE =
  /\b(?:(?:Democratic|Democractic|Democrat|Demo\.?|Dem\.?|Republican|Repubilcan|Repbulican|Rep\.?)\s+)?(?:Precinct\s+|Preinct\s+|Precicnt\s+|Pct\.?\s+)?Com+it+e+(?:person|\s+person|m[ae]n)?(?:\s*[-–—:,]?\s*(?:\(?\s*(?:Democratic|Democractic|Democrat|Demo\.?|Dem\.?|Republican|Repubilcan|Repbulican|Rep\.?|D|R)\s*\)?))?/iu;

const IN_COUNTY_TYPOS: Readonly<Record<string, string>> = Object.freeze({
  admas: 'Adams',
});

function normalizeInCountyName(raw: string): string {
  const cleaned = cleanCell(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  const mapped = IN_COUNTY_TYPOS[cleaned.toLowerCase()];
  return mapped ?? cleaned;
}

function stripPartyTags(raw: string): string {
  return raw
    .replace(
      /^(?:Democratic|Democractic|Democrat|Demo\.?|Dem\.?|Republican|Repubilcan|Repbulican|Rep\.?)\s+/iu,
      '',
    )
    .replace(/^(?:D|R)\s+(?=[A-Za-z]{2,})/iu, '')
    .replace(
      /\s+(?:Democratic|Democractic|Democrat|Demo\.?|Dem\.?|Republican|Repubilcan|Repbulican|Rep\.?)$/iu,
      '',
    )
    .replace(/^\((?:Democratic|Republican|D|R)\)\s*/iu, '')
    .replace(/\s*\((?:Democratic|Republican|D|R)\)?$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Extracts county and precinct label from an Indiana Precinct Committeeman `Office` or `DISTRICT`
 * string (with optional `ReportingCountyName` and `JurisdictionName` fallbacks from ENR CSV rows).
 * When `JurisdictionName` carries a distinct precinct identifier (not the county name), it is
 * preferred because ENR's `JurisdictionName` matches the state GIS `p26` precinct code/label even
 * when a county's `Office` text uses ward prose or ballot typos.
 */
export function parseInCommitteemanOffice(
  officeText: string,
  fallbackCounty?: string,
  jurisdictionName?: string,
): ParsedInCommitteemanOffice | null {
  let text = cleanCell(officeText)
    .replace(/\s+\d{1,2}\/\d{1,2}\/\d{4}\s*$/u, '')
    .replace(/,\s*[A-Za-z.\s]+?\s+County\s*committeeman(?=,|\s*$)/iu, '')
    .replace(/[)]+\s*$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (text === '') return null;

  let county = normalizeInCountyName(fallbackCounty ?? '');

  // Pattern 1: trailing `, <County> Count[y]` (including truncated `Count` on Allen/Jay ballots).
  const trailingCounty = /,\s*([A-Za-z.\s]+?)\s+Count(?:y)?\.?\s*$/iu.exec(text);
  if (trailingCounty?.[1] !== undefined) {
    if (county === '') county = normalizeInCountyName(trailingCounty[1]);
    text = text.slice(0, trailingCounty.index).trim();
  }

  // Pattern 2: trailing `(<County> County)`.
  if (county === '') {
    const parenCounty = /\(([A-Za-z.\s]+?)\s+County\)\s*$/iu.exec(text);
    if (parenCounty?.[1] !== undefined) {
      county = normalizeInCountyName(parenCounty[1]);
      text = text.slice(0, parenCounty.index).trim();
    }
  }

  // Pattern 3: leading `<County> County Precinct Committeeman, <Precinct>` (e.g. Boone County PDF).
  const leadingCounty =
    /^([A-Za-z.\s]+?)\s+County\s+(?:(?:Democratic|Republican)\s+)?Precinct\s+Com+it+e+(?:person|m[ae]n)?\s*[,:-]\s*(.+)$/iu.exec(
      text,
    );
  if (leadingCounty?.[1] !== undefined && leadingCounty[2] !== undefined) {
    if (county === '') county = normalizeInCountyName(leadingCounty[1]);
    const label = stripPartyTags(leadingCounty[2].trim());
    if (county === '' || label === '') return null;
    return { county, precinctLabel: label, altPrecinctLabel: null };
  }

  const titleMatch = IN_COMMITTEEMAN_TITLE_RE.exec(text);
  let officeLabel = '';
  if (titleMatch !== null) {
    const before = stripPartyTags(text.slice(0, titleMatch.index).replace(/[-–—:,(\s]+$/u, ''));
    const after = stripPartyTags(
      text.slice(titleMatch.index + titleMatch[0].length).replace(/^[-–—:,)\s]+/u, ''),
    );
    if (before !== '' && after === '') {
      officeLabel = before;
    } else if (after !== '' && before === '') {
      officeLabel = after;
    } else if (before !== '' && after !== '') {
      officeLabel = `${before} ${after}`;
    }
  }

  const jClean = cleanCell(jurisdictionName);
  const jIsCountyOnly =
    jClean !== '' &&
    !/\d/u.test(jClean) &&
    normalizeInCountyKey(jClean) === normalizeInCountyKey(county);
  const jIsMultiPrecinctList = jClean.includes(',') && officeLabel !== '';
  const jDistinct =
    jClean !== '' && !/^statewide$/iu.test(jClean) && !jIsCountyOnly && !jIsMultiPrecinctList
      ? jClean
      : null;

  if (county === '') return null;
  if (jDistinct !== null) {
    // When `Office` adds an explicit `Township`/`Twp` qualifier to `JurisdictionName`
    // (e.g. Jefferson County `Madison 1` vs `Madison Township 1`), prefer the qualified form so
    // it never collides with city ward precincts of the same name.
    const jTokens = normalizeInPrecinctKey(jDistinct).split(' ');
    const oTokens = normalizeInPrecinctKey(officeLabel).split(' ');
    const officeAddsTownship =
      officeLabel !== '' &&
      jTokens.length >= 2 &&
      !jTokens.includes('township') &&
      !jTokens.includes('twp') &&
      (oTokens.includes('township') || oTokens.includes('twp')) &&
      oTokens.filter((t) => t !== 'township' && t !== 'twp').join(' ') === jTokens.join(' ');
    if (officeAddsTownship) {
      return { county, precinctLabel: officeLabel, altPrecinctLabel: jDistinct };
    }
    const altPrecinctLabel =
      officeLabel !== '' &&
      normalizeInPrecinctKey(officeLabel) !== normalizeInPrecinctKey(jDistinct)
        ? officeLabel
        : null;
    return { county, precinctLabel: jDistinct, altPrecinctLabel };
  }
  if (officeLabel === '') return null;
  return { county, precinctLabel: officeLabel, altPrecinctLabel: null };
}

export type InPrecinctCommitteemanWinner = {
  readonly electionDate: string;
  readonly party: 'Democratic' | 'Republican';
  readonly county: string;
  readonly precinctLabel: string;
  readonly altPrecinctLabel: string | null;
  readonly office: string;
  readonly nameOnBallot: string;
  readonly totalVotes: number;
  readonly sourceRows: number;
  readonly sourceUrl: string;
};

export type InPrecinctCommitteemenCsvOptions = {
  readonly electionDate: string;
  /** Must be `true` (verified from `settings.json` `Root.Certified === 'T'`). */
  readonly certified: boolean;
  readonly sourceUrl?: string | undefined;
};

export type InPrecinctCommitteemenCsvResult = {
  readonly electionDate: string;
  readonly winners: readonly InPrecinctCommitteemanWinner[];
  /** Every certified committeeman contest key present in the CSV (including contested/tie/zero-winner contests). */
  readonly certifiedContestKeys: ReadonlySet<string>;
  /** Every candidate on a certified committeeman ballot (winner or loser), keyed by `(county, party, name)`. */
  readonly certifiedCandidateKeys: ReadonlySet<string>;
  readonly rowsScanned: number;
  readonly committeemanRows: number;
  readonly contests: number;
  readonly splitRowsDeduplicated: number;
  readonly skippedPersonal: number;
  readonly skippedWriteIn: number;
  readonly unparsedOffices: readonly string[];
};

const REQUIRED_CSV_COLUMNS = [
  'JurisdictionName',
  'ReportingCountyName',
  'Office',
  'OfficeCategory',
  'NameonBallot',
  'PoliticalParty',
  'Winner',
  'TotalVotes',
] as const;

type MutablePrecinctContest = {
  readonly baseContestKey: string;
  readonly party: 'Democratic' | 'Republican';
  readonly county: string;
  readonly precinctLabel: string;
  readonly altPrecinctLabel: string | null;
  readonly office: string;
  dataEntryCountyOnly: boolean;
  readonly winners: Map<string, { name: string; votes: number; rows: number }>;
};

function isUnrelatedSingleWordPair(a: string, b: string): boolean {
  const aClean = cleanCell(a).toLowerCase();
  const bClean = cleanCell(b).toLowerCase();
  if (!/^[a-z]{4,}$/u.test(aClean) || !/^[a-z]{4,}$/u.test(bClean)) return false;
  return aClean[0] !== bClean[0] && !aClean.includes(bClean) && !bClean.includes(aClean);
}

function parseCsvVotes(raw: string | undefined): number {
  const cleaned = cleanCell(raw).replace(/,/gu, '');
  if (cleaned === '') return 0;
  if (!/^\d{1,12}$/u.test(cleaned)) return 0;
  return Number(cleaned);
}

/**
 * Streams an official certified Indiana primary `AllOfficeResults.csv` file line-by-line and
 * extracts deduplicated `Precinct Committeeman` winners (`Winner === 'Yes'`), deduplicating split
 * precinct rows cleanly per `(county, precinct, party)` and recording every certified contest key
 * so lone filers never override a contest present in the certified file.
 */
export async function parseInPrecinctCommitteemenCsvStream(
  body: Readable,
  opts: InPrecinctCommitteemenCsvOptions,
): Promise<InPrecinctCommitteemenCsvResult> {
  if (!opts.certified) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'Indiana primary AllOfficeResults.csv is not certified (Certified=T required)',
    );
  }
  if (!IsoDateSchema.safeParse(opts.electionDate).success) {
    throw new ResultsFormatError(SOURCE_ID, 'invalid Indiana primary electionDate');
  }
  const sourceUrl =
    opts.sourceUrl ??
    (opts.electionDate.startsWith('2024') ? IN_2024_PRIMARY_CSV_URL : IN_2026_PRIMARY_CSV_URL);

  const contests = new Map<string, MutablePrecinctContest>();
  const certifiedContestKeys = new Set<string>();
  const certifiedCandidateKeys = new Set<string>();
  const unparsedOffices: string[] = [];
  const seenUnparsed = new Set<string>();

  let colIndex: Record<(typeof REQUIRED_CSV_COLUMNS)[number], number> | null = null;
  let dataEntryCol = -1;
  let rowsScanned = 0;
  let committeemanRows = 0;
  let skippedPersonal = 0;
  let skippedWriteIn = 0;

  for await (const { record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (colIndex === null) {
      const headerMap = new Map<string, number>();
      record.forEach((col, i) => {
        headerMap.set(cleanCell(col), i);
      });
      const resolved = {} as Record<(typeof REQUIRED_CSV_COLUMNS)[number], number>;
      for (const req of REQUIRED_CSV_COLUMNS) {
        const idx = headerMap.get(req);
        if (idx === undefined) {
          throw new ResultsFormatError(
            SOURCE_ID,
            `Indiana AllOfficeResults.csv is missing required column ${req}`,
          );
        }
        resolved[req] = idx;
      }
      dataEntryCol = headerMap.get('DataEntryJurisdictionName') ?? -1;
      colIndex = resolved;
      continue;
    }

    rowsScanned += 1;
    const category = cleanCell(record[colIndex.OfficeCategory]).toLowerCase();
    if (category !== IN_COMMITTEEMAN_CATEGORY) continue;
    committeemanRows += 1;

    const party = normalizeInMajorParty(record[colIndex.PoliticalParty]);
    const county = cleanCell(record[colIndex.ReportingCountyName]);
    const office = cleanCell(record[colIndex.Office]);
    const jurisdictionName = cleanCell(record[colIndex.JurisdictionName]);
    const dataEntryJur = dataEntryCol >= 0 ? cleanCell(record[dataEntryCol]) : '';
    const rawName = cleanCell(record[colIndex.NameonBallot]).replace(/\s+/gu, ' ');
    const winnerFlag = cleanCell(record[colIndex.Winner]).toLowerCase();
    const votes = parseCsvVotes(record[colIndex.TotalVotes]);

    if (party === null || county === '' || office === '') continue;

    const parsed = parseInCommitteemanOffice(office, county, jurisdictionName);
    if (parsed === null) {
      const key = `${county}|${office}`;
      if (!seenUnparsed.has(key) && !looksPersonal(key)) {
        seenUnparsed.add(key);
        unparsedOffices.push(`${county}: ${office}`);
      }
      continue;
    }

    const baseContestKey = inCommitteemanContestKey(parsed.county, party, parsed.precinctLabel);
    certifiedContestKeys.add(baseContestKey);
    if (parsed.altPrecinctLabel !== null) {
      certifiedContestKeys.add(
        inCommitteemanContestKey(parsed.county, party, parsed.altPrecinctLabel),
      );
    }

    if (rawName === '' || IN_WRITE_IN_CHOICE.test(rawName)) {
      if (winnerFlag === 'yes') skippedWriteIn += 1;
      continue;
    }
    if (looksPersonal(rawName) || looksPersonal(parsed.precinctLabel)) {
      skippedPersonal += 1;
      continue;
    }

    certifiedCandidateKeys.add(inCommitteemanCandidateKey(parsed.county, party, rawName));

    const altKey = normalizeInPrecinctKey(parsed.altPrecinctLabel ?? parsed.precinctLabel);
    const bucketKey = `${baseContestKey}||${altKey}`;
    const rowDataEntryCountyOnly =
      dataEntryJur !== '' &&
      !/\d/u.test(dataEntryJur) &&
      normalizeInCountyKey(dataEntryJur) === normalizeInCountyKey(parsed.county);

    let entry = contests.get(bucketKey);
    if (entry === undefined) {
      entry = {
        baseContestKey,
        party,
        county: parsed.county,
        precinctLabel: parsed.precinctLabel,
        altPrecinctLabel: parsed.altPrecinctLabel,
        office,
        dataEntryCountyOnly: rowDataEntryCountyOnly,
        winners: new Map(),
      };
      contests.set(bucketKey, entry);
    } else if (!rowDataEntryCountyOnly) {
      entry.dataEntryCountyOnly = false;
    }

    if (winnerFlag === 'yes') {
      const candKey = normalizeInCandidateKey(rawName);
      const prev = entry.winners.get(candKey);
      if (prev === undefined) {
        entry.winners.set(candKey, { name: rawName, votes, rows: 1 });
      } else {
        prev.votes += votes;
        prev.rows += 1;
      }
    }
  }

  // Group accumulated buckets by base `(county, party, JurisdictionName)` so that if two
  // distinct ballot `Office` titles collide on one ENR `JurisdictionName` (e.g. Floyd County
  // Georgetown 2 & Georgetown 3, or Knox County Bicknell 1 & Bicknell 2), each contest retains
  // its distinct ballot `Office` precinct label instead of overwriting the sibling precinct.
  const byBaseContest = new Map<string, MutablePrecinctContest[]>();
  for (const contest of contests.values()) {
    let group = byBaseContest.get(contest.baseContestKey);
    if (group === undefined) {
      group = [];
      byBaseContest.set(contest.baseContestKey, group);
    }
    group.push(contest);
  }

  let splitRowsDeduplicated = 0;
  const winners: InPrecinctCommitteemanWinner[] = [];
  for (const group of byBaseContest.values()) {
    const hasJurisdictionCollision = group.length > 1;
    for (const contest of group) {
      const totalContestVotes = [...contest.winners.values()].reduce((acc, w) => acc + w.votes, 0);
      const alt = contest.altPrecinctLabel;
      const preferAlt =
        alt !== null &&
        (hasJurisdictionCollision ||
          (totalContestVotes === 0 &&
            contest.dataEntryCountyOnly &&
            isUnrelatedSingleWordPair(contest.precinctLabel, alt)));
      const effectiveLabel = preferAlt ? alt : contest.precinctLabel;
      const effectiveAlt = preferAlt ? contest.precinctLabel : alt;
      if (preferAlt) {
        certifiedContestKeys.add(
          inCommitteemanContestKey(contest.county, contest.party, effectiveLabel),
        );
      }
      for (const w of contest.winners.values()) {
        if (w.rows > 1) splitRowsDeduplicated += w.rows - 1;
        winners.push({
          electionDate: opts.electionDate,
          party: contest.party,
          county: contest.county,
          precinctLabel: effectiveLabel,
          altPrecinctLabel: effectiveAlt,
          office: contest.office,
          nameOnBallot: w.name,
          totalVotes: w.votes,
          sourceRows: w.rows,
          sourceUrl,
        });
      }
    }
  }

  winners.sort(
    (a, b) =>
      byteOrder(a.county, b.county) ||
      byteOrder(a.party, b.party) ||
      byteOrder(a.precinctLabel, b.precinctLabel) ||
      byteOrder(a.nameOnBallot, b.nameOnBallot),
  );
  unparsedOffices.sort(byteOrder);

  return {
    electionDate: opts.electionDate,
    winners,
    certifiedContestKeys,
    certifiedCandidateKeys,
    rowsScanned,
    committeemanRows,
    contests: contests.size,
    splitRowsDeduplicated,
    skippedPersonal,
    skippedWriteIn,
    unparsedOffices,
  };
}

/** Convenience wrapper parsing an in-memory CSV string or buffer via the streaming parser. */
export function parseInPrecinctCommitteemenCsv(
  input: string | Uint8Array,
  opts: InPrecinctCommitteemenCsvOptions,
): Promise<InPrecinctCommitteemenCsvResult> {
  return parseInPrecinctCommitteemenCsvStream(Readable.from([input]), opts);
}
