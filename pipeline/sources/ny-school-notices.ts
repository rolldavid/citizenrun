// New York annual school district budget-vote, board-of-education, and school-district public
// library trustee election notices from Column (`api.column.us`, 1 April to 15 May each year;
// DN-94).
//
// Core rules enforced here:
// - Seasonal Column queries cover both school board notices (`"annual school"`, `"board of
//   education"`) and school-district library trustee notices (`"library trustee"`).
// - Expiring incumbents named in annual notices ALWAYS carry `termEnd: "${year}-06-30"`,
//   `role: 'expiring_incumbent'`, and `seatsNewHolder: false` — they are NEVER seated as holders
//   after June 30 without certified May election results or a post-July-1 board roster.
// - Rolling board-size derivation sums `seatsUpForFullTerm` (excluding partial/unexpired vacancy
//   seats) strictly across 3 consecutive years for 3-year terms (or 5 consecutive years for 5-year
//   terms) and enforces New York statutory bounds before emitting a derived board size.
// - All personal contact details (emails, phones, street/PO addresses) are stripped immediately at
//   parse.
import { looksPersonal } from '@citizenrun/shared';
import { holderName, isIsoDate, words } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['ny-school-notices'] as const;

export const NY_SCHOOL_NOTICES_KEY = 'ny-school-notices';

export const NY_SCHOOL_NOTICES_WINDOW = Object.freeze({
  startMonth: 4,
  startDay: 1,
  endMonth: 5,
  endDay: 15,
});

export type NyBoardKind = 'school_board' | 'library_board';

export type NySchoolColumnQuery = {
  readonly id: string;
  readonly words: string;
  readonly stateName: 'New York';
  readonly stateCode: 'NY';
  readonly purpose: string;
  readonly season: '1 Apr to 15 May';
  readonly year: number;
  readonly fromDate: string;
  readonly toDate: string;
  readonly boardKind: NyBoardKind;
};

export type NyExpiringBoardMember = {
  readonly name: string;
  readonly termEnd: string;
  readonly role: 'expiring_incumbent';
  readonly seatsNewHolder: false;
  readonly boardKind: NyBoardKind;
};

export type NySchoolNoticeInput = {
  readonly text: string;
  readonly title?: string | null;
  readonly publishedOn?: string | null;
  readonly sourceUrl?: string | null;
  readonly unitKey?: string | null;
  readonly county?: string | null;
};

export type NySchoolVoteNotice = {
  readonly districtName: string;
  readonly boardKind: NyBoardKind;
  readonly county: string | null;
  readonly electionYear: number;
  readonly electionDate: string | null;
  readonly seatsUpForFullTerm: number | null;
  readonly unexpiredSeatsUp: number;
  readonly termYears: 3 | 4 | 5 | null;
  readonly filingDeadline: string | null;
  readonly expiringMembers: readonly NyExpiringBoardMember[];
  readonly piiTokensStripped: number;
  readonly sourceUrl: string | null;
};

export type NyAnnualSeatObservation = {
  readonly unitKey?: string | null;
  readonly districtName: string;
  readonly boardKind: NyBoardKind;
  readonly electionYear: number;
  readonly seatsUpForFullTerm: number | null;
  readonly termYears: number | null;
  readonly sourceUrl?: string | null;
};

export type NyDerivedBoardSize = {
  readonly unitKey: string | null;
  readonly districtName: string;
  readonly boardKind: NyBoardKind;
  readonly seats: number;
  readonly termYears: 3 | 5;
  readonly years: readonly number[];
  readonly seatsByYear: Readonly<Record<string, number>>;
  readonly formula: string;
};

const CONTACT_SCRUB_RE =
  /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}|\b(?:p\.?\s*o\.?\s*box|po\s+box)\s+\d+|\b\d{1,5}\s+[A-Za-z0-9.\s]{2,35}\s+(?:st(?:reet)?|ave(?:nue)?|rd|road|dr(?:ive)?|ln|lane|blvd|boulevard|hwy|highway|ct|court|way|pl(?:ace)?|cir(?:cle)?|pkwy|parkway|route|rt\.?\s*\d+)\b)/giu;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

