// Florida Division of Elections elected candidate list and circuit judge reader (`fl-dos-elected`).
//
// Posts the Candidate Tracking System extract endpoint:
// `https://dos.elections.myflorida.com/candidates/extractCanList.asp`
// (`elecID=<YYYYMMDD-GEN>`, `office=All`, `status=ELE`, `cantype=ALL`, tab-delimited TSV).
//
// Covers both:
// 1. The 2026 general election elected candidate reference list (legislature, Congress, cabinet,
//    circuit judges, and local rows ONLY where an explicit jurisdiction county code is populated).
// 2. Circuit judges (`OfficeCode = CTJ`) elected across 2022, 2024, and 2026 (including unopposed
//    winners), keyed by circuit (`Juris1num`) and group (`Juris2num`), with newest vote winning
//    and 2026 winners taking office on `2027-01-05` (first Tuesday after first Monday in January).
//
// Strict safety invariants:
// - Marks every record explicitly as `"elected per the state list"` (`certified: false`), never
//   as a certified canvass certificate.
// - Drops address, phone, email, voter ID, residence county, and treasurer columns strictly in
//   memory; never stores any contact information for any candidate or judge.
// - Emits local rows ONLY when an explicit jurisdiction county code column is populated (never
//   reuses the candidate's personal mailing-address `County` column as a district/jurisdiction).
import { looksPersonal } from '@citizenrun/shared';
import { firstWeekdayOnOrAfter } from '@citizenrun/rules';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  FL_ELECTIONS_COLUMNS,
  FL_ELECTIONS_PERSONAL_COLUMNS,
  flElection,
  flLastName,
  flOfficeText,
} from '../../filings/adapters/fl-elections/adapter.ts';
import { flParty } from '../../filings/adapters/fl-elections/status-map.ts';
import { cleanRows, countsOf, directoryRow, holderName, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-dos-elected'] as const;

export const FL_EXTRACT_CAN_LIST_URL =
  'https://dos.elections.myflorida.com/candidates/extractCanList.asp';

export const FL_CIRCUIT_JUDGE_ELECTIONS = ['20221108-GEN', '20241105-GEN', '20261103-GEN'] as const;

export const FL_2026_ELECTED_ELECTION_ID = '20261103-GEN';

export const FL_DOS_ELECTED: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Division of Elections Elected Candidate Reference List',
  publisher: 'Florida Division of Elections',
  url: FL_EXTRACT_CAN_LIST_URL,
  hosts: ['dos.elections.myflorida.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dos.fl.gov/copyright/',
    sentence:
      'Public official Florida Division of Elections candidate extract list; civic reference use dropping all personal contact columns strictly in memory.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd', 'selection'],
  notes:
    'Posts extractCanList.asp (office=All, status=ELE, cantype=ALL) for 2022, 2024, and 2026 general elections. Marks records explicitly as elected per the state list (not certified), drops all address/phone/email/voter-ID columns strictly in memory, emits local rows only when a jurisdiction county code is populated, and extracts circuit judges by circuit and group.',
};

const MAX_TSV_BYTES = 20 * 1024 * 1024;
const BOM = String.fromCharCode(0xfeff);

/** Federal, state, and multicounty office codes whose jurisdiction is defined by statute/district rather than a local county code. */
const STATE_AND_MULTICOUNTY_CODES: ReadonlySet<string> = new Set([
  'USS',
  'USR',
  'GOV',
  'LTG',
  'ATG',
  'CFO',
  'AGR',
  'STS',
  'STR',
  'SCJ',
  'DCA',
  'CTJ',
  'STA',
  'PUB',
]);

