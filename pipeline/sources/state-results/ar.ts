// Arkansas's official results (`ar-results`, PIPE-results-state): combines the Secretary of State's
// precinct-level workbooks (2024 general, used for four-year municipal seats as well as county and
// state returns) with the election-night reporting site (`arkansas.tally-enr.com`, 2026 general),
// reusing the Tally ENR JSON reader and browser-session export flow from `nd-enr.ts`.
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import type { RunContext } from '../../lib/runner.ts';
import { stripArCandidateTitles } from '../state-local-rosters/ar-county-unopposed-notices.ts';
import { createTallyEnrLiveDeps, fetchTallyEnrExport, readTallyEnrJson } from './nd-enr.ts';
import type { NdEnrDeps } from './nd-enr.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, cleanCell, countCell, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ar-results'] as const;

const SOURCE_ID = 'ar-results';

/** data/sources.yaml `certified_label` of `ar-results`: the export control's words once the results are official. */
export const AR_CERTIFIED_LABEL = 'Download Official Results of Full Election';

/** The page that links each election's results (data/sources.yaml `ar-results` notes). */
export const AR_RESULTS_PAGE = 'https://www.sos.arkansas.gov/elections/research/election-results';

/** The Arkansas Tally ENR site host and the data hosts its browser scripts read from. */
export const AR_ENR_SITE_HOST = 'arkansas.tally-enr.com';
export const AR_ENR_DATA_HOSTS: readonly string[] = Object.freeze([
  'results.tally-enr.com',
  'enr-results-api.totalresults.com',
]);

/** Official Arkansas TotalResults election-list endpoint returning opaque 4-digit and UUID IDs. */
export const AR_ELECTION_LIST_URL =
  'https://enr-results-api.totalresults.com/Election/GetElectionList?cid=arkansas';

export const AR_ENR_PUBLISHER = 'enr-results-api.totalresults.com';
export const AR_ENR_JURISDICTION = 'arkansas';

/**
 * One election entry from `GetElectionList?cid=arkansas`. Event IDs are always kept as opaque
 * strings (covering both 4-digit IDs and UUIDs) and keyed by `(publisher, jurisdiction, eventId)`
 * rather than date alone so multiple same-day events (e.g. primary + special general; Senate
 * runoff vs municipal runoffs) never overwrite each other.
 */
export type ArElectionListEntry = {
  readonly publisher: string;
  readonly jurisdiction: string;
  readonly eventId: string;
  readonly date: string;
  readonly title: string;
  readonly scope: string | null;
  readonly isOfficial: boolean;
};

/** Composite key preserving multiple Arkansas elections held on the same calendar date. */
export function arEventKey(
  entry: Pick<ArElectionListEntry, 'publisher' | 'jurisdiction' | 'eventId'>,
): string {
  return `${entry.publisher.trim().toLowerCase()}|${entry.jurisdiction.trim().toLowerCase()}|${entry.eventId.trim()}`;
}

/** Builds the Arkansas Tally ENR page URL for any opaque election ID (4-digit or UUID). */
export function arEnrPageUrlById(eventId: string): string {
  return `https://${AR_ENR_SITE_HOST}/#election=${encodeURIComponent(eventId.trim())}`;
}

const ISO_DATE_PREFIX_RE = /^(\d{4}-\d{2}-\d{2})/u;
const US_DATE_PREFIX_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u;

function parseArEventDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const iso = ISO_DATE_PREFIX_RE.exec(trimmed);
  if (iso?.[1] !== undefined) return iso[1];
  const us = US_DATE_PREFIX_RE.exec(trimmed);
  if (us?.[1] !== undefined && us[2] !== undefined && us[3] !== undefined) {
    return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  }
  return null;
}

function readOpaqueEventId(record: Record<string, unknown>): string | null {
  const raw =
    record['id'] ??
    record['Id'] ??
    record['electionId'] ??
    record['ElectionId'] ??
    record['election_id'] ??
    record['eventId'] ??
    record['EventId'];
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) {
    return String(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed !== '' && (/^\d{1,12}$/u.test(trimmed) || UUID_RE.test(trimmed))) {
      return trimmed;
    }
  }
  return null;
}

