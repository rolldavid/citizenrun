// Indiana Election Division official ENR JSON results reader (`in-results`):
// parses official Indiana Election Night Reporting (`enr.indianavoters.in.gov`) election packages
// (`settings.json` + `OffCatC_*_A.json` category files) into `ContestTally` rows.
//
// Strict certification gate: every election payload must carry `Root.Certified === 'T'` in
// `settings.json` (and match the expected ISO election date when supplied) before any contest
// tally is accepted.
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
