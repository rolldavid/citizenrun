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

export const SOURCE: StateResultsSource = createArResults(AR_ENR_LIVE_DEPS);
