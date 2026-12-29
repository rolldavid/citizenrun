// San Diego County Registrar of Voters official candidate list PDF reader (report R740.03):
// extracts positioned tab-delimited columns (`extractPdfLines`) from the county's official
// general-election candidate list PDF carrying `Election = YES|NO`, `Vote for N`, `Qualified
// for Ballot`, and `Winner` columns.
//
// Covers:
// - All local contests without a vote (`Election = NO`) where qualified filers take office
//   without appearing on the ballot under Cal. Elec. Code § 10515 and Cal. Educ. Code §§ 5326, 5328.
// - Contested (`Election = YES`) school district, community college district, county board of
//   education, special district, and community planning group contests with `Winner = YES`.
// - Community planning groups are explicitly marked as advisory bodies per San Diego County
//   Board of Supervisors Policy I-1.
//
// Guards:
// - Preserves every division, trustee area, zone, district, or seat label behind each name.
// - Never emits a vacant/empty seat merely because nobody filed (under Cal. Elec. Code § 10515(b)
//   and Cal. Educ. Code § 5328, the Board of Supervisors or governing board must appoint); a seat
//   is marked vacant only when the official document explicitly prints `Vacant`.
// - Strips all optional candidate phone numbers, email addresses, and occupation lines at read time.
import { looksPersonal } from '@citizenrun/shared';
import { extractPdfLines } from '../../crawlers/text-pdf.ts';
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
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['ca-san-diego-elections'] as const;

export const SAN_DIEGO_CANDIDATE_LIST_2026_URL =
  'https://www.sdvote.com/content/dam/rov/en/election/nov-3-2026-gubernatorial-general-election/candidate-list.pdf';

export const CA_SAN_DIEGO_ELECTIONS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'San Diego County Registrar of Voters — Official Candidate List & Winners PDF',
  publisher: 'San Diego County Registrar of Voters',
  url: SAN_DIEGO_CANDIDATE_LIST_2026_URL,
  hosts: ['www.sdvote.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sandiegocounty.gov/security-and-privacy-policies/',
    sentence: null,
    readOn: '2026-12-05',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'termStart',
    'termEnd',
    'termYears',
    'selection',
  ],
  notes:
    'Reads the official San Diego County Registrar of Voters R740.03 Candidate List PDF with the Winner column across both unopposed (Election = NO) and contested (Election = YES) school, community college, special district, and advisory community planning group contests. Preserves every division/trustee area/zone/seat label, strips optional candidate phone/email lines at parse time, and never marks seats vacant merely because no candidate filed (Cal. Elec. Code § 10515(b)).',
};

const PDF_MAX_BYTES = 12_000_000;

export type SanDiegoContestCategory =
  'school_college' | 'special_district' | 'planning_group' | 'excluded';

export type SanDiegoCandidateEntry = {
  readonly rawName: string;
  readonly qualified: boolean;
  readonly winner: boolean;
};

export type SanDiegoContest = {
  readonly title: string;
  readonly electionHeld: boolean;
  readonly voteFor: number;
  readonly termLabel: string;
  readonly isShortTerm: boolean;
  readonly category: SanDiegoContestCategory;
  readonly candidates: readonly SanDiegoCandidateEntry[];
  readonly explicitVacantPrinted: boolean;
};

export type SanDiegoParseOptions = {
  readonly electionDate: string;
  readonly sourceUrl: string;
  readonly readOn: string;
};

export type SanDiegoParseResult = {
  readonly contests: readonly SanDiegoContest[];
  readonly rows: readonly DirectoryRow[];
  readonly unopposedContests: number;
  readonly unopposedWinners: number;
  readonly contestedWinners: number;
  readonly schoolCollegeWinners: number;
  readonly specialDistrictWinners: number;
  readonly planningGroupContests: number;
  readonly planningGroupWinners: number;
  readonly noFilerSeats: number;
  readonly explicitVacantRows: number;
  readonly strippedPiiCount: number;
  readonly unreadLines: readonly string[];
};

// --- Statutory calendar helpers (no hardcoded handover date literals) ---------------------------

function isoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Nth weekday (0 = Sunday .. 6 = Saturday) of a given calendar month (1..12). */
function nthWeekdayOfMonth(year: number, month: number, weekday: number, nth: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return isoDate(year, month, day);
}