const NON_INCUMBENT_STAFF_RE =
  /\b(?:district\s+clerk|school\s+district\s+clerk|board\s+clerk|superintendent|treasurer|business\s+administrator|secretary|notary|attorney|counsel|principal|librarian|library\s+director|qualified\s+voters?|board\s+of\s+education|board\s+of\s+trustees|school\s+district|public\s+library|election|budget|proposition|vacant|vacancy|unexpired|term|june|july|may|april|new\s+york)\b/iu;

const ELECTION_NOTICE_SIGNAL_RE =
  /\b(?:annual\s+(?:school\s+)?(?:meeting|election|budget\s+vote)|board\s+of\s+education|school\s+board|library\s+trustee|public\s+library\s+(?:budget|election|trustee)|nominating\s+petitions?|seats?\s+on\s+the\s+board|vacancies?\s+on\s+the\s+board)\b/iu;

const EXCLUDED_NOTICE_RE =
  /\b(?:request\s+for\s+proposals?|invitation\s+to\s+bid|notice\s+to\s+bidders|sealed\s+bids?|foreclosure\s+sale|surrogate'?s?\s+court|summons\s+with\s+notice)\b/iu;

/**
 * Builds the three seasonal Column search queries for New York annual May school district
 * board-of-education elections and school-district library trustee elections (1 April to 15 May).
 */
export function buildNySchoolVoteColumnQueries(year: number): readonly NySchoolColumnQuery[] {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error(`Invalid NY school notice year: ${String(year)}`);
  }
  const fromDate = `${String(year)}-04-01`;
  const toDate = `${String(year)}-05-15`;
  return [
    {
      id: `ny-annual-school-${String(year)}`,
      words: 'annual school',
      stateName: 'New York',
      stateCode: 'NY',
      purpose:
        'NY annual school meeting and May board election notices (seats up, terms, expiring incumbents)',
      season: '1 Apr to 15 May',
      year,
      fromDate,
      toDate,
      boardKind: 'school_board',
    },
    {
      id: `ny-board-of-education-${String(year)}`,
      words: 'board of education',
      stateName: 'New York',
      stateCode: 'NY',
      purpose:
        'NY school board election notices naming seats up for full term and expiring members',
      season: '1 Apr to 15 May',
      year,
      fromDate,
      toDate,
      boardKind: 'school_board',
    },
    {
      id: `ny-library-trustee-${String(year)}`,
      words: 'library trustee',
      stateName: 'New York',
      stateCode: 'NY',
      purpose:
        'NY school-district public library trustee elections held with the May school vote (DN-94)',
      season: '1 Apr to 15 May',
      year,
      fromDate,
      toDate,
      boardKind: 'library_board',
    },
  ];
}

function scrubPii(raw: string): { readonly text: string; readonly strippedCount: number } {
  let strippedCount = 0;
  const text = raw.replace(CONTACT_SCRUB_RE, () => {
    strippedCount += 1;
    return ' ';
  });
  return { text, strippedCount };
}

function parseSmallNumber(token: string): number | null {
  const cleaned = token.trim().toLowerCase();
  if (/^\d+$/u.test(cleaned)) {
    const n = Number.parseInt(cleaned, 10);
    return n >= 1 && n <= 15 ? n : null;
  }
  return NUMBER_WORDS[cleaned] ?? null;
}

function parseMonthDayYear(text: string): { readonly iso: string; readonly year: number } | null {
  const m =
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (month === undefined) return null;
  const year = Number.parseInt(m[3], 10);
  const day = Number.parseInt(m[2], 10);
  const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isIsoDate(iso) ? { iso, year } : null;
}

