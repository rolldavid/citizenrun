// High-signal statutory public-notice extractor for statewide public-notice portals.
// Targets only full-name statutory notice types (Notice of Non-Election, Certificate of Election,
// Official Canvass, Organizational Meeting, Revenue Neutral Rate roll-call, Oath of Office,
// Incumbent Directors) with strict full-name/surname-only rejection, county+state disambiguation,
// freshness enforcement (publishedDate >= lastElectionDate), and in-memory PII stripping.
import { hasOrganisationWord, looksPersonal, parseName } from '@citizenrun/shared';

export const SOURCE_IDS = ['statutory-notices'] as const;

/** Calendar date in ISO `YYYY-MM-DD` form. */
export type IsoDate = string;

export type StatutoryNoticePortalId =
  | 'utah-pmn'
  | 'sd-public-notices'
  | 'mo-public-notices'
  | 'ks-public-notices'
  | 'ne-public-notices'
  | 'il-public-notices'
  | 'mn-public-notices'
  | 'oh-public-notices'
  | 'wi-public-notices'
  | 'id-public-notices'
  | 'ny-public-notices'
  | 'pa-public-notices';

export type StatutoryNoticePortal = {
  readonly id: StatutoryNoticePortalId;
  readonly state: string;
  readonly host: string;
  readonly baseUrl: string;
  readonly name: string;
};

/** Statewide public-notice portals covered by the statutory notice extractor. */
export const STATUTORY_NOTICE_PORTALS: readonly StatutoryNoticePortal[] = Object.freeze([
  {
    id: 'utah-pmn',
    state: 'UT',
    host: 'www.utah.gov',
    baseUrl: 'https://www.utah.gov/pmn/',
    name: 'Utah Public Notice Website',
  },
  {
    id: 'sd-public-notices',
    state: 'SD',
    host: 'www.sdpublicnotices.com',
    baseUrl: 'https://www.sdpublicnotices.com/',
    name: 'South Dakota Public Notices',
  },
  {
    id: 'mo-public-notices',
    state: 'MO',
    host: 'www.mopublicnotices.com',
    baseUrl: 'https://www.mopublicnotices.com/',
    name: 'Missouri Public Notices',
  },
  {
    id: 'ks-public-notices',
    state: 'KS',
    host: 'www.kansaspublicnotices.com',
    baseUrl: 'https://www.kansaspublicnotices.com/',
    name: 'Kansas Public Notices',
  },
  {
    id: 'ne-public-notices',
    state: 'NE',
    host: 'www.nepublicnotices.com',
    baseUrl: 'https://www.nepublicnotices.com/',
    name: 'Nebraska Public Notices',
  },
  {
    id: 'il-public-notices',
    state: 'IL',
    host: 'www.publicnoticeillinois.com',
    baseUrl: 'https://www.publicnoticeillinois.com/',
    name: 'Public Notice Illinois',
  },
  {
    id: 'mn-public-notices',
    state: 'MN',
    host: 'www.mnpublicnotice.com',
    baseUrl: 'https://www.mnpublicnotice.com/',
    name: 'Minnesota Public Notice',
  },
  {
    id: 'oh-public-notices',
    state: 'OH',
    host: 'www.publicnoticesohio.com',
    baseUrl: 'https://www.publicnoticesohio.com/',
    name: 'Public Notices Ohio',
  },
  {
    id: 'wi-public-notices',
    state: 'WI',
    host: 'www.wisconsinpublicnotices.org',
    baseUrl: 'https://www.wisconsinpublicnotices.org/',
    name: 'Wisconsin Public Notices',
  },
  {
    id: 'id-public-notices',
    state: 'ID',
    host: 'www.idahopublicnotices.com',
    baseUrl: 'https://www.idahopublicnotices.com/',
    name: 'Idaho Public Notices',
  },
  {
    id: 'ny-public-notices',
    state: 'NY',
    host: 'www.newyorkpublicnotices.com',
    baseUrl: 'https://www.newyorkpublicnotices.com/',
    name: 'New York Public Notices',
  },
  {
    id: 'pa-public-notices',
    state: 'PA',
    host: 'www.publicnoticepa.com',
    baseUrl: 'https://www.publicnoticepa.com/',
    name: 'Public Notice Pennsylvania',
  },
]);

/** The seven high-signal full-name statutory notice types accepted by this extractor. */
export type HighSignalNoticeType =
  | 'non_election'
  | 'certificate_of_election'
  | 'official_canvass'
  | 'organizational_meeting'
  | 'revenue_neutral_rate'
  | 'oath_of_office'
  | 'incumbent_directors';

/** Input payload for one statutory public notice with portal metadata. */
export type StatutoryNoticeInput = {
  readonly portalId?: StatutoryNoticePortalId | null;
  readonly noticeId?: string | null;
  readonly url?: string | null;
  readonly title: string;
  readonly body: string;
  readonly entityName: string;
  readonly state: string | null | undefined;
  readonly county: string | null | undefined;
  readonly publishedDate: IsoDate | null | undefined;
};

export type ExtractStatutoryNoticeOptions = {
  /** Body's most recent election date (`YYYY-MM-DD`); enforces `publishedDate >= lastElectionDate`. */
  readonly lastElectionDate?: IsoDate | null;
  /**
   * Optional explicit set of known full candidate/incumbent names for this jurisdiction.
   * Surname-only roll-call tokens are rejected unless they match uniquely against this set.
   */
  readonly knownCandidates?: readonly string[];
};