/** Personal/PII column headers that are unconditionally discarded in memory and never read into output. */
const DROPPED_PERSONAL_HEADERS: ReadonlySet<string> = new Set([
  ...FL_ELECTIONS_PERSONAL_COLUMNS.map((c) => c.toLowerCase()),
  'suppressaddress',
  'address',
  'address1',
  'address2',
  'mailingaddr1',
  'mailingaddr2',
  'homeaddress',
  'telephone',
  'fax',
  'emailaddress',
  'e-mail',
  'county', // Mailing/residence address county — never a local district or jurisdiction
]);

/** Explicit local jurisdiction county-code header names accepted for local rows (never the address `County` column). */
const LOCAL_COUNTY_CODE_HEADERS: ReadonlySet<string> = new Set([
  'countycode',
  'juriscountycode',
  'juriscounty',
  'countyjuriscode',
  'county_code',
]);

/** Florida 3-letter county codes to canonical county names (Division of Elections standard). */
export const FL_COUNTY_CODE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  ALA: 'Alachua County',
  BAK: 'Baker County',
  BAY: 'Bay County',
  BRA: 'Bradford County',
  BRE: 'Brevard County',
  BRO: 'Broward County',
  CAL: 'Calhoun County',
  CHA: 'Charlotte County',
  CIT: 'Citrus County',
  CLA: 'Clay County',
  CLL: 'Collier County',
  CLM: 'Columbia County',
  DAD: 'Miami-Dade County',
  DES: 'DeSoto County',
  DIX: 'Dixie County',
  DUV: 'Duval County',
  ESC: 'Escambia County',
  FLA: 'Flagler County',
  FRA: 'Franklin County',
  GAD: 'Gadsden County',
  GIL: 'Gilchrist County',
  GLA: 'Glades County',
  GUL: 'Gulf County',
  HAM: 'Hamilton County',
  HAR: 'Hardee County',
  HEN: 'Hendry County',
  HER: 'Hernando County',
  HIG: 'Highlands County',
  HIL: 'Hillsborough County',
  HOL: 'Holmes County',
  IND: 'Indian River County',
  JAC: 'Jackson County',
  JEF: 'Jefferson County',
  LAF: 'Lafayette County',
  LAK: 'Lake County',
  LEE: 'Lee County',
  LEO: 'Leon County',
  LEV: 'Levy County',
  LIB: 'Liberty County',
  MAD: 'Madison County',
  MAN: 'Manatee County',
  MRN: 'Marion County',
  MRT: 'Martin County',
  MON: 'Monroe County',
  NAS: 'Nassau County',
  OKA: 'Okaloosa County',
  OKE: 'Okeechobee County',
  ORA: 'Orange County',
  OSC: 'Osceola County',
  PAL: 'Palm Beach County',
  PAS: 'Pasco County',
  PIN: 'Pinellas County',
  POL: 'Polk County',
  PUT: 'Putnam County',
  SAN: 'Santa Rosa County',
  SAR: 'Sarasota County',
  SEM: 'Seminole County',
  STJ: 'St. Johns County',
  STL: 'St. Lucie County',
  SUM: 'Sumter County',
  SUW: 'Suwannee County',
  TAY: 'Taylor County',
  UNI: 'Union County',
  VOL: 'Volusia County',
  WAK: 'Wakulla County',
  WAL: 'Walton County',
  WAS: 'Washington County',
});

export type FlElectedStatusBasis = 'elected per the state list';