/** First Monday after January 1 (San Diego County Board Policy I-1 for planning groups). */
function firstMondayAfterJan1(year: number): string {
  const jan2Dow = new Date(Date.UTC(year, 0, 2)).getUTCDay();
  const offset = (1 - jan2Dow + 7) % 7;
  return isoDate(year, 0 + 1, 2 + offset);
}

function statutoryTermDates(
  electionDate: string,
  category: Exclude<SanDiegoContestCategory, 'excluded'>,
  isShortTerm: boolean,
): { readonly termStart: string; readonly termEnd: string; readonly termYears: number } | null {
  const match = /^(\d{4})-\d{2}-\d{2}$/u.exec(electionDate);
  if (match?.[1] === undefined) return null;
  const year = Number(match[1]);
  const years = isShortTerm ? 2 : 4;
  if (category === 'school_college') {
    // Cal. Educ. Code § 5017: second Friday in December following the election.
    return {
      termStart: nthWeekdayOfMonth(year, 12, 5, 2),
      termEnd: nthWeekdayOfMonth(year + years, 12, 5, 2),
      termYears: years,
    };
  }
  if (category === 'special_district') {
    // Cal. Elec. Code § 10554: first Friday in December following the election.
    return {
      termStart: nthWeekdayOfMonth(year, 12, 5, 1),
      termEnd: nthWeekdayOfMonth(year + years, 12, 5, 1),
      termYears: years,
    };
  }
  // San Diego County Board of Supervisors Policy I-1: first Monday after January 1.
  return {
    termStart: firstMondayAfterJan1(year + 1),
    termEnd: firstMondayAfterJan1(year + 1 + years),
    termYears: years,
  };
}

// --- Contest classification, division parsing, and district name normalization ------------------

const EXCLUDED_CONTEST_RE =
  /^(?:GOVERNOR|LIEUTENANT\s+GOVERNOR|SECRETARY\s+OF\s+STATE|CONTROLLER|TREASURER|ATTORNEY\s+GENERAL|INSURANCE\s+COMMISSIONER|STATE\s+BOARD\s+EQUALIZATION|U\.?\s*S\.?\s+(?:SENATOR|REPRESENTATIVE)|STATE\s+SENATE|STATE\s+ASSEMBLY|STATE\s+SUPERINTENDENT|BOARD\s+OF\s+SUPERVISORS|ASSESSOR\/RECORDER|TREASURER\/TAX\s+COLLECTOR|DISTRICT\s+ATTORNEY|SHERIFF|CITY\s+OF\s+|JUDGE\s+OF\s+THE\s+SUPERIOR\s+COURT)\b/iu;

const PLANNING_GROUP_RE = /\bPLAN(?:NING)?\s+(?:GROUP|GRP)\b/iu;

const SCHOOL_COLLEGE_RE =
  /\b(?:COUNTY\s+BOARD\s+OF\s+ED(?:UCATION)?|COMM?\.?\s+COLLEGE|COMMUNITY\s+COLLEGE|UNIF(?:IED)?\s+SCH(?:OO)?L|UNIFIED|UNION\s+HIGH|ELEM(?:ENTARY)?\s+SCH(?:OO)?L|SCHOOL|SCHL)\b/iu;

const SPECIAL_DISTRICT_RE =
  /\b(?:WATER|IRRIGATION|FIRE\s+PROT(?:ECTION)?|HEALTH(?:CARE)?|HEATLH|COMMUNITY\s+(?:SERVICES|SRVCS)|PUBLIC\s+UTILITY|WASTEWATER|SANITARY|RESOURCE\s+CONSERVATION|RECREATION|HARBOR|PORT|HOSPITAL|MEMORIAL|CEMETERY|AIRPORT|TRANSIT)\b/iu;

export function classifySanDiegoContest(title: string): SanDiegoContestCategory {
  const cleaned = words(title);
  if (cleaned === '' || EXCLUDED_CONTEST_RE.test(cleaned)) return 'excluded';
  if (PLANNING_GROUP_RE.test(cleaned)) return 'planning_group';
  if (SCHOOL_COLLEGE_RE.test(cleaned)) return 'school_college';
  if (SPECIAL_DISTRICT_RE.test(cleaned)) return 'special_district';
  return 'excluded';
}

