// Local copies of New York State Library Annual Reports (`CR-86`, Dec 30 NY library evidence).
//
// Decodes public library-hosted copies of NYSED/NYSL Annual Report PDFs (BTCollect / website
// copies) without requiring a reporting-system account:
//   1. Locates the board-member selection question BY LABEL (never hardcoded question number, as
//      question numbering shifts across 2020–2025 editions), excluding form instructions/directions.
//   2. Decodes `public_vote` vs `appointed` vs `unknown`. An `appointed` response (e.g. Canastota
//      `census:153052`) stops any elected inference immediately (`hold_appointed_method`).
//   3. Extracts trustee `First Name` / `Last Name` pairs and `Term Expires` fields across page
//      breaks while stripping all personal contact fields (`Address`, `Phone`, `Email`) in memory.
//   4. Enforces the critical trap guard: ZERO extracted name fields (e.g. website copies that
//      omit personal trustee rows) NEVER establish an empty board or infer vacancies!
//   5. Deduplicates multiple annual editions per library unit key (e.g. 11 editions across 8 keys
//      count once per unit: 7 `public_vote` + 1 `appointed` held) and preserves form year, as-of
//      date, term, and qualification separately pending local clerk/minutes refresh.
import { looksPersonal } from '@citizenrun/shared';
import { holderName, words } from './state-local-rosters/types.ts';
import type { HolderName } from './state-local-rosters/types.ts';

export type NyLibrarySelectionMethod = 'public_vote' | 'appointed' | 'unknown';

export type NyLibraryReportAction =
  | 'check_current_selection_and_roster'
  | 'hold_appointed_method'
  | 'review_unknown_selection_method';

export type NyLibraryAnnualReportTrustee = {
  readonly fullName: string;
  readonly holder: HolderName | null;
  readonly termEndRaw: string | null;
  readonly termEndYear: number | null;
  readonly pageNumber: number | null;
};

export type ParsedNyLibraryAnnualReport = {
  readonly ref: string;
  readonly unitKey: string;
  readonly scopeSlug: string;
  readonly reportYear: number | null;
  readonly sourceUrl: string;
  readonly sha256: string | null;
  readonly retrievedUtc: string | null;
  readonly selectionQuestionFound: boolean;
  readonly selectionQuestionLabel: string | null;
  readonly selectionMethod: NyLibrarySelectionMethod;
  readonly action: NyLibraryReportAction;
  readonly firstLastLabelPairs: number;
  readonly reportedExpiryFields: number;
  readonly vacantMentions: number;
  /**
   * Explicit occupancy classification:
   * - `trustees_extracted`: trustee name pairs were present in the PDF text.
   * - `unobserved_in_report`: zero name fields appeared in extracted text (NEVER treated as empty board!).
   * - `held_appointed`: board is appointed; elected trustee inference blocked.
   */
  readonly boardOccupancyStatus: 'trustees_extracted' | 'unobserved_in_report' | 'held_appointed';
  /** Always false when `firstLastLabelPairs === 0`: absence of name fields never proves an empty board. */
  readonly emptyBoardInferred: false;
  /** Annual self-reporting can lag actual service; always requires local notice/minutes verification. */
  readonly requiresLocalRefresh: true;
  readonly trustees: readonly NyLibraryAnnualReportTrustee[];
  readonly strippedPiiCount: number;
};

export type ReconciledNyLibraryUnit = {
  readonly unitKey: string;
  readonly scopeSlug: string;
  readonly editionCount: number;
  readonly latestReportYear: number | null;
  readonly selectionMethod: NyLibrarySelectionMethod;
  readonly action: NyLibraryReportAction;
  readonly totalFirstLastLabelPairs: number;
  readonly totalReportedExpiryFields: number;
  readonly totalVacantMentions: number;
  readonly editions: readonly ParsedNyLibraryAnnualReport[];
};

export type ReconciledNyLibraryReportBatch = {
  readonly totalEditions: number;
  readonly uniqueUnitCount: number;
  readonly publicVoteUnitCount: number;
  readonly appointedHeldUnitCount: number;
  readonly unknownUnitCount: number;
  readonly totalFirstLastLabelPairs: number;
  readonly totalReportedExpiryFields: number;
  readonly units: readonly ReconciledNyLibraryUnit[];
};

const PII_LINE_RE =
  /^\s*(?:street|mailing|home|residence|residential|business)?\s*(?:address|addr|phone|telephone|cell|mobile|fax|email|e-mail|zip(?:\s+code)?|city\s*,?\s*state|city\/state\/zip)\s*[:-]/iu;

