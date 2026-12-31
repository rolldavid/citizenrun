// Public Municipal Bond Official-Statement (OS/POS) roster extractor.
// Reads unauthenticated public municipal advisor portals and parses governing-board tables
// (Board of Trustees, Board of Education, Town Board, Village Board, Board of Directors,
// Board of Fire Commissioners) from Official Statement PDF text layers with mandatory
// freshness guards, administrative/counsel exclusions, and in-memory PII stripping.
import { hasOrganisationWord, looksPersonal, parseName } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';

export const SOURCE_IDS = ['bond-official-statements'] as const;

/** Calendar date in ISO `YYYY-MM-DD` form. */
export type IsoDate = string;

export type BondAdvisorPortalId =
  'fiscal-advisors' | 'capmark' | 'munistat' | 'ehlers' | 'speer-financial' | 'samco';

export type BondAdvisorFeedKind = 'wp-media-json' | 'html-listing';

export type BondAdvisorPortal = {
  readonly id: BondAdvisorPortalId;
  readonly name: string;
  readonly host: string;
  readonly listingUrl: string;
  readonly feedKind: BondAdvisorFeedKind;
  readonly primaryStates: readonly string[];
};

/** Free public municipal advisor portals publishing Official Statements and Preliminary OS PDFs. */
export const BOND_ADVISOR_PORTALS: readonly BondAdvisorPortal[] = Object.freeze([
  {
    id: 'fiscal-advisors',
    name: 'Fiscal Advisors & Marketing',
    host: 'www.fiscaladvisors.com',
    listingUrl: 'https://www.fiscaladvisors.com/official-statements/',
    feedKind: 'html-listing',
    primaryStates: ['NY', 'PA'],
  },
  {
    id: 'capmark',
    name: 'Capital Markets Advisors (CapMark)',
    host: 'capmark.org',
    listingUrl: 'https://capmark.org/wp-json/wp/v2/media?search=POS',
    feedKind: 'wp-media-json',
    primaryStates: ['NY', 'NJ', 'CT'],
  },
  {
    id: 'munistat',
    name: 'Munistat Services',
    host: 'munistat.com',
    listingUrl: 'https://munistat.com/wp-json/wp/v2/media',
    feedKind: 'wp-media-json',
    primaryStates: ['NY'],
  },
  {
    id: 'ehlers',
    name: 'Ehlers Public Finance Advisors',
    host: 'www.ehlers-inc.com',
    listingUrl: 'https://www.ehlers-inc.com/bond-sales/',
    feedKind: 'html-listing',
    primaryStates: ['MN', 'WI', 'IL', 'CO', 'IA'],
  },
  {
    id: 'speer-financial',
    name: 'Speer Financial',
    host: 'www.speerfinancial.com',
    listingUrl: 'https://www.speerfinancial.com/bond-sales/',
    feedKind: 'html-listing',
    primaryStates: ['IL', 'IA', 'WI', 'IN', 'MO'],
  },
  {
    id: 'samco',
    name: 'SAMCO Capital Markets (PostOS)',
    host: 'samco.postos.com',
    listingUrl: 'https://samco.postos.com/',
    feedKind: 'html-listing',
    primaryStates: ['TX', 'OK', 'NM'],
  },
]);

export type BondDocumentListing = {
  readonly portalId: BondAdvisorPortalId;
  readonly title: string;
  readonly pdfUrl: string;
  readonly publishedDate: IsoDate | null;
  readonly issuerHint: string | null;
  readonly stateHint: string | null;
};

export type TermEndPrecision = 'day' | 'month' | 'year';

export type FreshnessBasis =
  'post_election_sale_date' | 'unexpired_term_end' | 'post_election_sale_and_unexpired_term';

/** One verified elected governing-board member extracted from a municipal bond OS/POS PDF. */
export type BondOfficialRosterRow = {
  readonly portalId: BondAdvisorPortalId | null;
  readonly issuerName: string;
  readonly state: string;
  readonly bodyName: string;
  readonly name: string;
  readonly first: string;
  readonly middle: string | null;
  readonly last: string;
  readonly role: string | null;
  readonly termEnd: IsoDate | null;
  readonly termEndPrecision: TermEndPrecision | null;
  readonly saleDate: IsoDate | null;
  readonly freshnessBasis: FreshnessBasis;
  readonly documentUrl: string | null;
};

export type BondRosterRejectionReason =
  | 'stale_pre_election_os'
  | 'pre_effective_service_window'
  | 'expired_term'
  | 'excluded_staff_role'
  | 'excluded_unconfirmed_voting_role'
  | 'excluded_organization'
  | 'vacant_placeholder'
  | 'invalid_name'
  | 'personal_data_detected';

export type BondBoardElectionMethod = 'elected' | 'appointed' | 'mixed' | 'unconfirmed';

export type BondBoardMetadata = {
  readonly boardYear: string | null;
  readonly explicitBoardSize: number | null;
  readonly annualElectionCount: number | null;
  readonly termYears: number | null;
  readonly electionMethod: BondBoardElectionMethod;
};

export type BondRosterCompletenessStatus = 'complete' | 'shortfall' | 'excess' | 'unknown_capacity';

export type BondRosterCompleteness = {
  readonly status: BondRosterCompletenessStatus;
  readonly explicitBoardSize: number | null;
  readonly observedCount: number;
  readonly shortfall: number;
};

export type BondServiceWindowStatus = 'current' | 'outgoing_pre_effective' | 'unverified';

export type BondRosterRejection = {
  readonly rawLine: string;
  readonly bodyName: string;
  readonly reason: BondRosterRejectionReason;
  readonly candidateName: string | null;
  readonly role: string | null;
};

export type ParseBondOsOptions = {
  /** Reference calendar date (`YYYY-MM-DD`) for checking `termEnd > today`. */
  readonly today: IsoDate;
  /** Governing body's most recent election date (`YYYY-MM-DD`), if known. */
  readonly lastElectionDate?: IsoDate | null;
  /** Explicit bond sale or Official Statement dated date (`YYYY-MM-DD`); extracted if omitted. */
  readonly saleDate?: IsoDate | null;
  /**
   * Optional statutory effective date (`YYYY-MM-DD`) for the newly elected class (for example
   * `2026-07-01` for NY school boards elected in May). When set and `saleDate < serviceEffectiveDate`,
   * rows without an explicit future `termEnd > today` are rejected as `pre_effective_service_window`
   * so May-to-June statements do not overwrite post-July service.
   */
  readonly serviceEffectiveDate?: IsoDate | null;
  /** Allow standalone `Secretary` rows when local evidence confirms voting board-member status. */
  readonly allowUnconfirmedSecretary?: boolean;
  /** Issuer / jurisdiction display name (e.g. "Smithtown Central School District"). */
  readonly issuerName: string;
  /** Two-letter state code (e.g. "NY", "WI", "IL"). */
  readonly state: string;
  /** Municipal advisor portal identifier, when fetched from a known portal. */
  readonly portalId?: BondAdvisorPortalId | null;
  /** Public HTTPS URL of the Official Statement PDF, if known. */
  readonly documentUrl?: string | null;
};

export type ParseBondOsResult = {
  readonly portalId: BondAdvisorPortalId | null;
  readonly issuerName: string;
  readonly state: string;
  readonly saleDate: IsoDate | null;
  readonly evidenceDate: IsoDate | null;
  readonly boardYear: string | null;
  readonly lastElectionDate: IsoDate | null;
  readonly serviceWindowStatus: BondServiceWindowStatus;
  readonly metadata: BondBoardMetadata;
  readonly completeness: BondRosterCompleteness;
  readonly records: readonly BondOfficialRosterRow[];
  readonly rejected: readonly BondRosterRejection[];
  readonly counts: {
    readonly accepted: number;
    readonly rejected: number;
    readonly staleRejected: number;
    readonly expiredTermRejected: number;
    readonly staffRejected: number;
    readonly piiLinesScrubbed: number;
  };
};

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const MONTH_MAP: Readonly<Record<string, number>> = Object.freeze({
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
});