const SEAT_PATTERNS: readonly {
  readonly re: RegExp;
  readonly format: (label: string) => string;
}[] = [
  {
    re: /(?:\s*-\s*|\s+)(?:TRUSTEE\s+AREA|T\.A\.)\s*(?:NO\.?\s*)?(\d+|[A-Z])\b(?:\s*\([^)]*\))*\s*$/iu,
    format: (label) => `Trustee Area ${label.toUpperCase()}`,
  },
  {
    re: /(?:\s*-\s*|\s+)(?:DIVISION|DIV\.?)\s*(?:NO\.?\s*)?(\d+|[A-Z])\b(?:\s*\([^)]*\))*\s*$/iu,
    format: (label) => `Division ${label.toUpperCase()}`,
  },
  {
    re: /(?:\s*-\s*|\s+)ZONE\s*(?:NO\.?\s*)?(\d+|[A-Z])\b(?:\s*\([^)]*\))*\s*$/iu,
    format: (label) => `Zone ${label.toUpperCase()}`,
  },
  {
    re: /(?:\s*-\s*|\s+)SEAT\s*(?:NO\.?\s*)?(\d+|[A-Z])\b(?:\s*\([^)]*\))*\s*$/iu,
    format: (label) => `Seat ${label.toUpperCase()}`,
  },
  {
    re: /(?:\s*-\s*|\s+)(\d+)(?:ST|ND|RD|TH)\s+DISTRICT\b(?:\s*\([^)]*\))*\s*$/iu,
    format: (label) => `District ${label}`,
  },
  {
    re: /(?:\s*-\s*|\s+)DISTRICT\s*(?:NO\.?\s*)?(\d+|[A-Z])\b(?:\s*\([^)]*\))*\s*$/iu,
    format: (label) => `District ${label.toUpperCase()}`,
  },
];

/** Extracts and normalizes the division/trustee area/zone/seat/district label behind a contest title. */
export function splitSanDiegoContestSeat(rawTitle: string): {
  readonly baseTitle: string;
  readonly seat: string | null;
} {
  const withoutShort = words(
    rawTitle.replace(/\(\s*(?:short|unexpired|partial)\s+term\s*\)/giu, ''),
  ).replace(/[-\s]+$/u, '');
  for (const { re, format } of SEAT_PATTERNS) {
    const match = re.exec(withoutShort);
    if (match?.[1] !== undefined) {
      const baseTitle = words(withoutShort.slice(0, match.index)).replace(/[-,\s]+$/u, '');
      return { baseTitle, seat: format(match[1]) };
    }
  }
  return { baseTitle: withoutShort, seat: null };
}

const EXACT_UNIT_EXPANSIONS: Readonly<Record<string, string>> = {
  'GROSSMNT-CUY COM COLLEGE': 'Grossmont-Cuyamaca Community College District',
  'MIRACOSTA COMM COLLEGE': 'MiraCosta Community College District',
  'PALOMAR COMM COLLEGE': 'Palomar Community College District',
  'SAN DIEGO COMM COLLEGE': 'San Diego Community College District',
  'SOUTHWESTERN COMM COLLEGE': 'Southwestern Community College District',
  'VALLEY CENTER-PAUMA UNIF SCHL': 'Valley Center-Pauma Unified School District',
  'MOUNTAIN EMPIRE UNIFIED': 'Mountain Empire Unified School District',
  'SAN MARCOS UNIFIED': 'San Marcos Unified School District',
  'FALLBROOK REGIONAL HEATLH': 'Fallbrook Regional Health District',
  'FALLBROOK REGIONAL HEALTH': 'Fallbrook Regional Health District',
  'SAN MIGUEL CONS FIRE PROT': 'San Miguel Consolidated Fire Protection District',
  'PADRE DAM MUNI WATER': 'Padre Dam Municipal Water District',
  'RINCON DEL DIABLO MUNI WATER': 'Rincon del Diablo Municipal Water District',
  'PALOMAR HEALTH': 'Palomar Health',
};

const TITLE_SMALL_WORDS = new Set(['of', 'and', 'the', 'for', 'in', 'del', 'de']);

function titleCaseSanDiegoUnit(raw: string): string {
  return words(raw)
    .split(' ')
    .map((token, idx) =>
      token
        .split(/([-/])/u)
        .map((part, partIdx) => {
          if (part === '-' || part === '/') return part;
          const lower = part.toLowerCase();
          if (idx > 0 && partIdx === 0 && TITLE_SMALL_WORDS.has(lower)) return lower;
          return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
        })
        .join(''),
    )
    .join(' ');
}