const INLINE_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const INLINE_PHONE_RE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/gu;

const SELECTION_QUESTION_LABEL_RE =
  /(?:how\s+are\s+(?:the\s+)?(?:library\s+)?(?:board\s+of\s+trustees(?:\s+members)?|board\s+members|trustees|members)\s+selected|selection\s+of\s+(?:board\s+members|trustees)|method\s+of\s+(?:board\s+|trustee\s+)?selection|trustees?\s+(?:are\s+)?(?:elected|appointed)\s+by|board\s+member\s+selection)/iu;

const FORM_INSTRUCTION_RE =
  /^\s*(?:note\s*:|instructions?\s*:|directions?\s*:|please\s+select|check\s+one|select\s+one|enter\s+the\s+number|for\s+public\s+libraries)/iu;

const CHECKED_PUBLIC_VOTE_RE =
  /(?:(?:\[[xX✓✔]\]|[☑☒✓✔]|selected\s*[:-]|answer\s*[:-]|response\s*[:-])\s*[^;\n]{0,40}\b(?:public\s+vote|elected\s+by\s+(?:the\s+)?(?:public|voters|district\s+voters)|voter[\s-]elected)\b|\b(?:public\s+vote|elected\s+by\s+(?:the\s+)?(?:public|voters|district\s+voters))\b\s*(?:[-–—:]\s*)?(?:\[[xX✓✔]\]|[☑☒✓✔]|yes\b))/iu;

const CHECKED_APPOINTED_RE =
  /(?:(?:\[[xX✓✔]\]|[☑☒✓✔]|selected\s*[:-]|answer\s*[:-]|response\s*[:-])\s*[^;\n]{0,40}\b(?:appointed(?:\s+by\b)?|appointment)\b|\b(?:appointed(?:\s+by\s+[^;\n]{1,40})?)\b\s*(?:[-–—:]\s*)?(?:\[[xX✓✔]\]|[☑☒✓✔]|yes\b))/iu;

const FIRST_NAME_RE = /^\s*(?:\d+(?:\.\d+)*\s+)?first\s+name\s*[:-]?\s*(.*)$/iu;
const LAST_NAME_RE = /^\s*(?:\d+(?:\.\d+)*\s+)?last\s+name\s*[:-]?\s*(.*)$/iu;
const TERM_EXPIRES_RE =
  /^\s*(?:\d+(?:\.\d+)*\s+)?(?:term\s+)?(?:expir(?:ation|es?)|end\s+date|term\s+end)\s*(?:date|year)?\s*[:-]?\s*(.*)$/iu;
const VACANT_VALUE_RE = /\b(?:vacant|vacancy|open\s+seat|unfilled)\b/iu;
const PAGE_MARKER_RE = /^\s*(?:---\s*)?page\s+(\d+)(?:\s+of\s+\d+)?(?:\s*---)?\s*$/iu;

function extractReportYear(text: string, sourceUrl: string): number | null {
  const headingMatch =
    /\b(20\d{2})\s+(?:nysl?|new\s+york\s+state\s+library)?\s*annual\s+report\b/iu.exec(text);
  if (headingMatch?.[1] !== undefined) return Number(headingMatch[1]);
  const periodMatch = /\bannual\s+report\s+(?:for\s+)?(?:calendar\s+year\s+)?(20\d{2})\b/iu.exec(
    text,
  );
  if (periodMatch?.[1] !== undefined) return Number(periodMatch[1]);
  const urlMatch =
    /(?:annual[-_%\s]*report[-_%\s]*|nys[-_%\s]*annual[-_%\s]*report[-_%\s]*|\/)(20\d{2})\b/iu.exec(
      sourceUrl,
    );
  if (urlMatch?.[1] !== undefined) return Number(urlMatch[1]);
  return null;
}

function extractExpiryYear(raw: string): number | null {
  const m = /\b(20\d{2})\b/u.exec(raw);
  return m?.[1] !== undefined ? Number(m[1]) : null;
}

function scrubLine(rawLine: string): { readonly text: string | null; readonly stripped: number } {
  if (PII_LINE_RE.test(rawLine)) {
    return { text: null, stripped: 1 };
  }
  let stripped = 0;
  let cleaned = rawLine;
  for (const pat of [INLINE_EMAIL_RE, INLINE_PHONE_RE]) {
    pat.lastIndex = 0;
    cleaned = cleaned.replace(pat, () => {
      stripped += 1;
      return '';
    });
  }
  const normalized = words(cleaned);
  return { text: normalized, stripped };
}

