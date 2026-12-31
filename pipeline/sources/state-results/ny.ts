// New York State Board of Elections certified results parser (`ny-sboe-results`).
// The host challenges automated requests, so this source remains offline (`robots`) and reads
// saved certified XLSX workbooks from storage without making network requests.
import { Readable } from 'node:stream';
import { XlsxFormatError, readXlsxSheets } from '../../lib/xlsx.ts';
import type { XlsxValue } from '../../lib/xlsx.ts';
import { parseSeatCountFromTitle, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ny-sboe-results'] as const;

const SOURCE_ID = 'ny-sboe-results';

const ZIP_SIGNATURE = [0x50, 0x4b] as const;

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

const PARTY_CODES: Readonly<Record<string, string | null>> = {
  D: 'DEM',
  DEM: 'DEM',
  R: 'REP',
  REP: 'REP',
  C: 'Conservative',
  CON: 'Conservative',
  CRV: 'Conservative',
  CONSERVATIVE: 'Conservative',
  WOR: 'WFP',
  WF: 'WFP',
  WFP: 'WFP',
  L: 'LIB',
  LIB: 'LIB',
  G: 'GRN',
  GRN: 'GRN',
  GRE: 'GRN',
  I: 'Independence',
  IND: 'Independence',
  IDP: 'Independence',
  INDEPENDENCE: 'Independence',
  NP: null,
  NPA: null,
  NON: null,
  NA: null,
  INC: null,
};

const MAJOR_PARTIES: ReadonlySet<string> = new Set(['DEM', 'REP']);

const BANNER_DATE =
  /\b(?<month>January|February|March|April|May|June|July|August|September|October|November|December)\s+(?<day>\d{1,2}),\s*(?<year>\d{4})\b/iu;

const CANDIDATE_SUFFIX = /^(?<name>.+?)\s*\((?<tag>[^()]+)\)$/u;

const DISTRICT_SUFFIX = /\s*-\s*District\s+0*(?<num>\d{1,3})$/iu;

const ELECTION_PART = /\b(?:General|Primary|Special)\s+Election\b/iu;

const SKIP_NON_VOTE_LABEL = /^(?:blank|void)$/iu;

function fail(message: string): never {
  throw new ResultsFormatError(SOURCE_ID, message);
}

function cellText(value: XlsxValue | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return value ? 'TRUE' : 'FALSE';
}

function cleanSpaces(text: string): string {
  return text
    .replace(/\u00a0/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function isBlankRow(values: readonly XlsxValue[]): boolean {
  return values.every((cell) => cell === null || (typeof cell === 'string' && cell.trim() === ''));
}

function parseVoteCell(value: XlsxValue | undefined): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0) {
      fail('a vote count cell is not a non-negative whole number');
    }
    return value;
  }
  if (typeof value === 'boolean') {
    fail('a vote count cell is not a non-negative whole number');
  }
  const trimmed = value.trim().replaceAll(',', '');
  if (trimmed === '') return 0;
  if (!/^\d{1,12}$/u.test(trimmed)) {
    fail('a vote count cell is not a non-negative whole number');
  }
  return Number(trimmed);
}

function parseOptionalVoteCell(value: XlsxValue | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  return parseVoteCell(value);
}

function normalizePartyCode(tag: string): string | null {
  const upper = cleanSpaces(tag).toUpperCase();
  if (upper === '') return null;
  if (Object.hasOwn(PARTY_CODES, upper)) {
    return PARTY_CODES[upper] ?? null;
  }
  return null;
}

/** Parses a NY SBOE candidate header or row label (`Name (PARTY)`) into normalized name and party. */
export function parseNyCandidateLabel(raw: string): {
  readonly name: string;
  readonly partyText: string | null;
} {
  const collapsed = cleanSpaces(raw).replace(/\s*\/\s*/gu, ' / ');
  const match = CANDIDATE_SUFFIX.exec(collapsed);
  if (match?.groups === undefined) {
    return { name: collapsed, partyText: null };
  }
  const name = cleanSpaces(match.groups['name'] ?? '').replace(/\s*\/\s*/gu, ' / ');
  const tag = match.groups['tag'] ?? '';
  if (name === '') {
    return { name: collapsed, partyText: null };
  }
  return { name, partyText: normalizePartyCode(tag) };
}

