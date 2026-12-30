// BoardBook public meeting portal school board reader (`boardbook-school-boards`).
//
// Reads public school board organization pages, meeting lists, and recent meeting minutes PDFs
// from `https://meetings.boardbook.org/Public` for the 1,132 uniquely matched school boards in
// `data/boardbook-boards.json` across 25 states.
//
// Workflow per matched board:
// 1. Fetch `https://meetings.boardbook.org/Public/Organization/<orgId>` to list meetings newest-first.
// 2. Open up to three recent regular meeting minutes pages to extract `DocumentViewerDocumentID`
//    and download `/Documents/DownloadPDF/<documentId>?org=<orgId>` strictly in memory
//    (`transientStream: true`).
// 3. Extract roll-call present and absent trustees across up to three consecutive meetings (so
//    absent members are not dropped by a single meeting's roll call), verify the meeting body is a
//    school board rather than a municipal council, enforce the board's seat capacity, and record
//    whether motions/votes carry named roll calls or count-only tallies.
// 4. Refuse ambiguous multi-state organization names unless confirmed by `data/boardbook-boards.json`,
//    a direct district website link, or explicit state and ZIP code from the meeting location.
// 5. Strip all personal contact data immediately in memory and validate every row through `cleanRows`.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { load } from 'cheerio';
import { z } from 'zod';
import { extractPdfLines, PdfUnreadable } from '../crawlers/text-pdf.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  containsAnyPii,
  extractMinutesRollCall,
  ocrPdfPages,
} from './audit-rosters/officer-page-extract.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  rowCarriesContact,
  words,
} from './state-local-rosters/types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  HolderName,
} from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['boardbook-school-boards'] as const;

export const BOARDBOOK_KEY = 'boardbook-school-boards';
export const BOARDBOOK_ORIGIN = 'https://meetings.boardbook.org';
export const BOARDBOOK_PUBLIC_URL = `${BOARDBOOK_ORIGIN}/Public`;