const MONTH_NAME_RE =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan\\.?|Feb\\.?|Mar\\.?|Apr\\.?|Jun\\.?|Jul\\.?|Aug\\.?|Sept?\\.?|Oct\\.?|Nov\\.?|Dec\\.?)';

/** Governing body headings whose roster tables represent elected officials. */
const GOVERNING_BOARD_HEADING_RE =
  /^\s*(?:(?:20\d{2}\s*[-–—/]\s*(?:20)?\d{2}|20\d{2})\s+)?(?:(?:the\s+)?(?:board\s+of\s+(?:trustees|education|directors|fire\s+commissioners|commissioners|selectmen|supervisors|aldermen)|town\s+board|village\s+board(?:\s+of\s+trustees)?|school\s+board|city\s+council|town\s+council|common\s+council|village\s+trustees|fire\s+commissioners))(?:\s*(?:[-–—:]|members|officers|and\s+terms|\([^)]*\)|20\d{2}\s*[-–—/]\s*(?:20)?\d{2}|20\d{2}))*\s*$/iu;

const BOARD_YEAR_LINE_RE = /^\s*\(?\s*(20\d{2}(?:\s*[-–—/]\s*(?:20)?\d{2})?)\s*\)?\s*$/u;
const BOARD_YEAR_INLINE_RE = /\b(20\d{2}\s*[-–—/]\s*(?:20)?\d{2}|20\d{2})\b/u;

/** Headings that terminate a governing-board roster section (staff, consultants, or next chapter). */
const STOP_SECTION_HEADING_RE =
  /^\s*(?:(?:district\s+|school\s+|village\s+|town\s+|city\s+)?(?:administration|administrative\s+officials?|management|key\s+personnel|executive\s+officers?|appointed\s+officials?|other\s+officials?|district\s+officials?|school\s+district\s+officials?|professionals?|consultants?)|bond\s+counsel|special\s+counsel|general\s+counsel|municipal\s+advisor|financial\s+advisor|fiscal\s+advisor|independent\s+auditors?|auditors?|underwriter|paying\s+agent|depository|table\s+of\s+contents|summary\s+of\s+(?:the\s+)?offering|the\s+bonds|the\s+notes|security\s+and\s+source|introduction|purpose\s+of\s+issue)\b/iu;

/** Table column header patterns indicating Name / Office / Term Expires columns. */
const TABLE_HEADER_RE =
  /\b(?:term\s+(?:expires?|ends?|expiration)|expiration\s+of\s+term|current\s+term|name)\b/iu;

/** Administrative staff, appointed clerks, and bond-deal professionals to reject. */
const EXCLUDED_STAFF_ROLE_RE =
  /\b(?:superintendent|asst\.?\s+supt|assistant\s+superintendent|deputy\s+superintendent|associate\s+superintendent|business\s+manager|business\s+administrator|school\s+business\s+official|chief\s+financial\s+officer|cfo|finance\s+director|director\s+of\s+finance|bond\s+counsel|special\s+counsel|general\s+counsel|legal\s+counsel|school\s+attorney|district\s+attorney|town\s+attorney|village\s+attorney|city\s+attorney|solicitor|municipal\s+advisor|financial\s+advisor|fiscal\s+advisor|underwriter|independent\s+auditor|auditor|district\s+clerk|board\s+clerk|deputy\s+clerk|clerk[\s-]staff|clerk\s+to\s+the\s+board|secretary\s+to\s+the\s+board|recording\s+secretary|administrative\s+assistant|executive\s+director|district\s+manager|village\s+administrator|town\s+administrator|city\s+administrator|village\s+manager|town\s+manager|city\s+manager|treasurer[\s-]staff|district\s+treasurer|school\s+treasurer|engineer|architect|paying\s+agent|registrar|escrow\s+agent|principal|fire\s+chief|assistant\s+chief|student\s+(?:representative|member|liaison|ex[- ]?officio)|ex[- ]?officio)\b/iu;

/** Standalone secretary roles whose voting status must be confirmed before admission. */
const UNCONFIRMED_SECRETARY_ROLE_RE = /^(?:(?:board|district|school)\s+)?secretary$/iu;

/** Elected governing-board roles recognized in OS tables. */
const ELECTED_ROLE_RE =
  /\b(?:(?:first|second|1st|2nd)\s+vice[\s-]president|president|vice[\s-]president|vice\s+chair(?:man|woman|person)?|chair(?:man|woman|person)?|mayor|deputy\s+mayor|supervisor|deputy\s+supervisor|council(?:man|woman|member|person)|trustee|board\s+member|member|director|fire\s+commissioner|commissioner|alder(?:man|woman|person)|select(?:man|woman|person)|secretary|treasurer|clerk)\b/iu;

/** Exact standalone role tokens (for multi-column projection and stacked title pairing). */
const BARE_ROLE_ONLY_RE =
  /^(?:(?:(?:first|second|1st|2nd|deputy|assistant|asst\.?|board|village|town|city|school|district|fire)\s+){0,2}(?:president|vice[\s-]president|chair(?:man|woman|person)?|vice[\s-]chair(?:man|woman|person)?|mayor|supervisor|council(?:man|woman|member|person)|trustee|member|director|commissioner|alder(?:man|woman|person)|select(?:man|woman|person)|secretary|treasurer|clerk|superintendent|administrator|manager|business\s+manager|business\s+administrator|counsel|attorney|auditor|advisor|underwriter|engineer|architect|chief|registrar|officers?))(?:\s*(?:\/|&|and)\s*(?:secretary|treasurer|clerk|trustee|member))?$/iu;

const DOTTED_LEADER_RE = /(?:\.{3,}|(?:\.\s){3,}\.?)/gu;

const NON_NAME_FILLER_WORDS_RE =
  /\b(?:the|and|for|with|from|that|this|will|shall|elected|appointed|members|trustees|board|education|terms?|years?|residency|district|school|county|state|voters|annual|meeting|overlapping|staggered|official|statement|preliminary|notes?|bonds?|section|page)\b/iu;

/** Law-firm / corporate / advisory organization tokens rejected even without standard corp suffixes. */
const PROFESSIONAL_FIRM_RE =
  /\b(?:llp|pllc|p\.?c\.?|p\.?a\.?|esq\.?|attorneys?\s+at\s+law|advisors?|associates|partners|securities|capital\s+markets|financial\s+services|cpa|cpas)\b/iu;

const VACANCY_RE =
  /^(?:vacant|vacancy|open\s+seat|open|tbd|to\s+be\s+(?:appointed|determined|filled)|n\/a|none|—|-+)$/iu;