/** Parses a NY SBOE worksheet Row-1 banner into contest title, district, election label, date, and magnitude. */
export function parseNyBanner(raw: string): {
  readonly contestName: string;
  readonly districtText: string | null;
  readonly electionLabel: string | null;
  readonly electionDate: string | null;
  readonly magnitude: number;
} {
  const lines = raw
    .split(/\r?\n/u)
    .map((line) => cleanSpaces(line))
    .filter((line) => line !== '');
  const primary = lines[0] ?? '';
  const joined = cleanSpaces(lines.join(' '));
  if (primary === '') {
    fail('a contest worksheet is missing its title banner');
  }
  const dateMatch = BANNER_DATE.exec(joined);
  let electionDate: string | null = null;
  if (dateMatch?.groups !== undefined) {
    const month = MONTHS[(dateMatch.groups['month'] ?? '').toLowerCase()];
    const day = (dateMatch.groups['day'] ?? '').padStart(2, '0');
    const year = dateMatch.groups['year'] ?? '';
    if (month !== undefined && year !== '') {
      electionDate = `${year}-${month}-${day}`;
    }
  }
  const segments = primary
    .split(/\s+-\s+/u)
    .map((part) => cleanSpaces(part))
    .filter((part) => part !== '');
  const electionIdx = segments.findIndex((seg) => ELECTION_PART.test(seg));
  const headingRaw =
    electionIdx > 0 ? segments.slice(0, electionIdx).join(' - ') : (segments[0] ?? primary);
  const electionLabel = electionIdx >= 0 ? segments.slice(electionIdx).join(' - ') : null;

  const districtMatch = DISTRICT_SUFFIX.exec(headingRaw);
  const districtNum = districtMatch?.groups?.['num'];
  const districtText = districtNum !== undefined ? `District ${districtNum}` : null;

  let contestName = headingRaw;
  if (/^Governor\s*\/\s*Lt\.?\s*Governor$/iu.test(contestName)) {
    contestName = 'Governor and Lieutenant Governor';
  } else if (/^Supreme\s+Court\s+Justice\b/iu.test(contestName)) {
    contestName = contestName.replace(
      /^Supreme\s+Court\s+Justice\b/iu,
      'Justice of the Supreme Court',
    );
  }
  const magnitude = parseSeatCountFromTitle(joined) ?? 1;
  return { contestName, districtText, electionLabel, electionDate, magnitude };
}

type FusionCandidate = {
  readonly displayName: string;
  totalVotes: number;
  readonly partyVotes: Map<string, number>;
  readonly partyOrder: string[];
  expectedCandidateTotal: number | null;
};

function chooseFusionParty(entry: FusionCandidate): string | null {
  if (entry.partyOrder.length === 0) return null;
  const majors = entry.partyOrder.filter((p) => MAJOR_PARTIES.has(p));
  const pool = majors.length > 0 ? majors : entry.partyOrder;
  let best = pool[0] ?? null;
  let bestVotes = best === null ? -1 : (entry.partyVotes.get(best) ?? 0);
  for (const party of pool.slice(1)) {
    const votes = entry.partyVotes.get(party) ?? 0;
    if (votes > bestVotes) {
      best = party;
      bestVotes = votes;
    }
  }
  return best;
}

function finalizeFusionCandidates(
  byKey: ReadonlyMap<string, FusionCandidate>,
): ContestTally['candidates'] {
  const candidates: ContestTally['candidates'][number][] = [];
  for (const entry of byKey.values()) {
    if (
      entry.expectedCandidateTotal !== null &&
      entry.totalVotes !== entry.expectedCandidateTotal
    ) {
      fail('candidate fusion vote sums do not match Total Votes by Candidate');
    }
    candidates.push({
      name: entry.displayName,
      partyText: chooseFusionParty(entry),
      votes: entry.totalVotes,
      writeIn: false,
    });
  }
  candidates.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return candidates;
}

function addFusionLine(
  byKey: Map<string, FusionCandidate>,
  label: { readonly name: string; readonly partyText: string | null },
  votes: number,
  expectedCandidateTotal: number | null,
): void {
  const key = label.name.toLowerCase();
  let entry = byKey.get(key);
  if (entry === undefined) {
    entry = {
      displayName: label.name,
      totalVotes: 0,
      partyVotes: new Map<string, number>(),
      partyOrder: [],
      expectedCandidateTotal,
    };
    byKey.set(key, entry);
  } else if (entry.expectedCandidateTotal === null && expectedCandidateTotal !== null) {
    entry.expectedCandidateTotal = expectedCandidateTotal;
  }
  entry.totalVotes += votes;
  if (label.partyText !== null) {
    if (!entry.partyVotes.has(label.partyText)) {
      entry.partyOrder.push(label.partyText);
    }
    entry.partyVotes.set(label.partyText, (entry.partyVotes.get(label.partyText) ?? 0) + votes);
  }
}