export const BOARDBOOK_SOURCE: DirectorySource = {
  key: BOARDBOOK_KEY,
  state: 'US',
  name: 'BoardBook Public School Board Meeting Portal',
  publisher: 'Local public school districts publishing meeting records on BoardBook',
  url: BOARDBOOK_PUBLIC_URL,
  hosts: ['meetings.boardbook.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: BOARDBOOK_PUBLIC_URL,
    sentence:
      'Public school board meeting lists and approved minutes PDFs published by local school districts on meetings.boardbook.org; streamed transiently in memory with all personal contact details stripped.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'asOf'],
  notes:
    'Walks the 1,132 uniquely matched public school boards in data/boardbook-boards.json across 25 states, follows organization pages to DocumentViewerDocumentID minutes PDFs, unions roll-call trustees across up to three recent regular meetings, rejects municipal non-school boards and ambiguous multi-state names, and strips all contact fields.',
};

const ALLOWED_BOARDBOOK_HOSTS: ReadonlySet<string> = new Set(['meetings.boardbook.org']);
const MAX_HTML_BYTES = 5_000_000;
const MAX_PDF_BYTES = 25_000_000;
const DEFAULT_MAX_MEETINGS = 3;
const DEFAULT_PACE_MS = 1_500;
const ORG_ID_RE = /^[A-Za-z0-9_-]{1,40}$/u;
const DOC_ID_RE = /^\d{1,12}$/u;

const BoardBookBoardSchema = z.strictObject({
  orgId: z.string().regex(ORG_ID_RE),
  portalName: z.string().min(2),
  state: z.string().regex(/^[A-Z]{2}$/u),
  unitKey: z.string().regex(/^census:\d{6}$/u),
  unitName: z.string().min(2),
  seats: z.number().int().positive().max(25).nullable(),
});

const BoardBookRegistrySchema = z.strictObject({
  version: z.literal(1),
  verified_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  portal: z.literal('BoardBook'),
  base_url: z.url(),
  boards: z.array(BoardBookBoardSchema),
});

export type BoardBookBoard = z.infer<typeof BoardBookBoardSchema>;

let cachedBoards: readonly BoardBookBoard[] | null = null;

/** Loads the 1,132 uniquely matched BoardBook school boards from `data/boardbook-boards.json`. */
export async function loadBoardBookBoards(): Promise<readonly BoardBookBoard[]> {
  if (cachedBoards !== null) return cachedBoards;
  const raw = await readFile(join(dataDir(), 'boardbook-boards.json'), 'utf8');
  const parsed = BoardBookRegistrySchema.parse(JSON.parse(raw));
  cachedBoards = parsed.boards;
  return cachedBoards;
}

/** Returns all verified BoardBook school boards belonging to a single state. */
export async function boardBookBoardsForState(state: string): Promise<readonly BoardBookBoard[]> {
  const code = state.trim().toUpperCase();
  const boards = await loadBoardBookBoards();
  return boards.filter((board) => board.state === code);
}

function isAllowedBoardBookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' && ALLOWED_BOARDBOOK_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/** Builds `https://meetings.boardbook.org/Public/Organization/<orgId>`. */
export function boardBookOrgUrl(orgId: string): string {
  const trimmed = orgId.trim();
  if (!ORG_ID_RE.test(trimmed)) {
    throw new Error(`Invalid BoardBook organization id: ${orgId}`);
  }
  return `${BOARDBOOK_ORIGIN}/Public/Organization/${encodeURIComponent(trimmed)}`;
}

/** Builds `https://meetings.boardbook.org/Documents/DownloadPDF/<documentId>?org=<orgId>`. */
export function boardBookDownloadPdfUrl(documentId: string, orgId: string): string {
  const doc = documentId.trim();
  const org = orgId.trim();
  if (!DOC_ID_RE.test(doc)) {
    throw new Error(`Invalid BoardBook document id: ${documentId}`);
  }
  if (!ORG_ID_RE.test(org)) {
    throw new Error(`Invalid BoardBook organization id: ${orgId}`);
  }
  return `${BOARDBOOK_ORIGIN}/Documents/DownloadPDF/${doc}?org=${encodeURIComponent(org)}`;
}

export type BoardBookPublicOrgEntry = {
  readonly orgId: string;
  readonly name: string;
  readonly orgUrl: string;
};

/** Parses the BoardBook public organization directory page (`/Public`). */
export function parseBoardBookOrganizationList(
  html: string,
  baseUrl = BOARDBOOK_PUBLIC_URL,
): readonly BoardBookPublicOrgEntry[] {
  const $ = load(html);
  const out: BoardBookPublicOrgEntry[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (!ALLOWED_BOARDBOOK_HOSTS.has(resolved.hostname.toLowerCase())) return;
    const match = /^\/Public\/Organization\/([A-Za-z0-9_-]{1,40})\/?$/iu.exec(resolved.pathname);
    const orgId = match?.[1]?.trim();
    if (!orgId || seen.has(orgId)) return;
    const name = words($(el).text());
    if (name === '' || containsAnyPii(name)) return;
    seen.add(orgId);
    out.push({
      orgId,
      name,
      orgUrl: boardBookOrgUrl(orgId),
    });
  });

  return out;
}

export type BoardBookDisambiguationInput = {
  readonly orgId: string;
  readonly portalName: string;
  readonly candidateStates: readonly string[];
  readonly meetingLocationState?: string | null;
  readonly meetingLocationZip?: string | null;
  readonly linkedFromDistrictState?: string | null;
};

export type BoardBookDisambiguationResult =
  | {
      readonly kind: 'matched';
      readonly state: string;
      readonly via: 'registry' | 'district_link' | 'location_zip';
    }
  | { readonly kind: 'ambiguous'; readonly reason: string };