function detectBoardKind(title: string, text: string): NyBoardKind {
  const combined = `${title}\n${text}`;
  const hasLibraryTrustee =
    /\b(?:library\s+trustees?|trustees?\s+of\s+the\s+[A-Za-z\s.'-]{2,50}public\s+library|public\s+library\s+board\s+of\s+trustees|free\s+library\s+trustees?)\b/iu.test(
      combined,
    );
  const hasSchoolBoardSeats =
    /\b(?:members?\s+of\s+the\s+board\s+of\s+education|board\s+of\s+education\s+(?:members?|seats?|vacancies?|trustees?)|school\s+board\s+(?:members?|seats?|vacancies?))\b/iu.test(
      combined,
    );
  if (hasLibraryTrustee && !hasSchoolBoardSeats) {
    return 'library_board';
  }
  // If the title explicitly calls out Library Trustee election, classify as library_board.
  if (/\blibrary\s+trustee\b/iu.test(title)) {
    return 'library_board';
  }
  return 'school_board';
}

function extractDistrictName(title: string, text: string, boardKind: NyBoardKind): string | null {
  const searchSpace = `${title}\n${text.slice(0, 900)}`;

  if (boardKind === 'library_board') {
    const libMatch =
      /\b([A-Z][A-Za-z.'-]*(?:[ \t]+[A-Z][A-Za-z.'-]*){0,5}[ \t]+(?:Public|Free|Memorial|Community)[ \t]+Library(?:[ \t]+District)?)\b/u.exec(
        searchSpace,
      );
    if (libMatch?.[1]) {
      const cleaned = words(libMatch[1]).replace(/^(?:of|the|for|at)\s+/iu, '');
      if (!looksPersonal(cleaned)) return cleaned;
    }
  }

  const sdPatterns: readonly RegExp[] = [
    /\b([A-Z][A-Za-z.'-]*(?:[ \t-]+(?:of[ \t]+the[ \t]+)?[A-Z][A-Za-z.'-]*){0,5}[ \t]+(?:Union[ \t]+Free|Central|City|Common)[ \t]+School[ \t]+District)\b/u,
    /\b(Union[ \t]+Free[ \t]+School[ \t]+District[ \t]+of[ \t]+(?:the[ \t]+)?[A-Z][A-Za-z.'-]*(?:[ \t]+[A-Z][A-Za-z.'-]*){0,3})\b/u,
    /\b([A-Z][A-Za-z.'-]*(?:[ \t-]+[A-Z][A-Za-z.'-]*){0,5}[ \t]+School[ \t]+District)\b/u,
  ];
  for (const re of sdPatterns) {
    const m = re.exec(searchSpace);
    if (m?.[1]) {
      const cleaned = words(m[1]).replace(/^(?:of|the|for|in|at)\s+/iu, '');
      if (!looksPersonal(cleaned)) return cleaned;
    }
  }
  return null;
}

function extractCounty(text: string, fallbackCounty: string | null | undefined): string | null {
  if (fallbackCounty !== undefined && fallbackCounty !== null && fallbackCounty.trim() !== '') {
    return words(fallbackCounty);
  }
  const m =
    /\b([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+)?\s+County),\s*New\s+York\b/u.exec(text) ??
    /\bCounty\s+of\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+)?)\b/u.exec(text);
  if (!m?.[1]) return null;
  const raw = words(m[1]);
  return /\bCounty$/iu.test(raw) ? raw : `${raw} County`;
}

