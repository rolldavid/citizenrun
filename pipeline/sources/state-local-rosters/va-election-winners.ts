// Virginia: the Department of Elections' four certified general "Election Winners" CSV reports
// (2023, 2024, 2025, 2026) combined with its post-2023 special-election JSON exports as one
// coherent local officeholder roster.
//
// Each general election metadata JSON under `/results/public/api/elections/virginia/<id>` exposes
// `publicReportCategories[].reports[]`; the report named "Election Winners" points to a
// Windows-1252 CSV blob with columns:
//   Locality, District, Office, PoliticalParty, BallotName, Seats, CandidateId
//
// Seat placement rules (grounded in Virginia Department of Elections schedules and statutes):
// - Normalize locality and town names via documented Virginia aliases (La Crosse, Mount Crawford,
//   Mount Jackson, King and Queen, St. Paul, Pamplin City) and strip town ward codes.
// - Empty Locality with comma-separated places in District/Office is a joint constitutional
//   contest: emit the same officer for every participating county and independent city.
// - Empty Locality without commas is a multi-county town (e.g. Belle Haven, Farmville, Saltville).
// - Washington is both a county and a town in Rappahannock County: the 2026 Town of Washington
//   Treasurer row belongs to the town, never Washington County.
// - By default seat the newest class of each seat label; where the state schedule gives a label
//   two active 4-year staggered classes (e.g. Wise, Prince George, Newport News school board,
//   Winchester, Poquoson, Arlington, and 4-year staggered at-large councils/school boards), keep
//   all active classes so a newer class never pushes out the other sitting class.
// - Apply special-election exports (export-<id>.json) and inline "- Special" winners so former
//   members replaced via special election do not come back, keeping the old class's term end.
// - Hold the 15 seats on the state 2027 November Special Elections list without a new certified
//   winner after 2026-12-23 so no stale holder is emitted.
// - Zero PII: candidate IDs and any accidental contact details are stripped before returning.
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['va-election-winners'] as const;

export const VA_ENR_INDEX_URL =
  'https://enr.elections.virginia.gov/results/public/api/jurisdictions/virginia';
export const VA_ENR_ELECTION_API =
  'https://enr.elections.virginia.gov/results/public/api/elections/virginia/';
export const VA_ENR_CDN_BASE = 'https://enr.elections.virginia.gov/cdn/results/';

export const VA_ELECTION_WINNERS_IDS = [
  '2023-Nov-Gen',
  '2024NovemberGeneral',
  '2025-November-General',
  '2026-November-General',
] as const;

export const VA_ELECTION_WINNERS: DirectorySource = {
  key: 'va-election-winners',
  state: 'VA',
  name: 'Virginia Certified Election Winners (2023-2026) and Special Election Exports',
  publisher: 'Virginia Department of Elections',
  url: VA_ENR_INDEX_URL,
  hosts: ['enr.elections.virginia.gov'],
  form: 'csv',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.elections.virginia.gov/privacy-policy/',
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'party',
    'termStart',
    'termEnd',
    'selection',
  ],
  notes:
    'Reads the four general Election Winners CSV reports (2023-2026, Windows-1252) and post-2023 special-election JSON exports from enr.elections.virginia.gov as one local officeholder roster.',
};

const JSON_MAX_BYTES = 10_000_000;
const CSV_MAX_BYTES = 10_000_000;

/** Raw columns of Virginia's "Election Winners" CSV report. */
export type WinnerCsvRow = {
  readonly locality: string;
  readonly district: string;
  readonly office: string;
  readonly politicalParty: string;
  readonly ballotName: string;
  readonly seats: number;
  /**
   * Optional source CandidateId token, kept strictly internal for within-scope collision checks
   * and never emitted on DirectoryRow or used as a cross-election person identifier.
   */
  readonly candidateId?: string;
};

/** One general Election Winners CSV file together with its election metadata. */
export type GeneralWinnersFile = {
  readonly electionId: string;
  readonly electionDate: string;
  readonly sourceUrl: string;
  readonly rows: readonly WinnerCsvRow[];
};

/** One special-election JSON export together with its election metadata. */
export type SpecialExportFile = {
  readonly electionId: string;
  readonly electionDate: string;
  readonly sourceUrl: string;
  readonly payload: unknown;
};

/** A vacated seat listed on the state special-elections list with no new certified winner yet. */
export type VacatedSeatHold = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly seat: string | null;
  /** The unexpired term end of the vacated class (`YYYY-MM-DD`); null matches any single-seat class. */
  readonly termEnd: string | null;
  /** Only a certified special election strictly after this date clears the hold. */
  readonly holdAsOf: string;
  readonly reason: string;
};

/**
 * The 15 local seats on Virginia Department of Elections `2027-November-Special-Elections.pdf`
 * (updated 2026-12-23) whose prior winner has left office without a new certified winner.
 */
export const VA_VACATED_SEAT_HOLDS: readonly VacatedSeatHold[] = [
  // 7 single-seat offices: exact stale holder suppressed regardless of prior election year.
  {
    unitName: 'Dickenson',
    unitKind: 'county',
    officeTitle: 'Clerk of the Circuit Court',
    seat: null,
    termEnd: null,
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Dickenson County Clerk of Court',
  },
  {
    unitName: 'Stafford',
    unitKind: 'county',
    officeTitle: 'Clerk of the Circuit Court',
    seat: null,
    termEnd: null,
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Stafford County Clerk of Court',
  },
  {
    unitName: 'Manassas',
    unitKind: 'city',
    officeTitle: 'Mayor',
    seat: null,
    termEnd: null,
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: City of Manassas Mayor',
  },
  {
    unitName: 'Madison',
    unitKind: 'town',
    officeTitle: 'Mayor',
    seat: null,
    termEnd: null,
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Town of Madison Mayor',
  },
  {
    unitName: 'Grottoes',
    unitKind: 'town',
    officeTitle: 'Mayor',
    seat: null,
    termEnd: null,
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Town of Grottoes Mayor',
  },
  {
    unitName: 'Franklin',
    unitKind: 'county',
    officeTitle: 'Board of Supervisors',
    seat: 'Boone District',
    termEnd: null,
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Franklin County Board of Supervisors, Boone',
  },
  {
    unitName: 'Franklin County Public Schools',
    unitKind: 'school_district',
    officeTitle: 'School Board',
    seat: 'Rocky Mount District',
    termEnd: null,
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Franklin County School Board, Rocky Mount',
  },
  // 8 at-large councils with an unnamed vacated seat in one class: hold the affected class so no
  // departed member shows as sitting while preserving the unaffected class.
  {
    unitName: 'Pearisburg',
    unitKind: 'town',
    officeTitle: 'Town Council',
    seat: null,
    termEnd: '2029-12-31',
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Town of Pearisburg Town Council',
  },
  {
    unitName: 'Windsor',
    unitKind: 'town',
    officeTitle: 'Town Council',
    seat: null,
    termEnd: '2028-12-31',
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Town of Windsor Town Council',
  },
  {
    unitName: 'Purcellville',
    unitKind: 'town',
    officeTitle: 'Town Council',
    seat: null,
    termEnd: '2028-12-31',
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Town of Purcellville Town Council',
  },
  {
    unitName: 'Round Hill',
    unitKind: 'town',
    officeTitle: 'Town Council',
    seat: null,
    termEnd: '2029-12-31',
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Town of Round Hill Town Council',
  },
  {
    unitName: 'Pulaski',
    unitKind: 'town',
    officeTitle: 'Town Council',
    seat: null,
    termEnd: '2028-12-31',
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Town of Pulaski Town Council',
  },
  {
    unitName: 'Grottoes',
    unitKind: 'town',
    officeTitle: 'Town Council',
    seat: null,
    termEnd: '2028-12-31',
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Town of Grottoes Town Council',
  },
  {
    unitName: 'Salem',
    unitKind: 'city',
    officeTitle: 'City Council',
    seat: null,
    termEnd: '2028-12-31',
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: City of Salem City Council',
  },
  {
    unitName: 'Saltville',
    unitKind: 'town',
    officeTitle: 'Town Council',
    seat: null,
    termEnd: '2028-12-31',
    holdAsOf: '2026-12-23',
    reason: '2027-November-Special-Elections.pdf: Town of Saltville Town Council',
  },
];

/** Documented Virginia town aliases matching Census GUS unit names. */
export const VA_TOWN_ALIASES: Readonly<Record<string, string>> = {
  lacrosse: 'La Crosse',
  'la crosse': 'La Crosse',
  'mt crawford': 'Mount Crawford',
  'mt. crawford': 'Mount Crawford',
  'mt jackson': 'Mount Jackson',
  'mt. jackson': 'Mount Jackson',
  'st paul': 'St. Paul',
  'st. paul': 'St. Paul',
  pamplin: 'Pamplin City',
  'pamplin city': 'Pamplin City',
};

/**
 * Virginia towns whose charters were repealed and therefore no longer exist as municipal
 * governments (Virginia Department of Elections Town Council election schedule, revised
 * 2026-09-02, page 3: Glen Lyn citizens voted to repeal the town charter in December 2024).
 */
const DISSOLVED_VA_TOWNS: ReadonlySet<string> = new Set(['glen lyn']);

/** Documented Virginia county aliases matching Census GUS unit names. */
export const VA_COUNTY_ALIASES: Readonly<Record<string, string>> = {
  'king & queen': 'King and Queen',
  'king and queen': 'King and Queen',
};

const LOWERCASE_WORDS: ReadonlySet<string> = new Set(['of', 'and', 'the', 'in', 'at', 'on', 'de']);

