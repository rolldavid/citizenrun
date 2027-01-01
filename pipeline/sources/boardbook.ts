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
  selectRotatingSlice,
  words,
} from './state-local-rosters/types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  HolderName,
} from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['boardbook-school-boards', 'keystoneagenda-pa-schools'] as const;

export type BoardPortalKind = 'boardbook' | 'keystone';

export const BOARDBOOK_KEY = 'boardbook-school-boards';
export const BOARDBOOK_ORIGIN = 'https://meetings.boardbook.org';
export const BOARDBOOK_PUBLIC_URL = `${BOARDBOOK_ORIGIN}/Public`;

export const KEYSTONE_AGENDA_KEY = 'keystoneagenda-pa-schools';
export const KEYSTONE_AGENDA_ORIGIN = 'https://meetings.keystoneagenda.com';
export const KEYSTONE_AGENDA_PUBLIC_URL = `${KEYSTONE_AGENDA_ORIGIN}/Public`;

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

export const KEYSTONE_AGENDA_SOURCE: DirectorySource = {
  key: KEYSTONE_AGENDA_KEY,
  state: 'PA',
  name: 'Keystone Agenda Pennsylvania School Boards Meeting Portal',
  publisher: 'Pennsylvania school districts publishing meeting records on Keystone Agenda (PSBA)',
  url: KEYSTONE_AGENDA_PUBLIC_URL,
  hosts: ['meetings.keystoneagenda.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: KEYSTONE_AGENDA_PUBLIC_URL,
    sentence:
      'Public Pennsylvania school board meeting lists and approved minutes PDFs published on meetings.keystoneagenda.com; streamed transiently in memory with all personal contact details stripped.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'asOf'],
  notes:
    'Walks uniquely matched Pennsylvania school districts in data/keystone-pa-boards.json via the BoardBook meeting/minutes pipeline on meetings.keystoneagenda.com, strictly excluding test/trial orgs and keeping career centers, intermediate units, and charter schools separated from regular school district offices.',
};

const PORTAL_ORIGINS: Readonly<Record<BoardPortalKind, string>> = Object.freeze({
  boardbook: BOARDBOOK_ORIGIN,
  keystone: KEYSTONE_AGENDA_ORIGIN,
});

const ALLOWED_PORTAL_HOSTS: Readonly<Record<BoardPortalKind, ReadonlySet<string>>> = Object.freeze({
  boardbook: new Set(['meetings.boardbook.org']),
  keystone: new Set(['meetings.keystoneagenda.com']),
});
const MAX_HTML_BYTES = 5_000_000;
const MAX_PDF_BYTES = 25_000_000;
const DEFAULT_MAX_MEETINGS = 3;
const DEFAULT_PACE_MS = 1_500;
/** Default nightly rotating slice per state for BoardBook and Keystone Agenda portals. */
export const DEFAULT_BOARDBOOK_MAX_BOARDS = 60;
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

const KeystonePaBoardKindSchema = z.enum([
  'school_district',
  'career_center',
  'intermediate_unit',
  'charter_school',
]);

export type KeystonePaBoardKind = z.infer<typeof KeystonePaBoardKindSchema>;

const KeystonePaBoardSchema = z
  .strictObject({
    orgId: z.string().regex(ORG_ID_RE),
    portalName: z.string().min(2),
    state: z.literal('PA'),
    boardKind: KeystonePaBoardKindSchema,
    matchStatus: z.enum(['one', 'several', 'none']),
    unitKey: z
      .string()
      .regex(/^census:\d{6}$/u)
      .nullable(),
    unitName: z.string().min(2),
    seats: z.number().int().positive().max(25).nullable(),
  })
  .superRefine((row, ctx) => {
    // Career centers, intermediate units, and charter schools must never join to a regular school district office.
    if (row.boardKind !== 'school_district' && row.unitKey !== null) {
      ctx.addIssue({
        code: 'custom',
        message: `Non-district PA board ${row.portalName} (${row.boardKind}) must not carry a regular school district unitKey`,
      });
    }
  });

const KeystonePaRegistrySchema = z.strictObject({
  version: z.literal(1),
  verified_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
  portal: z.literal('Keystone Agenda'),
  base_url: z.url(),
  excluded_test_org_ids: z.array(z.string().regex(ORG_ID_RE)),
  boards: z.array(KeystonePaBoardSchema),
});

export type KeystonePaBoard = z.infer<typeof KeystonePaBoardSchema>;

let cachedBoards: readonly BoardBookBoard[] | null = null;
let cachedKeystoneBoards: readonly KeystonePaBoard[] | null = null;

/** Loads the 1,132 uniquely matched BoardBook school boards from `data/boardbook-boards.json`. */
export async function loadBoardBookBoards(): Promise<readonly BoardBookBoard[]> {
  if (cachedBoards !== null) return cachedBoards;
  const raw = await readFile(join(dataDir(), 'boardbook-boards.json'), 'utf8');
  const parsed = BoardBookRegistrySchema.parse(JSON.parse(raw));
  cachedBoards = parsed.boards;
  return cachedBoards;
}

/** Loads the Pennsylvania Keystone Agenda boards from `data/keystone-pa-boards.json` with strict validation. */
export async function loadKeystonePaBoards(): Promise<readonly KeystonePaBoard[]> {
  if (cachedKeystoneBoards !== null) return cachedKeystoneBoards;
  const raw = await readFile(join(dataDir(), 'keystone-pa-boards.json'), 'utf8');
  const parsed = KeystonePaRegistrySchema.parse(JSON.parse(raw));
  cachedKeystoneBoards = parsed.boards;
  return cachedKeystoneBoards;
}

/** Returns all verified BoardBook school boards belonging to a single state. */
export async function boardBookBoardsForState(state: string): Promise<readonly BoardBookBoard[]> {
  const code = state.trim().toUpperCase();
  const boards = await loadBoardBookBoards();
  return boards.filter((board) => board.state === code);
}

/** Returns true only when `rawUrl` is HTTPS on the exact host belonging to `portal`. */
export function isAllowedPortalUrl(rawUrl: string, portal: BoardPortalKind = 'boardbook'): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'https:' &&
      ALLOWED_PORTAL_HOSTS[portal].has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/** Builds `<origin>/Public/Organization/<orgId>` for BoardBook or Keystone Agenda. */
export function boardBookOrgUrl(orgId: string, portal: BoardPortalKind = 'boardbook'): string {
  const trimmed = orgId.trim();
  if (!ORG_ID_RE.test(trimmed)) {
    throw new Error(`Invalid BoardBook organization id: ${orgId}`);
  }
  return `${PORTAL_ORIGINS[portal]}/Public/Organization/${encodeURIComponent(trimmed)}`;
}

/** Builds `https://meetings.keystoneagenda.com/Public/Organization/<orgId>`. */
export function keystoneOrgUrl(orgId: string): string {
  return boardBookOrgUrl(orgId, 'keystone');
}

/** Builds `<origin>/Documents/DownloadPDF/<documentId>?org=<orgId>` for BoardBook or Keystone Agenda. */
export function boardBookDownloadPdfUrl(
  documentId: string,
  orgId: string,
  portal: BoardPortalKind = 'boardbook',
): string {
  const doc = documentId.trim();
  const org = orgId.trim();
  if (!DOC_ID_RE.test(doc)) {
    throw new Error(`Invalid BoardBook document id: ${documentId}`);
  }
  if (!ORG_ID_RE.test(org)) {
    throw new Error(`Invalid BoardBook organization id: ${orgId}`);
  }
  return `${PORTAL_ORIGINS[portal]}/Documents/DownloadPDF/${doc}?org=${encodeURIComponent(org)}`;
}

/** Builds `https://meetings.keystoneagenda.com/Documents/DownloadPDF/<documentId>?org=<orgId>`. */
export function keystoneDownloadPdfUrl(documentId: string, orgId: string): string {
  return boardBookDownloadPdfUrl(documentId, orgId, 'keystone');
}

export type BoardBookPublicOrgEntry = {
  readonly orgId: string;
  readonly name: string;
  readonly orgUrl: string;
};

/** Parses the BoardBook or Keystone Agenda public organization directory page (`/Public`). */
export function parseBoardBookOrganizationList(
  html: string,
  baseUrl?: string,
  portal: BoardPortalKind = 'boardbook',
): readonly BoardBookPublicOrgEntry[] {
  const effectiveBase = baseUrl ?? `${PORTAL_ORIGINS[portal]}/Public`;
  const allowedHosts = ALLOWED_PORTAL_HOSTS[portal];
  const $ = load(html);
  const out: BoardBookPublicOrgEntry[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') return;
    let resolved: URL;
    try {
      resolved = new URL(href, effectiveBase);
    } catch {
      return;
    }
    if (!allowedHosts.has(resolved.hostname.toLowerCase())) return;
    const match = /^\/Public\/Organization\/([A-Za-z0-9_-]{1,40})\/?$/iu.exec(resolved.pathname);
    const orgId = match?.[1]?.trim();
    if (!orgId || seen.has(orgId)) return;
    const name = words($(el).text());
    if (name === '' || containsAnyPii(name)) return;
    seen.add(orgId);
    out.push({
      orgId,
      name,
      orgUrl: boardBookOrgUrl(orgId, portal),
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
  readonly time: string | null;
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

function parseMeetingTime(raw: string): string | null {
  const s = words(raw);
  const ampm = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(s);
  if (ampm?.[1] && ampm[3]) {
    let hour = Number(ampm[1]);
    const minute = ampm[2] ?? '00';
    const isPm = ampm[3].toLowerCase().startsWith('p');
    if (isPm && hour < 12) hour += 12;
    if (!isPm && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${minute}`;
  }
  const h24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/u.exec(s);
  if (h24?.[1] && h24[2]) {
    return `${h24[1].padStart(2, '0')}:${h24[2]}`;
  }
  return null;
}

/**
 * Parses a BoardBook or Keystone Agenda organization page (`/Public/Organization/<orgId>`) into
 * meetings sorted newest-first with minutes viewer links, direct PDF links, and agenda links.
 */
export function parseBoardBookMeetingList(
  html: string,
  orgId: string,
  baseUrl?: string,
  portal: BoardPortalKind = 'boardbook',
): readonly BoardBookMeetingLink[] {
  const effectiveBase = baseUrl ?? PORTAL_ORIGINS[portal];
  const allowedHosts = ALLOWED_PORTAL_HOSTS[portal];
  const $ = load(html);
  const byMeeting = new Map<
    string,
    {
      meetingId: string;
      date: string | null;
      time: string | null;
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
      resolved = new URL(href, effectiveBase);
    } catch {
      return;
    }
    if (!allowedHosts.has(resolved.hostname.toLowerCase())) return;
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
    const time = parseMeetingTime(contextText);
    const linkText = words($(el).text());

    const existing = byMeeting.get(meetingParam) ?? {
      meetingId: meetingParam,
      date: null,
      time: null,
      title: '',
      minutesPageUrl: null,
      directDownloadUrl: null,
      agendaPageUrl: null,
    };

    if (existing.date === null && date !== null) existing.date = date;
    if (existing.time === null && time !== null) existing.time = time;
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
 * Extracts `DocumentViewerDocumentID` or `NewDocumentViewerDocumentID` (by `id=` or `name=`
 * attribute or script assignment) from a BoardBook / Keystone Agenda minutes viewer HTML page
 * so callers can download `/Documents/DownloadPDF/<documentId>?org=<orgId>`.
 */
export function extractBoardBookDocumentViewerId(html: string): string | null {
  const patterns: readonly RegExp[] = [
    /(?:New)?DocumentViewerDocumentID\s*[:=]\s*['"]?(\d{1,12})['"]?/iu,
    /(?:name|id)=["'](?:New)?DocumentViewerDocumentID["'][^>]*value=["'](\d{1,12})["']/iu,
    /value=["'](\d{1,12})["'][^>]*(?:name|id)=["'](?:New)?DocumentViewerDocumentID["']/iu,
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

const INLINE_MINUTES_CUE_RE =
  /\b(?:present|absent|roll\s+call|minutes|board\s+of\s+(?:trustees|education|school\s+directors))\b/iu;

/**
 * Extracts inline HTML minutes text directly from a BoardBook / Keystone Agenda meeting minutes
 * page when the district publishes minutes as inline HTML text instead of a separate PDF document.
 * Strips navigation, scripts, forms, and style elements while preserving line boundaries.
 */
export function extractBoardBookInlineMinutesText(html: string): string | null {
  const $ = load(html);
  $('script, style, noscript, nav, header, footer, form, select, option, button, input').remove();
  const container = $(
    '.minutes-content, .minutes-body, #minutes, #minutesContent, .meeting-minutes, .agenda-minutes, .minutes-text, main, article, #content',
  ).first();
  const root = container.length > 0 ? container : $('body');
  if (root.length === 0) return null;

  root.find('br').replaceWith('\n');
  root.find('p, div, li, tr, h1, h2, h3, h4, h5, h6').each((_idx, el) => {
    $(el).prepend('\n');
    $(el).append('\n');
  });

  const lines = root
    .text()
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line !== '');
  const text = lines.join('\n');
  if (text.length < 40 || !INLINE_MINUTES_CUE_RE.test(text)) {
    return null;
  }
  return text;
}

/**
 * BoardBook schedules nightly maintenance from midnight to 5:00 AM Central (`06:00` to `11:00 UTC`).
 * Returns true when `now` falls inside `[06:00, 11:00) UTC`.
 */
export function isBoardBookMaintenanceWindow(now: Date): boolean {
  const utcHour = now.getUTCHours();
  return utcHour >= 6 && utcHour < 11;
}

const MUNICIPAL_COUNCIL_RE =
  /\b(?:city\s+council|town\s+council|village\s+board|village\s+council|borough\s+council|board\s+of\s+aldermen|common\s+council|mayor\s+and\s+council|county\s+commissioners?)\b/iu;

const SCHOOL_BOARD_CONTEXT_RE =
  /\b(?:school\s+board|board\s+of\s+(?:education|trustees|school\s+directors|directors)|independent\s+school\s+district|\bisd\b|\bcisd\b|\bcusd\b|\busd\b|school\s+district|public\s+schools?|community\s+schools?|superintendent)\b/iu;

const SCHOOL_STAFF_TITLE_RE =
  /\b(?:superintendent|assistant\s+superintendent|associate\s+superintendent|deputy\s+superintendent|principal|assistant\s+principal|business\s+manager|chief\s+financial\s+officer|\bcfo\b|recording\s+secretary|executive\s+secretary|administrative\s+secretary|board\s+secretary|minutes\s+clerk|district\s+clerk|attorney|legal\s+counsel|athletic\s+director|student\s+representative|visitor|guest)\b/iu;

const BOARD_OFFICER_ROLE_LABEL_RE =
  /^(?:Board\s+)?(President|Vice\s*[- ]?President|Chair(?:man|woman|person)?|Vice\s*[- ]?Chair(?:man|woman|person)?|Secretary|Treasurer|Trustee|Member|Director)$/iu;

const ROLL_CALL_BLOCK_HEADER_RE =
  /^\s*(?:(?:Board\s+)?(?:Members?|Trustees?|Directors?)\s+)?(Present|Absent|Excused)\s*:\s*$/iu;

const ROLL_CALL_INLINE_HEADER_RE =
  /^\s*(?:(?:Roll\s+Call\s*[:-]?\s*)?(?:(?:Board\s+)?(?:Members?|Trustees?|Directors?)\s+)?)(Present|Absent|Excused)\s*[:-]\s*(.+)$/iu;

const INLINE_STAFF_SUFFIX_RE =
  /^[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}(?:\s+(?:Jr\.?|Sr\.?|II|III|IV))?\s*,\s*(?:Board\s+|District\s+|School\s+)?(?:Assistant\s+|Associate\s+|Deputy\s+)?(?:Superintendent|Principal|Business\s+Manager|Chief\s+Financial\s+Officer|CFO|Recording\s+Secretary|Executive\s+Secretary|Administrative\s+Secretary|Board\s+Secretary|Minutes\s+Clerk|District\s+Clerk|Attorney|Legal\s+Counsel|Athletic\s+Director|Student\s+Representative|Visitor|Guest)\b.*$/iu;

function normalizeRollCallSegment(segment: string): string {
  const parts = segment
    .split(/\s*;\s*/u)
    .map((p) => words(p))
    .filter(Boolean);
  const kept: string[] = [];

  for (const part of parts) {
    if (INLINE_STAFF_SUFFIX_RE.test(part)) continue;
    // Handle comma-separated "Name, Role" entries (e.g. "Avery Vance, President" or "Samira Patel, Superintendent")
    const commaTokens = part.split(/\s*,\s*/u).map((t) => words(t));
    const rebuilt: string[] = [];
    for (let i = 0; i < commaTokens.length; i += 1) {
      const token = commaTokens[i] ?? '';
      if (token === '') continue;
      const next = commaTokens[i + 1];
      if (next !== undefined && SCHOOL_STAFF_TITLE_RE.test(next)) {
        // Drop both the staff member's name and their staff title.
        i += 1;
        continue;
      }
      if (next !== undefined && BOARD_OFFICER_ROLE_LABEL_RE.test(next)) {
        rebuilt.push(`${token} (${next})`);
        i += 1;
        continue;
      }
      if (SCHOOL_STAFF_TITLE_RE.test(token)) continue;
      rebuilt.push(token);
    }
    if (rebuilt.length > 0) {
      kept.push(rebuilt.join(', '));
    }
  }
  return kept.join('; ');
}

/**
 * Normalizes BoardBook meeting minutes text before roll-call extraction:
 * - Collapses multi-line `Present:` / `Absent:` blocks into semicolon-separated clauses.
 * - Drops `"Name, StaffTitle"` entries (Superintendent, Attorney, Recording Secretary, Principal, etc.)
 *   before comma splitting so staff listed inside a `"Present:"` line are never seated as trustees.
 * - Converts `"Name, BoardOfficerRole"` pairs into `"Name (Role)"` so officer titles stay attached.
 */
export function normalizeBoardBookMinutesText(rawText: string): string {
  const rawLines = rawText.split(/\r?\n/u);
  const out: string[] = [];

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = words(rawLines[i] ?? '');
    if (line === '') {
      out.push('');
      continue;
    }

    const blockHeader = ROLL_CALL_BLOCK_HEADER_RE.exec(line);
    if (blockHeader?.[1] !== undefined) {
      const label = blockHeader[1];
      const blockItems: string[] = [];
      let j = i + 1;
      for (; j < rawLines.length; j += 1) {
        const nextLine = words(rawLines[j] ?? '');
        if (nextLine === '') break;
        if (
          ROLL_CALL_BLOCK_HEADER_RE.test(nextLine) ||
          ROLL_CALL_INLINE_HEADER_RE.test(nextLine) ||
          /^(?:Also\s+Present|Staff\s+Present|Guests?|Visitors?|Call\s+to\s+Order|Motion|Agenda|Item\s+\d|Approval\s+of)/iu.test(
            nextLine,
          )
        ) {
          break;
        }
        if (nextLine.length > 100) break;
        blockItems.push(nextLine);
      }
      if (blockItems.length > 0) {
        const normalized = normalizeRollCallSegment(blockItems.join('; '));
        if (normalized !== '') {
          out.push(`${label}: ${normalized}`);
        }
        i = j - 1;
        continue;
      }
    }

    const inlineMatch = ROLL_CALL_INLINE_HEADER_RE.exec(line);
    if (inlineMatch?.[1] !== undefined && inlineMatch[2] !== undefined) {
      const normalized = normalizeRollCallSegment(inlineMatch[2]);
      if (normalized !== '') {
        out.push(`${inlineMatch[1]}: ${normalized}`);
      }
      continue;
    }

    out.push(line);
  }

  return out.join('\n');
}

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

const BLANK_VOTE_FORM_RE =
  /(?:_{3,}|(?:yes|ayes?|yeas?|no|nays?|noes?|abstain)\s*[:|]\s*(?:_{2,}|-{2,}|\[\s*\]|\(\s*\)|$)|\|\s*(?:yes|aye|yea)\s*\|\s*(?:no|nay)\s*\|\s*(?:\r?\n\s*\|\s*[A-Za-z .'-]+\s*\|\s*\|\s*\|))/imu;

/**
 * Returns true when a minutes excerpt looks like a blank vote form or empty Yes/No table
 * containing underscore placeholders or empty vote cells.
 */
export function isBlankMinutesVoteForm(text: string): boolean {
  if (/_{3,}/u.test(text)) return true;
  if (BLANK_VOTE_FORM_RE.test(text)) return true;
  const lines = text.split(/\r?\n/u);
  let emptyCellRows = 0;
  for (const line of lines) {
    // Markdown/text table row like `| Alex Mercer |   |   |` with blank Yes/No cells.
    if (/^\s*\|[^|]+\|\s*\|\s*(?:\|\s*)?$/u.test(line)) {
      emptyCellRows += 1;
    }
    // Tab-separated row with member name followed by empty Yes/No columns (`Alex Mercer\t\t`).
    if (/^\s*[A-Z][a-z]+\s+[A-Z][a-z]+\t\s*\t\s*$/u.test(line)) {
      emptyCellRows += 1;
    }
  }
  return emptyCellRows >= 2;
}

/**
 * Extracts motion vote tallies from BoardBook / Keystone Agenda minutes text, distinguishing
 * count-only votes (`"Motion carried 7-0"`) from named roll-call votes (`"Ayes: ..."`).
 * Drops blank minutes forms and empty Yes/No vote tables so unfilled cells are never read as votes.
 */
export function extractBoardBookVotes(text: string): readonly BoardBookVoteSummary[] {
  const votes: BoardBookVoteSummary[] = [];

  // Filter out blank form blocks / paragraphs containing underscore blanks or empty Yes/No tables.
  const safeBlocks = text
    .split(/\n\s*\n/u)
    .filter((block) => !isBlankMinutesVoteForm(block))
    .join('\n\n');
  if (safeBlocks.trim() === '') return votes;

  ROLL_CALL_VOTE_RE.lastIndex = 0;
  let rollMatch: RegExpExecArray | null;
  while ((rollMatch = ROLL_CALL_VOTE_RE.exec(safeBlocks)) !== null) {
    if (isBlankMinutesVoteForm(rollMatch[0])) continue;
    const raw = words(rollMatch[1] ?? '');
    if (raw === '' || containsAnyPii(raw)) continue;
    // Guard against an empty Yes/Ayes line followed immediately by `No:` or `Vote:` on the same line.
    if (/^(?:no|nays?|noes?|abstain|absent|vote|motion)\b/iu.test(raw)) continue;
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
  while ((countMatch = COUNT_VOTE_RE.exec(safeBlocks)) !== null) {
    if (isBlankMinutesVoteForm(countMatch[0])) continue;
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

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export type BoardBookRegularSchedule = {
  readonly weekday: (typeof WEEKDAY_NAMES)[number];
  readonly weeks: string;
  readonly hour: string | null;
  readonly datesUsed: number;
  readonly shareThatFits: number;
};

/**
 * Derives a school board's recurring regular meeting schedule (weekday, week-of-month pattern,
 * and local hour) from listed regular board meetings on BoardBook or Keystone Agenda.
 */
export function extractBoardBookRegularMeetingSchedule(
  meetings: readonly Pick<BoardBookMeetingLink, 'date' | 'time' | 'isRegular'>[],
  minDates = 4,
): BoardBookRegularSchedule | null {
  const regular = meetings.filter(
    (m): m is Pick<BoardBookMeetingLink, 'date' | 'time' | 'isRegular'> & { date: string } =>
      m.isRegular && m.date !== null && /^\d{4}-\d{2}-\d{2}$/u.test(m.date),
  );
  if (regular.length < minDates) return null;

  const uniqueByDate = new Map<string, string | null>();
  for (const m of regular) {
    if (!uniqueByDate.has(m.date)) {
      uniqueByDate.set(m.date, m.time ?? null);
    }
  }
  const dates = [...uniqueByDate.entries()];
  if (dates.length < minDates) return null;

  const weekdayCounts = new Map<number, number>();
  const weekCountsByDay = new Map<number, Map<number, number>>();
  const hourCounts = new Map<string, number>();

  for (const [iso, time] of dates) {
    const dt = new Date(`${iso}T12:00:00Z`);
    if (Number.isNaN(dt.getTime())) continue;
    const dow = dt.getUTCDay();
    const wom = Math.floor((dt.getUTCDate() - 1) / 7) + 1;
    weekdayCounts.set(dow, (weekdayCounts.get(dow) ?? 0) + 1);
    const byWom = weekCountsByDay.get(dow) ?? new Map<number, number>();
    byWom.set(wom, (byWom.get(wom) ?? 0) + 1);
    weekCountsByDay.set(dow, byWom);
    if (time !== null) {
      hourCounts.set(time, (hourCounts.get(time) ?? 0) + 1);
    }
  }

  let bestDow = -1;
  let bestDowCount = 0;
  for (const [dow, count] of weekdayCounts.entries()) {
    if (count > bestDowCount) {
      bestDow = dow;
      bestDowCount = count;
    }
  }
  if (bestDow < 0) return null;

  const womMap = weekCountsByDay.get(bestDow) ?? new Map<number, number>();
  const activeWeeks = [...womMap.entries()]
    .filter(([, count]) => count >= Math.max(2, Math.floor(dates.length * 0.2)))
    .map(([wom]) => wom)
    .sort((a, b) => a - b);

  const selectedWeeks =
    activeWeeks.length > 0
      ? activeWeeks
      : [[...womMap.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 1];

  let matchingCount = 0;
  for (const wom of selectedWeeks) {
    matchingCount += womMap.get(wom) ?? 0;
  }
  const shareThatFits = Number((matchingCount / dates.length).toFixed(2));
  if (shareThatFits < 0.7) return null;

  const weeksLabel =
    selectedWeeks.length >= 4 &&
    selectedWeeks.includes(1) &&
    selectedWeeks.includes(2) &&
    selectedWeeks.includes(3) &&
    selectedWeeks.includes(4)
      ? 'every'
      : selectedWeeks.join('+');

  let bestHour: string | null = null;
  let bestHourCount = 0;
  for (const [hour, count] of hourCounts.entries()) {
    if (count > bestHourCount) {
      bestHour = hour;
      bestHourCount = count;
    }
  }

  return {
    weekday: WEEKDAY_NAMES[bestDow] ?? 'Monday',
    weeks: weeksLabel,
    hour: bestHour,
    datesUsed: dates.length,
    shareThatFits,
  };
}

export type KeystoneOathOrVacancySignal = {
  readonly kind: 'december_oath_of_office' | 'resignation_or_vacancy';
  readonly meetingDate: string | null;
  readonly sourceUrl: string;
  readonly personNames: readonly string[];
  readonly excerpt: string;
  /** Always true: December oath-of-office or vacancy signals must be verified before updating holders. */
  readonly requiresVerification: true;
};

const OATH_SIGNAL_RE =
  /\b(?:oath\s+of\s+office|sworn\s+in|swearing[- ]in|administered\s+the\s+oath|took\s+the\s+oath|reorganization\s+meeting)\b/iu;

const VACANCY_SIGNAL_RE =
  /\b(?:resign(?:ed|ation)|declar(?:ed|ing)\s+a?\s*vacancy|board\s+vacancy|vacant\s+seat|seat\s+vacated|appointed\s+to\s+fill\s+(?:the\s+)?vacancy|accepted\s+the\s+resignation)\b/iu;

const SIGNAL_PERSON_NAME_RE =
  /\b(?:(?:Mr|Mrs|Ms|Dr|Director|Member|Trustee)\.?\s+)?([A-Z][a-z]+(?:\s+[A-Z]\.)?\s+[A-Z][a-z]+(?:-[A-Z][a-z]+)?)\b/gu;

const SIGNAL_NON_PERSON_RE =
  /\b(?:School\s+District|Board\s+of|Reorganization\s+Meeting|Oath\s+of|Public\s+Schools|Regular\s+Meeting|Executive\s+Session|Pennsylvania\s+School|December|January|February|March|April|May|June|July|August|September|October|November)\b/iu;

function extractSafePersonNames(sentence: string): readonly string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  SIGNAL_PERSON_NAME_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SIGNAL_PERSON_NAME_RE.exec(sentence)) !== null) {
    const candidate = words(m[1] ?? '');
    if (
      candidate === '' ||
      SIGNAL_NON_PERSON_RE.test(candidate) ||
      SCHOOL_STAFF_TITLE_RE.test(candidate) ||
      containsAnyPii(candidate)
    ) {
      continue;
    }
    const key = candidate.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(candidate);
    }
  }
  return out;
}

/**
 * Extracts Pennsylvania school board December oath-of-office / swearing-in signals and
 * resignation / vacancy signals from Keystone Agenda minutes text.
 * Every emitted signal carries `requiresVerification: true` so a December oath updates a holder
 * ONLY after an explicit check.
 */
export function extractKeystoneOathAndVacancySignals(
  text: string,
  opts: { readonly meetingDate: string | null; readonly sourceUrl: string },
): readonly KeystoneOathOrVacancySignal[] {
  const signals: KeystoneOathOrVacancySignal[] = [];
  const lines = text
    .split(/(?<=[.!?])\s+|\r?\n+/u)
    .map((line) => words(line))
    .filter((line) => line.length >= 12);

  const isDecember =
    (opts.meetingDate !== null && opts.meetingDate.slice(5, 7) === '12') ||
    /\bDec(?:ember)?\.?\s+\d{1,2},?\s+20\d{2}\b/iu.test(text.slice(0, 1_500));

  for (const line of lines) {
    if (containsAnyPii(line)) continue;
    if (
      OATH_SIGNAL_RE.test(line) &&
      (isDecember || /\boath\s+of\s+office|sworn\s+in\b/iu.test(line))
    ) {
      signals.push({
        kind: 'december_oath_of_office',
        meetingDate: opts.meetingDate,
        sourceUrl: opts.sourceUrl,
        personNames: extractSafePersonNames(line),
        excerpt: line.slice(0, 220),
        requiresVerification: true,
      });
    }
    if (VACANCY_SIGNAL_RE.test(line)) {
      signals.push({
        kind: 'resignation_or_vacancy',
        meetingDate: opts.meetingDate,
        sourceUrl: opts.sourceUrl,
        personNames: extractSafePersonNames(line),
        excerpt: line.slice(0, 220),
        requiresVerification: true,
      });
    }
  }

  return signals;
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
  directoryKey: string = BOARDBOOK_KEY,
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
    const roll = extractMinutesRollCall(normalizeBoardBookMinutesText(doc.text));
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
      directory: directoryKey,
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
  portal: BoardPortalKind = 'boardbook',
): Promise<
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string; readonly networkError?: boolean }
> {
  if (!isAllowedPortalUrl(url, portal)) {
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
      followRedirect: (nextUrl) => isAllowedPortalUrl(nextUrl, portal),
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

export type BoardBookMergeRow =
  | { readonly unit: { readonly name: string }; readonly sourceUrl: string }
  | { readonly unit_name: string; readonly source_url: string };

/** Extracts the BoardBook / Keystone Agenda organization ID from a portal URL, when present. */
export function boardBookOrgIdOfUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const orgParam = parsed.searchParams.get('org')?.trim();
    if (orgParam && ORG_ID_RE.test(orgParam)) return orgParam;
    const match =
      /^\/Public\/(?:Organization|Minutes|DownloadMinutes|Agenda|DownloadAgenda)\/([A-Za-z0-9_-]{1,40})\/?$/iu.exec(
        parsed.pathname,
      );
    if (match?.[1] && ORG_ID_RE.test(match[1])) return match[1];
  } catch {
    // Fall through to unit-name key.
  }
  return null;
}

/** Stable per-board merge key for a BoardBook or Keystone Agenda row. */
export function boardBookRowBoardKey(row: BoardBookMergeRow): string {
  const url = 'sourceUrl' in row ? row.sourceUrl : row.source_url;
  const orgId = boardBookOrgIdOfUrl(url);
  if (orgId !== null) return `org:${orgId.toLowerCase()}`;
  const unitName = 'unit' in row ? row.unit.name : row.unit_name;
  return `unit:${words(unitName).toLowerCase()}`;
}

/**
 * Selects a deterministic daily rotating slice of up to `maxBoards` (default 60) from `boards`,
 * advancing by `maxBoards` each UTC day and wrapping cleanly around `boards.length`.
 */
export function selectBoardBookRotatingSlice<T>(
  boards: readonly T[],
  maxBoards: number = DEFAULT_BOARDBOOK_MAX_BOARDS,
  today: string = new Date().toISOString().slice(0, 10),
): readonly T[] {
  return selectRotatingSlice(boards, maxBoards, today);
}

/**
 * Merges freshly fetched BoardBook / Keystone Agenda slice rows with previously stored rows:
 * replaces only boards present in `freshRows` (or explicitly listed in `replacedBoardKeys`)
 * and preserves all stored rows for unvisited boards so officeholders are never dropped.
 */
export function mergeBoardBookRows<T extends BoardBookMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
  replacedBoardKeys?: ReadonlySet<string>,
): T[] {
  const replaced = new Set<string>(replacedBoardKeys ?? []);
  for (const row of freshRows) {
    replaced.add(boardBookRowBoardKey(row));
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (replaced.has(boardBookRowBoardKey(row))) continue;
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

export type ReadBoardBookOptions = {
  readonly boards?: readonly BoardBookBoard[];
  readonly maxBoards?: number;
  /** When true (default), rotates `maxBoards` across UTC days when `matchedBoards.length > maxBoards`. */
  readonly rotateByDay?: boolean;
  /** Optional previously retained rows to merge with tonight's slice so unvisited boards are preserved. */
  readonly priorRows?: readonly DirectoryRow[];
  /** Bypass the 06:00–11:00 UTC BoardBook nightly maintenance window guard (tests only). */
  readonly ignoreMaintenanceWindow?: boolean;
  readonly maxMeetingsPerBoard?: number;
  readonly paceMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly extractPdfText?: (bytes: Uint8Array) => Promise<string>;
};

export type ReadKeystonePaOptions = Omit<ReadBoardBookOptions, 'boards'> & {
  readonly boards?: readonly KeystonePaBoard[];
};

const defaultSleep = (ms: number): Promise<void> =>
  ms <= 0
    ? Promise.resolve()
    : new Promise((resolve) => {
        setTimeout(resolve, ms);
      });

async function readPortalBoards(
  ctx: RunContext,
  portal: BoardPortalKind,
  directoryKey: string,
  publicUrl: string,
  code: string,
  matchedBoards: readonly BoardBookBoard[],
  options: Omit<ReadBoardBookOptions, 'boards'>,
): Promise<DirectoryRead | null> {
  if (matchedBoards.length === 0) return null;

  const limit = options.maxBoards ?? DEFAULT_BOARDBOOK_MAX_BOARDS;
  const maxMeetings = options.maxMeetingsPerBoard ?? DEFAULT_MAX_MEETINGS;
  const paceMs = options.paceMs ?? DEFAULT_PACE_MS;
  const sleep = options.sleep ?? defaultSleep;
  const readPdf =
    options.extractPdfText ?? ((bytes: Uint8Array) => extractPdfTextWithOcrFallback(bytes));

  const slice =
    options.rotateByDay === false
      ? matchedBoards.slice(0, Math.max(0, limit))
      : selectBoardBookRotatingSlice(matchedBoards, limit, ctx.today);

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let minutesPagesOpened = 0;
  let minutesDocumentsExtracted = 0;
  let droppedPii = 0;
  let requestCount = 0;
  let consecutiveNetworkErrors = 0;
  let lastWasNetworkError = false;

  const pace = async (): Promise<void> => {
    if (requestCount > 0 && paceMs > 0 && !lastWasNetworkError) await sleep(paceMs);
    requestCount += 1;
  };

  for (const board of slice) {
    await pace();
    const orgUrl = boardBookOrgUrl(board.orgId, portal);
    const orgRes = await streamBoardBookBytes(ctx, code, orgUrl, MAX_HTML_BYTES, portal);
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
    const meetings = parseBoardBookMeetingList(orgHtml, board.orgId, undefined, portal);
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
          portal,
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
        minutesPagesOpened += 1;
        const viewerHtml = Buffer.from(viewerRes.bytes).toString('utf8');
        const docId = extractBoardBookDocumentViewerId(viewerHtml);
        if (docId === null) {
          const inlineText = extractBoardBookInlineMinutesText(viewerHtml);
          if (inlineText !== null) {
            documents += 1;
            minutesDocumentsExtracted += 1;
            meetingDocs.push({
              meetingId: meeting.meetingId,
              date: meeting.date,
              sourceUrl: meeting.minutesPageUrl,
              text: inlineText,
            });
          }
          continue;
        }
        pdfUrl = boardBookDownloadPdfUrl(docId, board.orgId, portal);
      }

      if (pdfUrl === null) continue;
      await pace();
      const pdfRes = await streamBoardBookBytes(ctx, code, pdfUrl, MAX_PDF_BYTES, portal);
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
      minutesDocumentsExtracted += 1;
      const text = await readPdf(pdfRes.bytes);
      meetingDocs.push({
        meetingId: meeting.meetingId,
        date: meeting.date,
        sourceUrl: pdfUrl,
        text,
      });
    }

    if (hostRefused) break;

    const extracted = extractBoardBookBoardMembers(board, meetingDocs, ctx.today, directoryKey);
    droppedPii += extracted.droppedPiiCount;
    if (extracted.status === 'seated') {
      rows.push(...extracted.rows);
    } else if (extracted.status !== 'no_roll_call') {
      unreadLines.push(`${directoryKey} ${board.state} ${board.unitName}: ${extracted.status}`);
    }
  }

  if (minutesPagesOpened > 50 && minutesDocumentsExtracted === 0) {
    ctx.log.warn('boardbook.zero_document_extractions_alarm', {
      directory: directoryKey,
      state: code,
      minutesPagesOpened,
      minutesDocumentsExtracted,
    });
    unreadLines.push(
      `${directoryKey} ${code}: alarm — opened ${String(minutesPagesOpened)} minutes pages with 0 document or inline-text extractions`,
    );
  }

  if (
    rows.length === 0 &&
    (options.priorRows?.length ?? 0) === 0 &&
    refused.length > 0 &&
    failed.length === 0
  ) {
    return {
      kind: 'refused',
      directory: directoryKey,
      url: refused[0] ?? publicUrl,
      status: 403,
    };
  }

  const mergedRows =
    options.priorRows !== undefined && options.priorRows.length > 0
      ? mergeBoardBookRows(options.priorRows, rows)
      : rows;
  const cleaned = cleanRows(mergedRows);
  return {
    kind: 'ok',
    directory: directoryKey,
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
  if (options.ignoreMaintenanceWindow !== true && isBoardBookMaintenanceWindow(ctx.now)) {
    ctx.log.info('boardbook.maintenance_window_skip', {
      directory: BOARDBOOK_KEY,
      state: code,
      utcHour: ctx.now.getUTCHours(),
    });
    const preserved = cleanRows(options.priorRows ?? []);
    return {
      kind: 'ok',
      directory: BOARDBOOK_KEY,
      rows: preserved.rows,
      counts: countsOf(preserved.rows, 0, preserved.droppedContact, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }
  const unitKeys = new Set(units.filter((u) => u.state === code).map((u) => u.source_key));
  const allBoards = options.boards ?? (await boardBookBoardsForState(code));
  const matchedBoards = allBoards.filter(
    (board) => board.state === code && (unitKeys.size === 0 || unitKeys.has(board.unitKey)),
  );
  return readPortalBoards(
    ctx,
    'boardbook',
    BOARDBOOK_KEY,
    BOARDBOOK_PUBLIC_URL,
    code,
    matchedBoards,
    options,
  );
}

/**
 * Walks Pennsylvania school boards on Keystone Agenda (`meetings.keystoneagenda.com`) using the
 * shared BoardBook organization/minutes pipeline. Strictly filters to uniquely matched regular
 * school districts (`boardKind === 'school_district' && unitKey !== null`) so career centers,
 * intermediate units, and charter schools never join to a regular school district office.
 */
export async function readKeystonePaSchoolBoards(
  ctx: RunContext,
  units: readonly BoardBookStateUnit[] = [],
  options: ReadKeystonePaOptions = {},
): Promise<DirectoryRead | null> {
  const unitKeys = new Set(units.filter((u) => u.state === 'PA').map((u) => u.source_key));
  const allBoards = options.boards ?? (await loadKeystonePaBoards());
  const matchedBoards: BoardBookBoard[] = [];
  for (const board of allBoards) {
    if (board.boardKind !== 'school_district' || board.unitKey === null) continue;
    if (unitKeys.size > 0 && !unitKeys.has(board.unitKey)) continue;
    matchedBoards.push({
      orgId: board.orgId,
      portalName: board.portalName,
      state: board.state,
      unitKey: board.unitKey,
      unitName: board.unitName,
      seats: board.seats,
    });
  }
  return readPortalBoards(
    ctx,
    'keystone',
    KEYSTONE_AGENDA_KEY,
    KEYSTONE_AGENDA_PUBLIC_URL,
    'PA',
    matchedBoards,
    options,
  );
}
