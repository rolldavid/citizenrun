// Pennsylvania precinct election board officers (Judge of Elections and Inspector of Elections,
// 25 P.S. § 2671, four-year terms beginning the first Monday of January 2026 through January 2030).
// Shared five-rule resolution engine plus format-dispatched readers for Philadelphia's current
// election board workers workbook, Lancaster's Board of Elections Court Appointment Report
// (confirm-only last-seen evidence), and official Pennsylvania county November 4, 2025 election
// results, write-in reports, and casting-of-lots files.
//
// Five binding safety rules enforced across every county and city:
// 1. No double contests: deduplicate repeated contests for the same (county, precinct, role)
//    (e.g., counties that print each precinct contest twice) and reject non-Nov-2025/primary files.
// 2. One seat for one person: a person cannot hold both Judge of Elections and Inspector of
//    Elections in the same precinct (including Philadelphia); keep Judge and hold Inspector open.
// 3. No winner in a dissolved or renamed precinct: join strictly by both precinct code and
//    normalized precinct name against the current state precinct inventory — never by code alone —
//    rejecting dissolved and reassigned 2025 precincts.
// 4. Deterministic winner selection: top vote-getter for Judge (1 seat) and top two for Inspector
//    (2 seats: Majority and Minority Inspector); ties stay open unless settled by an official
//    casting-of-lots draw; unnamed write-ins are never named and unresolved write-in pools block
//    lower-vote candidates; non-accepted write-ins require >= 2 votes; write-in names winning 4+
//    seats in one county are held back.
// 5. Strict zero-PII column filter: drop home addresses, cities/ZIPs, phone numbers, and emails
//    immediately at parse time, stream PII-bearing files strictly in memory, and verify every
//    emitted DirectoryRow with `rowCarriesContact` / `cleanRows`.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  PA_ELECTION_BOARD_VACANCY_NOTE,
  normalizePaPrecinctNameForVtdMatch,
  type PaPrecinct,
} from '../pa-precincts.ts';
import { pdfPagesToLines } from './county-primary-party-batch20.ts';
import {
  LEHIGH_PRECINCT_CODES,
  MONROE_MUNI_CODES,
  PA_COUNTY_PRECINCT_ALIASES,
  PA_COUNTY_RESULT_SPECS,
  PA_DISSOLVED_2025_PRECINCTS,
  PA_PRECINCT_OFFICER_LIVE_HOSTS,
  PA_REUSED_CODES_2025_2026,
  type PaCountySourceSpec,
} from './pa-precinct-officers-data.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export {
  LEHIGH_PRECINCT_CODES,
  MONROE_MUNI_CODES,
  PA_COUNTY_PRECINCT_ALIASES,
  PA_COUNTY_RESULT_SPECS,
  PA_DISSOLVED_2025_PRECINCTS,
  PA_PRECINCT_OFFICER_LIVE_HOSTS,
  PA_REUSED_CODES_2025_2026,
  type PaCountyFormat,
  type PaCountySourceSpec,
  type PaSupplementFormat,
} from './pa-precinct-officers-data.ts';

export const PA_PRECINCT_OFFICERS_KEY = 'pa-precinct-officers';
export const PA_PHILADELPHIA_ELECTION_BOARD_KEY = 'pa-philadelphia-election-board';
export const PA_LANCASTER_BOARD_AGENDA_KEY = 'pa-lancaster-board-agenda';

export const PA_ELECTION_BOARD_TERM_START = '2026-01-05';
export const PA_ELECTION_BOARD_TERM_END = '2030-01-07';
export const PA_ELECTION_BOARD_ELECTION_DATE = '2025-11-04';

const PHILADELPHIA_PAGE_URL =
  'https://vote.phila.gov/voting/current-elected-officials/current-election-board-workers/';
const LANCASTER_AGENDA_URL =
  'https://co.lancaster.pa.us/AgendaCenter/ViewFile/Agenda/_11022026-3721';

const SEP = ' … ';
const MAX_PDF_BYTES = 20_000_000;
const MAX_XLSX_BYTES = 5_000_000;
const MAX_TEXT_BYTES = 12_000_000;

const BOARD_FIELDS = [
  'officeTitle',
  'seat',
  'holder',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'asOf',
  'bodyPage',
] as const;

export const PA_PHILADELPHIA_ELECTION_BOARD: DirectorySource = {
  key: PA_PHILADELPHIA_ELECTION_BOARD_KEY,
  state: 'PA',
  name: 'Philadelphia Current Election Board Workers',
  publisher: 'Philadelphia City Commissioners',
  url: PHILADELPHIA_PAGE_URL,
  hosts: ['vote.phila.gov'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://metadata.phila.gov/#help/help-faqs/what-are-the-terms-of-use/',
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [...BOARD_FIELDS],
  notes:
    'Discovers the current dated election board workers workbook on vote.phila.gov, streams it strictly in memory, reads only Ward/Division/Position/Name and safe court-appointment notes (dropping Address/City/Zip immediately), and enforces one seat per person per division.',
};

export const PA_PRECINCT_OFFICERS: DirectorySource = {
  key: PA_PRECINCT_OFFICERS_KEY,
  state: 'PA',
  name: 'Pennsylvania County Precinct Election Board Officers (November 2025 Results & Lots)',
  publisher: 'Pennsylvania County Boards of Elections',
  url: 'https://www.berkspa.gov/getmedia/5dff5091-5559-4134-959e-fb98c0fbce64/Official-Summary-11-4-2025.pdf',
  hosts: PA_PRECINCT_OFFICER_LIVE_HOSTS,
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [...BOARD_FIELDS],
  notes:
    'Reads official November 4, 2025 Pennsylvania county election results, write-in reports, and casting-of-lots sheets across robots-allowed county hosts, enforcing deduplication, single-seat-per-person, dissolved/reused precinct rejection, top-1 Judge / top-2 Inspector winner rules, and strict zero-PII filtering.',
};

export const PA_LANCASTER_BOARD_AGENDA: DirectorySource = {
  key: PA_LANCASTER_BOARD_AGENDA_KEY,
  state: 'PA',
  name: 'Lancaster County Election Board Agenda (Court Appointment Confirmations)',
  publisher: 'Lancaster County Board of Elections',
  url: LANCASTER_AGENDA_URL,
  hosts: ['co.lancaster.pa.us'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'seat', 'holder', 'asOf'],
  notes:
    'Confirm-only reader for the Lancaster County Board of Elections Court Appointment Report agenda. Records last-seen confirmation dates only for previously elected board officers; day-only election appointments are never seated as term holders.',
};

export const PA_PRECINCT_OFFICER_SOURCES: readonly DirectorySource[] = [
  PA_PHILADELPHIA_ELECTION_BOARD,
  PA_PRECINCT_OFFICERS,
  PA_LANCASTER_BOARD_AGENDA,
] as const;

export function isPaPrecinctBoardSource(directory: string): boolean {
  return directory === PA_PHILADELPHIA_ELECTION_BOARD_KEY || directory === PA_PRECINCT_OFFICERS_KEY;
}

/** Active term window for the November 4, 2025 district election board cohort (25 P.S. § 2671). */
export function paPrecinctBoardPeriod(day: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/u.test(day) &&
    day >= PA_ELECTION_BOARD_TERM_START &&
    day < PA_ELECTION_BOARD_TERM_END
  );
}

export type PaBoardRole = 'judge' | 'inspector';

export type PaBoardSeatPosition =
  'Judge of Elections' | 'Majority Inspector' | 'Minority Inspector';

export type PaHoldReason =
  | 'duplicate_contest_conflict'
  | 'double_office_same_precinct'
  | 'dissolved_or_reused_precinct'
  | 'unmatched_precinct'
  | 'tie'
  | 'unnamed_write_in'
  | 'single_write_in_vote'
  | 'write_in_four_or_more_seats'
  | 'no_votes'
  | 'declined_or_vacant'
  | 'pii_filtered';

export type PaCandidateTally = {
  readonly rawName: string;
  readonly votes: number;
  readonly party: 'democratic' | 'republican' | 'libertarian' | 'green' | null;
  readonly isWriteIn: boolean;
  /** True when officially declared accepted in writing or settled by casting of lots. */
  readonly acceptedOrLotWinner?: boolean;
  /** Optional lot number drawn (lower number wins in PA casting of lots). */
  readonly lotNumber?: number;
  /** Optional explicit inspector position declared on an official sheet. */
  readonly declaredPosition?: 'majority' | 'minority' | undefined;
};

export type PaBoardContest = {
  readonly countyGeoid: string;
  readonly countyName: string;
  readonly role: PaBoardRole;
  /** Raw contest title or municipality/precinct label as printed by the county. */
  readonly rawPrecinct: string;
  /** Optional state/county precinct code when explicitly printed alongside the name. */
  readonly precinctCode?: string | null;
  readonly candidates: readonly PaCandidateTally[];
  /**
   * Unresolved unnamed write-in votes in this contest (e.g., aggregate `Write-In` or
   * `Not Assigned` votes whose individual names are not printed). Does NOT include named
   * `Write-In: <Name>` lines or explicitly enumerated `Scattered` single-vote noise when
   * `hasNamedWriteIns` is true.
   */
  readonly unresolvedWriteInVotes: number;
  /** True when the county prints individual write-in names for this contest. */
  readonly hasNamedWriteIns?: boolean;
  /** True when the contest comes from a declared-winners-only report (e.g. Northampton). */
  readonly declaredWinnersOnly?: boolean;
  readonly sourceUrl: string;
  readonly asOf: string;
};

export type PaPrecinctLookupRef = Pick<
  PaPrecinct,
  'districtKey' | 'countyGeoid' | 'countyName' | 'precinctCode' | 'precinctCodes' | 'name'
>;

export type PaSeatedOfficer = {
  readonly countyGeoid: string;
  readonly countyName: string;
  readonly role: PaBoardRole;
  readonly position: PaBoardSeatPosition;
  readonly precinctName: string;
  readonly precinctCode: string | null;
  readonly districtKey: string | null;
  readonly holder: HolderName;
  readonly personKey: string;
  readonly party: 'democratic' | 'republican' | 'libertarian' | 'green' | null;
  readonly votes: number | null;
  readonly isWriteIn: boolean;
  readonly selection: 'elected' | 'appointed';
  readonly sourceUrl: string;
  readonly asOf: string;
  readonly quote: string;
};

export type PaHeldEntry = {
  readonly countyGeoid: string;
  readonly countyName: string;
  readonly role: PaBoardRole;
  readonly precinctLabel: string;
  readonly reason: PaHoldReason;
  readonly candidateName: string | null;
  readonly vacancyNote: string;
};

export type PaResolutionSummary = {
  readonly seated: readonly PaSeatedOfficer[];
  readonly held: readonly PaHeldEntry[];
  readonly duplicateContestsDropped: number;
};

// ---------------------------------------------------------------------------
// Name, party, contact, and unnamed-write-in filters
// ---------------------------------------------------------------------------

const UNNAMED_WRITE_IN_PATTERN =
  /^(?:write[- ]?ins?(?:\s+totals?)?|scattered(?:\s+write[- ]?ins?)?|scat\.?|not\s+assigned|unassigned|blank|invalid|irregular|personal\s+choice|no\s+candidate(?:s)?(?:\s+(?:filed|elected))?|none|vacant|vacancy|overvotes?|undervotes?|total(?:\s+votes(?:\s+cast)?)?|contest\s+totals?|ballots?\s+cast|cast\s+votes?|unresolved\s+write[- ]?in|miscellaneous|other|qualified\s+write[- ]?in|non[- ]?qualified\s+write[- ]?in)$/iu;

const DECLINED_OR_NON_HOLDER_PATTERN =
  /\b(?:not\s+interested|declined|refused|withdrawn|resigned|deceased|disqualified|ineligible|vacant|vacancy|unfilled|no\s+candidate|no\s+winner|pending|tie\b)\b/iu;

