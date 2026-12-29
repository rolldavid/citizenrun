// Nebraska Auditor of Public Accounts budget-filing minutes board extractor.
//
// Queries `https://www.nebraska.gov/auditor/reports/index.cgi` (`POST type=budget, csv=0`) for:
// - Fire Districts (Neb. Rev. Stat. 35-506 / 35-507: 5-member boards elected at the annual meeting
//   at the time of the budget hearing, never on the November ballot; applies in-minutes election
//   replacements when voters elect a successor at the meeting).
// - Cemetery Districts (Neb. Rev. Stat. 12-913: 3 or 5 trustees; a full board sets `bodySize`;
//   multi-township districts naming >5 trustees such as West Garden are explicitly held, not dropped).
// - Airport Authorities (Neb. Rev. Stat. 32-547 / 32-548: 5-member boards; excludes appointed
//   Omaha Airport Authority and leaves out members standing on the November general ballot).
// - Health Care Facilities (elected local Hospital Districts under Neb. Rev. Stat. 23-3534 only,
//   size 5; excludes appointed health departments, hospital authorities, and city hospitals such as
//   Warren Memorial).
// - Road Improvement Districts (Neb. Rev. Stat. 39-1605: 3 trustees; holds 4+ names).
//
// Privacy & resilience invariants:
// - Streams every budget PDF strictly in memory (`transientStream: true`); budget filings contain
//   private phone numbers, emails, and addresses that must never be cached or stored.
// - Forces text recognition (OCR) across all pages because PDFs with an embedded text layer often
//   embed scanned minutes pages; takes nothing from handwritten or surname-only minutes.
// - Detects HTTP 200 HTML error pages returned at `.pdf` URLs, records them on an actionable
//   `brokenPdfLinks` list, and queries the Nebraska Auditor county page for an alternate filename.
import { load } from 'cheerio';
import { extractPdfLines, isHtmlAtPdfUrl, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from '../state-local-rosters/types.ts';
import {
  NE_AUDITOR_BASE_URL,
  NE_AUDITOR_INDEX_URL,
  neAuditorReportUrl,
} from './ne-auditor-reports.ts';
import {
  applyAnnualMeetingElectionReplacements,
  containsAnyPii,
  extractMinutesRollCall,
  ocrPdfPages,
  type MinutesRollCallMember,
} from './officer-page-extract.ts';

export const SOURCE_IDS = ['ne-budget-minutes'] as const;

export const NE_BUDGET_MINUTES_KEY = 'ne-budget-minutes';

export const NE_BUDGET_SUBTYPE_FIRE = 'Fire Districts';
export const NE_BUDGET_SUBTYPE_CEMETERY = 'Cemetery Districts';
export const NE_BUDGET_SUBTYPE_AIRPORT = 'Airport Authorities';
export const NE_BUDGET_SUBTYPE_HEALTH_CARE = 'Health Care Facilities';
export const NE_BUDGET_SUBTYPE_ROAD = 'Road Improvement Districts';

export const NE_BUDGET_MINUTES_SUBTYPES = [
  NE_BUDGET_SUBTYPE_FIRE,
  NE_BUDGET_SUBTYPE_CEMETERY,
  NE_BUDGET_SUBTYPE_AIRPORT,
  NE_BUDGET_SUBTYPE_HEALTH_CARE,
  NE_BUDGET_SUBTYPE_ROAD,
] as const;

export type NeBudgetSubtype = (typeof NE_BUDGET_MINUTES_SUBTYPES)[number];

export const NE_BUDGET_MINUTES: DirectorySource = {
  key: NE_BUDGET_MINUTES_KEY,
  state: 'NE',
  name: 'Nebraska Auditor of Public Accounts Special District Budget Minutes',
  publisher: 'Nebraska Auditor of Public Accounts',
  url: NE_AUDITOR_INDEX_URL,
  hosts: ['www.nebraska.gov', 'auditors.nebraska.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://auditors.nebraska.gov/',
    sentence:
      'Public political subdivision budget filings published online by the Nebraska Auditor of Public Accounts; streams PDFs strictly in memory and discards all personal phones, emails, addresses, and preparer/clerk details at parse time.',
    readOn: '2026-12-28',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'bodySize', 'asOf'],
  notes:
    'Queries Nebraska Auditor budget filings for Fire Districts, Cemetery Districts, Airport Authorities, Hospital Districts, and Road Improvement Districts; streams PDFs transiently in memory, forces OCR on all pages, extracts full boards from meeting minutes present/absent lines with annual-meeting replacement tracking, and follows county-page fallbacks when a PDF link returns HTML.',
};

const MAX_INDEX_BYTES = 10_000_000;
const MAX_PDF_BYTES = 30_000_000;
const ALLOWED_NE_HOSTS: ReadonlySet<string> = new Set([
  'www.nebraska.gov',
  'nebraska.gov',
  'auditors.nebraska.gov',
  'www.auditors.nebraska.gov',
]);

const MINUTES_PAGE_RE =
  /\b(?:minutes|budget\s+hearing|annual\s+meeting|board\s+meeting|roll\s+call|members?\s+present|present\s*:)\b/iu;

const APPOINTED_OR_NON_DISTRICT_HEALTH_RE =
  /\b(?:health\s+department|public\s+health|district\s+health|department\s+of\s+health|hospital\s+authority|nursing\s+home|assisted\s+living|warren\s+memorial|city\s+hospital|municipal\s+hospital|county\s+hospital|medical\s+center)\b/iu;

const APPOINTED_AIRPORT_RE = /\bomaha\s+airport\s+authority\b/iu;

function isAllowedNeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ALLOWED_NE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Derives the active Nebraska budget fiscal year string (e.g. `"2026-2027"`) for `today`.
 * Nebraska subdivisions file FY(Y)-(Y+1) budgets each autumn (September–December of year Y),
 * remaining active through August of year Y+1.
 */
export function activeNeBudgetYear(today: string): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  if (!Number.isInteger(year) || !Number.isInteger(month)) return '2026-2027';
  const startYear = month >= 9 ? year : year - 1;
  return `${String(startYear)}-${String(startYear + 1)}`;
}

