// District of Columbia certified results (`dc-boe-certified-results`): the DC Board of Elections
// results portal lists every election via `/electionResults/getElectionResultsId` and serves each
// election's metadata (including its `ElectionResultsTypeName` and direct certified CSV summary
// link) via `/electionResults/getElectionInfo/<UrlText>`. Each CSV holds precinct-level vote rows
// across federal, citywide, ward, State Board of Education, and ANC contests.
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'dc-boe-certified-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const DC_HOST = 'https://electionresults.dcboe.org';
export const DC_ELECTIONS_URL = `${DC_HOST}/electionResults/getElectionResultsId`;
export const DC_CERTIFIED_LABEL = 'Certified Results';
const HISTORY_FROM = '2018-01-01';

export const DC_CSV_COLUMNS: readonly string[] = [
  'ElectionDate',
  'ElectionName',
  'ContestNumber',
  'ContestName',
  'PrecinctNumber',
  'WardNumber',
  'Candidate',
  'Party',
  'Votes',
];

const DcElectionListEntrySchema = z.object({
  ElectionResultsId: z.number().int(),
  ElectionName: z.string().nullable().optional(),
  ElectionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/u),
  UrlText: z.string().min(1),
});

const DcElectionInfoSchema = z.object({
  ElectionName: z.string().nullable().optional(),
  ElectionDate: z.string().nullable().optional(),
  ElectionResultsTypeName: z.string().nullable().optional(),
  CsvLink: z.string().nullable().optional(),
});

export type DcElection = {
  readonly id: number;
  readonly date: string;
  readonly urlText: string;
  readonly name: string | null;
};

export type DcElectionInfo = {
  readonly csvUrl: string | null;
  readonly resultsType: string | null;
};

/** The metadata endpoint for one DCBOE election slug (`2024-General-Election`). */
export function dcElectionInfoUrl(urlText: string): string {
  return `${DC_HOST}/electionResults/getElectionInfo/${encodeURIComponent(urlText)}`;
}

/** Parses `/electionResults/getElectionResultsId` into elections from 2018 onward. */
export function parseDcElectionList(raw: Uint8Array): readonly DcElection[] {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the election listing is not valid JSON');
  }
  const parsed = z.array(DcElectionListEntrySchema).safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the election listing has an unknown layout');
  }
  const byDate = new Map<string, DcElection>();
  for (const entry of parsed.data) {
    const date = entry.ElectionDate.slice(0, 10);
    if (date < HISTORY_FROM || byDate.has(date)) continue;
    byDate.set(date, {
      id: entry.ElectionResultsId,
      date,
      urlText: entry.UrlText.trim(),
      name: cleanCell(entry.ElectionName ?? undefined) || null,
    });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Parses `/electionResults/getElectionInfo/<slug>` for its CSV link and certification label. */
export function parseDcElectionInfo(raw: Uint8Array): DcElectionInfo {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the election metadata is not valid JSON');
  }
  const parsed = DcElectionInfoSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the election metadata has an unknown layout');
  }
  const rawLink = cleanCell(parsed.data.CsvLink ?? undefined);
  let csvUrl: string | null = null;
  if (rawLink !== '') {
    try {
      csvUrl = new URL(rawLink, DC_HOST).toString();
    } catch {
      throw new ResultsFormatError(SOURCE_ID, 'the election CSV link is not a valid URL');
    }
  }
  return {
    csvUrl,
    resultsType: cleanCell(parsed.data.ElectionResultsTypeName ?? undefined) || null,
  };
}

/** Party codes that prefix contest names in DC primaries and candidate names in DC generals. */
const PARTY_PREFIX = /^(DEM|REP|STG|LIB|IND|GRN)\s+(.+)$/u;
const PRIMARY_ELECTION = /\bprimary\b/iu;
const NONPARTISAN_CODES: ReadonlySet<string> = new Set(['NPN', 'NON', 'NOP']);