function readOptionalString(
  record: Record<string, unknown>,
  keys: readonly string[],
): string | null {
  for (const key of keys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim() !== '') {
      return val.replace(/\s+/gu, ' ').trim();
    }
  }
  return null;
}

/**
 * Parses an Arkansas `GetElectionList` payload (raw JSON bytes or decoded value) into opaque-ID
 * event records keyed by `(publisher, jurisdiction, eventId)`, preserving multiple same-day events.
 */
export function parseArElectionList(
  input: unknown,
  options: { readonly publisher?: string; readonly jurisdiction?: string } = {},
): readonly ArElectionListEntry[] {
  let decoded: unknown = input;
  if (input instanceof Uint8Array) {
    try {
      decoded = JSON.parse(Buffer.from(input).toString('utf8'));
    } catch {
      throw new ResultsFormatError(SOURCE_ID, 'GetElectionList response is not valid JSON');
    }
  }
  const items: unknown[] | null = Array.isArray(decoded)
    ? decoded
    : decoded !== null && typeof decoded === 'object'
      ? Array.isArray((decoded as Record<string, unknown>)['elections'])
        ? ((decoded as Record<string, unknown>)['elections'] as unknown[])
        : Array.isArray((decoded as Record<string, unknown>)['Elections'])
          ? ((decoded as Record<string, unknown>)['Elections'] as unknown[])
          : Array.isArray((decoded as Record<string, unknown>)['data'])
            ? ((decoded as Record<string, unknown>)['data'] as unknown[])
            : null
      : null;

  if (items === null) {
    throw new ResultsFormatError(SOURCE_ID, 'GetElectionList payload has an unexpected shape');
  }

  const publisher = options.publisher ?? AR_ENR_PUBLISHER;
  const defaultJurisdiction = options.jurisdiction ?? AR_ENR_JURISDICTION;
  const byKey = new Map<string, ArElectionListEntry>();

  for (const item of items) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const eventId = readOpaqueEventId(rec);
    const date = parseArEventDate(
      rec['electionDate'] ?? rec['ElectionDate'] ?? rec['date'] ?? rec['Date'],
    );
    const title = readOptionalString(rec, [
      'name',
      'Name',
      'electionName',
      'ElectionName',
      'title',
      'Title',
    ]);
    if (eventId === null || date === null || title === null) continue;
    const jurisdiction =
      readOptionalString(rec, ['jurisdiction', 'Jurisdiction', 'cid', 'client']) ??
      defaultJurisdiction;
    const scope = readOptionalString(rec, ['scope', 'Scope', 'electionType', 'ElectionType']);
    const officialVal = rec['isOfficial'] ?? rec['IsOfficial'] ?? rec['official'];
    const entry: ArElectionListEntry = {
      publisher,
      jurisdiction,
      eventId,
      date,
      title,
      scope,
      isOfficial: officialVal === true,
    };
    const key = arEventKey(entry);
    if (!byKey.has(key)) {
      byKey.set(key, entry);
    }
  }

  return [...byKey.values()].sort(
    (a, b) => byteOrder(a.date, b.date) || byteOrder(a.eventId, b.eventId),
  );
}

/**
 * Reconciles a newly fetched `GetElectionList` against prior snapshots keyed by
 * `(publisher, jurisdiction, eventId)`. Preserves all same-day events independently and records
 * prior title/scope values whenever an existing event ID is renamed (for example when a November
 * general adds "Runoff" to its title) so affected contests are flagged for review.
 */