const ZIP_STATE_PREFIXES: readonly (readonly [number, number, string])[] = [
  [10, 27, 'MA'],
  [28, 29, 'RI'],
  [30, 38, 'NH'],
  [39, 49, 'ME'],
  [50, 59, 'VT'],
  [60, 69, 'CT'],
  [70, 89, 'NJ'],
  [100, 149, 'NY'],
  [150, 196, 'PA'],
  [197, 199, 'DE'],
  [200, 205, 'DC'],
  [206, 219, 'MD'],
  [220, 246, 'VA'],
  [247, 268, 'WV'],
  [270, 289, 'NC'],
  [290, 299, 'SC'],
  [300, 319, 'GA'],
  [320, 349, 'FL'],
  [350, 369, 'AL'],
  [370, 385, 'TN'],
  [386, 397, 'MS'],
  [400, 427, 'KY'],
  [430, 459, 'OH'],
  [460, 479, 'IN'],
  [480, 499, 'MI'],
  [500, 528, 'IA'],
  [530, 549, 'WI'],
  [550, 567, 'MN'],
  [570, 577, 'SD'],
  [580, 588, 'ND'],
  [590, 599, 'MT'],
  [600, 629, 'IL'],
  [630, 658, 'MO'],
  [660, 679, 'KS'],
  [680, 693, 'NE'],
  [700, 714, 'LA'],
  [716, 729, 'AR'],
  [730, 749, 'OK'],
  [750, 799, 'TX'],
  [800, 816, 'CO'],
  [820, 831, 'WY'],
  [832, 838, 'ID'],
  [840, 847, 'UT'],
  [850, 865, 'AZ'],
  [870, 884, 'NM'],
  [889, 898, 'NV'],
  [900, 961, 'CA'],
  [967, 968, 'HI'],
  [970, 979, 'OR'],
  [980, 994, 'WA'],
  [995, 999, 'AK'],
];

function stateFromZipPrefix(zip: string): string | null {
  const m = /^(\d{3})\d{2}(?:-\d{4})?$/u.exec(zip.trim());
  if (!m?.[1]) return null;
  const prefix = Number(m[1]);
  for (const [lo, hi, st] of ZIP_STATE_PREFIXES) {
    if (prefix >= lo && prefix <= hi) return st;
  }
  return null;
}

/**
 * Resolves a BoardBook organization to a single state without ever guessing among ambiguous
 * multi-state names. Accepts a match only when:
 * 1. The `orgId` is present in the verified registry, OR
 * 2. The district's own verified website links to this BoardBook organization, OR
 * 3. The meeting location states both an explicit state code and a consistent 5-digit ZIP code.
 */
export function disambiguateBoardBookBoard(
  input: BoardBookDisambiguationInput,
  registryByOrgId: ReadonlyMap<string, BoardBookBoard>,
): BoardBookDisambiguationResult {
  const known = registryByOrgId.get(input.orgId.trim());
  if (known !== undefined) {
    return { kind: 'matched', state: known.state, via: 'registry' };
  }
  const candidates = new Set(input.candidateStates.map((s) => s.trim().toUpperCase()));
  if (input.linkedFromDistrictState) {
    const linked = input.linkedFromDistrictState.trim().toUpperCase();
    if (candidates.size === 0 || candidates.has(linked)) {
      return { kind: 'matched', state: linked, via: 'district_link' };
    }
  }
  if (input.meetingLocationState && input.meetingLocationZip) {
    const locState = input.meetingLocationState.trim().toUpperCase();
    const zipState = stateFromZipPrefix(input.meetingLocationZip);
    if (zipState === locState && (candidates.size === 0 || candidates.has(locState))) {
      return { kind: 'matched', state: locState, via: 'location_zip' };
    }
  }
  return {
    kind: 'ambiguous',
    reason: `Refused ambiguous BoardBook organization "${input.portalName}" across states [${[...candidates].sort().join(', ')}]`,
  };
}

export type BoardBookMeetingLink = {
  readonly meetingId: string;
  readonly date: string | null;
  readonly title: string;
  readonly isRegular: boolean;
  readonly minutesPageUrl: string | null;
  readonly directDownloadUrl: string | null;
  readonly agendaPageUrl: string | null;
};

const IRREGULAR_MEETING_RE =
  /\b(?:special|emergency|workshop|retreat|study\s+session|work\s+session|committee|hearing|executive\s+session|closed\s+session)\b/iu;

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

