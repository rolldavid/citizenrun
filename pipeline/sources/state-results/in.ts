// Indiana Election Division official ENR JSON results reader (`in-results`):
// parses official Indiana Election Night Reporting (`enr.indianavoters.in.gov`) election packages
// (`settings.json` + `OffCatC_*_A.json` category files) into `ContestTally` rows.
//
// Strict certification gate: every election payload must carry `Root.Certified === 'T'` in
// `settings.json` (and match the expected ISO election date when supplied) before any contest
// tally or precinct committeeman winner is accepted.
import { Readable } from 'node:stream';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { readDelimited } from '../../lib/csv.ts';
import {
  ContestAccumulator,
  assertCertifiedElection,
  cleanCell,
  parseJsonPayload,
  sortTallies,
  withZip,
} from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['in-results'] as const;
const SOURCE_ID = SOURCE_IDS[0];

export const IN_ENR_BASE_URL = 'https://enr.indianavoters.in.gov';
export const IN_CERTIFIED_LABEL = 'Certified=T';
export const IN_2024_PRIMARY_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2024Primary/download/AllOfficeResults.csv';
export const IN_2026_PRIMARY_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2026Primary/download/AllOfficeResults.csv';
export const IN_2024_PRIMARY_SETTINGS_URL =
  'https://enr.indianavoters.in.gov/archive/2024Primary/data/settings.json';
export const IN_2026_PRIMARY_SETTINGS_URL =
  'https://enr.indianavoters.in.gov/archive/2026Primary/data/settings.json';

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

export type ValidatedInSettings = {
  readonly electionDate: string;
  readonly electionType: 'G' | 'P' | 'S';
  readonly electionLabel: string;
  readonly certified: true;
  readonly partyById: ReadonlyMap<string, string>;
  readonly partyByAbbrev: ReadonlyMap<string, string>;
};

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
 * Validates an Indiana ENR `settings.json` payload, strictly requiring `Root.Certified === 'T'`
 * and (when provided) matching `expectedDate`. Throws `ResultsFormatError` otherwise.
 */
export function validateInSettings(
  input: string | Uint8Array | InEnrSettingsDoc,
  expectedDate?: string,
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

  // Strict Certified === 'T' guard: never accept uncertified ('F'), empty, or missing payloads.
  assertCertifiedElection(SOURCE_ID, {
    flag: root.Certified,
    accepted: ['T'],
    expectedDate,
    actualDate: electionDate,
    label: 'Root.Certified',
  });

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
    certified: true,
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

  const countiesByOffice = officeCountiesOf(doc);
  const tallies: ContestTally[] = [];

  for (const race of races) {
    const contestName = cleanCell(race.OFFICE_TITLE).replace(/\s+/gu, ' ');
    if (contestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'an Indiana ENR race has no OFFICE_TITLE');
    }
    const officeId = cleanCell(race.OFFICEID);
    const counties = officeId !== '' ? countiesByOffice.get(officeId) : undefined;
    const singleCounty =
      counties !== undefined && counties.size === 1 ? ([...counties][0] ?? null) : null;
    const magnitude = parseSeats(race.NumofSeats);
    const candidates = asArray(race.Candidates?.Candidate);
    if (candidates.length === 0) continue;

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
          tallies.push(built);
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
        tallies.push(built);
      }
    }
  }

  tallies.sort((a, b) => byteOrder(a.partyText ?? '', b.partyText ?? ''));
  return sortTallies(tallies);
}

/** Parses a JSON bundle `{ settings, categories }` with strict `Certified === 'T'` enforcement. */
export function parseInEnrBundle(
  input: string | Uint8Array | InEnrBundleDoc,
  expectedDate?: string,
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

  const settings = validateInSettings(rawBundle['settings'], expectedDate);
  const all: ContestTally[] = [];
  for (const category of rawBundle['categories'] as readonly unknown[]) {
    if (!isRecord(category)) {
      throw new ResultsFormatError(SOURCE_ID, 'Indiana ENR bundle contains a non-object category');
    }
    all.push(...parseInCategoryJson(category, settings));
  }
  all.sort((a, b) => byteOrder(a.partyText ?? '', b.partyText ?? ''));
  return { settings, tallies: sortTallies(all) };
}

function isZipBytes(raw: Uint8Array): boolean {
  return (
    raw.length >= 4 && raw[0] === 0x50 && raw[1] === 0x4b && raw[2] === 0x03 && raw[3] === 0x04
  );
}

/**
 * Parses a stored Indiana ENR export — either a ZIP archive containing `settings.json` plus
 * `OffCatC_*_A.json` files, or a single JSON bundle `{ settings, categories }`. Rejects any
 * payload whose `settings.json` does not explicitly state `Certified === 'T'`.
 */
export async function parseInExport(
  raw: Uint8Array,
  expectedDate?: string,
): Promise<{ readonly settings: ValidatedInSettings; readonly tallies: readonly ContestTally[] }> {
  if (!isZipBytes(raw)) {
    return parseInEnrBundle(raw, expectedDate);
  }
  return withZip(SOURCE_ID, raw, async (zip) => {
    const settingsEntry = zip.names.find(
      (name) => (name.split('/').at(-1) ?? '').toLowerCase() === 'settings.json',
    );
    if (settingsEntry === undefined) {
      throw new ResultsFormatError(SOURCE_ID, 'Indiana ENR archive is missing settings.json');
    }
    const settings = validateInSettings(await zip.read(settingsEntry), expectedDate);
    const categoryEntries = zip.names
      .filter((name) => /^OffCatC_\d+_A\.json$/iu.test(name.split('/').at(-1) ?? ''))
      .sort(byteOrder);
    if (categoryEntries.length === 0) {
      throw new ResultsFormatError(
        SOURCE_ID,
        'Indiana ENR archive contains no OffCatC_*_A.json category files',
      );
    }
    const all: ContestTally[] = [];
    for (const entry of categoryEntries) {
      all.push(...parseInCategoryJson(await zip.read(entry), settings));
    }
    all.sort((a, b) => byteOrder(a.partyText ?? '', b.partyText ?? ''));
    return { settings, tallies: sortTallies(all) };
  });
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'IN',
  // Keep disabled for automated fetching until listDates and fetchDate are wired.
  status: 'terms',
  resolver: 'inventory',
  certifiedLabel: IN_CERTIFIED_LABEL,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  async parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return (await parseInExport(raw, date)).tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const parsed = await parseInExport(raw, stored.date);
      return parsed.tallies.length > 0;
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