export function reconcileArElectionList(
  previous: readonly ArElectionListEntry[],
  current: readonly ArElectionListEntry[],
): {
  readonly events: ReadonlyMap<string, ArElectionListEntry>;
  readonly changedTitlesOrScopes: readonly {
    readonly key: string;
    readonly eventId: string;
    readonly previousTitle: string;
    readonly currentTitle: string;
    readonly previousScope: string | null;
    readonly currentScope: string | null;
  }[];
  readonly byDate: ReadonlyMap<string, readonly ArElectionListEntry[]>;
} {
  const prevByKey = new Map<string, ArElectionListEntry>(previous.map((e) => [arEventKey(e), e]));
  const events = new Map<string, ArElectionListEntry>();
  const changedTitlesOrScopes: {
    readonly key: string;
    readonly eventId: string;
    readonly previousTitle: string;
    readonly currentTitle: string;
    readonly previousScope: string | null;
    readonly currentScope: string | null;
  }[] = [];

  for (const entry of current) {
    const key = arEventKey(entry);
    events.set(key, entry);
    const prior = prevByKey.get(key);
    if (prior !== undefined && (prior.title !== entry.title || prior.scope !== entry.scope)) {
      changedTitlesOrScopes.push({
        key,
        eventId: entry.eventId,
        previousTitle: prior.title,
        currentTitle: entry.title,
        previousScope: prior.scope,
        currentScope: entry.scope,
      });
    }
  }

  const byDate = new Map<string, ArElectionListEntry[]>();
  for (const entry of events.values()) {
    const list = byDate.get(entry.date) ?? [];
    list.push(entry);
    byDate.set(entry.date, list);
  }
  return { events, changedTitlesOrScopes, byDate };
}

/**
 * The elections read from the Arkansas Tally ENR site, by date, with the site's election UUID
 * (`#election=<id>`).
 */
export const AR_ENR_ELECTIONS: Readonly<Record<string, string>> = Object.freeze({
  '2026-11-03': '11b07106-031e-4d7c-911a-d01fb473d6dd',
});

/** The Arkansas Tally ENR page URL for an election date; null when no ENR election is recorded. */
export function arEnrPageUrl(date: string): string | null {
  if (!Object.hasOwn(AR_ENR_ELECTIONS, date)) return null;
  return `https://${AR_ENR_SITE_HOST}/#election=${AR_ENR_ELECTIONS[date] ?? ''}`;
}

/** The direct JSON export URL for an Arkansas Tally ENR election; null when unrecorded. */
export function arEnrDownloadUrl(date: string): string | null {
  if (!Object.hasOwn(AR_ENR_ELECTIONS, date)) return null;
  return `https://results.tally-enr.com/results/arkansas/${AR_ENR_ELECTIONS[date] ?? ''}/FullDataFile.json`;
}

/**
 * Arkansas Tally ENR party UUIDs mapped to standard party codes (null for nonpartisan choices and
 * ballot-measure FOR/AGAINST choices).
 */