/** Title-cases ALL-CAPS Virginia ENR place/seat names while preserving abbreviations and particles. */
function titleCase(raw: string): string {
  const cleaned = words(raw);
  if (cleaned === '') return '';
  if (cleaned !== cleaned.toUpperCase()) return cleaned;
  return cleaned
    .toLowerCase()
    .split(' ')
    .map((word, index) => {
      if (index > 0 && LOWERCASE_WORDS.has(word)) return word;
      if (/^mc[a-z]{2,}$/u.test(word)) {
        return `Mc${word.charAt(2).toUpperCase()}${word.slice(3)}`;
      }
      if (word.includes('-')) {
        return word
          .split('-')
          .map((part) => (part === '' ? '' : part.charAt(0).toUpperCase() + part.slice(1)))
          .join('-');
      }
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

/** Normalizes a Virginia county name (without trailing "County"), applying documented aliases. */
export function normalizeVaCountyName(raw: string): string {
  const base = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  const alias = VA_COUNTY_ALIASES[base.toLowerCase()];
  return alias ?? titleCase(base);
}

/** Normalizes a Virginia independent city name (without trailing "City"). */
export function normalizeVaCityName(raw: string): string {
  const base = words(raw)
    .replace(/\s+City$/iu, '')
    .trim();
  return titleCase(base);
}

const TOWN_WARD_CODE_RE = /\s+WARD\s+(?:\d+[A-Z]?|[A-Z0-9]+)$/iu;

/**
 * Normalizes a Virginia town name by cutting leading "Town of", cutting trailing ward codes
 * (such as `FARMVILLE WARD 0950D` or `SOUTH HILL WARD 2290A`), and applying the documented
 * Virginia town aliases (`La Crosse`, `Mount Crawford`, `Mount Jackson`, `St. Paul`, `Pamplin City`).
 */
export function normalizeVaTownName(raw: string): string {
  const stripped = words(raw)
    .replace(/^Town\s+of\s+/iu, '')
    .replace(TOWN_WARD_CODE_RE, '')
    .replace(/,\s*(?:First|Second|Third|Fourth|Fifth|Ward\b).*$/iu, '')
    .replace(/\s+Ward\s+[A-Z0-9]+$/iu, '')
    .trim();
  const alias = VA_TOWN_ALIASES[stripped.toLowerCase()];
  return alias ?? titleCase(stripped);
}

/** Extracts a town ward label from the Office parenthetical or District ward code, if any. */
function extractTownWardSeat(district: string, office: string): string | null {
  if (/\bAt[-\s]Large\b/iu.test(office) || /\bAt[-\s]Large\b/iu.test(district)) {
    return 'At Large';
  }
  const paren = lastParen(office);
  if (paren !== null) {
    const commaWard =
      /,\s*((?:First|Second|Third|Fourth|Fifth|\d+\w*)\s+Ward|Ward\s+[A-Z0-9]+)$/iu.exec(paren);
    if (commaWard?.[1] !== undefined) return titleCase(commaWard[1]);
    const trailingWard = /\b((?:Ward\s+[A-Z0-9]+|[A-Za-z]+\s+Ward))$/iu.exec(paren);
    if (trailingWard?.[1] !== undefined) return titleCase(trailingWard[1]);
  }
  const codeMatch = /\bWARD\s+(?:\d+([A-Z])|([A-Z0-9]+))$/iu.exec(words(district));
  if (codeMatch !== null) {
    const suffix = codeMatch[1] ?? codeMatch[2] ?? '';
    return suffix === '' ? null : `Ward ${suffix.toUpperCase()}`;
  }
  return null;
}

/**
 * Namespaces a Virginia Election Winners `CandidateId` token strictly by issuer, election,
 * contest, district, and term class so source tokens never collide across elections or offices.
 */
export function vaScopedWinnerCandidateKey(input: {
  readonly election: string;
  readonly contest: string;
  readonly district: string;
  readonly termClass: 'regular' | 'special';
  readonly candidateId: string;
}): string | null {
  const token = words(input.candidateId);
  if (token === '') return null;
  const part = (value: string): string => words(value).toLowerCase();
  return [
    'va-enr',
    part(input.election),
    part(input.contest),
    part(input.district),
    input.termClass,
    token,
  ].join('|');
}

function decodeVaCsvBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function parseVaWinnersCsvInternal(bytes: Uint8Array, includeScopedToken: boolean): WinnerCsvRow[] {
  const text = decodeVaCsvBytes(bytes);
  const grid: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell !== '')) grid.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell !== '')) grid.push(row);
  }
  const header = (grid[0] ?? []).map((cell) => cell.replace(/^\uFEFF/u, '').trim());
  const indexOf = (name: string): number => header.indexOf(name);
  const iLoc = indexOf('Locality');
  const iDist = indexOf('District');
  const iOff = indexOf('Office');
  const iParty = indexOf('PoliticalParty');
  const iBallot = indexOf('BallotName');
  const iSeats = indexOf('Seats');
  const iCandidateId = indexOf('CandidateId');
  if (iLoc < 0 || iDist < 0 || iOff < 0 || iBallot < 0) return [];
  const out: WinnerCsvRow[] = [];
  for (const cells of grid.slice(1)) {
    const seatsRaw = iSeats >= 0 ? Number.parseInt((cells[iSeats] ?? '').trim(), 10) : 1;
    const candidateId =
      includeScopedToken && iCandidateId >= 0 ? words(cells[iCandidateId] ?? '') : '';
    out.push({
      locality: words(cells[iLoc] ?? ''),
      district: words(cells[iDist] ?? ''),
      office: words(cells[iOff] ?? ''),
      politicalParty: iParty >= 0 ? words(cells[iParty] ?? '') : '',
      ballotName: words(cells[iBallot] ?? ''),
      seats: Number.isFinite(seatsRaw) && seatsRaw > 0 ? seatsRaw : 1,
      ...(candidateId !== '' ? { candidateId } : {}),
    });
  }
  return out;
}

/** Parses RFC-4180 CSV bytes (UTF-8 with Windows-1252 fallback) into typed `WinnerCsvRow` objects while dropping CandidateId. */
export function parseWindows1252Csv(bytes: Uint8Array): WinnerCsvRow[] {
  return parseVaWinnersCsvInternal(bytes, false);
}

/** Parses Election Winners CSV bytes keeping `candidateId` strictly for within-scope collision checks. */
export function parseVaWinnersCsvWithScopedTokens(bytes: Uint8Array): WinnerCsvRow[] {
  return parseVaWinnersCsvInternal(bytes, true);
}

/** Extracts the Election Winners CSV report metadata from an election detail JSON object. */
export function findWinnersReportBlob(electionMeta: unknown): {
  readonly jurisdictionId: string;
  readonly blobName: string;
  readonly electionDate: string;
  readonly isOfficial: boolean;
} | null {
  if (electionMeta === null || typeof electionMeta !== 'object') return null;
  const meta = electionMeta as {
    jurisdictionId?: unknown;
    electionDate?: unknown;
    isOfficialResults?: unknown;
    publicReportCategories?: unknown;
  };
  if (typeof meta.jurisdictionId !== 'string' || typeof meta.electionDate !== 'string') {
    return null;
  }
  const categories = Array.isArray(meta.publicReportCategories) ? meta.publicReportCategories : [];
  for (const cat of categories) {
    if (cat === null || typeof cat !== 'object') continue;
    const reports = (cat as { reports?: unknown }).reports;
    if (!Array.isArray(reports)) continue;
    for (const rep of reports) {
      if (rep === null || typeof rep !== 'object') continue;
      const r = rep as { reportName?: unknown; blobName?: unknown };
      if (r.reportName === 'Election Winners' && typeof r.blobName === 'string') {
        return {
          jurisdictionId: meta.jurisdictionId,
          blobName: r.blobName,
          electionDate: meta.electionDate,
          isOfficial: meta.isOfficialResults === true,
        };
      }
    }
  }
  return null;
}

const NON_LOCAL_OFFICE_RE =
  /\b(?:President|Vice President|United States Senator|House of Representatives|House of Delegates|Senate of Virginia|Governor|Lieutenant Governor|Attorney General)\b/iu;

const REFERENDUM_RE =
  /\b(?:Proposed Constitutional Amendment|Referendum|Bond|Form of Government|Question|Meals Tax|Sales Tax)\b/iu;

const WRITE_IN_PLACEHOLDER_RE = /^(?:write[\s-]?in|scattered|none|blank|overvote|undervote)$/iu;

function lastParen(text: string): string | null {
  const match = /\(([^()]+)\)\s*$/u.exec(text);
  return match?.[1] === undefined ? null : words(match[1]);
}

function cleanWinnerName(raw: string): string {
  return words(
    raw
      .replace(/\s*\(\s*write[\s-]?in\s*\)\s*$/iu, '')
      // Normalize missing spaces around quoted nicknames (e.g. `Elizabeth A."Libby" Trible`,
      // `Woodrow W."Woody"Hynson`, `Robert B. " Rob" Hines`).
      .replace(/(\S)"([^"]+)"(\S)/gu, '$1 "$2" $3')
      .replace(/(\S)"([^"]+)"/gu, '$1 "$2"')
      .replace(/"([^"]+)"(\S)/gu, '"$1" $2')
      .replace(/"\s+([^"]+?)\s+"/gu, '"$1"')
      .replace(/"\s+([^"]+)"/gu, '"$1"')
      .replace(/"([^"]+?)\s+"/gu, '"$1"'),
  );
}