/**
 * Parses extracted text from a local copy of a New York State Library Annual Report PDF.
 * - Locates the board-member selection question by label (tolerant of changing question numbers).
 * - Excludes form directions/instructions when decoding the selected answer.
 * - Reads trustee First Name / Last Name pairs and expiry fields across page breaks, stripping PII.
 * - Stops elected trustee promotion immediately when `selectionMethod === 'appointed'`.
 * - Never interprets `0` extracted name fields as an empty board or vacancy.
 */
export function parseNyLibraryAnnualReport(
  rawText: string,
  meta: {
    readonly ref: string;
    readonly unitKey: string;
    readonly scopeSlug: string;
    readonly sourceUrl: string;
    readonly sha256?: string | null;
    readonly retrievedUtc?: string | null;
    readonly reportYear?: number | null;
  },
): ParsedNyLibraryAnnualReport {
  let strippedPiiCount = 0;
  let selectionQuestionFound = false;
  let selectionQuestionLabel: string | null = null;
  let selectionWindowRemaining = 0;
  let selectionMethod: NyLibrarySelectionMethod = 'unknown';

  let currentPage: number | null = null;
  let pendingFirstName: string | null = null;
  let firstLastLabelPairs = 0;
  let reportedExpiryFields = 0;
  let vacantMentions = 0;
  const trustees: NyLibraryAnnualReportTrustee[] = [];

  const lines = rawText.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  for (const rawLine of lines) {
    const pageMarker = PAGE_MARKER_RE.exec(rawLine);
    if (pageMarker?.[1] !== undefined) {
      currentPage = Number(pageMarker[1]);
      continue;
    }

    const scrubbed = scrubLine(rawLine);
    strippedPiiCount += scrubbed.stripped;
    if (scrubbed.text === null || scrubbed.text === '') continue;
    const line = scrubbed.text;

    // 1. Selection question detection by label (question number independent)
    if (SELECTION_QUESTION_LABEL_RE.test(line)) {
      selectionQuestionFound = true;
      selectionQuestionLabel = line;
      selectionWindowRemaining = 6;
    }

    if (selectionWindowRemaining > 0 && !FORM_INSTRUCTION_RE.test(line)) {
      if (CHECKED_APPOINTED_RE.test(line)) {
        selectionMethod = 'appointed';
        selectionWindowRemaining = 0;
      } else if (CHECKED_PUBLIC_VOTE_RE.test(line)) {
        selectionMethod = 'public_vote';
        selectionWindowRemaining = 0;
      } else {
        selectionWindowRemaining -= 1;
      }
    }

    // 2. Trustee block parsing (persists across page breaks via `pendingFirstName`)
    const firstMatch = FIRST_NAME_RE.exec(line);
    if (firstMatch?.[1] !== undefined) {
      const val = words(firstMatch[1]);
      if (VACANT_VALUE_RE.test(val)) {
        vacantMentions += 1;
        pendingFirstName = null;
      } else if (val !== '' && !looksPersonal(val)) {
        pendingFirstName = val;
      } else {
        pendingFirstName = null;
      }
      continue;
    }

    const lastMatch = LAST_NAME_RE.exec(line);
    if (lastMatch?.[1] !== undefined) {
      const val = words(lastMatch[1]);
      if (VACANT_VALUE_RE.test(val)) {
        vacantMentions += 1;
        pendingFirstName = null;
      } else if (pendingFirstName !== null && val !== '' && !looksPersonal(val)) {
        const fullName = words(`${pendingFirstName} ${val}`);
        firstLastLabelPairs += 1;
        trustees.push({
          fullName,
          holder: holderName(fullName),
          termEndRaw: null,
          termEndYear: null,
          pageNumber: currentPage,
        });
        pendingFirstName = null;
      } else {
        pendingFirstName = null;
      }
      continue;
    }

    const expiryMatch = TERM_EXPIRES_RE.exec(line);
    if (expiryMatch?.[1] !== undefined) {
      const val = words(expiryMatch[1]);
      if (val !== '') {
        reportedExpiryFields += 1;
        if (VACANT_VALUE_RE.test(val)) {
          vacantMentions += 1;
        } else if (trustees.length > 0) {
          const lastIdx = trustees.length - 1;
          const prev = trustees[lastIdx];
          if (prev !== undefined && prev.termEndRaw === null) {
            trustees[lastIdx] = {
              ...prev,
              termEndRaw: val,
              termEndYear: extractExpiryYear(val),
            };
          }
        }
      }
      continue;
    }

    if (VACANT_VALUE_RE.test(line) && /\b(?:trustee|seat|board\s+member|position)\b/iu.test(line)) {
      vacantMentions += 1;
    }
  }

  const action: NyLibraryReportAction =
    selectionMethod === 'appointed'
      ? 'hold_appointed_method'
      : selectionMethod === 'public_vote'
        ? 'check_current_selection_and_roster'
        : 'review_unknown_selection_method';

  // If the board is appointed, block elected trustee output completely.
  const emittedTrustees = selectionMethod === 'appointed' ? [] : trustees;
  const boardOccupancyStatus: ParsedNyLibraryAnnualReport['boardOccupancyStatus'] =
    selectionMethod === 'appointed'
      ? 'held_appointed'
      : emittedTrustees.length > 0
        ? 'trustees_extracted'
        : 'unobserved_in_report';

  return {
    ref: meta.ref,
    unitKey: meta.unitKey,
    scopeSlug: meta.scopeSlug,
    reportYear: meta.reportYear ?? extractReportYear(rawText, meta.sourceUrl),
    sourceUrl: meta.sourceUrl,
    sha256: meta.sha256 ?? null,
    retrievedUtc: meta.retrievedUtc ?? null,
    selectionQuestionFound,
    selectionQuestionLabel,
    selectionMethod,
    action,
    firstLastLabelPairs,
    reportedExpiryFields,
    vacantMentions,
    boardOccupancyStatus,
    emptyBoardInferred: false,
    requiresLocalRefresh: true,
    trustees: emittedTrustees,
    strippedPiiCount,
  };
}