/** Strips a leading party prefix from a candidate name when it matches the row's party code. */
export function dcCandidateName(rawName: string, partyCode: string | null): string {
  const trimmed = cleanCell(rawName);
  if (partyCode === null) return trimmed;
  const prefix = `${partyCode} `;
  return trimmed.startsWith(prefix) ? trimmed.slice(prefix.length).trim() : trimmed;
}

/** Parses one DCBOE certified summary CSV into aggregated contest tallies across precincts. */
export function parseDcCsv(text: string): readonly ContestTally[] {
  let records: string[][];
  try {
    records = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
  const [header, ...body] = records;
  if (
    header === undefined ||
    header.length !== DC_CSV_COLUMNS.length ||
    header.some((col, i) => cleanCell(col) !== DC_CSV_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const contests = new Map<string, ContestAccumulator>();
  for (const row of body) {
    const electionName = cleanCell(row[1]);
    const contestNumber = countCell(SOURCE_ID, row[2]);
    if (contestNumber === null) {
      throw new ResultsFormatError(SOURCE_ID, 'a row has no contest number');
    }
    // Negative contest numbers are turnout metadata (REGISTERED VOTERS, BALLOTS CAST).
    if (contestNumber < 0) continue;
    const contestName = cleanCell(row[3]).replace(/\s+/gu, ' ');
    if (contestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no contest');
    }
    const rawCandidate = cleanCell(row[6]);
    const rawParty = cleanCell(row[7]);
    const votes = countCell(SOURCE_ID, row[8]) ?? 0;
    const isPrimary = PRIMARY_ELECTION.test(electionName);
    const partyMatch = isPrimary ? PARTY_PREFIX.exec(contestName) : null;
    const contestParty = partyMatch?.[1] ?? null;
    const key = `${String(contestNumber)}\u0000${contestName}`;
    let contest = contests.get(key);
    if (contest === undefined) {
      contest = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: contestParty,
        electionLabel: electionName || null,
      });
      contests.set(key, contest);
    }
    const candidateParty =
      rawParty === '' || NONPARTISAN_CODES.has(rawParty.toUpperCase()) ? null : rawParty;
    const choice = dcCandidateName(rawCandidate, candidateParty);
    contest.add({
      choice,
      namedWriteIn: null,
      partyText: candidateParty,
      votes,
      place: null,
      magnitude: null,
    });
  }
  return sortTallies([...contests.values()].map((contest) => contest.tally(SOURCE_ID, null)));
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly DcElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly DcElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, SOURCE, DC_ELECTIONS_URL).then((page) =>
      page === null ? null : parseDcElectionList(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'DC',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: DC_CERTIFIED_LABEL,
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    try {
      const elections = await runElections(ctx);
      return elections === null ? null : elections.map((entry) => entry.date);
    } catch (error) {
      if (!(error instanceof ResultsFetchError)) throw error;
      ctx.log.warn('results_export.listing_failed', {
        state: 'DC',
        source: SOURCE_ID,
        error: error.name,
      });
      return null;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    const election = elections?.find((entry) => entry.date === date);
    if (election === undefined) return null;
    const infoPage = await fetchPage(ctx, SOURCE, dcElectionInfoUrl(election.urlText));
    if (infoPage === null) return null;
    const info = parseDcElectionInfo(infoPage.bytes);
    if (info.csvUrl === null) return null;
    const fileName = decodeURIComponent(
      new URL(info.csvUrl).pathname.split('/').at(-1) ?? `${election.urlText}.csv`,
    );
    return downloadExport(ctx, SOURCE, {
      date,
      url: info.csvUrl,
      fileName,
      previous,
    });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseDcCsv(decodeText(raw)));
  },

  certifiedStored(stored: StoredExport): Promise<boolean> {
    return Promise.resolve(/Certified_Results\.csv$/iu.test(stored.url));
  },
};

export const dcResults: StateResultsSource = SOURCE;
