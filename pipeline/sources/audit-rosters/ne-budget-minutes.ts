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
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { extractPdfLines, isHtmlAtPdfUrl, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  selectRotatingSlice,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
} from '../state-local-rosters/types.ts';
import {
  NE_AUDITOR_BASE_URL,
  NE_AUDITOR_INDEX_URL,
  neAuditorReportUrl,
  parseNeAuditorIndexHtml,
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

/** Default nightly rotating paper budget so ~525 district filings stay inside nightly timeouts. */
export const DEFAULT_NE_BUDGET_MAX_REPORTS = 60;

export const NE_BUDGET_SUBTYPE_FIRE = 'Fire Districts';
export const NE_BUDGET_SUBTYPE_CEMETERY = 'Cemetery Districts';
export const NE_BUDGET_SUBTYPE_AIRPORT = 'Airport Authorities';
export const NE_BUDGET_SUBTYPE_HEALTH_CARE = 'Health Care Facilities';
export const NE_BUDGET_SUBTYPE_ROAD = 'Road Improvement Districts';
export const NE_BUDGET_SUBTYPE_CITIES_AND_VILLAGES = 'Cities and Villages';

export const NE_BUDGET_MINUTES_SUBTYPES = [
  NE_BUDGET_SUBTYPE_FIRE,
  NE_BUDGET_SUBTYPE_CEMETERY,
  NE_BUDGET_SUBTYPE_AIRPORT,
  NE_BUDGET_SUBTYPE_HEALTH_CARE,
  NE_BUDGET_SUBTYPE_ROAD,
  NE_BUDGET_SUBTYPE_CITIES_AND_VILLAGES,
] as const;

export type NeBudgetSubtype = (typeof NE_BUDGET_MINUTES_SUBTYPES)[number];

export const NE_BUDGET_MINUTES: DirectorySource = {
  key: NE_BUDGET_MINUTES_KEY,
  state: 'NE',
  name: 'Nebraska Auditor of Public Accounts Special District and Municipal Budget Minutes',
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
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'selection',
    'bodySize',
    'asOf',
    'requiresSecondProof',
  ],
  notes:
    'Queries Nebraska Auditor budget filings for Fire Districts, Cemetery Districts, Airport Authorities, Hospital Districts, Road Improvement Districts, and Cities and Villages (strictly tagged requiresSecondProof: true so municipal/village budget minutes corroborate election proofs and never seat alone); streams PDFs transiently in memory, forces OCR on all pages, extracts full boards from meeting minutes present/absent lines with annual-meeting replacement tracking, and follows county-page fallbacks when a PDF link returns HTML.',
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

const NON_COUNCIL_MUNICIPAL_AGENCY_RE =
  /\b(?:housing\s+authority|community\s+redevelopment|redevelopment\s+authority|airport\s+authority|board\s+of\s+public\s+works|public\s+power|utility\s+district|library\s+(?:board|foundation)|parking\s+authority|transit\s+authority|hospital|nursing\s+home)\b/iu;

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

/**
 * Returns the descending sequence of Nebraska budget fiscal years starting at `budgetYear`
 * (default 4 years: e.g. `2026-2027`, `2025-2026`, `2024-2025`, `2023-2024`) for multi-year fire
 * board surname resolution and incomplete-board fallback.
 */
export function priorNeBudgetYears(budgetYear: string, depth = 4): readonly string[] {
  const match = /^(\d{4})-(\d{4})$/u.exec(budgetYear.trim());
  if (!match?.[1] || !match[2]) return [budgetYear];
  const start = Number(match[1]);
  const years: string[] = [];
  for (let i = 0; i < Math.max(1, depth); i += 1) {
    years.push(`${String(start - i)}-${String(start - i + 1)}`);
  }
  return years;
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
 * Handles both the portal's live transposed sideways table (`tr` with `<th>County Name</th>` and
 * `<td>` cells, via `parseNeAuditorIndexHtml`) and standard row-oriented budget result tables.
 */
export function parseNeBudgetIndexHtml(
  html: string,
  baseUrl = NE_AUDITOR_BASE_URL,
  fallbackBudgetYear?: string,
): readonly NeBudgetIndexEntry[] {
  const $ = load(html);
  const entries: NeBudgetIndexEntry[] = [];
  const seen = new Set<string>();

  // Preserve full `YYYY-YYYY` budget year strings by report URL when present in transposed tables.
  const yearTextByUrl = new Map<string, string>();
  $('table').each((_tIdx, table) => {
    const trList = $(table).find('tr').toArray();
    const rowMap = new Map<string, ReturnType<typeof $>>();
    for (const tr of trList) {
      const ths = $(tr).children('th');
      const tds = $(tr).children('td');
      if (ths.length === 1 && tds.length >= 1) {
        const label = words(ths.first().text()).toLowerCase();
        if (label !== '') rowMap.set(label, tds);
      }
    }
    const findRow = (pattern: RegExp): ReturnType<typeof $> | null => {
      for (const [label, tds] of rowMap.entries()) {
        if (pattern.test(label)) return tds;
      }
      return null;
    };
    const linkCells = findRow(/link\s+to\s+(?:report|budget)|^report$|^pdf$/u);
    const yearCells = findRow(/fiscal\s+year|budget\s+year|^year$/u);
    if (linkCells !== null && yearCells !== null) {
      const count = Math.min(linkCells.length, yearCells.length);
      for (let i = 0; i < count; i += 1) {
        const href = linkCells.eq(i).find('a[href]').first().attr('href') ?? '';
        const reportUrl = neAuditorReportUrl(href, baseUrl);
        const rawYear = words(yearCells.eq(i).text());
        if (reportUrl !== null && /^\d{4}(?:-\d{4})?$/u.test(rawYear)) {
          yearTextByUrl.set(reportUrl.toLowerCase(), rawYear);
        }
      }
    }
  });

  // 1. Parse transposed sideways tables (and standard tables) via `parseNeAuditorIndexHtml`.
  for (const item of parseNeAuditorIndexHtml(html, baseUrl)) {
    const rawYear =
      yearTextByUrl.get(item.reportUrl.toLowerCase()) ??
      fallbackBudgetYear ??
      `${String(item.fiscalYear)}-${String(item.fiscalYear + 1)}`;
    const urlKey = item.reportUrl.toLowerCase();
    if (seen.has(urlKey)) continue;
    seen.add(urlKey);
    entries.push({
      county: item.county,
      subdivisionType: item.subdivisionType,
      entityName: item.entityName,
      budgetYear: rawYear,
      reportUrl: item.reportUrl,
    });
  }

  // 2. Standard row-oriented tables (captures any rows whose column labels omit "Fiscal Year").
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

      const budgetYear = cellText(yearCol) || fallbackBudgetYear || '';
      if (!/^\d{4}(?:-\d{4})?$/u.test(budgetYear)) return;

      const subdivisionType = cellText(typeCol);
      const county = normalizeCountyName(cellText(countyCol));
      const urlKey = reportUrl.toLowerCase();
      if (seen.has(urlKey)) return;
      seen.add(urlKey);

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

export type NeBudgetEntityCategory =
  'fire' | 'cemetery' | 'airport' | 'hospital' | 'road' | 'city_village';

/**
 * Classifies a Nebraska budget filing into an elected special-district or city/village category,
 * or returns null for appointed/non-district entities (such as health departments, hospital
 * authorities, Warren Memorial city hospital, housing authorities, and Omaha Airport Authority).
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
  if (
    typeLower.includes('cities and villages') ||
    typeLower.includes('city') ||
    typeLower.includes('village') ||
    typeLower.includes('municip') ||
    /^(?:city|village)\s+of\b|\b(?:city|village)$/iu.test(nameLower)
  ) {
    if (NON_COUNCIL_MUNICIPAL_AGENCY_RE.test(entityName)) return null;
    return 'city_village';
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

function boardSpecForCategory(
  category: NeBudgetEntityCategory,
  entityName: string,
): {
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly allowedFullSizes: readonly number[];
  readonly minSize: number;
  readonly maxSize: number;
  readonly setsBodySizeOnFullBoard: boolean;
  readonly requiresSecondProof: boolean;
} {
  switch (category) {
    case 'fire':
      return {
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        unitKind: 'special_district',
        allowedFullSizes: [5],
        minSize: 3,
        maxSize: 5,
        setsBodySizeOnFullBoard: false,
        requiresSecondProof: false,
      };
    case 'cemetery':
      return {
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        unitKind: 'special_district',
        allowedFullSizes: [3, 5],
        minSize: 3,
        maxSize: 5,
        setsBodySizeOnFullBoard: true,
        requiresSecondProof: false,
      };
    case 'airport':
      return {
        officeTitle: 'Board Member',
        bodyName: 'Airport Authority Board',
        unitKind: 'special_district',
        allowedFullSizes: [5],
        minSize: 5,
        maxSize: 5,
        setsBodySizeOnFullBoard: false,
        requiresSecondProof: false,
      };
    case 'hospital':
      return {
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        unitKind: 'special_district',
        allowedFullSizes: [5],
        minSize: 5,
        maxSize: 5,
        setsBodySizeOnFullBoard: false,
        requiresSecondProof: false,
      };
    case 'road':
      return {
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        unitKind: 'special_district',
        allowedFullSizes: [3],
        minSize: 3,
        maxSize: 3,
        setsBodySizeOnFullBoard: false,
        requiresSecondProof: false,
      };
    case 'city_village': {
      const isVillage = /\bvillage\b/iu.test(entityName);
      const isCity = !isVillage && /\bcity\b/iu.test(entityName);
      return {
        officeTitle: isVillage ? 'Village Trustee' : 'Council Member',
        bodyName: isVillage ? 'Board of Trustees' : 'City Council',
        unitKind: isVillage ? 'village' : isCity ? 'city' : 'municipality',
        allowedFullSizes: isVillage ? [5] : [4, 5, 6, 7, 8, 9],
        minSize: 3,
        maxSize: isVillage ? 5 : 9,
        setsBodySizeOnFullBoard: false,
        // August/September budget minutes predate December post-election seating; never seat alone.
        requiresSecondProof: true,
      };
    }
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

  const spec = boardSpecForCategory(category, options.entry.entityName);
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
  // and equals present + absent. For fire and city/village boards: require count in
  // [minSize, maxSize] without overflow (so full 5-of-5 and 4-of-5 boards extract cleanly;
  // city/village rows are strictly tagged `requiresSecondProof: true` and never seat alone).
  if (category !== 'fire' && category !== 'city_village') {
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
  } else if (totalCount < spec.minSize || totalCount !== presentPlusAbsent) {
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
        kind: spec.unitKind,
        county: options.entry.county,
      },
      officeTitle: spec.officeTitle,
      bodyName: spec.bodyName,
      holder: member.holder,
      role: member.role,
      selection: 'elected',
      bodySize: resolvedBoardSize,
      ...(spec.requiresSecondProof ? { requiresSecondProof: true } : {}),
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

export type NeVillageCorroborationResult = {
  readonly corroborated: readonly DirectoryRow[];
  readonly heldUnconfirmed: readonly DirectoryRow[];
  readonly heldConflict: readonly {
    readonly budgetRow: DirectoryRow;
    readonly secondProofRow: DirectoryRow;
  }[];
};

function normalizeNeMunicipalUnitKey(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/^(?:city|village|town)\s+of\s+/u, '')
    .replace(/\s+(?:city|village|town)$/u, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Second-proof corroboration gate for Nebraska city and village budget minutes rows.
 * Budget minutes are filed in August/September (before December post-election seating), so
 * municipal rows are NEVER seated from budget minutes alone: a row clears `requiresSecondProof`
 * strictly when an independent official source (e.g. certified 2024/2026 election results or
 * county/municipal roster) independently names the same person (`nameKey(first, last)`) for the
 * same Nebraska municipality.
 */
export function corroborateNeVillageBudgetRows(input: {
  readonly budgetRows: readonly DirectoryRow[];
  readonly secondProofRows: readonly DirectoryRow[];
}): NeVillageCorroborationResult {
  const secondByUnit = new Map<string, DirectoryRow[]>();
  for (const row of input.secondProofRows) {
    if (row.holder === null) continue;
    if (row.directory === NE_BUDGET_MINUTES_KEY) continue;
    if (row.unit.state.toUpperCase() !== 'NE') continue;
    const uKey = normalizeNeMunicipalUnitKey(row.unit.name);
    if (uKey === '') continue;
    const list = secondByUnit.get(uKey) ?? [];
    list.push(row);
    secondByUnit.set(uKey, list);
  }

  const corroborated: DirectoryRow[] = [];
  const heldUnconfirmed: DirectoryRow[] = [];
  const heldConflict: {
    readonly budgetRow: DirectoryRow;
    readonly secondProofRow: DirectoryRow;
  }[] = [];

  for (const budgetRow of input.budgetRows) {
    if (budgetRow.holder === null) continue;
    const personKey = nameKey(budgetRow.holder.first, budgetRow.holder.last);
    if (personKey === null) {
      heldUnconfirmed.push(budgetRow);
      continue;
    }

    const uKey = normalizeNeMunicipalUnitKey(budgetRow.unit.name);
    const candidates = (secondByUnit.get(uKey) ?? []).filter((candidate) => {
      if (
        budgetRow.unit.county !== null &&
        candidate.unit.county !== null &&
        normalizeNeMunicipalUnitKey(budgetRow.unit.county) !==
          normalizeNeMunicipalUnitKey(candidate.unit.county)
      ) {
        return false;
      }
      return true;
    });

    if (candidates.length === 0) {
      heldUnconfirmed.push({ ...budgetRow, requiresSecondProof: true });
      continue;
    }

    const matching = candidates.find(
      (candidate) =>
        candidate.holder !== null &&
        nameKey(candidate.holder.first, candidate.holder.last) === personKey,
    );
    if (matching !== undefined) {
      corroborated.push({
        ...budgetRow,
        requiresSecondProof: false,
        quote: words(`${budgetRow.quote} [corroborated by ${matching.directory}]`),
      });
    } else if (candidates[0] !== undefined) {
      heldConflict.push({
        budgetRow: { ...budgetRow, requiresSecondProof: true },
        secondProofRow: candidates[0],
      });
    }
  }

  return { corroborated, heldUnconfirmed, heldConflict };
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

export type NeFireBudgetYearPaper = {
  readonly entry: NeBudgetIndexEntry;
  readonly pages: readonly string[];
};

export type NeFireMultiYearResolution = {
  readonly status: 'seated' | 'held_uncorroborated' | 'held_board_overflow' | 'no_minutes_found';
  readonly rows: readonly DirectoryRow[];
  readonly resolvedYear: string | null;
  readonly minutesDate: string | null;
  readonly resolvedFromPriorSurnames: readonly string[];
  readonly corroboratedByTwoYears: readonly string[];
  readonly corroboratedByVoteLines: readonly string[];
  readonly heldUncorroborated: readonly string[];
  readonly handwrittenPagesSent: number;
  readonly replacementsApplied: readonly { readonly outgoing: string; readonly incoming: string }[];
};

const VOTE_LINE_RE =
  /\b(?:nominated?|nominations?|votes?|voted|re-?elect(?:ed)?|elected|term|motion|moved\s+by|seconded\s+by|ayes?|yeas?|carried)\b/iu;

const POST_ROLL_ELECTION_SIGNAL_RE = /\b(?:nominated?|votes?|re-?elect(?:ed)?|term)\b/iu;

const POST_ROLL_ELECTED_PERSON_RE =
  /\b(?:re-?elected|elected|nominated\s+and\s+elected)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?\s+[A-Z][A-Za-z.'-]+)\b/gu;

const POST_ROLL_REPLACED_PERSON_RE =
  /\b([A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?\s+[A-Z][A-Za-z.'-]+)\s+(?:was\s+)?(?:nominated\s+and\s+)?(?:elected|chosen|voted\s+in)\s+(?:to\s+(?:replace|succeed)|in\s+place\s+of|for\s+the\s+term\s+of)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?\s+[A-Z][A-Za-z.'-]+)\b/gu;

/**
 * Checks whether the body of meeting minutes below the roll call mentions `member` in a vote,
 * nomination, motion, re-election, or term line (providing same-document corroboration alongside
 * the roll call so a single isolated OCR line is never seated alone).
 */
export function hasMinutesVoteLineAgreement(
  pageText: string,
  member: Pick<MinutesRollCallMember, 'holder'>,
): boolean {
  const last = member.holder.last?.toLowerCase() ?? '';
  const first = member.holder.first?.toLowerCase() ?? '';
  if (last === '' || first === '') return false;
  const fullLower = member.holder.full.toLowerCase();

  for (const rawLine of pageText.split(/\r?\n/u)) {
    const line = words(rawLine);
    if (line === '' || !VOTE_LINE_RE.test(line)) continue;
    if (/^(?:present|absent|members?\s+present|roll\s+call)\s*:/iu.test(line)) continue;
    const low = line.toLowerCase();
    if (low.includes(fullLower)) return true;
    const lastRe = new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'iu');
    if (lastRe.test(low)) return true;
  }
  return false;
}

/**
 * Scans post-roll minutes text for annual fire-board election lines (`nominated`, `votes`,
 * `re-elect`, `term`). When voters choose board members at the annual meeting below the roll,
 * treats the roll as the old board and applies any explicit successor replacements.
 */
export function applyPostRollFireMeetingVote(
  members: readonly MinutesRollCallMember[],
  pageText: string,
): {
  readonly members: readonly MinutesRollCallMember[];
  readonly replacements: readonly { readonly outgoing: string; readonly incoming: string }[];
  readonly annualVoteDetected: boolean;
} {
  const base = applyAnnualMeetingElectionReplacements(members, pageText);
  const current = [...base.members];
  const replacements = [...base.replacements];
  const annualVoteDetected = POST_ROLL_ELECTION_SIGNAL_RE.test(pageText);

  POST_ROLL_REPLACED_PERSON_RE.lastIndex = 0;
  let repMatch: RegExpExecArray | null;
  while ((repMatch = POST_ROLL_REPLACED_PERSON_RE.exec(pageText)) !== null) {
    const incomingRaw = words(repMatch[1] ?? '');
    const outgoingRaw = words(repMatch[2] ?? '');
    const incomingHolder = holderName(incomingRaw);
    const outgoingHolder = holderName(outgoingRaw);
    if (!incomingHolder?.first || !incomingHolder.last || !outgoingHolder?.last) continue;

    const outIdx = current.findIndex(
      (m) =>
        m.holder.full.toLowerCase() === outgoingHolder.full.toLowerCase() ||
        m.holder.last?.toLowerCase() === outgoingHolder.last?.toLowerCase(),
    );
    if (outIdx >= 0) {
      const outgoing = current[outIdx];
      if (!outgoing) continue;
      if (!current.some((m) => m.holder.full.toLowerCase() === incomingHolder.full.toLowerCase())) {
        current[outIdx] = {
          holder: incomingHolder,
          role: outgoing.role,
          attendance: 'present',
          quote: words(repMatch[0]),
        };
        replacements.push({ outgoing: outgoing.holder.full, incoming: incomingHolder.full });
      }
    }
  }

  // Also ensure any explicitly elected/re-elected person noted below the roll is preserved if the
  // board has room (< 5 members).
  POST_ROLL_ELECTED_PERSON_RE.lastIndex = 0;
  let elecMatch: RegExpExecArray | null;
  while ((elecMatch = POST_ROLL_ELECTED_PERSON_RE.exec(pageText)) !== null) {
    const candRaw = words(elecMatch[1] ?? '');
    const candHolder = holderName(candRaw);
    if (!candHolder?.first || !candHolder.last) continue;
    const already = current.some(
      (m) =>
        m.holder.first?.toLowerCase() === candHolder.first?.toLowerCase() &&
        m.holder.last?.toLowerCase() === candHolder.last?.toLowerCase(),
    );
    if (!already && current.length < 5) {
      current.push({
        holder: candHolder,
        role: null,
        attendance: 'present',
        quote: words(elecMatch[0]),
      });
    }
  }

  return { members: current, replacements, annualVoteDetected };
}

/**
 * Joins multi-year Nebraska rural/suburban fire district budget papers (current year + prior year,
 * with automatic fallback to 2024-25 and 2023-24 stopping at the first whole 5-member board):
 * - Resolves surname-only tokens in the newer minutes using unique surnames from the prior year's
 *   full names (refusing ambiguous duplicate surnames).
 * - Sends ONLY pages where OCR finds no roll call to the optional `readHandwrittenPage` hook.
 * - Accepts a name ONLY when two budget years agree OR roll call + in-minutes vote lines agree.
 * - Applies post-roll annual-meeting election replacements (`nominated`, `votes`, `re-elect`, `term`).
 * - Formats quotes with `"named in the minutes of <day>"`.
 */
export async function resolveFireBoardAcrossBudgetYears(
  papersNewestFirst: readonly NeFireBudgetYearPaper[],
  options: {
    readonly today: string;
    readonly readHandwrittenPage?: (
      pageText: string,
      entry: NeBudgetIndexEntry,
    ) => Promise<string | null>;
  },
): Promise<NeFireMultiYearResolution> {
  type YearRoll = {
    readonly entry: NeBudgetIndexEntry;
    readonly pageText: string;
    readonly minutesDate: string | null;
    readonly fullMembers: readonly MinutesRollCallMember[];
    readonly surnameTokens: readonly string[];
  };

  const yearRolls: YearRoll[] = [];
  let handwrittenPagesSent = 0;

  for (const paper of papersNewestFirst) {
    const candidatePages = paper.pages.filter((p) => MINUTES_PAGE_RE.test(p));
    let bestRoll: ReturnType<typeof extractMinutesRollCall> | null = null;
    let bestPageText = '';

    for (const pageText of candidatePages) {
      let roll = extractMinutesRollCall(pageText);
      let effectivePage = pageText;
      if (
        roll.members.length === 0 &&
        roll.surnameOnlyTokens.length === 0 &&
        options.readHandwrittenPage !== undefined
      ) {
        handwrittenPagesSent += 1;
        const transcribed = await options
          .readHandwrittenPage(pageText, paper.entry)
          .catch(() => null);
        if (transcribed !== null && transcribed.trim() !== '') {
          effectivePage = transcribed;
          roll = extractMinutesRollCall(transcribed);
        }
      }
      if (roll.isGeneralAttendanceList) continue;
      const score = roll.members.length * 2 + roll.surnameOnlyTokens.length;
      const bestScore =
        bestRoll === null ? -1 : bestRoll.members.length * 2 + bestRoll.surnameOnlyTokens.length;
      if (score > bestScore && score > 0) {
        bestRoll = roll;
        bestPageText = effectivePage;
      }
    }

    if (bestRoll !== null) {
      yearRolls.push({
        entry: paper.entry,
        pageText: bestPageText,
        minutesDate: bestRoll.minutesDate,
        fullMembers: bestRoll.members,
        surnameTokens: bestRoll.surnameOnlyTokens,
      });
    }
  }

  if (yearRolls.length === 0) {
    return {
      status: 'no_minutes_found',
      rows: [],
      resolvedYear: null,
      minutesDate: null,
      resolvedFromPriorSurnames: [],
      corroboratedByTwoYears: [],
      corroboratedByVoteLines: [],
      heldUncorroborated: [],
      handwrittenPagesSent,
      replacementsApplied: [],
    };
  }

  // Build unique-surname lookup from prior years' full names so surname-only roll calls resolve cleanly.
  const fullNameYearCounts = new Map<string, Set<string>>();
  for (const yr of yearRolls) {
    for (const m of yr.fullMembers) {
      const key = `${(m.holder.first ?? '').toLowerCase()}|${(m.holder.last ?? '').toLowerCase()}`;
      if (key === '|') continue;
      const yrs = fullNameYearCounts.get(key) ?? new Set<string>();
      yrs.add(yr.entry.budgetYear);
      fullNameYearCounts.set(key, yrs);
    }
  }

  let bestPartial: NeFireMultiYearResolution | null = null;

  for (let idx = 0; idx < yearRolls.length; idx += 1) {
    const target = yearRolls[idx];
    if (!target) continue;

    // Prior-year unique surname lookup (strictly older years than target, or next available year).
    const surnamePool = new Map<string, MinutesRollCallMember[]>();
    for (let j = idx + 1; j < yearRolls.length; j += 1) {
      const older = yearRolls[j];
      if (!older) continue;
      for (const m of older.fullMembers) {
        const last = m.holder.last?.toLowerCase();
        if (!last) continue;
        const list = surnamePool.get(last) ?? [];
        if (!list.some((x) => x.holder.full.toLowerCase() === m.holder.full.toLowerCase())) {
          list.push(m);
        }
        surnamePool.set(last, list);
      }
    }

    const mergedMembers: MinutesRollCallMember[] = [...target.fullMembers];
    const resolvedFromPriorSurnames: string[] = [];

    for (const rawSurname of target.surnameTokens) {
      const key = words(rawSurname).toLowerCase();
      const matches = surnamePool.get(key);
      // Accept surname resolution ONLY when the prior year uniquely maps that surname to 1 person.
      if (matches !== undefined && matches.length === 1 && matches[0]) {
        const resolved = matches[0];
        if (
          !mergedMembers.some(
            (m) => m.holder.full.toLowerCase() === resolved.holder.full.toLowerCase(),
          )
        ) {
          mergedMembers.push({
            ...resolved,
            quote: `${resolved.holder.full} (matched surname "${rawSurname}" to prior budget year)`,
          });
          resolvedFromPriorSurnames.push(resolved.holder.full);
        }
      }
    }

    const postVote = applyPostRollFireMeetingVote(mergedMembers, target.pageText);
    if (postVote.members.length > 5) {
      if (bestPartial === null) {
        bestPartial = {
          status: 'held_board_overflow',
          rows: [],
          resolvedYear: target.entry.budgetYear,
          minutesDate: target.minutesDate,
          resolvedFromPriorSurnames,
          corroboratedByTwoYears: [],
          corroboratedByVoteLines: [],
          heldUncorroborated: [],
          handwrittenPagesSent,
          replacementsApplied: postVote.replacements,
        };
      }
      continue;
    }

    // Corroboration check: accept ONLY when two years agree OR roll + vote lines agree.
    const corroboratedByTwoYears: string[] = [];
    const corroboratedByVoteLines: string[] = [];
    const heldUncorroborated: string[] = [];
    const acceptedMembers: MinutesRollCallMember[] = [];

    for (const member of postVote.members) {
      const personKey = `${(member.holder.first ?? '').toLowerCase()}|${(member.holder.last ?? '').toLowerCase()}`;
      const yearsSeen = fullNameYearCounts.get(personKey)?.size ?? 0;
      const wasResolvedFromPrior = resolvedFromPriorSurnames.includes(member.holder.full);
      const twoYearsAgree = yearsSeen >= 2 || wasResolvedFromPrior;
      const voteLinesAgree = hasMinutesVoteLineAgreement(target.pageText, member);

      if (twoYearsAgree) {
        corroboratedByTwoYears.push(member.holder.full);
        acceptedMembers.push(member);
      } else if (voteLinesAgree) {
        corroboratedByVoteLines.push(member.holder.full);
        acceptedMembers.push(member);
      } else {
        heldUncorroborated.push(member.holder.full);
      }
    }

    const dayLabel = target.minutesDate ?? target.entry.budgetYear;
    const rawRows: DirectoryRow[] = [];
    for (const member of acceptedMembers) {
      const row = directoryRow({
        directory: NE_BUDGET_MINUTES_KEY,
        unit: {
          state: 'NE',
          name: target.entry.entityName,
          kind: 'special_district',
          county: target.entry.county,
        },
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        holder: member.holder,
        role: member.role,
        selection: 'elected',
        asOf: target.minutesDate,
        readOn: options.today,
        sourceUrl: target.entry.reportUrl,
        quote: `named in the minutes of ${dayLabel}: ${member.quote}`,
      });
      if (!rowCarriesContact(row) && !containsAnyPii(row.quote)) {
        rawRows.push(row);
      }
    }

    const cleaned = cleanRows(rawRows);
    const candidateResult: NeFireMultiYearResolution = {
      status: cleaned.rows.length > 0 ? 'seated' : 'held_uncorroborated',
      rows: cleaned.rows,
      resolvedYear: target.entry.budgetYear,
      minutesDate: target.minutesDate,
      resolvedFromPriorSurnames,
      corroboratedByTwoYears,
      corroboratedByVoteLines,
      heldUncorroborated,
      handwrittenPagesSent,
      replacementsApplied: postVote.replacements,
    };

    // Stop at the first year that yields a complete 5-member fire board!
    if (cleaned.rows.length === 5) {
      return candidateResult;
    }
    if (bestPartial === null || cleaned.rows.length > bestPartial.rows.length) {
      bestPartial = candidateResult;
    }
  }

  return (
    bestPartial ?? {
      status: 'no_minutes_found',
      rows: [],
      resolvedYear: null,
      minutesDate: null,
      resolvedFromPriorSurnames: [],
      corroboratedByTwoYears: [],
      corroboratedByVoteLines: [],
      heldUncorroborated: [],
      handwrittenPagesSent,
      replacementsApplied: [],
    }
  );
}

export type ReadNeBudgetMinutesOptions = {
  readonly budgetYear?: string;
  readonly subtypes?: readonly NeBudgetSubtype[];
  readonly entries?: readonly NeBudgetIndexEntry[];
  readonly maxReports?: number;
  /** Rotate slices deterministically by `ctx.today` when `maxReports < eligible.length` (default true for live index queries). */
  readonly rotateByDay?: boolean;
  /** Optional already-checked report URLs to skip ahead of slicing. */
  readonly skipReportUrls?: ReadonlySet<string>;
  /** Optional callback invoked for each budget PDF URL actually fetched and read. */
  readonly onReportRead?: (url: string) => void;
  readonly wasOnNovemberBallot?: (entityName: string, memberFullName: string) => boolean;
  readonly extractPages?: (bytes: Uint8Array) => Promise<readonly string[]>;
  /** Optional multi-year fallback depth (1-4 years) for Fire Districts; defaults to 4 when enabled. */
  readonly multiYearFireFallback?: boolean;
  /** Optional handwriting reader invoked ONLY on pages where OCR extracts no roll call. */
  readonly readHandwrittenPage?: (
    pageText: string,
    entry: NeBudgetIndexEntry,
  ) => Promise<string | null>;
  /** Optional output sink populated with dead PDF links (HTTP 200 HTML shells) and county fallbacks. */
  readonly onBrokenLink?: (broken: BrokenNeBudgetLink) => void;
};

type NeBudgetMergeRow = {
  readonly unit_name: string;
  readonly unit_county?: string | null | undefined;
  readonly source_url: string;
};

/**
 * Merges freshly read Nebraska budget-minutes rows into previously stored rows across nightly
 * rotating slices: replaces districts updated in `freshRows` while carrying forward stored rows
 * for districts outside tonight's slice.
 */
export function mergeNeBudgetMinutesRows<T extends NeBudgetMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
): T[] {
  if (freshRows.length === 0) return [...priorRows];
  const replacedDistricts = new Set<string>();
  const replacedUrls = new Set<string>();
  for (const row of freshRows) {
    replacedDistricts.add(
      `${(row.unit_county ?? '').toLowerCase()}|${normalizeEntityMatchKey(row.unit_name)}`,
    );
    replacedUrls.add(row.source_url);
  }
  const retained = priorRows.filter((row) => {
    const dKey = `${(row.unit_county ?? '').toLowerCase()}|${normalizeEntityMatchKey(row.unit_name)}`;
    return !replacedDistricts.has(dKey) && !replacedUrls.has(row.source_url);
  });
  return [...freshRows, ...retained];
}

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
      const yearsToQuery =
        options.multiYearFireFallback === true && subtype === NE_BUDGET_SUBTYPE_FIRE
          ? priorNeBudgetYears(budgetYear, 4)
          : [budgetYear];
      for (const queryYear of yearsToQuery) {
        const idxRes = await streamTransientBytes(ctx, NE_AUDITOR_INDEX_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            Accept: 'text/html',
          },
          body: buildNeBudgetIndexBody({ year: queryYear, subtype, csv: 0 }),
          maxBytes: MAX_INDEX_BYTES,
        });
        if (idxRes.kind !== 'ok') {
          if (idxRes.kind === 'refused') refused.push(idxRes.url);
          else if (idxRes.kind === 'fetch_error') failed.push(idxRes.url);
          continue;
        }
        const html = Buffer.from(idxRes.bytes).toString('utf8');
        collectedEntries.push(...parseNeBudgetIndexHtml(html, NE_AUDITOR_BASE_URL, queryYear));
      }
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
  const unread =
    options.skipReportUrls !== undefined && options.skipReportUrls.size > 0
      ? eligible.filter((entry) => !options.skipReportUrls?.has(entry.reportUrl))
      : eligible;
  const defaultLimit =
    options.entries !== undefined ? unread.length : DEFAULT_NE_BUDGET_MAX_REPORTS;
  const limit = Math.max(0, options.maxReports ?? defaultLimit);
  const shouldRotate = options.rotateByDay ?? options.entries === undefined;
  const targets = shouldRotate
    ? selectRotatingSlice(unread, limit, ctx.today)
    : unread.slice(0, limit);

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

  const fireEntriesByDistrict = new Map<string, NeFireBudgetYearPaper[]>();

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
    options.onReportRead?.(pdfUrl);
    const pages = await extractPages(pdfRes.bytes);

    if (
      options.multiYearFireFallback === true &&
      classifyNeBudgetEntity(entry.subdivisionType, entry.entityName) === 'fire'
    ) {
      const dKey = `${(entry.county ?? '').toLowerCase()}|${normalizeEntityMatchKey(entry.entityName)}`;
      const list = fireEntriesByDistrict.get(dKey) ?? [];
      list.push({ entry: { ...entry, reportUrl: pdfUrl }, pages });
      fireEntriesByDistrict.set(dKey, list);
      continue;
    }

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

  for (const papers of fireEntriesByDistrict.values()) {
    const ordered = [...papers].sort((a, b) =>
      b.entry.budgetYear.localeCompare(a.entry.budgetYear),
    );
    const resolved = await resolveFireBoardAcrossBudgetYears(ordered, {
      today: ctx.today,
      ...(options.readHandwrittenPage !== undefined
        ? { readHandwrittenPage: options.readHandwrittenPage }
        : {}),
    });
    if (resolved.status === 'seated') {
      rows.push(...resolved.rows);
    } else if (resolved.status !== 'no_minutes_found') {
      unreadLines.push(`NE ${ordered[0]?.entry.entityName ?? 'Fire District'}: ${resolved.status}`);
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