/** Expands San Diego Registrar of Voters abbreviated contest unit names into canonical names. */
export function expandSanDiegoUnitName(
  rawBase: string,
  category: Exclude<SanDiegoContestCategory, 'excluded'>,
): string {
  const upper = words(rawBase).toUpperCase();
  const exact = EXACT_UNIT_EXPANSIONS[upper];
  if (exact !== undefined) return exact;

  if (category === 'planning_group') {
    const expanded = upper
      .replace(/\bCOMM\.?\s+PLAN(?:NING)?\s+(?:GROUP|GRP)\b/gu, 'COMMUNITY PLANNING GROUP')
      .replace(/\bCOMMUNITY\s+PLAN(?:NING)?\s+GRP\b/gu, 'COMMUNITY PLANNING GROUP')
      .replace(/\bCOMMUNITY\s+PLAN\s+GROUP\b/gu, 'COMMUNITY PLANNING GROUP');
    return titleCaseSanDiegoUnit(expanded);
  }

  let expanded = upper
    .replace(/\bHEATLH\b/gu, 'HEALTH')
    .replace(/\bUNIF\b/gu, 'UNIFIED')
    .replace(/\bELEM\b/gu, 'ELEMENTARY')
    .replace(/\bSCHL\b/gu, 'SCHOOL')
    .replace(/\bCOMM?\.?\s+COLLEGE\b/gu, 'COMMUNITY COLLEGE')
    .replace(/\bMUNI\b/gu, 'MUNICIPAL')
    .replace(/\bCONS\b/gu, 'CONSOLIDATED')
    .replace(/\bFIRE\s+PROT\b/gu, 'FIRE PROTECTION')
    .replace(/\bSRVCS\b/gu, 'SERVICES');

  if (category === 'school_college') {
    if (!/\bDISTRICT\b/u.test(expanded)) {
      if (/\bUNIFIED$/u.test(expanded)) expanded = `${expanded} SCHOOL DISTRICT`;
      else expanded = `${expanded} DISTRICT`;
    }
  } else {
    if (!/\bDISTRICT\b/u.test(expanded)) {
      expanded = `${expanded} DISTRICT`;
    }
  }

  return titleCaseSanDiegoUnit(expanded);
}

// --- Candidate name formatting (`LAST[ SUFFIX], FIRST[ MIDDLE][ "NICK"]` -> HolderName) ---------

const LOWER_PARTICLES = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'la',
  'le',
  'los',
  'las',
  'van',
  'von',
]);
const ROMAN_SUFFIX_RE = /^(?:II|III|IV|V|VI)$/iu;
const GEN_SUFFIX_RE = /^(?:JR\.?|SR\.?|II|III|IV|V|VI)$/iu;

