// Ohio Secretary of State official canvass results parser (`oh-sos-results`).
// The host challenges automated requests, so this source remains offline (`robots`) and reads
// saved official XLSX workbooks from storage without making network requests.
import { Readable } from 'node:stream';
import { XlsxFormatError, readXlsxSheets } from '../../lib/xlsx.ts';
import type { XlsxValue } from '../../lib/xlsx.ts';
import { ContestAccumulator, parseSeatCountFromTitle, sortTallies } from './read.ts';
import {
  OH_NO_CANDIDATE_USER_LABEL,
  OH_RC_3511_16_KNOWN_COUNTY_NOTICES,
  OH_RC_3511_16_WATCH_SCHEDULE,
  loadOhNoCandidatesFile,
  ohNoCandidateProvenance,
  ohVillageDiscoveryPriorityList,
} from './oh-no-candidates.ts';
import type { OhNoCandidateSeatProvenance, OhVillageDiscoveryTarget } from './oh-no-candidates.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['oh-sos-results'] as const;

const SOURCE_ID = 'oh-sos-results';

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
  L: 'LIB',
  LIB: 'LIB',
  G: 'GRN',
  GRN: 'GRN',
  GRE: 'GRN',
  I: 'IND',
  IND: 'IND',
  '-': null,
  NP: null,
  NPA: null,
  NON: null,
};

/** Ballot-question choices that do not represent candidate contests. */
const QUESTION_CHOICE = /^(?:yes|no|for|against)$/iu;

/** Lines in the sheet banner that carry footnotes rather than the election title. */
const BANNER_FOOTNOTE =
  /^(?:\*|all\s+(?:judge|member)\b|precinct-level\s+data\s+is\s+not\s+available)/iu;

const BANNER_DATE =
  /\b(?<month>January|February|March|April|May|June|July|August|September|October|November|December)\s+(?<day>\d{1,2}),\s*(?<year>\d{4})\b/iu;

const CANDIDATE_SUFFIX = /^(?<name>.+?)\s*\((?<tag>[^()]+)\)\*?$/u;

