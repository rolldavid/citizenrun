// New Hampshire town meeting floor elections, split clerk calendars, and town officer roster
// recovery (`CR-61`, Dec 30 Wave 11).
//
// Recovers municipal election records that NH SOS state filing feeds miss:
//   1. Bath-style town meeting warrant DOCX XML (`Article 1` election paragraphs): extracts
//      nominated/elected/sworn officials in document order, joins split runs, stops at the next
//      article, records oaths as dated events, preserves combined titles and plural-heading
//      continuations, and NEVER admits motion makers or seconders as candidates or winners.
//   2. Gilsum-style clerk filing notices and Newport/New Boston split calendars: preserves exact
//      opening counts, 5:00 p.m. Eastern filing cutoffs from body text (not noon event headers),
//      printed vacancy markers, and separate town vs school election calendars with ZERO synthetic
//      candidate identities created from office announcements.
//   3. Generic NH town officer pages (Chatham, Danbury, Franconia, Landaff, Benton, Center Harbor,
//      Rollinsford, Richmond, Freedom, Jaffrey, Andover, Wentworth, Stratford, Nelson): handles
//      dot leaders, specific per-role appointment/contract overrides over section headings,
//      TownCloud `Staff` stops, reversed `Last, First` vs `First Last` name cross-matching,
//      ex-officio same-people boards (Chatham selectmen as cemetery trustees), over-cap quarantine
//      (Landaff trust funds 4 vs 3), and implausible expiry years (e.g. `March 3030`) preserved raw.
//   4. Hard pause isolation for Strafford and Sutton (`NH_PAUSED_TOWNS`): zero live requests and
//      zero production records, while keeping Strafford distinct from Stratford.
import { looksPersonal } from '@citizenrun/shared';
import { holderName, words } from './types.ts';
import type { HolderName } from './types.ts';

export type NhTownRoleCode =
  | 'M' // Town Moderator
  | 'C' // Town Clerk (or combined Clerk/Tax Collector)
  | 'S' // Selectman / Select Board
  | 'T' // Town Treasurer
  | 'F' // Trustee of Trust Funds
  | 'E' // Cemetery Trustee
  | 'L' // Library Trustee
  | 'A' // Town Auditor
  | 'K' // Supervisor of the Checklist
  | 'B' // Budget Committee
  | 'P' // Planning Board
  | 'Z' // Zoning Board
  | 'OTHER';

/**
 * Towns whose public hosts are hard-paused pending host-warning reconciliation.
 * Strafford and Sutton are strictly offline: zero live fetches and zero production counts.
 * Note: Stratford (Coos County) is a distinct town and is NOT paused.
 */
export const NH_PAUSED_TOWNS: ReadonlySet<string> = new Set(['strafford', 'sutton']);

export const NH_PAUSED_TOWN_REASONS: Readonly<Record<string, string>> = Object.freeze({
  strafford:
    'Conflicting Part 9 host-closed entry in evidence/exa/other-lanes.csv; offline reconciliation only.',
  sutton: 'Host warning after initial reads; offline reconciliation only.',
});