function extractElectionDateAndYear(
  text: string,
  publishedOn: string | null | undefined,
): { readonly electionDate: string | null; readonly electionYear: number | null } {
  // Prefer an explicit May election date (NY annual school votes are held the 3rd Tuesday in May).
  const mayMatch = /\bMay\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(text);
  if (mayMatch?.[1] && mayMatch[2]) {
    const year = Number.parseInt(mayMatch[2], 10);
    const day = Number.parseInt(mayMatch[1], 10);
    const iso = `${String(year)}-05-${String(day).padStart(2, '0')}`;
    if (isIsoDate(iso)) {
      return { electionDate: iso, electionYear: year };
    }
  }
  // Fallback: term expiring June 30, YYYY or commencing July 1, YYYY
  const termMatch = /\b(?:June\s+30|July\s+1),?\s+(20\d{2})\b/iu.exec(text);
  if (termMatch?.[1]) {
    return { electionDate: null, electionYear: Number.parseInt(termMatch[1], 10) };
  }
  // Fallback: publishedOn date
  if (publishedOn !== undefined && publishedOn !== null && isIsoDate(publishedOn.trim())) {
    return {
      electionDate: null,
      electionYear: Number.parseInt(publishedOn.trim().slice(0, 4), 10),
    };
  }
  const anyDate = parseMonthDayYear(text);
  if (anyDate !== null) {
    return { electionDate: null, electionYear: anyDate.year };
  }
  return { electionDate: null, electionYear: null };
}

function extractSeatsAndTerm(text: string): {
  readonly seatsUpForFullTerm: number | null;
  readonly unexpiredSeatsUp: number;
  readonly termYears: 3 | 4 | 5 | null;
} {
  let unexpiredSeatsUp = 0;
  const unexpiredRe =
    /\b(one|two|three|four|five|\d+)\s*(?:\(\s*\d+\s*\)\s*)?(?:vacanc(?:y|ies)|seats?|members?|trustees?)[^.]{0,60}?\bunexpired\s+term\b/giu;
  for (const m of text.matchAll(unexpiredRe)) {
    const n = m[1] ? parseSmallNumber(m[1]) : null;
    if (n !== null) unexpiredSeatsUp += n;
  }

  // Primary pattern: "<count> [(N)] [full-term] members/trustees/seats/vacancies ... for a [full] term of <3|4|5> years"
  const fullPatterns: readonly RegExp[] = [
    /\b(?:elect(?:ing)?|fill)\s+(one|two|three|four|five|six|seven|eight|nine|\d+)\s*(?:\(\s*\d+\s*\)\s*)?(?:full[- ]term\s+)?(?:members?|trustees?|seats?|vacancies?|positions?)(?:\s+(?:of|on)\s+the\s+(?:board\s+of\s+education|school\s+board|board\s+of\s+trustees|library\s+board))?[^.;\n]{0,120}?\b(?:for\s+(?:a\s+)?(?:full\s+)?terms?\s+of\s+|for\s+(?:a\s+)?)(three|four|five|3|4|5)\s*(?:\(\s*[345]\s*\)\s*)?[- ]?years?\b/iu,
    /\b(one|two|three|four|five|six|seven|eight|nine|\d+)\s*(?:\(\s*\d+\s*\)\s*)?(three|four|five|3|4|5)\s*(?:\(\s*[345]\s*\)\s*)?[- ]?year\s+(?:full\s+)?terms?\b(?:\s+for\s+(?:board\s+of\s+education|school\s+board|library\s+trustee|trustee))?/iu,
    /\b(one|two|three|four|five|six|seven|eight|nine|\d+)\s*(?:\(\s*\d+\s*\)\s*)?(?:board\s+of\s+education\s+|school\s+board\s+|library\s+trustee\s+)?(?:vacancies?|seats?|members?|trustees?)\s+(?:are\s+)?(?:to\s+be\s+filled|up\s+for\s+election)[^.;\n]{0,100}?\b(three|four|five|3|4|5)\s*(?:\(\s*[345]\s*\)\s*)?[- ]?year/iu,
  ];

  for (const re of fullPatterns) {
    const m = re.exec(text);
    if (m?.[1] && m[2]) {
      // Skip if this exact matched clause is an unexpired-term clause
      if (/\bunexpired\b/iu.test(m[0])) continue;
      const seats = parseSmallNumber(m[1]);
      const term = parseSmallNumber(m[2]);
      if (seats !== null && (term === 3 || term === 4 || term === 5)) {
        return { seatsUpForFullTerm: seats, unexpiredSeatsUp, termYears: term };
      }
    }
  }

  // Secondary: extract seats and term separately when written in adjacent sentences.
  let seatsUpForFullTerm: number | null = null;
  let termYears: 3 | 4 | 5 | null = null;

  const seatsOnly =
    /\b(?:elect(?:ing)?|fill)\s+(one|two|three|four|five|six|seven|eight|nine|\d+)\s*(?:\(\s*\d+\s*\)\s*)?(?:members?|trustees?|seats?|vacancies?)\s+(?:of|on|to|for)\s+(?:the\s+)?(?:board\s+of\s+education|school\s+board|library\s+board|board\s+of\s+trustees|library\s+trustee)/iu.exec(
      text,
    );
  if (seatsOnly?.[1] && !/\bunexpired\b/iu.test(seatsOnly[0])) {
    seatsUpForFullTerm = parseSmallNumber(seatsOnly[1]);
  }

  const termOnly =
    /\b(?:full\s+term\s+of|term\s+of\s+office\s+(?:is|shall\s+be))\s+(three|four|five|3|4|5)\s*(?:\(\s*[345]\s*\)\s*)?[- ]?years?\b/iu.exec(
      text,
    );
  if (termOnly?.[1]) {
    const t = parseSmallNumber(termOnly[1]);
    if (t === 3 || t === 4 || t === 5) termYears = t;
  }

  return { seatsUpForFullTerm, unexpiredSeatsUp, termYears };
}

