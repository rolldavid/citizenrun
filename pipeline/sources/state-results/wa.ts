// Washington's statewide results (`wa-results`): supports both the Secretary of State's
// Enhanced Voting portal (`results.votewa.gov`, 2026+ elections with `isOfficialResults`
// certification flags) and the legacy `results.vote.wa.gov/results/<YYYYMMDD>/export.html`
// All Counties CSV exports (2018-2025).
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  DATA_MAX_BYTES,
  parseEnhancedVotingData,
  parseEnhancedVotingElection,
} from '../enhanced-voting.ts';
import { downloadExport } from './store.ts';
import {
  ContestAccumulator,
  countCell,
  decodeText,
  fetchPage,
  parseJsonPayload,
  sortTallies,
} from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['wa-results'] as const;

const SOURCE_ID = 'wa-results';
const LEGACY_HOST_URL = 'https://results.vote.wa.gov';
const VOTEWA_HOST_URL = 'https://results.votewa.gov';
const VOTEWA_CLIENT = 'washington';
const HISTORY_FROM = '2018-01-01';
const WA_ENHANCED_FROM = '2026-01-01';

export const WA_JURISDICTION_URL = `${VOTEWA_HOST_URL}/results/public/api/jurisdictions/${VOTEWA_CLIENT}`;

const TextsSchema = z
  .array(z.object({ languageId: z.string().nullable(), text: z.string().nullable() }))
  .nullable();

const JurisdictionSchema = z.object({
  elections: z
    .array(
      z.object({
        publicElectionId: z.string().min(1),
        electionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/u),
        name: TextsSchema.optional(),
      }),
    )
    .nullable(),
});

export type WaElection = {
  readonly id: string;
  readonly date: string;
  readonly name: string;
};

/** The header of the legacy "All Counties" CSV. */
export const WA_RESULTS_COLUMNS: readonly string[] = [
  'County',
  'Race',
  'Candidate',
  'Party',
  'Votes',
  'PercentageOfTotalVotes',
  'JurisdictionName',
];

function englishText(texts: z.infer<typeof TextsSchema> | undefined): string {
  const list = (texts ?? []).filter((entry) => (entry.text ?? '').trim() !== '');
  const chosen = list.find((entry) => entry.languageId === 'en') ?? list[0];
  return chosen?.text?.trim().replace(/\s+/gu, ' ') ?? '';
}

/** Parses the VoteWA Enhanced Voting jurisdiction JSON into listed elections. */
export function parseWaJurisdiction(raw: Uint8Array): readonly WaElection[] {
  const json = parseJsonPayload(SOURCE_ID, raw);
  const parsed = JurisdictionSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the jurisdiction listing has an unexpected shape');
  }
  return (parsed.data.elections ?? []).map((election) => ({
    id: election.publicElectionId,
    date: election.electionDate.slice(0, 10),
    name: englishText(election.name),
  }));
}

/** Enhanced Voting `/data` endpoint for a VoteWA statewide election slug. */
export function waElectionDataUrl(publicElectionId: string): string {
  return `${VOTEWA_HOST_URL}/results/public/api/elections/${VOTEWA_CLIENT}/${encodeURIComponent(publicElectionId)}/data`;
}

/** Legacy VoteWA export page URL for 2018-2025 elections. */
export function waExportPageUrl(date: string): string {
  return `${LEGACY_HOST_URL}/results/${date.replaceAll('-', '')}/export.html`;
}