function titleCaseNamePart(part: string, isFirst: boolean): string {
  const clean = part.replace(/[.,]+$/u, '');
  const punct = part.slice(clean.length);
  if (ROMAN_SUFFIX_RE.test(clean)) return clean.toUpperCase() + punct;
  if (/^(?:JR|SR)$/iu.test(clean)) {
    return `${clean.slice(0, 1).toUpperCase()}${clean.slice(1).toLowerCase()}.`;
  }
  if (/^[A-Z]$/u.test(clean)) return `${clean}.`;
  const lower = clean.toLowerCase();
  if (!isFirst && LOWER_PARTICLES.has(lower)) return lower + punct;
  if (/^mc[a-z]{2,}$/u.test(lower)) {
    return `Mc${lower.slice(2, 3).toUpperCase()}${lower.slice(3)}${punct}`;
  }
  if (/^(?:o|d|l)['’][a-z]+$/u.test(lower)) {
    return `${lower.slice(0, 1).toUpperCase()}'${lower.slice(2, 3).toUpperCase()}${lower.slice(3)}${punct}`;
  }
  return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}${punct}`;
}

function titleCaseNameTokens(raw: string): string {
  return words(raw)
    .split(' ')
    .map((token, idx) =>
      token
        .split('-')
        .map((part, partIdx) => titleCaseNamePart(part, idx === 0 && partIdx === 0))
        .join('-'),
    )
    .join(' ');
}

/**
 * Formats a San Diego ROV candidate name (`LAST[ SUFFIX], FIRST[ MIDDLE][ "NICK"] [ - PARTY]`)
 * into a validated `HolderName`, stripping party tags, quoted nicknames, and rejecting PII.
 */
export function parseSanDiegoCandidateName(raw: string): HolderName | null {
  let cleaned = words(raw)
    // Strip trailing party marker like " - DEM" or " - REP"
    .replace(/\s+-\s+(?:DEM|REP|NPP|LIB|GRN|PF|P&F|AI|NP)\s*$/iu, '')
    // Strip quoted/parenthetical nicknames like `"PJ"` or `(DON)`
    .replace(/\s*["“][^"”]+["”]\s*/gu, ' ')
    .replace(/\s*\([^)]+\)\s*/gu, ' ');
  cleaned = words(cleaned);
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  if (/^(?:vacant|vacancy|none|write[-\s]*in|withdrew|n\/a)$/iu.test(cleaned)) return null;

  let reordered = cleaned;
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx > 0) {
    let lastPart = words(cleaned.slice(0, commaIdx));
    const firstPart = words(cleaned.slice(commaIdx + 1));
    let suffix: string | null = null;
    const lastTokens = lastPart.split(' ');
    const tail = lastTokens[lastTokens.length - 1];
    if (lastTokens.length >= 2 && tail !== undefined && GEN_SUFFIX_RE.test(tail)) {
      suffix = tail;
      lastPart = lastTokens.slice(0, -1).join(' ');
    }
    const formattedFirst = titleCaseNameTokens(firstPart);
    const formattedLast = titleCaseNameTokens(lastPart);
    const formattedSuffix = suffix !== null ? titleCaseNamePart(suffix, false) : null;
    reordered = [formattedFirst, formattedLast, formattedSuffix].filter(Boolean).join(' ');
  } else {
    reordered = titleCaseNameTokens(cleaned);
  }

  const parsed = holderName(reordered);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return parsed;
}

// --- Positioned PDF text parser -----------------------------------------------------------------

const ELECTION_LINE_RE = /^Election\s*=\s*(YES|NO)\t.*?V\s*ote\s+for\s+(\d+)\b/iu;
const TERM_LINE_RE = /^((?:Full|Short|Partial|Unexpired|\d[\w\s-]*)\s+Term)\b/iu;
const SHORT_TERM_RE = /\b(?:short|partial|unexpired)\s+term\b/iu;
const EXPLICIT_VACANT_RE = /^(?:VACANT|SEAT\s+VACANT|POSITION\s+VACANT)(?:\t|$)/iu;
const PII_LINE_RE =
  /(?:[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4})/u;

const NON_TITLE_LINE_RE =
  /^(?:(?:WITHDREW|QUALIFIED|FILED|ISSUED|N\/A|YES|NO)$|(?:County\s+of\s+San\s+Diego|Candidate\s+List|NOVEMBER\s+\d|Page\s+\d|\d{1,2}\/\d{1,2}\/\d{4}\b))/iu;

/**
 * Parses positioned tab-delimited text from the San Diego County Registrar of Voters R740.03
 * Candidate List PDF into structured contests and `DirectoryRow` records.
 */
export function parseSanDiegoCandidateListText(
  text: string,
  opts: SanDiegoParseOptions,
): SanDiegoParseResult {
  const rawLines = text.replace(/\r\n/gu, '\n').replace(/\f/gu, '\n').split('\n');
  let strippedPiiCount = 0;

  type MutableContest = {
    readonly title: string;
    readonly electionHeld: boolean;
    readonly voteFor: number;
    termLabel: string;
    isShortTerm: boolean;
    readonly category: SanDiegoContestCategory;
    readonly candidates: SanDiegoCandidateEntry[];
    explicitVacantPrinted: boolean;
  };

  const rawContests: MutableContest[] = [];
  let cur: MutableContest | null = null;

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = (rawLines[i] ?? '').trimEnd();
    if (line.trim() === '') continue;

    // Strip any optional candidate email/phone line immediately without retaining it.
    if (PII_LINE_RE.test(line)) {
      strippedPiiCount += 1;
      continue;
    }

    const elecMatch = ELECTION_LINE_RE.exec(line);
    if (elecMatch?.[1] !== undefined && elecMatch[2] !== undefined) {
      // Contest title sits on the non-empty line immediately preceding `Election = YES|NO`,
      // never absorbing stray status lines like `WITHDREW`.
      let title = '';
      for (let j = i - 1; j >= 0; j -= 1) {
        const prev = words(rawLines[j] ?? '');
        if (prev === '' || NON_TITLE_LINE_RE.test(prev) || PII_LINE_RE.test(prev)) continue;
        title = prev;
        break;
      }
      const category = classifySanDiegoContest(title);
      cur = {
        title,
        electionHeld: elecMatch[1].toUpperCase() === 'YES',
        voteFor: Number(elecMatch[2]),
        termLabel: '',
        isShortTerm: SHORT_TERM_RE.test(title),
        category,
        candidates: [],
        explicitVacantPrinted: false,
      };
      rawContests.push(cur);
      continue;
    }

    if (cur === null) continue;

    const termMatch = TERM_LINE_RE.exec(line.trim());
    if (termMatch?.[1] !== undefined && cur.termLabel === '') {
      cur.termLabel = words(termMatch[1]);
      if (SHORT_TERM_RE.test(cur.termLabel)) cur.isShortTerm = true;
      continue;
    }

    if (EXPLICIT_VACANT_RE.test(line.trim())) {
      cur.explicitVacantPrinted = true;
      continue;
    }

    const cols = line.split('\t').map((c) => c.trim());
    const lastCol = cols[cols.length - 1]?.toUpperCase();
    const prevCol = cols[cols.length - 2]?.toUpperCase();
    const firstCol = cols[0] ?? '';
    if (
      cols.length >= 5 &&
      (lastCol === 'YES' || lastCol === 'NO') &&
      (prevCol === 'YES' || prevCol === 'NO') &&
      firstCol !== '' &&
      firstCol.toUpperCase() !== 'FILED'
    ) {
      cur.candidates.push({
        rawName: firstCol,
        qualified: prevCol === 'YES',
        winner: lastCol === 'YES',
      });
    }
  }

  // Merge multi-page continuations of the same contest `(title, termLabel, voteFor)`.
  const merged = new Map<string, MutableContest>();
  for (const contest of rawContests) {
    const key = `${contest.title}||${contest.termLabel}||${String(contest.voteFor)}`;
    const existing = merged.get(key);
    if (existing !== undefined) {
      existing.candidates.push(...contest.candidates);
      if (contest.explicitVacantPrinted) existing.explicitVacantPrinted = true;
    } else {
      merged.set(key, contest);
    }
  }

  const contests: SanDiegoContest[] = [...merged.values()];
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const seenKeys = new Set<string>();

  let unopposedContests = 0;
  let unopposedWinners = 0;
  let contestedWinners = 0;
  let schoolCollegeWinners = 0;
  let specialDistrictWinners = 0;
  let planningGroupContests = 0;
  let planningGroupWinners = 0;
  let noFilerSeats = 0;
  let explicitVacantRows = 0;

  for (const contest of contests) {
    if (contest.category === 'excluded') continue;

    if (!contest.electionHeld) unopposedContests += 1;
    if (contest.category === 'planning_group') planningGroupContests += 1;

    const { baseTitle, seat } = splitSanDiegoContestSeat(contest.title);
    const terms = statutoryTermDates(opts.electionDate, contest.category, contest.isShortTerm);

    let unit: DirectoryUnit;
    let officeTitle: string;
    let bodyName: string;

    if (contest.category === 'school_college' && /^COUNTY\s+BOARD\s+OF\s+ED/iu.test(baseTitle)) {
      unit = { state: 'CA', name: 'San Diego', kind: 'county', county: 'San Diego' };
      officeTitle = 'County Board of Education Member';
      bodyName = 'County Board of Education';
    } else if (contest.category === 'school_college') {
      const unitName = expandSanDiegoUnitName(baseTitle, 'school_college');
      const isCollege = /\bCommunity\s+College\b/iu.test(unitName);
      unit = { state: 'CA', name: unitName, kind: 'school_district', county: 'San Diego' };
      officeTitle = 'Governing Board Member';
      bodyName = isCollege ? 'Board of Trustees' : 'Board of Education';
    } else if (contest.category === 'planning_group') {
      const unitName = expandSanDiegoUnitName(baseTitle, 'planning_group');
      unit = { state: 'CA', name: unitName, kind: 'special_district', county: 'San Diego' };
      officeTitle = 'Community Planning Group Member (Advisory)';
      bodyName = 'Community Planning Group (Advisory)';
    } else {
      const unitName = expandSanDiegoUnitName(baseTitle, 'special_district');
      unit = { state: 'CA', name: unitName, kind: 'special_district', county: 'San Diego' };
      officeTitle = 'Director';
      bodyName = 'Board of Directors';
    }

    const winners = contest.candidates.filter((c) => c.winner);

    if (winners.length < contest.voteFor) {
      noFilerSeats += contest.voteFor - winners.length;
    }

    // Cal. Elec. Code § 10515(b) / Cal. Educ. Code § 5328 guard:
    // NEVER emit a vacant row merely because no candidate filed; only emit a vacant row when
    // the official document explicitly prints `Vacant`.
    if (winners.length === 0 && contest.explicitVacantPrinted) {
      rows.push(
        directoryRow({
          directory: CA_SAN_DIEGO_ELECTIONS.key,
          unit,
          officeTitle,
          bodyName,
          seat,
          holder: null,
          vacant: true,
          termStart: terms?.termStart ?? null,
          termEnd: terms?.termEnd ?? null,
          termYears: terms?.termYears ?? null,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          asOf: opts.electionDate,
          quote: words(
            `San Diego County (${opts.electionDate}) | ${contest.title} | Election = ${contest.electionHeld ? 'YES' : 'NO'} | Vote for ${String(contest.voteFor)} | Vacant`,
          ),
          readOn: opts.readOn,
        }),
      );
      explicitVacantRows += 1;
      continue;
    }

    for (const candidate of winners) {
      const holder = parseSanDiegoCandidateName(candidate.rawName);
      if (holder === null) {
        unreadLines.push(`${contest.title} | ${candidate.rawName}`);
        continue;
      }
      const dedupKey = `${unit.kind ?? ''}|${unit.name.toLowerCase()}|${(seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      if (!contest.electionHeld) unopposedWinners += 1;
      else contestedWinners += 1;
      if (contest.category === 'school_college') schoolCollegeWinners += 1;
      else if (contest.category === 'special_district') specialDistrictWinners += 1;
      else planningGroupWinners += 1;

      rows.push(
        directoryRow({
          directory: CA_SAN_DIEGO_ELECTIONS.key,
          unit,
          officeTitle,
          bodyName,
          seat,
          holder,
          termStart: terms?.termStart ?? null,
          termEnd: terms?.termEnd ?? null,
          termYears: terms?.termYears ?? null,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          asOf: opts.electionDate,
          quote: words(
            `San Diego County (${opts.electionDate}) | ${contest.title} | ${contest.termLabel || 'Full Term'} | Election = ${contest.electionHeld ? 'YES' : 'NO'} | Vote for ${String(contest.voteFor)} | ${holder.full} | Winner = YES`,
          ),
          readOn: opts.readOn,
        }),
      );
    }
  }

  return {
    contests,
    rows,
    unopposedContests,
    unopposedWinners,
    contestedWinners,
    schoolCollegeWinners,
    specialDistrictWinners,
    planningGroupContests,
    planningGroupWinners,
    noFilerSeats,
    explicitVacantRows,
    strippedPiiCount,
    unreadLines,
  };
}