/** Normalizes a New Hampshire town name for exact town-level lookup (never conflating Strafford/Stratford). */
export function normalizeNhTownName(town: string): string {
  return words(town)
    .toLowerCase()
    .replace(/^town\s+of\s+/u, '')
    .replace(/\s+town$/u, '')
    .replace(/[^a-z0-9\s-]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** True when a New Hampshire town is hard-paused from live retrieval and production emission. */
export function isNhTownPaused(town: string): boolean {
  return NH_PAUSED_TOWNS.has(normalizeNhTownName(town));
}

/** Normalizes `Last, First` and `First Last` name forms into comparable lowercase given/family tokens. */
export function normalizeNhPersonOrder(raw: string): {
  readonly canonical: string;
  readonly given: string;
  readonly family: string;
  readonly reversedInput: boolean;
} | null {
  const cleaned = words(raw).replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
  if (cleaned === '' || looksPersonal(cleaned)) return null;

  const comma = /^([^,]+),\s*(.+)$/u.exec(cleaned);
  if (comma?.[1] !== undefined && comma[2] !== undefined) {
    const family = words(comma[1]);
    const given = words(comma[2]);
    if (family === '' || given === '') return null;
    const canonical = `${given} ${family}`;
    return {
      canonical,
      given: given.toLowerCase(),
      family: family.toLowerCase(),
      reversedInput: true,
    };
  }

  const parsed = holderName(cleaned);
  if (parsed === null) return null;
  const parts = parsed.full.split(/\s+/u);
  const given = parts[0] ?? '';
  const family = parts[parts.length - 1] ?? '';
  return {
    canonical: parsed.full,
    given: given.toLowerCase(),
    family: family.toLowerCase(),
    reversedInput: false,
  };
}

/**
 * Compares two NH officer names across `Last, First` vs `First Last` layouts and detects
 * formal-vs-familiar given-name mismatches (e.g. `Robert` vs `Bob` with identical surname).
 */
export function compareNhPersonNames(
  left: string,
  right: string,
): 'exact_match' | 'surname_only_review' | 'different' {
  const a = normalizeNhPersonOrder(left);
  const b = normalizeNhPersonOrder(right);
  if (a === null || b === null) return 'different';
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/gu, '');
  if (norm(a.given) === norm(b.given) && norm(a.family) === norm(b.family)) {
    return 'exact_match';
  }
  if (norm(a.family) === norm(b.family) && norm(a.family) !== '') {
    return 'surname_only_review';
  }
  return 'different';
}

export function classifyNhTownRole(label: string): NhTownRoleCode {
  const lower = words(label).toLowerCase();
  if (/\bmoderator\b/u.test(lower)) return 'M';
  if (/\b(?:town\s+clerk|clerk\s*\/\s*tax\s+collector|clerk[-\s]+tax\s+collector)\b/u.test(lower)) {
    return 'C';
  }
  if (/\b(?:selectm[ae]n|select\s*board|board\s+of\s+selectmen)\b/u.test(lower)) return 'S';
  if (/\bcemetery\b/u.test(lower)) return 'E';
  if (/\b(?:town\s+)?treasurer\b/u.test(lower)) return 'T';
  if (/\btrust\s*funds?\b/u.test(lower)) return 'F';
  if (/\blibrary\s+trustee|\blibrary\b/u.test(lower)) return 'L';
  if (/\bauditor\b/u.test(lower)) return 'A';
  if (/\bchecklist\b/u.test(lower)) return 'K';
  if (/\bbudget\s+committee\b/u.test(lower)) return 'B';
  if (/\bplanning\b/u.test(lower)) return 'P';
  if (/\bzoning\b/u.test(lower)) return 'Z';
  return 'OTHER';
}

// --- 1. Bath-style DOCX XML Warrant & Floor Election Parser -------------------------------------

export type NhFloorOathEvent = {
  readonly town: string;
  readonly unitKey: string | null;
  readonly roleCode: NhTownRoleCode;
  readonly officeTitle: string;
  readonly combinedTitle: boolean;
  readonly inheritedHeading: boolean;
  readonly nomineeName: string;
  readonly holder: HolderName | null;
  readonly eventKind: 'reported_oath' | 'floor_elected_pending_oath';
  readonly eventDate: string | null;
  readonly termYears: number | null;
  readonly nextExpectedYear: number | null;
  /** Single-ballot floor cast supplies no candidate vote total (`null`). */
  readonly voteTotal: number | null;
  readonly singleBallotCast: boolean;
  readonly paragraphIndex: number;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type NhWarrantParseResult = {
  readonly town: string;
  readonly paused: boolean;
  readonly pauseReason: string | null;
  readonly events: readonly NhFloorOathEvent[];
  readonly excludedMotionParticipants: readonly string[];
  readonly stoppedAtArticle: string | null;
};

const XML_ENTITY_MAP: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&(?:amp|lt|gt|quot|apos);/gu, (m) => XML_ENTITY_MAP[m] ?? m)
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/gu, (_, dec: string) => String.fromCodePoint(Number(dec)));
}

/**
 * Extracts visible text paragraphs from ordinary WordprocessingML (`word/document.xml`) in
 * document order:
 * - Joins split `<w:t>` runs inside each `<w:p>` paragraph (including table cells).
 * - Strips/ignores executable, script, macro, or binary elements safely without execution.
 */
export function extractDocxParagraphsFromXml(xml: string): readonly string[] {
  // Remove any script/macro/field-instruction blocks before reading text runs.
  const sanitized = xml
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/giu, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, '');

  const paragraphs: string[] = [];
  const pRe = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/giu;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRe.exec(sanitized)) !== null) {
    const inner = pMatch[1] ?? '';
    const runs: string[] = [];
    const tokenRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>/giu;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = tokenRe.exec(inner)) !== null) {
      if (tMatch[1] !== undefined) {
        runs.push(decodeXmlEntities(tMatch[1]));
      } else {
        runs.push(' ');
      }
    }
    const line = words(runs.join(''));
    if (line !== '') paragraphs.push(line);
  }
  return paragraphs;
}

const NEXT_ARTICLE_RE = /^\s*Article\s+(?:[2-9]|\d{2,}|II|III|IV|V|VI|VII|VIII|IX|X)\b/iu;
const ELECTION_ARTICLE_RE = /^\s*Article\s+(?:1|I)\b/iu;

const WORD_TO_NUM: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

function parseNhTermYears(text: string): number | null {
  const numMatch = /\b(\d)\s*[-]?\s*year(?:\s+term)?s?\b/iu.exec(text);
  if (numMatch?.[1] !== undefined) {
    const n = Number(numMatch[1]);
    return n >= 1 && n <= 6 ? n : null;
  }
  const wordMatch = /\b(one|two|three|four|five|six)\s*[-]?\s*year(?:\s+term)?s?\b/iu.exec(text);
  if (wordMatch?.[1] !== undefined) {
    return WORD_TO_NUM[wordMatch[1].toLowerCase()] ?? null;
  }
  return null;
}

