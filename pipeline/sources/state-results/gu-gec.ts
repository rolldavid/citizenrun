// Guam Election Commission (GEC) 2026 General Election official results CSV parser
// (`https://gec.guam.gov/2026-general-election-official-results/`).
//
// CSV structure:
// - Row 1: contest name repeated across its candidate and summary columns
// - Row 2: candidate labels (with optional `REP ` / `DEM ` party prefix) plus `Write-in`,
//   `OVER VOTES`, and `UNDER VOTES` columns
// - Middle rows: precinct-by-precinct vote counts
// - Final row: `COUNTY TOTALS` (verified against the sum of precinct rows)
//
// Drops `Write-in`, `OVER VOTES`, and `UNDER VOTES` columns before ranking candidates within each
// contest by vote count, and applies statutory seat counts under Guam law.
import { Readable } from 'node:stream';
import { readDelimited } from '../../lib/csv.ts';
import type { RunContext } from '../../lib/runner.ts';
import { decodeText } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['gu-gec'] as const;

export const GU_GEC_RESULTS_PAGE_URL =
  'https://gec.guam.gov/2026-general-election-official-results/';
export const GU_GEC_2026_CSV_URL =
  'https://drive.google.com/uc?export=download&id=1yhawYqOqiEooYNxBv1G2tnSD27MF5QRR';

export type GuCandidateResult = {
  readonly rawLabel: string;
  readonly name: string;
  readonly party: 'democratic' | 'republican' | null;
  readonly votes: number;
  readonly rank: number;
  readonly winner: boolean;
};

export type GuContestResult = {
  readonly contestName: string;
  readonly statutorySeats: number;
  readonly unfilledSeats: number;
  readonly writeInVotes: number;
  readonly overVotes: number;
  readonly underVotes: number;
  readonly candidates: readonly GuCandidateResult[];
};

const NON_CANDIDATE_RE = /^(?:write[-\s]*ins?|over\s+votes?|under\s+votes?)$/iu;

/** Statutory seats filled per Guam general-election contest (Guam Code Annotated). */
const GUAM_STATUTORY_SEATS: readonly { readonly match: RegExp; readonly seats: number }[] = [
  { match: /^governor\b/iu, seats: 1 },
  { match: /^delegate\s+to\s+congress\b/iu, seats: 1 },
  { match: /^guam\s+legislature\b/iu, seats: 15 },
  { match: /^attorney\s+general\b/iu, seats: 1 },
  { match: /^consolidated\s+commission\s+on\s+utilities\b/iu, seats: 3 },
  { match: /^guam\s+education\s+board\b/iu, seats: 6 },
];