const ADDRESS_OR_PII_TAIL_PATTERN =
  /\s+(?:\d{1,6}\s+[A-Za-z0-9.#\s-]+\b(?:RD|ROAD|ST|STREET|AVE|AVENUE|LN|LANE|DR|DRIVE|CT|COURT|CIR|CIRCLE|BLVD|WAY|PL|PLACE|TRL|TRAIL|PIKE|HWY|HIGHWAY|RT|RTE|ROUTE|SR|RR|PO\s*BOX|P\.O\.\s*BOX)\b.*|P\.?O\.?\s*BOX\s+\d+.*|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*|\S+@\S+\.\S+.*)$/iu;

const GENERATIONAL_SUFFIX_PATTERN = /^(?:JR|SR|II|III|IV|V|VI)\.?$/u;

export function isUnnamedWriteInLabel(raw: string): boolean {
  const cleaned = words(raw)
    .replace(/^write[- ]?in\s*:\s*/iu, '')
    .replace(/\s*\*\*winner\s*$/iu, '')
    .trim();
  if (cleaned === '') return true;
  if (UNNAMED_WRITE_IN_PATTERN.test(cleaned)) return true;
  if (/^(?:write[- ]?in|scattered|scat|blank|not\s+assigned|none|no\s+name)\b/iu.test(cleaned)) {
    // Reject aggregate write-in buckets, while keeping actual names that had a "Write-In:" prefix stripped above.
    if (
      /^(?:write[- ]?in\s+totals?|scattered|scat\.?|blank|not\s+assigned|none|no\s+name)$/iu.test(
        cleaned,
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Rule 5 helper: removes any trailing street address, PO Box, phone number, email, or status
 * annotation before parsing a candidate's name so PII never enters a parsed record.
 */
export function stripPersonalContactFromCandidateText(raw: string): string {
  return words(
    raw
      .replace(
        /\s*\((?:Majority|Minority|DEM|REP|D\/R|R\/D|LIB|GRN|W|WI|Write[- ]?In)\)\s*/giu,
        ' ',
      )
      .replace(/\s*\*\*WINNER\s*/giu, ' ')
      .replace(ADDRESS_OR_PII_TAIL_PATTERN, '')
      .replace(/\b\d{5}(?:-\d{4})?\b/gu, '')
      .replace(/\S+@\S+\.\S+/gu, '')
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/gu, ''),
  );
}

/** Converts ALL-CAPS or mixed-case names cleanly to title case while preserving suffixes and particles. */
export function normalizeOfficerName(raw: string): HolderName | null {
  const cleaned = stripPersonalContactFromCandidateText(raw)
    .replace(/^write[- ]?in\s*:\s*/iu, '')
    .replace(
      /^(?:DEM|REP|Dem|Rep|D\/R|R\/D|DEM\/REP|REP\/DEM|Dem\/Rep|Rep\/Dem|LIB|Lib|LBR|GRN|IND|NON)\s+/u,
      '',
    )
    .replace(/\s*-\s*(?:DEM|REP|D\/R|R\/D|DEM\/REP|REP\/DEM|LIB|LBR|GRN|IND|NON)$/iu, '')
    .replace(/\s*=\s*appointed\s*$/iu, '')
    .trim();
  if (
    cleaned === '' ||
    isUnnamedWriteInLabel(cleaned) ||
    DECLINED_OR_NON_HOLDER_PATTERN.test(cleaned)
  ) {
    return null;
  }
  // Convert "LAST, FIRST [MIDDLE]" (only when comma is NOT a generational suffix) into "FIRST [MIDDLE] LAST".
  let reordered = cleaned;
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx > 0) {
    const after = cleaned.slice(commaIdx + 1).trim();
    const before = cleaned.slice(0, commaIdx).trim();
    if (!GENERATIONAL_SUFFIX_PATTERN.test(after.toUpperCase()) && !after.includes(',')) {
      reordered = `${after} ${before}`.trim();
    }
  }
  const tokens = reordered.split(/\s+/u).map((tok) => {
    const bare = tok.replace(/,$/u, '');
    const trailingComma = tok.endsWith(',') ? ',' : '';
    if (GENERATIONAL_SUFFIX_PATTERN.test(bare.toUpperCase())) {
      const upper = bare.toUpperCase().replace(/\.$/u, '');
      if (upper === 'JR') return `Jr.${trailingComma}`;
      if (upper === 'SR') return `Sr.${trailingComma}`;
      return `${upper}${trailingComma}`;
    }
    if (/^[A-Z]\.?$/u.test(bare)) {
      return `${bare.toUpperCase().replace(/\.$/u, '')}.${trailingComma}`;
    }
    if (bare === bare.toUpperCase() || bare === bare.toLowerCase()) {
      const titled = bare
        .toLowerCase()
        .replace(
          /(^|[-'’])([a-z])/gu,
          (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`,
        );
      return `${titled}${trailingComma}`;
    }
    return tok;
  });
  const candidate = tokens.join(' ');
  const parsed = holderName(candidate);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return parsed;
}

export function normalizePaParty(
  raw: string | null | undefined,
): 'democratic' | 'republican' | 'libertarian' | 'green' | null {
  const norm = words(raw ?? '').toUpperCase();
  if (norm === '' || norm === 'NON' || norm === 'N/A' || norm === 'IND' || norm === 'WRITE-IN') {
    return null;
  }
  // Cross-filed candidates (DEM/REP, D/R, etc.) do not carry a single partisan affiliation.
  if (norm.includes('/') || norm.includes('&') || norm.includes(',')) return null;
  if (norm === 'DEM' || norm === 'D' || norm === 'DEMOCRATIC' || norm === 'DEMOCRAT') {
    return 'democratic';
  }
  if (norm === 'REP' || norm === 'R' || norm === 'REPUBLICAN') {
    return 'republican';
  }
  if (norm === 'LIB' || norm === 'LBR' || norm === 'L' || norm === 'LIBERTARIAN') {
    return 'libertarian';
  }
  if (norm === 'GRN' || norm === 'G' || norm === 'GREEN') {
    return 'green';
  }
  return null;
}

/**
 * Rule 1 election-date guard: verifies that a county results document is from the November 4,
 * 2025 municipal/general election and rejects primary elections, 2017/2023 archives, or
 * overwritten 2026 files.
 */
export function isNov2025GeneralDocument(headerText: string): boolean {
  const flat = words(headerText);
  if (flat === '') return false;
  if (
    /\b(?:primary|may\s+20,?\s*2025|2026\s+general|november\s+3,?\s*2026|november\s+7,?\s*2017|november\s+7,?\s*2023)\b/iu.test(
      flat,
    )
  ) {
    return false;
  }
  return /\b(?:nov(?:ember)?\.?\s*0?4,?\s*2025|0?4\s+nov(?:ember)?\.?\s*2025|11[-/.]0?4[-/.]20?25|2025\s+(?:municipal|general)|municipal\s+(?:general\s+)?2025|pa_[a-z]+_2025g|2025generalelection|general\s+2025|election\s+2025)\b/iu.test(
    flat,
  );
}

// ---------------------------------------------------------------------------
// Rule 3: Precinct normalization & strict code + name matching
// ---------------------------------------------------------------------------

const DISSOLVED_NORMALIZED_BY_COUNTY: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries(PA_DISSOLVED_2025_PRECINCTS).map(([geoid, names]) => [
    geoid,
    new Set(names.map((n) => normalizePaPrecinctNameForVtdMatch(n, { dropMuniKind: true }))),
  ]),
);

const COUNTY_ALIASES_NORMALIZED: ReadonlyMap<string, ReadonlyMap<string, string>> = new Map(
  Object.entries(PA_COUNTY_PRECINCT_ALIASES).map(([geoid, mapping]) => [
    geoid,
    new Map(
      Object.entries(mapping).map(([from, to]) => [
        normalizePaPrecinctNameForVtdMatch(from, { dropMuniKind: true }),
        normalizePaPrecinctNameForVtdMatch(to, { dropMuniKind: true }),
      ]),
    ),
  ]),
);

/**
 * Extracts role (`judge` | `inspector`) and cleaned precinct fragment from a county contest title
 * such as `JUDGE OF ELECTION 010001-1 ALLEN TWSP NORTH`, `BENEZETTE JUDGE OF ELECTIONS 4 YR`,
 * `Judge of Election (4 Year Term) Banks Township`, or `JUDGE OF ELECTION - A1`.
 */
export function parseBoardContestHeading(rawTitle: string): {
  readonly role: PaBoardRole;
  readonly rawPrecinct: string;
  readonly precinctCode: string | null;
} | null {
  let text = words(rawTitle)
    .replace(/\s*\(Vote\s+for\s+\d+\)\s*/giu, ' ')
    .replace(/\s*Vote\s+for\s+\d+\s*/giu, ' ')
    .replace(/\s*\(?\s*4\s*[-]?\s*(?:year|yr\.?)(?:\s+term)?\s*\)?\s*/giu, ' ')
    .replace(/\s*--\s*vote\s+one\s*$/giu, '')
    .replace(/\s*-\s*vote\s+for\s+one\s*$/giu, '')
    .trim();
  if (text === '') return null;
  text = text
    .replace(/\bclick here for\b.*$/iu, '')
    .replace(/[\s,(]*[\d,]+\s+registered voters\b.*$/iu, '')
    .replace(/[\s(]*\bvote(?:\s+for)?(?:\s+(?:one|\d+))?\)?\s*$/iu, '')
    .trim();
  // Reject primary/party contests or non-board contests.
  if (
    /\b(?:primary|democratic\s+primary|republican\s+primary|committee|constable|auditor|supervisor|council|mayor|tax\s+collector|school\s+director|common\s+pleas|superior\s+court|commonwealth\s+court|supreme\s+court|magisterial)\b/iu.test(
      text,
    )
  ) {
    return null;
  }

  const roleRx =
    /\b(?<role>judge\s+of\s+elections?|(?:majority\s+|minority\s+)?insep?ctors?\s+of\s+elections?|inspectors?\s+of\s+elections?)\b/iu;
  const match = roleRx.exec(text);
  if (match === null || match.groups?.['role'] === undefined) return null;
  const role: PaBoardRole = /judge/iu.test(match.groups['role']) ? 'judge' : 'inspector';

  const before = text
    .slice(0, match.index)
    .replace(/[\s,:-]+$/u, '')
    .trim();
  let after = text
    .slice(match.index + match[0].length)
    .replace(/^[\s,:-]*(?:(?:for|of|in)\s+)?/iu, '')
    .replace(/^[\s,:-]+/u, '')
    .trim();

  if (before !== '' && /^\(?4$/u.test(after)) after = '';

  // Some counties put a numeric code before and name after, or place the full precinct on one side.
  let rawPrecinct = [before, after]
    .filter((p) => p !== '')
    .join(' ')
    .trim();
  rawPrecinct = rawPrecinct.replace(/^\s*#\s*/u, '').trim();

  // Extract explicit county/state leading code when present (e.g. Northampton "010001-1 ALLEN TWSP NORTH").
  let precinctCode: string | null = null;
  const northamptonCode = /^(\d{6}-\d)\s+(.+)$/u.exec(rawPrecinct);
  if (northamptonCode?.[1] !== undefined && northamptonCode[2] !== undefined) {
    precinctCode = northamptonCode[1];
    rawPrecinct = northamptonCode[2].trim();
  }
  return { role, rawPrecinct, precinctCode };
}

/**
 * Normalizes a county-specific precinct label (including Lehigh short codes, Monroe numeric
 * prefixes, Chester directional shorthand, Lebanon short prefixes, Somerset `No.` markers, and
 * documented aliases) into the comparable token string used against `PaPrecinct.name`.
 */
export function normalizeCountyPrecinctLabel(
  countyGeoid: string,
  rawPrecinct: string,
): {
  readonly normalized: string;
  readonly stateCodeHint: string | null;
} {
  let label = words(rawPrecinct);

  // Lehigh County (42077): exact 158-code lookup table (ALB, A1, A6-1, WHI12, etc.).
  if (countyGeoid === '42077') {
    const codeKey = label.toUpperCase().replace(/\s+/gu, '');
    const mapped = LEHIGH_PRECINCT_CODES[codeKey];
    if (mapped !== undefined) {
      return {
        normalized: normalizePaPrecinctNameForVtdMatch(mapped.stateName, { dropMuniKind: true }),
        stateCodeHint: mapped.stateCode,
      };
    }
  }

  // Monroe County (42089): numeric municipality code prefix `01-1` -> `BARRETT D 1`.
  if (countyGeoid === '42089') {
    const monroeNum = /^(\d{2})(?:[-\s]+(\d+))?$/u.exec(label);
    if (monroeNum?.[1] !== undefined) {
      const muni = MONROE_MUNI_CODES[monroeNum[1]];
      if (muni !== undefined) {
        label = monroeNum[2] !== undefined ? `${muni} DISTRICT ${monroeNum[2]}` : muni;
      }
    }
  }

  // Chester County (42029): strip leading 3-digit precinct number and expand N/S/E/W/M shorthand.
  if (countyGeoid === '42029') {
    label = label
      .replace(/^\d{3}\s+/u, '')
      .replace(/\bN\s+/u, 'NORTH ')
      .replace(/\bS\s+/u, 'SOUTH ')
      .replace(/\bE\s+/u, 'EAST ')
      .replace(/\bW\s+/u, 'WEST ')
      .replace(/\s+M(?:-(\d+))?$/u, (_m, n?: string) => (n ? ` MIDDLE ${n}` : ' MIDDLE'))
      .replace(/\s+W(?:-(\d+))?$/u, (_m, n?: string) => (n ? ` WEST ${n}` : ' WEST'))
      .replace(/\s+E(?:-(\d+))?$/u, (_m, n?: string) => (n ? ` EAST ${n}` : ' EAST'))
      .replace(/\s+N(?:-(\d+))?$/u, (_m, n?: string) => (n ? ` NORTH ${n}` : ' NORTH'))
      .replace(/\s+S(?:-(\d+))?$/u, (_m, n?: string) => (n ? ` SOUTH ${n}` : ' SOUTH'));
  }

  // Lebanon County (42075): expand `Leb` -> `Lebanon` and drop trailing alphanumeric code (`01E`, `12S`).
  if (countyGeoid === '42075') {
    label = label.replace(/^Leb\b/iu, 'LEBANON').replace(/\s+\d{2}[A-Z]$/u, '');
  }

  // Philadelphia (42101): `01-01` -> `PHILADELPHIA WARD 1 PRECINCT 1`.
  if (countyGeoid === '42101') {
    const philaDiv = /^(\d{1,2})[- ](\d{1,2})$/u.exec(label);
    if (philaDiv?.[1] !== undefined && philaDiv[2] !== undefined) {
      label = `PHILADELPHIA WARD ${String(Number(philaDiv[1]))} PRECINCT ${String(Number(philaDiv[2]))}`;
    }
  }

  // General county shorthand normalization.
  label = label
    .replace(/\bTWSP\.?\b/giu, 'TOWNSHIP')
    .replace(/\bNO\.?\s*(\d+)/giu, '$1')
    .replace(/#\s*(\d+)/gu, '$1')
    .replace(/\bW-?0*(\d+)\s+P-?0*(\d+)\b/giu, (_m, w: string, p: string) =>
      Number(w) === 0 && Number(p) === 0
        ? ''
        : Number(p) === 0
          ? `WARD ${String(Number(w))}`
          : `WARD ${String(Number(w))} PRECINCT ${String(Number(p))}`,
    )
    .replace(
      /\bW-?0*(\d+)\s+D-?0*(\d+)\b/giu,
      (_m, w: string, d: string) => `WARD ${String(Number(w))} DISTRICT ${String(Number(d))}`,
    )
    .trim();

  // Strip leading county sequential numbers used in Centre (`1 BELLEFONTE NORTH`) when followed by a word.
  if (countyGeoid === '42027') {
    label = label.replace(/^\d{1,3}\s+(?=[A-Z])/iu, '');
  }

  let normalized = normalizePaPrecinctNameForVtdMatch(label, { dropMuniKind: true });
  const alias = COUNTY_ALIASES_NORMALIZED.get(countyGeoid)?.get(normalized);
  if (alias !== undefined) {
    normalized = alias;
  }
  const kind = municipalityKind(rawPrecinct);
  return {
    normalized: kind === null ? normalized : `${normalized} ~${kind}`,
    stateCodeHint: null,
  };
}

/** The kind of municipality the paper prints: B borough, T township, C city; null when it prints none. */
export function municipalityKind(raw: string): 'B' | 'T' | 'C' | null {
  const has = (rx: RegExp) => rx.test(raw);
  const b = has(/\bBOR(?:O(?:UGH)?)?\.?\b/iu);
  const t = has(/\b(?:TWP|TWSP|TOWNSHIP)\.?\b/iu);
  const c = has(/\bCITY\b/iu);
  return Number(b) + Number(t) + Number(c) !== 1 ? null : b ? 'B' : t ? 'T' : 'C';
}

/**
 * True when a 2025 precinct name in `countyGeoid` was dissolved, merged, or reassigned under a
 * different name by May/November 2026 (Rule 3).
 */
export function isDissolvedOrReused2025Precinct(
  countyGeoid: string,
  normalizedPrecinctName: string,
  statePrecinctCode?: string | null,
): boolean {
  const baseName = normalizedPrecinctName.replace(/ ~[BTC]$/u, '');
  // Sandy Township (Clearfield County) consolidated into the City of DuBois in January 2026.
  if (countyGeoid === '42033' && /^SANDY\b/u.test(baseName)) return true;
  const dissolved = DISSOLVED_NORMALIZED_BY_COUNTY.get(countyGeoid);
  if (dissolved?.has(baseName)) return true;
  if (statePrecinctCode !== null && statePrecinctCode !== undefined) {
    const reused = PA_REUSED_CODES_2025_2026[countyGeoid]?.[String(Number(statePrecinctCode))];
    if (reused !== undefined) {
      const expectedNew = normalizePaPrecinctNameForVtdMatch(reused.newName, {
        dropMuniKind: true,
      });
      if (baseName !== expectedNew) {
        return true;
      }
    }
  }
  return false;
}

export type PrecinctIndex = {
  readonly byCountyAndName: ReadonlyMap<string, readonly PaPrecinctLookupRef[]>;
  readonly byCountyAndCode: ReadonlyMap<string, PaPrecinctLookupRef>;
};

export function buildPaPrecinctIndex(precincts: readonly PaPrecinctLookupRef[]): PrecinctIndex {
  const byCountyAndName = new Map<string, PaPrecinctLookupRef[]>();
  const byCountyAndCode = new Map<string, PaPrecinctLookupRef>();
  for (const p of precincts) {
    const norm = normalizePaPrecinctNameForVtdMatch(p.name, { dropMuniKind: true });
    const nameKeyStr = `${p.countyGeoid}|${norm}`;
    const list = byCountyAndName.get(nameKeyStr);
    if (list === undefined) byCountyAndName.set(nameKeyStr, [p]);
    else list.push(p);

    for (const code of p.precinctCodes) {
      byCountyAndCode.set(`${p.countyGeoid}|${String(Number(code))}`, p);
    }
  }
  return { byCountyAndName, byCountyAndCode };
}

/**
 * Rule 3 strict join: matches a county contest precinct to the current state precinct inventory
 * requiring BOTH precinct code (when a state code is provided) AND normalized precinct name to
 * agree. Never joins by code alone, and always rejects dissolved/reused 2025 precincts.
 */
export function matchPrecinctStrictly(
  countyGeoid: string,
  rawPrecinct: string,
  stateCodeProvided: string | null | undefined,
  index: PrecinctIndex | null,
):
  | {
      readonly kind: 'matched';
      readonly name: string;
      readonly code: string | null;
      readonly districtKey: string | null;
    }
  | {
      readonly kind: 'rejected';
      readonly reason: 'dissolved_or_reused_precinct' | 'unmatched_precinct';
    } {
  const { normalized, stateCodeHint } = normalizeCountyPrecinctLabel(countyGeoid, rawPrecinct);
  if (normalized === '') return { kind: 'rejected', reason: 'unmatched_precinct' };

  const kindMatch = / ~([BTC])$/u.exec(normalized);
  const kind = (kindMatch?.[1] as 'B' | 'T' | 'C' | undefined) ?? null;
  const baseNormalized = kind === null ? normalized : normalized.slice(0, -3);

  const effectiveStateCode = stateCodeProvided ?? stateCodeHint;
  if (isDissolvedOrReused2025Precinct(countyGeoid, baseNormalized, effectiveStateCode)) {
    return { kind: 'rejected', reason: 'dissolved_or_reused_precinct' };
  }

  if (index === null) {
    return {
      kind: 'matched',
      name: normalized,
      code: effectiveStateCode ?? null,
      districtKey: null,
    };
  }

  // If a state precinct code is provided, verify BOTH code and normalized name agree.
  if (effectiveStateCode !== null && /^\d+$/u.test(effectiveStateCode)) {
    const byCode = index.byCountyAndCode.get(
      `${countyGeoid}|${String(Number(effectiveStateCode))}`,
    );
    if (byCode === undefined) {
      return { kind: 'rejected', reason: 'dissolved_or_reused_precinct' };
    }
    const currentNorm = normalizePaPrecinctNameForVtdMatch(byCode.name, { dropMuniKind: true });
    if (currentNorm !== baseNormalized) {
      return { kind: 'rejected', reason: 'dissolved_or_reused_precinct' };
    }
    return {
      kind: 'matched',
      name: byCode.name,
      code: byCode.precinctCode,
      districtKey: byCode.districtKey,
    };
  }

  const narrowByKind = (list: readonly PaPrecinctLookupRef[]): readonly PaPrecinctLookupRef[] => {
    if (kind === null || list.length <= 1) return list;
    const filtered = list.filter((p) => municipalityKind(p.name) === kind);
    return filtered.length > 0 ? filtered : list;
  };

  // Otherwise require a unique exact normalized-name match in the current county inventory.
  const candidates = narrowByKind(
    index.byCountyAndName.get(`${countyGeoid}|${baseNormalized}`) ?? [],
  );
  if (candidates.length === 1 && candidates[0] !== undefined) {
    return {
      kind: 'matched',
      name: candidates[0].name,
      code: candidates[0].precinctCode,
      districtKey: candidates[0].districtKey,
    };
  }

  // Also try a compact token match stripping Ward/District/Precinct words when unique.
  const strippedWanted = baseNormalized
    .replace(/\b(?:WARD|DISTRICT|PRECINCT)\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const fuzzy: PaPrecinctLookupRef[] = [];
  for (const [k, list] of index.byCountyAndName) {
    if (!k.startsWith(`${countyGeoid}|`)) continue;
    const strippedHave = k
      .slice(countyGeoid.length + 1)
      .replace(/\b(?:WARD|DISTRICT|PRECINCT)\b/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    if (strippedHave === strippedWanted) {
      fuzzy.push(...list);
    }
  }
  const narrowedFuzzy = narrowByKind(fuzzy);
  if (narrowedFuzzy.length === 1 && narrowedFuzzy[0] !== undefined) {
    return {
      kind: 'matched',
      name: narrowedFuzzy[0].name,
      code: narrowedFuzzy[0].precinctCode,
      districtKey: narrowedFuzzy[0].districtKey,
    };
  }

  return { kind: 'rejected', reason: 'unmatched_precinct' };
}

// ---------------------------------------------------------------------------
// Shared Five-Rule Resolution Engine
// ---------------------------------------------------------------------------

function ballotTalliesAgree(a: PaBoardContest, b: PaBoardContest): boolean {
  const mapOf = (c: PaBoardContest) => {
    const m = new Map<string, number>();
    for (const cand of c.candidates) {
      if (cand.isWriteIn || isUnnamedWriteInLabel(cand.rawName)) continue;
      const p = normalizeOfficerName(cand.rawName);
      if (p !== null) {
        const key = nameKey(p.first, p.last);
        if (key !== null) m.set(key, cand.votes);
      }
    }
    return m;
  };
  const ma = mapOf(a);
  const mb = mapOf(b);
  if (ma.size !== mb.size) return false;
  for (const [k, v] of ma) {
    if (mb.get(k) !== v) return false;
  }
  return true;
}

function contestRichness(c: PaBoardContest): number {
  return (c.hasNamedWriteIns ? 1000 : 0) + c.candidates.length;
}

/**
 * Applies all five Pennsylvania election board safety rules to a set of parsed contests:
 * - Rule 1: Deduplicates identical duplicate contests for the same `(county, precinct, role)` and
 *   holds conflicting duplicates.
 * - Rule 3: Joins strictly against `precinctIndex` (when supplied) and rejects dissolved/reused
 *   2025 precincts.
 * - Rule 4: Selects top 1 for Judge and top 2 for Inspector; holds ties open unless settled by
 *   casting of lots; respects unresolved write-in pools; drops unnamed write-ins; requires >= 2
 *   votes for non-accepted write-ins; holds write-in names winning >= 4 seats in the same county.
 * - Rule 2: Resolves same-precinct Judge+Inspector collisions by keeping Judge and holding
 *   Inspector open.
 * - Rule 5: Drops any candidate carrying personal contact data.
 */
export function resolvePaPrecinctContests(
  contests: readonly PaBoardContest[],
  opts: {
    readonly precinctIndex?: PrecinctIndex | null;
    /** Minimum votes required for a write-in winner that is not accepted-in-writing or lot-drawn. Default 2. */
    readonly minWriteInVotes?: number;
    /** Max seats one write-in person may win in a single county before all are held back. Default 4. */
    readonly maxWriteInSeatsPerCounty?: number;
  } = {},
): PaResolutionSummary {
  const precinctIndex = opts.precinctIndex ?? null;
  const minWriteInVotes = opts.minWriteInVotes ?? 2;
  const maxWriteInSeatsPerCounty = opts.maxWriteInSeatsPerCounty ?? 4;

  const held: PaHeldEntry[] = [];
  let duplicateContestsDropped = 0;

  // Step 1 (Rule 3 + Rule 1): Resolve precinct identity and deduplicate duplicate contests.
  type ResolvedContest = {
    readonly contest: PaBoardContest;
    readonly precinctName: string;
    readonly precinctCode: string | null;
    readonly districtKey: string | null;
    readonly key: string;
  };
  const deduped = new Map<string, ResolvedContest | 'conflict'>();

  for (const contest of contests) {
    const stateCode =
      contest.precinctCode !== undefined &&
      contest.precinctCode !== null &&
      /^\d+$/u.test(contest.precinctCode)
        ? contest.precinctCode
        : null;
    const matched = matchPrecinctStrictly(
      contest.countyGeoid,
      contest.rawPrecinct,
      stateCode,
      precinctIndex,
    );
    if (matched.kind === 'rejected') {
      held.push({
        countyGeoid: contest.countyGeoid,
        countyName: contest.countyName,
        role: contest.role,
        precinctLabel: contest.rawPrecinct,
        reason: matched.reason,
        candidateName: null,
        vacancyNote: PA_ELECTION_BOARD_VACANCY_NOTE,
      });
      continue;
    }

    const key = `${contest.countyGeoid}|${matched.districtKey ?? matched.name}|${contest.role}`;
    const existing = deduped.get(key);
    if (existing === undefined) {
      deduped.set(key, {
        contest,
        precinctName: matched.name,
        precinctCode: matched.code,
        districtKey: matched.districtKey,
        key,
      });
    } else if (existing === 'conflict') {
      duplicateContestsDropped += 1;
    } else if (ballotTalliesAgree(existing.contest, contest)) {
      // Exact or subset duplicate printed twice (e.g., Tioga summary + precinct copies): keep
      // the richer copy (with named write-ins) and drop the duplicate cleanly.
      duplicateContestsDropped += 1;
      if (contestRichness(contest) > contestRichness(existing.contest)) {
        deduped.set(key, {
          contest,
          precinctName: matched.name,
          precinctCode: matched.code,
          districtKey: matched.districtKey,
          key,
        });
      }
    } else {
      // Conflicting tallies for the same precinct+role: hold rather than guess.
      deduped.set(key, 'conflict');
      held.push({
        countyGeoid: contest.countyGeoid,
        countyName: contest.countyName,
        role: contest.role,
        precinctLabel: matched.name,
        reason: 'duplicate_contest_conflict',
        candidateName: null,
        vacancyNote: PA_ELECTION_BOARD_VACANCY_NOTE,
      });
    }
  }

  // Step 2 (Rule 4 + Rule 5): Pick deterministic winners per contest.
  const provisional: PaSeatedOfficer[] = [];

  for (const entry of deduped.values()) {
    if (entry === 'conflict') continue;
    const { contest, precinctName, precinctCode, districtKey } = entry;
    const seats = contest.role === 'judge' ? 1 : 2;

    // Aggregate normalized candidates by personKey within one contest so one person cannot take
    // both Inspector seats or double-count across ballot + write-in lines.
    type AggCandidate = {
      readonly holder: HolderName;
      readonly personKey: string;
      votes: number;
      party: 'democratic' | 'republican' | 'libertarian' | 'green' | null;
      isWriteIn: boolean;
      acceptedOrLotWinner: boolean;
      lotNumber: number | null;
      declaredPosition: 'majority' | 'minority' | null;
    };
    const byPerson = new Map<string, AggCandidate>();

    for (const c of contest.candidates) {
      if (isUnnamedWriteInLabel(c.rawName)) continue;
      if (DECLINED_OR_NON_HOLDER_PATTERN.test(c.rawName)) {
        held.push({
          countyGeoid: contest.countyGeoid,
          countyName: contest.countyName,
          role: contest.role,
          precinctLabel: precinctName,
          reason: 'declined_or_vacant',
          candidateName: null,
          vacancyNote: PA_ELECTION_BOARD_VACANCY_NOTE,
        });
        continue;
      }
      const parsed = normalizeOfficerName(c.rawName);
      if (parsed === null) continue;
      const pKey = nameKey(parsed.first, parsed.last);
      if (pKey === null) continue;
      const existing = byPerson.get(pKey);
      // A party mark on a write-in list indicates who wrote the name in, never the person's party.
      const effectiveParty = c.isWriteIn ? null : c.party;
      if (existing === undefined) {
        byPerson.set(pKey, {
          holder: parsed,
          personKey: pKey,
          votes: c.votes,
          party: effectiveParty,
          isWriteIn: c.isWriteIn,
          acceptedOrLotWinner: c.acceptedOrLotWinner === true,
          lotNumber: c.lotNumber ?? null,
          declaredPosition: c.declaredPosition ?? null,
        });
      } else {
        existing.votes += c.votes;
        if (existing.party === null && effectiveParty !== null) existing.party = effectiveParty;
        if (!c.isWriteIn) existing.isWriteIn = false;
        if (c.acceptedOrLotWinner === true) existing.acceptedOrLotWinner = true;
        if (
          c.lotNumber !== undefined &&
          (existing.lotNumber === null || c.lotNumber < existing.lotNumber)
        ) {
          existing.lotNumber = c.lotNumber;
        }
        if (existing.declaredPosition === null && c.declaredPosition !== undefined) {
          existing.declaredPosition = c.declaredPosition;
        }
      }
    }

    const candidates = [...byPerson.values()].filter((c) => c.votes > 0 || c.acceptedOrLotWinner);
    if (candidates.length === 0) {
      held.push({
        countyGeoid: contest.countyGeoid,
        countyName: contest.countyName,
        role: contest.role,
        precinctLabel: precinctName,
        reason: contest.unresolvedWriteInVotes > 0 ? 'unnamed_write_in' : 'no_votes',
        candidateName: null,
        vacancyNote: PA_ELECTION_BOARD_VACANCY_NOTE,
      });
      continue;
    }

    // Sort descending by votes; for tied votes, a settled casting-of-lots winner (lower lotNumber)
    // ranks ahead of non-winners.
    candidates.sort((a, b) => {
      if (b.votes !== a.votes) return b.votes - a.votes;
      if (a.lotNumber !== null && b.lotNumber !== null) return a.lotNumber - b.lotNumber;
      if (a.acceptedOrLotWinner !== b.acceptedOrLotWinner) {
        return a.acceptedOrLotWinner ? -1 : 1;
      }
      if (a.declaredPosition !== b.declaredPosition) {
        if (a.declaredPosition === 'majority') return -1;
        if (b.declaredPosition === 'majority') return 1;
      }
      return a.personKey < b.personKey ? -1 : a.personKey > b.personKey ? 1 : 0;
    });

    // Determine winners cleanly without breaking ties arbitrarily.
    const winners: AggCandidate[] = [];
    let i = 0;
    while (i < candidates.length && winners.length < seats) {
      const current = candidates[i];
      if (current === undefined) break;

      // Group candidates tied at the exact same vote count (unless lot-settled or declared-winners-only).
      let j = i + 1;
      while (j < candidates.length && candidates[j]?.votes === current.votes) {
        j += 1;
      }
      const tieGroup = candidates.slice(i, j);
      const remainingSeats = seats - winners.length;

      if (tieGroup.length <= remainingSeats) {
        // Every member of this tie group fits into the remaining open seats (e.g., two tied
        // candidates for 2 Inspector seats both win under Election Code sec. 403!).
        winners.push(...tieGroup);
        i = j;
        continue;
      }

      // More candidates tied at the boundary than remaining seats: check if Casting of Lots or
      // explicit accepted/declared winners settled the tie.
      const lotSettled = tieGroup
        .filter((c) => c.lotNumber !== null)
        .sort((a, b) => (a.lotNumber ?? 9999) - (b.lotNumber ?? 9999));
      if (lotSettled.length >= remainingSeats) {
        // Verify lowest drawn numbers are themselves distinct at the boundary.
        const cutoffLot = lotSettled[remainingSeats - 1]?.lotNumber;
        const nextLot = lotSettled[remainingSeats]?.lotNumber;
        if (cutoffLot !== undefined && cutoffLot !== nextLot) {
          winners.push(...lotSettled.slice(0, remainingSeats));
          break;
        }
      }

      const explicitlyMarked = tieGroup.filter((c) => c.acceptedOrLotWinner);
      if (explicitlyMarked.length > 0 && explicitlyMarked.length <= remainingSeats) {
        winners.push(...explicitlyMarked);
        break;
      }

      // Unresolved tie: hold the tied seat(s) open.
      held.push({
        countyGeoid: contest.countyGeoid,
        countyName: contest.countyName,
        role: contest.role,
        precinctLabel: precinctName,
        reason: 'tie',
        candidateName: tieGroup.map((c) => c.holder.full).join(' / '),
        vacancyNote: PA_ELECTION_BOARD_VACANCY_NOTE,
      });
      break;
    }

    // Apply unresolved write-in pool and minimum write-in vote checks to each provisional winner.
    for (let seatIdx = 0; seatIdx < winners.length; seatIdx += 1) {
      const winner = winners[seatIdx];
      if (winner === undefined) continue;

      // Unresolved write-in pool check: if unnamed write-ins >= candidate votes (and the candidate
      // is not an accepted/lot/declared winner), an unnamed write-in could have beaten or tied them.
      if (
        !contest.declaredWinnersOnly &&
        !winner.acceptedOrLotWinner &&
        contest.unresolvedWriteInVotes > 0 &&
        winner.votes <= contest.unresolvedWriteInVotes
      ) {
        held.push({
          countyGeoid: contest.countyGeoid,
          countyName: contest.countyName,
          role: contest.role,
          precinctLabel: precinctName,
          reason: 'unnamed_write_in',
          candidateName: winner.holder.full,
          vacancyNote: PA_ELECTION_BOARD_VACANCY_NOTE,
        });
        continue;
      }

      // Minimum write-in votes check (default >= 2 votes unless accepted in writing / lot-drawn / declared winner).
      if (
        winner.isWriteIn &&
        !winner.acceptedOrLotWinner &&
        !contest.declaredWinnersOnly &&
        winner.votes < minWriteInVotes
      ) {
        held.push({
          countyGeoid: contest.countyGeoid,
          countyName: contest.countyName,
          role: contest.role,
          precinctLabel: precinctName,
          reason: 'single_write_in_vote',
          candidateName: winner.holder.full,
          vacancyNote: PA_ELECTION_BOARD_VACANCY_NOTE,
        });
        continue;
      }

      const position: PaBoardSeatPosition =
        contest.role === 'judge'
          ? 'Judge of Elections'
          : winner.declaredPosition === 'minority'
            ? 'Minority Inspector'
            : winner.declaredPosition === 'majority'
              ? 'Majority Inspector'
              : seatIdx === 0
                ? 'Majority Inspector'
                : 'Minority Inspector';

      provisional.push({
        countyGeoid: contest.countyGeoid,
        countyName: contest.countyName,
        role: contest.role,
        position,
        precinctName,
        precinctCode,
        districtKey,
        holder: winner.holder,
        personKey: winner.personKey,
        party: winner.party,
        votes: winner.votes,
        isWriteIn: winner.isWriteIn,
        selection: 'elected',
        sourceUrl: contest.sourceUrl,
        asOf: contest.asOf,
        quote: [
          `${contest.countyName} County`,
          position,
          precinctName,
          winner.holder.full,
          winner.votes > 0 ? `${String(winner.votes)} votes` : 'declared winner',
        ].join(SEP),
      });
    }
  }

  // Step 3 (Rule 4 abuse filter): Hold any write-in name winning >= 4 seats in the same county.
  const writeInCountsByCountyPerson = new Map<string, number>();
  for (const officer of provisional) {
    if (!officer.isWriteIn) continue;
    const k = `${officer.countyGeoid}|${officer.personKey}`;
    writeInCountsByCountyPerson.set(k, (writeInCountsByCountyPerson.get(k) ?? 0) + 1);
  }
  const afterAbuseFilter: PaSeatedOfficer[] = [];
  for (const officer of provisional) {
    if (
      officer.isWriteIn &&
      (writeInCountsByCountyPerson.get(`${officer.countyGeoid}|${officer.personKey}`) ?? 0) >=
        maxWriteInSeatsPerCounty
    ) {
      held.push({
        countyGeoid: officer.countyGeoid,
        countyName: officer.countyName,
        role: officer.role,
        precinctLabel: officer.precinctName,
        reason: 'write_in_four_or_more_seats',
        candidateName: officer.holder.full,
        vacancyNote: PA_ELECTION_BOARD_VACANCY_NOTE,
      });
      continue;
    }
    afterAbuseFilter.push(officer);
  }

  // Step 4 (Rule 2): One seat for one person per precinct — Judge beats Inspector.
  const { seated, heldDouble } = enforceOneSeatPerPersonPerPrecinct(afterAbuseFilter);
  held.push(...heldDouble);

  return { seated, held, duplicateContestsDropped };
}

/**
 * Rule 2: A person cannot serve as both Judge of Elections and Inspector of Elections in the same
 * precinct (or hold two Inspector seats in the same precinct). Keeps Judge of Elections and holds
 * the colliding Inspector seat open. Shared by both county election results and Philadelphia.
 */
export function enforceOneSeatPerPersonPerPrecinct(officers: readonly PaSeatedOfficer[]): {
  readonly seated: readonly PaSeatedOfficer[];
  readonly heldDouble: readonly PaHeldEntry[];
} {
  const judgesByPrecinctPerson = new Set<string>();
  for (const o of officers) {
    if (o.role === 'judge') {
      const pId = o.districtKey ?? o.precinctName;
      judgesByPrecinctPerson.add(`${o.countyGeoid}|${pId}|${o.personKey}`);
    }
  }

  const seenInspectors = new Set<string>();
  const seated: PaSeatedOfficer[] = [];
  const heldDouble: PaHeldEntry[] = [];

  for (const o of officers) {
    const pId = o.districtKey ?? o.precinctName;
    const key = `${o.countyGeoid}|${pId}|${o.personKey}`;
    if (o.role === 'inspector') {
      if (judgesByPrecinctPerson.has(key) || seenInspectors.has(key)) {
        heldDouble.push({
          countyGeoid: o.countyGeoid,
          countyName: o.countyName,
          role: o.role,
          precinctLabel: o.precinctName,
          reason: 'double_office_same_precinct',
          candidateName: o.holder.full,
          vacancyNote: PA_ELECTION_BOARD_VACANCY_NOTE,
        });
        continue;
      }
      seenInspectors.add(key);
    }
    seated.push(o);
  }

  return { seated, heldDouble };
}

/** Converts resolved `PaSeatedOfficer` entries into schema-safe, zero-PII `DirectoryRow`s. */
export function officersToDirectoryRows(
  officers: readonly PaSeatedOfficer[],
  directory: string,
  readOn: string,
  pageUrl?: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const draft: DirectoryRow[] = [];
  for (const o of officers) {
    const isPhila = o.countyGeoid === '42101';
    const officeTitle = o.role === 'judge' ? 'Judge of Elections' : 'Inspector of Elections';
    const unitName = isPhila ? 'Philadelphia' : `${o.countyName} County`;
    const unitKind = isPhila ? 'city' : 'county';
    const seatLabel = o.precinctCode ? `${o.precinctName} [${o.precinctCode}]` : o.precinctName;

    draft.push(
      directoryRow({
        directory,
        unit: {
          state: 'PA',
          name: unitName,
          kind: unitKind,
          county: isPhila ? 'Philadelphia' : o.countyName,
        },
        officeTitle,
        seat: seatLabel,
        holder: o.holder,
        role: o.position,
        party: o.party,
        selection: o.selection,
        termStart: PA_ELECTION_BOARD_TERM_START,
        termEnd: PA_ELECTION_BOARD_TERM_END,
        termYears: 4,
        sourceUrl: pageUrl ?? o.sourceUrl,
        bodyPage: o.sourceUrl,
        quote: o.quote,
        readOn,
        asOf: o.asOf,
      }),
    );
  }
  return cleanRows(draft);
}

// ---------------------------------------------------------------------------
// Format 1: Philadelphia Current Election Board Workers (HTML + XLSX, Rule 5)
// ---------------------------------------------------------------------------

/**
 * Discovers the current election board workers `.xlsx` link and ISO as-of date from
 * `https://vote.phila.gov/voting/current-elected-officials/current-election-board-workers/`.
 */
export function parsePhiladelphiaBoardPage(html: string): {
  readonly xlsxUrl: string;
  readonly asOf: string | null;
} | null {
  const $ = load(html);
  const hrefs = $('a[href]')
    .toArray()
    .map((el) => ($(el).attr('href') ?? '').trim())
    .filter((h) => h !== '');
  const foundHref =
    hrefs.find((href) => /current_election_board.*\.xlsx?(?:\?|$)/iu.test(href)) ??
    hrefs.find((href) => /\.xlsx?(?:\?|$)/iu.test(href) && /board|election/iu.test(href)) ??
    null;
  if (foundHref === null) return null;
  const xlsxUrl = foundHref.startsWith('http')
    ? foundHref.replace(/^http:\/\//iu, 'https://')
    : new URL(foundHref, PHILADELPHIA_PAGE_URL).toString();

  // Extract dated filename `MM.DD.YYYY` or `MM_DD_YYYY` -> `YYYY-MM-DD`.
  const dateMatch = /(\d{2})[._-](\d{2})[._-](20\d{2})/u.exec(xlsxUrl);
  let asOf: string | null = null;
  if (dateMatch?.[1] && dateMatch[2] && dateMatch[3]) {
    asOf = `${dateMatch[3]}-${dateMatch[1]}-${dateMatch[2]}`;
  }
  return { xlsxUrl, asOf };
}

/**
 * Parses Philadelphia's Current Election Board Workers `.xlsx` workbook strictly in memory.
 * Rule 5 ZERO-PII: explicitly reads ONLY `Precint` / `Ward` / `Division`, `Position`, `Name`,
 * and checks `Notes` strictly for court-appointment markers. Columns `Address`, `City, State`,
 * and `Zip` are NEVER accessed or read.
 * Rule 2: holds any Inspector seat when the same person is also listed as Judge of the same division.
 */
export async function parsePhiladelphiaBoardWorkbook(
  bytes: Uint8Array,
  opts: {
    readonly sourceUrl: string;
    readonly asOf: string;
    readonly readOn: string;
    readonly precinctIndex?: PrecinctIndex | null;
  },
): Promise<{
  readonly officers: readonly PaSeatedOfficer[];
  readonly held: readonly PaHeldEntry[];
  readonly totalRowsRead: number;
  readonly courtAppointedCount: number;
}> {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const ab = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  await book.xlsx.load(ab);
  const sheet = book.worksheets[0];
  if (!sheet || sheet.rowCount < 2) {
    throw new Error('Philadelphia election board workbook is empty');
  }

  // Locate ONLY the safe columns by header name; never read Address, City/State, Zip, Phone, or Email.
  const headerRow = sheet.getRow(1);
  let precinctCol = -1;
  let wardCol = -1;
  let divisionCol = -1;
  let positionCol = -1;
  let nameCol = -1;
  let notesCol = -1;

  for (let c = 1; c <= sheet.columnCount; c += 1) {
    const h = words(headerRow.getCell(c).text).toLowerCase();
    if (h === 'precint' || h === 'precinct') precinctCol = c;
    else if (h === 'ward') wardCol = c;
    else if (h === 'division' || h === 'div') divisionCol = c;
    else if (h === 'position' || h === 'office') positionCol = c;
    else if (h === 'name') nameCol = c;
    else if (h === 'notes' || h === 'note') notesCol = c;
  }
  if (
    positionCol === -1 ||
    nameCol === -1 ||
    (precinctCol === -1 && (wardCol === -1 || divisionCol === -1))
  ) {
    throw new Error('Philadelphia election board workbook missing required safe columns');
  }

  const rawOfficers: PaSeatedOfficer[] = [];
  const held: PaHeldEntry[] = [];
  let totalRowsRead = 0;
  let courtAppointedCount = 0;

  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const rawPos = words(row.getCell(positionCol).text).toUpperCase();
    const rawName = words(row.getCell(nameCol).text);
    if (rawPos === '' && rawName === '') continue;
    totalRowsRead += 1;

    let wardNum: number | null = null;
    let divNum: number | null = null;
    if (wardCol !== -1 && divisionCol !== -1) {
      const wTxt = words(row.getCell(wardCol).text);
      const dTxt = words(row.getCell(divisionCol).text);
      if (/^\d{1,2}$/u.test(wTxt) && /^\d{1,2}$/u.test(dTxt)) {
        wardNum = Number(wTxt);
        divNum = Number(dTxt);
      }
    }
    if ((wardNum === null || divNum === null) && precinctCol !== -1) {
      const pTxt = words(row.getCell(precinctCol).text);
      const m = /^0*(\d{1,2})[- ]0*(\d{1,2})$/u.exec(pTxt);
      if (m?.[1] && m[2]) {
        wardNum = Number(m[1]);
        divNum = Number(m[2]);
      }
    }
    if (wardNum === null || divNum === null || wardNum < 1 || divNum < 1) continue;

    let role: PaBoardRole;
    let position: PaBoardSeatPosition;
    if (/JUDGE/u.test(rawPos)) {
      role = 'judge';
      position = 'Judge of Elections';
    } else if (/MAJORITY/u.test(rawPos)) {
      role = 'inspector';
      position = 'Majority Inspector';
    } else if (/MINORITY/u.test(rawPos)) {
      role = 'inspector';
      position = 'Minority Inspector';
    } else if (/INSPECTOR/u.test(rawPos)) {
      role = 'inspector';
      position = 'Majority Inspector';
    } else {
      continue;
    }

    const holder = normalizeOfficerName(rawName);
    if (holder === null) continue;

    // Inspect Notes column strictly for court-appointment indicator; never copy arbitrary note text.
    const rawNote = notesCol !== -1 ? words(row.getCell(notesCol).text) : '';
    const isAppointed = /\b(?:court|appoint|order)\b/iu.test(rawNote);
    if (isAppointed) courtAppointedCount += 1;

    const divLabel = `${String(wardNum).padStart(2, '0')}-${String(divNum).padStart(2, '0')}`;
    const stateLabel = `PHILADELPHIA WARD ${String(wardNum)} PRECINCT ${String(divNum)}`;
    const matched = matchPrecinctStrictly('42101', divLabel, null, opts.precinctIndex ?? null);
    if (matched.kind === 'rejected') {
      held.push({
        countyGeoid: '42101',
        countyName: 'Philadelphia',
        role,
        precinctLabel: divLabel,
        reason: matched.reason,
        candidateName: holder.full,
        vacancyNote: PA_ELECTION_BOARD_VACANCY_NOTE,
      });
      continue;
    }

    rawOfficers.push({
      countyGeoid: '42101',
      countyName: 'Philadelphia',
      role,
      position,
      precinctName: matched.districtKey !== null ? matched.name : stateLabel,
      precinctCode: matched.code,
      districtKey: matched.districtKey,
      holder,
      personKey: nameKey(holder.first, holder.last) ?? holder.full.toLowerCase(),
      party: null,
      votes: null,
      isWriteIn: false,
      selection: isAppointed ? 'appointed' : 'elected',
      sourceUrl: opts.sourceUrl,
      asOf: opts.asOf,
      quote: [
        'Philadelphia Current Election Board Workers',
        divLabel,
        position,
        holder.full,
        isAppointed ? 'Court Appointed' : 'Elected',
      ].join(SEP),
    });
  }

  // Rule 2: Enforce one seat per person per division (62 dual-listed workers in Philadelphia).
  const { seated, heldDouble } = enforceOneSeatPerPersonPerPrecinct(rawOfficers);
  held.push(...heldDouble);

  return { officers: seated, held, totalRowsRead, courtAppointedCount };
}

// ---------------------------------------------------------------------------
// Format 2: Electionware Summary Results PDFs & Write-In Reports (24+ counties)
// ---------------------------------------------------------------------------

function parseVoteInt(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

/**
 * Parses lines extracted from an ES&S Electionware Summary Results Report PDF (used by Adams,
 * Beaver, Berks, Blair, Butler, Cameron, Centre, Chester, Elk, Huntingdon, Indiana, Juniata,
 * Lackawanna, Lawrence, Lebanon, Lehigh, Mercer, Mifflin, Montour, Northampton, Northumberland,
 * Schuylkill, Snyder, Somerset, Tioga, Venango, Washington).
 */
export function parseElectionwareSummaryLines(
  lines: readonly string[],
  spec: Pick<PaCountySourceSpec, 'countyGeoid' | 'countyName' | 'url' | 'declaredWinners'>,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const contests: PaBoardContest[] = [];
  let current: {
    role: PaBoardRole;
    rawPrecinct: string;
    precinctCode: string | null;
    candidates: PaCandidateTally[];
    writeInTotals: number;
    notAssigned: number;
    scattered: number;
    hasNamedWriteIns: boolean;
  } | null = null;

  const flush = () => {
    if (current === null) return;
    // Keep unnamed write-in votes (`Not Assigned` or unassigned portion of `Write-In Totals`)
    // even when one or more named `Write-In: <Name>` lines exist, so a named write-in with fewer
    // or equal votes than the unnamed write-in pool is held rather than seated without proof.
    const namedWriteInVotes = current.candidates
      .filter((c) => c.isWriteIn)
      .reduce((sum, c) => sum + c.votes, 0);
    const unresolved = Math.max(
      current.notAssigned,
      Math.max(0, current.writeInTotals - namedWriteInVotes - current.scattered),
    );
    const openSeats =
      (current.role === 'judge' ? 1 : 2) - current.candidates.filter((c) => !c.isWriteIn).length;
    const fits = current.candidates.filter((c) => c.isWriteIn).length <= Math.max(0, openSeats);
    contests.push({
      countyGeoid: spec.countyGeoid,
      countyName: spec.countyName,
      role: current.role,
      rawPrecinct: current.rawPrecinct,
      precinctCode: current.precinctCode,
      candidates: current.candidates,
      unresolvedWriteInVotes: unresolved,
      hasNamedWriteIns: current.hasNamedWriteIns,
      declaredWinnersOnly: spec.declaredWinners === true && fits,
      sourceUrl: spec.url,
      asOf,
    });
    current = null;
  };

  const NOISE_HEADER =
    /^(?:Summary Results Report|Election Summary|OFFICIAL RESULTS|UNOFFICIAL RESULTS|CERTIFIED RESULTS|STATISTICS|Statistics|Precincts Reporting|Vote For \d+|TOTAL\b|Provisional|Absentee|Mail|Election Day|Overvotes|Undervotes|Contest Totals|Total Votes Cast|Page \d+|Run Date|Report Generated|MUNICIPAL|GENERAL ELECTION|General\s+November|November \d|4 November)/iu;

  for (let i = 0; i < lines.length; i += 1) {
    let line = words(lines[i] ?? '');
    if (line === '') continue;

    // Detect start of any contest (either a board contest we keep, or a non-board contest that
    // ends the current board contest).
    const maybeBoard = parseBoardContestHeading(line);
    if (maybeBoard !== null && !/^\d+\s+\d+/u.test(line) && !/^Write-In/iu.test(line)) {
      flush();
      current = {
        role: maybeBoard.role,
        rawPrecinct: maybeBoard.rawPrecinct,
        precinctCode: maybeBoard.precinctCode,
        candidates: [],
        writeInTotals: 0,
        notAssigned: 0,
        scattered: 0,
        hasNamedWriteIns: false,
      };
      continue;
    }

    // Flush when hitting a non-board contest header followed by `Vote For`.
    const nextLine = words(lines[i + 1] ?? '');
    if (
      current !== null &&
      /^Vote\s+For\s+\d+$/iu.test(nextLine) &&
      !NOISE_HEADER.test(line) &&
      maybeBoard === null
    ) {
      flush();
      continue;
    }

    if (current === null) continue;
    if (/^(?:Total Votes Cast|Contest Totals|Overvotes|Undervotes)\b/iu.test(line)) {
      continue;
    }
    if (NOISE_HEADER.test(line)) continue;

    // Write-In Totals line: `Write-In Totals 28 27 1 0` (optionally with vote % column).
    const wiTotals = /^Write[- ]?In\s+Totals?\s+([\d,]+)(?:\s|$)/iu.exec(line);
    if (wiTotals?.[1] !== undefined) {
      current.writeInTotals = Math.max(current.writeInTotals, parseVoteInt(wiTotals[1]));
      continue;
    }

    // Not Assigned line: `Not Assigned 14 4 10 0`
    const notAssigned = /^Not\s+Assigned\s+([\d,]+)(?:\s|$)/iu.exec(line);
    if (notAssigned?.[1] !== undefined) {
      current.notAssigned = Math.max(current.notAssigned, parseVoteInt(notAssigned[1]));
      continue;
    }

    // A long write-in name breaks across lines: `Write-In: JANE 12 10 2 0` / `DOE`, or `Write-In: 12 10 2 0` / `JANE DOE`.
    if (
      /^(?:(?:DEM|REP|Dem|Rep|D\/R|R\/D|DEM\/REP|REP\/DEM|Dem\/Rep|Rep\/Dem|LIB|Lib|LBR|GRN|IND|NON)\s+)?Write[- ]?In\s*:/iu.test(
        line,
      )
    ) {
      let joined = '';
      let k = i + 1;
      while (k < lines.length && k <= i + 3) {
        const more = words(lines[k] ?? '');
        if (
          !/^[A-Za-z][A-Za-z'’.,\-\s()]*$/u.test(more) ||
          NOISE_HEADER.test(more) ||
          /^(?:Write|Not Assigned|Total|Contest|JUDGE|INSPECTOR|REP\b|DEM\b)/iu.test(more) ||
          parseBoardContestHeading(more) !== null ||
          /^Vote\s+For/iu.test(words(lines[k + 1] ?? ''))
        ) {
          break;
        }
        joined += ` ${more}`;
        k += 1;
      }
      if (joined !== '') {
        const parts =
          /^((?:(?:DEM|REP|Dem|Rep|D\/R|R\/D|DEM\/REP|REP\/DEM|Dem\/Rep|Rep\/Dem|LIB|Lib|LBR|GRN|IND|NON)\s+)?Write[- ]?In\s*:)\s*(.*?)\s*((?:[\d,]+)(?:\s+[\d,.%]+)*)$/iu.exec(
            line,
          );
        if (parts?.[1] !== undefined && parts[2] !== undefined && parts[3] !== undefined) {
          line = `${parts[1]} ${parts[2]}${joined} ${parts[3]}`;
        }
      }
    }

    // Named write-in line: `Write-In: Jane Doe 12 10 2 0` or `Rep Write-In: Jane Doe 12 10 2 0`.
    // A party mark on a write-in line reflects who wrote the name in, never the person's party.
    const wiNamed =
      /^(?:(?:DEM|REP|Dem|Rep|D\/R|R\/D|DEM\/REP|REP\/DEM|Dem\/Rep|Rep\/Dem|LIB|Lib|LBR|GRN|IND|NON)\s+)?Write[- ]?In\s*:\s*(.+?)\s+([\d,]+)(?:\s+[\d,.%]+)*$/iu.exec(
        line,
      );
    if (wiNamed?.[1] !== undefined && wiNamed[2] !== undefined) {
      const rawCandidate = wiNamed[1].trim();
      const votes = parseVoteInt(wiNamed[2]);
      current.hasNamedWriteIns = true;
      if (/^scat(?:tered)?\b/iu.test(rawCandidate)) current.scattered += votes;
      if (!isUnnamedWriteInLabel(rawCandidate)) {
        const declaredPosition = /\(Majority\)/iu.test(rawCandidate)
          ? 'majority'
          : /\(Minority\)/iu.test(rawCandidate)
            ? 'minority'
            : undefined;
        current.candidates.push({
          rawName: rawCandidate,
          votes,
          party: null,
          isWriteIn: true,
          declaredPosition,
        });
      }
      continue;
    }

    // Ballot candidate line: `[DEM|REP|Dem|Rep|D/R|LIB|GRN] CANDIDATE NAME <TOTAL> <ED> <MAIL> <PROV>`
    const candMatch =
      /^(?:(?<party>DEM|REP|Dem|Rep|D\/R|R\/D|DEM\/REP|REP\/DEM|Dem\/Rep|Rep\/Dem|LIB|Lib|LBR|GRN|IND|NON)\s+)?(?<name>[A-Za-z][A-Za-z'’.,\-\s()]+?)\s+(?<votes>[\d,]+)(?:\s+[\d,.%]+){1,4}$/u.exec(
        line,
      );
    if (candMatch?.groups?.['name'] !== undefined && candMatch.groups['votes'] !== undefined) {
      const rawName = candMatch.groups['name'].trim();
      if (NOISE_HEADER.test(rawName) || isUnnamedWriteInLabel(rawName)) continue;
      const votes = parseVoteInt(candMatch.groups['votes']);
      const party = normalizePaParty(candMatch.groups['party']?.toUpperCase());
      const declaredPosition = /\(Majority\)/iu.test(rawName)
        ? 'majority'
        : /\(Minority\)/iu.test(rawName)
          ? 'minority'
          : undefined;
      current.candidates.push({
        rawName,
        votes,
        party,
        isWriteIn: false,
        declaredPosition,
      });
    }
  }
  flush();
  return contests;
}

/**
 * Parses an Electionware `Write-in Names Report` PDF (e.g., Lackawanna `WI.CERT.GEN25.pdf`
 * including `**WINNER` lot markers, and Lawrence County's write-in names report).
 */
export function parseElectionwareWriteInReportLines(
  lines: readonly string[],
  spec: Pick<PaCountySourceSpec, 'countyGeoid' | 'countyName' | 'url'>,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const contests: PaBoardContest[] = [];
  let current: {
    role: PaBoardRole;
    rawPrecinct: string;
    precinctCode: string | null;
    candidates: PaCandidateTally[];
    notAssigned: number;
  } | null = null;

  const flush = () => {
    if (current === null) return;
    contests.push({
      countyGeoid: spec.countyGeoid,
      countyName: spec.countyName,
      role: current.role,
      rawPrecinct: current.rawPrecinct,
      precinctCode: current.precinctCode,
      candidates: current.candidates,
      unresolvedWriteInVotes: current.notAssigned,
      hasNamedWriteIns: true,
      sourceUrl: spec.url,
      asOf,
    });
    current = null;
  };

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (
      line === '' ||
      /^(?:Write-in Names Report|Heading Candidate Name|Electionware|Page \d+)/iu.test(line)
    ) {
      continue;
    }

    const headingMatch = /^(.+?)\s+Total\s+Write[- ]?In\s+Votes\s*:\s*([\d,]+)$/iu.exec(line);
    if (headingMatch?.[1] !== undefined) {
      flush();
      const board = parseBoardContestHeading(headingMatch[1]);
      if (board !== null) {
        current = {
          role: board.role,
          rawPrecinct: board.rawPrecinct,
          precinctCode: board.precinctCode,
          candidates: [],
          notAssigned: 0,
        };
      }
      continue;
    }

    if (current === null) continue;
    const naMatch = /^Not\s+Assigned\s+([\d,]+)$/iu.exec(line);
    if (naMatch?.[1] !== undefined) {
      current.notAssigned = parseVoteInt(naMatch[1]);
      continue;
    }

    const rowMatch = /^(.+?)\s+([\d,]+)$/u.exec(line);
    if (rowMatch?.[1] !== undefined && rowMatch[2] !== undefined) {
      const rawName = rowMatch[1].trim();
      const votes = parseVoteInt(rowMatch[2]);
      if (isUnnamedWriteInLabel(rawName)) continue;
      const isStarWinner = /\*\*WINNER/iu.test(rawName);
      current.candidates.push({
        rawName,
        votes,
        party: null,
        isWriteIn: true,
        acceptedOrLotWinner: isStarWinner,
      });
    }
  }
  flush();
  return contests;
}

// ---------------------------------------------------------------------------
// Format 3: Dominion Summary Results PDFs (Armstrong, Bedford, Carbon, Clarion,
// Crawford, Jefferson, Montgomery, Warren)
// ---------------------------------------------------------------------------

export function parseDominionSummaryLines(
  lines: readonly string[],
  spec: Pick<PaCountySourceSpec, 'countyGeoid' | 'countyName' | 'url'>,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const contests: PaBoardContest[] = [];
  let current: {
    role: PaBoardRole;
    rawPrecinct: string;
    precinctCode: string | null;
    candidates: PaCandidateTally[];
    unresolvedWriteIn: number;
    hasNamedWriteIns: boolean;
  } | null = null;

  const flush = () => {
    if (current === null) return;
    contests.push({
      countyGeoid: spec.countyGeoid,
      countyName: spec.countyName,
      role: current.role,
      rawPrecinct: current.rawPrecinct,
      precinctCode: current.precinctCode,
      candidates: current.candidates,
      unresolvedWriteInVotes: current.hasNamedWriteIns ? 0 : current.unresolvedWriteIn,
      hasNamedWriteIns: current.hasNamedWriteIns,
      sourceUrl: spec.url,
      asOf,
    });
    current = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = words(lines[i] ?? '');
    if (line === '') continue;

    // Detect board contest headings.
    const board = parseBoardContestHeading(line);
    if (board !== null && !/^(?:Candidate|Party|Total|Write-In)/iu.test(line)) {
      flush();
      current = {
        role: board.role,
        rawPrecinct: board.rawPrecinct,
        precinctCode: board.precinctCode,
        candidates: [],
        unresolvedWriteIn: 0,
        hasNamedWriteIns: false,
      };
      continue;
    }

    // Detect non-board contest boundary (`(Vote for N)` on next line).
    const next = words(lines[i + 1] ?? '');
    if (current !== null && /^\(Vote\s+for\s+\d+\)$/iu.test(next) && board === null) {
      flush();
      continue;
    }

    if (current === null) continue;
    if (
      /^(?:Candidate|Party|Election Day|Mail-?In|Absentee|Provisional|Total|Total Votes|Unresolved Write-In|Times Cast|\(Vote for|\d+\/\d+\/\d{4}|Page:)/iu.test(
        line,
      )
    ) {
      const unres = /^Unresolved\s+Write[- ]?In\s+([\d,]+)/iu.exec(line);
      if (unres?.[1] !== undefined) {
        current.unresolvedWriteIn = Math.max(current.unresolvedWriteIn, parseVoteInt(unres[1]));
      }
      continue;
    }

    // Standard single-line Dominion row:
    // `JANE DOE  DEM  120  35  1  156  98.11%` or `JANE DOE  WRITE-IN  4  0  0  4`
    const row =
      /^(?<name>[A-Za-z][A-Za-z'’.,\-\s()]+?)\s+(?:(?<party>DEM|REP|D\/R|R\/D|LIB|LBR|GRN|IND|NON|WRITE-IN|W\/I|WI)\s+)?(?<nums>(?:[\d,]+\s+){0,3}[\d,]+)(?:\s+[\d.]+%)?$/iu.exec(
        line,
      );
    if (row?.groups?.['name'] !== undefined && row.groups['nums'] !== undefined) {
      const rawName = row.groups['name'].trim();
      const nums = row.groups['nums'].trim().split(/\s+/u).map(parseVoteInt);
      // In Dominion tables, the LAST integer before optional `%` is Total.
      const total = nums[nums.length - 1] ?? 0;
      if (isUnnamedWriteInLabel(rawName)) {
        if (/write[- ]?in/iu.test(rawName)) {
          current.unresolvedWriteIn = Math.max(current.unresolvedWriteIn, total);
        }
        continue;
      }
      const partyRaw = row.groups['party'] ?? '';
      const isWriteIn = /^(?:WRITE-IN|W\/?I)$/iu.test(partyRaw) || /^Write[- ]?In/iu.test(rawName);
      if (isWriteIn) current.hasNamedWriteIns = true;
      current.candidates.push({
        rawName,
        votes: total,
        party: isWriteIn ? null : normalizePaParty(partyRaw),
        isWriteIn,
      });
    }
  }
  flush();
  return contests;
}

// ---------------------------------------------------------------------------
// Format 4: Two-Column GEMS Election Summary PDFs (Bradford, Columbia, Susquehanna)
// ---------------------------------------------------------------------------

/** Splits two-column PDF pages left-column-first, then right-column, using PdfItem x coordinates. */
export function splitTwoColumnPdfPages(pages: readonly (readonly PdfItem[])[]): string[] {
  const out: string[] = [];
  for (const page of pages) {
    if (page.length === 0) continue;
    let maxX = 0;
    for (const item of page) {
      if (item.x > maxX) maxX = item.x;
    }
    const midX = maxX > 320 ? maxX / 2 : 300;
    const left = page.filter((it) => it.x < midX);
    const right = page.filter((it) => it.x >= midX);
    for (const col of [left, right]) {
      if (col.length === 0) continue;
      const lines = pdfPagesToLines([col]);
      out.push(...lines);
    }
  }
  return out;
}

export function parseGemsTwoColumnLines(
  lines: readonly string[],
  spec: Pick<PaCountySourceSpec, 'countyGeoid' | 'countyName' | 'url'>,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const contests: PaBoardContest[] = [];
  let current: {
    role: PaBoardRole;
    rawPrecinct: string;
    precinctCode: string | null;
    candidates: PaCandidateTally[];
    unresolvedWriteIn: number;
    hasNamedWriteIns: boolean;
  } | null = null;

  const flush = () => {
    if (current === null) return;
    contests.push({
      countyGeoid: spec.countyGeoid,
      countyName: spec.countyName,
      role: current.role,
      rawPrecinct: current.rawPrecinct,
      precinctCode: current.precinctCode,
      candidates: current.candidates,
      unresolvedWriteInVotes: current.hasNamedWriteIns ? 0 : current.unresolvedWriteIn,
      hasNamedWriteIns: current.hasNamedWriteIns,
      sourceUrl: spec.url,
      asOf,
    });
    current = null;
  };

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    const board = parseBoardContestHeading(line);
    if (board !== null && !/^\d+/.test(line)) {
      flush();
      current = {
        role: board.role,
        rawPrecinct: board.rawPrecinct,
        precinctCode: board.precinctCode,
        candidates: [],
        unresolvedWriteIn: 0,
        hasNamedWriteIns: false,
      };
      continue;
    }

    if (current === null) continue;
    if (
      /^(?:Number of Precincts|Precincts Reporting|Vote For|Total Votes|\d+\s*Total Votes|Times Counted|Registered Voters|Election Summary Report)/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Write-in aggregate line: `Write-in 6 2.44%`
    const wiAgg = /^Write[- ]?in\s+([\d,]+)\s+[\d.]+%$/iu.exec(line);
    if (wiAgg?.[1] !== undefined) {
      current.unresolvedWriteIn = Math.max(current.unresolvedWriteIn, parseVoteInt(wiAgg[1]));
      continue;
    }

    // Candidate line: `DESSA M STABOLESKI (REP) 39 100.00%` or `JANE DOE (W) 12 4.50%`
    const cand =
      /^(?<name>[A-Za-z][A-Za-z'’.,\-\s]+?)(?:\s+\((?<party>DEM|REP|D\/R|R\/D|LIB|GRN|W|WI)\))?\s+(?<votes>[\d,]+)\s+[\d.]+%$/u.exec(
        line,
      );
    if (cand?.groups?.['name'] !== undefined && cand.groups['votes'] !== undefined) {
      const rawName = cand.groups['name'].trim();
      if (isUnnamedWriteInLabel(rawName)) continue;
      const partyRaw = cand.groups['party'] ?? '';
      const isWriteIn = partyRaw === 'W' || partyRaw === 'WI';
      if (isWriteIn) current.hasNamedWriteIns = true;
      current.candidates.push({
        rawName,
        votes: parseVoteInt(cand.groups['votes']),
        party: isWriteIn ? null : normalizePaParty(partyRaw),
        isWriteIn,
      });
    }
  }
  flush();
  return contests;
}

// ---------------------------------------------------------------------------
// Format 5: ClearVote Statement of Votes Cast PDFs (Bucks, Lycoming, Perry, Wayne)
// ---------------------------------------------------------------------------

export function parseClearVoteSovcLines(
  lines: readonly string[],
  spec: Pick<PaCountySourceSpec, 'countyGeoid' | 'countyName' | 'url'>,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const contests: PaBoardContest[] = [];
  let current: {
    role: PaBoardRole;
    rawPrecinct: string;
    precinctCode: string | null;
    candidates: PaCandidateTally[];
    unresolvedWriteIn: number;
  } | null = null;

  const flush = () => {
    if (current === null) return;
    contests.push({
      countyGeoid: spec.countyGeoid,
      countyName: spec.countyName,
      role: current.role,
      rawPrecinct: current.rawPrecinct,
      precinctCode: current.precinctCode,
      candidates: current.candidates,
      unresolvedWriteInVotes: current.unresolvedWriteIn,
      hasNamedWriteIns: false,
      sourceUrl: spec.url,
      asOf,
    });
    current = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = words(lines[i] ?? '');
    if (line === '') continue;

    // ClearVote contest headings carry `(Vote for 1)` on the heading line.
    if (/\(Vote\s+for\s+\d+\)/iu.test(line)) {
      const board = parseBoardContestHeading(line);
      flush();
      if (board !== null) {
        current = {
          role: board.role,
          rawPrecinct: board.rawPrecinct,
          precinctCode: board.precinctCode,
          candidates: [],
          unresolvedWriteIn: 0,
        };
      }
      continue;
    }

    if (current === null) continue;
    if (
      /^(?:Total\b|\d+\s+ballots|\d+\s+precincts\s+reported|All Precincts|Statement of Votes|Official Results|Page \d+|Candidate\b|Choice\b|Over Votes|Under Votes)/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Single-line candidate row: `Arlene F. Ulmer 238 98.35% 213 25` or `Ani Marie Zawadzki 784 436 346 2`
    const row =
      /^(?<name>[A-Za-z][A-Za-z'’.,\-\s()]+?)\s+(?<votes>[\d,]+)(?:\s+[\d.]+%)?(?:\s+[\d,]+)*$/u.exec(
        line,
      );
    if (row?.groups?.['name'] !== undefined && row.groups['votes'] !== undefined) {
      const rawName = row.groups['name'].trim();
      const votes = parseVoteInt(row.groups['votes']);
      if (isUnnamedWriteInLabel(rawName)) {
        if (/write[- ]?in/iu.test(rawName)) {
          current.unresolvedWriteIn = Math.max(current.unresolvedWriteIn, votes);
        }
        continue;
      }
      current.candidates.push({
        rawName,
        votes,
        party: null,
        isWriteIn: false,
      });
    }
  }
  flush();
  return contests;
}

// ---------------------------------------------------------------------------
// Format 6: Casting of Lots PDFs (Montgomery & Beaver)
// ---------------------------------------------------------------------------

export type PaLotDrawEntry = {
  readonly countyGeoid: string;
  readonly role: PaBoardRole;
  readonly rawPrecinct: string;
  readonly candidateName: string;
  readonly lotNumber: number;
  readonly explicitWinner?: boolean;
  readonly declaredPosition?: 'majority' | 'minority' | undefined;
};

/**
 * Parses Montgomery County's Casting of Lots PDF (`OFFICE CANDIDATE NUMBER DRAWN`), e.g.
 * `Abington 15-1 Judge of Election AMANDA GANISZEWSKI 7` and
 * `Abington 2-2 Inspector of Election (MINORITY) EILEEN PASSMAN 5`. Lowest drawn number wins.
 */
export function parseMontgomeryLotsLines(lines: readonly string[]): readonly PaLotDrawEntry[] {
  const out: PaLotDrawEntry[] = [];
  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || /^OFFICE\s+CANDIDATE\s+NUMBER\s+DRAWN/iu.test(line)) continue;

    const m =
      /^(?<precinct>.+?)\s+(?<role>Judge\s+of\s+Elections?|Inspectors?\s+of\s+Elections?)(?:\s+\((?<pos>MAJORITY\s*&\s*MINORITY|MAJORITY|MINORITY)\))?\s+(?<name>[A-Z][A-Z'’.,\-\s]+?)\s+(?<lot>\d{1,3})$/u.exec(
        line,
      );
    if (
      m?.groups?.['precinct'] !== undefined &&
      m.groups['role'] !== undefined &&
      m.groups['name'] !== undefined &&
      m.groups['lot'] !== undefined
    ) {
      const posRaw = m.groups['pos']?.toLowerCase();
      out.push({
        countyGeoid: '42091',
        role: /judge/iu.test(m.groups['role']) ? 'judge' : 'inspector',
        rawPrecinct: m.groups['precinct'].trim(),
        candidateName: m.groups['name'].trim(),
        lotNumber: Number(m.groups['lot']),
        declaredPosition:
          posRaw === 'majority' ? 'majority' : posRaw === 'minority' ? 'minority' : undefined,
      });
    }
  }
  return out;
}

/**
 * Parses Beaver County's Casting of Lots PDF:
 * `<order> <Municipality> <Office> <VoteFor> <Term> <Name> <LotCast> [Winner]`
 */
export function parseBeaverLotsLines(lines: readonly string[]): readonly PaLotDrawEntry[] {
  const out: PaLotDrawEntry[] = [];
  for (const rawLine of lines) {
    const line = words(rawLine);
    const m =
      /^\d+\s+(?<precinct>.+?)\s+(?<role>Judge\s+of\s+Elections?|Inspectors?\s+of\s+Elections?)\s+\d+\s+\d+\s+Years?\s+(?<name>[A-Za-z][A-Za-z'’.,\-\s]+?)\s+(?<lot>\d{1,3})(?<win>\s+Winner)?$/iu.exec(
        line,
      );
    if (
      m?.groups?.['precinct'] !== undefined &&
      m.groups['role'] !== undefined &&
      m.groups['name'] !== undefined &&
      m.groups['lot'] !== undefined
    ) {
      out.push({
        countyGeoid: '42007',
        role: /judge/iu.test(m.groups['role']) ? 'judge' : 'inspector',
        rawPrecinct: m.groups['precinct'].trim(),
        candidateName: m.groups['name'].trim(),
        lotNumber: Number(m.groups['lot']),
        explicitWinner: m.groups['win'] !== undefined,
      });
    }
  }
  return out;
}

/** Merges Casting of Lots draws into existing county contests (or creates contests when missing). */
export function mergeLotsIntoContests(
  contests: readonly PaBoardContest[],
  lots: readonly PaLotDrawEntry[],
  spec: Pick<PaCountySourceSpec, 'countyGeoid' | 'countyName' | 'url'>,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  if (lots.length === 0) return contests;

  const lotsByKey = new Map<string, PaLotDrawEntry[]>();
  const lotsByBaseKey = new Map<string, PaLotDrawEntry[]>();
  for (const lot of lots) {
    const { normalized } = normalizeCountyPrecinctLabel(lot.countyGeoid, lot.rawPrecinct);
    const key = `${lot.countyGeoid}|${normalized}|${lot.role}`;
    const list = lotsByKey.get(key) ?? [];
    list.push(lot);
    lotsByKey.set(key, list);

    const baseKey = `${lot.countyGeoid}|${normalized.replace(/ ~[BTC]$/u, '')}|${lot.role}`;
    const baseList = lotsByBaseKey.get(baseKey) ?? [];
    baseList.push(lot);
    lotsByBaseKey.set(baseKey, baseList);
  }

  const matchedKeys = new Set<string>();
  const updated: PaBoardContest[] = contests.map((c) => {
    const { normalized } = normalizeCountyPrecinctLabel(c.countyGeoid, c.rawPrecinct);
    const key = `${c.countyGeoid}|${normalized}|${c.role}`;
    const baseKey = `${c.countyGeoid}|${normalized.replace(/ ~[BTC]$/u, '')}|${c.role}`;
    const group = lotsByKey.get(key) ?? lotsByBaseKey.get(baseKey);
    if (group === undefined) return c;
    for (const lot of group) {
      const lotNorm = normalizeCountyPrecinctLabel(lot.countyGeoid, lot.rawPrecinct).normalized;
      matchedKeys.add(`${lot.countyGeoid}|${lotNorm}|${lot.role}`);
    }

    const sortedLots = [...group].sort((a, b) => a.lotNumber - b.lotNumber);
    const isSinglePositionLot =
      sortedLots.every((l) => l.declaredPosition === 'minority') ||
      sortedLots.every((l) => l.declaredPosition === 'majority');
    const seats = c.role === 'judge' || isSinglePositionLot ? 1 : 2;
    const lotWinners = sortedLots.slice(0, seats);
    const mergedCandidates = [...c.candidates];
    for (const lw of lotWinners) {
      const parsed = normalizeOfficerName(lw.candidateName);
      if (parsed === null) continue;
      const pKey = nameKey(parsed.first, parsed.last);
      const existingIdx = mergedCandidates.findIndex((cand) => {
        const cp = normalizeOfficerName(cand.rawName);
        return cp !== null && nameKey(cp.first, cp.last) === pKey;
      });
      if (existingIdx !== -1 && mergedCandidates[existingIdx] !== undefined) {
        const prev = mergedCandidates[existingIdx];
        mergedCandidates[existingIdx] = {
          ...prev,
          acceptedOrLotWinner: true,
          lotNumber: lw.lotNumber,
          declaredPosition: lw.declaredPosition ?? prev.declaredPosition,
        };
      } else {
        mergedCandidates.push({
          rawName: lw.candidateName,
          votes: 0,
          party: null,
          isWriteIn: true,
          acceptedOrLotWinner: true,
          lotNumber: lw.lotNumber,
          declaredPosition: lw.declaredPosition,
        });
      }
    }
    return { ...c, candidates: mergedCandidates };
  });

  // Add lot-settled contests not present in summary (e.g., all-write-in tied contests).
  for (const [key, group] of lotsByKey) {
    if (matchedKeys.has(key)) continue;
    const first = group[0];
    if (first === undefined) continue;
    const sortedLots = [...group].sort((a, b) => a.lotNumber - b.lotNumber);
    const seats = first.role === 'judge' ? 1 : 2;
    const candidates: PaCandidateTally[] = sortedLots.map((entry, idx) => ({
      rawName: entry.candidateName,
      votes: 0,
      party: null,
      isWriteIn: true,
      acceptedOrLotWinner: entry.explicitWinner === true || idx < seats,
      lotNumber: entry.lotNumber,
    }));
    updated.push({
      countyGeoid: spec.countyGeoid,
      countyName: spec.countyName,
      role: first.role,
      rawPrecinct: first.rawPrecinct,
      candidates,
      unresolvedWriteInVotes: 0,
      hasNamedWriteIns: true,
      sourceUrl: spec.url,
      asOf,
    });
  }

  return updated;
}

/** Merges supplemental write-in report contests (Lackawanna, Lawrence, Northumberland, Schuylkill) into summary contests. */
export function mergeWriteInContests(
  summaryContests: readonly PaBoardContest[],
  writeInContests: readonly PaBoardContest[],
): readonly PaBoardContest[] {
  if (writeInContests.length === 0) return summaryContests;
  const wiByKey = new Map<string, PaBoardContest>();
  const wiByBaseKey = new Map<string, { readonly key: string; readonly contest: PaBoardContest }>();
  for (const wi of writeInContests) {
    const { normalized } = normalizeCountyPrecinctLabel(wi.countyGeoid, wi.rawPrecinct);
    const exactKey = `${wi.countyGeoid}|${normalized}|${wi.role}`;
    wiByKey.set(exactKey, wi);
    const baseKey = `${wi.countyGeoid}|${normalized.replace(/ ~[BTC]$/u, '')}|${wi.role}`;
    if (!wiByBaseKey.has(baseKey)) {
      wiByBaseKey.set(baseKey, { key: exactKey, contest: wi });
    }
  }
  const seen = new Set<string>();
  const merged = summaryContests.map((c) => {
    const { normalized } = normalizeCountyPrecinctLabel(c.countyGeoid, c.rawPrecinct);
    const exactKey = `${c.countyGeoid}|${normalized}|${c.role}`;
    let wi = wiByKey.get(exactKey);
    let matchedKey = exactKey;
    if (wi === undefined) {
      const fallback = wiByBaseKey.get(
        `${c.countyGeoid}|${normalized.replace(/ ~[BTC]$/u, '')}|${c.role}`,
      );
      if (fallback !== undefined) {
        wi = fallback.contest;
        matchedKey = fallback.key;
      }
    }
    if (wi === undefined) return c;
    seen.add(matchedKey);
    return {
      ...c,
      candidates: [...c.candidates, ...wi.candidates],
      unresolvedWriteInVotes: wi.unresolvedWriteInVotes,
      hasNamedWriteIns: true,
    };
  });
  for (const [key, wi] of wiByKey) {
    if (!seen.has(key)) merged.push(wi);
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Format 7: Perry Accepted Write-In Candidates XLSX
// ---------------------------------------------------------------------------

function safeCellText(cell: { readonly value: unknown; readonly text: string }): string {
  if (cell.value === null || cell.value === undefined) return '';
  try {
    return words(cell.text);
  } catch {
    return typeof cell.value === 'string' || typeof cell.value === 'number'
      ? words(String(cell.value))
      : '';
  }
}

/**
 * Parses Perry County's `11-4-2025-Official-Accepted-Write-In-Candidates.xlsx` workbook.
 * The municipality name is printed once per group in column 1 and carried down across blank rows.
 */
export async function parsePerryAcceptedWriteInsWorkbook(
  bytes: Uint8Array,
  sourceUrl: string,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): Promise<readonly PaBoardContest[]> {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const ab = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  await book.xlsx.load(ab);
  const sheet = book.worksheets[0];
  if (!sheet || sheet.rowCount < 2) return [];

  const byKey = new Map<
    string,
    { role: PaBoardRole; muni: string; candidates: PaCandidateTally[] }
  >();
  let currentMuni = '';

  for (let r = 2; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const c1 = safeCellText(row.getCell(1));
    const c2 = safeCellText(row.getCell(2));
    const c3 = safeCellText(row.getCell(3));
    if (c1 !== '') currentMuni = c1;
    if (currentMuni === '' || c2 === '' || c3 === '') continue;

    let role: PaBoardRole | null = null;
    let declaredPosition: 'majority' | 'minority' | undefined;
    if (/judge\s+of\s+election/iu.test(c2)) {
      role = 'judge';
    } else if (/majority\s+inspector/iu.test(c2)) {
      role = 'inspector';
      declaredPosition = 'majority';
    } else if (/minority\s+inspector/iu.test(c2)) {
      role = 'inspector';
      declaredPosition = 'minority';
    } else if (/inspector/iu.test(c2)) {
      role = 'inspector';
    }
    if (role === null) continue;

    const key = `${currentMuni}|${role}`;
    const entry = byKey.get(key) ?? { role, muni: currentMuni, candidates: [] };
    entry.candidates.push({
      rawName: c3,
      votes: 0,
      party: null,
      isWriteIn: true,
      acceptedOrLotWinner: true,
      declaredPosition,
    });
    byKey.set(key, entry);
  }

  return [...byKey.values()].map((e) => ({
    countyGeoid: '42099',
    countyName: 'Perry',
    role: e.role,
    rawPrecinct: e.muni,
    candidates: e.candidates,
    unresolvedWriteInVotes: 0,
    hasNamedWriteIns: true,
    declaredWinnersOnly: true,
    sourceUrl,
    asOf,
  }));
}

// ---------------------------------------------------------------------------
// Format 8: Forest County Municipality Grid XLSX
// ---------------------------------------------------------------------------

/**
 * Parses Forest County's `Final Results.xlsx` where `JUDGE OF ELECTIONS` and
 * `INSPECTOR OF ELECTIONS` sections have one column per municipality (`Barnett`..`Borough`).
 */
export async function parseForestResultsWorkbook(
  bytes: Uint8Array,
  sourceUrl: string,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): Promise<readonly PaBoardContest[]> {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const ab = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  await book.xlsx.load(ab);
  const sheet = book.worksheets[0];
  if (!sheet || sheet.rowCount < 3) return [];

  const byKey = new Map<
    string,
    { role: PaBoardRole; muni: string; candidates: PaCandidateTally[]; unresolved: number }
  >();
  let currentRole: PaBoardRole | null = null;
  let muniCols: { col: number; name: string }[] = [];

  for (let r = 1; r <= sheet.rowCount; r += 1) {
    const row = sheet.getRow(r);
    const c1 = safeCellText(row.getCell(1));
    const c2 = safeCellText(row.getCell(2));

    if (/^JUDGE\s+OF\s+ELECTIONS?$/iu.test(c1)) {
      currentRole = 'judge';
      muniCols = [];
      continue;
    }
    if (/^INSPECTOR\s+OF\s+ELECTIONS?$/iu.test(c1)) {
      currentRole = 'inspector';
      muniCols = [];
      continue;
    }
    // Any other all-caps merged section header ends the current board section.
    if (
      c1 !== '' &&
      c1 === c2 &&
      !/^\d+$/u.test(c1) &&
      !/^JUDGE\s+OF\s+ELECTIONS?$|^INSPECTOR\s+OF\s+ELECTIONS?$/iu.test(c1)
    ) {
      currentRole = null;
      muniCols = [];
      continue;
    }

    if (currentRole === null) continue;

    // Municipality header row (col 1 blank, cols 2..N are municipality names up to `Totals`).
    if (c1 === '' && c2 !== '') {
      muniCols = [];
      for (let c = 2; c <= sheet.columnCount; c += 1) {
        const hdr = safeCellText(row.getCell(c));
        if (hdr === '' || /^totals?$/iu.test(hdr)) continue;
        muniCols.push({ col: c, name: hdr });
      }
      continue;
    }

    if (c1 !== '' && muniCols.length > 0) {
      const isUnnamed = isUnnamedWriteInLabel(c1);
      for (const { col, name } of muniCols) {
        const cellVal = safeCellText(row.getCell(col));
        if (!/^[\d,]+$/u.test(cellVal)) continue;
        const votes = parseVoteInt(cellVal);
        if (votes <= 0) continue;
        const muniName =
          name === 'Tionesta'
            ? 'Tionesta Township'
            : name === 'Borough'
              ? 'Tionesta Borough'
              : name;
        const key = `${muniName}|${currentRole}`;
        const entry = byKey.get(key) ?? {
          role: currentRole,
          muni: muniName,
          candidates: [],
          unresolved: 0,
        };
        if (isUnnamed) {
          entry.unresolved += votes;
        } else {
          entry.candidates.push({
            rawName: c1,
            votes,
            party: null,
            isWriteIn: false,
          });
        }
        byKey.set(key, entry);
      }
    }
  }

  return [...byKey.values()].map((e) => ({
    countyGeoid: '42053',
    countyName: 'Forest',
    role: e.role,
    rawPrecinct: e.muni,
    candidates: e.candidates,
    unresolvedWriteInVotes: e.unresolved,
    hasNamedWriteIns: false,
    sourceUrl,
    asOf,
  }));
}

// ---------------------------------------------------------------------------
// Format 9: Lancaster County JSON API & Board Agenda Confirm-Only Reader
// ---------------------------------------------------------------------------

type LancasterBallotItem = {
  readonly name?: readonly { readonly text?: string }[];
  readonly reportingStatus?: { readonly asOf?: string };
  readonly summaryResults?: {
    readonly ballotOptions?: readonly {
      readonly name?: readonly { readonly text?: string }[];
      readonly voteCount?: number;
      readonly party?: { readonly name?: readonly { readonly text?: string }[] } | null;
      readonly isWriteIn?: boolean;
    }[];
  };
};

type LancasterApiData = {
  readonly ballotItems?: readonly LancasterBallotItem[];
};

export function parseLancasterApiJson(
  payload: unknown,
  sourceUrl: string,
): readonly PaBoardContest[] {
  if (typeof payload !== 'object' || payload === null) return [];
  const data = payload as LancasterApiData;
  const ballotItems: readonly LancasterBallotItem[] = Array.isArray(data.ballotItems)
    ? data.ballotItems
    : [];
  if (ballotItems.length === 0) return [];
  const contests: PaBoardContest[] = [];

  for (const item of ballotItems) {
    const title = words(item.name?.[0]?.text ?? '');
    const board = parseBoardContestHeading(title);
    if (board === null) continue;
    const asOf =
      item.reportingStatus?.asOf && /^\d{4}-\d{2}-\d{2}/u.test(item.reportingStatus.asOf)
        ? item.reportingStatus.asOf.slice(0, 10)
        : PA_ELECTION_BOARD_ELECTION_DATE;

    const candidates: PaCandidateTally[] = [];
    let unresolvedWriteIn = 0;
    let hasNamedWriteIns = false;

    for (const opt of item.summaryResults?.ballotOptions ?? []) {
      const optName = words(opt.name?.[0]?.text ?? '');
      const votes = typeof opt.voteCount === 'number' ? opt.voteCount : 0;
      if (isUnnamedWriteInLabel(optName)) {
        if (/write[- ]?in/iu.test(optName)) unresolvedWriteIn += votes;
        continue;
      }
      const isWriteIn = opt.isWriteIn === true || /^write[- ]?in\s*:/iu.test(optName);
      if (isWriteIn) hasNamedWriteIns = true;
      const partyText = opt.party?.name?.[0]?.text ?? null;
      candidates.push({
        rawName: optName,
        votes,
        party: isWriteIn ? null : normalizePaParty(partyText),
        isWriteIn,
      });
    }

    contests.push({
      countyGeoid: '42071',
      countyName: 'Lancaster',
      role: board.role,
      rawPrecinct: board.rawPrecinct,
      candidates,
      unresolvedWriteInVotes: hasNamedWriteIns ? 0 : unresolvedWriteIn,
      hasNamedWriteIns,
      sourceUrl,
      asOf,
    });
  }
  return contests;
}

export type LancasterAgendaConfirmation = {
  readonly holder: HolderName;
  readonly personKey: string;
  readonly role: PaBoardRole;
  readonly position: PaBoardSeatPosition;
  readonly precinctCode4: string;
  readonly agendaDate: string;
};

/**
 * Parses the Lancaster County Board of Elections agenda Court Appointment Report.
 * Extracts ONLY Judge of Elections, Majority Inspector, and Minority Inspector rows with their
 * 4-digit precinct code and agenda date. Never extracts Clerks or creates new holders — used
 * strictly as a confirm-only last-seen check against elected 2025 winners.
 */
export function parseLancasterAgendaLines(
  lines: readonly string[],
  fallbackAgendaDate: string,
): {
  readonly agendaDate: string;
  readonly entries: readonly LancasterAgendaConfirmation[];
} {
  let agendaDate = fallbackAgendaDate;
  const fullHeader = lines.slice(0, 30).join(' ');
  const dateMatch =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(20\d{2})\b/iu.exec(
      fullHeader,
    );
  if (dateMatch?.[1] && dateMatch[2] && dateMatch[3]) {
    const months: Readonly<Record<string, string>> = {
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
    const mm = months[dateMatch[1].toLowerCase()];
    if (mm !== undefined) {
      agendaDate = `${dateMatch[3]}-${mm}-${dateMatch[2].padStart(2, '0')}`;
    }
  }

  const entries: LancasterAgendaConfirmation[] = [];
  const rowRx =
    /^(?<name>[A-Za-z][A-Za-z'’.\-\s]+?)\s+(?<pos>Judge\s+of\s+Elections?|Majority\s+Inspector|Minority\s+Inspector)\s+(?<code>\d{4})-/iu;

  for (const rawLine of lines) {
    const line = words(rawLine);
    const m = rowRx.exec(line);
    if (
      m?.groups?.['name'] === undefined ||
      m.groups['pos'] === undefined ||
      m.groups['code'] === undefined
    ) {
      continue;
    }
    const holder = normalizeOfficerName(m.groups['name']);
    if (holder === null) continue;
    const posRaw = m.groups['pos'].toLowerCase();
    const role: PaBoardRole = posRaw.includes('judge') ? 'judge' : 'inspector';
    const position: PaBoardSeatPosition = posRaw.includes('judge')
      ? 'Judge of Elections'
      : posRaw.includes('majority')
        ? 'Majority Inspector'
        : 'Minority Inspector';

    const pKey = nameKey(holder.first, holder.last);
    if (pKey === null) continue;
    entries.push({
      holder,
      personKey: pKey,
      role,
      position,
      precinctCode4: m.groups['code'],
      agendaDate,
    });
  }

  return { agendaDate, entries };
}

/**
 * Matches Lancaster agenda confirmations strictly against already-elected Lancaster officers.
 * Day-only appointments not in `electedOfficers` are NEVER seated.
 */
export function confirmLancasterBoardHolders(
  electedOfficers: readonly PaSeatedOfficer[],
  confirmations: readonly LancasterAgendaConfirmation[],
): ReadonlyMap<string, string> {
  const confirmedByPersonRole = new Map<string, string>();
  const agendaKeys = new Map<string, string>();
  for (const c of confirmations) {
    agendaKeys.set(`${c.role}|${c.personKey}`, c.agendaDate);
  }
  for (const o of electedOfficers) {
    if (o.countyGeoid !== '42071') continue;
    const seen = agendaKeys.get(`${o.role}|${o.personKey}`);
    if (seen !== undefined) {
      confirmedByPersonRole.set(
        `${o.districtKey ?? o.precinctName}|${o.role}|${o.personKey}`,
        seen,
      );
    }
  }
  return confirmedByPersonRole;
}

// ---------------------------------------------------------------------------
// Format 10: Allegheny County WPRDC CSV
// ---------------------------------------------------------------------------

function splitCsvRow(line: string): string[] {
  const fields: string[] = [];
  let i = 0;
  while (i <= line.length) {
    if (i < line.length && line[i] === '"') {
      i += 1;
      let val = '';
      while (i < line.length) {
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            val += '"';
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          val += line[i] ?? '';
          i += 1;
        }
      }
      fields.push(val);
      if (line[i] === ',') i += 1;
      else break;
    } else {
      const next = line.indexOf(',', i);
      if (next === -1) {
        fields.push(line.slice(i));
        break;
      }
      fields.push(line.slice(i, next));
      i = next + 1;
    }
  }
  return fields;
}

export function parseAlleghenyWprdcCsv(
  csvText: string,
  sourceUrl: string,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const lines = csvText.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  const header = splitCsvRow(lines[0] ?? '').map((h) => h.trim().toLowerCase());
  const contestIdx = header.indexOf('contest_name');
  const choiceIdx = header.indexOf('choice_name');
  const partyIdx = header.indexOf('party_name');
  const votesIdx = header.indexOf('total_votes');
  if (contestIdx === -1 || choiceIdx === -1 || votesIdx === -1) return [];

  const byKey = new Map<
    string,
    { role: PaBoardRole; rawPrecinct: string; candidates: PaCandidateTally[]; unresolved: number }
  >();

  for (let i = 1; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (!rawLine || rawLine.trim() === '') continue;
    const cols = splitCsvRow(rawLine);
    const contestName = words(cols[contestIdx] ?? '');
    const board = parseBoardContestHeading(contestName);
    if (board === null) continue;

    const choice = words(cols[choiceIdx] ?? '');
    const party = partyIdx !== -1 ? normalizePaParty(cols[partyIdx]) : null;
    const votes = parseVoteInt(words(cols[votesIdx] ?? '0'));
    const key = `${board.role}|${board.rawPrecinct}`;
    const entry = byKey.get(key) ?? {
      role: board.role,
      rawPrecinct: board.rawPrecinct,
      candidates: [],
      unresolved: 0,
    };

    if (isUnnamedWriteInLabel(choice)) {
      if (/write[- ]?in/iu.test(choice)) entry.unresolved += votes;
    } else {
      entry.candidates.push({
        rawName: choice,
        votes,
        party,
        isWriteIn: false,
      });
    }
    byKey.set(key, entry);
  }

  return [...byKey.values()].map((e) => ({
    countyGeoid: '42003',
    countyName: 'Allegheny',
    role: e.role,
    rawPrecinct: e.rawPrecinct,
    candidates: e.candidates,
    unresolvedWriteInVotes: e.unresolved,
    hasNamedWriteIns: false,
    sourceUrl,
    asOf,
  }));
}

// ---------------------------------------------------------------------------
// Format 11: Dauphin County & Monroe County HTML
// ---------------------------------------------------------------------------

export function parseDauphinBoardHtml(
  html: string,
  sourceUrl: string,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const $ = load(html);
  const contests: PaBoardContest[] = [];
  let current: {
    role: PaBoardRole;
    rawPrecinct: string;
    candidates: PaCandidateTally[];
    unresolved: number;
  } | null = null;

  const flush = () => {
    if (current === null) return;
    contests.push({
      countyGeoid: '42043',
      countyName: 'Dauphin',
      role: current.role,
      rawPrecinct: current.rawPrecinct,
      candidates: current.candidates,
      unresolvedWriteInVotes: current.unresolved,
      hasNamedWriteIns: false,
      sourceUrl,
      asOf,
    });
    current = null;
  };

  $('tr').each((_idx, tr) => {
    const cls = ($(tr).attr('class') ?? '').toLowerCase();
    const cells = $(tr)
      .children('td,th')
      .map((_i, td) => words($(td).text()))
      .get()
      .filter((t) => t !== '');
    if (cells.length === 0) return;

    if (
      cls.includes('bg-steelblue') ||
      (cells.length === 1 && /judge of elect|inspector of elect/iu.test(cells[0] ?? ''))
    ) {
      const board = parseBoardContestHeading(cells[0] ?? '');
      flush();
      if (board !== null) {
        current = {
          role: board.role,
          rawPrecinct: board.rawPrecinct,
          candidates: [],
          unresolved: 0,
        };
      }
      return;
    }

    if (current === null) return;

    // Dauphin's primary HTML format places candidate + party + vote inside a single `<td>`
    // with `.col-xs-8 strong` and `.col-md-12` divs.
    const strongEl = $(tr).find('.col-xs-8 strong').first();
    const voteDiv = $(tr).find('.col-md-12').first();
    if (strongEl.length > 0 && voteDiv.length > 0) {
      const partyText = words(strongEl.find('.party').text());
      const clone = strongEl.clone();
      clone.find('.party').remove();
      const rawName = words(clone.text())
        .replace(/^[.\s-]+/u, '')
        .trim();
      const voteText = words(voteDiv.text());
      if (rawName !== '' && /^[\d,]+$/u.test(voteText)) {
        const votes = parseVoteInt(voteText);
        if (isUnnamedWriteInLabel(rawName)) {
          if (/write[- ]?in/iu.test(rawName)) current.unresolved += votes;
        } else {
          current.candidates.push({
            rawName,
            votes,
            party: normalizePaParty(partyText),
            isWriteIn: false,
          });
        }
        return;
      }
    }

    if (cells.length < 2) return;
    const rawName = cells[0] ?? '';
    if (/^(?:candidate|total|ballots|precincts|registered)/iu.test(rawName)) return;
    // Find the integer vote count cell (ignoring percentage cells).
    let votes: number | null = null;
    let party: 'democratic' | 'republican' | 'libertarian' | 'green' | null = null;
    for (let c = 1; c < cells.length; c += 1) {
      const val = cells[c] ?? '';
      if (party === null && /^(?:DEM|REP|LIB|GRN|D|R)$/iu.test(val)) {
        party = normalizePaParty(val);
      } else if (/^[\d,]+$/u.test(val)) {
        votes = parseVoteInt(val);
      }
    }
    if (votes === null) return;
    if (isUnnamedWriteInLabel(rawName)) {
      if (/write[- ]?in/iu.test(rawName)) current.unresolved += votes;
    } else {
      current.candidates.push({
        rawName,
        votes,
        party,
        isWriteIn: false,
      });
    }
  });
  flush();
  return contests;
}

export function parseMonroeMunicipalityHtml(
  html: string,
  sourceUrl: string,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const $ = load(html);
  const contests: PaBoardContest[] = [];
  // Monroe prints each contest in a card/table with a heading (h4/h5/th) and candidate rows.
  $('table').each((_idx, table) => {
    const heading = words(
      $(table).prevAll('h2,h3,h4,h5,h6,.card-header').first().text() ||
        $(table).find('thead th').first().text(),
    );
    const board = parseBoardContestHeading(heading);
    if (board === null) return;

    const candidates: PaCandidateTally[] = [];
    let unresolved = 0;

    $(table)
      .find('tbody tr')
      .each((_r, tr) => {
        const cells = $(tr)
          .find('td')
          .map((_c, td) => words($(td).text()))
          .get()
          .filter((t) => t !== '');
        if (cells.length < 2) return;
        const rawName = cells[0] ?? '';
        if (/^(?:total|registered|ballots|turnout)/iu.test(rawName)) return;
        const numCell = [...cells].reverse().find((c) => /^[\d,]+$/u.test(c));
        if (numCell === undefined) return;
        const votes = parseVoteInt(numCell);
        const partyCell = cells.find((c) => /^(?:DEM|REP|LIB|GRN)$/iu.test(c));
        if (isUnnamedWriteInLabel(rawName)) {
          if (/write[- ]?in/iu.test(rawName)) unresolved += votes;
        } else {
          candidates.push({
            rawName,
            votes,
            party: normalizePaParty(partyCell),
            isWriteIn: false,
          });
        }
      });

    contests.push({
      countyGeoid: '42089',
      countyName: 'Monroe',
      role: board.role,
      rawPrecinct: board.rawPrecinct,
      candidates,
      unresolvedWriteInVotes: unresolved,
      hasNamedWriteIns: false,
      sourceUrl,
      asOf,
    });
  });
  return contests;
}

// ---------------------------------------------------------------------------
// Format 12: Clarity Elections summary.json (Delaware, Fayette, Luzerne, York)
// ---------------------------------------------------------------------------

type ClarityContestEntry = {
  readonly C?: string;
  readonly CH?: readonly string[];
  readonly P?: readonly string[];
  readonly V?: readonly number[];
  readonly V2?: readonly (string | number)[];
};

export function parseClarityBoardSummaryJson(
  payload: unknown,
  spec: Pick<PaCountySourceSpec, 'countyGeoid' | 'countyName' | 'url'>,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  if (!Array.isArray(payload)) return [];
  const contests: PaBoardContest[] = [];

  for (const raw of payload as readonly ClarityContestEntry[]) {
    const title = words(raw.C ?? '');
    const board = parseBoardContestHeading(title);
    if (board === null) continue;

    const names = raw.CH ?? [];
    const parties = raw.P ?? [];
    const votesArr = raw.V ?? [];
    const candidates: PaCandidateTally[] = [];
    let unresolvedWriteIn = 0;

    for (let i = 0; i < names.length; i += 1) {
      const chName = words(names[i] ?? '');
      const rawVote = votesArr[i];
      const votes = typeof rawVote === 'number' ? rawVote : 0;
      if (isUnnamedWriteInLabel(chName)) {
        if (/write[- ]?in/iu.test(chName)) unresolvedWriteIn += votes;
        continue;
      }
      candidates.push({
        rawName: chName,
        votes,
        party: normalizePaParty(parties[i]),
        isWriteIn: false,
      });
    }

    contests.push({
      countyGeoid: spec.countyGeoid,
      countyName: spec.countyName,
      role: board.role,
      rawPrecinct: board.rawPrecinct,
      candidates,
      unresolvedWriteInVotes: unresolvedWriteIn,
      hasNamedWriteIns: false,
      sourceUrl: spec.url,
      asOf,
    });
  }
  return contests;
}

// ---------------------------------------------------------------------------
// Format 13: Northumberland Write-In Winners, Wyoming Zero-PII Totals,
// Schuylkill Zero-PII Write-In Winners, and Sullivan OCR Text
// ---------------------------------------------------------------------------

/**
 * Parses Northumberland County's 2-page declared Write-In Winners PDF:
 * `Coal Twp 2 Judge of Elections Lisa Zalar` (handles the county typo `Insepctor of Elections`).
 */
export function parseNorthumberlandWriteInWinnersLines(
  lines: readonly string[],
  sourceUrl: string,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const byKey = new Map<
    string,
    { role: PaBoardRole; precinct: string; candidates: PaCandidateTally[] }
  >();
  const rowRx =
    /^(?<precinct>.+?)\s+(?<role>Judge\s+of\s+Elections?|Insep?ctors?\s+of\s+Elections?)\s+(?<name>[A-Za-z][A-Za-z'’.\-\s]+)$/iu;

  for (const rawLine of lines) {
    const line = words(rawLine);
    const m = rowRx.exec(line);
    if (
      m?.groups?.['precinct'] === undefined ||
      m.groups['role'] === undefined ||
      m.groups['name'] === undefined
    ) {
      continue;
    }
    const role: PaBoardRole = /judge/iu.test(m.groups['role']) ? 'judge' : 'inspector';
    const precinct = m.groups['precinct'].trim();
    const key = `${precinct}|${role}`;
    const entry = byKey.get(key) ?? { role, precinct, candidates: [] };
    entry.candidates.push({
      rawName: m.groups['name'].trim(),
      votes: 0,
      party: null,
      isWriteIn: true,
      acceptedOrLotWinner: true,
    });
    byKey.set(key, entry);
  }

  return [...byKey.values()].map((e) => ({
    countyGeoid: '42097',
    countyName: 'Northumberland',
    role: e.role,
    rawPrecinct: e.precinct,
    candidates: e.candidates,
    unresolvedWriteInVotes: 0,
    hasNamedWriteIns: true,
    declaredWinnersOnly: true,
    sourceUrl,
    asOf,
  }));
}

/**
 * Parses Wyoming County's `2025-Municipal-Totals-v2.pdf`.
 * Rule 5 STRICT ZERO-PII FILTER: reads ONLY the precinct page header, office heading, candidate
 * name, optional party, and vote count — immediately discarding the street address / town / ZIP
 * printed after the vote count, and rejecting candidates marked `Not Interested` or `Declined`.
 */
export function parseWyomingTotalsLines(
  lines: readonly string[],
  sourceUrl: string,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const contests: PaBoardContest[] = [];
  let currentPrecinct = '';
  let current: {
    role: PaBoardRole;
    rawPrecinct: string;
    candidates: PaCandidateTally[];
    unresolved: number;
  } | null = null;

  const flush = () => {
    if (current === null) return;
    contests.push({
      countyGeoid: '42131',
      countyName: 'Wyoming',
      role: current.role,
      rawPrecinct: current.rawPrecinct,
      candidates: current.candidates,
      unresolvedWriteInVotes: current.unresolved,
      hasNamedWriteIns: true,
      sourceUrl,
      asOf,
    });
    current = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = words(lines[i] ?? '');
    if (line === '') continue;

    // Precinct header precedes `MUNICIPAL ELECTION`.
    const nextLine = words(lines[i + 1] ?? '');
    if (
      /^MUNICIPAL\s+ELECTION/iu.test(nextLine) &&
      !/^MUNICIPAL|^NOVEMBER|^Votes Cast/iu.test(line)
    ) {
      flush();
      currentPrecinct = line;
      continue;
    }

    if (/^JUDGE\s+OF\s+ELECTIONS?/iu.test(line)) {
      flush();
      if (currentPrecinct !== '') {
        current = { role: 'judge', rawPrecinct: currentPrecinct, candidates: [], unresolved: 0 };
      }
      continue;
    }
    if (/^INSPECTOR\s+OF\s+ELECTIONS?/iu.test(line)) {
      flush();
      if (currentPrecinct !== '') {
        current = {
          role: 'inspector',
          rawPrecinct: currentPrecinct,
          candidates: [],
          unresolved: 0,
        };
      }
      continue;
    }
    if (
      current !== null &&
      /^(?:AUDITOR|SUPERVISOR|CONSTABLE|TAX\s+COLLECTOR|COUNCIL|MAYOR|SCHOOL\s+DIRECTOR|PROTHONOTARY)/iu.test(
        line,
      )
    ) {
      flush();
      continue;
    }

    if (current === null) continue;
    if (/^(?:MUNICIPAL|NOVEMBER|Votes Cast|Write[- ]?ins?)$/iu.test(line)) continue;

    // Check declined / not interested status before stripping address tail.
    if (/\b(?:Not\s+Interested|Declined)\b/iu.test(line)) continue;

    // Match ONLY `<NAME> [- PARTY] <VOTES>` and discard everything after `<VOTES>` (street address!).
    const m =
      /^(?<name>[A-Za-z][A-Za-z'’.\-\s]+?)(?:\s*-\s*(?<party>DEM\/REP|REP\/DEM|DEM|REP|LIB|GRN))?\s+(?<votes>\d{1,5})(?:\s|$)/u.exec(
        line,
      );
    if (m?.groups?.['name'] !== undefined && m.groups['votes'] !== undefined) {
      const rawName = m.groups['name'].trim();
      const votes = Number(m.groups['votes']);
      if (isUnnamedWriteInLabel(rawName)) continue;
      const party = normalizePaParty(m.groups['party']);
      current.candidates.push({
        rawName,
        votes,
        party,
        isWriteIn: m.groups['party'] === undefined,
      });
    }
  }
  flush();
  return contests;
}

/**
 * Parses Schuylkill County's `Election 2025 - Write-in Winners2.pdf`.
 * Rule 5 STRICT ZERO-PII FILTER: reads ONLY District, Position, Name, Ballot/Write-In, and Votes;
 * immediately drops ADDRESS, CITY/TOWN, ST, and ZIP columns.
 */
export function parseSchuylkillWriteInWinnersLines(
  lines: readonly string[],
  sourceUrl: string,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const byKey = new Map<
    string,
    { role: PaBoardRole; precinct: string; candidates: PaCandidateTally[] }
  >();
  const rowRx =
    /^(?<precinct>.+?)\s*(?<role>Judge\s+of\s+Ele(?:c(?:tion)?)?|(?:Majority|Minority)?\s*Inspector(?:\s+of\s+Ele(?:c(?:tion)?)?)?)\s+\d+\s+Seat\s+4\s*yr\.?\s+(?:\d+\s+)?(?<name>[A-Za-z][A-Za-z'’.,\-\s]+?)\s+Write[- ]?In\s+(?<votes>\d{1,4})(?:\s|$)/iu;

  for (const rawLine of lines) {
    const line = words(rawLine);
    const m = rowRx.exec(line);
    if (
      m?.groups?.['precinct'] === undefined ||
      m.groups['role'] === undefined ||
      m.groups['name'] === undefined ||
      m.groups['votes'] === undefined
    ) {
      continue;
    }
    const role: PaBoardRole = /judge/iu.test(m.groups['role']) ? 'judge' : 'inspector';
    const precinct = m.groups['precinct'].trim();
    const votes = Number(m.groups['votes']);
    const key = `${precinct}|${role}`;
    const entry = byKey.get(key) ?? { role, precinct, candidates: [] };
    entry.candidates.push({
      rawName: m.groups['name'].trim(),
      votes,
      party: null,
      isWriteIn: true,
    });
    byKey.set(key, entry);
  }

  return [...byKey.values()].map((e) => ({
    countyGeoid: '42107',
    countyName: 'Schuylkill',
    role: e.role,
    rawPrecinct: e.precinct,
    candidates: e.candidates,
    unresolvedWriteInVotes: 0,
    hasNamedWriteIns: true,
    sourceUrl,
    asOf,
  }));
}

/**
 * Parses OCR text for Sullivan County's 24-page scanned November 4, 2025 official results.
 * Per scan-safety rules: seats a ballot-listed candidate ONLY when it is the sole ballot candidate
 * for the contest and its vote count parses as a clean positive integer with zero unresolved write-in
 * competition exceeding it.
 */
export function parseSullivanOcrText(
  ocrText: string,
  sourceUrl: string,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const lines = ocrText
    .split(/\r?\n/u)
    .map(words)
    .filter((l) => l !== '');
  if (lines.length === 0) return [];
  const contests: PaBoardContest[] = [];
  let current: {
    role: PaBoardRole;
    rawPrecinct: string;
    candidates: PaCandidateTally[];
    unresolved: number;
  } | null = null;

  const flush = () => {
    if (current === null) return;
    // Scan guard: accept only single clean ballot candidate contests.
    if (current.candidates.length === 1) {
      contests.push({
        countyGeoid: '42113',
        countyName: 'Sullivan',
        role: current.role,
        rawPrecinct: current.rawPrecinct,
        candidates: current.candidates,
        unresolvedWriteInVotes: current.unresolved,
        hasNamedWriteIns: false,
        sourceUrl,
        asOf,
      });
    }
    current = null;
  };

  for (const line of lines) {
    const board = parseBoardContestHeading(line);
    if (board !== null) {
      flush();
      current = {
        role: board.role,
        rawPrecinct: board.rawPrecinct,
        candidates: [],
        unresolved: 0,
      };
      continue;
    }
    if (current === null) continue;
    const row =
      /^(?:(?<party>DEM|REP|LIB|GRN)\s+)?(?<name>[A-Za-z][A-Za-z'’.\-\s]+?)\s+(?<votes>\d{1,4})$/u.exec(
        line,
      );
    if (row?.groups?.['name'] !== undefined && row.groups['votes'] !== undefined) {
      const rawName = row.groups['name'].trim();
      const votes = Number(row.groups['votes']);
      if (isUnnamedWriteInLabel(rawName)) {
        if (/write[- ]?in/iu.test(rawName))
          current.unresolved = Math.max(current.unresolved, votes);
      } else if (votes > 0) {
        current.candidates.push({
          rawName,
          votes,
          party: normalizePaParty(row.groups['party']),
          isWriteIn: false,
        });
      }
    }
  }
  flush();
  return contests;
}

// ---------------------------------------------------------------------------
// Network streaming helpers & live DirectoryReaders
// ---------------------------------------------------------------------------

async function streamTransientBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly kind: 'stream_ok'; readonly bytes: Uint8Array; readonly finalUrl: string }
  | Exclude<DirectoryRead, { readonly kind: 'ok' }>
> {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'PA',
      class: 'adapter',
      transientStream: true,
      maxBytes,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        chunks.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    const failed = readFailure(directory, failureOf(url, result));
    return failed.kind === 'ok' ? { kind: 'fetch_error', directory, url } : failed;
  }
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory, url };
  }
  return { kind: 'stream_ok', bytes: Buffer.concat(chunks), finalUrl: result.finalUrl };
}

/**
 * Live reader for Philadelphia's Current Election Board Workers (`pa-philadelphia-election-board`).
 * Discovers the dated workbook link on the official page, streams the XLSX strictly in memory so
 * home addresses never touch disk, drops all PII columns at parse time, and enforces Rule 2.
 */
export async function readPhiladelphiaElectionBoard(
  ctx: RunContext,
  opts: { readonly precinctIndex?: PrecinctIndex | null } = {},
): Promise<DirectoryRead> {
  const pageRes = await fetchBody(ctx, PHILADELPHIA_PAGE_URL, {
    class: 'adapter',
    maxBytes: 1_000_000,
    state: 'PA',
  });
  if (pageRes.kind !== 'ok') return readFailure(PA_PHILADELPHIA_ELECTION_BOARD_KEY, pageRes);

  const discovered = parsePhiladelphiaBoardPage(Buffer.from(pageRes.bytes).toString('utf8'));
  if (discovered === null) {
    return {
      kind: 'not_found',
      directory: PA_PHILADELPHIA_ELECTION_BOARD_KEY,
      url: PHILADELPHIA_PAGE_URL,
    };
  }

  const xlsxRes = await streamTransientBytes(
    ctx,
    PA_PHILADELPHIA_ELECTION_BOARD_KEY,
    discovered.xlsxUrl,
    MAX_XLSX_BYTES,
  );
  if (xlsxRes.kind !== 'stream_ok') return xlsxRes;

  let parsed: Awaited<ReturnType<typeof parsePhiladelphiaBoardWorkbook>>;
  try {
    parsed = await parsePhiladelphiaBoardWorkbook(xlsxRes.bytes, {
      sourceUrl: discovered.xlsxUrl,
      asOf: discovered.asOf ?? ctx.today,
      readOn: ctx.today,
      precinctIndex: opts.precinctIndex ?? null,
    });
  } catch {
    return {
      kind: 'format',
      directory: PA_PHILADELPHIA_ELECTION_BOARD_KEY,
      url: discovered.xlsxUrl,
    };
  }

  if (parsed.officers.length === 0) {
    return {
      kind: 'format',
      directory: PA_PHILADELPHIA_ELECTION_BOARD_KEY,
      url: discovered.xlsxUrl,
    };
  }

  const { rows, droppedContact } = officersToDirectoryRows(
    parsed.officers,
    PA_PHILADELPHIA_ELECTION_BOARD_KEY,
    ctx.today,
    PHILADELPHIA_PAGE_URL,
  );
  return {
    kind: 'ok',
    directory: PA_PHILADELPHIA_ELECTION_BOARD_KEY,
    rows,
    counts: countsOf(rows, 2, droppedContact, parsed.held.length),
    refused: [],
    failed: [],
    unreadLines:
      parsed.held.length > 0 ? [`${String(parsed.held.length)} Philadelphia rows held`] : [],
  };
}

/**
 * Live confirm-only reader for Lancaster County Board of Elections Court Appointment Report agenda.
 * Emits confirmation rows with `asOf` = agenda date (never places non-elected day appointments).
 */
export async function readLancasterBoardAgenda(
  ctx: RunContext,
  readItems: PdfItemsReader = pdfItems,
): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, LANCASTER_AGENDA_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'PA',
  });
  if (res.kind !== 'ok') return readFailure(PA_LANCASTER_BOARD_AGENDA_KEY, res);

  const pages = await readItems(res.bytes);
  const lines = pdfPagesToLines(pages);
  const parsed = parseLancasterAgendaLines(lines, ctx.today);
  if (parsed.entries.length === 0) {
    return { kind: 'format', directory: PA_LANCASTER_BOARD_AGENDA_KEY, url: LANCASTER_AGENDA_URL };
  }

  const draft = parsed.entries.map((e) =>
    directoryRow({
      directory: PA_LANCASTER_BOARD_AGENDA_KEY,
      unit: { state: 'PA', name: 'Lancaster County', kind: 'county', county: 'Lancaster' },
      officeTitle: e.role === 'judge' ? 'Judge of Elections' : 'Inspector of Elections',
      seat: e.precinctCode4,
      holder: e.holder,
      role: e.position,
      sourceUrl: LANCASTER_AGENDA_URL,
      quote: [
        'Lancaster Election Board Agenda',
        parsed.agendaDate,
        e.precinctCode4,
        e.position,
        e.holder.full,
      ].join(SEP),
      readOn: ctx.today,
      asOf: parsed.agendaDate,
    }),
  );
  const { rows, droppedContact } = cleanRows(draft);
  return {
    kind: 'ok',
    directory: PA_LANCASTER_BOARD_AGENDA_KEY,
    rows,
    counts: countsOf(rows, 1, droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/**
 * Live reader for Pennsylvania county precinct election board officers (`pa-precinct-officers`).
 * Iterates all `liveFetchEnabled` entries in `PA_COUNTY_RESULT_SPECS`, respects robots.txt via
 * `ctx.fetcher`, streams PII-bearing files strictly in memory, applies all five safety rules,
 * and returns a combined `DirectoryRead`.
 */
/**
 * Retains previous rows for any Pennsylvania county whose results paper failed or was refused
 * during a partial read, while replacing rows for every county that answered cleanly.
 */
export function mergePaPrecinctOfficerRows<T extends { readonly unit_name: string }>(
  previous: readonly T[],
  fresh: readonly T[],
  failedOrRefusedUrls: readonly string[],
): readonly T[] {
  if (failedOrRefusedUrls.length === 0 || previous.length === 0) return fresh;
  const failedCountyUnits = new Set<string>();
  for (const url of failedOrRefusedUrls) {
    for (const spec of PA_COUNTY_RESULT_SPECS) {
      if (
        url === spec.url ||
        url.startsWith(spec.url) ||
        (spec.supplement !== undefined && url === spec.supplement.url) ||
        (spec.format === 'monroe-html' && url.includes('monroecountypa.gov'))
      ) {
        failedCountyUnits.add(`${spec.countyName} County`);
      }
    }
  }
  if (failedCountyUnits.size === 0) return fresh;
  const freshCountyUnits = new Set(fresh.map((row) => row.unit_name));
  const retained = previous.filter(
    (row) => failedCountyUnits.has(row.unit_name) && !freshCountyUnits.has(row.unit_name),
  );
  return retained.length === 0 ? fresh : [...fresh, ...retained];
}

export async function readPaPrecinctOfficers(
  ctx: RunContext,
  opts: {
    readonly specs?: readonly PaCountySourceSpec[];
    readonly precinctIndex?: PrecinctIndex | null;
    readonly readPdfItems?: PdfItemsReader;
  } = {},
): Promise<DirectoryRead> {
  const specs = (opts.specs ?? PA_COUNTY_RESULT_SPECS).filter((s) => s.liveFetchEnabled);
  const readItems = opts.readPdfItems ?? pdfItems;
  const allContests: PaBoardContest[] = [];
  const allMunicipalContests: PaMunicipalContest[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  const fetchDocBytes = async (
    url: string,
    maxBytes: number,
    transient: boolean,
  ): Promise<Uint8Array | null> => {
    if (transient) {
      const streamed = await streamTransientBytes(ctx, PA_PRECINCT_OFFICERS_KEY, url, maxBytes);
      if (streamed.kind !== 'stream_ok') {
        if (streamed.kind === 'refused') refused.push(url);
        else failed.push(url);
        return null;
      }
      documents += 1;
      return streamed.bytes;
    }
    const res = await fetchBody(ctx, url, { class: 'adapter', maxBytes, state: 'PA' });
    if (res.kind !== 'ok') {
      if (res.kind === 'refused') refused.push(url);
      else failed.push(url);
      return null;
    }
    documents += 1;
    return res.bytes;
  };

  for (const spec of specs) {
    let countyContests: readonly PaBoardContest[] = [];

    if (spec.format === 'clarity-json') {
      const verBytes = await fetchDocBytes(`${spec.url}current_ver.txt`, 4096, false);
      if (verBytes === null) continue;
      const ver = Buffer.from(verBytes).toString('utf8').trim();
      if (!/^\d+$/u.test(ver)) {
        failed.push(spec.url);
        continue;
      }
      const sumUrl = `${spec.url}${ver}/json/en/summary.json`;
      const sumBytes = await fetchDocBytes(sumUrl, MAX_TEXT_BYTES, false);
      if (sumBytes === null) continue;
      try {
        const json: unknown = JSON.parse(Buffer.from(sumBytes).toString('utf8'));
        countyContests = parseClarityBoardSummaryJson(json, spec);
      } catch {
        failed.push(sumUrl);
        continue;
      }
    } else if (spec.format === 'lancaster-json') {
      const bytes = await fetchDocBytes(spec.url, MAX_TEXT_BYTES, false);
      if (bytes === null) continue;
      try {
        const json: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
        countyContests = parseLancasterApiJson(json, spec.url);
      } catch {
        failed.push(spec.url);
        continue;
      }
    } else if (spec.format === 'allegheny-wprdc-csv') {
      const bytes = await fetchDocBytes(spec.url, MAX_TEXT_BYTES, false);
      if (bytes === null) continue;
      countyContests = parseAlleghenyWprdcCsv(Buffer.from(bytes).toString('utf8'), spec.url);
    } else if (spec.format === 'dauphin-html') {
      const urls = [`${spec.url}&race=JUDGE%20OF%20ELECTION`, `${spec.url}&race=INSPECTOR`];
      const collected: PaBoardContest[] = [];
      for (const pageUrl of urls) {
        const bytes = await fetchDocBytes(pageUrl, MAX_TEXT_BYTES, false);
        if (bytes === null) continue;
        collected.push(...parseDauphinBoardHtml(Buffer.from(bytes).toString('utf8'), pageUrl));
      }
      countyContests = collected;
    } else if (spec.format === 'monroe-html') {
      const collected: PaBoardContest[] = [];
      for (const munCode of Object.keys(MONROE_MUNI_CODES)) {
        const pageUrl = `https://agencies2.monroecountypa.gov/ElectionResults/Municipality?mun=${munCode}&id=8`;
        const bytes = await fetchDocBytes(pageUrl, MAX_TEXT_BYTES, false);
        if (bytes === null) continue;
        collected.push(
          ...parseMonroeMunicipalityHtml(Buffer.from(bytes).toString('utf8'), pageUrl),
        );
      }
      countyContests = collected;
    } else if (spec.format === 'forest-xlsx') {
      const bytes = await fetchDocBytes(spec.url, MAX_XLSX_BYTES, false);
      if (bytes === null) continue;
      countyContests = await parseForestResultsWorkbook(bytes, spec.url);
    } else if (spec.format === 'sullivan-ocr') {
      const bytes = await fetchDocBytes(spec.url, MAX_PDF_BYTES, false);
      if (bytes === null) continue;
      const pages = await readItems(bytes);
      const text = pdfPagesToLines(pages).join('\n');
      // Image-only scan returns empty text; cleanly skip until OCR text is supplied.
      if (text.trim() !== '') {
        countyContests = parseSullivanOcrText(text, spec.url);
      }
    } else {
      // PDF summary formats (Electionware, Dominion, GEMS 2-column, ClearVote, Wyoming).
      const bytes = await fetchDocBytes(spec.url, MAX_PDF_BYTES, spec.containsPii === true);
      if (bytes === null) continue;
      const pages = await readItems(bytes);
      const lines =
        spec.format === 'gems-two-column' ? splitTwoColumnPdfPages(pages) : pdfPagesToLines(pages);

      // Rule 1 election-date check on first two pages before accepting results.
      const headerSample = lines.slice(0, 60).join(' ');
      if (headerSample !== '' && !isNov2025GeneralDocument(headerSample)) {
        // Still allow Dominion reports whose page 1 lacks a header date if no wrong year appears.
        const hasWrongYear = /\b(?:2017|2023|2024|2026|primary|may\s+20)\b/iu.test(headerSample);
        if (hasWrongYear) {
          failed.push(spec.url);
          continue;
        }
      }

      if (spec.format === 'verity-cumulative') {
        countyContests = parseVerityCumulativeLines(lines, spec);
      } else if (spec.format === 'electionware-summary') {
        countyContests = parseElectionwareSummaryLines(lines, spec);
        allMunicipalContests.push(...parseElectionwareMunicipalLines(lines, spec));
      } else if (spec.format === 'dominion-summary') {
        countyContests = parseDominionSummaryLines(lines, spec);
      } else if (spec.format === 'gems-two-column') {
        countyContests = parseGemsTwoColumnLines(lines, spec);
      } else if (spec.format === 'clearvote-sovc') {
        countyContests = parseClearVoteSovcLines(lines, spec);
      } else {
        countyContests = parseWyomingTotalsLines(lines, spec.url);
      }
    }

    // Fetch and merge supplemental write-in report / casting-of-lots / accepted write-ins if configured.
    if (spec.supplement !== undefined) {
      const supBytes = await fetchDocBytes(
        spec.supplement.url,
        spec.supplement.format === 'perry-accepted-writeins-xlsx' ? MAX_XLSX_BYTES : MAX_PDF_BYTES,
        spec.supplement.containsPii === true,
      );
      if (supBytes !== null) {
        if (spec.supplement.format === 'perry-accepted-writeins-xlsx') {
          const accepted = await parsePerryAcceptedWriteInsWorkbook(supBytes, spec.supplement.url);
          countyContests = mergeWriteInContests(countyContests, accepted);
        } else {
          const supPages = await readItems(supBytes);
          const supLines = pdfPagesToLines(supPages);
          if (spec.supplement.format === 'electionware-writein-report') {
            const wi = parseElectionwareWriteInReportLines(supLines, {
              ...spec,
              url: spec.supplement.url,
            });
            countyContests = mergeWriteInContests(countyContests, wi);
          } else if (spec.supplement.format === 'northumberland-writein-winners') {
            const wi = parseNorthumberlandWriteInWinnersLines(supLines, spec.supplement.url);
            countyContests = mergeWriteInContests(countyContests, wi);
          } else if (spec.supplement.format === 'schuylkill-writein-winners') {
            const wi = parseSchuylkillWriteInWinnersLines(supLines, spec.supplement.url);
            countyContests = mergeWriteInContests(countyContests, wi);
          } else if (spec.supplement.format === 'beaver-casting-of-lots') {
            const lots = parseBeaverLotsLines(supLines);
            countyContests = mergeLotsIntoContests(countyContests, lots, {
              ...spec,
              url: spec.supplement.url,
            });
          } else {
            const lots = parseMontgomeryLotsLines(supLines);
            countyContests = mergeLotsIntoContests(countyContests, lots, {
              ...spec,
              url: spec.supplement.url,
            });
          }
        }
      }
    }

    allContests.push(...countyContests);
  }

  const resolved = resolvePaPrecinctContests(allContests, {
    precinctIndex: opts.precinctIndex ?? null,
  });
  const boardOut = officersToDirectoryRows(resolved.seated, PA_PRECINCT_OFFICERS_KEY, ctx.today);
  const municipalResolved = resolvePaMunicipalContests(allMunicipalContests);
  const muniOut = municipalWinnersToDirectoryRows(
    municipalResolved.winners,
    PA_PRECINCT_OFFICERS_KEY,
    ctx.today,
  );
  const rows = [...boardOut.rows, ...muniOut.rows];
  const droppedContact = boardOut.droppedContact + muniOut.droppedContact;

  if (rows.length === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory: PA_PRECINCT_OFFICERS_KEY,
        url: refused[0] ?? PA_PRECINCT_OFFICERS.url,
        status: 403,
      };
    }
    return {
      kind: 'fetch_error',
      directory: PA_PRECINCT_OFFICERS_KEY,
      url: failed[0] ?? PA_PRECINCT_OFFICERS.url,
    };
  }

  return {
    kind: 'ok',
    directory: PA_PRECINCT_OFFICERS_KEY,
    rows,
    counts: countsOf(rows, documents, droppedContact, resolved.held.length),
    refused,
    failed,
    unreadLines:
      resolved.held.length > 0
        ? [`${String(resolved.held.length)} precinct seats held under safety rules`]
        : [],
  };
}

/** Hart Verity "Cumulative Results with Aliases" (Delaware County): ballot names and every write-in, `(W)`. */
export function parseVerityCumulativeLines(
  lines: readonly string[],
  spec: Pick<PaCountySourceSpec, 'countyGeoid' | 'countyName' | 'url'>,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaBoardContest[] {
  const byKey = new Map<
    string,
    { role: PaBoardRole; rawPrecinct: string; candidates: PaCandidateTally[]; unresolved: number }
  >();
  let cur: {
    role: PaBoardRole;
    rawPrecinct: string;
    candidates: PaCandidateTally[];
    unresolved: number;
  } | null = null;
  for (const raw of lines) {
    const line = words(raw);
    if (/\(Vote for /iu.test(line)) {
      const h = /^(.*?)\s+(Judge|Inspector) of Elections?\s+-\s+\(Vote for/iu.exec(line);
      if (h?.[1] === undefined || h[2] === undefined) {
        cur = null;
        continue;
      }
      const role: PaBoardRole = /judge/iu.test(h[2]) ? 'judge' : 'inspector';
      const key = `${role}|${h[1]}`;
      cur = byKey.get(key) ?? { role, rawPrecinct: h[1], candidates: [], unresolved: 0 };
      byKey.set(key, cur);
      continue;
    }
    if (cur === null) continue;
    const u = /^Unresolved write-in votes:.*\s([\d,]+)$/iu.exec(line);
    if (u?.[1] !== undefined) {
      cur.unresolved += parseVoteInt(u[1]);
      continue;
    }
    const c =
      /^(?:\(\d+\)\s+)?(.+?)\s+(?:(DEM|REP|D\/R|R\/D|LIB|GRN|IND|NON)\s+)?(?:(\(W\))\s+)?[\d,]+ [\d.]+% [\d,]+ [\d.]+% [\d,]+ [\d.]+% ([\d,]+) [\d.]+%$/u.exec(
        line,
      );
    if (c?.[1] === undefined || c[4] === undefined || /^Cast Votes/iu.test(c[1])) continue;
    const isWriteIn = c[3] !== undefined;
    // A party mark on a write-in entry reflects who wrote the name in, never the person's party.
    cur.candidates.push({
      rawName: c[1],
      votes: parseVoteInt(c[4]),
      party: isWriteIn ? null : normalizePaParty(c[2]),
      isWriteIn,
    });
  }
  return [...byKey.values()].map((v) => ({
    countyGeoid: spec.countyGeoid,
    countyName: spec.countyName,
    role: v.role,
    rawPrecinct: v.rawPrecinct,
    precinctCode: null,
    candidates: v.candidates,
    unresolvedWriteInVotes: v.unresolved,
    hasNamedWriteIns: v.candidates.some((c) => c.isWriteIn),
    sourceUrl: spec.url,
    asOf,
  }));
}

// ---------------------------------------------------------------------------
// Pennsylvania Township & Borough Ballot Winners from Electionware Summaries
// ---------------------------------------------------------------------------

export type PaMunicipalRole =
  | 'supervisor'
  | 'commissioner'
  | 'auditor'
  | 'tax_collector'
  | 'council'
  | 'mayor'
  | 'school_director';

export type PaMunicipalContest = {
  readonly countyGeoid: string;
  readonly countyName: string;
  readonly role: PaMunicipalRole;
  readonly rawMunicipality: string;
  readonly muniKind: 'B' | 'T' | 'C' | null;
  readonly seats: number;
  readonly termYears: number | null;
  readonly candidates: readonly PaCandidateTally[];
  readonly unresolvedWriteInVotes: number;
  readonly maxNamedWriteInVotes: number;
  readonly sourceUrl: string;
  readonly asOf: string;
};

export type PaMunicipalWinner = {
  readonly countyGeoid: string;
  readonly countyName: string;
  readonly role: PaMunicipalRole;
  readonly officeTitle:
    | 'Supervisor'
    | 'Commissioner'
    | 'Auditor'
    | 'Tax Collector'
    | 'Council'
    | 'Mayor'
    | 'School Director';
  readonly bodyName: string | null;
  readonly rawMunicipality: string;
  readonly muniKind: 'B' | 'T' | 'C' | null;
  readonly holder: HolderName;
  readonly personKey: string;
  readonly party: string | null;
  readonly votes: number;
  readonly termYears: number | null;
  readonly sourceUrl: string;
  readonly asOf: string;
};

export type PaHeldMunicipalSeat = {
  readonly countyGeoid: string;
  readonly countyName: string;
  readonly role: PaMunicipalRole;
  readonly rawMunicipality: string;
  readonly reason: 'tie' | 'write_in_threat' | 'dissolved_municipality' | 'no_ballot_winner';
};

const NON_MUNICIPAL_CONTEST_RE =
  /\b(?:judge\s+of\s+elections?|inspectors?\s+of\s+elections?|primary|committee|constable|common\s+pleas|superior\s+court|commonwealth\s+court|supreme\s+court|magisterial|retention|referendum|question|prothonotary|register\s+of\s+wills|recorder\s+of\s+deeds|clerk\s+of\s+courts|sheriff|district\s+attorney|coroner|jury\s+commissioner|county\s+(?:commissioner|auditor|treasurer|controller|executive|council))\b/iu;

const MUNICIPAL_ROLE_SPECS: readonly {
  readonly role: PaMunicipalRole;
  readonly pattern: RegExp;
}[] = [
  {
    role: 'school_director',
    pattern:
      /\b(?:school\s+directors?(?:\s+at[- ]large)?|board\s+of\s+school\s+directors?|school\s+board(?:\s+directors?)?)\b/iu,
  },
  { role: 'tax_collector', pattern: /\b(?:(?:borough|township|city)\s+)?tax\s+collector\b/iu },
  {
    role: 'supervisor',
    pattern: /\b(?:(?:township|board\s+of)\s+)?supervisors?\b/iu,
  },
  {
    role: 'commissioner',
    pattern: /\b(?:(?:township|twp\.?|board\s+of)\s+)?commissioners?\b/iu,
  },
  { role: 'auditor', pattern: /\b(?:(?:township|borough|city)\s+)?auditors?\b/iu },
  {
    role: 'council',
    pattern:
      /\b(?:(?:borough|city|town)\s+council(?:\s+(?:president|members?))?|members?\s+of\s+(?:borough\s+|city\s+|town\s+)?council|council\s*(?:president|members?|man|woman|men|women|persons?)|council)\b/iu,
  },
  { role: 'mayor', pattern: /\b(?:(?:borough|city|town)\s+)?mayor\b/iu },
];

/**
 * Extracts municipal or school office role (`supervisor` | `commissioner` | `auditor` |
 * `tax_collector` | `council` | `mayor` | `school_director`), municipality or school district
 * name, printed municipality kind (`B`/`T`/`C`/null), vote-for seat count, and term length from
 * an ES&S Electionware contest heading.
 */
export function parseMunicipalContestHeading(rawTitle: string): {
  readonly role: PaMunicipalRole;
  readonly rawMunicipality: string;
  readonly muniKind: 'B' | 'T' | 'C' | null;
  readonly seats: number | null;
  readonly termYears: number | null;
} | null {
  const cleanedRaw = words(rawTitle);
  if (cleanedRaw === '' || NON_MUNICIPAL_CONTEST_RE.test(cleanedRaw)) return null;

  const muniKind = municipalityKind(cleanedRaw);
  const voteForMatch = /\bVote\s+For\s+(\d+)\b/iu.exec(cleanedRaw);
  const seats = voteForMatch?.[1] !== undefined ? Number(voteForMatch[1]) : null;
  const termMatch = /\b([246])\s*[-]?\s*(?:year|yr\.?)(?:\s+term)?\b/iu.exec(cleanedRaw);
  const termYears = termMatch?.[1] !== undefined ? Number(termMatch[1]) : null;

  const text = cleanedRaw
    .replace(/\s*\(?\s*Vote\s+For\s+\d+\s*\)?\s*/giu, ' ')
    .replace(/\s*[-–—]?\s*\(?\s*[246]\s*[-]?\s*(?:year|yr\.?)(?:\s+term)?\s*\)?\s*/giu, ' ')
    .replace(/\s*\(?\s*(?:unexpired|full|regular)\s+term\s*\)?\s*/giu, ' ')
    .replace(/\s*--\s*vote\s+one\s*$/giu, '')
    .replace(/\s*-\s*vote\s+for\s+one\s*$/giu, '')
    .trim();
  if (text === '') return null;

  let matchedRole: PaMunicipalRole | null = null;
  let roleMatch: RegExpExecArray | null = null;
  for (const spec of MUNICIPAL_ROLE_SPECS) {
    const m = spec.pattern.exec(text);
    if (m !== null) {
      matchedRole = spec.role;
      roleMatch = m;
      break;
    }
  }
  if (matchedRole === null || roleMatch === null) return null;

  // Guard township commissioners against any bare county-level commissioner heading.
  if (
    matchedRole === 'commissioner' &&
    /\bcounty\b/iu.test(cleanedRaw) &&
    !/\b(?:township|twp\.?|ward)\b/iu.test(cleanedRaw)
  ) {
    return null;
  }

  let before = text
    .slice(0, roleMatch.index)
    .replace(/[\s,:-]+$/u, '')
    .trim();
  let after = text
    .slice(roleMatch.index + roleMatch[0].length)
    .replace(/^[\s,:-]*(?:(?:for|of|in)\s+)?/iu, '')
    .replace(/^[\s,:-]+/u, '')
    .trim();

  // Strip ward, district, region, precinct, and at-large qualifiers WITHOUT stripping real
  // municipality names such as "Ward Township" (Tioga County).
  const stripSubdivisionQualifiers = (value: string): string =>
    value
      .replace(
        /\b(?:ward|wd\.?|district|dist\.?|region|reg\.?|precinct|pct\.?)\s+(?:#?\d+(?:-\d+)?|(?:one|two|three|four|five|six|seven|eight|nine|ten)\b|(?:ix|iv|v?i{1,3})\b|[a-z](?=\s|$))/giu,
        '',
      )
      .replace(
        /\b(?:\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)\s+(?:ward|district|region)\b/giu,
        '',
      )
      .replace(/\bat[- ]large\b/giu, '')
      .replace(/^[\s,:–—-]+|[\s,:–—-]+$/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();

  before = stripSubdivisionQualifiers(before);
  after = stripSubdivisionQualifiers(after);

  let rawMunicipality = [before, after]
    .filter((p) => p !== '')
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();

  if (matchedRole === 'school_director') {
    // Strip a trailing standalone single-letter region marker (e.g. "COMMODORE PERRY A" -> "COMMODORE PERRY").
    rawMunicipality = rawMunicipality.replace(/\s+[A-C]$/u, '').trim();
    // Collapse repeated district wording emitted by counties that print region twice.
    rawMunicipality = rawMunicipality.replace(/[-–—\s]+$/u, '').trim();
  }

  if (rawMunicipality === '' || /^\d+$/u.test(rawMunicipality)) return null;
  // Reject bare kind words with no actual municipality or district name.
  const stripped = rawMunicipality
    .replace(
      /\b(?:BOR(?:O(?:UGH)?)?|TWP|TWSP|TOWNSHIP|CITY|TOWN|SCHOOL|DISTRICT|SD|AREA|REGION|AT|LARGE)\.?\b/giu,
      '',
    )
    .trim();
  if (stripped === '') return null;

  return {
    role: matchedRole,
    rawMunicipality,
    muniKind: matchedRole === 'school_director' ? null : muniKind,
    seats,
    termYears,
  };
}

/**
 * Parses township and borough municipal contests (`Supervisor`, `Auditor`, `Tax Collector`,
 * `Council`, `Mayor`) from an ES&S Electionware Summary Results Report PDF.
 * Tracks write-in totals to guard against seating a ballot candidate beaten by a write-in,
 * while never seating a write-in from this pass.
 */
export function parseElectionwareMunicipalLines(
  lines: readonly string[],
  spec: Pick<PaCountySourceSpec, 'countyGeoid' | 'countyName' | 'url'>,
  asOf: string = PA_ELECTION_BOARD_ELECTION_DATE,
): readonly PaMunicipalContest[] {
  const contests: PaMunicipalContest[] = [];
  let current: {
    role: PaMunicipalRole;
    rawMunicipality: string;
    muniKind: 'B' | 'T' | 'C' | null;
    seats: number;
    termYears: number | null;
    candidates: PaCandidateTally[];
    writeInTotals: number;
    notAssigned: number;
    scattered: number;
    maxNamedWriteInVotes: number;
  } | null = null;

  const flush = () => {
    if (current === null) return;
    const namedWriteInVotes = current.candidates
      .filter((c) => c.isWriteIn)
      .reduce((sum, c) => sum + c.votes, 0);
    const unresolved = Math.max(
      current.notAssigned,
      Math.max(0, current.writeInTotals - namedWriteInVotes - current.scattered),
    );
    contests.push({
      countyGeoid: spec.countyGeoid,
      countyName: spec.countyName,
      role: current.role,
      rawMunicipality: current.rawMunicipality,
      muniKind: current.muniKind,
      seats: current.seats,
      termYears: current.termYears,
      candidates: current.candidates,
      unresolvedWriteInVotes: unresolved,
      maxNamedWriteInVotes: current.maxNamedWriteInVotes,
      sourceUrl: spec.url,
      asOf,
    });
    current = null;
  };

  const NOISE_HEADER =
    /^(?:Summary Results Report|Election Summary|OFFICIAL RESULTS|UNOFFICIAL RESULTS|CERTIFIED RESULTS|STATISTICS|Statistics|Precincts Reporting|TOTAL\b|Provisional|Absentee|Mail|Election Day|Overvotes|Undervotes|Contest Totals|Total Votes Cast|Page \d+|Run Date|Report Generated|MUNICIPAL|GENERAL ELECTION|General\s+November|November \d|4 November)/iu;

  for (let i = 0; i < lines.length; i += 1) {
    let line = words(lines[i] ?? '');
    if (line === '') continue;

    // A precinct-board contest ends any open municipal contest.
    if (parseBoardContestHeading(line) !== null && !/^Write-In/iu.test(line)) {
      flush();
      continue;
    }

    const maybeMuni = parseMunicipalContestHeading(line);
    if (maybeMuni !== null && !/^\d+\s+\d+/u.test(line) && !/^Write-In/iu.test(line)) {
      flush();
      current = {
        role: maybeMuni.role,
        rawMunicipality: maybeMuni.rawMunicipality,
        muniKind: maybeMuni.muniKind,
        seats: maybeMuni.seats ?? 1,
        termYears: maybeMuni.termYears,
        candidates: [],
        writeInTotals: 0,
        notAssigned: 0,
        scattered: 0,
        maxNamedWriteInVotes: 0,
      };
      continue;
    }

    // Flush when hitting any other non-municipal contest header followed by `Vote For`.
    const nextLine = words(lines[i + 1] ?? '');
    if (
      current !== null &&
      /^\(?Vote\s+For\s+\d+\)?$/iu.test(nextLine) &&
      !NOISE_HEADER.test(line) &&
      !/^\(?Vote\s+For\s+\d+\)?$/iu.test(line)
    ) {
      flush();
      continue;
    }

    if (current === null) continue;

    const voteForLine = /^\(?Vote\s+For\s+(\d+)\)?$/iu.exec(line);
    if (voteForLine?.[1] !== undefined) {
      const n = Number(voteForLine[1]);
      if (n >= 1 && n <= 16) current.seats = n;
      continue;
    }

    if (/^(?:Total Votes Cast|Contest Totals|Overvotes|Undervotes)\b/iu.test(line)) continue;
    if (NOISE_HEADER.test(line)) continue;

    const wiTotals = /^Write[- ]?In\s+Totals?\s+([\d,]+)(?:\s|$)/iu.exec(line);
    if (wiTotals?.[1] !== undefined) {
      current.writeInTotals = Math.max(current.writeInTotals, parseVoteInt(wiTotals[1]));
      continue;
    }

    const notAssigned = /^Not\s+Assigned\s+([\d,]+)(?:\s|$)/iu.exec(line);
    if (notAssigned?.[1] !== undefined) {
      current.notAssigned = Math.max(current.notAssigned, parseVoteInt(notAssigned[1]));
      continue;
    }

    // Join wrapped write-in names so continuation lines never parse as ballot candidates.
    if (
      /^(?:(?:DEM|REP|Dem|Rep|D\/R|R\/D|DEM\/REP|REP\/DEM|Dem\/Rep|Rep\/Dem|LIB|Lib|LBR|GRN|IND|NON)\s+)?Write[- ]?In\s*:/iu.test(
        line,
      )
    ) {
      let joined = '';
      let k = i + 1;
      while (k < lines.length && k <= i + 3) {
        const more = words(lines[k] ?? '');
        if (
          !/^[A-Za-z][A-Za-z'’.,\-\s()]*$/u.test(more) ||
          NOISE_HEADER.test(more) ||
          /^(?:Write|Not Assigned|Total|Contest|JUDGE|INSPECTOR|REP\b|DEM\b)/iu.test(more) ||
          parseBoardContestHeading(more) !== null ||
          parseMunicipalContestHeading(more) !== null ||
          /^\(?Vote\s+For/iu.test(words(lines[k + 1] ?? ''))
        ) {
          break;
        }
        joined += ` ${more}`;
        k += 1;
      }
      if (joined !== '') {
        const parts =
          /^((?:(?:DEM|REP|Dem|Rep|D\/R|R\/D|DEM\/REP|REP\/DEM|Dem\/Rep|Rep\/Dem|LIB|Lib|LBR|GRN|IND|NON)\s+)?Write[- ]?In\s*:)\s*(.*?)\s*((?:[\d,]+)(?:\s+[\d,.%]+)*)$/iu.exec(
            line,
          );
        if (parts?.[1] !== undefined && parts[2] !== undefined && parts[3] !== undefined) {
          line = `${parts[1]} ${parts[2]}${joined} ${parts[3]}`;
          i = k - 1;
        }
      }
    }

    const wiNamed =
      /^(?:(?:DEM|REP|Dem|Rep|D\/R|R\/D|DEM\/REP|REP\/DEM|Dem\/Rep|Rep\/Dem|LIB|Lib|LBR|GRN|IND|NON)\s+)?Write[- ]?In\s*:\s*(.+?)\s+([\d,]+)(?:\s+[\d,.%]+)*$/iu.exec(
        line,
      );
    if (wiNamed?.[1] !== undefined && wiNamed[2] !== undefined) {
      const rawCandidate = wiNamed[1].trim();
      const votes = parseVoteInt(wiNamed[2]);
      if (/^scat(?:tered)?\b/iu.test(rawCandidate)) {
        current.scattered += votes;
      } else {
        current.maxNamedWriteInVotes = Math.max(current.maxNamedWriteInVotes, votes);
        current.candidates.push({
          rawName: rawCandidate,
          votes,
          party: null,
          isWriteIn: true,
        });
      }
      continue;
    }

    const candMatch =
      /^(?:(?<party>DEM|REP|Dem|Rep|D\/R|R\/D|DEM\/REP|REP\/DEM|Dem\/Rep|Rep\/Dem|LIB|Lib|LBR|GRN|IND|NON)\s+)?(?<name>[A-Za-z][A-Za-z'’.,\-\s()]+?)\s+(?<votes>[\d,]+)(?:\s+[\d,.%]+){1,4}$/u.exec(
        line,
      );
    if (candMatch?.groups?.['name'] !== undefined && candMatch.groups['votes'] !== undefined) {
      const rawName = candMatch.groups['name'].trim();
      if (NOISE_HEADER.test(rawName) || isUnnamedWriteInLabel(rawName)) continue;
      const votes = parseVoteInt(candMatch.groups['votes']);
      const party = normalizePaParty(candMatch.groups['party']?.toUpperCase());
      current.candidates.push({
        rawName,
        votes,
        party,
        isWriteIn: false,
      });
    }
  }
  flush();
  return contests;
}

function municipalOfficeSpec(role: PaMunicipalRole): {
  readonly officeTitle:
    | 'Supervisor'
    | 'Commissioner'
    | 'Auditor'
    | 'Tax Collector'
    | 'Council'
    | 'Mayor'
    | 'School Director';
  readonly bodyName: string | null;
} {
  switch (role) {
    case 'supervisor':
      return { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' };
    case 'commissioner':
      return { officeTitle: 'Commissioner', bodyName: 'Board of Commissioners' };
    case 'auditor':
      return { officeTitle: 'Auditor', bodyName: null };
    case 'tax_collector':
      return { officeTitle: 'Tax Collector', bodyName: null };
    case 'council':
      return { officeTitle: 'Council', bodyName: 'Council' };
    case 'mayor':
      return { officeTitle: 'Mayor', bodyName: null };
    case 'school_director':
      return { officeTitle: 'School Director', bodyName: 'Board of School Directors' };
  }
}

/**
 * Resolves Electionware municipal contests into ballot winners ONLY:
 * - Never seats any write-in candidate.
 * - Holds any seat where unresolved or named write-in votes could beat or tie the ballot winner.
 * - Combines cross-filed party lines for the same candidate within one contest.
 * - Holds ties at the seat cutoff and dissolved municipalities (e.g. Sandy Township, Clearfield).
 */
export function resolvePaMunicipalContests(contests: readonly PaMunicipalContest[]): {
  readonly winners: readonly PaMunicipalWinner[];
  readonly held: readonly PaHeldMunicipalSeat[];
} {
  const winners: PaMunicipalWinner[] = [];
  const held: PaHeldMunicipalSeat[] = [];

  for (const contest of contests) {
    // Sandy Township (Clearfield County) consolidated with DuBois in January 2026.
    const cleanMuniUpper = contest.rawMunicipality
      .toUpperCase()
      .replace(/\b(?:TOWNSHIP|TWP\.?|TWSP\.?|BOROUGH|BORO\.?|BOR\.?|CITY)\b/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    if (contest.countyGeoid === '42033' && cleanMuniUpper === 'SANDY' && contest.muniKind !== 'B') {
      held.push({
        countyGeoid: contest.countyGeoid,
        countyName: contest.countyName,
        role: contest.role,
        rawMunicipality: contest.rawMunicipality,
        reason: 'dissolved_municipality',
      });
      continue;
    }

    // Aggregate strictly ballot candidates (never write-ins), combining cross-filed party lines.
    const byPerson = new Map<
      string,
      {
        holder: HolderName;
        personKey: string;
        votes: number;
        parties: Set<string>;
      }
    >();
    for (const cand of contest.candidates) {
      if (cand.isWriteIn || cand.votes <= 0) continue;
      const holder = normalizeOfficerName(cand.rawName);
      if (holder === null) continue;
      const pKey = nameKey(holder.first, holder.last);
      if (pKey === null) continue;
      const existing = byPerson.get(pKey);
      if (existing === undefined) {
        const parties = new Set<string>();
        if (cand.party !== null) parties.add(cand.party);
        byPerson.set(pKey, {
          holder,
          personKey: pKey,
          votes: cand.votes,
          parties,
        });
      } else {
        existing.votes += cand.votes;
        if (cand.party !== null) existing.parties.add(cand.party);
      }
    }

    const sorted = [...byPerson.values()].sort(
      (a, b) => b.votes - a.votes || a.holder.full.localeCompare(b.holder.full),
    );
    if (sorted.length === 0) {
      held.push({
        countyGeoid: contest.countyGeoid,
        countyName: contest.countyName,
        role: contest.role,
        rawMunicipality: contest.rawMunicipality,
        reason: 'no_ballot_winner',
      });
      continue;
    }

    const seats = Math.max(1, contest.seats);
    const selected: (typeof sorted)[number][] = [];
    let i = 0;
    while (i < sorted.length && selected.length < seats) {
      const cur = sorted[i];
      if (cur === undefined) break;
      let j = i + 1;
      while (j < sorted.length && sorted[j]?.votes === cur.votes) {
        j += 1;
      }
      const tieGroup = sorted.slice(i, j);
      const remaining = seats - selected.length;
      if (tieGroup.length <= remaining) {
        selected.push(...tieGroup);
        i = j;
        continue;
      }
      held.push({
        countyGeoid: contest.countyGeoid,
        countyName: contest.countyName,
        role: contest.role,
        rawMunicipality: contest.rawMunicipality,
        reason: 'tie',
      });
      break;
    }

    const writeInThreat = Math.max(contest.unresolvedWriteInVotes, contest.maxNamedWriteInVotes);
    const officeSpec = municipalOfficeSpec(contest.role);

    for (const w of selected) {
      if (writeInThreat > 0 && w.votes <= writeInThreat) {
        held.push({
          countyGeoid: contest.countyGeoid,
          countyName: contest.countyName,
          role: contest.role,
          rawMunicipality: contest.rawMunicipality,
          reason: 'write_in_threat',
        });
        continue;
      }
      const party =
        w.parties.size === 1 ? ([...w.parties][0] ?? null) : w.parties.size > 1 ? 'D/R' : null;
      winners.push({
        countyGeoid: contest.countyGeoid,
        countyName: contest.countyName,
        role: contest.role,
        officeTitle: officeSpec.officeTitle,
        bodyName: officeSpec.bodyName,
        rawMunicipality: contest.rawMunicipality,
        muniKind: contest.muniKind,
        holder: w.holder,
        personKey: w.personKey,
        party,
        votes: w.votes,
        termYears: contest.termYears,
        sourceUrl: contest.sourceUrl,
        asOf: contest.asOf,
      });
    }
  }

  return { winners, held };
}

/** Converts resolved PA municipal and school ballot winners into zero-PII `DirectoryRow` records. */
export function municipalWinnersToDirectoryRows(
  winners: readonly PaMunicipalWinner[],
  directory: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const raw: DirectoryRow[] = [];
  for (const w of winners) {
    const unitKind =
      w.role === 'school_director'
        ? 'school_district'
        : w.muniKind === 'T' || w.role === 'supervisor' || w.role === 'commissioner'
          ? 'township'
          : w.muniKind === 'B'
            ? 'borough'
            : 'city';
    const seatHint =
      w.role === 'school_director' ? '~S' : w.muniKind !== null ? `~${w.muniKind}` : '~?';
    const quoteParts = [
      `${w.countyName} County`,
      w.rawMunicipality,
      w.officeTitle,
      w.holder.full,
      `${String(w.votes)} votes`,
      'Ballot winner (Nov 4, 2025)',
    ];
    raw.push(
      directoryRow({
        directory,
        unit: {
          state: 'PA',
          name: w.rawMunicipality,
          kind: unitKind,
          county: `${w.countyName} County`,
        },
        officeTitle: w.officeTitle,
        bodyName: w.bodyName,
        seat: seatHint,
        holder: w.holder,
        party: w.party,
        selection: 'elected',
        asOf: w.asOf,
        readOn,
        sourceUrl: w.sourceUrl,
        quote: quoteParts.join(SEP),
      }),
    );
  }
  const cleaned = cleanRows(raw);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact };
}