/** Builds the `application/x-www-form-urlencoded` POST body for `index.cgi` (`type=budget`). */
export function buildNeBudgetIndexBody(opts: {
  readonly year: string;
  readonly subtype?: string;
  readonly county?: string;
  readonly csv?: 0 | 1;
}): Uint8Array {
  const params = new URLSearchParams();
  params.set('type', 'budget');
  params.set('year', opts.year);
  if (opts.subtype !== undefined) params.set('subtype', opts.subtype);
  if (opts.county !== undefined) params.set('countyselect', opts.county);
  params.set('csv', String(opts.csv ?? 0));
  return new TextEncoder().encode(params.toString());
}

export type NeBudgetIndexEntry = {
  readonly county: string | null;
  readonly subdivisionType: string;
  readonly entityName: string;
  readonly budgetYear: string;
  readonly reportUrl: string;
};

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || containsAnyPii(cleaned)) return null;
  return cleaned;
}

/**
 * Parses HTML returned by `POST https://www.nebraska.gov/auditor/reports/index.cgi` (`type=budget`).
 * Handles both standard row-oriented budget result tables and transposed tables.
 */
export function parseNeBudgetIndexHtml(
  html: string,
  baseUrl = NE_AUDITOR_BASE_URL,
): readonly NeBudgetIndexEntry[] {
  const $ = load(html);
  const entries: NeBudgetIndexEntry[] = [];
  const seen = new Set<string>();

  $('table').each((_tIdx, table) => {
    const headers: string[] = [];
    $(table)
      .find('thead tr th, tr:first-child th')
      .each((_idx, th) => {
        headers.push(words($(th).text()).toLowerCase());
      });
    if (headers.length === 0) return;

    const countyCol = headers.findIndex((h) => /\bcounty\b/u.test(h));
    const typeCol = headers.findIndex((h) =>
      /\b(?:type\s+of\s+subdivision|subdivision\s+type)\b/u.test(h),
    );
    const exactNameCol = headers.findIndex((h) => /\bname\s+of\s+subdivision\b/u.test(h));
    const nameCol =
      exactNameCol >= 0
        ? exactNameCol
        : headers.findIndex(
            (h, idx) => idx !== typeCol && /\b(?:subdivision|entity|name)\b/u.test(h),
          );
    const yearCol = headers.findIndex((h) => /\byear\b/u.test(h));
    const linkCol = headers.findIndex((h) => /\b(?:link|report|pdf)\b/u.test(h));
    if (nameCol < 0 || linkCol < 0) return;

    const bodyRows = $(table).find('tbody tr');
    const rows = bodyRows.length > 0 ? bodyRows : $(table).find('tr').slice(1);
    rows.each((_rIdx, tr) => {
      const cells = $(tr).children('td');
      if (cells.length === 0) return;
      const cellText = (idx: number): string =>
        idx >= 0 && idx < cells.length ? words(cells.eq(idx).text()) : '';
      const entityName = cellText(nameCol);
      if (entityName === '' || containsAnyPii(entityName)) return;

      const href =
        linkCol >= 0 && linkCol < cells.length
          ? (cells.eq(linkCol).find('a[href]').first().attr('href') ?? '')
          : ($(tr).find('a[href]').first().attr('href') ?? '');
      const reportUrl = neAuditorReportUrl(href, baseUrl);
      if (reportUrl === null) return;

      const budgetYear = cellText(yearCol);
      if (!/^\d{4}(?:-\d{4})?$/u.test(budgetYear)) return;

      const subdivisionType = cellText(typeCol);
      const county = normalizeCountyName(cellText(countyCol));
      const key = `${entityName.toLowerCase()}|${reportUrl.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);

      entries.push({
        county,
        subdivisionType,
        entityName,
        budgetYear,
        reportUrl,
      });
    });
  });

  return entries;
}

export type NeBudgetEntityCategory = 'fire' | 'cemetery' | 'airport' | 'hospital' | 'road';

/**
 * Classifies a Nebraska budget filing into an elected special-district category, or returns null
 * for appointed/non-district entities (such as health departments, hospital authorities, Warren
 * Memorial city hospital, and Omaha Airport Authority).
 */
export function classifyNeBudgetEntity(
  subdivisionType: string,
  entityName: string,
): NeBudgetEntityCategory | null {
  const typeLower = subdivisionType.toLowerCase();
  const nameLower = entityName.toLowerCase();

  if (typeLower.includes('fire') || /\bfire\s+(?:protection\s+)?district\b/iu.test(nameLower)) {
    return 'fire';
  }
  if (typeLower.includes('cemetery') || /\bcemetery\s+district\b/iu.test(nameLower)) {
    return 'cemetery';
  }
  if (typeLower.includes('airport') || /\bairport\s+authority\b/iu.test(nameLower)) {
    if (APPOINTED_AIRPORT_RE.test(entityName)) return null;
    return 'airport';
  }
  if (typeLower.includes('road') || /\broad\s+improvement\s+district\b/iu.test(nameLower)) {
    return 'road';
  }
  if (typeLower.includes('health') || /\bhospital\b/iu.test(nameLower)) {
    if (APPOINTED_OR_NON_DISTRICT_HEALTH_RE.test(entityName)) return null;
    // Only elected local Hospital Districts organized under Neb. Rev. Stat. 23-3528..3552 qualify.
    if (/\bhospital\s+district\b/iu.test(entityName)) {
      return 'hospital';
    }
    return null;
  }

  return null;
}

export type NeBudgetBoardStatus =
  | 'seated'
  | 'held_oversized_cemetery'
  | 'held_board_overflow'
  | 'held_invalid_board_size'
  | 'held_general_attendance'
  | 'held_surname_only'
  | 'rejected_handwriting'
  | 'rejected_non_elected_entity'
  | 'no_minutes_found';

export type NeBudgetBoardExtractionResult = {
  readonly category: NeBudgetEntityCategory | null;
  readonly status: NeBudgetBoardStatus;
  readonly rows: readonly DirectoryRow[];
  readonly minutesDate: string | null;
  readonly boardSize: number | null;
  readonly presentCount: number;
  readonly absentCount: number;
  readonly replacementsApplied: readonly { readonly outgoing: string; readonly incoming: string }[];
  readonly droppedBallotMembers: readonly string[];
  readonly droppedPiiCount: number;
  readonly piiTokensStripped: number;
};

export type NeBudgetExtractOptions = {
  readonly entry: NeBudgetIndexEntry;
  readonly today: string;
  /**
   * Optional predicate for airport authority members who stood on the November general ballot
   * (left out of budget-minutes seating until post-election results/rosters settle those seats).
   */
  readonly wasOnNovemberBallot?: (entityName: string, memberFullName: string) => boolean;
};

function boardSpecForCategory(category: NeBudgetEntityCategory): {
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly allowedFullSizes: readonly number[];
  readonly maxSize: number;
  readonly setsBodySizeOnFullBoard: boolean;
} {
  switch (category) {
    case 'fire':
      return {
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        allowedFullSizes: [5],
        maxSize: 5,
        setsBodySizeOnFullBoard: false,
      };
    case 'cemetery':
      return {
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        allowedFullSizes: [3, 5],
        maxSize: 5,
        setsBodySizeOnFullBoard: true,
      };
    case 'airport':
      return {
        officeTitle: 'Board Member',
        bodyName: 'Airport Authority Board',
        allowedFullSizes: [5],
        maxSize: 5,
        setsBodySizeOnFullBoard: false,
      };
    case 'hospital':
      return {
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        allowedFullSizes: [5],
        maxSize: 5,
        setsBodySizeOnFullBoard: false,
      };
    case 'road':
      return {
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        allowedFullSizes: [3],
        maxSize: 3,
        setsBodySizeOnFullBoard: false,
      };
  }
}

/**
 * Extracts a full special-district board from the meeting minutes inside a Nebraska budget filing.
 * Enforces statutory board sizes, West Garden multi-township cemetery hold (>5), Hackberry
 * yearly-meeting neighbour guard, Danbury clerk exclusion, fire-board annual-meeting replacement
 * tracking, airport November-ballot exclusion, surname-only rejection, and handwriting rejection.
 */
export function extractNeBudgetBoardFromPages(
  pages: readonly string[],
  options: NeBudgetExtractOptions,
): NeBudgetBoardExtractionResult {
  const category = classifyNeBudgetEntity(options.entry.subdivisionType, options.entry.entityName);
  if (category === null) {
    return {
      category: null,
      status: 'rejected_non_elected_entity',
      rows: [],
      minutesDate: null,
      boardSize: null,
      presentCount: 0,
      absentCount: 0,
      replacementsApplied: [],
      droppedBallotMembers: [],
      droppedPiiCount: 0,
      piiTokensStripped: 0,
    };
  }

  const spec = boardSpecForCategory(category);
  const candidatePages = pages.filter((p) => MINUTES_PAGE_RE.test(p));
  if (candidatePages.length === 0) {
    return {
      category,
      status: 'no_minutes_found',
      rows: [],
      minutesDate: null,
      boardSize: null,
      presentCount: 0,
      absentCount: 0,
      replacementsApplied: [],
      droppedBallotMembers: [],
      droppedPiiCount: 0,
      piiTokensStripped: 0,
    };
  }

  let bestRoll: ReturnType<typeof extractMinutesRollCall> | null = null;
  let bestPageText = '';
  let sawHandwritten = false;
  let sawGeneralAttendance = false;
  let sawSurnameOnly = false;
  let totalPiiStripped = 0;

  for (const pageText of candidatePages) {
    const roll = extractMinutesRollCall(pageText);
    totalPiiStripped += roll.piiTokensStripped;
    if (roll.isHandwrittenOrGarbled) {
      sawHandwritten = true;
      continue;
    }
    if (roll.isGeneralAttendanceList) {
      sawGeneralAttendance = true;
      continue;
    }
    if (roll.members.length === 0 && roll.surnameOnlyTokens.length >= 2) {
      sawSurnameOnly = true;
      continue;
    }
    if (roll.members.length > 0 && roll.surnameOnlyTokens.length > 0) {
      // Partial surname-only roll call: never seat an incomplete or guessed board.
      sawSurnameOnly = true;
      continue;
    }
    if (bestRoll === null || roll.members.length > bestRoll.members.length) {
      bestRoll = roll;
      bestPageText = pageText;
    }
  }

  if (bestRoll === null || bestRoll.members.length === 0) {
    const status: NeBudgetBoardStatus = sawGeneralAttendance
      ? 'held_general_attendance'
      : sawSurnameOnly
        ? 'held_surname_only'
        : sawHandwritten
          ? 'rejected_handwriting'
          : 'no_minutes_found';
    return {
      category,
      status,
      rows: [],
      minutesDate: null,
      boardSize: null,
      presentCount: 0,
      absentCount: 0,
      replacementsApplied: [],
      droppedBallotMembers: [],
      droppedPiiCount: 0,
      piiTokensStripped: totalPiiStripped,
    };
  }

  // Rural and suburban fire boards are elected at the annual meeting at the time of the budget
  // hearing (Neb. Rev. Stat. 35-506(2), 35-507): replace any outgoing director voted out in the
  // same minutes so the post-meeting board is seated.
  let finalMembers: readonly MinutesRollCallMember[] = bestRoll.members;
  let replacementsApplied: readonly { readonly outgoing: string; readonly incoming: string }[] = [];
  if (category === 'fire') {
    const replaced = applyAnnualMeetingElectionReplacements(bestRoll.members, bestPageText);
    finalMembers = replaced.members;
    replacementsApplied = replaced.replacements;
  }

  const totalCount = finalMembers.length;
  const presentPlusAbsent = bestRoll.presentCount + bestRoll.absentCount;

  // Enforce statutory board size bounds: never seat a board with more names than seats!
  if (category === 'cemetery' && totalCount > spec.maxSize) {
    // Neb. Rev. Stat. 12-913 allows >5 trustees in cemetery districts spanning >5 townships
    // (e.g. West Garden): explicitly HOLD rather than silently dropping or seating overflow.
    return {
      category,
      status: 'held_oversized_cemetery',
      rows: [],
      minutesDate: bestRoll.minutesDate,
      boardSize: null,
      presentCount: bestRoll.presentCount,
      absentCount: bestRoll.absentCount,
      replacementsApplied,
      droppedBallotMembers: [],
      droppedPiiCount: 0,
      piiTokensStripped: totalPiiStripped,
    };
  }

  if (totalCount > spec.maxSize) {
    return {
      category,
      status: 'held_board_overflow',
      rows: [],
      minutesDate: bestRoll.minutesDate,
      boardSize: null,
      presentCount: bestRoll.presentCount,
      absentCount: bestRoll.absentCount,
      replacementsApplied,
      droppedBallotMembers: [],
      droppedPiiCount: 0,
      piiTokensStripped: totalPiiStripped,
    };
  }

  // For cemetery, airport, hospital, and road boards: seat a full board ONLY when the count
  // equals an exact statutory size (3 or 5 for cemetery, 3 for road, 5 for airport/hospital)
  // and equals present + absent. For fire boards: require count <= 5 and at least 3 members
  // (full 5-member boards and 4-of-5 boards without overflow both pass `count <= 5`).
  if (category !== 'fire') {
    if (!spec.allowedFullSizes.includes(totalCount) || totalCount !== presentPlusAbsent) {
      return {
        category,
        status: 'held_invalid_board_size',
        rows: [],
        minutesDate: bestRoll.minutesDate,
        boardSize: null,
        presentCount: bestRoll.presentCount,
        absentCount: bestRoll.absentCount,
        replacementsApplied,
        droppedBallotMembers: [],
        droppedPiiCount: 0,
        piiTokensStripped: totalPiiStripped,
      };
    }
  } else if (totalCount < 3 || totalCount !== presentPlusAbsent) {
    return {
      category,
      status: 'held_invalid_board_size',
      rows: [],
      minutesDate: bestRoll.minutesDate,
      boardSize: null,
      presentCount: bestRoll.presentCount,
      absentCount: bestRoll.absentCount,
      replacementsApplied,
      droppedBallotMembers: [],
      droppedPiiCount: 0,
      piiTokensStripped: totalPiiStripped,
    };
  }

  const resolvedBoardSize = spec.setsBodySizeOnFullBoard ? totalCount : null;
  const droppedBallotMembers: string[] = [];
  const rawRows: DirectoryRow[] = [];

  for (const member of finalMembers) {
    if (
      category === 'airport' &&
      options.wasOnNovemberBallot !== undefined &&
      options.wasOnNovemberBallot(options.entry.entityName, member.holder.full)
    ) {
      droppedBallotMembers.push(member.holder.full);
      continue;
    }

    const row = directoryRow({
      directory: NE_BUDGET_MINUTES_KEY,
      unit: {
        state: 'NE',
        name: options.entry.entityName,
        kind: 'special_district',
        county: options.entry.county,
      },
      officeTitle: spec.officeTitle,
      bodyName: spec.bodyName,
      holder: member.holder,
      role: member.role,
      selection: 'elected',
      bodySize: resolvedBoardSize,
      asOf: bestRoll.minutesDate,
      readOn: options.today,
      sourceUrl: options.entry.reportUrl,
      quote: member.quote,
    });

    if (!rowCarriesContact(row) && !containsAnyPii(row.quote)) {
      rawRows.push(row);
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    category,
    status: cleaned.rows.length > 0 ? 'seated' : 'no_minutes_found',
    rows: cleaned.rows,
    minutesDate: bestRoll.minutesDate,
    boardSize: resolvedBoardSize,
    presentCount: bestRoll.presentCount,
    absentCount: bestRoll.absentCount,
    replacementsApplied,
    droppedBallotMembers,
    droppedPiiCount: cleaned.droppedContact,
    piiTokensStripped: totalPiiStripped,
  };
}

/**
 * Extracts text from a Nebraska budget PDF with forced OCR across every page (default `forceOcr:
 * true`) because budget PDFs with a digital text layer frequently embed scanned minutes images.
 */
export async function extractNeBudgetPdfPages(
  bytes: Uint8Array,
  opts: {
    readonly forceOcr?: boolean;
    readonly ocrPages?: (pdfBytes: Uint8Array) => Promise<readonly string[]>;
  } = {},
): Promise<readonly string[]> {
  const forceOcr = opts.forceOcr ?? true;
  const runOcr = opts.ocrPages ?? ((pdfBytes: Uint8Array) => ocrPdfPages(pdfBytes));

  let textPages: readonly string[] = [];
  try {
    const lines = await extractPdfLines(bytes);
    textPages = lines.text.split('\f');
  } catch (error) {
    if (!(error instanceof PdfUnreadable)) {
      textPages = [];
    }
  }

  if (!forceOcr && textPages.some((p) => MINUTES_PAGE_RE.test(p))) {
    return textPages;
  }

  const ocrResult = await runOcr(bytes);
  if (ocrResult.length === 0) return textPages;
  return [...textPages, ...ocrResult];
}

type StreamOutcome =
  | {
      readonly kind: 'ok';
      readonly url: string;
      readonly contentType: string | null;
      readonly bytes: Uint8Array;
    }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamTransientBytes(
  ctx: RunContext,
  url: string,
  opts: {
    readonly method?: 'GET' | 'POST';
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: Uint8Array;
    readonly maxBytes: number;
  },
): Promise<StreamOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'NE',
      maxBytes: opts.maxBytes,
      transientStream: true,
      followRedirect: isAllowedNeUrl,
      ...(opts.method !== undefined ? { method: opts.method } : {}),
      ...(opts.headers !== undefined ? { headers: opts.headers } : {}),
      ...(opts.body !== undefined ? { body: opts.body } : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return {
    kind: 'ok',
    url: res.finalUrl,
    contentType: null,
    bytes: Buffer.concat(chunks),
  };
}

export type BrokenNeBudgetLink = {
  readonly county: string | null;
  readonly subdivisionType: string;
  readonly entityName: string;
  readonly brokenUrl: string;
  readonly resolvedCountyUrl: string | null;
};

export type ReadNeBudgetMinutesOptions = {
  readonly budgetYear?: string;
  readonly subtypes?: readonly NeBudgetSubtype[];
  readonly entries?: readonly NeBudgetIndexEntry[];
  readonly maxReports?: number;
  readonly wasOnNovemberBallot?: (entityName: string, memberFullName: string) => boolean;
  readonly extractPages?: (bytes: Uint8Array) => Promise<readonly string[]>;
  /** Optional output sink populated with dead PDF links (HTTP 200 HTML shells) and county fallbacks. */
  readonly onBrokenLink?: (broken: BrokenNeBudgetLink) => void;
};

function normalizeEntityMatchKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Reads Nebraska special-district budget filings (Fire, Cemetery, Airport, Hospital, and Road
 * Improvement districts) strictly in memory (`transientStream: true`), forcing OCR on every page
 * and falling back to the county index page whenever a PDF link returns an HTML error page.
 */
export async function readNeBudgetMinutes(
  ctx: RunContext,
  options: ReadNeBudgetMinutesOptions = {},
): Promise<DirectoryRead> {
  const directory = NE_BUDGET_MINUTES_KEY;
  const budgetYear = options.budgetYear ?? activeNeBudgetYear(ctx.today);
  const subtypes = options.subtypes ?? NE_BUDGET_MINUTES_SUBTYPES;
  const extractPages =
    options.extractPages ?? ((bytes: Uint8Array) => extractNeBudgetPdfPages(bytes));

  const collectedEntries: NeBudgetIndexEntry[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  if (options.entries !== undefined) {
    collectedEntries.push(...options.entries);
  } else {
    for (const subtype of subtypes) {
      const idxRes = await streamTransientBytes(ctx, NE_AUDITOR_INDEX_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'text/html',
        },
        body: buildNeBudgetIndexBody({ year: budgetYear, subtype, csv: 0 }),
        maxBytes: MAX_INDEX_BYTES,
      });
      if (idxRes.kind !== 'ok') {
        if (idxRes.kind === 'refused') refused.push(idxRes.url);
        else if (idxRes.kind === 'fetch_error') failed.push(idxRes.url);
        continue;
      }
      const html = Buffer.from(idxRes.bytes).toString('utf8');
      collectedEntries.push(...parseNeBudgetIndexHtml(html, NE_AUDITOR_BASE_URL));
    }

    if (collectedEntries.length === 0) {
      if (refused.length > 0) {
        return readFailure(directory, { kind: 'refused', url: NE_AUDITOR_INDEX_URL, status: 403 });
      }
      return { kind: 'format', directory, url: NE_AUDITOR_INDEX_URL };
    }
  }

  // Filter out non-elected/appointed entities before streaming PDFs.
  const eligible = collectedEntries.filter(
    (entry) => classifyNeBudgetEntity(entry.subdivisionType, entry.entityName) !== null,
  );
  const limit = options.maxReports ?? eligible.length;
  const targets = eligible.slice(0, Math.max(0, limit));

  const countyIndexCache = new Map<string, readonly NeBudgetIndexEntry[]>();
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedPii = 0;

  const lookupCountyFallbackUrl = async (entry: NeBudgetIndexEntry): Promise<string | null> => {
    if (entry.county === null) return null;
    const cacheKey = entry.county.toLowerCase();
    let countyEntries = countyIndexCache.get(cacheKey);
    if (countyEntries === undefined) {
      const res = await streamTransientBytes(ctx, NE_AUDITOR_INDEX_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'text/html',
        },
        body: buildNeBudgetIndexBody({
          year: entry.budgetYear || budgetYear,
          county: `${entry.county} County`,
          csv: 0,
        }),
        maxBytes: MAX_INDEX_BYTES,
      });
      countyEntries =
        res.kind === 'ok'
          ? parseNeBudgetIndexHtml(Buffer.from(res.bytes).toString('utf8'), NE_AUDITOR_BASE_URL)
          : [];
      countyIndexCache.set(cacheKey, countyEntries);
    }
    const wantKey = normalizeEntityMatchKey(entry.entityName);
    const alt = countyEntries.find(
      (candidate) =>
        normalizeEntityMatchKey(candidate.entityName) === wantKey &&
        candidate.reportUrl !== entry.reportUrl,
    );
    return alt?.reportUrl ?? null;
  };

  for (const entry of targets) {
    if (!isAllowedNeUrl(entry.reportUrl)) {
      failed.push(entry.reportUrl);
      continue;
    }

    let pdfUrl = entry.reportUrl;
    let pdfRes = await streamTransientBytes(ctx, pdfUrl, { maxBytes: MAX_PDF_BYTES });
    if (pdfRes.kind !== 'ok') {
      if (pdfRes.kind === 'refused') refused.push(pdfUrl);
      else failed.push(pdfUrl);
      continue;
    }

    // Detect HTTP 200 HTML error page returned at a `.pdf` URL and try the county fallback page.
    if (isHtmlAtPdfUrl(pdfUrl, pdfRes.contentType, pdfRes.bytes, true)) {
      const fallbackUrl = await lookupCountyFallbackUrl(entry);
      options.onBrokenLink?.({
        county: entry.county,
        subdivisionType: entry.subdivisionType,
        entityName: entry.entityName,
        brokenUrl: pdfUrl,
        resolvedCountyUrl: fallbackUrl,
      });
      unreadLines.push(
        `NE ${entry.entityName}: PDF link returned HTML page${fallbackUrl ? ' (retrying county link)' : ''}`,
      );
      if (fallbackUrl === null || !isAllowedNeUrl(fallbackUrl)) {
        failed.push(pdfUrl);
        continue;
      }
      pdfUrl = fallbackUrl;
      pdfRes = await streamTransientBytes(ctx, pdfUrl, { maxBytes: MAX_PDF_BYTES });
      if (pdfRes.kind !== 'ok' || isHtmlAtPdfUrl(pdfUrl, pdfRes.contentType, pdfRes.bytes, true)) {
        failed.push(pdfUrl);
        continue;
      }
    }

    documents += 1;
    const pages = await extractPages(pdfRes.bytes);
    const extracted = extractNeBudgetBoardFromPages(pages, {
      entry: { ...entry, reportUrl: pdfUrl },
      today: ctx.today,
      ...(options.wasOnNovemberBallot !== undefined
        ? { wasOnNovemberBallot: options.wasOnNovemberBallot }
        : {}),
    });

    droppedPii += extracted.droppedPiiCount;
    if (extracted.status === 'seated') {
      rows.push(...extracted.rows);
    } else if (extracted.status !== 'no_minutes_found') {
      unreadLines.push(`NE ${entry.entityName}: ${extracted.status}`);
    }
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedPii, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