/**
 * Deduplicates multiple annual NYSL library report editions by Census unit key so repeated
 * annual filings (e.g. 3 Lindenhurst editions, 2 Piermont editions) count ONCE per library unit
 * while preserving every edition's provenance and holding any `appointed` unit.
 */
export function reconcileNyLibraryAnnualReports(
  reports: readonly ParsedNyLibraryAnnualReport[],
): ReconciledNyLibraryReportBatch {
  const byUnit = new Map<string, ParsedNyLibraryAnnualReport[]>();
  for (const report of reports) {
    const list = byUnit.get(report.unitKey) ?? [];
    list.push(report);
    byUnit.set(report.unitKey, list);
  }

  const units: ReconciledNyLibraryUnit[] = [];
  let publicVoteUnitCount = 0;
  let appointedHeldUnitCount = 0;
  let unknownUnitCount = 0;
  let totalFirstLastLabelPairs = 0;
  let totalReportedExpiryFields = 0;

  for (const [unitKey, editions] of byUnit) {
    const sorted = [...editions].sort((a, b) => (b.reportYear ?? 0) - (a.reportYear ?? 0));
    const latest = sorted[0];
    if (latest === undefined) continue;

    // Conservative method rule: any latest appointed record holds the unit immediately.
    const selectionMethod: NyLibrarySelectionMethod =
      latest.selectionMethod !== 'unknown'
        ? latest.selectionMethod
        : (sorted.find((e) => e.selectionMethod !== 'unknown')?.selectionMethod ?? 'unknown');

    const action: NyLibraryReportAction =
      selectionMethod === 'appointed'
        ? 'hold_appointed_method'
        : selectionMethod === 'public_vote'
          ? 'check_current_selection_and_roster'
          : 'review_unknown_selection_method';

    if (selectionMethod === 'public_vote') publicVoteUnitCount += 1;
    else if (selectionMethod === 'appointed') appointedHeldUnitCount += 1;
    else unknownUnitCount += 1;

    const unitPairs = sorted.reduce((s, e) => s + e.firstLastLabelPairs, 0);
    const unitExpiries = sorted.reduce((s, e) => s + e.reportedExpiryFields, 0);
    const unitVacants = sorted.reduce((s, e) => s + e.vacantMentions, 0);
    totalFirstLastLabelPairs += unitPairs;
    totalReportedExpiryFields += unitExpiries;

    units.push({
      unitKey,
      scopeSlug: latest.scopeSlug,
      editionCount: sorted.length,
      latestReportYear: latest.reportYear,
      selectionMethod,
      action,
      totalFirstLastLabelPairs: unitPairs,
      totalReportedExpiryFields: unitExpiries,
      totalVacantMentions: unitVacants,
      editions: sorted,
    });
  }

  return {
    totalEditions: reports.length,
    uniqueUnitCount: units.length,
    publicVoteUnitCount,
    appointedHeldUnitCount,
    unknownUnitCount,
    totalFirstLastLabelPairs,
    totalReportedExpiryFields,
    units,
  };
}