function parseStatewideSheet(
  banner: ReturnType<typeof parseNyBanner>,
  headerRow: readonly XlsxValue[],
  bodyRows: readonly (readonly XlsxValue[])[],
): ContestTally {
  const headers = headerRow.map((cell) => cleanSpaces(cellText(cell)));
  const candidateCols: {
    readonly col: number;
    readonly parsed: ReturnType<typeof parseNyCandidateLabel>;
  }[] = [];
  let scatteringCol: number | null = null;

  for (let c = 1; c < headers.length; c += 1) {
    const text = headers[c] ?? '';
    if (text === '') continue;
    const lower = text.toLowerCase();
    if (lower === 'total votes by county') break;
    if (SKIP_NON_VOTE_LABEL.test(text)) continue;
    if (lower === 'scattering') {
      scatteringCol = c;
      continue;
    }
    const parsed = parseNyCandidateLabel(text);
    if (parsed.name === '') {
      fail('a statewide sheet column is missing its candidate header');
    }
    candidateCols.push({ col: c, parsed });
  }
  if (candidateCols.length === 0) {
    fail('a statewide sheet has no candidate columns');
  }

  const colSums = new Map<number, number>(candidateCols.map(({ col }) => [col, 0]));
  let scatteringSum = 0;
  let countyRowCount = 0;
  let expectedByParty: readonly XlsxValue[] | null = null;
  let expectedByCandidate: readonly XlsxValue[] | null = null;

  for (const row of bodyRows) {
    if (isBlankRow(row)) continue;
    const label = cleanSpaces(cellText(row[0]));
    const lower = label.toLowerCase();
    if (lower === 'total votes by party') {
      expectedByParty = row;
      continue;
    }
    if (lower === 'total votes by candidate') {
      expectedByCandidate = row;
      continue;
    }
    if (expectedByParty !== null || expectedByCandidate !== null) continue;
    if (label === '') continue;
    countyRowCount += 1;
    for (const { col } of candidateCols) {
      colSums.set(col, (colSums.get(col) ?? 0) + parseVoteCell(row[col]));
    }
    if (scatteringCol !== null) {
      scatteringSum += parseVoteCell(row[scatteringCol]);
    }
  }

  if (countyRowCount === 0 || expectedByParty === null) {
    fail('a statewide sheet is missing county rows or Total Votes by Party');
  }

  for (const { col } of candidateCols) {
    const expected = parseVoteCell(expectedByParty[col]);
    const actual = colSums.get(col) ?? 0;
    if (actual !== expected) {
      fail('statewide candidate vote sums do not match Total Votes by Party');
    }
  }
  if (scatteringCol !== null) {
    const expectedScattering = parseVoteCell(expectedByParty[scatteringCol]);
    if (scatteringSum !== expectedScattering) {
      fail('statewide scattering sum does not match Total Votes by Party');
    }
  }

  const byCandidate = new Map<string, FusionCandidate>();
  for (const { col, parsed } of candidateCols) {
    const votes = colSums.get(col) ?? 0;
    const expectedCandTotal =
      expectedByCandidate === null ? null : parseOptionalVoteCell(expectedByCandidate[col]);
    addFusionLine(byCandidate, parsed, votes, expectedCandTotal);
  }

  return {
    contestName: banner.contestName,
    jurisdictionText: null,
    districtText: banner.districtText,
    partyText: null,
    electionLabel: banner.electionLabel,
    magnitude: banner.magnitude,
    candidates: finalizeFusionCandidates(byCandidate),
    writeInTotal: scatteringSum,
  };
}