const ROLE_HEADING_PREFIX_RE =
  /^(?<office>(?:Town\s+)?(?:Moderator|Town\s+Clerk\s*\/\s*Tax\s+Collector|Town\s+Clerk\s+and\s+Tax\s+Collector|Town\s+Clerk|Tax\s+Collector|Selectm[ae]n|Select\s*Board(?:\s+Member)?|Town\s+Treasurer|Treasurer|Trustees?\s+of\s+(?:the\s+)?Trust\s+Funds?|Cemetery\s+Trustees?|Library\s+Trustees?|Town\s+Auditors?|Auditors?|Supervisors?\s+of\s+(?:the\s+)?Checklist|Budget\s+Committee))(?:\s*\((?<paren>[^)]+)\))?\s*(?:[-–—:]|\s+(?:for\s+)?(?:\d|one|two|three|four|five|six)[-\s]?year)/iu;

const PLURAL_HEADING_ONLY_RE =
  /^(?<office>Library\s+Trustees|Trustees\s+of\s+(?:the\s+)?Trust\s+Funds?|Cemetery\s+Trustees|Supervisors\s+of\s+(?:the\s+)?Checklist|Selectmen|Town\s+Auditors)\s*:?$/iu;

const MOTION_PARTICIPANT_RE =
  /\b(?:[Mm]otion(?:\s+made)?\s+by|[Mm]oved\s+by|[Ss]econded\s+by|[Nn]ominated\s+by)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'-]+){1,2})\b/gu;