function extractFilingDeadline(text: string): string | null {
  const flat = words(text);
  const m =
    /\bpetitions?\s+(?:must\s+be\s+filed|shall\s+be\s+filed|are\s+due)[^.]{0,180}?\b((?:january|february|march|april|may)\s+\d{1,2},?\s+20\d{2})/iu.exec(
      flat,
    ) ??
    /\b(?:last\s+day\s+to\s+file|filing\s+deadline)[^.]{0,120}?\b((?:january|february|march|april|may)\s+\d{1,2},?\s+20\d{2})/iu.exec(
      flat,
    );
  if (!m?.[1]) return null;
  const parsed = parseMonthDayYear(m[1]);
  return parsed?.iso ?? null;
}

function parseCandidateNameList(rawSegment: string): readonly string[] {
  const cleanedSegment = rawSegment
    .replace(
      /\b(?:whose\s+terms?\s+expire|expiring|for\s+a\s+(?:three|four|five|3|4|5)[- ]?year|commencing\s+july|beginning\s+july|on\s+june\s+30).*$/iu,
      '',
    )
    .replace(/\([^)]*\)/gu, '')
    .trim();

  const parts = cleanedSegment
    .split(/\s*;\s*|\s*,\s*(?:and\s+)?|\s+\band\b\s+|\r?\n/iu)
    .map((part) =>
      words(part)
        .replace(/^[-•*\d.)]+\s*/u, '')
        .replace(/^(?:hon\.?|mr\.?|mrs\.?|ms\.?|dr\.?|trustee|member|incumbent)\s+/iu, '')
        .replace(/\s+(?:incumbent|trustee|member)$/iu, '')
        .replace(/[.:;]+$/u, ''),
    )
    .filter((part) => part !== '');

  const names: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    if (NON_INCUMBENT_STAFF_RE.test(part)) continue;
    if (looksPersonal(part)) continue;
    const parsed = holderName(part);
    if (parsed === null) continue;
    const key = parsed.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(parsed.full);
  }
  return names;
}