function parseDistrictSheet(
  banner: ReturnType<typeof parseNyBanner>,
  headerRow: readonly XlsxValue[],
  bodyRows: readonly (readonly XlsxValue[])[],
): ContestTally {
  const headers = headerRow.map((cell) => cleanSpaces(cellText(cell)));
  const partyTotalCol = headers.findIndex((h) => h.toLowerCase() === 'total votes by party');
  const candidateTotalCol = headers.findIndex(
    (h) => h.toLowerCase() === 'total votes by candidate',
  );
  if (partyTotalCol <= 1) {
    fail('a district sheet is missing county columns or Total Votes by Party');
  }

  const countyCols: number[] = [];
  for (let c = 1; c < partyTotalCol; c += 1) {
    if ((headers[c] ?? '') !== '') {
      countyCols.push(c);
    }
  }
  if (countyCols.length === 0) {
    fail('a district sheet has no county vote columns');
  }

  const byCandidate = new Map<string, FusionCandidate>();
  let writeInTotal = 0;
  let sawCountyTotalRow = false;

  for (const row of bodyRows) {
    if (isBlankRow(row)) continue;
    const label = cleanSpaces(cellText(row[0]));
    if (label === '') continue;
    const lower = label.toLowerCase();
    if (lower === 'total votes by county') {
      sawCountyTotalRow = true;
      break;
    }
    if (SKIP_NON_VOTE_LABEL.test(label)) continue;

    let rowSum = 0;
    for (const c of countyCols) {
      rowSum += parseVoteCell(row[c]);
    }
    const expectedPartyTotal = parseVoteCell(row[partyTotalCol]);
    if (rowSum !== expectedPartyTotal) {
      fail('district row vote sums do not match Total Votes by Party');
    }

    if (lower === 'scattering') {
      writeInTotal += rowSum;
      continue;
    }

    const parsed = parseNyCandidateLabel(label);
    if (parsed.name === '') {
      fail('a district row has an empty candidate name');
    }
    const expectedCandTotal =
      candidateTotalCol >= 0 ? parseOptionalVoteCell(row[candidateTotalCol]) : null;
    addFusionLine(byCandidate, parsed, rowSum, expectedCandTotal);
  }

  if (!sawCountyTotalRow || byCandidate.size === 0) {
    fail('a district sheet is incomplete');
  }

  return {
    contestName: banner.contestName,
    jurisdictionText: null,
    districtText: banner.districtText,
    partyText: null,
    electionLabel: banner.electionLabel,
    magnitude: banner.magnitude,
    candidates: finalizeFusionCandidates(byCandidate),
    writeInTotal,
  };
}

function finalizeSheet(
  sheetName: string,
  rows: readonly (readonly XlsxValue[])[],
  date: string | undefined,
): ContestTally | null {
  if (sheetName.trim().toLowerCase() === 'revision history') {
    return null;
  }
  const nonBlank = rows.filter((row) => !isBlankRow(row));
  if (nonBlank.length < 3) {
    fail(`worksheet ${sheetName} does not match a New York certified results layout`);
  }
  const bannerRow = nonBlank[0];
  const headerRow = nonBlank[1];
  if (bannerRow === undefined || headerRow === undefined) {
    fail(`worksheet ${sheetName} is missing its banner or header row`);
  }
  const banner = parseNyBanner(cellText(bannerRow[0]));
  if (
    date !== undefined &&
    /^\d{4}-\d{2}-\d{2}$/u.test(date) &&
    banner.electionDate !== null &&
    banner.electionDate !== date
  ) {
    fail('the workbook date does not match the election date');
  }
  const firstHeader = cleanSpaces(cellText(headerRow[0])).toLowerCase();
  const bodyRows = nonBlank.slice(2);
  if (firstHeader === 'county') {
    return parseStatewideSheet(banner, headerRow, bodyRows);
  }
  if (firstHeader === 'candidate name (party)') {
    return parseDistrictSheet(banner, headerRow, bodyRows);
  }
  fail(`worksheet ${sheetName} has an unrecognized header layout`);
}

/**
 * Parses a certified New York State Board of Elections XLSX workbook into contest tallies.
 * Handles statewide county-row sheets (`Governor`, `Comptroller`, `Attorney General`) and
 * district candidate-row sheets (`CD`, `SD`, `AD`, `JD`), summing fusion party lines per
 * candidate and verifying every county sum against the workbook's Total Votes columns.
 */
export async function parseNyWorkbook(
  raw: Uint8Array,
  date?: string,
): Promise<readonly ContestTally[]> {
  if (raw.length < 4 || raw[0] !== ZIP_SIGNATURE[0] || raw[1] !== ZIP_SIGNATURE[1]) {
    fail('the export is not an XLSX workbook');
  }

  const tallies: ContestTally[] = [];
  let currentSheet: string | null = null;
  let currentRows: (readonly XlsxValue[])[] = [];

  try {
    for await (const row of readXlsxSheets(Readable.from([Buffer.from(raw)]), {})) {
      if (currentSheet !== null && row.sheet !== currentSheet) {
        const tally = finalizeSheet(currentSheet, currentRows, date);
        if (tally !== null) tallies.push(tally);
        currentRows = [];
      }
      currentSheet = row.sheet;
      currentRows.push(row.values);
    }
    if (currentSheet !== null) {
      const tally = finalizeSheet(currentSheet, currentRows, date);
      if (tally !== null) tallies.push(tally);
    }
  } catch (error) {
    if (error instanceof ResultsFormatError) throw error;
    if (error instanceof XlsxFormatError) {
      fail('the export is not a readable XLSX workbook');
    }
    fail('the export could not be read as an XLSX workbook');
  }

  if (tallies.length === 0) {
    fail('the workbook contains no New York election contests');
  }
  return sortTallies(tallies);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'NY',
  // The host challenged the fetcher (D-087): no request is made.
  status: 'robots',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 2,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return parseNyWorkbook(raw, date);
  },
};