const NOMINEE_PATTERNS: readonly RegExp[] = [
  /\b([A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'-]+){1,2})\s+(?:was\s+)?nominated\b/u,
  /\bnominated\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'-]+){1,2})\b/u,
  /\bcast\s+(?:one|a\s+single)\s+ballot\s+for\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'-]+){1,2})\b/u,
  /\b([A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'-]+){1,2})\s+(?:accepted|was\s+elected|took\s+the\s+oath|was\s+sworn\s+in)\b/u,
  /\boath\s+(?:of\s+office\s+)?(?:was\s+)?administered\s+to\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'-]+){1,2})\b/u,
];

const OATH_INDICATOR_RE =
  /\b(?:oath(?:\s+of\s+office)?\s+(?:was\s+)?administered|took\s+the\s+oath|sworn\s+in)\b/iu;

const SINGLE_BALLOT_RE = /\b(?:one|single)\s+ballot\b/iu;

/**
 * Parses Bath-style town meeting floor-election paragraphs from Article 1 (or extracted DOCX XML).
 * - Preserves oaths as dated events (`reported_oath`) with `voteTotal: null` for single-ballot casts.
 * - Inherits a plural role heading (such as `Library Trustees`) across consecutive seat paragraphs.
 * - Extracts ONLY the selected nominee/oath-taker; motion makers and seconders are recorded in
 *   `excludedMotionParticipants` and NEVER emitted as candidates or winners.
 * - Stops immediately upon reaching Article 2+.
 */
export function parseNhFloorElectionParagraphs(
  paragraphs: readonly string[],
  opts: {
    readonly town: string;
    readonly unitKey?: string | null;
    readonly meetingDate: string | null;
    readonly sourceUrl: string;
  },
): NhWarrantParseResult {
  const normTown = normalizeNhTownName(opts.town);
  if (isNhTownPaused(normTown)) {
    return {
      town: opts.town,
      paused: true,
      pauseReason: NH_PAUSED_TOWN_REASONS[normTown] ?? 'Paused town host.',
      events: [],
      excludedMotionParticipants: [],
      stoppedAtArticle: null,
    };
  }

  const events: NhFloorOathEvent[] = [];
  const excludedSet = new Set<string>();
  let inArticle1 = !paragraphs.some((p) => ELECTION_ARTICLE_RE.test(p));
  let inheritedOffice: string | null = null;
  let stoppedAtArticle: string | null = null;

  const meetingYear =
    opts.meetingDate !== null && /^\d{4}-\d{2}-\d{2}$/u.test(opts.meetingDate)
      ? Number(opts.meetingDate.slice(0, 4))
      : null;

  for (let i = 0; i < paragraphs.length; i += 1) {
    const raw = paragraphs[i] ?? '';
    const line = words(raw);
    if (line === '') continue;

    if (!inArticle1) {
      if (ELECTION_ARTICLE_RE.test(line)) {
        inArticle1 = true;
      }
      continue;
    }

    if (NEXT_ARTICLE_RE.test(line)) {
      stoppedAtArticle = line;
      break;
    }

    const pluralOnly = PLURAL_HEADING_ONLY_RE.exec(line);
    if (pluralOnly?.groups?.['office'] !== undefined) {
      inheritedOffice = words(pluralOnly.groups['office']);
      continue;
    }

    // Collect motion makers / seconders / nominators so they are strictly excluded from nominees.
    const motionNamesInParagraph = new Set<string>();
    MOTION_PARTICIPANT_RE.lastIndex = 0;
    let mMatch: RegExpExecArray | null;
    while ((mMatch = MOTION_PARTICIPANT_RE.exec(line)) !== null) {
      const participant = words(mMatch[1] ?? '');
      if (participant !== '') {
        motionNamesInParagraph.add(participant.toLowerCase());
        excludedSet.add(participant);
      }
    }

    // Detect explicit office heading on this paragraph, or fall back to plural continuation heading.
    let officeTitle: string | null = null;
    let inherited = false;
    const roleMatch = ROLE_HEADING_PREFIX_RE.exec(line);
    if (roleMatch?.groups?.['office'] !== undefined) {
      officeTitle = words(roleMatch.groups['office']);
      // Plural heading with a first seat inline (e.g. "Library Trustees: 3-year term - ...")
      // remains active for subsequent continuation paragraphs until a new office heading appears.
      if (/\btrustees\b|\bsupervisors\b|\bselectmen\b|\bauditors\b/iu.test(officeTitle)) {
        inheritedOffice = officeTitle;
      } else {
        inheritedOffice = null;
      }
    } else if (inheritedOffice !== null) {
      officeTitle = inheritedOffice;
      inherited = true;
    }

    if (officeTitle === null) continue;

    // Extract the actual elected/sworn person, skipping any name that only appeared as a mover/seconder.
    let nominee: string | null = null;
    for (const pat of NOMINEE_PATTERNS) {
      const m = pat.exec(line);
      if (m?.[1] !== undefined) {
        const candidate = words(m[1]);
        if (
          candidate !== '' &&
          !looksPersonal(candidate) &&
          !motionNamesInParagraph.has(candidate.toLowerCase())
        ) {
          nominee = candidate;
          break;
        }
      }
    }
    if (nominee === null) continue;

    const termYears = parseNhTermYears(line);
    const hasOath = OATH_INDICATOR_RE.test(line);
    const singleBallot = SINGLE_BALLOT_RE.test(line);
    const combinedTitle = /\/|\band\b/iu.test(officeTitle) && /\bclerk\b/iu.test(officeTitle);

    events.push({
      town: opts.town,
      unitKey: opts.unitKey ?? null,
      roleCode: classifyNhTownRole(officeTitle),
      officeTitle,
      combinedTitle,
      inheritedHeading: inherited,
      nomineeName: nominee,
      holder: holderName(nominee),
      eventKind: hasOath ? 'reported_oath' : 'floor_elected_pending_oath',
      eventDate: opts.meetingDate,
      termYears,
      nextExpectedYear: meetingYear !== null && termYears !== null ? meetingYear + termYears : null,
      voteTotal: singleBallot ? null : null,
      singleBallotCast: singleBallot,
      paragraphIndex: i,
      sourceUrl: opts.sourceUrl,
      quote: line,
    });
  }

  return {
    town: opts.town,
    paused: false,
    pauseReason: null,
    events,
    excludedMotionParticipants: [...excludedSet],
    stoppedAtArticle,
  };
}

/** Convenience entrypoint: extracts paragraphs from DOCX XML and parses floor election oaths. */
export function parseNhWarrantDocxXml(
  xml: string,
  opts: {
    readonly town: string;
    readonly unitKey?: string | null;
    readonly meetingDate: string | null;
    readonly sourceUrl: string;
  },
): NhWarrantParseResult {
  const paragraphs = extractDocxParagraphsFromXml(xml);
  return parseNhFloorElectionParagraphs(paragraphs, opts);
}

// --- 2. Clerk Filing Notices & Split Town/School Calendars --------------------------------------

export type NhFilingOpeningNotice = {
  readonly town: string;
  readonly unitKey: string | null;
  readonly roleCode: NhTownRoleCode;
  readonly officeTitle: string;
  readonly openings: number;
  readonly termYears: number | null;
  readonly filingStartDate: string | null;
  /** Exact cutoff timestamp (`YYYY-MM-DDTHH:MM` in America/New_York) from body text, never noon header. */
  readonly filingCloseTimestamp: string | null;
  readonly timezone: 'America/New_York';
  readonly eventKind: 'declared_open_for_filing';
  /** Office notices NEVER create candidate rows. */
  readonly candidateIdentities: readonly never[];
  readonly sourceUrl: string;
  readonly locator: string;
};

export type NhFilingNoticeParseResult = {
  readonly town: string;
  readonly paused: boolean;
  readonly filingStartDate: string | null;
  readonly filingCloseTimestamp: string | null;
  readonly totalOpenings: number;
  readonly openings: readonly NhFilingOpeningNotice[];
  /** Always empty: an office opening announcement supplies zero candidate identities. */
  readonly candidates: readonly never[];
};

const MONTH_INDEX: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

function parseMonthDayYear(monthName: string, day: string, year: string): string | null {
  const mm = MONTH_INDEX[monthName.toLowerCase()];
  if (mm === undefined) return null;
  return `${year}-${mm}-${day.padStart(2, '0')}`;
}

function parseBodyClosingTime(text: string): string | null {
  // Explicitly prefer clerk body availability/cutoff time (e.g. "3:00 p.m. to 5:00 p.m.", "at 5:00 PM")
  // over any calendar event-header "12:00 PM" / "noon".
  const rangeMatch =
    /\b(?:3(?::00)?\s*(?:p\.?m\.?)?\s*(?:to|[-–—])\s*(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)|(?:at|by|until|closes?\s+at)\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?))\b/iu.exec(
      text,
    );
  const hourRaw = rangeMatch?.[1] ?? rangeMatch?.[4];
  const minRaw = rangeMatch?.[2] ?? rangeMatch?.[5] ?? '00';
  const meridiem = (rangeMatch?.[3] ?? rangeMatch?.[6] ?? '').replace(/\./gu, '').toLowerCase();
  if (hourRaw === undefined) return null;
  let hour = Number(hourRaw);
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${minRaw.padStart(2, '0')}`;
}

const OPENING_LINE_RE =
  /^\s*(?:[-*•\d.)]+\s*)?(?:(?<count>\d+|one|two|three|four|five)\s+)?(?<office>(?:Town\s+)?(?:Clerk(?:\s*\/\s*Tax\s+Collector)?|Selectm[ae]n|Select\s*Board(?:\s+Member)?|Town\s+Treasurer|Treasurer|Trustees?\s+of\s+(?:the\s+)?Trust\s+Funds?|Cemetery\s+Trustees?|Budget\s+Committee(?:\s+Members?)?|Library\s+Trustees?|Moderator|Supervisors?\s+of\s+(?:the\s+)?Checklist|Auditor))(?:\s*[-–—:,]\s*(?<rest>.+))?$/iu;

/**
 * Parses a Gilsum-style town clerk declaration-of-candidacy opening notice.
 * - Preserves printed multi-opening counts (e.g. `2 Budget Committee`, `2 Library Trustees` -> 9 total).
 * - Uses the body text 5:00 p.m. Eastern cutoff rather than a misleading calendar header noon.
 * - Emits ZERO candidate identities (`candidates: []`).
 */
export function parseNhTownFilingNotice(
  text: string,
  opts: {
    readonly town: string;
    readonly unitKey?: string | null;
    readonly sourceUrl: string;
  },
): NhFilingNoticeParseResult {
  const normTown = normalizeNhTownName(opts.town);
  if (isNhTownPaused(normTown)) {
    return {
      town: opts.town,
      paused: true,
      filingStartDate: null,
      filingCloseTimestamp: null,
      totalOpenings: 0,
      openings: [],
      candidates: [],
    };
  }

  // Extract filing window dates: "January 20, 2027 through January 29, 2027" or "January 20-29, 2027"
  let filingStartDate: string | null = null;
  let filingEndDate: string | null = null;

  const fullRange =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:,\s*(20\d{2}))?\s*(?:through|thru|to|[-–—])\s*(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s*(20\d{2})\b/iu.exec(
      text,
    );
  if (
    fullRange?.[1] !== undefined &&
    fullRange[2] !== undefined &&
    fullRange[4] !== undefined &&
    fullRange[5] !== undefined &&
    fullRange[6] !== undefined
  ) {
    filingStartDate = parseMonthDayYear(fullRange[1], fullRange[2], fullRange[3] ?? fullRange[6]);
    filingEndDate = parseMonthDayYear(fullRange[4], fullRange[5], fullRange[6]);
  } else {
    const sameMonth =
      /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\s*(?:through|thru|to|[-–—])\s*(\d{1,2}),?\s*(20\d{2})\b/iu.exec(
        text,
      );
    if (
      sameMonth?.[1] !== undefined &&
      sameMonth[2] !== undefined &&
      sameMonth[3] !== undefined &&
      sameMonth[4] !== undefined
    ) {
      filingStartDate = parseMonthDayYear(sameMonth[1], sameMonth[2], sameMonth[4]);
      filingEndDate = parseMonthDayYear(sameMonth[1], sameMonth[3], sameMonth[4]);
    }
  }

  const closeTime = parseBodyClosingTime(text);
  const filingCloseTimestamp =
    filingEndDate !== null
      ? closeTime !== null
        ? `${filingEndDate}T${closeTime}`
        : filingEndDate
      : null;

  const openings: NhFilingOpeningNotice[] = [];
  let itemIdx = 0;

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = words(rawLine);
    if (line === '') continue;
    const match = OPENING_LINE_RE.exec(line);
    if (match?.groups?.['office'] === undefined) continue;

    const officeTitle = words(match.groups['office']);
    const rest = match.groups['rest'] ?? '';
    const countToken = match.groups['count']?.toLowerCase() ?? '';
    const restCountMatch =
      /\b(\d+|one|two|three|four|five)\s+(?:positions?|seats?|openings?)\b/iu.exec(rest);
    const chosenCountToken =
      countToken !== '' ? countToken : (restCountMatch?.[1]?.toLowerCase() ?? '');

    let count = 1;
    if (chosenCountToken !== '') {
      count = WORD_TO_NUM[chosenCountToken] ?? (Number(chosenCountToken) || 1);
    }

    const termYears = parseNhTermYears(line);
    itemIdx += 1;
    openings.push({
      town: opts.town,
      unitKey: opts.unitKey ?? null,
      roleCode: classifyNhTownRole(officeTitle),
      officeTitle,
      openings: count,
      termYears,
      filingStartDate,
      filingCloseTimestamp,
      timezone: 'America/New_York',
      eventKind: 'declared_open_for_filing',
      candidateIdentities: [],
      sourceUrl: opts.sourceUrl,
      locator: `filing notice item ${String(itemIdx)}`,
    });
  }

  const totalOpenings = openings.reduce((sum, item) => sum + item.openings, 0);
  return {
    town: opts.town,
    paused: false,
    filingStartDate,
    filingCloseTimestamp,
    totalOpenings,
    openings,
    candidates: [],
  };
}

export type NhClerkCalendarTrack = {
  readonly calendarKey: string;
  readonly town: string;
  readonly unitKey: string | null;
  readonly trackKind: 'town' | 'school';
  readonly filingStartDate: string;
  readonly filingEndDate: string;
  readonly deliberativeSessionDate: string | null;
  readonly electionDate: string;
  readonly sourceUrl: string;
};

/**
 * Splits a town's combined election page (such as Newport's Elections & Voting page) into
 * independent `town` and `school` calendar keys so March school elections and May town elections
 * are NEVER conflated onto a single calendar.
 */
export function buildNhSplitClerkCalendars(
  tracks: readonly Omit<NhClerkCalendarTrack, 'calendarKey'>[],
): readonly NhClerkCalendarTrack[] {
  const results: NhClerkCalendarTrack[] = [];
  const seenKeys = new Set<string>();
  for (const track of tracks) {
    const normTown = normalizeNhTownName(track.town);
    if (isNhTownPaused(normTown)) continue;
    const year = track.electionDate.slice(0, 4);
    const calendarKey = `nh:${normTown}:${track.trackKind}:${year}`;
    if (seenKeys.has(calendarKey)) continue;
    seenKeys.add(calendarKey);
    results.push({ ...track, calendarKey });
  }
  return results;
}

// --- 3. Generic Town Officers / Board Page Parser with Guards -----------------------------------

export type NhTownRosterObservation = {
  readonly town: string;
  readonly roleCode: NhTownRoleCode;
  readonly officeTitle: string;
  readonly personName: string | null;
  readonly normalizedName: string | null;
  readonly selection: 'elected' | 'appointed' | 'contract' | 'ex_officio' | 'unknown';
  readonly rawTermEnd: string | null;
  readonly termEndYear: number | null;
  readonly status:
    | 'accepted'
    | 'excluded_appointed'
    | 'excluded_professional_contract'
    | 'excluded_non_seat_staff'
    | 'excluded_ex_officio_same_people'
    | 'held_over_cap'
    | 'held_implausible_term'
    | 'held_vacancy_review'
    | 'paused_host';
  readonly flags: readonly string[];
  readonly sourceUrl: string;
};

export type NhTownRosterParseResult = {
  readonly town: string;
  readonly paused: boolean;
  readonly pauseReason: string | null;
  readonly accepted: readonly NhTownRosterObservation[];
  readonly held: readonly NhTownRosterObservation[];
  readonly excluded: readonly NhTownRosterObservation[];
  readonly overCapOffices: readonly NhTownRoleCode[];
};

const STAFF_STOP_RE =
  /^\s*(?:Staff|Town\s+Staff|Administrative\s+Staff|Department\s+Staff)\s*:?$/iu;
const NON_SEAT_TITLE_RE =
  /\b(?:alternate|deputy|assistant|ballot\s+clerk|town\s+administrator|administrator|recording\s+secretary|secretary|staff|cemetery\s+committee\s+treasurer)\b/iu;
const APPOINTED_RE = /\b(?:appointed|appt\.?)\b/iu;
const CONTRACT_RE =
  /\b(?:professional\s+contract|contracted|outside\s+auditor|cpa\s+firm|plodzik|vachon)\b/iu;
const EX_OFFICIO_SAME_PEOPLE_RE =
  /\b(?:selectmen\s+serve\s+as|served\s+by\s+(?:the\s+)?select(?:men|board))\b/iu;
const VACANT_LABEL_RE = /^(?:vacant|open|tbd|unfilled|none)$/iu;

const PLAUSIBLE_MIN_YEAR = 2020;
const PLAUSIBLE_MAX_YEAR = 2040;

/**
 * Extracts raw expiry string and validates whether the year is plausible (2020–2040).
 * Implausible values like Gilsum's literal `March 3030` are preserved raw and NEVER auto-corrected.
 */
export function parseNhExpiryYear(raw: string): {
  readonly rawTermEnd: string | null;
  readonly termEndYear: number | null;
  readonly implausible: boolean;
} {
  const match =
    /\b(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+)?(\d{4})\b/iu.exec(
      raw,
    );
  if (match?.[1] === undefined) {
    return { rawTermEnd: null, termEndYear: null, implausible: false };
  }
  const year = Number(match[1]);
  const rawTermEnd = words(match[0]);
  if (year < PLAUSIBLE_MIN_YEAR || year > PLAUSIBLE_MAX_YEAR) {
    return { rawTermEnd, termEndYear: null, implausible: true };
  }
  return { rawTermEnd, termEndYear: year, implausible: false };
}

export type NhTownRosterInputRow = {
  readonly sectionHeading: string;
  readonly sectionSelection?: 'elected' | 'appointed' | 'unknown';
  readonly roleLabel?: string | null;
  readonly rawLine: string;
};

/**
 * Evaluates NH town officer directory rows with all Wave 11 / CR-61 guards:
 * - Paused towns (`Strafford`, `Sutton`): returns paused with zero accepted rows.
 * - Dot-leader stripping (`Name ........ Appointed` / `Name ........ 2028`).
 * - Specific per-role wording overrides inherited section heading (e.g., Nelson appointed treasurer
 *   under an elected heading -> `excluded_appointed`; Nelson contracted auditor -> `excluded_professional_contract`).
 * - Stops at TownCloud `Staff` headings and excludes non-seat staff/alternates/deputies/ballot clerks/
 *   cemetery committee treasurer.
 * - Excludes ex-officio same-people boards (Chatham selectmen serving as cemetery trustees).
 * - Preserves implausible years like `March 3030` raw under `held_implausible_term` without normalization.
 * - Quarantines over-cap offices (e.g. Landaff trust funds 4 vs 3) under `held_over_cap` without
 *   dropping other offices in the same town.
 */
export function evaluateNhTownRosterRows(
  rows: readonly NhTownRosterInputRow[],
  opts: {
    readonly town: string;
    readonly sourceUrl: string;
    readonly seatCapsByRole?: Readonly<Partial<Record<NhTownRoleCode, number>>>;
  },
): NhTownRosterParseResult {
  const normTown = normalizeNhTownName(opts.town);
  if (isNhTownPaused(normTown)) {
    const pausedObs: NhTownRosterObservation[] = rows.map((row) => ({
      town: opts.town,
      roleCode: classifyNhTownRole(row.roleLabel ?? row.sectionHeading),
      officeTitle: words(row.roleLabel ?? row.sectionHeading),
      personName: null,
      normalizedName: null,
      selection: 'unknown',
      rawTermEnd: null,
      termEndYear: null,
      status: 'paused_host',
      flags: ['paused_host_offline_only'],
      sourceUrl: opts.sourceUrl,
    }));
    return {
      town: opts.town,
      paused: true,
      pauseReason: NH_PAUSED_TOWN_REASONS[normTown] ?? 'Paused town host.',
      accepted: [],
      held: pausedObs,
      excluded: [],
      overCapOffices: [],
    };
  }

  const candidateAccepted: NhTownRosterObservation[] = [];
  const held: NhTownRosterObservation[] = [];
  const excluded: NhTownRosterObservation[] = [];

  for (const row of rows) {
    if (STAFF_STOP_RE.test(row.sectionHeading) || STAFF_STOP_RE.test(row.rawLine)) {
      break;
    }

    const effectiveLabel = words(row.roleLabel ?? row.sectionHeading);
    const roleCode = classifyNhTownRole(effectiveLabel);

    // Strip dot leaders before parsing name/term/status.
    const cleanedLine = words(row.rawLine.replace(/\.{2,}/gu, ' — '));
    if (cleanedLine === '' || looksPersonal(cleanedLine)) continue;

    // Ex-officio same-people board (e.g., Chatham cemetery trustees = selectmen)
    if (EX_OFFICIO_SAME_PEOPLE_RE.test(cleanedLine)) {
      excluded.push({
        town: opts.town,
        roleCode,
        officeTitle: effectiveLabel,
        personName: null,
        normalizedName: null,
        selection: 'ex_officio',
        rawTermEnd: null,
        termEndYear: null,
        status: 'excluded_ex_officio_same_people',
        flags: ['same_people_role_no_second_slate'],
        sourceUrl: opts.sourceUrl,
      });
      continue;
    }

    // Specific role-level appointment or professional contract overrides inherited section heading!
    if (CONTRACT_RE.test(cleanedLine) || CONTRACT_RE.test(effectiveLabel)) {
      excluded.push({
        town: opts.town,
        roleCode,
        officeTitle: effectiveLabel,
        personName: null,
        normalizedName: null,
        selection: 'contract',
        rawTermEnd: null,
        termEndYear: null,
        status: 'excluded_professional_contract',
        flags: ['outside_professional'],
        sourceUrl: opts.sourceUrl,
      });
      continue;
    }

    if (NON_SEAT_TITLE_RE.test(effectiveLabel) || NON_SEAT_TITLE_RE.test(cleanedLine)) {
      excluded.push({
        town: opts.town,
        roleCode,
        officeTitle: effectiveLabel,
        personName: null,
        normalizedName: null,
        selection: 'unknown',
        rawTermEnd: null,
        termEndYear: null,
        status: 'excluded_non_seat_staff',
        flags: ['non_seat_role'],
        sourceUrl: opts.sourceUrl,
      });
      continue;
    }

    if (APPOINTED_RE.test(cleanedLine) || APPOINTED_RE.test(effectiveLabel)) {
      excluded.push({
        town: opts.town,
        roleCode,
        officeTitle: effectiveLabel,
        personName: null,
        normalizedName: null,
        selection: 'appointed',
        rawTermEnd: null,
        termEndYear: null,
        status: 'excluded_appointed',
        flags: ['role_specific_appointment_override'],
        sourceUrl: opts.sourceUrl,
      });
      continue;
    }

    const expiry = parseNhExpiryYear(cleanedLine);
    // Extract name segment before separator / year / status
    const namePart = words(
      cleanedLine
        .replace(/\s*[—–|]\s*.*$/u, '')
        .replace(
          /\s*(?:term\s+expires?|expires?|ends?)?\s*(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+)?\d{4}.*$/iu,
          '',
        )
        .replace(/\s*\((?:chair|vice\s+chair|clerk|elected|member)\)\s*/giu, ' '),
    );

    if (namePart === '' || VACANT_LABEL_RE.test(namePart)) {
      held.push({
        town: opts.town,
        roleCode,
        officeTitle: effectiveLabel,
        personName: null,
        normalizedName: null,
        selection: row.sectionSelection ?? 'unknown',
        rawTermEnd: expiry.rawTermEnd,
        termEndYear: expiry.termEndYear,
        status: 'held_vacancy_review',
        flags: ['printed_vacant_or_unfilled'],
        sourceUrl: opts.sourceUrl,
      });
      continue;
    }

    const normPerson = normalizeNhPersonOrder(namePart);
    if (normPerson === null) continue;

    if (expiry.implausible) {
      held.push({
        town: opts.town,
        roleCode,
        officeTitle: effectiveLabel,
        personName: namePart,
        normalizedName: normPerson.canonical,
        selection: row.sectionSelection ?? 'elected',
        rawTermEnd: expiry.rawTermEnd,
        termEndYear: null,
        status: 'held_implausible_term',
        flags: ['implausible_expiry_year_preserved_raw'],
        sourceUrl: opts.sourceUrl,
      });
      continue;
    }

    candidateAccepted.push({
      town: opts.town,
      roleCode,
      officeTitle: effectiveLabel,
      personName: namePart,
      normalizedName: normPerson.canonical,
      selection: row.sectionSelection ?? 'elected',
      rawTermEnd: expiry.rawTermEnd,
      termEndYear: expiry.termEndYear,
      status: 'accepted',
      flags: normPerson.reversedInput ? ['reversed_surname_first_normalized'] : [],
      sourceUrl: opts.sourceUrl,
    });
  }

  // Over-cap office quarantine: check each role independently so quarantining one office
  // (e.g. Landaff trust funds 4 vs 3) never drops other valid offices in the same town.
  const countsByRole = new Map<NhTownRoleCode, number>();
  for (const obs of candidateAccepted) {
    countsByRole.set(obs.roleCode, (countsByRole.get(obs.roleCode) ?? 0) + 1);
  }

  const overCapSet = new Set<NhTownRoleCode>();
  if (opts.seatCapsByRole !== undefined) {
    for (const [role, count] of countsByRole) {
      const cap = opts.seatCapsByRole[role];
      if (cap !== undefined && count > cap) {
        overCapSet.add(role);
      }
    }
  }

  const accepted: NhTownRosterObservation[] = [];
  for (const obs of candidateAccepted) {
    if (overCapSet.has(obs.roleCode)) {
      held.push({
        ...obs,
        status: 'held_over_cap',
        flags: [...obs.flags, 'over_cap_quarantined_no_truncation'],
      });
    } else {
      accepted.push(obs);
    }
  }

  return {
    town: opts.town,
    paused: false,
    pauseReason: null,
    accepted,
    held,
    excluded,
    overCapOffices: [...overCapSet],
  };
}