/** Parses a Virginia ballot winner name, retrying without a multi-word quoted nickname if needed. */
function parseWinnerHolder(raw: string) {
  const cleaned = cleanWinnerName(raw);
  const direct = holderName(cleaned);
  if (direct !== null && direct.first !== null && direct.last !== null) return direct;
  if (cleaned.includes('"')) {
    const withoutNickname = words(cleaned.replace(/"[^"]*"/gu, ' '));
    const fallback = holderName(withoutNickname);
    if (fallback !== null && fallback.first !== null && fallback.last !== null) return fallback;
  }
  return null;
}

function normalizeParty(raw: string): string | null {
  const p = words(raw);
  if (p === '' || /^write[\s-]?in$/iu.test(p) || /^non[\s-]?partisan$/iu.test(p)) return null;
  return p;
}

export type NormalizedUnitTarget = {
  readonly state: 'VA';
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly county: string | null;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly role: string | null;
  readonly termYearsHint: number | null;
  /** Canonical sorted partner signature for joint county/city constitutional contests, else null. */
  readonly jointContestKey?: string | null;
};

function parseJointLocalityEntry(part: string): {
  readonly name: string;
  readonly kind: 'county' | 'city';
} | null {
  const text = words(part);
  if (/\bCounty$/iu.test(text)) {
    return { name: normalizeVaCountyName(text), kind: 'county' };
  }
  if (/\bCity$/iu.test(text)) {
    return { name: normalizeVaCityName(text), kind: 'city' };
  }
  return null;
}

function normalizeSeatName(raw: string): string {
  const cleaned = titleCase(raw);
  if (/^At[-\s]Large$/iu.test(cleaned)) return 'At Large';
  return cleaned;
}

function normalizeSeatKey(seat: string | null): string {
  if (seat === null) return '';
  return seat
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bdistrict\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Classifies one Virginia election contest row (`Locality`, `District`, `Office`) into one or more
 * normalized local `(unit, officeTitle, bodyName, seat)` targets. Joint constitutional officer
 * contests with comma-separated places return one target per participating county or city; federal,
 * statewide, General Assembly, and referendum rows return `[]`.
 */
export function normalizeVirginiaUnit(
  localityRaw: string,
  districtRaw: string,
  officeRaw: string,
): readonly NormalizedUnitTarget[] {
  const locality = words(localityRaw);
  const district = words(districtRaw);
  const office = words(officeRaw);
  if (office === '' || NON_LOCAL_OFFICE_RE.test(office) || REFERENDUM_RE.test(office)) return [];

  const paren = lastParen(office);
  const isCountyLoc = /\bCOUNTY$/iu.test(locality);
  const isCityLoc = /\bCITY$/iu.test(locality);
  const countyName = isCountyLoc ? normalizeVaCountyName(locality) : null;
  const cityName = isCityLoc ? normalizeVaCityName(locality) : null;

  // 1. Soil and Water Conservation District Directors
  const swcdMatch = /^Soil and Water Conservation Director\s+(.+?)(?:\s*\(([^()]+)\))?$/iu.exec(
    office,
  );
  if (swcdMatch?.[1] !== undefined) {
    const rawDistrict = words(swcdMatch[1])
      .replace(/\s*-\s*Special$/iu, '')
      .replace(/\s+District$/iu, '')
      .trim();
    const swcdName = `${titleCase(rawDistrict)} Soil and Water Conservation District`;
    const seatPlace =
      countyName !== null
        ? countyName === 'Roanoke'
          ? 'Roanoke County'
          : countyName
        : cityName !== null
          ? cityName === 'Roanoke'
            ? 'Roanoke City'
            : cityName
          : paren !== null
            ? titleCase(paren)
            : null;
    return [
      {
        state: 'VA',
        name: swcdName,
        kind: 'special_district',
        county: countyName,
        officeTitle: 'Soil and Water Conservation District Directors',
        bodyName: 'Soil and Water Conservation District Directors',
        seat: seatPlace,
        role: null,
        termYearsHint: 4,
      },
    ];
  }

  // 2. Town Council
  if (/\bTown Council\b/iu.test(office)) {
    const townSource = district !== '' ? district : paren !== null ? paren : locality;
    const townName = normalizeVaTownName(townSource);
    if (townName === '' || DISSOLVED_VA_TOWNS.has(townName.toLowerCase())) return [];
    const seat = extractTownWardSeat(district, office);
    return [
      {
        state: 'VA',
        name: townName,
        kind: 'town',
        county: countyName,
        officeTitle: 'Town Council',
        bodyName: 'Town Council',
        seat,
        role: null,
        termYearsHint: null,
      },
    ];
  }

  // 3. Recorder (town office: Belle Haven, Boyce, Clinchport, Troutdale)
  if (/^Recorder\b/iu.test(office)) {
    const townSource = district !== '' ? district : (paren ?? locality);
    const townName = normalizeVaTownName(townSource);
    if (townName === '' || DISSOLVED_VA_TOWNS.has(townName.toLowerCase())) return [];
    return [
      {
        state: 'VA',
        name: townName,
        kind: 'town',
        county: countyName,
        officeTitle: 'Recorder',
        bodyName: null,
        seat: null,
        role: null,
        termYearsHint: null,
      },
    ];
  }

  // 4. Vice Mayor (town office, e.g. Berryville)
  if (/^Vice\s+Mayor\b/iu.test(office)) {
    const townSource = district !== '' ? district : (paren ?? locality);
    const townName = normalizeVaTownName(townSource);
    if (townName === '' || DISSOLVED_VA_TOWNS.has(townName.toLowerCase())) return [];
    return [
      {
        state: 'VA',
        name: townName,
        kind: 'town',
        county: countyName,
        officeTitle: 'Vice Mayor',
        bodyName: null,
        seat: null,
        role: null,
        termYearsHint: null,
      },
    ];
  }

  // 5. Mayor (independent city vs town)
  if (/^Mayor\b/iu.test(office)) {
    const explicitlyTown = paren !== null && /^Town\s+of\b/iu.test(paren);
    if (isCityLoc && !explicitlyTown && cityName !== null) {
      return [
        {
          state: 'VA',
          name: cityName,
          kind: 'city',
          county: null,
          officeTitle: 'Mayor',
          bodyName: null,
          seat: null,
          role: null,
          termYearsHint: null,
        },
      ];
    }
    const townSource = district !== '' ? district : (paren ?? locality);
    const townName = normalizeVaTownName(townSource);
    if (townName === '' || DISSOLVED_VA_TOWNS.has(townName.toLowerCase())) return [];
    return [
      {
        state: 'VA',
        name: townName,
        kind: 'town',
        county: countyName,
        officeTitle: 'Mayor',
        bodyName: null,
        seat: null,
        role: null,
        termYearsHint: null,
      },
    ];
  }

  // 6. Board of Supervisors / Arlington County Board
  if (/\b(?:Board of Supervisors|County Board)\b/iu.test(office)) {
    if (countyName === null) return [];
    const isChair = /\bChair(?:man|person)?\b/iu.test(office);
    const isTieBreaker = /\bTie\s+Breaker\b/iu.test(office);
    let seat: string | null = null;
    if (isChair) {
      seat = 'Chairman';
    } else if (isTieBreaker) {
      seat = 'Tie Breaker';
    } else if (/\bAt[-\s]Large\b/iu.test(office) || /\bAt[-\s]Large\b/iu.test(district)) {
      seat = 'At Large';
    } else if (district !== '' && district.toUpperCase() !== locality.toUpperCase()) {
      seat = normalizeSeatName(district);
    } else if (
      paren !== null &&
      paren.toUpperCase() !== locality.toUpperCase() &&
      !/\bCounty$/iu.test(paren)
    ) {
      seat = normalizeSeatName(paren);
    } else {
      seat = 'At Large';
    }
    return [
      {
        state: 'VA',
        name: countyName,
        kind: 'county',
        county: null,
        officeTitle: 'Board of Supervisors',
        bodyName: 'Board of Supervisors',
        seat,
        role: isChair ? 'Chairman' : null,
        termYearsHint: 4,
      },
    ];
  }

  // 7. City Council
  if (/\bCity Council\b/iu.test(office)) {
    if (cityName === null) return [];
    const seatLetter = /\b(Seat\s+[A-Z])\b/iu.exec(office)?.[1] ?? null;
    let seat: string | null = null;
    if (/\bAt[-\s]Large\b/iu.test(office) || /\bAt[-\s]Large\b/iu.test(district)) {
      seat = 'At Large';
    } else if (district !== '' && district.toUpperCase() !== locality.toUpperCase()) {
      const baseSeat = normalizeSeatName(district);
      seat = seatLetter !== null ? `${baseSeat} - ${titleCase(seatLetter)}` : baseSeat;
    } else if (
      paren !== null &&
      paren.toUpperCase() !== locality.toUpperCase() &&
      !/\bCity$/iu.test(paren)
    ) {
      const baseSeat = normalizeSeatName(paren);
      seat = seatLetter !== null ? `${baseSeat} - ${titleCase(seatLetter)}` : baseSeat;
    } else if (seatLetter !== null) {
      seat = titleCase(seatLetter);
    }
    return [
      {
        state: 'VA',
        name: cityName,
        kind: 'city',
        county: null,
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat,
        role: null,
        termYearsHint: 4,
      },
    ];
  }

  // 8. School Board (county, city, or town school division: Colonial Beach / West Point)
  if (/\bSchool Board\b/iu.test(office)) {
    const isChair = /\bChair(?:man|person)?\b/iu.test(office);
    const townSchoolMatch = /\b(Colonial Beach|West Point)\b/iu.exec(`${district} ${office}`);
    if (townSchoolMatch?.[1] !== undefined) {
      const townSchool = titleCase(townSchoolMatch[1]);
      return [
        {
          state: 'VA',
          name: `${townSchool} Town Public Schools`,
          kind: 'school_district',
          county: countyName,
          officeTitle: 'School Board',
          bodyName: 'School Board',
          seat: isChair ? 'Chairman' : null,
          role: isChair ? 'Chairman' : null,
          termYearsHint: 4,
        },
      ];
    }
    const divisionName =
      countyName !== null
        ? countyName === 'Alleghany'
          ? 'Alleghany Highlands Public Schools'
          : `${countyName} County Public Schools`
        : cityName !== null
          ? `${cityName} City Public Schools`
          : null;
    if (divisionName === null) return [];
    let seat: string | null = null;
    if (isChair) {
      seat = 'Chairman';
    } else if (/\bAt[-\s]Large\b/iu.test(office) || /\bAt[-\s]Large\b/iu.test(district)) {
      seat = 'At Large';
    } else if (district !== '' && district.toUpperCase() !== locality.toUpperCase()) {
      seat = normalizeSeatName(district);
    } else if (
      paren !== null &&
      paren.toUpperCase() !== locality.toUpperCase() &&
      !/\b(?:County|City)$/iu.test(paren)
    ) {
      seat = normalizeSeatName(paren);
    }
    return [
      {
        state: 'VA',
        name: divisionName,
        kind: 'school_district',
        county: countyName,
        officeTitle: 'School Board',
        bodyName: 'School Board',
        seat,
        role: isChair ? 'Chairman' : null,
        termYearsHint: 4,
      },
    ];
  }

  // 9. Constitutional Officers (and Town of Washington Treasurer!)
  const canonicalOfficer = ((): { title: string; termYears: number } | null => {
    const head = office
      .replace(/\s*\([^()]*\)\s*$/u, '')
      .replace(/\s*-\s*Special\b.*$/iu, '')
      .replace(/\.+$/u, '')
      .trim();
    if (/^Sheriff$/iu.test(head)) return { title: 'Sheriff', termYears: 4 };
    if (/^Commonwealth'?s\s+Attorney$/iu.test(head)) {
      return { title: "Commonwealth's Attorney", termYears: 4 };
    }
    if (/^Clerk\s+of\s+(?:the\s+Circuit\s+)?Court$/iu.test(head)) {
      return { title: 'Clerk of the Circuit Court', termYears: 8 };
    }
    if (/^Treasurer$/iu.test(head)) return { title: 'Treasurer', termYears: 4 };
    if (/^Commissioner\s+of\s+(?:the\s+)?Revenue$/iu.test(head)) {
      return { title: 'Commissioner of the Revenue', termYears: 4 };
    }
    return null;
  })();

  if (canonicalOfficer !== null) {
    // Town Treasurer (Town of Washington in Rappahannock County)
    const isTownOfficer =
      (paren !== null && /^Town\s+of\b/iu.test(paren)) ||
      (isCountyLoc && district !== '' && district.toUpperCase() !== locality.toUpperCase());
    if (isTownOfficer) {
      const townName = normalizeVaTownName(district !== '' ? district : (paren ?? ''));
      if (townName === '' || DISSOLVED_VA_TOWNS.has(townName.toLowerCase())) return [];
      return [
        {
          state: 'VA',
          name: townName,
          kind: 'town',
          county: countyName,
          officeTitle: canonicalOfficer.title,
          bodyName: null,
          seat: null,
          role: null,
          termYearsHint: canonicalOfficer.termYears,
        },
      ];
    }

    // Joint contest with empty Locality (comma-separated county/city list)
    if (locality === '') {
      const listSource = district.includes(',') ? district : (paren ?? '');
      if (!listSource.includes(',')) return [];
      const participants: { readonly name: string; readonly kind: 'county' | 'city' }[] = [];
      for (const piece of listSource.split(',')) {
        const parsed = parseJointLocalityEntry(piece);
        if (parsed !== null) participants.push(parsed);
      }
      if (participants.length === 0) return [];
      const jointContestKey = [
        ...new Set(participants.map((p) => `${p.kind}:${p.name.toLowerCase()}`)),
      ]
        .sort()
        .join('|');
      return participants.map((parsed) => ({
        state: 'VA',
        name: parsed.name,
        kind: parsed.kind,
        county: null,
        officeTitle: canonicalOfficer.title,
        bodyName: null,
        seat: null,
        role: null,
        termYearsHint: canonicalOfficer.termYears,
        jointContestKey,
      }));
    }

    if (countyName !== null) {
      return [
        {
          state: 'VA',
          name: countyName,
          kind: 'county',
          county: null,
          officeTitle: canonicalOfficer.title,
          bodyName: null,
          seat: null,
          role: null,
          termYearsHint: canonicalOfficer.termYears,
        },
      ];
    }
    if (cityName !== null) {
      return [
        {
          state: 'VA',
          name: cityName,
          kind: 'city',
          county: null,
          officeTitle: canonicalOfficer.title,
          bodyName: null,
          seat: null,
          role: null,
          termYearsHint: canonicalOfficer.termYears,
        },
      ];
    }
  }

  return [];
}

/** A parsed candidate win from either a general CSV report or a special-election JSON export. */
export type ParsedWinnerRecord = {
  readonly target: NormalizedUnitTarget;
  readonly holderRaw: string;
  readonly party: string | null;
  readonly electionDate: string;
  readonly electionYear: number;
  readonly isSpecial: boolean;
  readonly seats: number;
  readonly sourceUrl: string;
  readonly quote: string;
};

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Parses one special-election JSON export (`export-<id>.json`) into local winner records. */
export function parseSpecialExport(
  payload: unknown,
  sourceUrl: string,
  electionDate: string,
): ParsedWinnerRecord[] {
  if (payload === null || typeof payload !== 'object') return [];
  const data = payload as {
    electionDate?: unknown;
    localResults?: unknown;
  };
  const date =
    typeof data.electionDate === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(data.electionDate)
      ? data.electionDate
      : electionDate;
  const electionYear = Number.parseInt(date.slice(0, 4), 10);
  if (!Number.isFinite(electionYear)) return [];
  const localResults = Array.isArray(data.localResults) ? data.localResults : [];
  const out: ParsedWinnerRecord[] = [];
  const seen = new Set<string>();

  for (const loc of localResults) {
    if (loc === null || typeof loc !== 'object') continue;
    const locality = words(asString((loc as { name?: unknown }).name));
    const ballotItems = (loc as { ballotItems?: unknown }).ballotItems;
    if (!Array.isArray(ballotItems)) continue;
    for (const item of ballotItems) {
      if (item === null || typeof item !== 'object') continue;
      const bi = item as {
        name?: unknown;
        voteFor?: unknown;
        ballotOptions?: unknown;
      };
      const office = words(asString(bi.name));
      if (office === '' || NON_LOCAL_OFFICE_RE.test(office) || REFERENDUM_RE.test(office)) {
        continue;
      }
      const voteFor =
        typeof bi.voteFor === 'number' && Number.isInteger(bi.voteFor) && bi.voteFor > 0
          ? bi.voteFor
          : 1;
      const options = Array.isArray(bi.ballotOptions) ? bi.ballotOptions : [];
      const ranked = options
        .filter(
          (opt): opt is { name?: unknown; voteCount?: unknown; politicalParty?: unknown } =>
            opt !== null && typeof opt === 'object',
        )
        .map((opt) => ({
          name: cleanWinnerName(asString(opt.name)),
          votes: typeof opt.voteCount === 'number' ? opt.voteCount : 0,
          party: normalizeParty(asString(opt.politicalParty)),
        }))
        .filter(
          (opt) => opt.name !== '' && !WRITE_IN_PLACEHOLDER_RE.test(opt.name) && opt.votes > 0,
        )
        .sort((a, b) => b.votes - a.votes);
      if (ranked.length === 0) continue;
      // Do not guess on a tie at the seat cutoff.
      const cutoff = ranked[voteFor - 1];
      const next = ranked[voteFor];
      if (cutoff === undefined || (next !== undefined && next.votes === cutoff.votes)) continue;
      const winners = ranked.slice(0, voteFor);
      const paren = lastParen(office) ?? '';
      const targets = normalizeVirginiaUnit(locality, paren, office);
      for (const target of targets) {
        for (const winner of winners) {
          const dedupeKey = `${date}|${target.kind}|${target.name}|${target.officeTitle}|${target.seat ?? ''}|${winner.name}`;
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          out.push({
            target,
            holderRaw: winner.name,
            party: winner.party,
            electionDate: date,
            electionYear,
            isSpecial: true,
            seats: voteFor,
            sourceUrl,
            quote: `${date} special | ${locality} | ${office} | ${winner.name}`,
          });
        }
      }
    }
  }
  return out;
}

type ClassMode = 'newest_class' | 'two_class' | 'annual_4yr';

function bodyKeyOf(target: Pick<NormalizedUnitTarget, 'kind' | 'name' | 'officeTitle'>): string {
  return `${target.kind}|${target.name.toLowerCase()}|${target.officeTitle.toLowerCase()}`;
}

/**
 * Virginia constitutional officers whose regular full-term general elections always fall in
 * odd-numbered years under Va. Code §§ 24.2-217 and 24.2-218 (never even-numbered years).
 */
const CONSTITUTIONAL_OFFICER_TITLES: ReadonlySet<string> = new Set([
  'Clerk of the Circuit Court',
  "Commonwealth's Attorney",
  'Commissioner of the Revenue',
  'Sheriff',
  'Treasurer',
]);

/**
 * Independent cities whose school board ward schedules transition across odd/even years and are
 * explicitly excluded from single-seat odd-to-even rest-of-term inference.
 */
const REST_OF_TERM_EXCLUDED_UNITS: ReadonlySet<string> = new Set([
  'norfolk',
  'norfolk city public schools',
  'newport news',
  'newport news city public schools',
]);

/**
 * Documented Virginia council seat capacities for councils whose raw election-row counts alone
 * cannot distinguish 2-year full-turnover or charter-size caps when schedule rows are absent.
 */
const VA_KNOWN_BOARD_SEATS: Readonly<Record<string, number>> = {
  'town|fries|town council': 7,
  'town|front royal|town council': 4,
  'town|ivor|town council': 4,
  'town|pamplin city|town council': 6,
  'town|pocahontas|town council': 4,
  'town|port royal|town council': 5,
  'town|stanardsville|town council': 4,
  'town|waverly|town council': 5,
};

function labelKeyOf(
  target: Pick<NormalizedUnitTarget, 'kind' | 'name' | 'officeTitle' | 'seat'>,
): string {
  return `${target.kind}|${target.name.toLowerCase()}|${target.officeTitle.toLowerCase()}|${normalizeSeatKey(target.seat)}`;
}

/**
 * Built-in Virginia multi-class district/ward labels where one seat label holds two active 4-year
 * staggered classes (verified from Virginia Department of Elections seat schedules):
 * - Wise County BOS & School Board (Districts One-Four: 1 seat in 2023 + 1 seat in 2025)
 * - Prince George County BOS & School Board (District 1: 1+1, District 2: 2+1 in 2023 & 2025)
 * - Newport News School Board (Central, North, South: 1 seat in 2024 + 1 seat in 2026)
 * - Winchester City Council (First-Fourth Ward: 1 in 2024 + 1 in 2026) & School Board At Large
 * - Poquoson City Council (Central, Eastern, Western: 1 in 2024 + 1 in 2026)
 * - Amherst County School Board At Large (2023 + 2025)
 * - Southampton County School Board At Large (2024 + 2026)
 * - Alleghany Highlands Public Schools (2023/2024 + 2026)
 */
const BUILTIN_TWO_CLASS_LABELS: ReadonlySet<string> = new Set([
  // Wise County BOS + School Board
  'county|wise|board of supervisors|one',
  'county|wise|board of supervisors|two',
  'county|wise|board of supervisors|three',
  'county|wise|board of supervisors|four',
  'school_district|wise county public schools|school board|one',
  'school_district|wise county public schools|school board|two',
  'school_district|wise county public schools|school board|three',
  'school_district|wise county public schools|school board|four',
  // Prince George County BOS + School Board
  'county|prince george|board of supervisors|1',
  'county|prince george|board of supervisors|2',
  'school_district|prince george county public schools|school board|1',
  'school_district|prince george county public schools|school board|2',
  // Newport News School Board (Central, North, South)
  'school_district|newport news city public schools|school board|central',
  'school_district|newport news city public schools|school board|north',
  'school_district|newport news city public schools|school board|south',
  // Winchester City Council (Wards 1-4) + School Board At Large
  'city|winchester|city council|first ward',
  'city|winchester|city council|second ward',
  'city|winchester|city council|third ward',
  'city|winchester|city council|fourth ward',
  'school_district|winchester city public schools|school board|',
  'school_district|winchester city public schools|school board|at large',
  // Poquoson City Council (Central, Eastern, Western)
  'city|poquoson|city council|central',
  'city|poquoson|city council|eastern',
  'city|poquoson|city council|western',
  // County School Board At-Large staggered labels
  'school_district|amherst county public schools|school board|at large',
  'school_district|southampton county public schools|school board|at large',
  'school_district|alleghany highlands public schools|school board|',
  'school_district|alleghany highlands public schools|school board|at large',
]);

/** Arlington County elects its 5-member County Board and School Board annually for 4-year terms. */
const BUILTIN_ANNUAL_4YR_LABELS: ReadonlySet<string> = new Set([
  'county|arlington|board of supervisors|at large',
  'school_district|arlington county public schools|school board|',
  'school_district|arlington county public schools|school board|at large',
]);

/**
 * Derives multi-class label keys, printed term lengths, and scheduled election years from `va.ts`
 * schedule rows so any label the state schedule elects in two distinct years within a 4-year term
 * preserves both active classes, while 2-year full-turnover councils replace the prior class
 * cleanly and printed 4-year terms (such as Stanardsville Town Council) are never misread as 2
 * years. Normalizes schedule town/county/city aliases (e.g. `Mt. Crawford` -> `Mount Crawford`)
 * and joins town district rows (`District A/B/C`) to ENR ward labels (`Ward A/B/C`, e.g. Courtland).
 */
export function indexScheduleMultiClass(scheduleRows: readonly DirectoryRow[]): {
  readonly twoClassKeys: ReadonlySet<string>;
  readonly twoYearTermKeys: ReadonlySet<string>;
  readonly scheduledTermYears: ReadonlyMap<string, number>;
  readonly scheduledElectionYears: ReadonlyMap<string, readonly number[]>;
  readonly bodyTwoYearTermKeys: ReadonlySet<string>;
  readonly bodySeatCounts: ReadonlyMap<string, number>;
} {
  const twoClassKeys = new Set<string>();
  const twoYearTermKeys = new Set<string>();
  const scheduledTermYears = new Map<string, number>();
  const scheduledElectionYears = new Map<string, readonly number[]>();
  const bodyTermSets = new Map<string, Set<number>>();
  const bodySeatCounts = new Map<string, number>();
  for (const row of scheduleRows) {
    if (row.officeTitle === null) continue;
    const isSchool = row.officeTitle === 'School Board';
    const unitKind: DirectoryUnitKind = isSchool ? 'school_district' : (row.unit.kind ?? 'county');
    const normalizedBaseName =
      row.unit.kind === 'town'
        ? normalizeVaTownName(row.unit.name)
        : row.unit.kind === 'county'
          ? normalizeVaCountyName(row.unit.name)
          : row.unit.kind === 'city'
            ? normalizeVaCityName(row.unit.name)
            : row.unit.name;
    const unitName = isSchool
      ? row.unit.kind === 'county'
        ? normalizedBaseName === 'Alleghany'
          ? 'Alleghany Highlands Public Schools'
          : `${normalizedBaseName} County Public Schools`
        : row.unit.kind === 'city'
          ? `${normalizedBaseName} City Public Schools`
          : row.unit.kind === 'town'
            ? `${normalizedBaseName} Town Public Schools`
            : `${normalizedBaseName} Public Schools`
      : normalizedBaseName;
    const bKey = bodyKeyOf({
      kind: unitKind,
      name: unitName,
      officeTitle: row.officeTitle,
    });
    if (row.bodySize !== null && row.bodySize > 0) {
      bodySeatCounts.set(bKey, row.bodySize);
    }
    if (row.termYears !== null && row.termYears > 0) {
      const termSet = bodyTermSets.get(bKey) ?? new Set<number>();
      termSet.add(row.termYears);
      bodyTermSets.set(bKey, termSet);
    }
    const keysForRow: string[] = [
      labelKeyOf({
        kind: unitKind,
        name: unitName,
        officeTitle: row.officeTitle,
        seat: row.seat,
      }),
    ];
    // Town schedules such as Courtland print `District A`, `District B`, `District C` where ENR
    // election winners files report `Ward A`, `Ward B`, `Ward C`. Index both spellings so they join.
    if (
      unitKind === 'town' &&
      row.officeTitle === 'Town Council' &&
      row.seat !== null &&
      /^District\s+([A-Z0-9]+)$/iu.test(row.seat)
    ) {
      const wardSeat = row.seat.replace(/^District\s+/iu, 'Ward ');
      keysForRow.push(
        labelKeyOf({
          kind: unitKind,
          name: unitName,
          officeTitle: row.officeTitle,
          seat: wardSeat,
        }),
      );
    }
    const years = [...new Set(row.electionYears)].sort((a, b) => a - b);
    for (const key of keysForRow) {
      if (row.termYears !== null && row.termYears > 0) {
        scheduledTermYears.set(key, row.termYears);
      }
      if (years.length > 0) {
        const merged = [...new Set([...(scheduledElectionYears.get(key) ?? []), ...years])].sort(
          (a, b) => a - b,
        );
        scheduledElectionYears.set(key, merged);
      }
      if (row.termYears === 2) {
        twoYearTermKeys.add(key);
        continue;
      }
      const term = row.termYears ?? 4;
      if (term >= 4 && years.length >= 2) {
        // Two election years separated by less than the term length means staggered active classes.
        for (let i = 1; i < years.length; i += 1) {
          const prev = years[i - 1];
          const curr = years[i];
          if (prev !== undefined && curr !== undefined && curr - prev < term) {
            twoClassKeys.add(key);
            break;
          }
        }
      }
    }
  }
  const bodyTwoYearTermKeys = new Set<string>();
  for (const [bKey, terms] of bodyTermSets) {
    if (terms.size === 1 && terms.has(2)) {
      bodyTwoYearTermKeys.add(bKey);
    }
  }
  return {
    twoClassKeys,
    twoYearTermKeys,
    scheduledTermYears,
    scheduledElectionYears,
    bodyTwoYearTermKeys,
    bodySeatCounts,
  };
}

function personKeyOfRaw(raw: string): string | null {
  const holder = parseWinnerHolder(raw);
  if (holder === null || holder.first === null || holder.last === null) return null;
  return nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
}

function classModeFor(
  key: string,
  records: readonly ParsedWinnerRecord[],
  scheduleTwoClass: ReadonlySet<string>,
  scheduleTwoYear: ReadonlySet<string>,
  knownBodySeats: number | undefined,
): ClassMode {
  if (BUILTIN_ANNUAL_4YR_LABELS.has(key)) return 'annual_4yr';
  if (scheduleTwoYear.has(key)) return 'newest_class';
  if (BUILTIN_TWO_CLASS_LABELS.has(key) || scheduleTwoClass.has(key)) return 'two_class';

  // For at-large multi-seat City Councils, Town Councils, and School Boards without an explicit
  // 2-year schedule entry, detect staggered 4-year classes: two same-parity regular years (e.g.
  // 2024 + 2026 or 2023 + 2025) where seats are split (seats <= 4 in each year, or unequal counts
  // like 3 + 2). Full-turnover 2-year towns (whose newest ballot fills the full known council, or
  // where 5+ seats repeat, or where multiple incumbents from the prior ballot win again 2 years
  // later) stay newest_class.
  const first = records[0]?.target;
  if (
    first !== undefined &&
    (first.officeTitle === 'City Council' ||
      first.officeTitle === 'Town Council' ||
      first.officeTitle === 'School Board') &&
    (first.seat === null || first.seat === 'At Large')
  ) {
    const regularByYear = new Map<number, number>();
    for (const r of records) {
      if (r.isSpecial) continue;
      regularByYear.set(r.electionYear, Math.max(regularByYear.get(r.electionYear) ?? 0, r.seats));
    }
    const years = [...regularByYear.keys()].sort((a, b) => a - b);
    const latest = years[years.length - 1];
    const prev = years[years.length - 2];
    if (latest !== undefined && prev !== undefined && latest - prev === 2) {
      const sLatest = regularByYear.get(latest) ?? 1;
      const sPrev = regularByYear.get(prev) ?? 1;
      if (knownBodySeats !== undefined && sLatest >= knownBodySeats) {
        return 'newest_class';
      }
      if (sLatest === sPrev && sLatest >= 4) {
        const prevPeople = new Set(
          records
            .filter((r) => !r.isSpecial && r.electionYear === prev)
            .map((r) => personKeyOfRaw(r.holderRaw))
            .filter((pk): pk is string => pk !== null),
        );
        let overlap = 0;
        for (const r of records) {
          if (r.isSpecial || r.electionYear !== latest) continue;
          const pk = personKeyOfRaw(r.holderRaw);
          if (pk !== null && prevPeople.has(pk)) overlap += 1;
        }
        if (overlap >= 2) return 'newest_class';
      }
      // A 5- or 6-seat town council re-elected in full every 2 years has sLatest >= 5 and
      // sPrev >= 5; staggered 4-year councils elect half the council (2, 3, or 4) each 2 years.
      if (sLatest + sPrev <= 11 && (sLatest !== sPrev || sLatest <= 4)) {
        return 'two_class';
      }
    }
  }
  return 'newest_class';
}

function regularTermDates(
  electionYear: number,
  termYears: number,
): { readonly termStart: string; readonly termEnd: string } {
  return {
    termStart: `${String(electionYear + 1)}-01-01`,
    termEnd: `${String(electionYear + termYears)}-12-31`,
  };
}

function isInferredTwoYearCouncil(
  target: NormalizedUnitTarget,
  mode: ClassMode,
  regulars: readonly ParsedWinnerRecord[],
  knownBodySeats: number | undefined,
): boolean {
  if (mode !== 'newest_class') return false;
  if (target.officeTitle !== 'Town Council' && target.officeTitle !== 'City Council') return false;
  if (target.seat !== null && target.seat !== 'At Large') return false;
  const seatsByYear = new Map<number, number>();
  for (const r of regulars) {
    seatsByYear.set(r.electionYear, Math.max(seatsByYear.get(r.electionYear) ?? 0, r.seats));
  }
  const years = [...seatsByYear.keys()].sort((a, b) => a - b);
  const latest = years[years.length - 1];
  const prev = years[years.length - 2];
  if (latest === undefined || prev === undefined || latest - prev !== 2) return false;
  const sLatest = seatsByYear.get(latest) ?? 1;
  const sPrev = seatsByYear.get(prev) ?? 1;
  return (
    (sLatest === sPrev && sLatest >= 4) ||
    (knownBodySeats !== undefined && sLatest >= knownBodySeats)
  );
}

/**
 * Charter-verified Virginia town mayor term durations (in years) where the mayor's term differs
 * from the generic 4-year default or from the town council's cycle:
 * - 2-year mayor charters: Saltville, Onancock, Appomattox, Hillsville, Pamplin City, Purcellville
 *   (https://law.lis.virginia.gov/charters/<town>/)
 * - 4-year mayor charter: Exmore (https://law.lis.virginia.gov/charters/exmore/)
 */
export const VA_TOWN_MAYOR_CHARTER_TERM_YEARS: Readonly<Record<string, number>> = {
  'town|saltville|mayor': 2,
  'town|onancock|mayor': 2,
  'town|appomattox|mayor': 2,
  'town|hillsville|mayor': 2,
  'town|pamplin city|mayor': 2,
  'town|purcellville|mayor': 2,
  'town|exmore|mayor': 4,
};

function defaultTermYears(
  target: NormalizedUnitTarget,
  mode: ClassMode,
  isTwoYearSchedule: boolean,
): number {
  const charterTerm = VA_TOWN_MAYOR_CHARTER_TERM_YEARS[bodyKeyOf(target)];
  if (charterTerm !== undefined) return charterTerm;
  if (isTwoYearSchedule) return 2;
  if (target.termYearsHint !== null) return target.termYearsHint;
  if (mode === 'two_class' || mode === 'annual_4yr') return 4;
  return 4;
}

function matchingVacatedHold(
  target: NormalizedUnitTarget,
  termEnd: string | null,
  electionDate: string,
  holds: readonly VacatedSeatHold[],
): VacatedSeatHold | null {
  const targetKey = labelKeyOf(target);
  for (const hold of holds) {
    if (electionDate > hold.holdAsOf) continue;
    const holdKey = labelKeyOf({
      kind: hold.unitKind,
      name: hold.unitName,
      officeTitle: hold.officeTitle,
      seat: hold.seat,
    });
    if (holdKey !== targetKey) continue;
    if (hold.termEnd === null || termEnd === null || hold.termEnd === termEnd) {
      return hold;
    }
  }
  return null;
}

/**
 * Extracts winners of non-local (General Assembly / Congressional) special elections from a
 * special-election export so a sitting councilor or supervisor who won a higher office in a later
 * special election (e.g., Alexandria councilor R. Kirk McPike winning House of Delegates District 5
 * on 2026-02-10) is not left seated on their vacated at-large council.
 */
function parseDepartedToHigherOffice(
  payload: unknown,
  electionDate: string,
): readonly { readonly personKey: string; readonly electionDate: string }[] {
  if (payload === null || typeof payload !== 'object') return [];
  const data = payload as {
    electionDate?: unknown;
    results?: { ballotItems?: unknown };
  };
  const date =
    typeof data.electionDate === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(data.electionDate)
      ? data.electionDate
      : electionDate;
  const items = Array.isArray(data.results?.ballotItems) ? data.results.ballotItems : [];
  const out: { readonly personKey: string; readonly electionDate: string }[] = [];
  for (const item of items) {
    if (item === null || typeof item !== 'object') continue;
    const bi = item as { name?: unknown; ballotOptions?: unknown };
    const office = words(asString(bi.name));
    if (!NON_LOCAL_OFFICE_RE.test(office)) continue;
    const options = Array.isArray(bi.ballotOptions) ? bi.ballotOptions : [];
    const ranked = options
      .filter(
        (opt): opt is { name?: unknown; voteCount?: unknown } =>
          opt !== null && typeof opt === 'object',
      )
      .map((opt) => ({
        name: cleanWinnerName(asString(opt.name)),
        votes: typeof opt.voteCount === 'number' ? opt.voteCount : 0,
      }))
      .filter((opt) => opt.name !== '' && !WRITE_IN_PLACEHOLDER_RE.test(opt.name) && opt.votes > 0)
      .sort((a, b) => b.votes - a.votes);
    const top = ranked[0];
    const second = ranked[1];
    if (top === undefined || (second !== undefined && second.votes === top.votes)) continue;
    const holder = parseWinnerHolder(top.name);
    if (holder === null || holder.first === null || holder.last === null) continue;
    const pKey = nameKey(holder.first, holder.last);
    if (pKey !== null) out.push({ personKey: pKey, electionDate: date });
  }
  return out;
}

/**
 * Combines Virginia's general Election Winners CSV files (2023-2026) and special-election exports
 * into one coherent local officeholder roster following Virginia's seat-placement, multi-class,
 * rest-of-term unexpired date, special-election over-capacity holdback, and vacated-seat rules.
 */
export function buildVirginiaWinnersRoster(input: {
  readonly generalFiles: readonly GeneralWinnersFile[];
  readonly specialExports?: readonly SpecialExportFile[];
  readonly scheduleRows?: readonly DirectoryRow[];
  readonly vacatedHolds?: readonly VacatedSeatHold[];
  /** Optional body-level seat counts (`kind|unit|officeTitle` lowercased -> seats). */
  readonly knownSeatCounts?: ReadonlyMap<string, number>;
  /** Optional normalized person keys (`nameKey`) confirmed by another current list. */
  readonly confirmedHolderKeys?: ReadonlySet<string>;
  readonly readOn: string;
  readonly asOf?: string | null;
}): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly droppedContact: number;
} {
  const holds = input.vacatedHolds ?? VA_VACATED_SEAT_HOLDS;
  const {
    twoClassKeys,
    twoYearTermKeys,
    scheduledTermYears,
    scheduledElectionYears,
    bodyTwoYearTermKeys,
    bodySeatCounts,
  } = indexScheduleMultiClass(input.scheduleRows ?? []);
  const confirmedHolders = input.confirmedHolderKeys ?? new Set<string>();
  const knownSeats = new Map<string, number>();
  for (const [bKey, count] of Object.entries(VA_KNOWN_BOARD_SEATS)) {
    knownSeats.set(bKey, count);
  }
  for (const [bKey, count] of bodySeatCounts) {
    knownSeats.set(bKey, count);
  }
  if (input.knownSeatCounts !== undefined) {
    for (const [bKey, count] of input.knownSeatCounts) {
      knownSeats.set(bKey.toLowerCase(), count);
    }
  }

  const records: ParsedWinnerRecord[] = [];
  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  // Track all non-special single-seat regular contest years per label — including write-in wins
  // whose placeholder name is skipped — so an even-year unexpired election following a 2023/2025
  // write-in full-term election (e.g. Mecklenburg County School Board District 4) still preserves
  // the running full term's end date.
  const regularSingleSeatContestYears = new Map<string, Set<number>>();
  const movedToHigherOffice = new Map<string, string>();
  for (const file of input.generalFiles) {
    const electionYear = Number.parseInt(file.electionDate.slice(0, 4), 10);
    if (!Number.isFinite(electionYear)) continue;

    // Detect incompatible normalized names sharing the same scoped CandidateId within this file.
    // Cross-election reuse gets distinct scoped keys and never collides; within-scope collisions
    // are held out of seating rather than silently merged.
    const namesByScopedToken = new Map<string, Set<string>>();
    for (const row of file.rows) {
      if (row.candidateId === undefined || row.candidateId === '') continue;
      const winner = cleanWinnerName(row.ballotName);
      if (winner === '' || WRITE_IN_PLACEHOLDER_RE.test(winner)) continue;
      const isSpecial = /\bSpecial\b/iu.test(row.office);
      const scoped = vaScopedWinnerCandidateKey({
        election: file.electionId || file.electionDate,
        contest: row.office,
        district: row.district || row.locality,
        termClass: isSpecial ? 'special' : 'regular',
        candidateId: row.candidateId,
      });
      if (scoped === null) continue;
      const normName = personKeyOfRaw(winner) ?? winner.toLowerCase();
      let names = namesByScopedToken.get(scoped);
      if (names === undefined) {
        names = new Set<string>();
        namesByScopedToken.set(scoped, names);
      }
      names.add(normName);
    }
    const collidingScopedTokens = new Set<string>();
    for (const [scoped, names] of namesByScopedToken) {
      if (names.size > 1) {
        collidingScopedTokens.add(scoped);
      }
    }
    const reportedCollisions = new Set<string>();

    for (const row of file.rows) {
      const targets = normalizeVirginiaUnit(row.locality, row.district, row.office);
      if (targets.length === 0) continue;
      const isSpecial = /\bSpecial\b/iu.test(row.office);
      if (!isSpecial && row.seats === 1) {
        for (const target of targets) {
          const lKey = labelKeyOf(target);
          const yrs = regularSingleSeatContestYears.get(lKey) ?? new Set<number>();
          yrs.add(electionYear);
          regularSingleSeatContestYears.set(lKey, yrs);
        }
      }
      const winner = cleanWinnerName(row.ballotName);
      if (winner === '' || WRITE_IN_PLACEHOLDER_RE.test(winner)) continue;
      if (row.candidateId !== undefined && row.candidateId !== '') {
        const scoped = vaScopedWinnerCandidateKey({
          election: file.electionId || file.electionDate,
          contest: row.office,
          district: row.district || row.locality,
          termClass: isSpecial ? 'special' : 'regular',
          candidateId: row.candidateId,
        });
        if (scoped !== null && collidingScopedTokens.has(scoped)) {
          if (!reportedCollisions.has(scoped)) {
            reportedCollisions.add(scoped);
            unread.push(
              `Held scoped CandidateId collision in ${file.electionDate} for ${row.locality || row.district} | ${row.office}`,
            );
          }
          continue;
        }
      }
      const party = normalizeParty(row.politicalParty);
      for (const target of targets) {
        records.push({
          target,
          holderRaw: winner,
          party,
          electionDate: file.electionDate,
          electionYear,
          isSpecial,
          seats: row.seats,
          sourceUrl: file.sourceUrl,
          quote: `${file.electionDate} | ${row.locality || row.district} | ${row.office} | ${winner}`,
        });
      }
    }
  }

  for (const sp of input.specialExports ?? []) {
    records.push(...parseSpecialExport(sp.payload, sp.sourceUrl, sp.electionDate));
    for (const moved of parseDepartedToHigherOffice(sp.payload, sp.electionDate)) {
      const prev = movedToHigherOffice.get(moved.personKey);
      if (prev === undefined || moved.electionDate > prev) {
        movedToHigherOffice.set(moved.personKey, moved.electionDate);
      }
    }
  }

  // Group records by normalized (unit, office, seat) label, and track distinct joint contest
  // partnerships per independent city role so a city appearing in two distinct joint contests
  // (such as Galax with both Carroll County and Grayson County) is held regardless of row order.
  const groups = new Map<string, ParsedWinnerRecord[]>();
  const cityJointContests = new Map<string, Set<string>>();
  for (const rec of records) {
    const key = labelKeyOf(rec.target);
    const list = groups.get(key) ?? [];
    list.push(rec);
    groups.set(key, list);
    if (rec.target.kind === 'city' && rec.target.jointContestKey) {
      const partnerships = cityJointContests.get(key) ?? new Set<string>();
      partnerships.add(rec.target.jointContestKey);
      cityJointContests.set(key, partnerships);
    }
  }

  for (const [key, group] of groups) {
    const sampleTarget = group[0]?.target;
    if (sampleTarget === undefined) continue;
    const jointPartners = cityJointContests.get(key);
    if (jointPartners !== undefined && jointPartners.size >= 2) {
      unread.push(
        `Held ambiguous dual joint contest for ${sampleTarget.name} ${sampleTarget.officeTitle}`,
      );
      continue;
    }
    const bKey = bodyKeyOf(sampleTarget);
    const knownBodySeats = knownSeats.get(bKey);
    const explicitScheduleTermYears = scheduledTermYears.get(key) ?? null;
    const isTwoYear =
      twoYearTermKeys.has(key) ||
      (explicitScheduleTermYears === null &&
        (sampleTarget.seat === null || sampleTarget.seat === 'At Large') &&
        bodyTwoYearTermKeys.has(bKey));
    const mode = classModeFor(
      key,
      group,
      twoClassKeys,
      isTwoYear ? new Set([...twoYearTermKeys, key]) : twoYearTermKeys,
      knownBodySeats,
    );

    const regulars = group.filter((r) => !r.isSpecial);
    const specials = group.filter((r) => r.isSpecial);
    const regularYears = [...new Set(regulars.map((r) => r.electionYear))].sort((a, b) => a - b);
    const termYears =
      explicitScheduleTermYears !== null
        ? explicitScheduleTermYears
        : defaultTermYears(
            sampleTarget,
            mode,
            isTwoYear || isInferredTwoYearCouncil(sampleTarget, mode, regulars, knownBodySeats),
          );

    // Determine which regular years are active classes for this seat label.
    const activeRegularYears = new Set<number>();
    if (mode === 'annual_4yr') {
      const newest = regularYears[regularYears.length - 1];
      if (newest !== undefined) {
        for (const y of regularYears) {
          if (newest - y < 4) activeRegularYears.add(y);
        }
      }
    } else if (mode === 'two_class') {
      const newest = regularYears[regularYears.length - 1];
      if (newest !== undefined) {
        activeRegularYears.add(newest);
        const prior = regularYears.find((y) => y === newest - 2);
        if (prior !== undefined) {
          activeRegularYears.add(prior);
        } else {
          // Fallback for e.g. Alleghany school board where the earlier staggered class sat 3 yrs prior.
          const earlier = [...regularYears].reverse().find((y) => y < newest && newest - y < 4);
          if (earlier !== undefined) activeRegularYears.add(earlier);
        }
      }
    } else {
      const newest = regularYears[regularYears.length - 1];
      if (newest !== undefined) activeRegularYears.add(newest);
    }

    const activeRegulars = regulars.filter((r) => activeRegularYears.has(r.electionYear));
    const latestRegularDate = activeRegulars.reduce<string>(
      (max, r) => (r.electionDate > max ? r.electionDate : max),
      '',
    );
    const earliestActiveRegularDate = activeRegulars.reduce<string>(
      (min, r) => (min === '' || r.electionDate < min ? r.electionDate : min),
      '',
    );

    const newestRegularYear = regularYears[regularYears.length - 1] ?? null;
    const isSingleSeatNewest =
      mode === 'newest_class' &&
      activeRegulars.every((r) => r.seats === 1) &&
      activeRegulars.length <= 1;

    // Rest-of-term (unexpired term) detection for single-seat Virginia offices:
    // 1. Odd-year county boards, county school boards, and county/city constitutional officers
    //    that vote again in an even year without "Special" while their full term is still running.
    // 2. Counties, county school boards, and shared (joint) constitutional contests voting in an
    //    intervening odd year while their running full term has not expired.
    // 3. Single-seat 4-year city or town mayors whose vote falls off their scheduled 4-year cycle
    //    (e.g. Lexington city Mayor 2024/2028 re-voted in 2026; Brodnax town Mayor 2027/2031
    //    voted in 2025), filling only the remainder of the running 4-year term.
    // Norfolk, Newport News, and multi-seat/multi-class labels are excluded.
    let runningFullTermYear: number | null = null;
    const isSharedContest = group.some((r) => Boolean(r.target.jointContestKey));
    const eligibleEvenRestOfTerm =
      newestRegularYear !== null &&
      newestRegularYear % 2 === 0 &&
      (sampleTarget.kind === 'county' ||
        (sampleTarget.kind === 'school_district' && sampleTarget.county !== null) ||
        (sampleTarget.kind === 'city' &&
          CONSTITUTIONAL_OFFICER_TITLES.has(sampleTarget.officeTitle)));
    const eligibleOddRestOfTerm =
      newestRegularYear !== null &&
      newestRegularYear % 2 === 1 &&
      (sampleTarget.kind === 'county' ||
        (sampleTarget.kind === 'school_district' && sampleTarget.county !== null) ||
        isSharedContest);
    if (
      isSingleSeatNewest &&
      activeRegulars.length === 1 &&
      regulars.every((r) => r.seats === 1) &&
      newestRegularYear !== null &&
      !REST_OF_TERM_EXCLUDED_UNITS.has(sampleTarget.name.toLowerCase())
    ) {
      if (eligibleEvenRestOfTerm || eligibleOddRestOfTerm) {
        const contestYears = [
          ...new Set([...regularYears, ...(regularSingleSeatContestYears.get(key) ?? [])]),
        ].sort((a, b) => a - b);
        const prevOdd = [...contestYears]
          .reverse()
          .find((y) => y < newestRegularYear && y % 2 === 1 && newestRegularYear < y + termYears);
        if (prevOdd !== undefined) {
          runningFullTermYear = prevOdd;
        }
      } else if (
        sampleTarget.officeTitle === 'Mayor' &&
        (sampleTarget.kind === 'city' || sampleTarget.kind === 'town') &&
        termYears >= 4
      ) {
        const schedYears = scheduledElectionYears.get(key) ?? [];
        if (schedYears.length > 0 && !schedYears.includes(newestRegularYear)) {
          const nextScheduled = schedYears.find(
            (y) => y > newestRegularYear && y < newestRegularYear + termYears,
          );
          if (nextScheduled !== undefined) {
            runningFullTermYear = nextScheduled - termYears;
          }
        }
        if (runningFullTermYear === null && explicitScheduleTermYears !== null) {
          const contestYears = [
            ...new Set([...regularYears, ...(regularSingleSeatContestYears.get(key) ?? [])]),
          ].sort((a, b) => a - b);
          const prevFull = [...contestYears]
            .reverse()
            .find((y) => y < newestRegularYear && newestRegularYear < y + termYears);
          if (prevFull !== undefined) {
            runningFullTermYear = prevFull;
          }
        }
      }
    }

    // Special elections:
    // - For a single-seat `newest_class` label, a special winner strictly newer than the latest
    //   regular election REPLACES the regular winner and inherits its term end.
    // - For multi-seat/multi-class bodies, a special election on or after the newest class (and
    //   strictly after the oldest active class) fills an unexpired seat of the older class so
    //   same-day November special winners are never dropped.
    // - Earlier special contests strictly before `latestRegularDate` whose winners ran again in
    //   `newestRegularYear` filled the expiring class already replaced by `newestRegularYear`.
    const specialCutoffDate = isSingleSeatNewest ? latestRegularDate : earliestActiveRegularDate;
    const newestRegularPeople = new Set(
      activeRegulars
        .filter((r) => r.electionYear === newestRegularYear)
        .map((r) => personKeyOfRaw(r.holderRaw))
        .filter((pk): pk is string => pk !== null),
    );
    const supersededSpecialContests = new Set<string>();
    if (!isSingleSeatNewest && latestRegularDate !== '' && newestRegularPeople.size > 0) {
      for (const s of specials) {
        if (s.electionDate >= latestRegularDate) continue;
        const pk = personKeyOfRaw(s.holderRaw);
        if (pk !== null && newestRegularPeople.has(pk)) {
          supersededSpecialContests.add(`${s.electionDate}|${String(s.seats)}`);
        }
      }
    }
    const newerSpecials = specials
      .filter(
        (s) =>
          (specialCutoffDate === '' || s.electionDate > specialCutoffDate) &&
          !supersededSpecialContests.has(`${s.electionDate}|${String(s.seats)}`),
      )
      .sort((a, b) => b.electionDate.localeCompare(a.electionDate));

    type SeatedClassRole = 'newest_regular' | 'prior_regular' | 'special';
    type SeatedCandidate = {
      readonly record: ParsedWinnerRecord;
      readonly termStart: string;
      readonly termEnd: string | null;
      readonly classRole: SeatedClassRole;
    };
    const seated: SeatedCandidate[] = [];

    const latestSpecial = newerSpecials[0];
    if (isSingleSeatNewest && latestSpecial !== undefined) {
      const latestSpecialDate = latestSpecial.electionDate;
      const latestSpecialWinners = newerSpecials.filter(
        (s) => s.electionDate === latestSpecialDate,
      );
      const baseTermYear = runningFullTermYear ?? newestRegularYear;
      const oldTermEnd =
        baseTermYear !== null ? regularTermDates(baseTermYear, termYears).termEnd : null;
      for (const sp of latestSpecialWinners) {
        seated.push({
          record: sp,
          termStart: sp.electionDate,
          termEnd: oldTermEnd,
          classRole: 'special',
        });
      }
    } else {
      // Seat active regular classes (newest first for clean person deduplication).
      const sortedRegulars = [...activeRegulars].sort((a, b) =>
        b.electionDate.localeCompare(a.electionDate),
      );
      const singleClassWithSpecial = activeRegularYears.size === 1 && newerSpecials.length > 0;
      for (const r of sortedRegulars) {
        if (runningFullTermYear !== null && r.electionYear === newestRegularYear) {
          seated.push({
            record: r,
            termStart: r.electionDate,
            termEnd: regularTermDates(runningFullTermYear, termYears).termEnd,
            classRole: 'newest_regular',
          });
        } else {
          const dates = regularTermDates(r.electionYear, termYears);
          const classRole: SeatedClassRole =
            singleClassWithSpecial ||
            (newestRegularYear !== null && r.electionYear < newestRegularYear)
              ? 'prior_regular'
              : 'newest_regular';
          seated.push({
            record: r,
            termStart: dates.termStart,
            termEnd: dates.termEnd,
            classRole,
          });
        }
      }
      // Include newer special winners (e.g. Alexandria City Council Apr 2026 special or Marion
      // Town Council Apr 2025 special), giving them the unexpired class term end.
      const oldestActiveYear =
        activeRegularYears.size > 0 ? Math.min(...activeRegularYears) : newestRegularYear;
      const unexpiredTermEnd =
        oldestActiveYear !== null ? regularTermDates(oldestActiveYear, termYears).termEnd : null;
      for (const sp of newerSpecials) {
        seated.push({
          record: sp,
          termStart: sp.electionDate,
          termEnd: unexpiredTermEnd,
          classRole: 'special',
        });
      }
    }

    // Resolve and deduplicate seated candidates, respecting vacated-seat holds and higher-office departures.
    type ResolvedCandidate = {
      readonly candidate: SeatedCandidate;
      readonly holder: NonNullable<ReturnType<typeof parseWinnerHolder>>;
      readonly personKey: string;
    };
    const resolved: ResolvedCandidate[] = [];
    const seenPeople = new Set<string>();
    const heldNotices = new Set<string>();
    for (const item of seated) {
      const hold = matchingVacatedHold(
        item.record.target,
        item.termEnd,
        item.record.electionDate,
        holds,
      );
      if (hold !== null) {
        if (!heldNotices.has(hold.reason)) {
          heldNotices.add(hold.reason);
          unread.push(`Held vacated seat (${hold.reason})`);
        }
        continue;
      }

      const holder = parseWinnerHolder(item.record.holderRaw);
      if (holder === null || holder.first === null || holder.last === null) {
        unread.push(`Unparsed winner name: ${item.record.target.name} | ${item.record.holderRaw}`);
        continue;
      }
      const pKey = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const leftOn = movedToHigherOffice.get(pKey);
      if (leftOn !== undefined && leftOn > item.record.electionDate) continue;
      if (seenPeople.has(pKey)) continue;
      seenPeople.add(pKey);
      resolved.push({ candidate: item, holder, personKey: pKey });
    }

    // Compute seat capacity for this label so combined regular + special winners NEVER exceed
    // known seat count. When over capacity, hold back the vacated prior regular class (except
    // names confirmed by another current list) while keeping the newest regular class and
    // special winner(s).
    const activeSeatsByYear = new Map<number, number>();
    for (const r of activeRegulars) {
      activeSeatsByYear.set(
        r.electionYear,
        Math.max(activeSeatsByYear.get(r.electionYear) ?? 0, r.seats),
      );
    }
    let inferredCap = 0;
    for (const s of activeSeatsByYear.values()) inferredCap += s;
    if (mode === 'annual_4yr') {
      inferredCap = Math.max(inferredCap, 5);
    }
    if (inferredCap === 0 && newerSpecials.length > 0) {
      inferredCap = Math.max(...newerSpecials.map((s) => s.seats));
    }
    const isUndividedLabel = sampleTarget.seat === null || sampleTarget.seat === 'At Large';
    const labelSeatCap =
      isUndividedLabel && knownBodySeats !== undefined
        ? inferredCap > 0
          ? Math.min(inferredCap, knownBodySeats)
          : knownBodySeats
        : inferredCap > 0
          ? inferredCap
          : null;

    let finalResolved = resolved;
    if (labelSeatCap !== null && resolved.length > labelSeatCap) {
      const newestReg = resolved.filter((r) => r.candidate.classRole === 'newest_regular');
      const specList = resolved.filter((r) => r.candidate.classRole === 'special');
      const priorReg = resolved.filter((r) => r.candidate.classRole === 'prior_regular');
      const confirmedPrior = priorReg.filter((r) => confirmedHolders.has(r.personKey));

      const kept: ResolvedCandidate[] = [];
      // 1. Keep the newest regular class first (only if it fits within seat capacity).
      if (newestReg.length <= labelSeatCap) {
        kept.push(...newestReg);
      } else {
        kept.push(...newestReg.slice(0, labelSeatCap));
      }
      // 2. Keep special winners grouped by election date (newest special date first), fitting
      // within remaining seat capacity so older ambiguous specials never push a board over cap.
      const specialsByDate = new Map<string, ResolvedCandidate[]>();
      for (const sp of specList) {
        const d = sp.candidate.record.electionDate;
        const list = specialsByDate.get(d) ?? [];
        list.push(sp);
        specialsByDate.set(d, list);
      }
      const specDates = [...specialsByDate.keys()].sort((a, b) => b.localeCompare(a));
      for (const d of specDates) {
        const batch = specialsByDate.get(d) ?? [];
        if (kept.length + batch.length <= labelSeatCap) {
          kept.push(...batch);
        }
      }
      // 3. Keep any prior-class members explicitly confirmed by another current list, up to cap.
      for (const item of confirmedPrior) {
        if (kept.length >= labelSeatCap) break;
        kept.push(item);
      }

      const heldCount = resolved.length - kept.length;
      if (heldCount > 0) {
        const seatSuffix = sampleTarget.seat !== null ? ` (${sampleTarget.seat})` : '';
        unread.push(
          `Held vacated prior class for ${sampleTarget.name} ${sampleTarget.officeTitle}${seatSuffix} (${String(heldCount)} held; ${String(kept.length)}/${String(labelSeatCap)} seats)`,
        );
      }
      finalResolved = kept;
    }

    for (const { candidate: item, holder } of finalResolved) {
      rawRows.push(
        directoryRow({
          directory: VA_ELECTION_WINNERS.key,
          unit: {
            state: 'VA',
            name: item.record.target.name,
            kind: item.record.target.kind,
            county: item.record.target.county,
          },
          officeTitle: item.record.target.officeTitle,
          bodyName: item.record.target.bodyName,
          seat: item.record.target.seat,
          holder,
          role: item.record.target.role,
          party: item.record.party,
          termStart: item.termStart,
          termEnd: item.termEnd,
          selection: 'elected',
          sourceUrl: item.record.sourceUrl,
          quote: item.record.quote,
          readOn: input.readOn,
          asOf: input.asOf ?? null,
        }),
      );
    }
  }

  // Whole-body capacity safety guard: never return more names than known seats for any body.
  const rowsByBody = new Map<string, DirectoryRow[]>();
  for (const row of rawRows) {
    if (row.officeTitle === null) continue;
    const bKey = bodyKeyOf({
      kind: row.unit.kind ?? 'county',
      name: row.unit.name,
      officeTitle: row.officeTitle,
    });
    const list = rowsByBody.get(bKey) ?? [];
    list.push(row);
    rowsByBody.set(bKey, list);
  }
  const droppedForBodyCap = new Set<DirectoryRow>();
  for (const [bKey, bodyRows] of rowsByBody) {
    const cap = knownSeats.get(bKey);
    if (cap === undefined || bodyRows.length <= cap) continue;
    const byTermEnd = new Map<string, DirectoryRow[]>();
    for (const row of bodyRows) {
      const te = row.termEnd ?? '';
      const list = byTermEnd.get(te) ?? [];
      list.push(row);
      byTermEnd.set(te, list);
    }
    const sortedEnds = [...byTermEnd.keys()].sort((a, b) => a.localeCompare(b));
    let remaining = bodyRows.length;
    for (const te of sortedEnds) {
      if (remaining <= cap) break;
      const batch = byTermEnd.get(te) ?? [];
      for (const row of batch) {
        const pk =
          row.holder !== null && row.holder.first !== null && row.holder.last !== null
            ? (nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase())
            : null;
        if (pk !== null && confirmedHolders.has(pk) && remaining - 1 >= cap) continue;
        droppedForBodyCap.add(row);
        remaining -= 1;
        if (remaining <= cap) break;
      }
    }
    const sample = bodyRows[0];
    if (sample !== undefined) {
      unread.push(
        `Held over-capacity body rows for ${sample.unit.name} ${sample.officeTitle ?? ''} (${String(bodyRows.length - remaining)} held; ${String(remaining)}/${String(cap)} seats)`,
      );
    }
  }

  const guardedRows =
    droppedForBodyCap.size > 0 ? rawRows.filter((row) => !droppedForBodyCap.has(row)) : rawRows;

  const clean = cleanRows(guardedRows);
  return {
    rows: clean.rows,
    unread: withoutContact(unread),
    droppedContact: clean.droppedContact,
  };
}

type EnrIndexElection = {
  readonly publicElectionId: string;
  readonly electionDate: string;
  readonly name: string;
};

/** Parses the Virginia ENR jurisdiction index JSON to discover elections and the jurisdiction UUID. */
export function parseEnrIndex(payload: unknown): {
  readonly jurisdictionId: string;
  readonly elections: readonly EnrIndexElection[];
} | null {
  if (payload === null || typeof payload !== 'object') return null;
  const obj = payload as { id?: unknown; elections?: unknown };
  if (typeof obj.id !== 'string' || !Array.isArray(obj.elections)) return null;
  const elections: EnrIndexElection[] = [];
  for (const item of obj.elections) {
    if (item === null || typeof item !== 'object') continue;
    const e = item as { publicElectionId?: unknown; electionDate?: unknown; name?: unknown };
    if (typeof e.publicElectionId !== 'string' || typeof e.electionDate !== 'string') continue;
    let enName = '';
    if (Array.isArray(e.name)) {
      const en = e.name.find(
        (entry): entry is { languageId?: unknown; text?: unknown } =>
          entry !== null &&
          typeof entry === 'object' &&
          (entry as { languageId?: unknown }).languageId === 'en',
      );
      enName = typeof en?.text === 'string' ? words(en.text) : '';
    } else if (typeof e.name === 'string') {
      enName = words(e.name);
    }
    elections.push({
      publicElectionId: e.publicElectionId,
      electionDate: e.electionDate,
      name: enName,
    });
  }
  return { jurisdictionId: obj.id, elections };
}

/**
 * Fetches Virginia's four general Election Winners CSV reports (2023-2026) and post-2023 special
 * election exports through the fetcher, returning one unified local officeholder `DirectoryRead`.
 */
export async function readVirginiaElectionWinners(
  ctx: RunContext,
  opts: {
    readonly scheduleRows?: readonly DirectoryRow[];
    readonly vacatedHolds?: readonly VacatedSeatHold[];
  } = {},
): Promise<DirectoryRead> {
  const key = VA_ELECTION_WINNERS.key;
  const idxBody = await fetchBody(ctx, VA_ENR_INDEX_URL, {
    class: 'adapter',
    maxBytes: JSON_MAX_BYTES,
    state: 'VA',
  });
  if (idxBody.kind !== 'ok') return readFailure(key, idxBody);

  let parsedIndex: ReturnType<typeof parseEnrIndex>;
  try {
    parsedIndex = parseEnrIndex(JSON.parse(Buffer.from(idxBody.bytes).toString('utf8')));
  } catch {
    return { kind: 'format', directory: key, url: idxBody.finalUrl };
  }
  if (parsedIndex === null) {
    return { kind: 'format', directory: key, url: idxBody.finalUrl };
  }

  const refused: string[] = [];
  const failed: string[] = [];
  const generalFiles: GeneralWinnersFile[] = [];
  const specialExports: SpecialExportFile[] = [];
  let documents = 1;

  // 1. Read the four certified general Election Winners CSV reports (2023-2026).
  const generalIds = new Set<string>(VA_ELECTION_WINNERS_IDS);
  const targetGenerals: string[] = [...VA_ELECTION_WINNERS_IDS];
  for (const election of parsedIndex.elections) {
    if (
      election.electionDate >= '2023-11-01' &&
      /\bNovember\s+General\b/iu.test(election.name) &&
      !generalIds.has(election.publicElectionId)
    ) {
      generalIds.add(election.publicElectionId);
      targetGenerals.push(election.publicElectionId);
    }
  }

  for (const electionId of targetGenerals) {
    const metaUrl = `${VA_ENR_ELECTION_API}${encodeURIComponent(electionId)}`;
    const metaBody = await fetchBody(ctx, metaUrl, {
      class: 'adapter',
      maxBytes: JSON_MAX_BYTES,
      state: 'VA',
    });
    if (metaBody.kind === 'deferred') return readFailure(key, metaBody);
    if (metaBody.kind === 'refused') {
      refused.push(metaUrl);
      continue;
    }
    if (metaBody.kind === 'fetch_error') {
      failed.push(metaUrl);
      continue;
    }
    documents += 1;
    let report: ReturnType<typeof findWinnersReportBlob>;
    try {
      report = findWinnersReportBlob(JSON.parse(Buffer.from(metaBody.bytes).toString('utf8')));
    } catch {
      failed.push(metaUrl);
      continue;
    }
    if (report === null) {
      failed.push(metaUrl);
      continue;
    }
    const csvUrl = `${VA_ENR_CDN_BASE}${encodeURIComponent(report.jurisdictionId)}/${encodeURIComponent(report.blobName)}`;
    const csvBody = await fetchBody(ctx, csvUrl, {
      class: 'adapter',
      maxBytes: CSV_MAX_BYTES,
      state: 'VA',
    });
    if (csvBody.kind === 'deferred') return readFailure(key, csvBody);
    if (csvBody.kind === 'refused') {
      refused.push(csvUrl);
      continue;
    }
    if (csvBody.kind === 'fetch_error') {
      failed.push(csvUrl);
      continue;
    }
    documents += 1;
    generalFiles.push({
      electionId,
      electionDate: report.electionDate,
      sourceUrl: csvBody.finalUrl,
      rows: parseVaWinnersCsvWithScopedTokens(csvBody.bytes),
    });
  }

  if (generalFiles.length === 0) {
    return { kind: 'not_found', directory: key, url: idxBody.finalUrl };
  }

  // 2. Read post-2023 special-election exports so replaced officeholders do not come back.
  const specials = parsedIndex.elections.filter(
    (e) =>
      e.electionDate > '2023-11-07' &&
      !/\b(?:Primary|General)\b/iu.test(e.name) &&
      !/\bReferendum\b/iu.test(e.name),
  );

  for (const sp of specials) {
    const exportUrl = `${VA_ENR_CDN_BASE}virginia/export-${encodeURIComponent(sp.publicElectionId)}.json`;
    const body = await fetchBody(ctx, exportUrl, {
      class: 'adapter',
      maxBytes: JSON_MAX_BYTES,
      state: 'VA',
    });
    if (body.kind === 'deferred') return readFailure(key, body);
    if (body.kind === 'refused') {
      refused.push(exportUrl);
      continue;
    }
    if (body.kind === 'fetch_error') {
      // Older special exports occasionally return 404 on the CDN; keep going cleanly.
      continue;
    }
    documents += 1;
    try {
      const payload: unknown = JSON.parse(Buffer.from(body.bytes).toString('utf8'));
      specialExports.push({
        electionId: sp.publicElectionId,
        electionDate: sp.electionDate,
        sourceUrl: body.finalUrl,
        payload,
      });
    } catch {
      failed.push(exportUrl);
    }
  }

  const newestDate =
    [...generalFiles, ...specialExports]
      .map((f) => f.electionDate)
      .sort()
      .at(-1) ?? null;

  const built = buildVirginiaWinnersRoster({
    generalFiles,
    specialExports,
    ...(opts.scheduleRows === undefined ? {} : { scheduleRows: opts.scheduleRows }),
    ...(opts.vacatedHolds === undefined ? {} : { vacatedHolds: opts.vacatedHolds }),
    readOn: ctx.today,
    asOf: newestDate,
  });

  return {
    kind: 'ok',
    directory: key,
    rows: built.rows,
    counts: countsOf(built.rows, documents, built.droppedContact, built.unread.length),
    refused,
    failed,
    unreadLines: built.unread,
  };
}