export type FlElectedRow = {
  readonly electionId: string;
  readonly electionDate: string;
  readonly electionYear: number;
  readonly officeCode: string;
  readonly officeDesc: string;
  readonly officeText: string;
  readonly juris1: string | null;
  readonly juris2: string | null;
  readonly countyCode: string | null;
  readonly countyName: string | null;
  readonly isLocal: boolean;
  readonly candidateName: string;
  readonly party: string | null;
  readonly statusDesc: string;
  /** Always explicitly marked as `"elected per the state list"`, never certified. */
  readonly statusLabel: FlElectedStatusBasis;
  /** Always `false`: this reference list is not a certified canvass certificate. */
  readonly certified: false;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type FlCircuitJudgeSeat = {
  readonly circuit: number;
  readonly group: number;
  readonly officeTitle: string;
  readonly seatLabel: string;
  readonly holderName: string;
  readonly lastElectionDate: string;
  readonly lastVoteYear: number;
  readonly nextVoteYear: number;
  readonly termStart: string;
  readonly termEnd: string;
  readonly status: 'seated' | 'elect';
  readonly takesOfficeOn: string | null;
  readonly statusLabel: FlElectedStatusBasis;
  readonly certified: false;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type ParsedFlExtractCanList = {
  readonly rows: readonly FlElectedRow[];
  readonly skippedNonElected: number;
  readonly skippedLocalWithoutCountyCode: number;
  readonly strippedPersonalColumns: number;
};

const CONTACT_RE =
  /(?:\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b|(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|\bP\.?\s*O\.?\s*Box\s+\d+\b)/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Builds the `application/x-www-form-urlencoded` POST body for Florida's `extractCanList.asp`.
 * Defaults to `office=All`, `status=ELE`, `cantype=ALL`.
 */
export function flExtractCanListFormBody(
  electionId: string,
  opts?: { readonly status?: 'ELE' | 'All'; readonly cantype?: 'ALL' | 'STA' },
): string {
  return new URLSearchParams({
    elecID: electionId,
    office: 'All',
    status: opts?.status ?? 'ELE',
    cantype: opts?.cantype ?? 'ALL',
  }).toString();
}

/**
 * Computes Florida's statutory judicial term start (first Tuesday after the first Monday in
 * January next after the election: Art. V, § 10, Fla. Const. / § 105.051, F.S.) and six-year
 * term end.
 * - 2022 -> start `2023-01-03`, end `2029-01-02`
 * - 2024 -> start `2025-01-07`, end `2031-01-07`
 * - 2026 -> start `2027-01-05`, end `2033-01-04`
 */
export function flCircuitJudgeTermDates(electionYear: number): {
  readonly termStart: string;
  readonly termEnd: string;
  readonly nextVoteYear: number;
} {
  // First Tuesday on or after January 2 is always the first Tuesday after the first Monday in January.
  return {
    termStart: firstWeekdayOnOrAfter(`${String(electionYear + 1)}-01-02`, 2),
    termEnd: firstWeekdayOnOrAfter(`${String(electionYear + 7)}-01-02`, 2),
    nextVoteYear: electionYear + 6,
  };
}

function numberOrNull(raw: string): string | null {
  const cleaned = raw.trim();
  if (cleaned === '') return null;
  return /^\d+$/u.test(cleaned) ? String(Number(cleaned)) : cleaned;
}

function isElectedStatus(statusCode: string, statusDesc: string): boolean {
  return statusCode.trim().toUpperCase() === 'ELE' || statusDesc.trim().toLowerCase() === 'elected';
}

/**
 * Pure parser for Florida's `extractCanList.asp` tab-delimited TSV response.
 *
 * - Drops all personal columns (`VoterID`, `Addr1`, `Addr2`, `City`, `State`, `Zip`, address
 *   `County`, `Phone`, `Email`, `SuppressAddress`, treasurer columns) strictly in memory.
 * - Retains only rows marked `Elected` (`StatusCode === 'ELE'` or `StatusDesc === 'Elected'`).
 * - Marks every output row explicitly as `"elected per the state list"` (`certified: false`).
 * - Emits local rows ONLY when an explicit jurisdiction county code column is populated.
 */
export function parseFlExtractCanListTsv(
  raw: string | Uint8Array,
  opts?: { readonly sourceUrl?: string },
): ParsedFlExtractCanList {
  const sourceUrl = opts?.sourceUrl ?? FL_EXTRACT_CAN_LIST_URL;
  let text = typeof raw === 'string' ? raw : new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new Error('fl-dos-elected: received HTML page instead of tab-delimited candidate list');
  }

  const lines = text.split(/\r?\n/u).filter((line) => line.trim() !== '');
  if (lines.length === 0) {
    return {
      rows: [],
      skippedNonElected: 0,
      skippedLocalWithoutCountyCode: 0,
      strippedPersonalColumns: 0,
    };
  }

  const headerLine = lines[0];
  if (headerLine === undefined) {
    return {
      rows: [],
      skippedNonElected: 0,
      skippedLocalWithoutCountyCode: 0,
      strippedPersonalColumns: 0,
    };
  }
  const headers = headerLine.split('\t').map((h) => h.trim());
  const lowerHeaders = headers.map((h) => h.toLowerCase());

  const idxOf = (name: string): number => lowerHeaders.indexOf(name.toLowerCase());
  const electionIdx = idxOf('ElectionID');
  const officeCodeIdx = idxOf('OfficeCode');
  const officeDescIdx = idxOf('OfficeDesc');
  const juris1Idx = idxOf('Juris1num');
  const juris2Idx = idxOf('Juris2num');
  const statusCodeIdx = idxOf('StatusCode');
  const statusDescIdx = idxOf('StatusDesc');
  const partyDescIdx = idxOf('PartyDesc');
  const lastIdx = idxOf('NameLast');
  const firstIdx = idxOf('NameFirst');
  const middleIdx = idxOf('NameMiddle');

  if (
    electionIdx === -1 ||
    officeCodeIdx === -1 ||
    officeDescIdx === -1 ||
    statusDescIdx === -1 ||
    lastIdx === -1 ||
    firstIdx === -1
  ) {
    throw new Error('fl-dos-elected: TSV header is missing required candidate list columns');
  }

  // Only recognize an explicit jurisdiction county-code column; NEVER read address `County`.
  const countyCodeIdx = lowerHeaders.findIndex((h) => LOCAL_COUNTY_CODE_HEADERS.has(h));
  const strippedPersonalColumns = lowerHeaders.filter((h) =>
    DROPPED_PERSONAL_HEADERS.has(h),
  ).length;

  const rows: FlElectedRow[] = [];
  const seen = new Set<string>();
  let skippedNonElected = 0;
  let skippedLocalWithoutCountyCode = 0;

  for (const line of lines.slice(1)) {
    const cols = line.split('\t');
    // Immediately read only allow-listed column indices so personal columns are never retained.
    const cell = (index: number): string =>
      index < 0 ? '' : (cols[index] ?? '').replace(/\s+/gu, ' ').trim();

    const statusCode = cell(statusCodeIdx);
    const statusDesc = cell(statusDescIdx);
    if (!isElectedStatus(statusCode, statusDesc)) {
      skippedNonElected += 1;
      continue;
    }

    const electionId = cell(electionIdx);
    const election = flElection(electionId);
    if (election === null) continue;

    const officeCode = cell(officeCodeIdx).toUpperCase();
    const officeDesc = cell(officeDescIdx);
    if (officeCode === '' || officeDesc === '') continue;

    const isLocal = !STATE_AND_MULTICOUNTY_CODES.has(officeCode);
    const rawCountyCode = countyCodeIdx >= 0 ? cell(countyCodeIdx).toUpperCase() : '';
    const countyCode = rawCountyCode === '' ? null : rawCountyCode;
    if (isLocal && countyCode === null) {
      skippedLocalWithoutCountyCode += 1;
      continue;
    }

    const countyName =
      countyCode === null ? null : (FL_COUNTY_CODE_NAMES[countyCode] ?? `${countyCode} County`);

    const first = cell(firstIdx);
    const middle = cell(middleIdx);
    const lastParts = flLastName(cell(lastIdx));
    if (first === '' || lastParts.last === '') continue;
    const displayName = words(
      [first, middle, lastParts.last, lastParts.suffix ?? ''].filter(Boolean).join(' '),
    );
    const parsedHolder = holderName(displayName);
    if (parsedHolder === null) continue;
    const candidateName = parsedHolder.full;
    if (looksPersonal(candidateName) || CONTACT_RE.test(candidateName)) continue;

    const juris1 = numberOrNull(cell(juris1Idx));
    const juris2 = numberOrNull(cell(juris2Idx));
    const officeText = flOfficeText(officeCode, officeDesc, juris1 ?? '', juris2 ?? '');
    const party =
      officeCode === 'CTJ' || officeCode === 'SCJ' || officeCode === 'DCA'
        ? null
        : flParty(cell(partyDescIdx));

    const dedupKey = [
      electionId,
      officeCode,
      juris1 ?? '',
      juris2 ?? '',
      countyCode ?? '',
      candidateName.toLowerCase(),
    ].join('|');
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const electionYear = Number(election.date.slice(0, 4));
    const quote = words(
      `${electionId} | ${officeText}${countyName ? ` | ${countyName}` : ''} | ${candidateName} | elected per the state list (not certified)`,
    );

    rows.push({
      electionId,
      electionDate: election.date,
      electionYear,
      officeCode,
      officeDesc,
      officeText,
      juris1,
      juris2,
      countyCode,
      countyName,
      isLocal,
      candidateName,
      party,
      statusDesc: statusDesc || 'Elected',
      statusLabel: 'elected per the state list',
      certified: false,
      sourceUrl,
      quote,
    });
  }

  return {
    rows: rows.sort((a, b) =>
      byteOrder(
        `${a.electionDate}|${a.officeText}|${a.candidateName}`,
        `${b.electionDate}|${b.officeText}|${b.candidateName}`,
      ),
    ),
    skippedNonElected,
    skippedLocalWithoutCountyCode,
    strippedPersonalColumns,
  };
}

/**
 * Builds deduplicated Florida circuit judge seats (`OfficeCode === 'CTJ'`) from the 2022, 2024,
 * and 2026 elected candidate lists. Each `(circuit, group)` keeps the winner of the newest
 * election year; 2026 winners wait until `2027-01-05` before being marked `seated`.
 * Never retains any personal contact information.
 */
export function buildFlCircuitJudgeSeats(
  electedRows: readonly FlElectedRow[],
  today: string,
): readonly FlCircuitJudgeSeat[] {
  const byCircuitGroup = new Map<string, FlElectedRow>();

  for (const row of electedRows) {
    if (row.officeCode !== 'CTJ') continue;
    if (row.electionDate > today) continue;
    const circuit = row.juris1 === null ? NaN : Number(row.juris1);
    const group = row.juris2 === null ? NaN : Number(row.juris2);
    if (!Number.isInteger(circuit) || circuit < 1 || circuit > 20) continue;
    if (!Number.isInteger(group) || group < 1) continue;

    const key = `${String(circuit).padStart(2, '0')}|${String(group).padStart(3, '0')}`;
    const existing = byCircuitGroup.get(key);
    if (existing === undefined || row.electionDate > existing.electionDate) {
      byCircuitGroup.set(key, row);
    }
  }

  const seats: FlCircuitJudgeSeat[] = [];
  for (const key of [...byCircuitGroup.keys()].sort(byteOrder)) {
    const row = byCircuitGroup.get(key);
    if (row === undefined) continue;
    const circuit = Number(row.juris1);
    const group = Number(row.juris2);
    const { termStart, termEnd, nextVoteYear } = flCircuitJudgeTermDates(row.electionYear);
    const isSeated = today >= termStart;
    const officeTitle = `Circuit Judge, Judicial Circuit ${String(circuit)}`;
    const seatLabel = `Group ${String(group)}`;

    seats.push({
      circuit,
      group,
      officeTitle,
      seatLabel,
      holderName: row.candidateName,
      lastElectionDate: row.electionDate,
      lastVoteYear: row.electionYear,
      nextVoteYear,
      termStart,
      termEnd,
      status: isSeated ? 'seated' : 'elect',
      takesOfficeOn: isSeated ? null : termStart,
      statusLabel: 'elected per the state list',
      certified: false,
      sourceUrl: row.sourceUrl,
      quote: words(
        `${officeTitle}, ${seatLabel} | ${row.candidateName} | ${row.electionId} | elected per the state list (not certified)`,
      ),
    });
  }

  return seats;
}

/** Converts active Florida circuit judge seats into PII-free `DirectoryRow` records for `s09-local`. */
export function flCircuitJudgeSeatsToDirectoryRows(
  seats: readonly FlCircuitJudgeSeat[],
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  for (const seat of seats) {
    if (seat.status !== 'seated') continue;
    const parsedHolder = holderName(seat.holderName);
    if (parsedHolder === null) continue;
    rows.push(
      directoryRow({
        directory: FL_DOS_ELECTED.key,
        unit: { state: 'FL', name: 'Florida', kind: null, county: null },
        officeTitle: seat.officeTitle,
        bodyName: `Judicial Circuit ${String(seat.circuit)}`,
        seat: seat.seatLabel,
        holder: parsedHolder,
        termStart: seat.termStart,
        termEnd: seat.termEnd,
        termYears: 6,
        selection: 'elected',
        sourceUrl: seat.sourceUrl,
        quote: seat.quote,
        readOn,
      }),
    );
  }
  return rows;
}

/**
 * Fetches Florida's 2022, 2024, and 2026 elected candidate lists via form POST to
 * `extractCanList.asp` (`office=All`, `status=ELE`, `cantype=ALL`), drops all personal contact
 * columns strictly in memory, and returns active circuit judge rows (`Group N`) with exact
 * term dates and explicit `"elected per the state list"` provenance.
 */
export async function readFlDosElected(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_DOS_ELECTED.key;
  const allElected: FlElectedRow[] = [];
  let pagesRead = 0;

  const requiredElections = FL_CIRCUIT_JUDGE_ELECTIONS.filter((electionId) => {
    const parsed = flElection(electionId);
    return parsed !== null && parsed.date <= ctx.today;
  });

  for (const electionId of requiredElections) {
    const reqUrl = `${FL_EXTRACT_CAN_LIST_URL}?elecID=${electionId}`;
    const answer = await readInMemory(
      ctx.fetcher,
      {
        url: FL_EXTRACT_CAN_LIST_URL,
        class: 'adapter',
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new TextEncoder().encode(flExtractCanListFormBody(electionId)),
        state: 'FL',
        purpose: `directory:${directory}:${electionId}`,
      },
      MAX_TSV_BYTES,
    );
    // Hold the prior complete list on any partial election-year failure rather than emitting a
    // truncated roster that drops a cycle's judges or reverts seats to older winners.
    if (answer.kind !== 'read') {
      if (answer.kind === 'refused' || answer.kind === 'challenge') {
        return { kind: 'refused', directory, url: reqUrl };
      }
      return { kind: 'fetch_error', directory, url: reqUrl };
    }
    pagesRead += 1;
    try {
      const parsed = parseFlExtractCanListTsv(answer.bytes, {
        sourceUrl: FL_EXTRACT_CAN_LIST_URL,
      });
      allElected.push(...parsed.rows);
    } catch {
      return { kind: 'format', directory, url: reqUrl };
    }
  }

  if (pagesRead === 0) {
    return { kind: 'fetch_error', directory, url: FL_EXTRACT_CAN_LIST_URL };
  }

  const seats = buildFlCircuitJudgeSeats(allElected, ctx.today);
  const rawRows = flCircuitJudgeSeatsToDirectoryRows(seats, ctx.today);
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory, url: FL_EXTRACT_CAN_LIST_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pagesRead, cleaned.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export { FL_ELECTIONS_COLUMNS };