function clean(raw: string): string {
  return raw
    .replace(/\u00a0/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function statutorySeatsFor(contestName: string): number {
  const found = GUAM_STATUTORY_SEATS.find((entry) => entry.match.test(contestName));
  return found?.seats ?? 1;
}

function parsePartyAndName(rawLabel: string): {
  readonly party: 'democratic' | 'republican' | null;
  readonly name: string;
} {
  let rest = clean(rawLabel);
  let party: 'democratic' | 'republican' | null = null;
  if (/^REP\s+/u.test(rest)) {
    party = 'republican';
    rest = clean(rest.slice(4));
  } else if (/^DEM\s+/u.test(rest)) {
    party = 'democratic';
    rest = clean(rest.slice(4));
  }

  // Convert `LAST, First Middle` into `First Middle Last` while preserving joint tickets (`ADA/CALVO`).
  const comma = rest.indexOf(',');
  if (comma > 0) {
    const last = clean(rest.slice(0, comma));
    const first = clean(rest.slice(comma + 1));
    if (last !== '' && first !== '') {
      const suffixMatch = /^(.+?)\s+(Jr\.?|Sr\.?|II|III|IV)$/iu.exec(first);
      if (suffixMatch?.[1] !== undefined && suffixMatch[2] !== undefined) {
        return { party, name: clean(`${suffixMatch[1]} ${last} ${suffixMatch[2]}`) };
      }
      return { party, name: clean(`${first} ${last}`) };
    }
  }

  return { party, name: rest };
}

function parseIntCell(raw: string | undefined): number {
  const cleaned = clean(raw ?? '').replace(/,/gu, '');
  if (!/^\d+$/u.test(cleaned)) return 0;
  return Number(cleaned);
}

/**
 * Parses the Guam Election Commission official precinct-by-precinct CSV export.
 * Drops `Write-in`, `OVER VOTES`, and `UNDER VOTES` columns before ranking candidates by votes,
 * verifies the `COUNTY TOTALS` row matches the precinct sums, and marks winners up to each
 * contest's statutory seat count.
 */
export async function parseGuGecResultsCsv(
  csvText: string,
): Promise<readonly GuContestResult[] | null> {
  const rows: (readonly string[])[] = [];
  for await (const { record } of readDelimited(Readable.from([Buffer.from(csvText, 'utf8')]), {
    delimiter: ',',
    header: false,
    encoding: 'utf8',
  })) {
    rows.push(record);
  }

  if (rows.length < 4) return null;
  const contestRow = rows[0];
  const candidateRow = rows[1];
  if (contestRow === undefined || candidateRow === undefined) return null;

  const totalsIdx = rows.findIndex(
    (r, idx) => idx >= 2 && clean(r[1] ?? '').toUpperCase() === 'COUNTY TOTALS',
  );
  if (totalsIdx < 3) return null;
  const totalsRow = rows[totalsIdx];
  if (totalsRow === undefined) return null;
  const precinctRows = rows.slice(2, totalsIdx);

  // Group columns by contest name, preserving CSV order.
  const contestColumns = new Map<string, number[]>();
  const contestOrder: string[] = [];
  for (let col = 5; col < contestRow.length; col += 1) {
    const contestName = clean(contestRow[col] ?? '');
    const candidateLabel = clean(candidateRow[col] ?? '');
    if (contestName === '' || candidateLabel === '') continue;
    const list = contestColumns.get(contestName);
    if (list === undefined) {
      contestColumns.set(contestName, [col]);
      contestOrder.push(contestName);
    } else {
      list.push(col);
    }
  }

  if (contestOrder.length === 0) return null;

  const results: GuContestResult[] = [];
  for (const contestName of contestOrder) {
    const cols = contestColumns.get(contestName) ?? [];
    let writeInVotes = 0;
    let overVotes = 0;
    let underVotes = 0;
    const rawCandidates: {
      rawLabel: string;
      name: string;
      party: 'democratic' | 'republican' | null;
      votes: number;
    }[] = [];

    for (const col of cols) {
      const label = clean(candidateRow[col] ?? '');
      const reportedTotal = parseIntCell(totalsRow[col]);
      const precinctSum = precinctRows.reduce((sum, r) => sum + parseIntCell(r[col]), 0);
      if (precinctSum !== reportedTotal) return null;

      if (NON_CANDIDATE_RE.test(label)) {
        if (/^write/iu.test(label)) writeInVotes += reportedTotal;
        else if (/^over/iu.test(label)) overVotes += reportedTotal;
        else if (/^under/iu.test(label)) underVotes += reportedTotal;
        continue;
      }

      const { party, name } = parsePartyAndName(label);
      if (name === '') continue;
      rawCandidates.push({ rawLabel: label, name, party, votes: reportedTotal });
    }

    rawCandidates.sort(
      (a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );

    const statutorySeats = statutorySeatsFor(contestName);
    const winnerCutoff =
      rawCandidates.length > statutorySeats ? (rawCandidates[statutorySeats - 1]?.votes ?? -1) : 0;
    const nextAfterCutoff =
      rawCandidates.length > statutorySeats ? (rawCandidates[statutorySeats]?.votes ?? -1) : -1;
    const tiedAtCutoff = rawCandidates.length > statutorySeats && winnerCutoff === nextAfterCutoff;

    const candidates: GuCandidateResult[] = rawCandidates.map((cand, idx) => ({
      ...cand,
      rank: idx + 1,
      winner:
        cand.votes > 0 && idx < statutorySeats && (!tiedAtCutoff || cand.votes > winnerCutoff),
    }));

    const winnersCount = candidates.filter((c) => c.winner).length;
    results.push({
      contestName,
      statutorySeats,
      unfilledSeats: Math.max(0, statutorySeats - winnersCount),
      writeInVotes,
      overVotes,
      underVotes,
      candidates,
    });
  }

  return results;
}

const GU_GEC_DATES = ['2026-11-03'] as const;
const MAX_GU_CSV_BYTES = 20_000_000;

/** Registered Guam Election Commission results source (`gu-gec`). */
export const guGecResults: StateResultsSource = {
  id: 'gu-gec',
  state: 'GU',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: 'Official',
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(GU_GEC_DATES);
  },

  async fetchDate(ctx: RunContext, date: string): Promise<StoredExport | null> {
    if (date !== '2026-11-03') return null;
    return downloadExport(ctx, guGecResults, {
      date,
      url: GU_GEC_2026_CSV_URL,
      fileName: 'gu-gec-2026-official.csv',
      previous: null,
      maxBytes: MAX_GU_CSV_BYTES,
    });
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const parsed = await parseGuGecResultsCsv(decodeText(raw));
    if (parsed === null) {
      throw new ResultsFormatError('gu-gec', 'Guam GEC CSV failed totals verification');
    }
    return parsed.map((contest) => ({
      contestName: contest.contestName,
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: contest.statutorySeats,
      candidates: contest.candidates.map((cand) => ({
        name: cand.name,
        partyText: cand.party === 'democratic' ? 'DEM' : cand.party === 'republican' ? 'REP' : null,
        votes: cand.votes,
        writeIn: false,
        isWinner: cand.winner,
      })),
      writeInTotal: contest.writeInVotes,
    }));
  },
};