export type NameResolutionMode = 'explicit_full_name' | 'known_candidate_join';
export type RollCallVotePosition = 'aye' | 'nay' | 'abstain' | 'absent';

/** One verified elected official record extracted from a high-signal statutory public notice. */
export type StatutoryNoticeOfficial = {
  readonly portalId: StatutoryNoticePortalId | null;
  readonly noticeType: HighSignalNoticeType;
  readonly state: string;
  readonly county: string;
  readonly countyKey: string;
  readonly jurisdictionScopeKey: string;
  readonly entityName: string;
  readonly office: string | null;
  readonly name: string;
  readonly first: string;
  readonly middle: string | null;
  readonly last: string;
  readonly nameResolution: NameResolutionMode;
  readonly publishedDate: IsoDate;
  readonly votePosition: RollCallVotePosition | null;
  readonly votesReceived: number | null;
  readonly sourceUrl: string | null;
};

export type NoticeRejectionReason =
  | 'low_signal_notice_type'
  | 'missing_county_state_disambiguation'
  | 'missing_published_date'
  | 'stale_before_last_election';

export type CandidateRejectionReason =
  | 'surname_only_rejected'
  | 'surname_only_ambiguous'
  | 'excluded_staff_or_notary'
  | 'excluded_organization'
  | 'defeated_candidate'
  | 'personal_data_detected'
  | 'invalid_name';

export type RejectedCandidateEntry = {
  readonly rawText: string;
  readonly reason: CandidateRejectionReason;
};

export type ExtractStatutoryNoticeResult = {
  readonly acceptedNotice: boolean;
  readonly noticeRejectionReason: NoticeRejectionReason | null;
  readonly noticeType: HighSignalNoticeType | null;
  readonly countyKey: string | null;
  readonly jurisdictionScopeKey: string | null;
  readonly records: readonly StatutoryNoticeOfficial[];
  readonly rejectedCandidates: readonly RejectedCandidateEntry[];
  readonly counts: {
    readonly accepted: number;
    readonly rejectedCandidates: number;
    readonly surnameOnlyRejected: number;
    readonly piiTokensStripped: number;
  };
};

const STATE_CODE_RE = /^[A-Z]{2}$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const HIGH_SIGNAL_PATTERNS: readonly {
  readonly type: HighSignalNoticeType;
  readonly pattern: RegExp;
}[] = [
  {
    type: 'non_election',
    pattern:
      /\b(?:notice\s+of\s+non[-\s]?election|certificate\s+of\s+non[-\s]?election|notice\s+of\s+no\s+election|notice\s+of\s+cancellation\s+of\s+election|election\s+cancel(?:l)?ed\s+.*deemed\s+elected|declared\s+elected\s+without\s+(?:an\s+)?election)\b/iu,
  },
  {
    type: 'certificate_of_election',
    pattern: /\b(?:certificate\s+of\s+election|certification\s+of\s+election)\b/iu,
  },
  {
    type: 'official_canvass',
    pattern:
      /\b(?:official\s+canvass|canvass\s+of\s+(?:the\s+)?(?:election|votes|returns)|abstract\s+of\s+votes|official\s+election\s+results|statement\s+of\s+votes\s+cast)\b/iu,
  },
  {
    type: 'revenue_neutral_rate',
    pattern: /\b(?:revenue\s+neutral\s+rate|\bRNR\b\s+(?:resolution|hearing|vote|roll\s+call))\b/iu,
  },
  {
    type: 'oath_of_office',
    pattern:
      /\b(?:oaths?\s+of\s+office|swearing[-\s]in\s+of\s+(?:elected\s+)?officials?|administered\s+the\s+oath\s+of\s+office)\b/iu,
  },
  {
    type: 'organizational_meeting',
    pattern:
      /\b(?:(?:annual\s+)?organizational\s+meeting|reorganization\s+meeting|organization\s+meeting\s+minutes)\b/iu,
  },
  {
    type: 'incumbent_directors',
    pattern:
      /\b(?:incumbent\s+(?:directors?|trustees?|board\s+members?|officers?|commissioners?)|current\s+board\s+of\s+(?:directors|trustees))\b/iu,
  },
];

const EXCLUDED_NON_ELECTED_ROLE_RE =
  /\b(?:superintendent|business\s+manager|notary\s+public|publisher|newspaper|editor|attorney|solicitor|bond\s+counsel|general\s+counsel|municipal\s+advisor|city\s+manager|village\s+administrator|town\s+administrator|district\s+manager|executive\s+director|deputy\s+clerk|district\s+clerk|board\s+clerk|recording\s+secretary|secretary\s+to\s+the\s+board|administrative\s+assistant|election\s+judge|poll\s+worker)\b/iu;

const HONORIFIC_OR_TITLE_PREFIX_RE =
  /^(?:(?:Hon\.?|Honorable|Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Mayor|Deputy\s+Mayor|Vice\s+Mayor|Council\s*member|Councilman|Councilwoman|Councilperson|Commissioner|County\s+Commissioner|Fire\s+Commissioner|Trustee|Village\s+Trustee|Town\s+Trustee|Director|Board\s+Member|Member|Supervisor|Alderman|Alderwoman|Alderperson|Selectman|Selectwoman|President|Vice\s+President|Chairman|Chairwoman|Chairperson|Chair|Vice\s+Chair(?:man|woman|person)?|Secretary|Treasurer|Clerk)\s+)+/iu;