function extractExpiringMembers(
  text: string,
  electionYear: number,
  boardKind: NyBoardKind,
): readonly NyExpiringBoardMember[] {
  const termEnd = `${String(electionYear)}-06-30`;
  const found: NyExpiringBoardMember[] = [];
  const seen = new Set<string>();

  const patterns: readonly RegExp[] = [
    /\bexpiration\s+of\s+the\s+terms?\s+of(?:\s+office\s+of)?(?:\s+(?:current\s+)?(?:board\s+members?|trustees?|incumbents?))?\s*[:–—-]?\s*([^.;\n]{4,220})/giu,
    /\bterms?\s+of(?:\s+the\s+following(?:\s+(?:board\s+members?|trustees?|incumbents?))?)?\s*[:–—-]?\s*([^.;\n]{4,220}?)\s+(?:will\s+)?expire(?:s|ing)?\s+(?:on\s+)?June\s+30/giu,
    /\bterms?\s+of\s+the\s+following(?:\s+(?:board\s+members?|trustees?|incumbents?))?\s+(?:will\s+)?expire\s+(?:on\s+)?June\s+30(?:,\s*20\d{2})?\s*[:–—-]\s*([^.;\n]{4,220})/giu,
    /\b(?:seats?|positions?|vacancies?)\s+(?:currently|presently|last)\s+held\s+by\s+([^.;\n]{4,220})/giu,
    /\bsucceed(?:ing)?\s+([^.;\n]{4,220}?)(?:,\s*whose\s+terms?\s+expire|\s+whose\s+terms?\s+expire|\.|;|$)/giu,
    /\bexpiring\s+(?:incumbents?|members?|trustees?)\s*[:–—-]\s*([^.;\n]{4,220})/giu,
  ];

  for (const re of patterns) {
    for (const match of text.matchAll(re)) {
      const seg = match[1];
      if (!seg) continue;
      for (const name of parseCandidateNameList(seg)) {
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        found.push({
          name,
          termEnd,
          role: 'expiring_incumbent',
          seatsNewHolder: false,
          boardKind,
        });
      }
    }
  }

  return found;
}

/**
 * True only while `asOfDate` (`YYYY-MM-DD`) is on or before the expiring incumbent's June 30
 * `termEnd`. Returns `false` strictly after June 30 so an expiring member named in an April
 * notice is NEVER seated as a holder for the new term.
 */
export function isExpiringMemberActiveOn(
  member: { readonly termEnd: string; readonly seatsNewHolder?: boolean },
  asOfDate: string,
): boolean {
  if (member.seatsNewHolder === true) return false;
  if (!isIsoDate(asOfDate) || !isIsoDate(member.termEnd)) return false;
  return asOfDate <= member.termEnd;
}

/**
 * Parses one New York annual school board or school-district library trustee election notice
 * from Column (or district publication), stripping all personal contact data immediately.
 */
export function extractNySchoolVoteNotice(notice: NySchoolNoticeInput): NySchoolVoteNotice | null {
  const rawTitle = notice.title ?? '';
  const scrubbedTitle = scrubPii(rawTitle);
  const scrubbedBody = scrubPii(notice.text);
  const title = words(scrubbedTitle.text);
  const text = scrubbedBody.text;
  const piiTokensStripped = scrubbedTitle.strippedCount + scrubbedBody.strippedCount;

  if (words(text) === '') return null;
  if (EXCLUDED_NOTICE_RE.test(`${title}\n${text}`)) return null;
  if (!ELECTION_NOTICE_SIGNAL_RE.test(`${title}\n${text}`)) return null;

  const boardKind = detectBoardKind(title, text);
  const districtName = extractDistrictName(title, text, boardKind);
  if (districtName === null) return null;

  const { electionDate, electionYear } = extractElectionDateAndYear(text, notice.publishedOn);
  if (electionYear === null) return null;

  const { seatsUpForFullTerm, unexpiredSeatsUp, termYears } = extractSeatsAndTerm(text);
  const expiringMembers = extractExpiringMembers(text, electionYear, boardKind);
  const filingDeadline = extractFilingDeadline(text);
  const county = extractCounty(text, notice.county);

  return {
    districtName,
    boardKind,
    county,
    electionYear,
    electionDate,
    seatsUpForFullTerm,
    unexpiredSeatsUp,
    termYears,
    filingDeadline,
    expiringMembers,
    piiTokensStripped,
    sourceUrl: notice.sourceUrl ?? null,
  };
}