export const AR_ENR_PARTY_IDS: Readonly<Record<string, string | null>> = Object.freeze({
  '4c1a540e-cfe4-4ba0-8435-1dd7c3eeb1e6': 'REP',
  'f9d5fae6-a1fb-4278-a4d1-5784e643689e': 'DEM',
  '365b24a1-09bb-42c0-8003-233296ece789': 'LIB',
  'c51b7bb8-dfe1-4c24-b9aa-e79a014c9fae': 'IND',
  'a96c4f25-7aca-4dbe-bb4f-e8a2f5d7b0fb': 'IND',
  'c13d01d1-663b-4cdb-b379-743d9f8e6990': null,
  '83b1dfd7-514f-4fa8-a46d-002660fcb278': null,
  'cc160ad0-f761-4dfd-ae97-7216d017d908': null,
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const PARTY_NAME_PREFIXES: Readonly<Record<string, RegExp>> = Object.freeze({
  REP: /^(?:REP|R)\s+/u,
  DEM: /^(?:DEM|D)\s+/u,
  LIB: /^(?:LIB|L)\s+/u,
  IND: /^(?:IND|I)\s+/u,
});

/**
 * The precinct workbooks the results page links, by election date, each with the link text it
 * carries on the page (read on 2026-12-14).
 */
export const AR_PRECINCT_WORKBOOKS: Readonly<
  Record<string, { readonly url: string; readonly linkText: string }>
> = {
  '2024-11-05': {
    url: 'https://www.sos.arkansas.gov/uploads/elections/2024_General_Election_and_Nonpartisan_Judicial_Runoff_Election_Precinct_Level_Results.xlsx',
    linkText: '2024 General Election Results by Precinct CSV',
  },
};

/** The header of the precinct workbook, from the saved file. */
export const AR_PRECINCT_COLUMNS: readonly string[] = [
  'county',
  'precinct',
  'contest',
  'choice',
  'party',
  'Election Day',
  'Early Vote',
  'Absentee',
  'Provisional',
  'total votes',
];

const COUNTY = 0;
const CONTEST = 2;
const CHOICE = 3;
const PARTY = 4;
const FIRST_METHOD = 5;
const TOTAL = 9;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when `raw` begins with a JSON object token `{` (after optional UTF-8 BOM and whitespace). */
function isJsonBytes(raw: Uint8Array): boolean {
  let i = raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf ? 3 : 0;
  while (i < raw.length) {
    const b = raw[i];
    if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) {
      i += 1;
      continue;
    }
    return b === 0x7b;
  }
  return false;
}

/**
 * Resolves an Arkansas Tally ENR choice's party code, strips a matching leading party prefix, and
 * strips leading/trailing ballot job titles via `stripArCandidateTitles`.
 */
export function arEnrPartyAndName(
  partyId: string,
  rawName: string,
): { readonly partyText: string | null; readonly choiceName: string } {
  const trimmed = rawName.replace(/\s+/gu, ' ').trim();
  let partyText: string | null;
  if (Object.hasOwn(AR_ENR_PARTY_IDS, partyId)) {
    partyText = AR_ENR_PARTY_IDS[partyId] ?? null;
  } else if (partyId !== '' && !UUID_RE.test(partyId)) {
    partyText = partyId.toUpperCase() === 'NON' ? null : partyId;
  } else {
    const inferred = /^(REP|DEM|LIB|IND)\s+/u.exec(trimmed)?.[1];
    partyText = inferred ?? null;
  }
  const prefix = partyText === null ? undefined : PARTY_NAME_PREFIXES[partyText.toUpperCase()];
  let afterParty = trimmed;
  if (prefix !== undefined) {
    const stripped = trimmed.replace(prefix, '').trim();
    if (stripped !== '') {
      afterParty = stripped;
    }
  }
  const withoutTitle = stripArCandidateTitles(afterParty);
  return { partyText, choiceName: withoutTitle !== '' ? withoutTitle : afterParty };
}

function arElectionLabel(date: string): string | null {
  const month = date.slice(5, 7);
  if (month === '11') return 'General';
  if (month === '12') return 'General Runoff';
  return null;
}

/**
 * The tallies of one Arkansas Tally ENR JSON export: each contest entry holds its candidate totals
 * and participating counties. Single-county contests carry that county as `jurisdictionText`;
 * split entries for the same contest name and candidates are absorbed together.
 */
export function parseArEnrJson(raw: Uint8Array, date: string): readonly ContestTally[] {
  const { contests } = readTallyEnrJson(raw, SOURCE_ID);
  const electionLabel = arElectionLabel(date);
  const byName = new Map<string, { contest: ContestAccumulator; jurisdiction: string | null }[]>();
  for (const entry of contests) {
    const contestName = entry.name.replace(/\s+/gu, ' ').trim();
    if (contestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a contest names no office');
    }
    const jurisdiction = entry.counties.length === 1 ? (entry.counties[0] ?? null) : null;
    const contest = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    for (const choice of entry.choices) {
      const { partyText, choiceName } = arEnrPartyAndName(choice.partyId, choice.name);
      contest.add({
        choice: choiceName,
        namedWriteIn: null,
        partyText,
        votes: choice.votes,
        place: null,
        magnitude: null,
      });
    }
    const parts = byName.get(contestName) ?? [];
    const same = parts.find((part) => part.contest.signature() === contest.signature());
    if (same === undefined) {
      parts.push({ contest, jurisdiction });
    } else {
      same.contest.absorb(contest);
      if (same.jurisdiction !== jurisdiction) {
        same.jurisdiction = null;
      }
    }
    byName.set(contestName, parts);
  }
  return sortTallies(
    [...byName.values()]
      .flat()
      .map(({ contest, jurisdiction }) => contest.tally(SOURCE_ID, jurisdiction)),
  );
}

/**
 * The tallies of one precinct workbook's rows (header first). A contest's rows are summed by
 * county; the parts of one contest name in several counties are one contest when they carry the
 * same candidates (a district across counties), otherwise each county's part is its own contest
 * (a county office every county elects under the same name). A row whose total is not the sum of
 * its voting methods is a format error.
 */
export function parseArRows(
  rows: readonly (readonly (string | null)[])[],
  electionLabel: string | null,
): readonly ContestTally[] {
  const [header, ...body] = rows;
  if (
    header === undefined ||
    header.length !== AR_PRECINCT_COLUMNS.length ||
    header.some((cell, i) => cleanCell(cell ?? '') !== AR_PRECINCT_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the workbook has a header the reader does not know');
  }
  const parts = new Map<string, ContestAccumulator>();
  for (const row of body) {
    const contestName = cleanCell(row[CONTEST] ?? '').replace(/\s+/gu, ' ');
    const county = cleanCell(row[COUNTY] ?? '');
    if (contestName === '' || county === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest or county');
    }
    const total = countCell(SOURCE_ID, row[TOTAL] ?? '') ?? 0;
    let methods = 0;
    for (let i = FIRST_METHOD; i < TOTAL; i += 1)
      methods += countCell(SOURCE_ID, row[i] ?? '') ?? 0;
    if (methods !== total) {
      throw new ResultsFormatError(SOURCE_ID, 'a row’s total is not the sum of its voting methods');
    }
    const key = `${contestName}\u0000${county}`;
    let part = parts.get(key);
    if (part === undefined) {
      part = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: null,
        electionLabel,
      });
      parts.set(key, part);
    }
    part.add({
      choice: row[CHOICE] ?? '',
      // The workbook marks no named write-in candidate.
      namedWriteIn: null,
      partyText: cleanCell(row[PARTY] ?? '') || null,
      votes: total,
      place: county,
      magnitude: null,
    });
  }
  const byContest = new Map<string, ContestAccumulator[]>();
  for (const [key, part] of [...parts].sort(([a], [b]) => byteOrder(a, b))) {
    const contestName = key.slice(0, key.indexOf('\u0000'));
    const joined = byContest.get(contestName) ?? [];
    const same = joined.find((other) => other.signature() === part.signature());
    if (same === undefined) joined.push(part);
    else same.absorb(part);
    byContest.set(contestName, joined);
  }
  return sortTallies([...byContest.values()].flat().map((contest) => contest.tally(SOURCE_ID)));
}