/** The "All Counties" CSV link of a legacy export page, resolved against the page's URL; null when absent. */
export function allCountiesCsvUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  let found: string | null = null;
  $('tr').each((_, row) => {
    if (found !== null) return;
    const cells = $(row).children('td');
    if (cells.first().text().trim() !== 'All Counties') return;
    cells.find('a[href]').each((__, anchor) => {
      const href = $(anchor).attr('href') ?? '';
      if (found === null && /\.csv$/iu.test(href.replace(/[?#].*$/u, ''))) {
        found = new URL(href, pageUrl).toString();
      }
    });
  });
  return found;
}

/** `(Prefers Democratic Party)` as written, without its outer parentheses; blank is null. */
function partyCell(value: string | undefined): string | null {
  const text = (value ?? '')
    .trim()
    .replace(/^\((.*)\)$/u, '$1')
    .trim();
  return text === '' ? null : text;
}

function decodeHtmlEntities(value: string): string {
  return value
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'");
}

function isJsonBytes(raw: Uint8Array): boolean {
  let i = 0;
  if (raw.length >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) i = 3;
  while (
    i < raw.length &&
    (raw[i] === 0x20 || raw[i] === 0x09 || raw[i] === 0x0a || raw[i] === 0x0d)
  ) {
    i += 1;
  }
  return raw[i] === 0x7b;
}

/** Parses one legacy "All Counties" CSV: each race summed over its counties. */
export function parseWaText(text: string): readonly ContestTally[] {
  let rows: string[][];
  try {
    rows = parseCsv(text, {
      delimiter: ',',
      relax_column_count: false,
      skip_empty_lines: true,
      record_delimiter: ['\r\n', '\n'],
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a well-formed CSV file');
  }
  const [header, ...body] = rows;
  if (
    header === undefined ||
    header.length !== WA_RESULTS_COLUMNS.length ||
    header.some((cell, i) => cell !== WA_RESULTS_COLUMNS[i])
  ) {
    throw new ResultsFormatError(SOURCE_ID, 'the export has a header the reader does not know');
  }
  const contests = new Map<string, ContestAccumulator>();
  for (const [county, race, candidate, party, votes, , jurisdictionName] of body) {
    const contestName = (race ?? '').trim();
    if (contestName === '') {
      throw new ResultsFormatError(SOURCE_ID, 'a row names no race');
    }
    const juris = (jurisdictionName ?? '').trim();
    const key = `${contestName}\u0000${juris}`;
    let contest = contests.get(key);
    if (contest === undefined) {
      contest = new ContestAccumulator(contestName, {
        districtText: null,
        partyText: null,
        electionLabel: null,
      });
      contests.set(key, contest);
    }
    contest.add({
      choice: decodeHtmlEntities(candidate ?? ''),
      namedWriteIn: null,
      partyText: partyCell(party),
      votes: countCell(SOURCE_ID, votes) ?? 0,
      place: (county ?? '').trim() || null,
      magnitude: null,
    });
  }
  return sortTallies([...contests.values()].map((contest) => contest.tally(SOURCE_ID)));
}

/** Parses one VoteWA Enhanced Voting `/data` JSON export into statewide tallies. */
export function parseWaEnhancedData(raw: Uint8Array): readonly ContestTally[] {
  return parseEnhancedVotingData(raw, 'statewide', SOURCE_ID).tallies;
}

const electionsByRun = new WeakMap<RunContext, Promise<readonly WaElection[] | null>>();

function runElections(ctx: RunContext): Promise<readonly WaElection[] | null> {
  let promise = electionsByRun.get(ctx);
  if (promise === undefined) {
    promise = fetchPage(ctx, waResults, WA_JURISDICTION_URL).then((page) =>
      page === null ? null : parseWaJurisdiction(page.bytes),
    );
    electionsByRun.set(ctx, promise);
  }
  return promise;
}

export const waResults: StateResultsSource = {
  id: SOURCE_ID,
  state: 'WA',
  status: 'export',
  resolver: 'inventory',
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    try {
      const elections = await runElections(ctx);
      if (elections === null || elections.length === 0) return null;
      return [...new Set(elections.map((election) => election.date))]
        .filter((date) => date >= HISTORY_FROM)
        .sort();
    } catch (error) {
      if (error instanceof ResultsFetchError) return null;
      throw error;
    }
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (date >= WA_ENHANCED_FROM) {
      let listed: readonly WaElection[] | null = null;
      try {
        listed = await runElections(ctx);
      } catch (error) {
        if (!(error instanceof ResultsFetchError)) throw error;
      }
      const match = listed?.find((election) => election.date === date);
      if (match !== undefined) {
        return downloadExport(ctx, waResults, {
          date,
          url: waElectionDataUrl(match.id),
          fileName: `${match.id}-data.json`,
          previous,
          maxBytes: DATA_MAX_BYTES,
        });
      }
    }
    const page = await fetchPage(ctx, waResults, waExportPageUrl(date));
    if (page === null) {
      return null;
    }
    const url = allCountiesCsvUrl(decodeText(page.bytes), page.finalUrl);
    if (url === null) {
      throw new ResultsFetchError(SOURCE_ID, 'no_all_counties_link');
    }
    const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? 'export.csv');
    return downloadExport(ctx, waResults, { date, url, fileName, previous });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() =>
      isJsonBytes(raw) ? parseWaEnhancedData(raw) : parseWaText(decodeText(raw)),
    );
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => {
      if (!isJsonBytes(raw)) return false;
      try {
        const json = parseJsonPayload(SOURCE_ID, raw) as { election?: unknown };
        if (json.election === undefined) return false;
        return parseEnhancedVotingElection(
          Buffer.from(JSON.stringify(json.election), 'utf8'),
          SOURCE_ID,
        ).certified;
      } catch {
        return false;
      }
    });
  },
};