/**
 * Derives a New York school board or school-district library board size strictly by summing
 * `seatsUpForFullTerm` across 3 consecutive annual notices (for 3-year terms) or 5 consecutive
 * annual notices (for 5-year terms) within New York statutory board-size bounds:
 * - School boards (N.Y. Educ. Law §§ 1602, 1702, 1804, 2101, 2502): 3 to 9 seats.
 * - Library boards (N.Y. Educ. Law § 260): 3 to 15 seats.
 *
 * Returns `null` if fewer than `termYears` consecutive years are present, if observations disagree
 * on term length or same-year seat count, or if the sum falls outside statutory bounds.
 */
export function deriveNyBoardSizeFromAnnualNotices(
  observations: readonly NyAnnualSeatObservation[],
): NyDerivedBoardSize | null {
  if (observations.length === 0) return null;

  const first = observations[0];
  if (first === undefined) return null;

  const boardKind = first.boardKind;
  const districtName = words(first.districtName);
  const unitKey = observations.find((o) => o.unitKey != null)?.unitKey ?? null;

  // Enforce consistent district, boardKind, and termYears (strictly 3 or 5).
  let agreedTerm: 3 | 5 | null = null;
  const seatsByYearMap = new Map<number, number>();

  for (const obs of observations) {
    if (obs.boardKind !== boardKind) return null;
    if (words(obs.districtName).toLowerCase() !== districtName.toLowerCase()) return null;
    if (obs.termYears !== 3 && obs.termYears !== 5) return null;
    if (agreedTerm !== null && agreedTerm !== obs.termYears) return null;
    agreedTerm = obs.termYears;

    if (
      obs.seatsUpForFullTerm === null ||
      !Number.isInteger(obs.seatsUpForFullTerm) ||
      obs.seatsUpForFullTerm < 1 ||
      obs.seatsUpForFullTerm > 9
    ) {
      return null;
    }
    const existing = seatsByYearMap.get(obs.electionYear);
    if (existing !== undefined && existing !== obs.seatsUpForFullTerm) {
      return null;
    }
    seatsByYearMap.set(obs.electionYear, obs.seatsUpForFullTerm);
  }

  if (agreedTerm === null || seatsByYearMap.size < agreedTerm) return null;

  // Find the most recent run of `agreedTerm` strictly consecutive years.
  const sortedYears = [...seatsByYearMap.keys()].sort((a, b) => a - b);
  let chosenWindow: number[] | null = null;
  for (let end = sortedYears.length - 1; end >= agreedTerm - 1; end -= 1) {
    const start = end - agreedTerm + 1;
    let consecutive = true;
    const windowYears: number[] = [];
    for (let i = start; i <= end; i += 1) {
      const yr = sortedYears[i];
      if (yr === undefined) {
        consecutive = false;
        break;
      }
      if (i > start) {
        const prev = sortedYears[i - 1];
        if (prev === undefined || yr !== prev + 1) {
          consecutive = false;
          break;
        }
      }
      windowYears.push(yr);
    }
    if (consecutive && windowYears.length === agreedTerm) {
      chosenWindow = windowYears;
      break;
    }
  }

  if (chosenWindow === null) return null;

  const counts: number[] = [];
  const seatsByYear: Record<string, number> = {};
  let sum = 0;
  for (const yr of chosenWindow) {
    const count = seatsByYearMap.get(yr);
    if (count === undefined) return null;
    counts.push(count);
    seatsByYear[String(yr)] = count;
    sum += count;
  }

  const maxSeats = boardKind === 'school_board' ? 9 : 15;
  if (sum < 3 || sum > maxSeats) return null;

  return {
    unitKey,
    districtName,
    boardKind,
    seats: sum,
    termYears: agreedTerm,
    years: chosenWindow,
    seatsByYear,
    formula: `${counts.join('+')}=${String(sum)}`,
  };
}