/** The tallies of one stored precinct workbook; `electionLabel` is the link text the results page gives it. */
export function parseArWorkbook(
  raw: Uint8Array,
  electionLabel: string | null,
): readonly ContestTally[] {
  let rows: (string | null)[][];
  try {
    rows = readFirstSheetSync(raw);
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable workbook');
  }
  return parseArRows(rows, electionLabel);
}

export const AR_ENR_LIVE_DEPS: NdEnrDeps = createTallyEnrLiveDeps(SOURCE_ID, [
  AR_ENR_SITE_HOST,
  ...AR_ENR_DATA_HOSTS,
]);

/** The Arkansas results reader with injectable browser-session dependencies for ENR exports. */
export function createArResults(deps: NdEnrDeps = AR_ENR_LIVE_DEPS): StateResultsSource {
  const source: StateResultsSource = {
    id: SOURCE_ID,
    state: 'AR',
    status: 'export',
    resolver: 'filing_map',
    certifiedLabel: AR_CERTIFIED_LABEL,
    parserVersion: 3,

    listDates(): Promise<readonly string[] | null> {
      const dates = [
        ...new Set([...Object.keys(AR_PRECINCT_WORKBOOKS), ...Object.keys(AR_ENR_ELECTIONS)]),
      ].sort();
      return Promise.resolve(dates);
    },

    async fetchDate(
      ctx: RunContext,
      date: string,
      previous: StoredExport | null,
    ): Promise<StoredExport | null> {
      const workbook = AR_PRECINCT_WORKBOOKS[date];
      if (workbook !== undefined) {
        const fileName = decodeURIComponent(
          new URL(workbook.url).pathname.split('/').at(-1) ?? 'results.xlsx',
        );
        return downloadExport(ctx, source, { date, url: workbook.url, fileName, previous });
      }
      const pageUrl = arEnrPageUrl(date);
      const downloadUrl = arEnrDownloadUrl(date);
      const electionId = AR_ENR_ELECTIONS[date];
      if (pageUrl === null || electionId === undefined) return null;
      return fetchTallyEnrExport(ctx, source, deps, {
        date,
        electionId,
        pageUrl,
        downloadUrl,
        previous,
      });
    },

    parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
      return Promise.resolve().then(() =>
        isJsonBytes(raw)
          ? parseArEnrJson(raw, date)
          : parseArWorkbook(raw, AR_PRECINCT_WORKBOOKS[date]?.linkText ?? null),
      );
    },

    certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
      return Promise.resolve().then(() => {
        if (isJsonBytes(raw)) {
          try {
            return readTallyEnrJson(raw, SOURCE_ID).isOfficial;
          } catch {
            return false;
          }
        }
        const workbook = AR_PRECINCT_WORKBOOKS[stored.date];
        if (workbook === undefined || stored.url !== workbook.url) return false;
        try {
          const [header] = readFirstSheetSync(raw);
          return (
            header !== undefined &&
            header.length === AR_PRECINCT_COLUMNS.length &&
            header.every((cell, i) => cleanCell(cell ?? '') === AR_PRECINCT_COLUMNS[i])
          );
        } catch {
          return false;
        }
      });
    },
  };
  return source;
}