const PERSON_NAME_RE = /^[\p{L}][\p{L}\p{M}'’.,\- ]{1,100}[\p{L}.]$/u;

const INLINE_EMAIL_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/giu;
const INLINE_PHONE_RE =
  /(?:\b(?:tel|telephone|phone|fax|cell|office)\s*[:.]?\s*)?(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b(?:\s*(?:ext\.?|x)\s*\d{1,5})?/giu;
const INLINE_URL_RE = /\b(?:https?:\/\/|www\.)\S+/giu;
const INLINE_PO_BOX_RE =
  /\bp\.?\s*o\.?\s*box\s+\d+(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
const INLINE_STREET_RE =
  /\b\d{1,6} (?:[NSEW]\.? |(?:north|south|east|west) )?(?:(?:[A-Za-z'.-]+|\d+(?:st|nd|rd|th)) ){1,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?(?:,?\s*(?:suite|ste\.?|apt\.?|unit|#)\s*[A-Za-z0-9-]+)?(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function formatIsoDate(year: number, month: number, day: number): IsoDate | null {
  if (year < 1980 || year > 2100 || month < 1 || month > 12) {
    return null;
  }
  if (day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function isValidIsoDate(date: string): boolean {
  const match = ISO_DATE_RE.exec(date.trim());
  if (match === null) return false;
  return formatIsoDate(Number(match[1]), Number(match[2]), Number(match[3])) !== null;
}

function monthNum(token: string): number | null {
  return MONTH_MAP[token.toLowerCase().replace(/\.$/, '')] ?? null;
}

/** Strips personal contact data (email, phone, fax, street address, PO box, URLs) in memory. */
export function stripBondContactPii(raw: string): {
  readonly cleaned: string;
  readonly stripped: boolean;
} {
  let text = raw;
  text = text.replace(INLINE_EMAIL_RE, ' ');
  text = text.replace(INLINE_URL_RE, ' ');
  text = text.replace(INLINE_PO_BOX_RE, ' ');
  text = text.replace(INLINE_STREET_RE, ' ');
  text = text.replace(INLINE_PHONE_RE, ' ');
  const stripped = text !== raw;
  const cleaned = text.replace(/\s{2,}/gu, (m) => (m.includes('\t') ? '\t' : '  ')).trim();
  return { cleaned, stripped };
}

type ParsedTermEnd = {
  readonly isoDate: IsoDate;
  readonly precision: TermEndPrecision;
  readonly year: number;
  readonly rawText: string;
};

/** Parses flexible municipal OS term-expiration dates (`June 30, 2028`, `6/30/2028`, `April 2027`, `2028`). */
export function parseBondTermEnd(raw: string): ParsedTermEnd | null {
  const text = raw.trim();
  if (text === '') return null;

  // ISO YYYY-MM-DD
  const iso = /\b((?:19|20|21)\d{2})-(\d{2})-(\d{2})\b/.exec(text);
  if (iso !== null) {
    const year = Number(iso[1]);
    const date = formatIsoDate(year, Number(iso[2]), Number(iso[3]));
    if (date !== null) {
      return { isoDate: date, precision: 'day', year, rawText: iso[0] };
    }
  }

  // US MM/DD/YYYY or MM/DD/YY
  const us = /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/.exec(text);
  if (us !== null) {
    const rawYear = Number(us[3]);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;
    const date = formatIsoDate(year, Number(us[1]), Number(us[2]));
    if (date !== null) {
      return { isoDate: date, precision: 'day', year, rawText: us[0] };
    }
  }

  // Month Day, Year
  const mdy = new RegExp(
    `\\b(${MONTH_NAME_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+((?:19|20|21)\\d{2})\\b`,
    'iu',
  ).exec(text);
  if (mdy !== null) {
    const month = monthNum(mdy[1] ?? '');
    const year = Number(mdy[3]);
    if (month !== null) {
      const date = formatIsoDate(year, month, Number(mdy[2]));
      if (date !== null) {
        return { isoDate: date, precision: 'day', year, rawText: mdy[0] };
      }
    }
  }

  // Month Year (e.g. "April 2027", "June, 2028", "Dec. 2027")
  const my = new RegExp(`\\b(${MONTH_NAME_RE}),?\\s+((?:19|20|21)\\d{2})\\b`, 'iu').exec(text);
  if (my !== null) {
    const month = monthNum(my[1] ?? '');
    const year = Number(my[2]);
    if (month !== null) {
      const date = formatIsoDate(year, month, daysInMonth(year, month));
      if (date !== null) {
        return { isoDate: date, precision: 'month', year, rawText: my[0] };
      }
    }
  }

  // Bare 4-digit year (e.g. "2028" or "2024-2028" -> take end year)
  const yearRange = /\b(?:19|20)\d{2}\s*[-–—]\s*((?:20|21)\d{2})\b/.exec(text);
  if (yearRange !== null) {
    const year = Number(yearRange[1]);
    const date = formatIsoDate(year, 12, 31);
    if (date !== null) {
      return { isoDate: date, precision: 'year', year, rawText: yearRange[0] };
    }
  }

  const bareYear = /^\s*(?:term\s+(?:expires?|ends?)\s*:?\s*)?((?:19|20|21)\d{2})\s*$/iu.exec(text);
  if (bareYear !== null) {
    const year = Number(bareYear[1]);
    const date = formatIsoDate(year, 12, 31);
    if (date !== null) {
      return { isoDate: date, precision: 'year', year, rawText: bareYear[1] ?? text };
    }
  }

  return null;
}

/** Extracts an Official Statement sale or dated date from cover/header text. */
export function extractSaleDateFromOsText(text: string): IsoDate | null {
  const head = text.slice(0, 4000);
  const patterns = [
    new RegExp(
      `\\b(?:sale\\s+date|date\\s+of\\s+sale|dated(?:\\s+as\\s+of)?|official\\s+statement\\s+dated)\\s*:?\\s*(${MONTH_NAME_RE}\\s+\\d{1,2},?\\s+(?:19|20|21)\\d{2}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}/(?:19|20|21)\\d{2})`,
      'iu',
    ),
  ];
  for (const re of patterns) {
    const match = re.exec(head);
    if (match?.[1] !== undefined) {
      const parsed = parseBondTermEnd(match[1]);
      if (parsed !== null && parsed.precision === 'day') {
        return parsed.isoDate;
      }
    }
  }
  return null;
}

/** Finds a portal record by id. */
export function getBondAdvisorPortal(portalId: BondAdvisorPortalId): BondAdvisorPortal {
  const portal = BOND_ADVISOR_PORTALS.find((entry) => entry.id === portalId);
  if (portal === undefined) {
    throw new Error(`Unknown bond advisor portal: ${portalId}`);
  }
  return portal;
}

/** Builds a public WordPress REST media API URL for CapMark or Munistat. */
export function buildWordPressMediaUrl(
  portalId: 'capmark' | 'munistat',
  options: { readonly search?: string; readonly page?: number; readonly perPage?: number } = {},
): string {
  const portal = getBondAdvisorPortal(portalId);
  const url = new URL(`https://${portal.host}/wp-json/wp/v2/media`);
  const search = options.search ?? (portalId === 'capmark' ? 'POS' : undefined);
  if (search !== undefined && search.trim() !== '') {
    url.searchParams.set('search', search.trim());
  }
  if (options.page !== undefined) {
    url.searchParams.set('page', String(options.page));
  }
  if (options.perPage !== undefined) {
    url.searchParams.set('per_page', String(options.perPage));
  }
  return url.toString();
}

const WpMediaItemSchema = z.object({
  source_url: z.string(),
  mime_type: z.string().optional(),
  date: z.string().optional(),
  date_gmt: z.string().optional(),
  title: z.object({ rendered: z.string() }).optional(),
});

function isAllowedPortalHttpsUrl(rawUrl: string, expectedHost: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') {
    return null;
  }
  const normalizedHost = parsed.hostname.toLowerCase();
  const normalizedExpected = expectedHost.toLowerCase().replace(/^www\./, '');
  if (normalizedHost !== normalizedExpected && !normalizedHost.endsWith(`.${normalizedExpected}`)) {
    return null;
  }
  return parsed.toString();
}

function extractIsoDatePrefix(raw: string | undefined): IsoDate | null {
  if (raw === undefined) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
  if (match?.[1] === undefined) return null;
  return isValidIsoDate(match[1]) ? match[1] : null;
}

function extractStateHintFromTitle(
  title: string,
  fallbackStates: readonly string[],
): string | null {
  const match = /,\s*([A-Z]{2})\b/.exec(title);
  if (match?.[1] !== undefined) {
    return match[1];
  }
  return fallbackStates.length === 1 ? (fallbackStates[0] ?? null) : null;
}

/** Parses public WordPress `/wp-json/wp/v2/media` responses from CapMark and Munistat. */
export function parseWordPressMediaListing(
  portalId: 'capmark' | 'munistat',
  json: unknown,
): readonly BondDocumentListing[] {
  if (!Array.isArray(json)) {
    return [];
  }
  const portal = getBondAdvisorPortal(portalId);
  const listings: BondDocumentListing[] = [];

  for (const item of json) {
    const parsed = WpMediaItemSchema.safeParse(item);
    if (!parsed.success) {
      continue;
    }
    const {
      source_url: sourceUrl,
      mime_type: mimeType,
      date_gmt: dateGmt,
      date,
      title,
    } = parsed.data;
    const isPdf = mimeType === 'application/pdf' || /\.pdf(?:$|\?)/iu.test(sourceUrl);
    if (!isPdf) {
      continue;
    }
    const safeUrl = isAllowedPortalHttpsUrl(sourceUrl, portal.host);
    if (safeUrl === null) {
      continue;
    }
    const renderedTitle = (title?.rendered ?? '')
      .replace(/<[^>]+>/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    const effectiveTitle =
      renderedTitle !== '' ? renderedTitle : (safeUrl.split('/').pop() ?? 'OS');
    listings.push({
      portalId,
      title: effectiveTitle,
      pdfUrl: safeUrl,
      publishedDate: extractIsoDatePrefix(dateGmt) ?? extractIsoDatePrefix(date),
      issuerHint:
        effectiveTitle
          .replace(
            /\b(?:POS|OS|Official\s+Statement|Preliminary\s+Official\s+Statement|BAN|Bond|Note)\b/giu,
            ' ',
          )
          .replace(/\s+/gu, ' ')
          .trim() || null,
      stateHint: extractStateHintFromTitle(effectiveTitle, portal.primaryStates),
    });
  }

  return listings;
}

/** Parses public HTML bond-sale/OS listing pages (Fiscal Advisors, Ehlers, Speer Financial, SAMCO). */
export function parseHtmlBondListings(
  portalId: Exclude<BondAdvisorPortalId, 'capmark' | 'munistat'>,
  html: string,
  baseUrl?: string,
): readonly BondDocumentListing[] {
  const portal = getBondAdvisorPortal(portalId);
  const effectiveBase = baseUrl ?? portal.listingUrl;
  const $ = load(html);
  const listings: BondDocumentListing[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (href === undefined || href === '') {
      return;
    }
    let resolved: string;
    try {
      resolved = new URL(href, effectiveBase).toString();
    } catch {
      return;
    }
    const safeUrl = isAllowedPortalHttpsUrl(resolved, portal.host);
    if (safeUrl === null || seen.has(safeUrl)) {
      return;
    }
    const linkText = $(el).text().replace(/\s+/gu, ' ').trim();
    const rowContext = $(el).closest('tr, li, article, div').text().replace(/\s+/gu, ' ').trim();
    const looksLikeOs =
      /\.pdf(?:$|\?)/iu.test(safeUrl) ||
      /\b(?:POS|OS|Official\s+Statement|Preliminary)\b/iu.test(linkText);
    if (!looksLikeOs) {
      return;
    }
    seen.add(safeUrl);

    const parsedDate = parseBondTermEnd(rowContext);
    const title = linkText !== '' ? linkText : rowContext.slice(0, 120);
    listings.push({
      portalId,
      title,
      pdfUrl: safeUrl,
      publishedDate:
        parsedDate !== null && parsedDate.precision === 'day' ? parsedDate.isoDate : null,
      issuerHint:
        title
          .replace(
            /\b(?:POS|OS|Official\s+Statement|Preliminary\s+Official\s+Statement|PDF|Download)\b/giu,
            ' ',
          )
          .replace(/\s+/gu, ' ')
          .trim() || null,
      stateHint: extractStateHintFromTitle(rowContext, portal.primaryStates),
    });
  });

  return listings;
}

function normalizeBodyHeading(line: string): string {
  return line
    .replace(/\b20\d{2}\s*[-–—/]\s*(?:20)?\d{2}\b/gu, ' ')
    .replace(/\(\s*\)/gu, ' ')
    .replace(/\s*[:–—-]\s*$/u, '')
    .replace(/^\s*[:–—-]\s*/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function extractBoardYearFromHeading(line: string): string | null {
  const match = BOARD_YEAR_INLINE_RE.exec(line);
  if (match?.[1] === undefined) return null;
  return match[1].replace(/\s+/gu, '');
}

const NUMBER_WORD_MAP: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
});

function parseSmallCountToken(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const cleaned = raw.trim().toLowerCase();
  if (/^\d{1,2}$/u.test(cleaned)) {
    const num = Number(cleaned);
    return num >= 1 && num <= 25 ? num : null;
  }
  return NUMBER_WORD_MAP[cleaned] ?? null;
}

/**
 * Extracts explicit board capacity, annual contest allotment, term length (ignoring residency
 * requirements), board year, and election-method proof from Official Statement text.
 * Never infers election status from a heading alone.
 */
export function extractBondBoardMetadata(pdfText: string): BondBoardMetadata {
  const normalized = pdfText.replace(/\r\n?/gu, '\n');
  const lines = normalized.split('\n');
  let boardYear: string | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? '').trim();
    if (!GOVERNING_BOARD_HEADING_RE.test(trimmed)) continue;
    boardYear = extractBoardYearFromHeading(trimmed);
    if (boardYear === null && i > 0) {
      const prevYear = BOARD_YEAR_LINE_RE.exec((lines[i - 1] ?? '').trim());
      if (prevYear?.[1] !== undefined) boardYear = prevYear[1].replace(/\s+/gu, '');
    }
    if (boardYear === null && i + 1 < lines.length) {
      const nextYear = BOARD_YEAR_LINE_RE.exec((lines[i + 1] ?? '').trim());
      if (nextYear?.[1] !== undefined) boardYear = nextYear[1].replace(/\s+/gu, '');
    }
    break;
  }

  const compact = normalized.replace(/\s+/gu, ' ');
  const countToken =
    '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|\\d{1,2})';

  let explicitBoardSize: number | null = null;
  const sizePatterns = [
    new RegExp(
      `\\b(?:board\\s+of\\s+(?:education|trustees|directors|fire\\s+commissioners|commissioners)|school\\s+board|town\\s+board|village\\s+board)\\s+(?:consists?\\s+of|is\\s+composed\\s+of|comprises?|has|of)\\s+(${countToken})(?:\\s*\\(\\s*(\\d{1,2})\\s*\\))?\\s+(?:elected\\s+|voting\\s+)?(?:members?|trustees?|commissioners?|directors?)\\b`,
      'iu',
    ),
    new RegExp(
      `\\b(${countToken})(?:\\s*\\(\\s*(\\d{1,2})\\s*\\))?[-\\s]+member\\s+(?:board\\s+of\\s+(?:education|trustees|directors|fire\\s+commissioners|commissioners)|school\\s+board|town\\s+board|village\\s+board)\\b`,
      'iu',
    ),
    new RegExp(
      `\\bgoverned\\s+by\\s+(?:a\\s+)?(${countToken})(?:\\s*\\(\\s*(\\d{1,2})\\s*\\))?[-\\s]+(?:member\\s+)?(?:board\\s+of\\s+(?:education|trustees|directors|fire\\s+commissioners|commissioners)|school\\s+board)\\b`,
      'iu',
    ),
  ];
  for (const re of sizePatterns) {
    const match = re.exec(compact);
    if (match !== null) {
      const candidate = parseSmallCountToken(match[2] ?? match[1]);
      if (candidate !== null && candidate >= 3) {
        explicitBoardSize = candidate;
        break;
      }
    }
  }

  let annualElectionCount: number | null = null;
  const annualPatterns = [
    new RegExp(
      `\\b(${countToken})(?:\\s*\\(\\s*(\\d{1,2})\\s*\\))?\\s+(?:members?\\s+|trustees?\\s+|seats?\\s+)?(?:are\\s+)?elected\\s+(?:annually|each\\s+year)\\b`,
      'iu',
    ),
    new RegExp(
      `\\belection\\s+of\\s+(${countToken})(?:\\s*\\(\\s*(\\d{1,2})\\s*\\))?\\s+(?:members?|trustees?)\\s+(?:annually|each\\s+year)\\b`,
      'iu',
    ),
  ];
  for (const re of annualPatterns) {
    const match = re.exec(compact);
    if (match !== null) {
      annualElectionCount = parseSmallCountToken(match[2] ?? match[1]);
      if (annualElectionCount !== null) break;
    }
  }

  let termYears: number | null = null;
  const termClauses = compact.match(/[^.;!?]+/gu) ?? [];
  const termPatterns = [
    new RegExp(
      `\\b(?:serve|served|serving|elected|appointed)\\s+(?:for\\s+)?(?:overlapping\\s+|staggered\\s+)?(${countToken})(?:\\s*\\(\\s*(\\d{1,2})\\s*\\))?[-\\s]+year\\s+(?:overlapping\\s+|staggered\\s+)?terms?\\b`,
      'iu',
    ),
    new RegExp(
      `\\b(${countToken})(?:\\s*\\(\\s*(\\d{1,2})\\s*\\))?[-\\s]+year\\s+(?:overlapping|staggered)\\s+terms?\\b`,
      'iu',
    ),
    new RegExp(
      `\\bterms?\\s+of\\s+(?:office\\s+(?:are|is)\\s+)?(${countToken})(?:\\s*\\(\\s*(\\d{1,2})\\s*\\))?\\s+years?\\b`,
      'iu',
    ),
  ];
  for (const clause of termClauses) {
    if (/\bresiden(?:t|cy)\b/iu.test(clause) && !/\bterms?\b/iu.test(clause)) {
      continue;
    }
    const strippedClause = clause.replace(
      /\b(?:one|two|three|1|2|3)[-\s]+year\s+residen(?:t|cy)\b/giu,
      ' ',
    );
    for (const re of termPatterns) {
      const match = re.exec(strippedClause);
      if (match !== null) {
        const years = parseSmallCountToken(match[2] ?? match[1]);
        if (years !== null && years >= 1 && years <= 10) {
          termYears = years;
          break;
        }
      }
    }
    if (termYears !== null) break;
  }

  const hasElectedLang =
    /\b(?:elected\s+by\s+(?:the\s+)?(?:qualified\s+)?(?:voters|electors|residents)|elected\s+(?:at[- ]large|annually|each\s+year|at\s+the\s+annual\s+(?:district\s+)?(?:meeting|election)|by\s+district\s+voters)|popularly\s+elected)\b/iu.test(
      compact,
    );
  const hasAppointedBoardLang =
    /\b(?:board\s+of\s+(?:education|trustees|directors)\s+(?:is|are)\s+appointed|members?\s+(?:of\s+the\s+board\s+)?are\s+appointed\s+by\s+(?:the\s+)?(?:mayor|governor|city\s+council|county))\b/iu.test(
      compact,
    );
  const electionMethod: BondBoardElectionMethod =
    hasElectedLang && hasAppointedBoardLang
      ? 'mixed'
      : hasElectedLang
        ? 'elected'
        : hasAppointedBoardLang
          ? 'appointed'
          : 'unconfirmed';

  return {
    boardYear,
    explicitBoardSize,
    annualElectionCount,
    termYears,
    electionMethod,
  };
}

function looksLikeValidPersonName(candidate: string): boolean {
  const cleaned = candidate.replace(/\s+/gu, ' ').trim();
  if (cleaned.length < 4 || cleaned.length > 100) {
    return false;
  }
  if (!PERSON_NAME_RE.test(cleaned)) {
    return false;
  }
  if (/\d/.test(cleaned) || looksPersonal(cleaned)) {
    return false;
  }
  const parts = cleaned.split(/\s+/u).filter((tok) => tok !== '');
  if (parts.length < 2) {
    return false;
  }
  const firstToken = (parts[0] ?? '').replace(/\.$/, '');
  const lastToken = (parts[parts.length - 1] ?? '').replace(/\.$/, '');
  if (firstToken.length < 2 && parts.length === 2) {
    return false;
  }
  if (lastToken.length < 2) {
    return false;
  }
  return true;
}

function isOrganizationOrFirm(text: string): boolean {
  return hasOrganisationWord(text) || PROFESSIONAL_FIRM_RE.test(text);
}

function isExcludedStaffRole(role: string | null, rawLine: string): boolean {
  if (role !== null && EXCLUDED_STAFF_ROLE_RE.test(role)) {
    return true;
  }
  return EXCLUDED_STAFF_ROLE_RE.test(rawLine);
}

type ColumnOrder = 'name_first' | 'role_first';

type ParsedCandidateRow = {
  readonly name: string;
  readonly role: string | null;
  readonly termEnd: ParsedTermEnd | null;
};

function isBareBoardRole(token: string): boolean {
  const cleaned = token
    .replace(/^[-–—:•·]+\s*/u, '')
    .replace(/\s*[-–—:•·]+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || cleaned.length > 60) return false;
  return BARE_ROLE_ONLY_RE.test(cleaned);
}

function isBareDateOrNa(token: string): boolean {
  const cleaned = token.trim();
  if (cleaned === '') return true;
  if (/^(?:n\/a|none|indefinite|ongoing|tbd|—|-+)$/iu.test(cleaned)) return true;
  return parseBondTermEnd(cleaned) !== null;
}

function looksLikeStandaloneTrusteeName(raw: string): boolean {
  const candidate = cleanNameToken(raw);
  if (!looksLikeValidPersonName(candidate)) return false;
  if (isBareBoardRole(candidate) || isOrganizationOrFirm(candidate)) return false;
  if (NON_NAME_FILLER_WORDS_RE.test(candidate)) return false;
  const parts = candidate.split(/\s+/u).filter((tok) => tok !== '');
  if (parts.length < 2 || parts.length > 5) return false;
  return true;
}

function looksLikeProjectedTrusteeCell(cell: string): boolean {
  const trimmed = cell.trim();
  if (trimmed === '' || isBareBoardRole(trimmed) || isBareDateOrNa(trimmed)) return false;
  if (VACANCY_RE.test(trimmed)) return true;
  if (looksLikeStandaloneTrusteeName(trimmed)) return true;
  const commaSep = /^(.+),\s*([^,]+)$/u.exec(trimmed);
  if (commaSep !== null) {
    const left = (commaSep[1] ?? '').trim();
    const right = (commaSep[2] ?? '').trim();
    if (looksLikeStandaloneTrusteeName(left) && isBareBoardRole(right)) return true;
    if (isBareBoardRole(left) && looksLikeStandaloneTrusteeName(right)) return true;
  }
  const sep = /^(.+?)\s*(?:[-–—:])\s*(.+)$/u.exec(trimmed);
  if (sep !== null) {
    const left = (sep[1] ?? '').trim();
    const right = (sep[2] ?? '').trim();
    if (looksLikeStandaloneTrusteeName(left) && isBareBoardRole(right)) return true;
    if (isBareBoardRole(left) && looksLikeStandaloneTrusteeName(right)) return true;
  }
  return false;
}

function normalizeProjectedCellText(raw: string): string {
  return raw
    .replace(DOTTED_LEADER_RE, '\t')
    .replace(/,\s*[-–—]+\s*/gu, ', ')
    .replace(/\s*[-–—]+\s*,\s*/gu, ', ')
    .trim();
}

/**
 * Projects multi-column Official Statement board tables (paired names across 2-3 columns,
 * stacked role rows above paired name rows, dotted-leader lines, and standalone role lines
 * paired with an adjacent member name) into one normalized line per trustee cell.
 */
export function projectBondBoardLines(blockLines: readonly string[]): readonly string[] {
  const projected: string[] = [];
  let pendingColumnRoles: readonly string[] | null = null;
  let pendingSingleRole: string | null = null;

  for (const rawLine of blockLines) {
    const normalizedLine = normalizeProjectedCellText(rawLine);
    if (normalizedLine === '') {
      pendingColumnRoles = null;
      pendingSingleRole = null;
      continue;
    }

    if (
      BOARD_YEAR_LINE_RE.test(normalizedLine) ||
      isTableHeaderLine(normalizedLine) ||
      /^(?:\*+|†|‡|note\s*:|source\s*:|page\s+\d+)/iu.test(normalizedLine)
    ) {
      pendingColumnRoles = null;
      pendingSingleRole = null;
      projected.push(normalizedLine);
      continue;
    }

    const cols = normalizedLine
      .split(/\t+|\s*\|\s*|\s{2,}/u)
      .map((c) => c.trim())
      .filter((c) => c !== '');

    if (
      cols.length >= 2 &&
      cols.every((col) => isBareBoardRole(col)) &&
      !isTableHeaderLine(normalizedLine)
    ) {
      pendingColumnRoles = cols;
      pendingSingleRole = null;
      continue;
    }

    const firstCol = cols[0];
    if (cols.length === 1 && firstCol !== undefined && isBareBoardRole(firstCol)) {
      if (
        projected.length > 0 &&
        pendingSingleRole === null &&
        looksLikeStandaloneTrusteeName(projected[projected.length - 1] ?? '')
      ) {
        const prevName = projected.pop() ?? '';
        projected.push(`${prevName}\t${firstCol}`);
      } else {
        pendingSingleRole = firstCol;
      }
      pendingColumnRoles = null;
      continue;
    }

    if (
      pendingColumnRoles !== null &&
      cols.length >= 1 &&
      cols.length <= pendingColumnRoles.length &&
      cols.every((col) => looksLikeProjectedTrusteeCell(col))
    ) {
      cols.forEach((col, idx) => {
        const role = pendingColumnRoles?.[idx];
        projected.push(role !== undefined ? `${col}\t${role}` : col);
      });
      pendingColumnRoles = null;
      continue;
    }
    pendingColumnRoles = null;

    if (
      pendingSingleRole !== null &&
      cols.length === 1 &&
      firstCol !== undefined &&
      looksLikeStandaloneTrusteeName(firstCol)
    ) {
      projected.push(`${firstCol}\t${pendingSingleRole}`);
      pendingSingleRole = null;
      continue;
    }
    pendingSingleRole = null;

    if (cols.length >= 4 && cols.length % 2 === 0) {
      const evenRoles = cols.filter((_, i) => i % 2 === 0).every((c) => isBareBoardRole(c));
      const oddRoles = cols.filter((_, i) => i % 2 === 1).every((c) => isBareBoardRole(c));
      const evenCells = cols
        .filter((_, i) => i % 2 === 0)
        .every((c) => looksLikeProjectedTrusteeCell(c));
      const oddCells = cols
        .filter((_, i) => i % 2 === 1)
        .every((c) => looksLikeProjectedTrusteeCell(c));

      if (evenCells && oddRoles) {
        for (let i = 0; i < cols.length; i += 2) {
          const left = cols[i];
          const right = cols[i + 1];
          if (left !== undefined && right !== undefined) {
            projected.push(`${left}\t${right}`);
          }
        }
        continue;
      }
      if (evenRoles && oddCells) {
        for (let i = 0; i < cols.length; i += 2) {
          const left = cols[i];
          const right = cols[i + 1];
          if (left !== undefined && right !== undefined) {
            projected.push(`${right}\t${left}`);
          }
        }
        continue;
      }
    }

    if (
      cols.length >= 2 &&
      cols.every((col) => looksLikeProjectedTrusteeCell(col)) &&
      cols.every((col) => !isBareBoardRole(col) && !isBareDateOrNa(col))
    ) {
      for (const col of cols) {
        projected.push(col);
      }
      continue;
    }

    projected.push(normalizedLine);
  }

  return projected;
}

function cleanNameToken(raw: string): string {
  return raw
    .replace(/^(?:Hon\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu, '')
    .replace(/[*,†‡]+$/gu, '')
    .replace(/[-–—:]+\s*$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function cleanRoleToken(raw: string): string | null {
  const cleaned = raw
    .replace(/^[,–—-]+\s*/u, '')
    .replace(/\s*[,–—-]+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return cleaned === '' ? null : cleaned;
}

function parseBoardTableRow(
  line: string,
  columnOrder: ColumnOrder,
  allowBareName = false,
): ParsedCandidateRow | null {
  const trimmed = normalizeProjectedCellText(line);
  if (trimmed === '' || trimmed.length < 4) {
    return null;
  }

  // Split multi-column lines separated by tabs, pipes, or 2+ spaces
  const columns = trimmed
    .split(/\t+|\s*\|\s*|\s{2,}/u)
    .map((col) => col.trim())
    .filter((col) => col !== '');

  if (columns.length >= 2) {
    let termEnd: ParsedTermEnd | null = null;
    const remaining = [...columns];

    // Check rightmost column for a term expiration date
    const lastCol = remaining[remaining.length - 1] ?? '';
    const parsedLast = parseBondTermEnd(lastCol);
    if (parsedLast !== null) {
      termEnd = parsedLast;
      remaining.pop();
    } else if (remaining.length >= 3) {
      // Sometimes a notes/years-of-service column sits to the right of Term Expires
      const secondLast = remaining[remaining.length - 2] ?? '';
      const parsedSecondLast = parseBondTermEnd(secondLast);
      if (parsedSecondLast !== null) {
        termEnd = parsedSecondLast;
        remaining.splice(remaining.length - 2, 1);
      }
    }

    if (remaining.length === 1) {
      const only = remaining[0] ?? '';
      const dashSplit = /^(.+?)\s*[-–—,]\s*(.+)$/u.exec(only);
      if (dashSplit !== null) {
        const left = dashSplit[1]?.trim() ?? '';
        const right = dashSplit[2]?.trim() ?? '';
        const leftIsRole = ELECTED_ROLE_RE.test(left) || EXCLUDED_STAFF_ROLE_RE.test(left);
        const rightIsRole = ELECTED_ROLE_RE.test(right) || EXCLUDED_STAFF_ROLE_RE.test(right);
        if (leftIsRole && !rightIsRole) {
          return { name: cleanNameToken(right), role: cleanRoleToken(left), termEnd };
        }
        return { name: cleanNameToken(left), role: cleanRoleToken(right), termEnd };
      }
      return { name: cleanNameToken(only), role: null, termEnd };
    }

    if (remaining.length >= 2) {
      const col0 = remaining[0] ?? '';
      const col1 = remaining[1] ?? '';
      const col0IsRole =
        (ELECTED_ROLE_RE.test(col0) || EXCLUDED_STAFF_ROLE_RE.test(col0)) &&
        !(ELECTED_ROLE_RE.test(col1) || EXCLUDED_STAFF_ROLE_RE.test(col1));
      const col1IsRole =
        (ELECTED_ROLE_RE.test(col1) || EXCLUDED_STAFF_ROLE_RE.test(col1)) &&
        !(ELECTED_ROLE_RE.test(col0) || EXCLUDED_STAFF_ROLE_RE.test(col0));

      if (col0IsRole || (!col1IsRole && columnOrder === 'role_first')) {
        return { name: cleanNameToken(col1), role: cleanRoleToken(col0), termEnd };
      }
      return { name: cleanNameToken(col0), role: cleanRoleToken(col1), termEnd };
    }
  }

  // Fallback for single-space inline entries:
  // e.g. "Jane Doe, President (Term Expires June 30, 2028)" or "President: Jane Doe - Term Ends 2027"
  const inlineTermMatch =
    /(?:\(?\s*(?:term\s+(?:expires?|ends?)|exp\.?|expires?)\s*:?\s*([^)]+)\)?)/iu.exec(trimmed);
  let termEnd: ParsedTermEnd | null = null;
  let head = trimmed;
  if (inlineTermMatch !== null) {
    const candidateDate = inlineTermMatch[1] ?? '';
    termEnd = parseBondTermEnd(candidateDate);
    head = trimmed
      .slice(0, inlineTermMatch.index)
      .replace(/[-–—,\s]+$/u, '')
      .trim();
  }

  const colonOrDash = /^([^:–—]+?)\s*(?::|\s[-–—]\s|\s*[–—]\s*)\s*(.+)$/u.exec(head);
  if (colonOrDash !== null) {
    const left = colonOrDash[1]?.trim() ?? '';
    const right = colonOrDash[2]?.trim() ?? '';
    const leftIsRole = ELECTED_ROLE_RE.test(left) || EXCLUDED_STAFF_ROLE_RE.test(left);
    const rightIsRole = ELECTED_ROLE_RE.test(right) || EXCLUDED_STAFF_ROLE_RE.test(right);
    if (leftIsRole && !rightIsRole) {
      return { name: cleanNameToken(right), role: cleanRoleToken(left), termEnd };
    }
    if (rightIsRole && !leftIsRole) {
      return { name: cleanNameToken(left), role: cleanRoleToken(right), termEnd };
    }
  }

  const commaSplit = /^(.+),\s*([^,]+)$/u.exec(head);
  if (commaSplit !== null) {
    const left = commaSplit[1]?.trim() ?? '';
    const right = commaSplit[2]?.trim() ?? '';
    if (ELECTED_ROLE_RE.test(right) || EXCLUDED_STAFF_ROLE_RE.test(right)) {
      return { name: cleanNameToken(left), role: cleanRoleToken(right), termEnd };
    }
  }

  if (allowBareName) {
    if (VACANCY_RE.test(head)) {
      return { name: head, role: null, termEnd };
    }
    if (looksLikeStandaloneTrusteeName(head)) {
      return { name: cleanNameToken(head), role: null, termEnd };
    }
  }

  return null;
}

function detectColumnOrder(headerLine: string): ColumnOrder {
  const lower = headerLine.toLowerCase();
  const nameIdx = lower.search(/\bname\b/);
  const roleIdx = lower.search(/\b(?:title|office|position|role)\b/);
  if (roleIdx !== -1 && (nameIdx === -1 || roleIdx < nameIdx)) {
    return 'role_first';
  }
  return 'name_first';
}

function isTableHeaderLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed === '') return false;
  if (
    TABLE_HEADER_RE.test(trimmed) &&
    /\b(?:name|title|office|position|member|term)\b/iu.test(trimmed)
  ) {
    return true;
  }
  return /^[-–—=_]{4,}$/u.test(trimmed);
}

function evaluateTermFreshness(termEnd: ParsedTermEnd, today: IsoDate): 'unexpired' | 'expired' {
  const todayYear = Number(today.slice(0, 4));
  if (termEnd.precision === 'year') {
    // Year-only terms are unambiguously unexpired only when the term year is strictly after today's year.
    return termEnd.year > todayYear ? 'unexpired' : 'expired';
  }
  return termEnd.isoDate > today ? 'unexpired' : 'expired';
}

/**
 * Parses elected governing-board rosters from a municipal bond Official Statement (OS/POS) PDF
 * text layer. Enforces mandatory freshness guards (`saleDate > lastElectionDate` OR explicit
 * `termEnd > today`), rejects administrative staff/counsel/advisors, and strips personal contact
 * data in memory.
 */
export function parseBondOfficialStatementRoster(
  pdfText: string,
  options: ParseBondOsOptions,
): ParseBondOsResult {
  if (!isValidIsoDate(options.today)) {
    throw new RangeError(`Invalid today ISO date: ${options.today}`);
  }
  const saleDate =
    options.saleDate !== undefined ? options.saleDate : extractSaleDateFromOsText(pdfText);
  if (saleDate !== null && !isValidIsoDate(saleDate)) {
    throw new RangeError(`Invalid saleDate ISO date: ${saleDate}`);
  }
  const lastElectionDate = options.lastElectionDate ?? null;
  if (lastElectionDate !== null && !isValidIsoDate(lastElectionDate)) {
    throw new RangeError(`Invalid lastElectionDate ISO date: ${lastElectionDate}`);
  }
  const serviceEffectiveDate = options.serviceEffectiveDate ?? null;
  if (serviceEffectiveDate !== null && !isValidIsoDate(serviceEffectiveDate)) {
    throw new RangeError(`Invalid serviceEffectiveDate ISO date: ${serviceEffectiveDate}`);
  }

  const state = options.state.trim().toUpperCase();
  const issuerName = stripBondContactPii(options.issuerName).cleaned;
  const portalId = options.portalId ?? null;
  const documentUrl = options.documentUrl ?? null;
  const allowUnconfirmedSecretary = options.allowUnconfirmedSecretary ?? false;
  const metadata = extractBondBoardMetadata(pdfText);

  const saleAfterLastElection =
    saleDate !== null && lastElectionDate !== null && saleDate > lastElectionDate;
  const inPreEffectiveServiceWindow =
    saleDate !== null && serviceEffectiveDate !== null && saleDate < serviceEffectiveDate;
  const serviceWindowStatus: BondServiceWindowStatus = inPreEffectiveServiceWindow
    ? 'outgoing_pre_effective'
    : saleAfterLastElection
      ? 'current'
      : 'unverified';

  const rawLines = pdfText.replace(/\r\n?/gu, '\n').split('\n');
  const records: BondOfficialRosterRow[] = [];
  const rejected: BondRosterRejection[] = [];
  const seenKeys = new Set<string>();

  // Partition lines into governing-board sections so 2D column projection runs cleanly per block.
  const sections: { readonly bodyName: string; readonly lines: string[] }[] = [];
  let activeSection: { readonly bodyName: string; readonly lines: string[] } | null = null;
  let blankRun = 0;

  for (const rawLine of rawLines) {
    const trimmedRaw = rawLine.trim();
    if (trimmedRaw === '') {
      blankRun += 1;
      if (blankRun >= 3) {
        activeSection = null;
      } else if (activeSection !== null) {
        activeSection.lines.push('');
      }
      continue;
    }
    blankRun = 0;

    if (GOVERNING_BOARD_HEADING_RE.test(trimmedRaw)) {
      activeSection = { bodyName: normalizeBodyHeading(trimmedRaw), lines: [] };
      sections.push(activeSection);
      continue;
    }

    if (activeSection === null) {
      continue;
    }

    if (STOP_SECTION_HEADING_RE.test(trimmedRaw)) {
      activeSection = null;
      continue;
    }

    activeSection.lines.push(rawLine);
  }

  let piiLinesScrubbed = 0;
  let staleRejected = 0;
  let expiredTermRejected = 0;
  let staffRejected = 0;

  for (const section of sections) {
    const currentBody = section.bodyName;
    let columnOrder: ColumnOrder = 'name_first';
    const projectedLines = projectBondBoardLines(section.lines);

    for (const rawLine of projectedLines) {
      const trimmedRaw = rawLine.trim();
      if (trimmedRaw === '' || BOARD_YEAR_LINE_RE.test(trimmedRaw)) {
        continue;
      }

      // Skip footnote lines such as "* Appointed to fill unexpired term."
      if (/^(?:\*+|†|‡|note\s*:|source\s*:|page\s+\d+)/iu.test(trimmedRaw)) {
        continue;
      }

      if (isTableHeaderLine(trimmedRaw)) {
        columnOrder = detectColumnOrder(trimmedRaw);
        continue;
      }

      const { cleaned: scrubbedLine, stripped } = stripBondContactPii(rawLine);
      if (stripped) {
        piiLinesScrubbed += 1;
      }
      if (scrubbedLine === '') {
        continue;
      }

      const parsed = parseBoardTableRow(scrubbedLine, columnOrder, true);
      if (parsed === null) {
        continue;
      }

      if (isExcludedStaffRole(parsed.role, scrubbedLine)) {
        staffRejected += 1;
        rejected.push({
          rawLine: scrubbedLine,
          bodyName: currentBody,
          reason: 'excluded_staff_role',
          candidateName: parsed.name,
          role: parsed.role,
        });
        continue;
      }

      if (
        !allowUnconfirmedSecretary &&
        parsed.role !== null &&
        UNCONFIRMED_SECRETARY_ROLE_RE.test(parsed.role)
      ) {
        staffRejected += 1;
        rejected.push({
          rawLine: scrubbedLine,
          bodyName: currentBody,
          reason: 'excluded_unconfirmed_voting_role',
          candidateName: parsed.name,
          role: parsed.role,
        });
        continue;
      }

      if (
        isOrganizationOrFirm(parsed.name) ||
        (parsed.role !== null && isOrganizationOrFirm(parsed.role))
      ) {
        staffRejected += 1;
        rejected.push({
          rawLine: scrubbedLine,
          bodyName: currentBody,
          reason: 'excluded_organization',
          candidateName: parsed.name,
          role: parsed.role,
        });
        continue;
      }

      if (VACANCY_RE.test(parsed.name)) {
        rejected.push({
          rawLine: scrubbedLine,
          bodyName: currentBody,
          reason: 'vacant_placeholder',
          candidateName: parsed.name,
          role: parsed.role,
        });
        continue;
      }

      if (looksPersonal(parsed.name) || (parsed.role !== null && looksPersonal(parsed.role))) {
        rejected.push({
          rawLine: scrubbedLine,
          bodyName: currentBody,
          reason: 'personal_data_detected',
          candidateName: null,
          role: null,
        });
        continue;
      }

      if (!looksLikeValidPersonName(parsed.name)) {
        rejected.push({
          rawLine: scrubbedLine,
          bodyName: currentBody,
          reason: 'invalid_name',
          candidateName: parsed.name,
          role: parsed.role,
        });
        continue;
      }

      // Mandatory freshness guard:
      // 1) If an explicit termEnd is present and already expired (<= today), reject as expired_term.
      // 2) If serviceEffectiveDate is set and saleDate precedes it, require an explicit future termEnd.
      // 3) Otherwise accept only when saleDate > lastElectionDate OR explicit termEnd > today.
      let freshnessBasis: FreshnessBasis | null = null;
      if (parsed.termEnd !== null) {
        const termState = evaluateTermFreshness(parsed.termEnd, options.today);
        if (termState === 'expired') {
          expiredTermRejected += 1;
          rejected.push({
            rawLine: scrubbedLine,
            bodyName: currentBody,
            reason: 'expired_term',
            candidateName: parsed.name,
            role: parsed.role,
          });
          continue;
        }
        freshnessBasis =
          saleAfterLastElection && !inPreEffectiveServiceWindow
            ? 'post_election_sale_and_unexpired_term'
            : 'unexpired_term_end';
      } else if (inPreEffectiveServiceWindow) {
        staleRejected += 1;
        rejected.push({
          rawLine: scrubbedLine,
          bodyName: currentBody,
          reason: 'pre_effective_service_window',
          candidateName: parsed.name,
          role: parsed.role,
        });
        continue;
      } else if (saleAfterLastElection) {
        freshnessBasis = 'post_election_sale_date';
      } else {
        staleRejected += 1;
        rejected.push({
          rawLine: scrubbedLine,
          bodyName: currentBody,
          reason: 'stale_pre_election_os',
          candidateName: parsed.name,
          role: parsed.role,
        });
        continue;
      }

      const nameParts = parseName(parsed.name, 'first_last');
      if (
        nameParts.first === null ||
        nameParts.first === '' ||
        nameParts.last === null ||
        nameParts.last === ''
      ) {
        rejected.push({
          rawLine: scrubbedLine,
          bodyName: currentBody,
          reason: 'invalid_name',
          candidateName: parsed.name,
          role: parsed.role,
        });
        continue;
      }

      const dedupeKey = `${currentBody.toLowerCase()}|${parsed.name.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) {
        continue;
      }
      seenKeys.add(dedupeKey);

      records.push({
        portalId,
        issuerName,
        state,
        bodyName: currentBody,
        name: parsed.name,
        first: nameParts.first,
        middle: nameParts.middle,
        last: nameParts.last,
        role: parsed.role,
        termEnd: parsed.termEnd?.isoDate ?? null,
        termEndPrecision: parsed.termEnd?.precision ?? null,
        saleDate,
        freshnessBasis,
        documentUrl,
      });
    }
  }

  const observedCount = records.length;
  const explicitBoardSize = metadata.explicitBoardSize;
  const completeness: BondRosterCompleteness =
    explicitBoardSize === null
      ? {
          status: 'unknown_capacity',
          explicitBoardSize: null,
          observedCount,
          shortfall: 0,
        }
      : observedCount === explicitBoardSize
        ? {
            status: 'complete',
            explicitBoardSize,
            observedCount,
            shortfall: 0,
          }
        : observedCount < explicitBoardSize
          ? {
              status: 'shortfall',
              explicitBoardSize,
              observedCount,
              shortfall: explicitBoardSize - observedCount,
            }
          : {
              status: 'excess',
              explicitBoardSize,
              observedCount,
              shortfall: 0,
            };

  return {
    portalId,
    issuerName,
    state,
    saleDate,
    evidenceDate: saleDate,
    boardYear: metadata.boardYear,
    lastElectionDate,
    serviceWindowStatus,
    metadata,
    completeness,
    records,
    rejected,
    counts: {
      accepted: records.length,
      rejected: rejected.length,
      staleRejected,
      expiredTermRejected,
      staffRejected,
      piiLinesScrubbed,
    },
  };
}