const COUNTY_SUFFIX = /\s+-\s+(?<county>[A-Za-z][A-Za-z.' ]+?\s+County)$/iu;

const DISTRICT_SUFFIX = /\s+-\s+(?<district>District\s+\d{1,3})$/iu;

const COUNCIL_DISTRICT = /\bCounty\s+Council\s+(?<district>District\s+\d{1,2}|At-Large)\b/iu;

const UNDATED_AT_LARGE = /\bAt-Large\b/iu;
const SINGLE_SEAT_TERM_NOTE = /\b(?:Term\s+Commencing|Unexpired\s+Term|Full\s+Term)\b/iu;

function ohContestMagnitude(contestName: string): number | null {
  const explicit = parseSeatCountFromTitle(contestName);
  if (explicit !== null) return explicit;
  if (UNDATED_AT_LARGE.test(contestName) && !SINGLE_SEAT_TERM_NOTE.test(contestName)) {
    return null;
  }
  return 1;
}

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
  return text.replace(/\s+/gu, ' ').trim();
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

/** Extracts the election title and ISO date (when present) from the sheet's banner cell. */
function parseBanner(raw: string): {
  readonly electionLabel: string | null;
  readonly electionDate: string | null;
} {
  const lines = raw
    .split(/\r?\n/u)
    .map((line) => cleanSpaces(line))
    .filter((line) => line !== '');
  const titleLines: string[] = [];
  for (const line of lines) {
    if (BANNER_FOOTNOTE.test(line)) break;
    titleLines.push(line);
  }
  const joined = cleanSpaces(titleLines.join(' '));
  if (joined === '') return { electionLabel: null, electionDate: null };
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
  return { electionLabel: joined, electionDate };
}

/** Parses an Ohio SOS candidate column header into name, party code, and write-in flag. */
export function parseOhCandidateLabel(raw: string): {
  readonly name: string;
  readonly partyText: string | null;
  readonly writeIn: boolean;
} {
  const cleaned = cleanSpaces(raw);
  const match = CANDIDATE_SUFFIX.exec(cleaned);
  if (match?.groups === undefined) {
    return { name: cleaned, partyText: null, writeIn: false };
  }
  const name = cleanSpaces(match.groups['name'] ?? '');
  const tag = cleanSpaces(match.groups['tag'] ?? '').toUpperCase();
  if (name === '') {
    return { name: cleaned, partyText: null, writeIn: false };
  }
  if (tag === 'WI' || tag === 'WRITE-IN') {
    return { name, partyText: null, writeIn: true };
  }
  if (Object.hasOwn(PARTY_CODES, tag)) {
    return { name, partyText: PARTY_CODES[tag] ?? null, writeIn: false };
  }
  if (/^[A-Z]{2,6}$/u.test(tag)) {
    return { name, partyText: tag, writeIn: false };
  }
  return { name: cleaned, partyText: null, writeIn: false };
}

/** Parses an Ohio SOS Row-1 contest heading into normalized name, district, and county. */
export function parseOhContestHeading(raw: string): {
  readonly contestName: string;
  readonly districtText: string | null;
  readonly countyText: string | null;
} {
  const lines = raw
    .split(/\r?\n/u)
    .map((line) => cleanSpaces(line))
    .filter((line) => line !== '');
  const primary = lines[0] ?? '';
  const contestName = cleanSpaces(lines.join(' '));
  const countyMatch = COUNTY_SUFFIX.exec(primary);
  const countyText = countyMatch?.groups?.['county']
    ? cleanSpaces(countyMatch.groups['county'])
    : null;
  const withoutCounty = countyMatch ? primary.slice(0, countyMatch.index).trim() : primary;
  const districtMatch = DISTRICT_SUFFIX.exec(withoutCounty) ?? COUNCIL_DISTRICT.exec(withoutCounty);
  let districtText: string | null = null;
  const rawDistrict = districtMatch?.groups?.['district'];
  if (rawDistrict !== undefined) {
    const numMatch = /^District\s+0*(\d{1,3})$/iu.exec(rawDistrict);
    const num = numMatch?.[1];
    districtText = num !== undefined ? `District ${num}` : cleanSpaces(rawDistrict);
  }
  return { contestName, districtText, countyText };
}

function formatCountyPlace(county: string): string {
  const cleaned = cleanSpaces(county);
  return /\bcounty$/iu.test(cleaned) ? cleaned : `${cleaned} County`;
}

/** Recognizes official Ohio SOS non-candidate report sheets (local issues, absentee, provisional, audit). */
function isKnownAuxiliaryHeader(header: readonly string[]): boolean {
  const folded = header.map((cell) => cleanSpaces(cell).toLowerCase());
  // Local Questions and Issues Summary
  if (
    folded[0] === 'county' &&
    folded[1] === 'region' &&
    folded[2] === 'media market' &&
    folded[3] === 'subdivision type' &&
    folded[4] === 'subdivision name' &&
    folded[5] === 'question type'
  ) {
    return true;
  }
  // Absentee Ballot Report
  if (
    folded[0] === 'county' &&
    (folded[1] ?? '').startsWith('total number of absentee ballots cast') &&
    (folded[2] ?? '').startsWith('total number of absentee ballots counted')
  ) {
    return true;
  }
  // Provisional Ballot Report
  if (folded[0] === 'county name' && folded[1] === 'total provisional ballots counted') {
    return true;
  }
  // Post-Election Audit Totals
  if (
    folded[0] === 'county' &&
    folded[1] === 'type of audit' &&
    folded[2] === 'total votes cast in the election' &&
    folded[3] === 'total ballots audited'
  ) {
    return true;
  }
  return false;
}

type ContestSpan = {
  readonly heading: string;
  readonly startCol: number;
  readonly endCol: number;
  readonly counties: Set<string>;
};

type CanvassState = {
  readonly electionLabel: string | null;
  readonly firstContestCol: number;
  readonly maxCol: number;
  readonly spans: readonly ContestSpan[];
  readonly candidateLabels: readonly string[];
  expectedTotals: number[] | null;
  sawPercentage: boolean;
  readonly actualTotals: number[];
  dataRowCount: number;
};

function isBlankRow(values: readonly XlsxValue[]): boolean {
  return values.every((cell) => cell === null || (typeof cell === 'string' && cell.trim() === ''));
}

function initCanvass(
  bannerRow: readonly XlsxValue[],
  headerRow: readonly XlsxValue[],
  date: string | undefined,
): CanvassState | 'turnout_only' {
  const banner = parseBanner(cellText(bannerRow[0]));
  if (
    date !== undefined &&
    /^\d{4}-\d{2}-\d{2}$/u.test(date) &&
    banner.electionDate !== null &&
    banner.electionDate !== date
  ) {
    fail('the workbook date does not match the election date');
  }
  const headerTexts = headerRow.map((cell) => cleanSpaces(cellText(cell)));
  const turnoutCol = headerTexts.findIndex((h) => h.toLowerCase() === 'official voter turnout');
  if (turnoutCol === -1) {
    const hasRegistered = headerTexts.some((h) => h.toLowerCase() === 'registered voters');
    const hasBallots = headerTexts.some((h) =>
      ['total ballots cast', 'ballots counted'].includes(h.toLowerCase()),
    );
    if (hasRegistered && hasBallots) {
      return 'turnout_only';
    }
    fail('the canvass header is missing the Official Voter Turnout column');
  }
  const firstContestCol = turnoutCol + 1;
  let maxCol = headerTexts.length - 1;
  while (maxCol >= firstContestCol && (headerTexts[maxCol] ?? '') === '') {
    maxCol -= 1;
  }
  if (maxCol < firstContestCol) {
    return 'turnout_only';
  }
  const contestStarts: { col: number; heading: string }[] = [];
  for (let c = firstContestCol; c <= maxCol; c += 1) {
    const label = headerTexts[c] ?? '';
    if (label === '') {
      fail('a contest column is missing its candidate header');
    }
    const heading = cellText(bannerRow[c]).trim();
    if (heading !== '') {
      contestStarts.push({ col: c, heading });
    }
  }
  if (contestStarts.length === 0 || contestStarts[0]?.col !== firstContestCol) {
    fail('the canvass sheet is missing a contest heading on its first result column');
  }
  const spans: ContestSpan[] = contestStarts.map((entry, idx) => {
    const next = contestStarts[idx + 1];
    return {
      heading: entry.heading,
      startCol: entry.col,
      endCol: next === undefined ? maxCol : next.col - 1,
      counties: new Set<string>(),
    };
  });
  const count = maxCol - firstContestCol + 1;
  return {
    electionLabel: banner.electionLabel,
    firstContestCol,
    maxCol,
    spans,
    candidateLabels: headerTexts.slice(firstContestCol, maxCol + 1),
    expectedTotals: null,
    sawPercentage: false,
    actualTotals: new Array<number>(count).fill(0),
    dataRowCount: 0,
  };
}

function finalizeCanvass(state: CanvassState): readonly ContestTally[] {
  if (state.expectedTotals === null || !state.sawPercentage || state.dataRowCount === 0) {
    fail('the canvass sheet is incomplete');
  }
  for (let i = 0; i < state.actualTotals.length; i += 1) {
    if (state.actualTotals[i] !== state.expectedTotals[i]) {
      fail('candidate vote sums do not match the Total row');
    }
  }
  const isPrimary = state.electionLabel !== null && /\bprimary\b/iu.test(state.electionLabel);
  const parsedCandidates = state.candidateLabels.map((label) => parseOhCandidateLabel(label));
  // If every non-write-in candidate in a primary sheet belongs to one party, that party identifies
  // the primary ballot even for a write-in-only contest.
  const sheetParties = new Set(
    parsedCandidates
      .filter((c) => !c.writeIn && c.partyText !== null)
      .map((c) => c.partyText as string),
  );
  const sheetPrimaryParty =
    isPrimary && sheetParties.size === 1 ? ([...sheetParties][0] ?? null) : null;

  const tallies: ContestTally[] = [];
  for (const span of state.spans) {
    const spanCandidates: {
      readonly parsed: ReturnType<typeof parseOhCandidateLabel>;
      readonly votes: number;
    }[] = [];
    for (let c = span.startCol; c <= span.endCol; c += 1) {
      const idx = c - state.firstContestCol;
      const parsed = parsedCandidates[idx];
      if (parsed === undefined) continue;
      spanCandidates.push({ parsed, votes: state.actualTotals[idx] ?? 0 });
    }
    if (
      spanCandidates.length > 0 &&
      spanCandidates.every((entry) => QUESTION_CHOICE.test(entry.parsed.name))
    ) {
      continue;
    }
    const { contestName, districtText, countyText } = parseOhContestHeading(span.heading);
    if (contestName === '') {
      fail('a contest has an empty heading');
    }
    let contestParty: string | null = null;
    if (isPrimary) {
      const spanParties = new Set(
        spanCandidates
          .filter((entry) => !entry.parsed.writeIn && entry.parsed.partyText !== null)
          .map((entry) => entry.parsed.partyText as string),
      );
      contestParty = spanParties.size === 1 ? ([...spanParties][0] ?? null) : sheetPrimaryParty;
    }
    const contest = new ContestAccumulator(contestName, {
      districtText,
      partyText: contestParty,
      electionLabel: state.electionLabel,
    });
    const magnitude = ohContestMagnitude(contestName);
    for (const { parsed, votes } of spanCandidates) {
      contest.add({
        choice: parsed.name,
        namedWriteIn: parsed.writeIn ? parsed.name : null,
        partyText: parsed.partyText,
        votes,
        place: null,
        magnitude,
      });
    }
    const [onlyCounty] = span.counties;
    const jurisdictionText =
      countyText ??
      (span.counties.size === 1 && onlyCounty !== undefined ? formatCountyPlace(onlyCounty) : null);
    tallies.push(contest.tally(SOURCE_ID, jurisdictionText));
  }
  return sortTallies(tallies);
}

/**
 * Parses an official Ohio Secretary of State XLSX workbook into contest tallies.
 * Supports statewide, county, and precinct-level general, primary, and special official canvass
 * workbooks, and recognizes auxiliary official reports (turnout, issues, absentee, provisional,
 * post-election audit) as empty candidate-tally sets. Any unrecognized layout throws
 * `ResultsFormatError`.
 */
export async function parseOhWorkbook(
  raw: Uint8Array,
  date?: string,
): Promise<readonly ContestTally[]> {
  if (raw.length < 4 || raw[0] !== ZIP_SIGNATURE[0] || raw[1] !== ZIP_SIGNATURE[1]) {
    fail('the export is not an XLSX workbook');
  }
  let targetSheet: string | null = null;
  let mode: 'detecting' | 'canvass' | 'auxiliary' = 'detecting';
  let canvass: CanvassState | null = null;
  const preamble: (readonly XlsxValue[])[] = [];

  try {
    for await (const row of readXlsxSheets(Readable.from([Buffer.from(raw)]), {})) {
      if (row.sheet === 'Contents') continue;
      if (targetSheet === null) {
        targetSheet = row.sheet;
      } else if (row.sheet !== targetSheet) {
        // Every Ohio race workbook puts all contests on `Master` right after `Contents`; the
        // remaining category tabs repeat subsets of `Master` and are not re-read.
        break;
      }
      if (isBlankRow(row.values)) continue;

      if (mode === 'detecting') {
        const firstCell = cleanSpaces(cellText(row.values[0])).toLowerCase();
        if (firstCell === 'county name') {
          const texts = row.values.map((cell) => cleanSpaces(cellText(cell)));
          if (isKnownAuxiliaryHeader(texts)) {
            mode = 'auxiliary';
            break;
          }
          const bannerRow = preamble.at(-1);
          if (bannerRow === undefined) {
            fail('the canvass sheet has no banner row above County Name');
          }
          const init = initCanvass(bannerRow, row.values, date);
          if (init === 'turnout_only') {
            mode = 'auxiliary';
            break;
          }
          canvass = init;
          mode = 'canvass';
          continue;
        }
        if (preamble.length === 0) {
          const texts = row.values.map((cell) => cleanSpaces(cellText(cell)));
          if (isKnownAuxiliaryHeader(texts)) {
            mode = 'auxiliary';
            break;
          }
        }
        preamble.push(row.values);
        if (preamble.length > 5) {
          fail('the workbook does not match an Ohio Secretary of State results layout');
        }
        continue;
      }

      if (canvass === null) continue;
      const col0 = cleanSpaces(cellText(row.values[0]));
      const col0Lower = col0.toLowerCase();

      if (canvass.expectedTotals === null) {
        if (col0Lower !== 'total') {
          fail('the canvass sheet is missing its Total row');
        }
        const totals: number[] = [];
        for (let c = canvass.firstContestCol; c <= canvass.maxCol; c += 1) {
          totals.push(parseVoteCell(row.values[c]));
        }
        canvass.expectedTotals = totals;
        continue;
      }

      if (!canvass.sawPercentage) {
        if (col0Lower !== 'percentage') {
          fail('the canvass sheet is missing its Percentage row');
        }
        canvass.sawPercentage = true;
        continue;
      }

      if (col0 === '') {
        fail('a data row is missing its county name');
      }
      canvass.dataRowCount += 1;
      for (const span of canvass.spans) {
        let spanPositive = false;
        for (let c = span.startCol; c <= span.endCol; c += 1) {
          const votes = parseVoteCell(row.values[c]);
          if (votes > 0) {
            canvass.actualTotals[c - canvass.firstContestCol] =
              (canvass.actualTotals[c - canvass.firstContestCol] ?? 0) + votes;
            spanPositive = true;
          }
        }
        if (spanPositive) {
          span.counties.add(col0);
        }
      }
    }
  } catch (error) {
    if (error instanceof ResultsFormatError) throw error;
    if (error instanceof XlsxFormatError) {
      fail('the export is not a readable XLSX workbook');
    }
    fail('the export could not be read as an XLSX workbook');
  }

  if (mode === 'auxiliary') {
    return [];
  }
  if (mode !== 'canvass' || canvass === null) {
    fail('the workbook does not match an Ohio Secretary of State results layout');
  }
  return finalizeCanvass(canvass);
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'OH',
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
    return parseOhWorkbook(raw, date);
  },
};

export {
  OH_NO_CANDIDATE_USER_LABEL,
  OH_RC_3511_16_KNOWN_COUNTY_NOTICES,
  OH_RC_3511_16_WATCH_SCHEDULE,
};

/**
 * Looks up certified `"no candidate ran"` ballot provenance for an Ohio municipal seat from
 * `data/results/oh-no-candidates-filed.yaml` without ever asserting that the seat is vacant.
 */
export async function resolveOhNoCandidateProvenance(
  unitKey: string,
  officeTypeId: 'city-council' | 'mayor',
  root?: string,
): Promise<OhNoCandidateSeatProvenance | null> {
  const file = await loadOhNoCandidatesFile(root);
  return ohNoCandidateProvenance(file, unitKey, officeTypeId);
}

/**
 * Returns Ohio municipalities with certified no-candidate-filed seats ordered for official
 * village website and minutes discovery (small villages under 500 population first).
 */
export async function listOhNoCandidateDiscoveryTargets(
  root?: string,
): Promise<readonly OhVillageDiscoveryTarget[]> {
  const file = await loadOhNoCandidatesFile(root);
  return ohVillageDiscoveryPriorityList(file);
}
