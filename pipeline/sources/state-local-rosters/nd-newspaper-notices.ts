// North Dakota newspaper public-notice reader covering `ndpublicnotices.com` full notice files
// (`/NDLegals/<year>/<paper>-<day>_<n>.txt` or `.pdf`) and optional Column feed records.
//
// Strict extraction and hygiene rules:
// - NEVER parses person names from ~280-character search hit snippets (which bleed across adjacent
//   notices). Always resolves and fetches the full notice file under `/NDLegals/...`, strictly
//   preferring `.txt` over `.pdf` and falling back to PDF text extraction only when `.txt` is absent.
// - Roll-call parsing (school boards, city councils, city commissions): extracts full names after
//   `members present` / `present` and strictly before `others present` / `also present` / `staff` /
//   `absent`, rejecting staff roles and single-word surnames, and requiring either >= 5 full names
//   in a single meeting OR confirmation across >= 2 distinct meeting dates to emit a whole board.
// - Township signer parsing: from notices published on or after `2026-01-20`, extracts signer name
//   and office ONLY when the notice prints BOTH office (`Township Clerk`, `Township Treasurer`,
//   `Township Clerk-Treasurer`, or `Township Assessor` on equalization notices — never `Supervisor`)
//   AND the township name plus North Dakota county for the current term.
// - Abstract of votes write-ins: parses write-in winner lines from `abstract of votes` notices
//   published between June 15 and August 15 strictly for contests with no filed candidate.
// - Strips all inline emails, phone numbers, PO boxes, and street addresses in memory before
//   emitting rows or quotes.
import { load } from 'cheerio';
import { extractPdfText, isPdfUrl } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { fetchColumnNotices } from '../notice-portals.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nd-newspaper-notices'] as const;

export const ND_PUBLIC_NOTICES_SEARCH_URL = 'https://ndpublicnotices.com/index.php/main/search';

export const ND_TOWNSHIP_SIGNER_FLOOR_DATE = '2026-01-20';
export const ND_BENSON_TOWNSHIP_MIN_COVERAGE = 20;
export const ND_BENSON_COVERAGE_ALARM_MONTH_DAY = '03-20';

export const ND_NEWSPAPER_SEARCH_QUERIES = [
  { id: 'nd-school-board-roll-call', query: '"school board" "members present"', kind: 'roll_call' },
  { id: 'nd-township-clerk', query: '"township clerk"', kind: 'township_signer' },
  { id: 'nd-city-council-roll-call', query: '"city council" "members present"', kind: 'roll_call' },
  {
    id: 'nd-city-commission-roll-call',
    query: '"city commission" "members present"',
    kind: 'roll_call',
  },
  { id: 'nd-abstract-of-votes', query: '"abstract of votes"', kind: 'abstract_of_votes' },
] as const;

export const ND_NEWSPAPER_NOTICES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ND',
  name: 'North Dakota Public Notices (Roll Calls, Township Signers, Abstract Write-Ins)',
  publisher: 'North Dakota Newspaper Association / Official County & Local Newspapers',
  url: ND_PUBLIC_NOTICES_SEARCH_URL,
  hosts: ['ndpublicnotices.com', 'api.column.us'],
  form: 'html',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://ndpublicnotices.com/',
    sentence:
      'Statutory public notices published under North Dakota Century Code; reader fetches full /NDLegals notice text files rather than truncated search snippets.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection', 'asOf'],
  notes:
    'Reads full /NDLegals .txt (or fallback .pdf) notice files from ndpublicnotices.com and optional Column records for school board and city roll calls, signed township notices, and abstract-of-votes unfiled write-in winners while stripping all inline contact data.',
};

const MAX_HTML_BYTES = 5_000_000;
const MAX_NOTICE_BYTES = 10_000_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

const ND_COUNTIES: ReadonlySet<string> = new Set([
  'Adams',
  'Barnes',
  'Benson',
  'Billings',
  'Bottineau',
  'Bowman',
  'Burke',
  'Burleigh',
  'Cass',
  'Cavalier',
  'Dickey',
  'Divide',
  'Dunn',
  'Eddy',
  'Emmons',
  'Foster',
  'Golden Valley',
  'Grand Forks',
  'Grant',
  'Griggs',
  'Hettinger',
  'Kidder',
  'LaMoure',
  'Logan',
  'McHenry',
  'McIntosh',
  'McKenzie',
  'McLean',
  'Mercer',
  'Morton',
  'Mountrail',
  'Nelson',
  'Oliver',
  'Pembina',
  'Pierce',
  'Ramsey',
  'Ransom',
  'Renville',
  'Richland',
  'Rolette',
  'Sargent',
  'Sheridan',
  'Sioux',
  'Slope',
  'Stark',
  'Steele',
  'Stutsman',
  'Towner',
  'Traill',
  'Walsh',
  'Ward',
  'Wells',
  'Williams',
]);

const ND_COUNTY_BY_LOWER: ReadonlyMap<string, string> = new Map(
  [...ND_COUNTIES].map((county) => [county.toLowerCase(), county]),
);

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

// Inline PII patterns stripped immediately in memory before creating rows or quotes.
const INLINE_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const INLINE_PHONE_RE =
  /(?:\(\s*(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]?\d{3}[\s.-]?\d{4}\s*\)|(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]?\d{3}[\s.-]?\d{4}\b)/gu;