export type SanDiegoPdfLinesReader = (bytes: Uint8Array) => Promise<string>;
const defaultPdfLines: SanDiegoPdfLinesReader = async (bytes) =>
  (await extractPdfLines(bytes)).text;

/**
 * Fetches and parses the San Diego County Registrar of Voters official R740.03 Candidate List
 * PDF (`Election = YES|NO` and `Winner = YES` columns) into directory rows.
 */
export async function readCaSanDiegoElections(
  ctx: RunContext,
  deps: {
    readonly pdfLines?: SanDiegoPdfLinesReader;
    readonly url?: string;
    readonly electionDate?: string;
  } = {},
): Promise<DirectoryRead> {
  const directory = CA_SAN_DIEGO_ELECTIONS.key;
  const targetUrl = deps.url ?? SAN_DIEGO_CANDIDATE_LIST_2026_URL;
  const electionDate = deps.electionDate ?? '2026-11-03';
  const readLines = deps.pdfLines ?? defaultPdfLines;

  const file = await fetchBody(ctx, targetUrl, {
    class: 'adapter',
    maxBytes: PDF_MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let text: string;
  try {
    text = await readLines(file.bytes);
  } catch {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseSanDiegoCandidateListText(text, {
    electionDate,
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  const clean = cleanRows(parsed.rows);

  if (clean.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unreadLines.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unreadLines),
  };
}