const OFFICE_ROLE_RE =
  /\b(?:mayor|deputy\s+mayor|vice\s+mayor|president|vice[\s-]president|chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|trustee|commissioner|county\s+commissioner|council(?:member|man|woman|person)|city\s+council|town\s+council|board\s+of\s+(?:education|trustees|directors|commissioners|supervisors)|school\s+board|director|supervisor|alder(?:man|woman|person)|select(?:man|woman|person)|clerk|treasurer|assessor|auditor|sheriff|coroner|register\s+of\s+deeds|highway\s+commissioner|road\s+commissioner|ward\s+\d+|district\s+\d+|seat\s+\d+|position\s+\d+|zone\s+\d+|at[-\s]large)\b/iu;

const PERSON_NAME_RE = /^[\p{L}][\p{L}\p{M}'’.\- ]{1,98}[\p{L}.]$/u;
const SINGLE_SURNAME_TOKEN_RE = /^(?:[A-Z]\.\s+)?[\p{L}][\p{L}\p{M}'’-]{1,40}$/u;

const PII_RESIDING_AT_RE =
  /,?\s*\b(?:residing\s+at|address\s*:?|of|located\s+at)\s+\d{1,6}\s+[^,;\n]{3,80}(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
const PII_STREET_RE =
  /,?\s*\b\d{1,6} (?:[NSEW]\.? |(?:north|south|east|west) )?(?:(?:[A-Za-z'.-]+|\d+(?:st|nd|rd|th)) ){1,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?(?:,?\s*(?:suite|ste\.?|apt\.?|unit|#)\s*[A-Za-z0-9-]+)?(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
const PII_PO_BOX_RE =
  /,?\s*\bp\.?\s*o\.?\s*box\s+\d+(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
const PII_EMAIL_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/giu;
const PII_PHONE_RE =
  /(?:\b(?:tel|telephone|phone|fax|cell)\s*[:.]?\s*)?(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/giu;
const PII_URL_RE = /\b(?:https?:\/\/|www\.)\S+/giu;
const PII_CITY_STATE_ZIP_TAIL_RE = /,\s*[A-Z][a-zA-Z.\s]{1,35},\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/gu;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function isValidIsoDate(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE_RE.exec(value.trim());
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return (
    year >= 1980 &&
    year <= 2100 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month)
  );
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/** Normalizes a county display label (e.g. "Salt Lake County" -> "Salt Lake") and builds its key. */
export function normalizeCountyScope(
  state: string | null | undefined,
  county: string | null | undefined,
): { readonly state: string; readonly county: string; readonly countyKey: string } | null {
  const cleanState = (state ?? '').trim().toUpperCase();
  if (!STATE_CODE_RE.test(cleanState)) {
    return null;
  }
  const cleanCounty = (county ?? '')
    .replace(/\s+/gu, ' ')
    .replace(/\b(?:county|parish|borough)\s*$/iu, '')
    .trim();
  if (cleanCounty === '' || looksPersonal(cleanCounty)) {
    return null;
  }
  const countySlug = slugify(cleanCounty);
  if (countySlug === '') {
    return null;
  }
  return {
    state: cleanState,
    county: cleanCounty,
    countyKey: `${cleanState}:${countySlug}`,
  };
}

/** Finds a registered statewide public-notice portal by ID. */
export function getStatutoryNoticePortal(portalId: StatutoryNoticePortalId): StatutoryNoticePortal {
  const portal = STATUTORY_NOTICE_PORTALS.find((entry) => entry.id === portalId);
  if (portal === undefined) {
    throw new Error(`Unknown statutory notice portal: ${portalId}`);
  }
  return portal;
}

/** Matches a public notice URL back to its statewide portal definition, if recognized. */
export function findStatutoryNoticePortalByUrl(url: string): StatutoryNoticePortal | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  for (const portal of STATUTORY_NOTICE_PORTALS) {
    const portalHost = portal.host.toLowerCase().replace(/^www\./, '');
    if (host !== portalHost && !host.endsWith(`.${portalHost}`)) {
      continue;
    }
    if (portal.id === 'utah-pmn' && !parsed.pathname.toLowerCase().startsWith('/pmn')) {
      continue;
    }
    return portal;
  }
  return null;
}

/**
 * Classifies whether a notice belongs to one of the seven high-signal full-name statutory notice
 * types. Returns `null` for low-signal notices (bids, foreclosures, hearings, probate, etc.).
 */
export function classifyStatutoryNotice(title: string, body: string): HighSignalNoticeType | null {
  const combinedHeader = `${title}\n${body.slice(0, 1200)}`;
  for (const entry of HIGH_SIGNAL_PATTERNS) {
    if (entry.pattern.test(combinedHeader)) {
      return entry.type;
    }
  }
  return null;
}

/** Strips personal contact and residential address PII in memory before extraction. */
export function stripNoticePii(raw: string): {
  readonly cleaned: string;
  readonly strippedCount: number;
} {
  let text = raw;
  let strippedCount = 0;

  const patterns: readonly RegExp[] = [
    PII_EMAIL_RE,
    PII_URL_RE,
    PII_RESIDING_AT_RE,
    PII_PO_BOX_RE,
    PII_STREET_RE,
    PII_PHONE_RE,
    PII_CITY_STATE_ZIP_TAIL_RE,
  ];

  for (const pattern of patterns) {
    const re = new RegExp(pattern.source, pattern.flags);
    const matches = text.match(re);
    if (matches !== null) {
      strippedCount += matches.length;
      text = text.replace(re, ' ');
    }
  }

  // Collapse intra-line whitespace while preserving newlines for line/table parsing
  const cleaned = text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/gu, (m) => (m.includes('\t') ? '\t' : '  ')).trim())
    .join('\n')
    .trim();

  return { cleaned, strippedCount };
}

type KnownCandidateIndex = {
  readonly bySurname: ReadonlyMap<
    string,
    readonly { readonly full: string; readonly firstInitial: string }[]
  >;
};

function buildKnownCandidateIndex(
  knownCandidates: readonly string[] | undefined,
): KnownCandidateIndex {
  const map = new Map<string, { readonly full: string; readonly firstInitial: string }[]>();
  for (const rawName of knownCandidates ?? []) {
    const cleaned = rawName.replace(/\s+/gu, ' ').trim();
    if (cleaned === '' || looksPersonal(cleaned)) {
      continue;
    }
    const parts = parseName(cleaned, 'first_last');
    if (parts.first === null || parts.first === '' || parts.last === null || parts.last === '') {
      continue;
    }
    const surnameKey = parts.last.toLowerCase();
    const list = map.get(surnameKey) ?? [];
    if (!list.some((item) => item.full.toLowerCase() === cleaned.toLowerCase())) {
      list.push({ full: cleaned, firstInitial: parts.first.charAt(0).toLowerCase() });
      map.set(surnameKey, list);
    }
  }
  return { bySurname: map };
}

type ResolvedCandidateName =
  | { readonly ok: true; readonly name: string; readonly resolution: NameResolutionMode }
  | { readonly ok: false; readonly reason: CandidateRejectionReason };

function stripTitlePrefix(raw: string): string {
  return raw
    .replace(HONORIFIC_OR_TITLE_PREFIX_RE, '')
    .replace(/^[–—:,\-\s]+|[–—:,\-\s*†‡]+$/gu, '')
    .trim();
}

function isExplicitFullName(candidate: string): boolean {
  if (candidate.length < 4 || candidate.length > 100) {
    return false;
  }
  if (!PERSON_NAME_RE.test(candidate) || /\d/.test(candidate)) {
    return false;
  }
  const tokens = candidate.split(/\s+/u).filter((t) => t !== '');
  if (tokens.length < 2) {
    return false;
  }
  const firstClean = (tokens[0] ?? '').replace(/\.$/, '');
  const lastClean = (tokens[tokens.length - 1] ?? '').replace(/\.$/, '');
  if (lastClean.length < 2) {
    return false;
  }
  // Reject "J. Smith" (initial + surname only), allow "John Smith", "John A. Smith", "J. Robert Smith"
  if (firstClean.length < 2) {
    const hasFullMiddle = tokens.slice(1, -1).some((tok) => tok.replace(/\.$/, '').length >= 2);
    if (!hasFullMiddle) {
      return false;
    }
  }
  return true;
}

function resolveCandidateName(
  rawCandidate: string,
  knownIndex: KnownCandidateIndex,
): ResolvedCandidateName {
  const trimmed = rawCandidate
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (trimmed === '') {
    return { ok: false, reason: 'invalid_name' };
  }
  if (looksPersonal(trimmed)) {
    return { ok: false, reason: 'personal_data_detected' };
  }
  if (EXCLUDED_NON_ELECTED_ROLE_RE.test(trimmed)) {
    return { ok: false, reason: 'excluded_staff_or_notary' };
  }
  if (hasOrganisationWord(trimmed)) {
    return { ok: false, reason: 'excluded_organization' };
  }

  const stripped = stripTitlePrefix(trimmed);
  if (
    stripped === '' ||
    /^(?:none|n\/a|vacant|vacancy|unopposed|abstain|absent|present|aye|nay|yes|no)$/iu.test(
      stripped,
    )
  ) {
    return { ok: false, reason: 'invalid_name' };
  }

  if (isExplicitFullName(stripped)) {
    return { ok: true, name: stripped, resolution: 'explicit_full_name' };
  }

  // Check if this is a surname-only (or initial + surname) token eligible for explicit known-candidate join
  if (SINGLE_SURNAME_TOKEN_RE.test(stripped)) {
    const tokens = stripped.split(/\s+/u).filter((t) => t !== '');
    const surname = (tokens[tokens.length - 1] ?? '').toLowerCase();
    const initial = tokens.length === 2 ? (tokens[0] ?? '').replace(/\.$/, '').toLowerCase() : null;
    const candidates = knownIndex.bySurname.get(surname) ?? [];
    const filtered =
      initial === null ? candidates : candidates.filter((item) => item.firstInitial === initial);

    if (filtered.length === 1 && filtered[0] !== undefined) {
      return { ok: true, name: filtered[0].full, resolution: 'known_candidate_join' };
    }
    if (filtered.length > 1) {
      return { ok: false, reason: 'surname_only_ambiguous' };
    }
    return { ok: false, reason: 'surname_only_rejected' };
  }

  return { ok: false, reason: 'invalid_name' };
}

type RawExtractionCandidate = {
  readonly rawName: string;
  readonly office: string | null;
  readonly votePosition: RollCallVotePosition | null;
  readonly votesReceived: number | null;
  readonly rawText: string;
};

type ExtractionPassOutput = {
  readonly candidates: readonly RawExtractionCandidate[];
  readonly preRejected: readonly RejectedCandidateEntry[];
};

function parseVoteCount(raw: string): number | null {
  const digits = raw.replace(/,/g, '').trim();
  if (!/^\d{1,7}$/.test(digits)) {
    return null;
  }
  return Number(digits);
}

function splitNameList(rawList: string): readonly string[] {
  return rawList
    .replace(/\band\b/giu, ',')
    .split(/[;,]+/u)
    .map((part) => part.replace(/\.+$/u, '').trim())
    .filter((part) => part !== '' && !/^(?:none|n\/a|0|zero)$/iu.test(part));
}

function extractRollCallNotice(cleanedBody: string): ExtractionPassOutput {
  const candidates: RawExtractionCandidate[] = [];
  const bodyHeadingMatch =
    /\b(Board\s+of\s+(?:County\s+Commissioners|Education|Trustees|Directors|Supervisors)|City\s+Council|Town\s+Council|Township\s+Board|Village\s+Board)\b/iu.exec(
      cleanedBody,
    );
  const defaultOffice = bodyHeadingMatch?.[1]?.replace(/\s+/gu, ' ').trim() ?? 'Governing Body';

  const rollCallLineRe =
    /(?:^|\n|\s)(?:voting\s+)?(ayes?|yes|in\s+favor|for|nays?|no|opposed|against|abstaining|abstain(?:ed|s)?|absent)\s*:\s*([^\n;]+)/giu;

  for (const match of cleanedBody.matchAll(rollCallLineRe)) {
    const label = (match[1] ?? '').toLowerCase();
    const listText = (match[2] ?? '').trim();
    let votePosition: RollCallVotePosition = 'aye';
    if (/^(?:nays?|no|opposed|against)$/.test(label)) {
      votePosition = 'nay';
    } else if (/^abstain/.test(label)) {
      votePosition = 'abstain';
    } else if (label === 'absent') {
      votePosition = 'absent';
    }

    // Stop if a second roll-call label appears inline on the same line (e.g. "Yes: A, B. No: C")
    const segments = listText.split(
      /\.\s+(?=(?:voting\s+)?(?:ayes?|yes|nays?|no|abstain|absent)\s*:)/iu,
    );
    const firstSegment = segments[0] ?? '';
    for (const token of splitNameList(firstSegment)) {
      candidates.push({
        rawName: token,
        office: defaultOffice,
        votePosition,
        votesReceived: null,
        rawText: `${match[1] ?? ''}: ${token}`,
      });
    }
  }

  return { candidates, preRejected: [] };
}

function extractCanvassOrCertificateNotice(cleanedBody: string): ExtractionPassOutput {
  const candidates: RawExtractionCandidate[] = [];
  const preRejected: RejectedCandidateEntry[] = [];
  const lines = cleanedBody.split('\n');

  type ContestRow = {
    readonly rawName: string;
    readonly votes: number | null;
    readonly explicitlyElected: boolean;
    readonly explicitlyDefeated: boolean;
    readonly rawText: string;
  };

  let currentOffice: string | null = null;
  let currentSeats = 1;
  let currentContestRows: ContestRow[] = [];

  const flushContest = (): void => {
    if (currentContestRows.length === 0) {
      return;
    }
    const hasExplicitWinners = currentContestRows.some((r) => r.explicitlyElected);
    if (hasExplicitWinners) {
      for (const row of currentContestRows) {
        if (row.explicitlyElected && !row.explicitlyDefeated) {
          candidates.push({
            rawName: row.rawName,
            office: currentOffice,
            votePosition: null,
            votesReceived: row.votes,
            rawText: row.rawText,
          });
        } else {
          preRejected.push({ rawText: row.rawText, reason: 'defeated_candidate' });
        }
      }
    } else {
      const scored = currentContestRows.filter((r) => r.votes !== null && !r.explicitlyDefeated);
      if (scored.length > 0) {
        const sorted = [...scored].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0));
        const cutoffRow = sorted[currentSeats - 1];
        const nextRow = sorted[currentSeats];
        const isTieAtCutoff =
          cutoffRow !== undefined && nextRow !== undefined && cutoffRow.votes === nextRow.votes;

        if (!isTieAtCutoff) {
          const winners = new Set(sorted.slice(0, currentSeats));
          for (const row of currentContestRows) {
            if (winners.has(row)) {
              candidates.push({
                rawName: row.rawName,
                office: currentOffice,
                votePosition: null,
                votesReceived: row.votes,
                rawText: row.rawText,
              });
            } else {
              preRejected.push({ rawText: row.rawText, reason: 'defeated_candidate' });
            }
          }
        }
      }
    }
    currentContestRows = [];
  };

  // First check prose Certificate of Election sentences
  const certProseRe =
    /\b(?:certificate\s+of\s+election\s+(?:is\s+hereby\s+)?issued\s+to|hereby\s+certif(?:y|ies)\s+that|declared\s+duly\s+elected(?:\s+as)?)\s+([A-Z][\p{L}\p{M}'’.\- ]{2,60}?)\s+(?:for\s+the\s+office\s+of|as|to\s+the\s+office\s+of)\s+([^.\n;]{2,80})/giu;
  for (const match of cleanedBody.matchAll(certProseRe)) {
    const name = (match[1] ?? '').trim();
    const office = (match[2] ?? '').trim();
    if (name !== '') {
      candidates.push({
        rawName: name,
        office: office !== '' ? office : null,
        votePosition: null,
        votesReceived: null,
        rawText: match[0],
      });
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === '') {
      continue;
    }

    // Skip table header lines
    if (/^(?:candidate|name)\s+(?:votes?|total|status|result)/iu.test(line)) {
      continue;
    }

    // Detect office / contest headings (e.g. "City Council District 2 (1 seat)" or "Mayor:")
    const seatHint =
      /\((?:vote\s+for\s+)?(\d+)\s*(?:seats?|to\s+be\s+elected|positions?)?\)/iu.exec(line);
    const hasVotes =
      /\b\d{1,3}(?:,\d{3})*\s*(?:votes?\b|%|elected\b|not\s+elected\b|defeated\b)/iu.test(line);
    const isMultiColCandidate = /\s{2,}|\t|\|/u.test(line);

    if (
      OFFICE_ROLE_RE.test(line) &&
      !hasVotes &&
      !isMultiColCandidate &&
      line.length <= 100 &&
      !/\b(?:elected|winner|certified|declared)\b/iu.test(line)
    ) {
      flushContest();
      currentOffice = line
        .replace(/\([^)]*\)/gu, '')
        .replace(/[:–—-]+$/u, '')
        .trim();
      currentSeats = seatHint?.[1] !== undefined ? Math.max(1, Number(seatHint[1])) : 1;
      continue;
    }

    // Inline "Office: Full Name - 1,234 votes (Elected)"
    const inlineContest =
      /^([^:\n]{3,60}):\s*([A-Z][\p{L}\p{M}'’.\- ]{2,60}?)\s*(?:[-–—(]\s*([\d,]+)\s*votes?\)?)?\s*(?:\((elected|winner|not\s+elected|defeated)\)|[-–—]\s*(elected|winner|not\s+elected|defeated))?$/iu.exec(
        line,
      );
    if (inlineContest !== null && OFFICE_ROLE_RE.test(inlineContest[1] ?? '')) {
      const officeLabel = (inlineContest[1] ?? '').trim();
      const candName = (inlineContest[2] ?? '').trim();
      const votes = inlineContest[3] !== undefined ? parseVoteCount(inlineContest[3]) : null;
      const status = (inlineContest[4] ?? inlineContest[5] ?? '').toLowerCase();
      if (status === 'not elected' || status === 'defeated') {
        preRejected.push({ rawText: line, reason: 'defeated_candidate' });
      } else if (status === 'elected' || status === 'winner') {
        candidates.push({
          rawName: candName,
          office: officeLabel,
          votePosition: null,
          votesReceived: votes,
          rawText: line,
        });
      }
      continue;
    }

    // Tabular canvass row: "Candidate Name   1,482   Elected" or "Candidate Name   914"
    const cols = line
      .split(/\t+|\s*\|\s*|\s{2,}/u)
      .map((c) => c.trim())
      .filter((c) => c !== '');
    if (cols.length >= 2) {
      const nameCol = cols[0] ?? '';
      let votes: number | null = null;
      let explicitlyElected = false;
      let explicitlyDefeated = false;

      for (const col of cols.slice(1)) {
        if (/\b(?:not\s+elected|defeated)\b/iu.test(col)) {
          explicitlyDefeated = true;
        } else if (/\b(?:elected|winner|certified)\b/iu.test(col)) {
          explicitlyElected = true;
        } else if (votes === null) {
          const parsed = parseVoteCount(col.replace(/\s*votes?$/iu, ''));
          if (parsed !== null) {
            votes = parsed;
          }
        }
      }

      if (votes !== null || explicitlyElected || explicitlyDefeated) {
        currentContestRows.push({
          rawName: nameCol,
          votes,
          explicitlyElected,
          explicitlyDefeated,
          rawText: line,
        });
      }
    }
  }

  flushContest();
  return { candidates, preRejected };
}

function extractStructuredListNotice(
  cleanedBody: string,
  noticeType: Exclude<
    HighSignalNoticeType,
    'revenue_neutral_rate' | 'official_canvass' | 'certificate_of_election'
  >,
): ExtractionPassOutput {
  const candidates: RawExtractionCandidate[] = [];
  const lines = cleanedBody.split('\n');

  // Prose patterns for oath of office / non-election / organizational meeting
  if (noticeType === 'oath_of_office') {
    const oathRe =
      /\b(?:oaths?\s+of\s+office\s+(?:was|were)\s+administered\s+to|sworn\s+in\s+(?:as\s+[^:.\n]+:\s*)?)([^.\n]+)/giu;
    for (const match of cleanedBody.matchAll(oathRe)) {
      const clause = (match[1] ?? '').trim();
      for (const item of splitNameList(clause)) {
        const asMatch = /^(.+?)\s+as\s+(.+)$/iu.exec(item);
        if (asMatch !== null) {
          candidates.push({
            rawName: (asMatch[1] ?? '').trim(),
            office: (asMatch[2] ?? '').trim(),
            votePosition: null,
            votesReceived: null,
            rawText: item,
          });
        } else {
          candidates.push({
            rawName: item,
            office: null,
            votePosition: null,
            votesReceived: null,
            rawText: item,
          });
        }
      }
    }
  }

  let currentSectionOffice: string | null = null;
  for (const rawLine of lines) {
    const line = rawLine.replace(/^\s*(?:[-•*]|\d+[.)])\s+/u, '').trim();
    if (line === '' || line.length < 4) {
      continue;
    }

    // Detect "Incumbent Directors: Alice Johnson, Bob Carter"
    const inlineListHeader =
      /^(?:incumbent\s+(?:directors?|trustees?|board\s+members?|officers?)|officers?\s+elected|elected\s+(?:officials?|candidates?|trustees?|directors?)|candidates?\s+declared\s+elected)\s*:\s*(.+)$/iu.exec(
        line,
      );
    if (inlineListHeader !== null) {
      const bodyPart = (inlineListHeader[1] ?? '').trim();
      for (const part of splitNameList(bodyPart)) {
        const roleDash = /^(.+?)\s*[-–—:]\s*(.+)$/u.exec(part);
        if (roleDash !== null) {
          const left = (roleDash[1] ?? '').trim();
          const right = (roleDash[2] ?? '').trim();
          if (OFFICE_ROLE_RE.test(left)) {
            candidates.push({
              rawName: right,
              office: left,
              votePosition: null,
              votesReceived: null,
              rawText: part,
            });
          } else {
            candidates.push({
              rawName: left,
              office: right,
              votePosition: null,
              votesReceived: null,
              rawText: part,
            });
          }
        } else {
          candidates.push({
            rawName: part,
            office: currentSectionOffice,
            votePosition: null,
            votesReceived: null,
            rawText: part,
          });
        }
      }
      continue;
    }

    // Tabular or delimited line: "Office   Full Name" or "Full Name   Office   Term"
    const cols = line
      .split(/\t+|\s*\|\s*|\s{2,}/u)
      .map((c) => c.trim())
      .filter((c) => c !== '');
    if (cols.length >= 2) {
      const col0 = cols[0] ?? '';
      const col1 = cols[1] ?? '';
      if (
        /^(?:office|position|title|name|candidate|term)/iu.test(col0) &&
        /^(?:name|candidate|office|position|term)/iu.test(col1)
      ) {
        continue;
      }
      if (OFFICE_ROLE_RE.test(col0) && !OFFICE_ROLE_RE.test(col1)) {
        candidates.push({
          rawName: col1,
          office: col0,
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
      if (OFFICE_ROLE_RE.test(col1) && !OFFICE_ROLE_RE.test(col0)) {
        candidates.push({
          rawName: col0,
          office: col1,
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
    }

    // Colon or dash line: "Ward 1 Alderman: Clara Bennett" or "Clara Bennett - Trustee (4-year term)"
    const delimited = /^([^:–—-]+?)\s*[:–—-]\s*(.+)$/u.exec(line);
    if (delimited !== null) {
      const left = (delimited[1] ?? '').trim();
      const right = (delimited[2] ?? '').trim();
      if (OFFICE_ROLE_RE.test(left) && !OFFICE_ROLE_RE.test(right)) {
        candidates.push({
          rawName: right,
          office: left,
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
      if (OFFICE_ROLE_RE.test(right) && !OFFICE_ROLE_RE.test(left)) {
        candidates.push({
          rawName: left,
          office: right,
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
    }

    // Comma form: "Clara Bennett, Trustee"
    const commaRole = /^([^,]{3,55}),\s*([^,]{3,60})$/u.exec(line);
    if (commaRole !== null) {
      const left = (commaRole[1] ?? '').trim();
      const right = (commaRole[2] ?? '').trim();
      if (OFFICE_ROLE_RE.test(right) && !OFFICE_ROLE_RE.test(left)) {
        candidates.push({
          rawName: left,
          office: right,
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
    }

    // Section heading with office name
    if (OFFICE_ROLE_RE.test(line) && line.length <= 70 && !/[.;]/.test(line)) {
      currentSectionOffice = line.replace(/[:–—-]+$/u, '').trim();
    }
  }

  return { candidates, preRejected: [] };
}

/**
 * Extracts verified elected officials from a high-signal statutory public notice.
 * Enforces:
 * 1) High-signal notice-type filter (7 full-name statutory notice types only)
 * 2) Mandatory county + state disambiguation from notice metadata
 * 3) Freshness guard (`publishedDate >= lastElectionDate`)
 * 4) Full first+last name requirement (rejects surname-only lists unless uniquely joined via `knownCandidates`)
 * 5) In-memory stripping of all personal contact and residential address PII
 */
export function extractStatutoryNoticeOfficials(
  notice: StatutoryNoticeInput,
  options: ExtractStatutoryNoticeOptions = {},
): ExtractStatutoryNoticeResult {
  const noticeType = classifyStatutoryNotice(notice.title, notice.body);
  if (noticeType === null) {
    return {
      acceptedNotice: false,
      noticeRejectionReason: 'low_signal_notice_type',
      noticeType: null,
      countyKey: null,
      jurisdictionScopeKey: null,
      records: [],
      rejectedCandidates: [],
      counts: { accepted: 0, rejectedCandidates: 0, surnameOnlyRejected: 0, piiTokensStripped: 0 },
    };
  }

  const scope = normalizeCountyScope(notice.state, notice.county);
  if (scope === null) {
    return {
      acceptedNotice: false,
      noticeRejectionReason: 'missing_county_state_disambiguation',
      noticeType,
      countyKey: null,
      jurisdictionScopeKey: null,
      records: [],
      rejectedCandidates: [],
      counts: { accepted: 0, rejectedCandidates: 0, surnameOnlyRejected: 0, piiTokensStripped: 0 },
    };
  }

  if (
    notice.publishedDate === null ||
    notice.publishedDate === undefined ||
    !isValidIsoDate(notice.publishedDate)
  ) {
    return {
      acceptedNotice: false,
      noticeRejectionReason: 'missing_published_date',
      noticeType,
      countyKey: scope.countyKey,
      jurisdictionScopeKey: null,
      records: [],
      rejectedCandidates: [],
      counts: { accepted: 0, rejectedCandidates: 0, surnameOnlyRejected: 0, piiTokensStripped: 0 },
    };
  }
  const publishedDate = notice.publishedDate.trim();

  if (options.lastElectionDate !== undefined && options.lastElectionDate !== null) {
    if (!isValidIsoDate(options.lastElectionDate)) {
      throw new RangeError(`Invalid lastElectionDate ISO date: ${options.lastElectionDate}`);
    }
    if (publishedDate < options.lastElectionDate.trim()) {
      return {
        acceptedNotice: false,
        noticeRejectionReason: 'stale_before_last_election',
        noticeType,
        countyKey: scope.countyKey,
        jurisdictionScopeKey: `${scope.countyKey}:${slugify(notice.entityName) || 'unknown'}`,
        records: [],
        rejectedCandidates: [],
        counts: {
          accepted: 0,
          rejectedCandidates: 0,
          surnameOnlyRejected: 0,
          piiTokensStripped: 0,
        },
      };
    }
  }

  const scrubbedEntity = stripNoticePii(notice.entityName);
  const scrubbedBody = stripNoticePii(notice.body);
  const piiTokensStripped = scrubbedEntity.strippedCount + scrubbedBody.strippedCount;
  const entityName = scrubbedEntity.cleaned;
  const jurisdictionScopeKey = `${scope.countyKey}:${slugify(entityName) || 'unknown'}`;

  const portalId =
    notice.portalId ??
    (notice.url !== null && notice.url !== undefined
      ? (findStatutoryNoticePortalByUrl(notice.url)?.id ?? null)
      : null);

  let pass: ExtractionPassOutput;
  switch (noticeType) {
    case 'revenue_neutral_rate':
      pass = extractRollCallNotice(scrubbedBody.cleaned);
      break;
    case 'official_canvass':
    case 'certificate_of_election':
      pass = extractCanvassOrCertificateNotice(scrubbedBody.cleaned);
      break;
    case 'non_election':
    case 'organizational_meeting':
    case 'oath_of_office':
    case 'incumbent_directors':
      pass = extractStructuredListNotice(scrubbedBody.cleaned, noticeType);
      break;
  }

  const knownIndex = buildKnownCandidateIndex(options.knownCandidates);
  const records: StatutoryNoticeOfficial[] = [];
  const rejectedCandidates: RejectedCandidateEntry[] = [...pass.preRejected];
  const seen = new Set<string>();
  let surnameOnlyRejected = 0;

  for (const raw of pass.candidates) {
    const cleanOffice =
      raw.office === null
        ? null
        : stripNoticePii(raw.office)
            .cleaned.replace(/\([^)]*\)/gu, '')
            .trim() || null;

    if (cleanOffice !== null && EXCLUDED_NON_ELECTED_ROLE_RE.test(cleanOffice)) {
      rejectedCandidates.push({ rawText: raw.rawText, reason: 'excluded_staff_or_notary' });
      continue;
    }

    const resolved = resolveCandidateName(raw.rawName, knownIndex);
    if (!resolved.ok) {
      if (
        resolved.reason === 'surname_only_rejected' ||
        resolved.reason === 'surname_only_ambiguous'
      ) {
        surnameOnlyRejected += 1;
      }
      rejectedCandidates.push({ rawText: raw.rawText, reason: resolved.reason });
      continue;
    }

    if (looksPersonal(resolved.name) || (cleanOffice !== null && looksPersonal(cleanOffice))) {
      rejectedCandidates.push({ rawText: raw.rawText, reason: 'personal_data_detected' });
      continue;
    }

    const parts = parseName(resolved.name, 'first_last');
    if (parts.first === null || parts.first === '' || parts.last === null || parts.last === '') {
      rejectedCandidates.push({ rawText: raw.rawText, reason: 'invalid_name' });
      continue;
    }

    const dedupeKey = `${resolved.name.toLowerCase()}|${(cleanOffice ?? '').toLowerCase()}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    records.push({
      portalId,
      noticeType,
      state: scope.state,
      county: scope.county,
      countyKey: scope.countyKey,
      jurisdictionScopeKey,
      entityName,
      office: cleanOffice,
      name: resolved.name,
      first: parts.first,
      middle: parts.middle,
      last: parts.last,
      nameResolution: resolved.resolution,
      publishedDate,
      votePosition: raw.votePosition,
      votesReceived: raw.votesReceived,
      sourceUrl: notice.url ?? null,
    });
  }

  return {
    acceptedNotice: true,
    noticeRejectionReason: null,
    noticeType,
    countyKey: scope.countyKey,
    jurisdictionScopeKey,
    records,
    rejectedCandidates,
    counts: {
      accepted: records.length,
      rejectedCandidates: rejectedCandidates.length,
      surnameOnlyRejected,
      piiTokensStripped,
    },
  };
}