const INLINE_PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+[A-Za-z0-9-]*/giu;
const INLINE_STREET_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+|(?:north|south|east|west)\s+)?(?:[A-Za-z0-9'.-]+\s+){0,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?/giu;

/** Strips inline emails, phone numbers, PO boxes, and street addresses in memory. */
export function stripNdInlinePii(text: string): string {
  return text
    .replace(INLINE_EMAIL_RE, ' ')
    .replace(INLINE_PHONE_RE, ' ')
    .replace(INLINE_PO_BOX_RE, ' ')
    .replace(INLINE_STREET_RE, ' ');
}

export type NdNoticeFileHit = {
  readonly stem: string;
  readonly preferredUrl: string;
  readonly preferredFormat: 'txt' | 'pdf';
  readonly txtUrl: string | null;
  readonly pdfUrl: string | null;
  readonly year: number | null;
  readonly paper: string | null;
  readonly publishedDate: string | null;
};

const ND_LEGALS_FILE_RE =
  /\/NDLegals\/(\d{4})\/([A-Za-z0-9_-]+?)-(\d{1,2})_(\d+)\.(txt|pdf)(?:$|[?#])/iu;

function parseDateFromNoticeTextOrMeta(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(raw);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const mdy = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(raw);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    return `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  const named = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(20\d{2})\b/u.exec(raw);
  if (named?.[1] !== undefined && named[2] !== undefined && named[3] !== undefined) {
    const month = MONTHS[named[1].toLowerCase()];
    if (month !== undefined) {
      return `${named[3]}-${month}-${named[2].padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * Resolves full notice file links under `/NDLegals/<year>/<paper>-<day>_<n>.txt` or `.pdf` from
 * an `ndpublicnotices.com` search results HTML page.
 *
 * Strictly prefers `.txt` over `.pdf` when both exist for the same notice stem and NEVER parses
 * person names from search hit snippets.
 */
export function parseNdSearchResultsHtml(
  html: string,
  baseUrl = ND_PUBLIC_NOTICES_SEARCH_URL,
): readonly NdNoticeFileHit[] {
  const $ = load(html);
  const byStem = new Map<
    string,
    {
      stem: string;
      txtUrl: string | null;
      pdfUrl: string | null;
      year: number | null;
      paper: string | null;
      publishedDate: string | null;
    }
  >();

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const match = ND_LEGALS_FILE_RE.exec(resolved);
    if (match === null) return;
    const yearStr = match[1];
    const paper = match[2] ?? null;
    const dayStr = match[3];
    const seqStr = match[4];
    const ext = (match[5] ?? '').toLowerCase();
    if (yearStr === undefined || dayStr === undefined || seqStr === undefined) return;
    if (ext !== 'txt' && ext !== 'pdf') return;

    const stem = `${yearStr}/${paper ?? ''}-${dayStr}_${seqStr}`.toLowerCase();
    const containerText = words($(el).closest('tr, li, div, article').text()).slice(0, 240);
    const publishedDate = parseDateFromNoticeTextOrMeta(containerText);

    const existing = byStem.get(stem) ?? {
      stem,
      txtUrl: null,
      pdfUrl: null,
      year: Number(yearStr),
      paper,
      publishedDate: null,
    };

    if (ext === 'txt') {
      existing.txtUrl = resolved;
    } else {
      existing.pdfUrl = resolved;
    }
    if (existing.publishedDate === null && publishedDate !== null) {
      existing.publishedDate = publishedDate;
    }
    byStem.set(stem, existing);
  });

  const hits: NdNoticeFileHit[] = [];
  for (const item of byStem.values()) {
    const preferredUrl = item.txtUrl ?? item.pdfUrl;
    if (preferredUrl === null) continue;
    hits.push({
      stem: item.stem,
      preferredUrl,
      preferredFormat: item.txtUrl !== null ? 'txt' : 'pdf',
      txtUrl: item.txtUrl,
      pdfUrl: item.pdfUrl,
      year: item.year,
      paper: item.paper,
      publishedDate: item.publishedDate,
    });
  }
  return hits;
}

export type NdFullNoticeInput = {
  readonly text: string;
  readonly sourceUrl: string;
  readonly publishedDate: string | null;
  readonly newspaper?: string | null;
  readonly countyHint?: string | null;
};

// --- Roll-Call Parsing (School Boards, City Councils, City Commissions) --------------------------

export type NdRollCallBoardKind = 'school_board' | 'city_council' | 'city_commission';

export type NdRollCallMeeting = {
  readonly unitName: string;
  readonly unitKind: 'school_district' | 'city';
  readonly county: string | null;
  readonly boardKind: NdRollCallBoardKind;
  readonly bodyName: string;
  readonly officeTitle: string;
  readonly meetingDate: string;
  readonly members: readonly { readonly fullName: string; readonly role: string | null }[];
  readonly sourceUrl: string;
  readonly publishedDate: string | null;
};

const ROLL_CALL_STOP_RE =
  /\b(?:others?\s+present|also\s+present|guests?\s*(?:present|:)|visitors?\s*(?:present|:)|staff\s*(?:present|:)|absent\b|excused\b|not\s+present|arrived\s+at|via\s+zoom\s+guests|motion\s+(?:by|to|was)|moved\s+by|called\s+(?:the\s+meeting\s+)?to\s+order|pledge\s+of\s+allegiance|agenda\s+approval)\b/iu;

const ND_STAFF_ROLE_RE =
  /\b(?:superintendent|supt\.?|business\s+manager|bus\.?\s+mgr\.?|city\s+auditor|deputy\s+auditor|auditor|finance\s+officer|city\s+attorney|town\s+attorney|school\s+attorney|attorney|city\s+engineer|engineer|police\s+chief|chief\s+of\s+police|fire\s+chief|public\s+works(?:\s+director|\s+superintendent|\s+supervisor)?|clerk[-\s/]+treasurer|deputy\s+clerk|city\s+clerk|town\s+clerk|city\s+administrator|administrator|principal|assistant\s+principal|activities?\s+director|athletic\s+director|maintenance|water\s+superintendent|street\s+superintendent|recorder|recording\s+secretary|secretary|treasurer|building\s+inspector|zoning|planner|director\s+of)\b/iu;

const ND_BOARD_ROLE_PREFIX_RE =
  /^(?:(?:mayor|president|vice\s*president|board\s+president|chair(?:man|woman|person)?|vice\s*chair(?:man|woman|person)?|council\s*(?:members?|persons?|m[ae]n|wom[ae]n)?|commissioners?|alder(?:m[ae]n|wom[ae]n|persons?)|board\s+members?|members?|trustees?|directors?)\s*[:–—-]?\s*)+/iu;

const ND_BOARD_ROLE_SUFFIX_RE =
  /(?:\s*[,(–—-]\s*(?:mayor|president|vice\s*president|board\s+president|chair(?:man|woman|person)?|vice\s*chair(?:man|woman|person)?|council\s*(?:member|person)?|commissioner|alder(?:man|woman|person)|member|trustee|director)\)?)+$/iu;

const ND_NON_NAME_TOKENS: ReadonlySet<string> = new Set([
  'members',
  'member',
  'present',
  'absent',
  'others',
  'also',
  'staff',
  'guests',
  'visitors',
  'none',
  'all',
  'school',
  'board',
  'district',
  'city',
  'council',
  'commission',
  'commissioner',
  'mayor',
  'president',
  'chair',
  'chairman',
  'chairperson',
  'minutes',
  'regular',
  'special',
  'meeting',
  'public',
  'notice',
  'motion',
  'quorum',
  'called',
  'order',
  'county',
  'township',
  'auditor',
  'superintendent',
  'manager',
  'attorney',
  'engineer',
  'chief',
  'clerk',
  'treasurer',
  'officer',
  'director',
  'principal',
  'works',
]);

function titleCaseNdName(raw: string): string {
  return words(raw)
    .split(' ')
    .filter((w) => w !== '')
    .map((word) => {
      if (/^#?\d+(?:-\d+)?$/u.test(word)) return word;
      if (/^st\.?$/iu.test(word)) return 'St.';
      if (word.includes('-')) {
        return word
          .split('-')
          .map((part) => titleCaseNdName(part))
          .join('-');
      }
      const lower = word.toLowerCase();
      if (lower === 'of' || lower === 'and') return lower;
      return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
    })
    .join(' ');
}

function extractNdCounty(text: string, countyHint?: string | null): string | null {
  const matches = text.matchAll(
    /\b([A-Za-z]+(?:\s+[A-Za-z]+)?)\s+County(?:,?\s+(?:North\s+Dakota|ND|N\.D\.))?\b/giu,
  );
  const found = new Set<string>();
  for (const match of matches) {
    const raw = words(match[1] ?? '');
    const direct = ND_COUNTY_BY_LOWER.get(raw.toLowerCase());
    if (direct !== undefined) {
      found.add(direct);
      continue;
    }
    const lastWord = raw.split(' ').pop()?.toLowerCase() ?? '';
    const lastDirect = ND_COUNTY_BY_LOWER.get(lastWord);
    if (lastDirect !== undefined) {
      found.add(lastDirect);
    }
  }
  if (found.size === 1) {
    return [...found][0] ?? null;
  }
  if (found.size === 0 && countyHint) {
    const normalizedHint = words(countyHint).replace(/\s+County$/iu, '');
    return ND_COUNTY_BY_LOWER.get(normalizedHint.toLowerCase()) ?? null;
  }
  return null;
}

function classifyNdRollCallUnit(
  text: string,
  countyHint?: string | null,
): {
  readonly unitName: string;
  readonly unitKind: 'school_district' | 'city';
  readonly county: string | null;
  readonly boardKind: NdRollCallBoardKind;
  readonly bodyName: string;
  readonly officeTitle: string;
} | null {
  const county = extractNdCounty(text, countyHint);

  // 1. School District / School Board
  const schoolMatch =
    /\b([A-Z][A-Za-z0-9'.&/-]+(?:\s+[A-Z0-9][A-Za-z0-9'.&/-]+){0,5})\s+(?:Public\s+)?School\s+District(?:\s+(?:No\.?\s*|#\s*)?(\d+(?:-\d+)?))?/iu.exec(
      text,
    ) ??
    /\b([A-Z][A-Za-z0-9'.&/-]+(?:\s+[A-Z0-9][A-Za-z0-9'.&/-]+){0,4})\s+School\s+Board\b/iu.exec(
      text,
    );
  if (schoolMatch?.[1] !== undefined && /\bschool\s+board\b/iu.test(text)) {
    const rawPrefix = words(schoolMatch[1])
      .replace(
        /^.*?\b(?:minutes\s+of(?:\s+the)?|proceedings\s+of(?:\s+the)?|regular\s+meeting\s+of(?:\s+the)?|special\s+meeting\s+of(?:\s+the)?|board\s+of\s+education\s+of(?:\s+the)?|unofficial\s+minutes|official\s+minutes|public\s+notice|legal\s+notice|the)\b[:–—,\s-]*/iu,
        '',
      )
      .trim();
    if (
      rawPrefix !== '' &&
      !/^(?:the|regular|special|monthly|annual|school|board)$/iu.test(rawPrefix)
    ) {
      const distNum = schoolMatch[2];
      const base = titleCaseNdName(rawPrefix);
      const unitName =
        distNum !== undefined ? `${base} School District ${distNum}` : `${base} School District`;
      return {
        unitName,
        unitKind: 'school_district',
        county,
        boardKind: 'school_board',
        bodyName: 'School Board',
        officeTitle: 'School Board Member',
      };
    }
  }

  // 2. City Commission or City Council
  const isCityCommission = /\bcity\s+commission\b/iu.test(text);
  const isCityCouncil = /\bcity\s+council\b/iu.test(text);
  if (isCityCommission || isCityCouncil) {
    const cityMatch =
      /\bCity\s+of\s+([A-Z][A-Za-z'.-]+(?:\s+(?!City\b|Council\b|Commission\b|North\b|ND\b|Minutes\b|Regular\b|Special\b|Meeting\b)[A-Za-z'.-]+){0,2})/iu.exec(
        text,
      ) ??
      /\b([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,2})\s+City\s+(?:Council|Commission)\b/iu.exec(
        text,
      );
    if (cityMatch?.[1] !== undefined) {
      const cleaned = words(cityMatch[1]).replace(
        /^.*?\b(?:minutes\s+of(?:\s+the)?|proceedings\s+of(?:\s+the)?|regular\s+meeting|special\s+meeting|unofficial|official|the)\b[:–—,\s-]*/iu,
        '',
      );
      if (cleaned !== '' && !/^(?:the|city|regular|special|minutes|proceedings)$/iu.test(cleaned)) {
        const unitName = titleCaseNdName(cleaned);
        if (isCityCommission) {
          return {
            unitName,
            unitKind: 'city',
            county,
            boardKind: 'city_commission',
            bodyName: 'City Commission',
            officeTitle: 'City Commissioner',
          };
        }
        return {
          unitName,
          unitKind: 'city',
          county,
          boardKind: 'city_council',
          bodyName: 'City Council',
          officeTitle: 'Council Member',
        };
      }
    }
  }

  return null;
}

function extractBoardRoleFromSegment(raw: string): string | null {
  if (/\bmayor\b/iu.test(raw)) return 'Mayor';
  if (/\bvice\s*president\b/iu.test(raw)) return 'Vice President';
  if (/\bpresident\b/iu.test(raw)) return 'President';
  if (/\bvice\s*chair(?:man|woman|person)?\b/iu.test(raw)) return 'Vice Chair';
  if (/\bchair(?:man|woman|person)?\b/iu.test(raw)) return 'Chair';
  return null;
}

function parseSingleRollCallMember(
  segment: string,
): { readonly fullName: string; readonly role: string | null } | null {
  const cleanedRaw = words(stripNdInlinePii(segment));
  if (cleanedRaw === '') return null;
  // Reject any segment tagged with a staff title (e.g., Tioga printing staff roles inline).
  if (ND_STAFF_ROLE_RE.test(cleanedRaw)) return null;

  const role = extractBoardRoleFromSegment(cleanedRaw);
  const stripped = words(
    cleanedRaw
      .replace(/\([^)]*\)/gu, ' ')
      .replace(ND_BOARD_ROLE_PREFIX_RE, '')
      .replace(ND_BOARD_ROLE_SUFFIX_RE, '')
      .replace(/^[,;:\-–—\s]+|[,;:\-–—.\s]+$/gu, ''),
  );
  if (stripped === '' || ND_STAFF_ROLE_RE.test(stripped)) return null;

  const tokens = stripped.split(' ').filter(Boolean);
  // Strictly reject single-word surnames or overly long prose fragments.
  if (tokens.length < 2 || tokens.length > 4) return null;
  for (const token of tokens) {
    const bare = token.replace(/^[("'']+|[)"'.,]+$/gu, '').toLowerCase();
    if (bare === '' || ND_NON_NAME_TOKENS.has(bare)) return null;
  }

  const parsed = holderName(stripped);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  return { fullName: parsed.full, role };
}

function extractRollCallNamesFromClause(
  clause: string,
): readonly { readonly fullName: string; readonly role: string | null }[] {
  const beforeStop = clause.split(ROLL_CALL_STOP_RE)[0] ?? '';
  // Split at the first staff-label boundary if a staff list was appended on the same line
  // without "others present" (e.g. "Members present: A, B, C; City Auditor X, Police Chief Y").
  const segments = beforeStop
    .split(/[;\n]+|,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/iu)
    .map((s) => s.trim())
    .filter((s) => s !== '');

  const members: { readonly fullName: string; readonly role: string | null }[] = [];
  const seen = new Set<string>();
  let hitStaffRun = false;

  for (const seg of segments) {
    // Once a staff role appears inline (e.g. "Superintendent Jane Doe" or "City Auditor ..."),
    // stop reading trailing segments on that roll-call line so adjacent staff names don't bleed in.
    if (ND_STAFF_ROLE_RE.test(seg)) {
      hitStaffRun = true;
      continue;
    }
    if (hitStaffRun) {
      // Only resume if an explicit board role label appears (unlikely after staff).
      if (!/\b(?:mayor|council|commissioner|member|board\s+president)\b/iu.test(seg)) {
        continue;
      }
      hitStaffRun = false;
    }
    const parsed = parseSingleRollCallMember(seg);
    if (parsed === null) continue;
    const key = parsed.fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    members.push(parsed);
  }
  return members;
}

/**
 * Extracts a single school board or city council/commission roll-call meeting record from a full
 * North Dakota notice body. Does NOT apply the whole-board gate (`>= 5` names OR `>= 2` distinct
 * meeting dates) — pass results to `aggregateNdRollCallMeetings` for gating and row emission.
 */
export function parseNdRollCallNotice(notice: NdFullNoticeInput): NdRollCallMeeting | null {
  const sanitized = stripNdInlinePii(notice.text);
  const normalized = words(sanitized);
  if (normalized === '') return null;

  const unit = classifyNdRollCallUnit(normalized, notice.countyHint);
  if (unit === null) return null;

  const rollCallPatterns = [
    /(?<!others\s)(?<!also\s)(?<!staff\s)\b(?:board\s+|council\s+|commission\s+)?members?\s+present\s*(?:were|was|:|–|—|-)?\s*([^.]{6,450})/giu,
    /(?<!others\s)(?<!also\s)(?<!staff\s)\b(?:roll\s+call|present)\s*:\s*([^.]{6,450})/giu,
    /\b(?:council\s*members?|commissioners?|board\s+members?|members?)\s+([^.;]{8,300}?)\s+were\s+present\b/giu,
  ];

  let bestMembers: readonly { readonly fullName: string; readonly role: string | null }[] = [];
  for (const re of rollCallPatterns) {
    for (const match of normalized.matchAll(re)) {
      const clause = match[1] ?? '';
      if (clause === '') continue;
      const parsed = extractRollCallNamesFromClause(clause);
      if (parsed.length > bestMembers.length) {
        bestMembers = parsed;
      }
    }
  }

  if (bestMembers.length === 0) return null;

  const meetingDate =
    parseDateFromNoticeTextOrMeta(normalized.slice(0, 400)) ?? notice.publishedDate ?? '';
  if (!ISO_DATE_RE.test(meetingDate)) return null;

  return {
    unitName: unit.unitName,
    unitKind: unit.unitKind,
    county: unit.county,
    boardKind: unit.boardKind,
    bodyName: unit.bodyName,
    officeTitle: unit.officeTitle,
    meetingDate,
    members: bestMembers,
    sourceUrl: notice.sourceUrl,
    publishedDate: notice.publishedDate,
  };
}

/**
 * Applies the whole-board confirmation gate to extracted North Dakota roll-call meetings:
 * emits a board ONLY when EITHER:
 * - at least one meeting prints >= 5 full board member names, OR
 * - the board is confirmed across >= 2 distinct meeting dates.
 */
export function aggregateNdRollCallMeetings(
  meetings: readonly NdRollCallMeeting[],
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const byBoard = new Map<string, NdRollCallMeeting[]>();
  for (const meeting of meetings) {
    const key = [
      meeting.unitKind,
      meeting.unitName.toLowerCase(),
      (meeting.county ?? '').toLowerCase(),
      meeting.boardKind,
    ].join('|');
    const list = byBoard.get(key) ?? [];
    list.push(meeting);
    byBoard.set(key, list);
  }

  const rawRows: DirectoryRow[] = [];

  for (const boardMeetings of byBoard.values()) {
    const distinctDates = new Set(boardMeetings.map((m) => m.meetingDate));
    const maxSingleMeetingCount = Math.max(...boardMeetings.map((m) => m.members.length));
    const qualifies = maxSingleMeetingCount >= 5 || distinctDates.size >= 2;
    if (!qualifies) continue;

    // Sort newest meeting first so newest role/sourceUrl wins.
    const sorted = [...boardMeetings].sort((a, b) => b.meetingDate.localeCompare(a.meetingDate));
    const primary = sorted[0];
    if (primary === undefined) continue;

    const mergedMembers = new Map<
      string,
      {
        readonly fullName: string;
        readonly role: string | null;
        readonly sourceUrl: string;
        readonly meetingDate: string;
        readonly datesSeen: Set<string>;
      }
    >();

    for (const meeting of sorted) {
      for (const member of meeting.members) {
        const key = member.fullName.toLowerCase();
        const prev = mergedMembers.get(key);
        if (prev === undefined) {
          mergedMembers.set(key, {
            fullName: member.fullName,
            role: member.role,
            sourceUrl: meeting.sourceUrl,
            meetingDate: meeting.meetingDate,
            datesSeen: new Set([meeting.meetingDate]),
          });
        } else {
          prev.datesSeen.add(meeting.meetingDate);
        }
      }
    }

    for (const member of mergedMembers.values()) {
      const holder = holderName(member.fullName);
      if (holder === null || holder.first === null || holder.last === null) continue;
      const officeTitle =
        member.role === 'Mayor' && primary.unitKind === 'city' ? 'Mayor' : primary.officeTitle;
      const role = member.role === 'Mayor' ? null : member.role;
      rawRows.push(
        directoryRow({
          directory: ND_NEWSPAPER_NOTICES.key,
          unit: {
            state: 'ND',
            name: primary.unitName,
            kind: primary.unitKind,
            county: primary.county,
          },
          officeTitle,
          bodyName: officeTitle === 'Mayor' ? null : primary.bodyName,
          holder,
          role,
          selection: 'elected',
          sourceUrl: member.sourceUrl,
          quote: `${primary.unitName} | ${primary.bodyName} | ${holder.full} | meeting ${member.meetingDate}`,
          readOn,
          asOf: member.meetingDate,
        }),
      );
    }
  }

  return cleanRows(rawRows);
}

// --- Township Signer Parsing ---------------------------------------------------------------------

const TOWNSHIP_SUPERVISOR_RE =
  /\b(?:township\s+)?(?:supervisor|chairman|chairperson|board\s+chair)\b/iu;

function normalizeTownshipSignerOffice(
  rawOffice: string,
  fullNoticeText: string,
):
  | 'Township Clerk'
  | 'Township Treasurer'
  | 'Township Clerk-Treasurer'
  | 'Township Assessor'
  | null {
  const cleaned = words(rawOffice);
  if (cleaned === '' || TOWNSHIP_SUPERVISOR_RE.test(cleaned)) return null;
  if (/\b(?:deputy|assistant|interim|acting)\b/iu.test(cleaned)) return null;
  if (/\bclerk\s*[-/&]\s*treasurer\b/iu.test(cleaned)) {
    return 'Township Clerk-Treasurer';
  }
  if (/\b(?:township\s+)?clerk\b/iu.test(cleaned)) {
    return 'Township Clerk';
  }
  if (/\b(?:township\s+)?treasurer\b/iu.test(cleaned)) {
    return 'Township Treasurer';
  }
  if (/\b(?:township\s+)?assessor\b/iu.test(cleaned)) {
    // Township Assessor is accepted ONLY on equalization notices.
    if (!/\bequalization\b/iu.test(fullNoticeText)) return null;
    return 'Township Assessor';
  }
  return null;
}

function extractNdTownshipName(text: string): string | null {
  const candidates = text
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => /\btownship\b/iu.test(line));
  candidates.push(words(text));

  for (const segment of candidates) {
    const match =
      /\b([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,2})\s+Township\b/u.exec(segment) ??
      /\bTownship\s+of\s+([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,2})\b/u.exec(segment);
    if (match?.[1] === undefined) continue;
    const cleaned = words(match[1])
      .replace(
        /^.*?\b(?:notice\s+of|annual\s+meeting(?:\s+of)?|regular\s+meeting(?:\s+of)?|special\s+meeting(?:\s+of)?|board\s+of\s+equalization(?:\s+for)?|equalization\s+meeting(?:\s+of)?|public\s+notice|legal\s+notice|meeting|equalization|annual|special|regular|notice|township|board|in|of|for|the)\s+/iu,
        '',
      )
      .trim();
    if (
      cleaned === '' ||
      /^(?:the|this|each|every|annual|organized|unorganized|civil|notice|township|board|meeting|equalization)$/iu.test(
        cleaned,
      )
    ) {
      continue;
    }
    return titleCaseNdName(cleaned);
  }
  return null;
}

/**
 * Extracts signed township officers (`Township Clerk`, `Township Treasurer`,
 * `Township Clerk-Treasurer`, or `Township Assessor` on equalization notices — NEVER `Supervisor`)
 * from a full North Dakota public notice published on or after `floorDate` (`2026-01-20` default).
 *
 * Requires BOTH the signer's eligible office AND both township name and North Dakota county.
 */
export function parseNdTownshipSignerNotice(
  notice: NdFullNoticeInput,
  opts: { readonly readOn: string; readonly floorDate?: string },
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const floorDate = opts.floorDate ?? ND_TOWNSHIP_SIGNER_FLOOR_DATE;
  const publishedDate = notice.publishedDate ?? parseDateFromNoticeTextOrMeta(notice.text);
  if (publishedDate === null || !ISO_DATE_RE.test(publishedDate) || publishedDate < floorDate) {
    return { rows: [], droppedContact: 0 };
  }

  const sanitized = stripNdInlinePii(notice.text);
  const lines = sanitized
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line !== '');
  const flat = words(sanitized);
  if (flat === '') return { rows: [], droppedContact: 0 };

  const townshipName = extractNdTownshipName(sanitized);
  const county = extractNdCounty(flat, notice.countyHint);
  // Require BOTH township name and ND county.
  if (townshipName === null || county === null) {
    return { rows: [], droppedContact: 0 };
  }

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const tryEmitSigner = (rawName: string, rawOffice: string) => {
    const officeTitle = normalizeTownshipSignerOffice(rawOffice, flat);
    if (officeTitle === null) return;
    const cleanedName = words(rawName)
      .replace(/^\/?s\/?\s*/iu, '')
      .replace(/^(?:signed|submitted|attested)\s*(?:by)?\s*[:–—-]?\s*/iu, '')
      .replace(/[,;:\-–—.]+$/gu, '')
      .trim();
    if (cleanedName === '' || TOWNSHIP_SUPERVISOR_RE.test(cleanedName)) return;
    const holder = holderName(cleanedName);
    if (holder === null || holder.first === null || holder.last === null) return;
    const key = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);

    rawRows.push(
      directoryRow({
        directory: ND_NEWSPAPER_NOTICES.key,
        unit: {
          state: 'ND',
          name: townshipName,
          kind: 'township',
          county,
        },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: notice.sourceUrl,
        quote: `${townshipName} Township (${county} County) | ${officeTitle} | ${holder.full} | published ${publishedDate}`,
        readOn: opts.readOn,
        asOf: publishedDate,
      }),
    );
  };

  // Pattern A: Inline "<Name>, <Township Clerk / Township Treasurer / Clerk-Treasurer / Township Assessor>"
  const inlineNameOfficeRe =
    /(?:^|[.\n;])\s*(?:\/s\/\s*)?([A-Z][A-Za-z'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’-]+){1,2}(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\s*[,–—-]\s*((?:[A-Z][A-Za-z'.-]+\s+){0,2}(?:Township\s+)?(?:Clerk\s*[-/&]\s*Treasurer|Clerk|Treasurer|Assessor|Supervisor))\b/gu;
  for (const match of sanitized.matchAll(inlineNameOfficeRe)) {
    if (match[1] !== undefined && match[2] !== undefined) {
      tryEmitSigner(match[1], match[2]);
    }
  }

  // Pattern B: Inline "<Township Clerk>: <Name>"
  const inlineOfficeNameRe =
    /\b((?:[A-Z][A-Za-z'.-]+\s+){0,2}(?:Township\s+)?(?:Clerk\s*[-/&]\s*Treasurer|Clerk|Treasurer|Assessor|Supervisor))\s*[:–—-]\s*(?:\/s\/\s*)?([A-Z][A-Za-z'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’-]+){1,2})\b/gu;
  for (const match of sanitized.matchAll(inlineOfficeNameRe)) {
    if (match[1] !== undefined && match[2] !== undefined) {
      tryEmitSigner(match[2], match[1]);
    }
  }

  // Pattern C: Two-line signature block:
  //   Jane Doe
  //   Riggin Township Clerk
  for (let i = 0; i < lines.length - 1; i += 1) {
    const lineA = lines[i] ?? '';
    const lineB = lines[i + 1] ?? '';
    if (
      /^(?:(?:[A-Z][A-Za-z'.-]+\s+){0,3})?(?:Township\s+)?(?:Clerk\s*[-/&]\s*Treasurer|Clerk|Treasurer|Assessor|Supervisor)$/iu.test(
        lineB,
      )
    ) {
      tryEmitSigner(lineA, lineB);
    }
  }

  return cleanRows(rawRows);
}

// --- Abstract of Votes Write-In Parsing ----------------------------------------------------------

const WRITE_IN_PLACEHOLDER_RE =
  /\b(?:scatter(?:ed|ing)?|other|misc(?:ellaneous)?|none|blank|undervote|overvote|no\s+candidate|write[-\s]?in)\b/iu;

/**
 * Parses write-in winner lines from North Dakota `abstract of votes` notices published between
 * June 15 and August 15 (`06-15`..`08-15`), emitting rows ONLY for contests with no filed
 * candidate.
 */
export function parseNdAbstractOfVotesNotice(
  notice: NdFullNoticeInput,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const publishedDate = notice.publishedDate ?? parseDateFromNoticeTextOrMeta(notice.text);
  if (publishedDate === null || !ISO_DATE_RE.test(publishedDate)) {
    return { rows: [], droppedContact: 0 };
  }
  const monthDay = publishedDate.slice(5);
  if (monthDay < '06-15' || monthDay > '08-15') {
    return { rows: [], droppedContact: 0 };
  }

  const sanitized = stripNdInlinePii(notice.text);
  if (!/\babstract\s+of\s+votes\b/iu.test(sanitized)) {
    return { rows: [], droppedContact: 0 };
  }

  const county = extractNdCounty(sanitized, notice.countyHint);
  const lines = sanitized
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line !== '');

  type ContestBlock = {
    readonly unitName: string;
    readonly unitKind: 'city' | 'school_district' | 'township' | 'county';
    readonly officeTitle: string;
    readonly bodyName: string | null;
    hasFiledCandidate: boolean;
    readonly writeIns: { readonly name: string; readonly votes: number }[];
  };

  const blocks: ContestBlock[] = [];
  let current: ContestBlock | null = null;

  const parseContestHeading = (line: string): ContestBlock | null => {
    // Examples:
    //   "City of Maddock - Mayor (No Filed Candidate)"
    //   "City of Leeds - Council Member (No candidate filed)"
    //   "Minnewaukan School District 5 - School Board Member"
    const cityHeading =
      /\bCity\s+of\s+([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,2})\s*[-–—:]\s*(Mayor|Council\s*Member|Alder(?:man|woman|person)|City\s+Commissioner|Commissioner|Park\s+Commissioner)\b/iu.exec(
        line,
      );
    if (cityHeading?.[1] !== undefined && cityHeading[2] !== undefined) {
      const officeRaw = words(cityHeading[2]);
      const isMayor = /^mayor$/iu.test(officeRaw);
      const isPark = /park/iu.test(officeRaw);
      if (isPark) return null;
      return {
        unitName: titleCaseNdName(cityHeading[1]),
        unitKind: 'city',
        officeTitle: isMayor
          ? 'Mayor'
          : /commissioner/iu.test(officeRaw)
            ? 'City Commissioner'
            : 'Council Member',
        bodyName: isMayor
          ? null
          : /commissioner/iu.test(officeRaw)
            ? 'City Commission'
            : 'City Council',
        hasFiledCandidate: false,
        writeIns: [],
      };
    }

    const schoolHeading =
      /\b([A-Z][A-Za-z0-9'.&/-]+(?:\s+[A-Z0-9][A-Za-z0-9'.&/-]+){0,4})\s+School\s+District(?:\s+(?:No\.?\s*|#\s*)?(\d+(?:-\d+)?))?\s*[-–—:]\s*(School\s+Board(?:\s+Member)?|Board\s+Member)\b/iu.exec(
        line,
      );
    if (schoolHeading?.[1] !== undefined) {
      const base = titleCaseNdName(schoolHeading[1]);
      const unitName =
        schoolHeading[2] !== undefined
          ? `${base} School District ${schoolHeading[2]}`
          : `${base} School District`;
      return {
        unitName,
        unitKind: 'school_district',
        officeTitle: 'School Board Member',
        bodyName: 'School Board',
        hasFiledCandidate: false,
        writeIns: [],
      };
    }

    return null;
  };

  for (const line of lines) {
    const heading = parseContestHeading(line);
    if (heading !== null) {
      current = heading;
      blocks.push(current);
      continue;
    }
    if (current === null) continue;

    if (/\bno\s+(?:candidates?\s+filed|filed\s+candidates?)\b/iu.test(line)) {
      continue;
    }

    // Write-in candidate line:
    //   "Write-In: Jordan Cedar - 18"
    //   "Jordan Cedar (Write-In) .... 18"
    const writeInFirst =
      /^write[-\s]?in\s*[:–—-]\s*([A-Z][A-Za-z'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’-]+){1,2})\s*(?:[-–—:.]+\s*)?(\d+)\b/iu.exec(
        line,
      );
    const writeInParen =
      /^([A-Z][A-Za-z'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’-]+){1,2})\s*\(write[-\s]?in\)\s*(?:[-–—:.]+\s*)?(\d+)\b/iu.exec(
        line,
      );
    const writeInMatch = writeInFirst ?? writeInParen;
    if (writeInMatch?.[1] !== undefined && writeInMatch[2] !== undefined) {
      const candidate = words(writeInMatch[1]);
      const votes = Number(writeInMatch[2]);
      if (!WRITE_IN_PLACEHOLDER_RE.test(candidate) && Number.isFinite(votes) && votes > 0) {
        current.writeIns.push({ name: candidate, votes });
      }
      continue;
    }

    // Filed candidate line (candidate name + vote count WITHOUT write-in marker):
    const filedMatch =
      /^([A-Z][A-Za-z'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’-]+){1,2})\s*(?:[-–—:.]+\s*)(\d+)\b/u.exec(
        line,
      );
    if (
      filedMatch?.[1] !== undefined &&
      !WRITE_IN_PLACEHOLDER_RE.test(filedMatch[1]) &&
      holderName(filedMatch[1]) !== null
    ) {
      current.hasFiledCandidate = true;
    }
  }

  const rawRows: DirectoryRow[] = [];
  for (const block of blocks) {
    // Emit write-in winners ONLY for contests with no filed candidate.
    if (block.hasFiledCandidate || block.writeIns.length === 0) continue;
    const sorted = [...block.writeIns].sort((a, b) => b.votes - a.votes);
    const winner = sorted[0];
    if (winner === undefined) continue;
    // Skip tied top write-ins so we never guess a tiebreaker winner.
    if (sorted[1] !== undefined && sorted[1].votes === winner.votes) continue;

    const holder = holderName(winner.name);
    if (holder === null || holder.first === null || holder.last === null) continue;

    rawRows.push(
      directoryRow({
        directory: ND_NEWSPAPER_NOTICES.key,
        unit: {
          state: 'ND',
          name: block.unitName,
          kind: block.unitKind,
          county,
        },
        officeTitle: block.officeTitle,
        bodyName: block.bodyName,
        holder,
        selection: 'elected',
        sourceUrl: notice.sourceUrl,
        quote: `${block.unitName} | ${block.officeTitle} | write-in winner ${holder.full} (${String(winner.votes)} votes) | abstract ${publishedDate}`,
        readOn,
        asOf: publishedDate,
      }),
    );
  }

  return cleanRows(rawRows);
}

// --- Benson County Township Coverage Alarm -------------------------------------------------------

export type NdBensonTownshipCoverageCheck = {
  readonly active: boolean;
  readonly ok: boolean;
  readonly alarm: boolean;
  readonly bensonTownshipCount: number;
  readonly threshold: number;
  readonly message: string | null;
};

/**
 * Coverage alarm helper: flags if Benson County has fewer than 20 distinct signed townships on or
 * after March 20 (`MM-DD >= '03-20'`). Before March 20, the alarm is inactive (`ok: true`).
 */
export function checkNdBensonTownshipCoverage(
  rows: readonly DirectoryRow[],
  today: string,
  threshold = ND_BENSON_TOWNSHIP_MIN_COVERAGE,
): NdBensonTownshipCoverageCheck {
  const bensonTownships = new Set<string>();
  for (const row of rows) {
    if (row.unit.state !== 'ND' || row.unit.kind !== 'township') continue;
    if (row.holder === null) continue;
    const countyNorm = (row.unit.county ?? '')
      .replace(/\s+County$/iu, '')
      .trim()
      .toLowerCase();
    if (countyNorm !== 'benson') continue;
    bensonTownships.add(row.unit.name.toLowerCase());
  }

  const count = bensonTownships.size;
  const active = ISO_DATE_RE.test(today) && today.slice(5) >= ND_BENSON_COVERAGE_ALARM_MONTH_DAY;
  const alarm = active && count < threshold;

  return {
    active,
    ok: !alarm,
    alarm,
    bensonTownshipCount: count,
    threshold,
    message: alarm
      ? `Benson County signed township coverage below threshold on ${today}: ${String(count)}/${String(threshold)} townships`
      : null,
  };
}

// --- Live Reader ---------------------------------------------------------------------------------

async function decodeNdNoticeFile(bytes: Uint8Array, url: string): Promise<string | null> {
  const head = Buffer.from(bytes.subarray(0, 8)).toString('ascii');
  if (isPdfUrl(url) || head.startsWith('%PDF-')) {
    try {
      const extracted = await extractPdfText(bytes, url);
      return extracted.text;
    } catch {
      return null;
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

export type ReadNdNewspaperNoticesOptions = {
  readonly queries?: readonly {
    readonly id: string;
    readonly query: string;
    readonly kind: string;
  }[];
  readonly maxNoticesPerQuery?: number;
  readonly townshipFloorDate?: string;
  readonly includeColumn?: boolean;
  readonly columnWindowDays?: number;
};

/**
 * Searches `ndpublicnotices.com` (and optionally the Column feed) for North Dakota school board
 * and city roll calls, signed township notices, and abstract-of-votes write-ins.
 * Always resolves and reads full `/NDLegals/...` `.txt` (or fallback `.pdf`) files; never parses
 * person names from search hit snippets.
 */
export async function readNdNewspaperNotices(
  ctx: RunContext,
  opts: ReadNdNewspaperNoticesOptions = {},
): Promise<DirectoryRead> {
  const directory = ND_NEWSPAPER_NOTICES.key;
  const queries = opts.queries ?? ND_NEWSPAPER_SEARCH_QUERIES;
  const maxNoticesPerQuery = Math.max(1, opts.maxNoticesPerQuery ?? 50);
  const townshipFloorDate = opts.townshipFloorDate ?? ND_TOWNSHIP_SIGNER_FLOOR_DATE;

  const hitsByStem = new Map<string, NdNoticeFileHit>();
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;

  for (const q of queries) {
    const searchUrl = `${ND_PUBLIC_NOTICES_SEARCH_URL}?search=${encodeURIComponent(q.query)}`;
    const fetched = await fetchBody(ctx, searchUrl, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'ND',
    });
    if (fetched.kind !== 'ok') {
      if (fetched.kind === 'deferred' && documents === 0) return readFailure(directory, fetched);
      if (fetched.kind === 'refused') refused.push(searchUrl);
      else failed.push(searchUrl);
      continue;
    }
    documents += 1;
    const html = Buffer.from(fetched.bytes).toString('utf8');
    const hits = parseNdSearchResultsHtml(html, fetched.finalUrl).slice(0, maxNoticesPerQuery);
    for (const hit of hits) {
      const prev = hitsByStem.get(hit.stem);
      if (prev === undefined || (prev.txtUrl === null && hit.txtUrl !== null)) {
        hitsByStem.set(hit.stem, hit);
      }
    }
  }

  const fullNotices: NdFullNoticeInput[] = [];

  for (const hit of hitsByStem.values()) {
    const candidateUrls =
      hit.txtUrl !== null && hit.pdfUrl !== null ? [hit.txtUrl, hit.pdfUrl] : [hit.preferredUrl];
    let loadedText: string | null = null;
    let loadedUrl = hit.preferredUrl;

    for (const url of candidateUrls) {
      const fileRes = await fetchBody(ctx, url, {
        class: 'adapter',
        maxBytes: MAX_NOTICE_BYTES,
        state: 'ND',
      });
      if (fileRes.kind !== 'ok') {
        if (fileRes.kind === 'refused') refused.push(url);
        else failed.push(url);
        continue;
      }
      documents += 1;
      const decoded = await decodeNdNoticeFile(fileRes.bytes, fileRes.finalUrl);
      if (decoded !== null && decoded.trim() !== '') {
        loadedText = decoded;
        loadedUrl = fileRes.finalUrl;
        break;
      }
    }

    if (loadedText === null) {
      unread += 1;
      continue;
    }

    fullNotices.push({
      text: loadedText,
      sourceUrl: loadedUrl,
      publishedDate: hit.publishedDate,
      newspaper: hit.paper,
    });
  }

  if (opts.includeColumn === true) {
    const windowDays = opts.columnWindowDays ?? 60;
    const endMs = ctx.now.getTime();
    const startMs = endMs - windowDays * 24 * 60 * 60 * 1000;
    for (const q of queries) {
      const colRes = await fetchColumnNotices(
        { fetcher: ctx.fetcher, bucket: ctx.bucket },
        {
          words: q.query.replace(/"/gu, ''),
          stateName: 'North Dakota',
          stateCode: 'ND',
          startMs,
          endMs,
        },
      );
      if (!colRes.ok) continue;
      documents += colRes.pagesFetched;
      for (const notice of colRes.notices) {
        fullNotices.push({
          text: notice.body,
          sourceUrl: notice.url ?? 'https://api.column.us/',
          publishedDate: notice.publishedDate ?? null,
          newspaper: notice.newspaper,
          countyHint: notice.county ?? null,
        });
      }
    }
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory,
        url: refused[0] ?? ND_PUBLIC_NOTICES_SEARCH_URL,
        status: null,
      };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? ND_PUBLIC_NOTICES_SEARCH_URL };
  }

  const rollCallMeetings: NdRollCallMeeting[] = [];
  const allRows: DirectoryRow[] = [];

  for (const notice of fullNotices) {
    const rollCall = parseNdRollCallNotice(notice);
    if (rollCall !== null) {
      rollCallMeetings.push(rollCall);
    }

    const township = parseNdTownshipSignerNotice(notice, {
      readOn: ctx.today,
      floorDate: townshipFloorDate,
    });
    allRows.push(...township.rows);
    droppedContact += township.droppedContact;

    const abstractWriteIns = parseNdAbstractOfVotesNotice(notice, ctx.today);
    allRows.push(...abstractWriteIns.rows);
    droppedContact += abstractWriteIns.droppedContact;
  }

  const aggregatedRollCalls = aggregateNdRollCallMeetings(rollCallMeetings, ctx.today);
  allRows.push(...aggregatedRollCalls.rows);
  droppedContact += aggregatedRollCalls.droppedContact;

  // Deduplicate keeping newest asOf per unit+office+holder.
  const deduped = new Map<string, DirectoryRow>();
  for (const row of allRows) {
    const key = [
      row.unit.kind ?? '',
      row.unit.name.toLowerCase(),
      (row.unit.county ?? '').toLowerCase(),
      (row.officeTitle ?? '').toLowerCase(),
      (row.holder?.full ?? '').toLowerCase(),
    ].join('|');
    const prev = deduped.get(key);
    if (prev === undefined || (row.asOf ?? '') > (prev.asOf ?? '')) {
      deduped.set(key, row);
    }
  }

  const cleaned = cleanRows([...deduped.values()]);
  droppedContact += cleaned.droppedContact;

  const sortedRows = [...cleaned.rows].sort(
    (a, b) =>
      a.unit.name.localeCompare(b.unit.name) ||
      (a.unit.county ?? '').localeCompare(b.unit.county ?? '') ||
      (a.officeTitle ?? '').localeCompare(b.officeTitle ?? '') ||
      (a.holder?.full ?? '').localeCompare(b.holder?.full ?? ''),
  );

  return {
    kind: 'ok',
    directory,
    rows: sortedRows,
    counts: countsOf(sortedRows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