function parseMeetingDate(raw: string): string | null {
  const s = words(raw);
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(s);
  if (iso?.[1] && iso[2] && iso[3]) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const written =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      s,
    );
  if (written?.[1] && written[2] && written[3]) {
    const m = MONTHS[written[1].toLowerCase()];
    if (m) return `${written[3]}-${m}-${written[2].padStart(2, '0')}`;
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(s);
  if (slash?.[1] && slash[2] && slash[3]) {
    return `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
  }
  return null;
}

/**
 * Parses a BoardBook organization page (`/Public/Organization/<orgId>`) into meetings sorted
 * newest-first with their minutes viewer links, direct PDF download links, and agenda links.
 */
export function parseBoardBookMeetingList(
  html: string,
  orgId: string,
  baseUrl = BOARDBOOK_ORIGIN,
): readonly BoardBookMeetingLink[] {
  const $ = load(html);
  const byMeeting = new Map<
    string,
    {
      meetingId: string;
      date: string | null;
      title: string;
      minutesPageUrl: string | null;
      directDownloadUrl: string | null;
      agendaPageUrl: string | null;
    }
  >();

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (!ALLOWED_BOARDBOOK_HOSTS.has(resolved.hostname.toLowerCase())) return;
    const meetingParam = resolved.searchParams.get('meeting')?.trim() ?? '';
    const pathMatch =
      /^\/Public\/(Minutes|DownloadMinutes|Agenda|DownloadAgenda|PublicNotice)\/([A-Za-z0-9_-]{1,40})\/?$/iu.exec(
        resolved.pathname,
      );
    const kind = pathMatch?.[1]?.toLowerCase() ?? null;
    const linkOrg = pathMatch?.[2]?.trim() ?? orgId;
    if (kind === null || !/^\d{1,12}$/u.test(meetingParam)) return;
    if (linkOrg.toLowerCase() !== orgId.trim().toLowerCase()) return;

    const rowContainer = $(el).closest('tr, li, .meeting-row, .card, div');
    const contextText = words(rowContainer.text() || $(el).text());
    const date = parseMeetingDate(contextText);
    const linkText = words($(el).text());

    const existing = byMeeting.get(meetingParam) ?? {
      meetingId: meetingParam,
      date: null,
      title: '',
      minutesPageUrl: null,
      directDownloadUrl: null,
      agendaPageUrl: null,
    };

    if (existing.date === null && date !== null) existing.date = date;
    if (existing.title === '' && contextText !== '') {
      existing.title = contextText.slice(0, 160);
    } else if (existing.title === '' && linkText !== '') {
      existing.title = linkText;
    }

    if (kind === 'minutes') {
      existing.minutesPageUrl = resolved.href;
    } else if (kind === 'downloadminutes') {
      existing.directDownloadUrl = resolved.href;
    } else if (kind === 'agenda' || kind === 'downloadagenda') {
      existing.agendaPageUrl = existing.agendaPageUrl ?? resolved.href;
    }
    byMeeting.set(meetingParam, existing);
  });

  return [...byMeeting.values()]
    .map((m) => ({
      ...m,
      isRegular: !IRREGULAR_MEETING_RE.test(m.title),
    }))
    .sort((a, b) => {
      const da = a.date ?? '0000-00-00';
      const db = b.date ?? '0000-00-00';
      if (da !== db) return db < da ? -1 : 1;
      return Number(b.meetingId) - Number(a.meetingId);
    });
}

/**
 * Extracts `DocumentViewerDocumentID` from a BoardBook minutes viewer HTML page and builds the
 * official PDF download URL `/Documents/DownloadPDF/<documentId>?org=<orgId>`.
 */
export function extractBoardBookDocumentViewerId(html: string): string | null {
  const patterns: readonly RegExp[] = [
    /DocumentViewerDocumentID\s*[:=]\s*['"]?(\d{1,12})['"]?/iu,
    /name=["']DocumentViewerDocumentID["'][^>]*value=["'](\d{1,12})["']/iu,
    /value=["'](\d{1,12})["'][^>]*name=["']DocumentViewerDocumentID["']/iu,
    /data-document-viewer-id=["'](\d{1,12})["']/iu,
    /\/Documents\/DownloadPDF\/(\d{1,12})\b/iu,
  ];
  for (const re of patterns) {
    const match = re.exec(html);
    if (match?.[1] && DOC_ID_RE.test(match[1])) {
      return match[1];
    }
  }
  return null;
}

const MUNICIPAL_COUNCIL_RE =
  /\b(?:city\s+council|town\s+council|village\s+board|village\s+council|borough\s+council|board\s+of\s+aldermen|common\s+council|mayor\s+and\s+council|county\s+commissioners?)\b/iu;

const SCHOOL_BOARD_CONTEXT_RE =
  /\b(?:school\s+board|board\s+of\s+(?:education|trustees|school\s+directors|directors)|independent\s+school\s+district|\bisd\b|\bcisd\b|\bcusd\b|\busd\b|school\s+district|public\s+schools?|community\s+schools?|superintendent)\b/iu;

const SCHOOL_STAFF_TITLE_RE =
  /\b(?:superintendent|assistant\s+superintendent|associate\s+superintendent|deputy\s+superintendent|principal|assistant\s+principal|business\s+manager|chief\s+financial\s+officer|\bcfo\b|recording\s+secretary|board\s+secretary|minutes\s+clerk|district\s+clerk|attorney|legal\s+counsel|athletic\s+director|student\s+representative|visitor|guest)\b/iu;

export type BoardBookVoteSummary = {
  readonly motion: string;
  readonly kind: 'count_only' | 'named_roll_call';
  readonly ayes: number | null;
  readonly nays: number | null;
  readonly namedVoters: readonly string[];
};

const COUNT_VOTE_RE =
  /\b(?:motion\s+(?:carried|passed|approved|failed)|voted?|vote)\b[^.\n]{0,80}?\b(\d{1,2})\s*[-–to:]+\s*(\d{1,2})(?:\s*[-–to:]+\s*(\d{1,2}))?\b/giu;

const ROLL_CALL_VOTE_RE = /\b(?:roll\s+call\s+vote|ayes\s*:|yeas\s*:)\s*([^\n]{10,240})/giu;

/**
 * Extracts motion vote tallies from BoardBook minutes text, distinguishing count-only votes
 * (`"Motion carried 7-0"`) from named roll-call votes (`"Ayes: ..."`).
 */
export function extractBoardBookVotes(text: string): readonly BoardBookVoteSummary[] {
  const votes: BoardBookVoteSummary[] = [];

  ROLL_CALL_VOTE_RE.lastIndex = 0;
  let rollMatch: RegExpExecArray | null;
  while ((rollMatch = ROLL_CALL_VOTE_RE.exec(text)) !== null) {
    const raw = words(rollMatch[1] ?? '');
    if (raw === '' || containsAnyPii(raw)) continue;
    const namedVoters = raw
      .split(/[,;]+/u)
      .map((part) => words(part.replace(/\b(?:aye|yea|yes|nay|no|abstain)\b/giu, '')))
      .filter((part) => /^[A-Z][a-z]+(?:\s+[A-Z][a-z.'-]+){0,2}$/u.test(part));
    if (namedVoters.length > 0) {
      votes.push({
        motion: words(rollMatch[0]).slice(0, 140),
        kind: 'named_roll_call',
        ayes: namedVoters.length,
        nays: null,
        namedVoters,
      });
    }
  }

  COUNT_VOTE_RE.lastIndex = 0;
  let countMatch: RegExpExecArray | null;
  while ((countMatch = COUNT_VOTE_RE.exec(text)) !== null) {
    const ayes = Number(countMatch[1]);
    const nays = Number(countMatch[2]);
    if (!Number.isInteger(ayes) || !Number.isInteger(nays) || ayes > 25 || nays > 25) continue;
    votes.push({
      motion: words(countMatch[0]).slice(0, 140),
      kind: 'count_only',
      ayes,
      nays,
      namedVoters: [],
    });
  }

  return votes;
}

export type BoardBookMeetingDocument = {
  readonly meetingId: string;
  readonly date: string | null;
  readonly sourceUrl: string;
  readonly text: string;
};

export type BoardBookExtractionResult = {
  readonly status: 'seated' | 'rejected_non_school_body' | 'held_board_overflow' | 'no_roll_call';
  readonly rows: readonly DirectoryRow[];
  readonly latestMeetingDate: string | null;
  readonly meetingsUsed: number;
  readonly votes: readonly BoardBookVoteSummary[];
  readonly droppedPiiCount: number;
};

/**
 * Extracts sitting school board trustees by unioning roll-call present and absent members across
 * up to three consecutive BoardBook meeting minutes documents. Rejects municipal councils falsely
 * paired with a school district, excludes superintendents and district staff, enforces seat
 * capacity, and strips all personal contact data.
 */
export function extractBoardBookBoardMembers(
  board: BoardBookBoard,
  documents: readonly BoardBookMeetingDocument[],
  today: string,
): BoardBookExtractionResult {
  if (documents.length === 0) {
    return {
      status: 'no_roll_call',
      rows: [],
      latestMeetingDate: null,
      meetingsUsed: 0,
      votes: [],
      droppedPiiCount: 0,
    };
  }

  const ordered = [...documents].sort((a, b) => {
    const da = a.date ?? '0000-00-00';
    const db = b.date ?? '0000-00-00';
    return db < da ? -1 : db > da ? 1 : 0;
  });

  // Guard against municipal portals (e.g., "City of ...") falsely matched to a school district.
  const combinedHead = ordered.map((d) => d.text.slice(0, 2_000)).join('\n');
  if (MUNICIPAL_COUNCIL_RE.test(combinedHead) && !SCHOOL_BOARD_CONTEXT_RE.test(combinedHead)) {
    return {
      status: 'rejected_non_school_body',
      rows: [],
      latestMeetingDate: ordered[0]?.date ?? null,
      meetingsUsed: 0,
      votes: [],
      droppedPiiCount: 0,
    };
  }

  const memberMap = new Map<
    string,
    {
      readonly holder: HolderName;
      readonly role: string | null;
      readonly asOf: string | null;
      readonly sourceUrl: string;
      readonly quote: string;
    }
  >();
  const allVotes: BoardBookVoteSummary[] = [];
  let meetingsUsed = 0;
  let latestMeetingDate: string | null = null;

  for (const doc of ordered.slice(0, DEFAULT_MAX_MEETINGS)) {
    allVotes.push(...extractBoardBookVotes(doc.text));
    const roll = extractMinutesRollCall(doc.text);
    if (roll.isHandwrittenOrGarbled || roll.isGeneralAttendanceList) continue;
    if (roll.members.length === 0) continue;

    const effectiveDate = roll.minutesDate ?? doc.date;
    if (
      effectiveDate !== null &&
      (latestMeetingDate === null || effectiveDate > latestMeetingDate)
    ) {
      latestMeetingDate = effectiveDate;
    }

    let addedFromDoc = false;
    for (const member of roll.members) {
      if (member.role !== null && SCHOOL_STAFF_TITLE_RE.test(member.role)) continue;
      if (SCHOOL_STAFF_TITLE_RE.test(member.holder.full)) continue;
      if (containsAnyPii(member.holder.full) || containsAnyPii(member.quote)) continue;

      const key = `${member.holder.first ?? ''}|${member.holder.last ?? ''}`.toLowerCase();
      if (key === '|') continue;
      if (!memberMap.has(key)) {
        memberMap.set(key, {
          holder: member.holder,
          role: member.role,
          asOf: effectiveDate,
          sourceUrl: doc.sourceUrl,
          quote: member.quote,
        });
        addedFromDoc = true;
      }
    }
    if (addedFromDoc) meetingsUsed += 1;
  }

  if (memberMap.size === 0) {
    return {
      status: 'no_roll_call',
      rows: [],
      latestMeetingDate,
      meetingsUsed: 0,
      votes: allVotes,
      droppedPiiCount: 0,
    };
  }

  const maxSeats = board.seats !== null && board.seats >= 3 ? board.seats : 15;
  if (memberMap.size > maxSeats) {
    return {
      status: 'held_board_overflow',
      rows: [],
      latestMeetingDate,
      meetingsUsed,
      votes: allVotes,
      droppedPiiCount: 0,
    };
  }

  const unit: DirectoryUnit = {
    state: board.state,
    kind: 'school_district',
    name: board.unitName,
    county: null,
  };

  const rawRows: DirectoryRow[] = [];
  for (const member of memberMap.values()) {
    const row = directoryRow({
      directory: BOARDBOOK_KEY,
      unit,
      officeTitle: 'Board of Education Member',
      bodyName: 'Board of Education',
      holder: member.holder,
      role: member.role,
      selection: 'elected',
      asOf: member.asOf ?? latestMeetingDate,
      readOn: today,
      sourceUrl: member.sourceUrl,
      quote: member.quote,
    });
    if (!rowCarriesContact(row)) {
      rawRows.push(row);
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    status: cleaned.rows.length > 0 ? 'seated' : 'no_roll_call',
    rows: cleaned.rows,
    latestMeetingDate,
    meetingsUsed,
    votes: allVotes,
    droppedPiiCount: cleaned.droppedContact,
  };
}

async function streamBoardBookBytes(
  ctx: RunContext,
  state: string,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string; readonly networkError?: boolean }
> {
  if (!isAllowedBoardBookUrl(url)) {
    return { kind: 'fetch_error', url };
  }
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state,
      maxBytes,
      transientStream: true,
      followRedirect: isAllowedBoardBookUrl,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    const fail = failureOf(url, res);
    if (fail.kind === 'fetch_error' && res.kind === 'error' && res.reason === 'network') {
      return { ...fail, networkError: true };
    }
    return fail;
  }
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return {
    kind: 'ok',
    url: res.finalUrl,
    bytes: Buffer.concat(chunks),
  };
}

async function extractPdfTextWithOcrFallback(
  bytes: Uint8Array,
  ocrFallback?: (pdfBytes: Uint8Array) => Promise<readonly string[]>,
): Promise<string> {
  let text = '';
  try {
    const extracted = await extractPdfLines(bytes);
    text = extracted.text;
  } catch (error) {
    if (!(error instanceof PdfUnreadable)) {
      text = '';
    }
  }
  if (words(text).length >= 80) return text;
  const ocrPages = await (ocrFallback ?? ocrPdfPages)(bytes).catch(() => []);
  return ocrPages.length > 0 ? ocrPages.join('\n\f') : text;
}

export type BoardBookStateUnit = {
  readonly source_key: string;
  readonly state: string;
  readonly name: string;
};

export type ReadBoardBookOptions = {
  readonly boards?: readonly BoardBookBoard[];
  readonly maxBoards?: number;
  readonly maxMeetingsPerBoard?: number;
  readonly paceMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly extractPdfText?: (bytes: Uint8Array) => Promise<string>;
};

const defaultSleep = (ms: number): Promise<void> =>
  ms <= 0
    ? Promise.resolve()
    : new Promise((resolve) => {
        setTimeout(resolve, ms);
      });

/**
 * Walks BoardBook school boards matched to `units` in `state`:
 * Organization page -> newest regular meeting minutes -> `DocumentViewerDocumentID` ->
 * `/Documents/DownloadPDF/<id>?org=<orgId>` -> 3-meeting union roll call -> contact-free `DirectoryRead`.
 * Stops immediately on 403/429 refusal so the portal host is never hammered.
 */
export async function readBoardBookStateRosters(
  ctx: RunContext,
  state: string,
  units: readonly BoardBookStateUnit[],
  options: ReadBoardBookOptions = {},
): Promise<DirectoryRead | null> {
  const code = state.trim().toUpperCase();
  const unitKeys = new Set(units.filter((u) => u.state === code).map((u) => u.source_key));
  const allBoards = options.boards ?? (await boardBookBoardsForState(code));
  const matchedBoards = allBoards.filter(
    (board) => board.state === code && (unitKeys.size === 0 || unitKeys.has(board.unitKey)),
  );
  if (matchedBoards.length === 0) return null;

  const limit = options.maxBoards ?? matchedBoards.length;
  const maxMeetings = options.maxMeetingsPerBoard ?? DEFAULT_MAX_MEETINGS;
  const paceMs = options.paceMs ?? DEFAULT_PACE_MS;
  const sleep = options.sleep ?? defaultSleep;
  const readPdf =
    options.extractPdfText ?? ((bytes: Uint8Array) => extractPdfTextWithOcrFallback(bytes));

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedPii = 0;
  let requestCount = 0;
  let consecutiveNetworkErrors = 0;
  let lastWasNetworkError = false;

  const pace = async (): Promise<void> => {
    if (requestCount > 0 && paceMs > 0 && !lastWasNetworkError) await sleep(paceMs);
    requestCount += 1;
  };

  for (const board of matchedBoards.slice(0, Math.max(0, limit))) {
    await pace();
    const orgUrl = boardBookOrgUrl(board.orgId);
    const orgRes = await streamBoardBookBytes(ctx, code, orgUrl, MAX_HTML_BYTES);
    if (orgRes.kind === 'deferred') break;
    if (orgRes.kind === 'refused') {
      refused.push(orgRes.url);
      break;
    }
    if (orgRes.kind !== 'ok') {
      const isNetworkError = orgRes.networkError === true;
      lastWasNetworkError = isNetworkError;
      consecutiveNetworkErrors = isNetworkError ? consecutiveNetworkErrors + 1 : 0;
      failed.push(orgUrl);
      if (documents === 0 && consecutiveNetworkErrors >= 3) break;
      continue;
    }
    lastWasNetworkError = false;
    consecutiveNetworkErrors = 0;

    const orgHtml = Buffer.from(orgRes.bytes).toString('utf8');
    const meetings = parseBoardBookMeetingList(orgHtml, board.orgId);
    const candidateMeetings = meetings.filter(
      (m) => m.minutesPageUrl !== null || m.directDownloadUrl !== null,
    );
    const preferred = [
      ...candidateMeetings.filter((m) => m.isRegular),
      ...candidateMeetings.filter((m) => !m.isRegular),
    ].slice(0, maxMeetings);

    const meetingDocs: BoardBookMeetingDocument[] = [];
    let hostRefused = false;

    for (const meeting of preferred) {
      let pdfUrl = meeting.directDownloadUrl;
      if (pdfUrl === null && meeting.minutesPageUrl !== null) {
        await pace();
        const viewerRes = await streamBoardBookBytes(
          ctx,
          code,
          meeting.minutesPageUrl,
          MAX_HTML_BYTES,
        );
        if (viewerRes.kind === 'deferred') {
          hostRefused = true;
          break;
        }
        if (viewerRes.kind === 'refused') {
          refused.push(viewerRes.url);
          hostRefused = true;
          break;
        }
        if (viewerRes.kind !== 'ok') {
          failed.push(meeting.minutesPageUrl);
          continue;
        }
        const viewerHtml = Buffer.from(viewerRes.bytes).toString('utf8');
        const docId = extractBoardBookDocumentViewerId(viewerHtml);
        if (docId === null) continue;
        pdfUrl = boardBookDownloadPdfUrl(docId, board.orgId);
      }

      if (pdfUrl === null) continue;
      await pace();
      const pdfRes = await streamBoardBookBytes(ctx, code, pdfUrl, MAX_PDF_BYTES);
      if (pdfRes.kind === 'deferred') {
        hostRefused = true;
        break;
      }
      if (pdfRes.kind === 'refused') {
        refused.push(pdfRes.url);
        hostRefused = true;
        break;
      }
      if (pdfRes.kind !== 'ok') {
        failed.push(pdfUrl);
        continue;
      }
      documents += 1;
      const text = await readPdf(pdfRes.bytes);
      meetingDocs.push({
        meetingId: meeting.meetingId,
        date: meeting.date,
        sourceUrl: pdfUrl,
        text,
      });
    }

    if (hostRefused) break;

    const extracted = extractBoardBookBoardMembers(board, meetingDocs, ctx.today);
    droppedPii += extracted.droppedPiiCount;
    if (extracted.status === 'seated') {
      rows.push(...extracted.rows);
    } else if (extracted.status !== 'no_roll_call') {
      unreadLines.push(`BoardBook ${board.state} ${board.unitName}: ${extracted.status}`);
    }
  }

  if (rows.length === 0 && refused.length > 0 && failed.length === 0) {
    return {
      kind: 'refused',
      directory: BOARDBOOK_KEY,
      url: refused[0] ?? BOARDBOOK_PUBLIC_URL,
      status: 403,
    };
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory: BOARDBOOK_KEY,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      documents,
      droppedPii + cleaned.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines,
  };
}