export type ArSingleCandidateWinner = {
  readonly contest: string;
  readonly district: string | null;
  readonly county: string | null;
  readonly candidateName: string;
  readonly party: string | null;
  readonly votes: number;
  readonly isMayor: boolean;
  readonly termStart: string;
};

export type ArUnfiledContest = {
  readonly contest: string;
  readonly district: string | null;
  readonly county: string | null;
  /** Always left open (`no_candidate_filed`), never labeled `"vacant"`. */
  readonly reason: 'no_candidate_filed';
};

const AR_BALLOT_MEASURE_CONTEST_RE =
  /\b(?:issue\s+no\.?|referred\s+question|constitutional\s+amendment|sales\s+(?:and\s+use\s+)?tax|millage|bond\s+issue|ordinance\s+no\.?|wet\s*\/\s*dry|alcohol|local\s+option|question\s+\d+)\b/iu;

const AR_NO_CANDIDATE_LABEL_RE =
  /^(?:no\s+candidate(?:\s+filed)?|none\s+filed|no\s+filers?|write[\s-]*in(?:\s+totals?)?|overvotes?|undervotes?|for|against|yes|no)$/iu;

/**
 * Extracts certified single-name winners (including unopposed mayors who appear on the general
 * ballot) and zero-filer contests from an Arkansas Tally ENR contest list (`FullDataFile.json`).
 * Zero-filer seats are returned in `unfiledContests` with `reason: 'no_candidate_filed'` so the
 * holder stays open rather than being labeled `"vacant"`.
 */
export function extractArSingleCandidateContests(
  tallies: readonly ContestTally[],
  options: { readonly termStart?: string } = {},
): {
  readonly winners: readonly ArSingleCandidateWinner[];
  readonly unfiledContests: readonly ArUnfiledContest[];
  readonly mayorCount: number;
} {
  const termStart = options.termStart ?? '2027-01-01';
  const winners: ArSingleCandidateWinner[] = [];
  const unfiledContests: ArUnfiledContest[] = [];
  let mayorCount = 0;

  for (const tally of tallies) {
    if (AR_BALLOT_MEASURE_CONTEST_RE.test(tally.contestName)) continue;

    const realCandidates = tally.candidates.filter(
      (c) => !AR_NO_CANDIDATE_LABEL_RE.test(c.name.trim()),
    );

    if (realCandidates.length === 0) {
      unfiledContests.push({
        contest: tally.contestName,
        district: tally.districtText,
        county: tally.jurisdictionText,
        reason: 'no_candidate_filed',
      });
      continue;
    }

    if (realCandidates.length !== 1) continue;
    const sole = realCandidates[0];
    if (!sole) continue;

    const cleanedName = stripArCandidateTitles(sole.name);
    if (cleanedName === '') continue;

    const isMayor =
      /\bmayor\b/iu.test(tally.contestName) && !/\bvice\s+mayor\b/iu.test(tally.contestName);
    if (isMayor) mayorCount += 1;

    winners.push({
      contest: tally.contestName,
      district: tally.districtText,
      county: tally.jurisdictionText,
      candidateName: cleanedName,
      party: sole.partyText,
      votes: sole.votes,
      isMayor,
      termStart,
    });
  }

  return { winners, unfiledContests, mayorCount };
}

export const SOURCE: StateResultsSource = createArResults(AR_ENR_LIVE_DEPS);
