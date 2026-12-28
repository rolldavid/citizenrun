// Universal county canvass PDF parser for ES&S Electionware, Dominion (summary and
// Statement of Votes Cast table-header layouts), and Hart summary reports.
// Extracts contests, vote-for counts (digits and English words), term/special flags, candidate
// tallies, party codes, write-in totals, and printed total votes cast. Enforces an election-night
// certification guard, a self-verifying arithmetic gate, city vote-for hold rules, and
// cross-county district aggregation.
import { getDocumentProxy } from 'unpdf';
import { ContestAccumulator, cleanCell, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';
import {
  isPageFurnitureName,
  normalizeWinnerKey,
  repeatedFileWinners,
  suspiciousWinnerReason,
} from './winner-guard.ts';

export const SOURCE_IDS = ['county-canvass-pdf'] as const;

const DEFAULT_SOURCE = 'county-canvass-pdf';

export type CanvassVendor = 'electionware' | 'dominion' | 'hart' | 'unknown';

export type CanvassVerificationStatus =
  | 'verified'
  | 'unverified_no_total'
  | 'withheld_arithmetic_mismatch'
  | 'withheld_no_total'
  | 'withheld_suspicious_winner'
  | 'withheld_missing_vote_for'
  | 'withheld_conflicting_vote_for'
  | 'withheld_empty_title';

export type CanvassContestFlags = {
  readonly unexpired: boolean;
  readonly shortTerm: boolean;
  readonly special: boolean;
};

export type CanvassCertificationCheck = {
  readonly accepted: boolean;
  readonly certified: boolean;
  readonly reason:
    | 'certified_official'
    | 'unmarked_post_canvass'
    | 'rejected_unofficial'
    | 'rejected_preliminary'
    | 'rejected_election_night'
    | 'rejected_unmarked';
};

export type CanvassContestRecord = {
  readonly tally: ContestTally;
  readonly flags: CanvassContestFlags;
  readonly printedTotalVotes: number | null;
  readonly computedTotalVotes: number;
  readonly verification: CanvassVerificationStatus;
};

export type WithheldCanvassContest = {
  readonly contestName: string;
  readonly districtText: string | null;
  readonly partyText: string | null;
  readonly flags: CanvassContestFlags;
  readonly printedTotalVotes: number | null;
  readonly computedTotalVotes: number;
  readonly delta: number | null;
  readonly verification:
    | 'withheld_arithmetic_mismatch'
    | 'withheld_no_total'
    | 'withheld_suspicious_winner'
    | 'withheld_missing_vote_for'
    | 'withheld_conflicting_vote_for'
    | 'withheld_empty_title';
  readonly tally: ContestTally;
};

export type CountyCanvassParseResult = {
  readonly vendor: CanvassVendor;
  readonly certification: CanvassCertificationCheck;
  readonly electionLabel: string | null;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly CanvassContestRecord[];
  readonly withheld: readonly WithheldCanvassContest[];
  readonly skippedBallotQuestions: number;
};

export type CanvassParseOptions = {
  readonly sourceId?: string | undefined;
  readonly jurisdictionText?: string | null | undefined;
  readonly electionLabel?: string | null | undefined;
  /** Optional x-coordinate column boundaries for multi-column PDF statements. */
  readonly columns?: readonly number[] | undefined;
  /** When true, reject PDFs that lack an explicit official/certified banner. Defaults to false. */
  readonly requireExplicitCertification?: boolean | undefined;
  /** When true, withhold contests that do not print a verifiable total votes cast line. Defaults to false. */
  readonly requirePrintedTotal?: boolean | undefined;
  /** When true, skip ballot questions (Yes/No, For/Against, Retain). Defaults to true. */
  readonly skipBallotQuestions?: boolean | undefined;
  /** When true, withhold any city contest whose file prints no Vote-For / seat count. Defaults to false. */
  readonly holdCityWithoutVoteFor?: boolean | undefined;
};

type PdfGlyph = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly text: string;
};

/**
 * Extracts reading-order text lines from a county canvass PDF using `unpdf`.
 * Supports optional x-coordinate column splits for multi-column canvass reports.
 */
export async function extractCanvassPdfLines(
  raw: Uint8Array,
  options?: {
    readonly sourceId?: string | undefined;
    readonly columns?: readonly number[] | undefined;
  },
): Promise<readonly string[]> {
  const sourceId = options?.sourceId ?? DEFAULT_SOURCE;
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  } catch {
    throw new ResultsFormatError(sourceId, 'the export is not a readable PDF');
  }
  const starts =
    options?.columns !== undefined && options.columns.length > 0
      ? [...options.columns].sort((a, b) => a - b)
      : [0];
  const lines: string[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    let content: Awaited<ReturnType<Awaited<ReturnType<typeof doc.getPage>>['getTextContent']>>;
    try {
      const page = await doc.getPage(pageNum);
      content = await page.getTextContent();
    } catch {
      throw new ResultsFormatError(sourceId, 'the export is not a readable PDF');
    }
    const items: PdfGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const text = cleanCell(item.str);
      if (text === '') continue;
      const rawWidth: unknown = 'width' in item ? item.width : undefined;
      const width =
        typeof rawWidth === 'number' && Number.isFinite(rawWidth) && rawWidth > 0
          ? rawWidth
          : text.length * 4.5;
      items.push({ x, y, width, text });
    }
    const buckets: PdfGlyph[][] = starts.map(() => []);
    for (const item of items) {
      let col = 0;
      for (let i = 0; i < starts.length; i += 1) {
        const boundary = starts[i];
        if (boundary !== undefined && item.x >= boundary) {
          col = i;
        }
      }
      buckets[col]?.push(item);
    }
    for (const bucket of buckets) {
      lines.push(...groupColumnLines(bucket));
    }
  }
  return lines;
}

const SOV_FIRST_COL_HEADER_RE =
  /^(?:Precinct(?:\s+Name)?|Jurisdiction|County|District|Township\s*\/\s*City|City\s*\/\s*Township|Ward\s*\/\s*Precinct|Polling\s+Place)$/iu;
const SOV_TOTAL_ROW_LABEL_RE =
  /^(?:Total(?:\s+Votes)?|Totals?|County\s+Total|Grand\s+Total|District\s+Total|Jurisdiction\s+Total|Cumulative(?:\s+Total)?|All\s+Precincts(?:\s+Total)?):?$/iu;
const SOV_COUNT_OR_PCT_CELL_RE = /^(?:\d{1,3}(?:,\d{3})*|\d+|\d{1,3}(?:\.\d+)?%|-|—|\*)$/u;

function mergeAdjacentRowGlyphs(
  items: readonly PdfGlyph[],
  columnGapPt: number,
): { readonly x: number; readonly endX: number; readonly text: string }[] {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const cells: { x: number; endX: number; text: string }[] = [];
  for (const item of sorted) {
    const prev = cells.at(-1);
    if (prev !== undefined && item.x - prev.endX < columnGapPt) {
      prev.text = `${prev.text} ${item.text}`.replace(/\s+/gu, ' ').trim();
      prev.endX = Math.max(prev.endX, item.x + item.width);
    } else {
      cells.push({ x: item.x, endX: item.x + item.width, text: item.text });
    }
  }
  return cells;
}

function formatGlyphRowsWithSovColumns(
  rows: readonly { readonly y: number; readonly items: readonly PdfGlyph[] }[],
): readonly string[] {
  // Check whether this page bucket contains a Dominion Statement of Votes Cast table
  // (a Precinct/Jurisdiction header row and a Total row with >= 2 spatially separated numeric cells).
  const segmented = rows.map((row) => mergeAdjacentRowGlyphs(row.items, 10));
  const hasSovHeaderRow = segmented.some(
    (cells) => cells.length >= 2 && SOV_FIRST_COL_HEADER_RE.test(cells[0]?.text ?? ''),
  );
  const hasSovTotalRow = segmented.some(
    (cells) =>
      cells.length >= 3 &&
      SOV_TOTAL_ROW_LABEL_RE.test(cells[0]?.text ?? '') &&
      cells.slice(1).filter((c) => SOV_COUNT_OR_PCT_CELL_RE.test(c.text)).length >= 2,
  );
  if (!hasSovHeaderRow || !hasSovTotalRow) {
    return rows
      .map((row) =>
        [...row.items]
          .sort((a, b) => a.x - b.x)
          .map((item) => item.text)
          .join(' ')
          .replace(/\s+/gu, ' ')
          .trim(),
      )
      .filter((line) => line !== '');
  }

  // Reconstruct Dominion SOVC blocks using numeric column x-anchors so multi-line wrapped
  // candidate names in table headers align accurately with their vote columns.
  const out: string[] = [];
  let idx = 0;
  while (idx < rows.length) {
    const rowCells = segmented[idx] ?? [];
    if (rowCells.length >= 2 && SOV_FIRST_COL_HEADER_RE.test(rowCells[0]?.text ?? '')) {
      // Find the matching Total row below this header row.
      let totalIdx = -1;
      for (let j = idx + 1; j < rows.length; j += 1) {
        const probe = segmented[j] ?? [];
        if (probe.length >= 2 && SOV_FIRST_COL_HEADER_RE.test(probe[0]?.text ?? '')) break;
        if (
          probe.length >= 3 &&
          SOV_TOTAL_ROW_LABEL_RE.test(probe[0]?.text ?? '') &&
          probe.slice(1).filter((c) => SOV_COUNT_OR_PCT_CELL_RE.test(c.text)).length >= 2
        ) {
          totalIdx = j;
          break;
        }
      }
      if (totalIdx !== -1) {
        const totalCells = segmented[totalIdx] ?? [];
        const numericCols = totalCells.slice(1).map((c) => (c.x + c.endX) / 2);
        const firstNumX = totalCells[1]?.x ?? 0;
        const labelEndX = totalCells[0]?.endX ?? 0;
        const labelSplitX =
          labelEndX > 0 && firstNumX > labelEndX ? (labelEndX + firstNumX) / 2 : firstNumX - 8;

        // Include up to 2 wrapped header rows immediately above the Precinct row when their
        // glyphs sit strictly in the numeric columns (e.g. first name on row above last name).
        let headerStartIdx = idx;
        for (let up = 1; up <= 2 && idx - up >= 0; up += 1) {
          const prevCells = segmented[idx - up] ?? [];
          if (
            prevCells.length >= 2 &&
            prevCells.every(
              (c) => c.x >= labelSplitX - 12 && !SOV_COUNT_OR_PCT_CELL_RE.test(c.text),
            ) &&
            out.length > 0
          ) {
            headerStartIdx = idx - up;
            out.pop();
          } else {
            break;
          }
        }

        // Also absorb any wrapped continuation header line directly below the Precinct row
        // before the first numeric precinct row starts.
        let headerEndIdx = idx;
        while (headerEndIdx + 1 < totalIdx) {
          const nextCells = segmented[headerEndIdx + 1] ?? [];
          const hasNumbers = nextCells
            .slice(1)
            .some((c) => VOTE_INT_TOKEN.test(c.text) || PERCENT_TOKEN.test(c.text));
          if (hasNumbers || nextCells.length === 0) break;
          // Stop if this is a party sub-header row (let line parser handle party sub-headers cleanly).
          const nonEmpty = nextCells.map((c) => c.text).filter((t) => t !== '');
          if (nonEmpty.length > 0 && nonEmpty.every((t) => normalizePartyCode(t) !== null)) break;
          headerEndIdx += 1;
        }

        const assignToCol = (cell: { readonly x: number; readonly endX: number }): number => {
          const center = (cell.x + cell.endX) / 2;
          if (cell.x < labelSplitX && center < firstNumX - 6) return 0;
          let bestCol = 1;
          let bestDist = Number.POSITIVE_INFINITY;
          for (let c = 0; c < numericCols.length; c += 1) {
            const anchor = numericCols[c] ?? 0;
            const dist = Math.abs(center - anchor);
            if (dist < bestDist) {
              bestDist = dist;
              bestCol = c + 1;
            }
          }
          return bestCol;
        };

        const headerCols: string[] = Array.from({ length: numericCols.length + 1 }, () => '');
        for (let h = headerStartIdx; h <= headerEndIdx; h += 1) {
          for (const cell of segmented[h] ?? []) {
            const colIdx = assignToCol(cell);
            const existing = headerCols[colIdx] ?? '';
            headerCols[colIdx] =
              existing === ''
                ? cell.text
                : existing.endsWith('-')
                  ? `${existing}${cell.text}`
                  : `${existing} ${cell.text}`;
          }
        }
        out.push(headerCols.map((c) => c.trim()).join('\t'));

        for (let r = headerEndIdx + 1; r <= totalIdx; r += 1) {
          const dataCols: string[] = Array.from({ length: numericCols.length + 1 }, () => '');
          for (const cell of segmented[r] ?? []) {
            const colIdx = assignToCol(cell);
            const existing = dataCols[colIdx] ?? '';
            dataCols[colIdx] = existing === '' ? cell.text : `${existing} ${cell.text}`;
          }
          out.push(dataCols.map((c) => c.trim()).join('\t'));
        }
        idx = totalIdx + 1;
        continue;
      }
    }

    const plain = [...(rows[idx]?.items ?? [])]
      .sort((a, b) => a.x - b.x)
      .map((item) => item.text)
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (plain !== '') out.push(plain);
    idx += 1;
  }
  return out;
}

function groupColumnLines(items: readonly PdfGlyph[]): readonly string[] {
  const rows: { y: number; items: PdfGlyph[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const existing = rows.find((row) => Math.abs(row.y - item.y) <= 2.5);
    if (existing === undefined) {
      rows.push({ y: item.y, items: [item] });
    } else {
      existing.items.push(item);
    }
  }
  const ordered = rows.sort((a, b) => b.y - a.y);
  return formatGlyphRowsWithSovColumns(ordered);
}

// --- Election-Night Guard ------------------------------------------------------------------------

const UNOFFICIAL_BANNER =
  /\b(?:unofficial|semi-?official|incomplete|test\s+deck|sample\s+ballot)\b/iu;
const PRELIMINARY_BANNER = /\b(?:preliminary|draft\s+results?|unverified)\b/iu;
const ELECTION_NIGHT_BANNER = /\belection\s+night\b/iu;
const EXPLICIT_CERTIFIED_BANNER =
  /\b(?:official\s+(?:results?|summary|canvass|final|certified|statement|abstract|election\s+results?)|certified\s+(?:official|final|canvass|results?|statement|abstract|election)|final\s+official|official\s+final|certificate\s+of\s+(?:the\s+)?election(?:\s+results?)?|certification\s+of\s+(?:the\s+)?(?:(?:town|city|borough|municipal)\s+)?(?:clerk|official\s+results?|election(?:\s+results?)?)|canvass\s+board\s+(?:report|results?|certificate)|certifying\s+(?:and\s+declaring\s+)?the\s+results)\b/iu;
const POST_CANVASS_OVERRIDE =
  /\b(?:official\s+(?:canvass|(?:election\s+)?results?|final\s+results?|certified)|certified\s+(?:official|final|canvass|results?)|final\s+certified|certificate\s+of\s+(?:the\s+)?election(?:\s+results?)?|certification\s+of\s+(?:the\s+)?(?:(?:town|city|borough|municipal)\s+)?(?:clerk|official\s+results?|election(?:\s+results?)?)|canvass\s+board\s+(?:report|results?|certificate)|certifying\s+(?:and\s+declaring\s+)?the\s+results)\b/iu;

/**
 * Evaluates whether a canvass PDF's header/text passes the election-night guard.
 * Rejects `UNOFFICIAL`, `PRELIMINARY`, and `ELECTION NIGHT` reports unless explicitly marked
 * certified/official post-canvass (and never accepts any document labeled `UNOFFICIAL` or
 * `PRELIMINARY`).
 */
export function evaluateCanvassCertification(
  text: string,
  options?: { readonly requireExplicitCertification?: boolean | undefined },
): CanvassCertificationCheck {
  const sample = text.slice(0, 6000);
  const hasUnofficial = UNOFFICIAL_BANNER.test(sample);
  const hasPreliminary = PRELIMINARY_BANNER.test(sample);
  const hasElectionNight = ELECTION_NIGHT_BANNER.test(sample);
  const hasExplicitCertified = EXPLICIT_CERTIFIED_BANNER.test(sample);
  const hasPostCanvassOverride = POST_CANVASS_OVERRIDE.test(sample);

  if (hasUnofficial) {
    return { accepted: false, certified: false, reason: 'rejected_unofficial' };
  }
  if (hasPreliminary) {
    return { accepted: false, certified: false, reason: 'rejected_preliminary' };
  }
  if (hasElectionNight && !hasPostCanvassOverride) {
    return { accepted: false, certified: false, reason: 'rejected_election_night' };
  }
  if (hasExplicitCertified || hasPostCanvassOverride) {
    return { accepted: true, certified: true, reason: 'certified_official' };
  }
  if (options?.requireExplicitCertification === true) {
    return { accepted: false, certified: false, reason: 'rejected_unmarked' };
  }
  return { accepted: true, certified: false, reason: 'unmarked_post_canvass' };
}

// --- Vendor Detection ----------------------------------------------------------------------------

/** Identifies whether a canvass PDF text stream matches ES&S Electionware, Dominion, or Hart. */
export function detectCanvassVendor(lines: readonly string[]): CanvassVendor {
  const joined = lines.slice(0, 200).join('\n');
  if (
    /\belectionware\b/iu.test(joined) ||
    (/\bSummary Results Report\b/iu.test(joined) &&
      (/\bContest Totals\b/iu.test(joined) || /\bWrite-In Totals\b/iu.test(joined))) ||
    /\bContest Totals\b/iu.test(joined)
  ) {
    return 'electionware';
  }
  if (
    /\bhart\s+intercivic\b/iu.test(joined) ||
    /\bverity\b/iu.test(joined) ||
    (/\bCast Votes\b/iu.test(joined) && /\bChoice\b/iu.test(joined))
  ) {
    return 'hart';
  }
  if (
    /\bdominion\b/iu.test(joined) ||
    /\bStatement of Votes Cast\b/iu.test(joined) ||
    /\bPrecincts Reported:\s*\d+\s+of\s+\d+/iu.test(joined) ||
    /\bTimes Cast:\s*[\d,]+/iu.test(joined)
  ) {
    return 'dominion';
  }
  if (/\bWrite-In Totals\b/iu.test(joined) || /\bTotal Votes Cast\b/iu.test(joined)) {
    return 'electionware';
  }
  return 'unknown';
}

// --- Vote-For & Contest Metadata -----------------------------------------------------------------

const NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({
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
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
});

const COUNT_TOKEN_PAT = String.raw`(?<count>\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)`;

const VOTE_FOR_REGEX = new RegExp(
  String.raw`\b(?:vote\s+for(?:\s+(?:up\s+to|not\s+more\s+than|no\s+more\s+than|at\s+most))?|elect(?:\s+up\s+to)?|choose(?:\s+up\s+to)?)\s+${COUNT_TOKEN_PAT}\b|\(\s*${COUNT_TOKEN_PAT.replace('count', 'posCount')}\s*\)\s*positions?\b|\b${COUNT_TOKEN_PAT.replace('count', 'electedCount')}\s+to\s+be\s+elected\b`,
  'iu',
);

/**
 * Extracts a positive "Vote for N" seat count from a contest title or subheading, supporting both
 * Arabic numerals (`Vote For 3`, `(Vote for 1)`, `(2) Positions`) and English number words
 * (`Vote for Two`).
 */
export function parseVoteFor(text: string): number | null {
  const match = VOTE_FOR_REGEX.exec(text);
  const raw = (
    match?.groups?.['count'] ??
    match?.groups?.['posCount'] ??
    match?.groups?.['electedCount']
  )?.toLowerCase();
  if (raw === undefined) return null;
  if (/^\d+$/u.test(raw)) {
    const parsed = Number(raw);
    return parsed > 0 ? parsed : null;
  }
  return NUMBER_WORDS[raw] ?? null;
}

/** Strips inline `(Vote for N)` or trailing `Vote For N` clauses from a contest title. */
export function stripVoteForClause(title: string): string {
  return title
    .replace(
      /\s*\(\s*(?:vote\s+for(?:\s+(?:up\s+to|not\s+more\s+than|no\s+more\s+than|at\s+most))?|elect|choose)\s+(?:\d{1,2}|[a-z]+)\s*\)/giu,
      '',
    )
    .replace(
      /\s*[-–—,:]?\s*\b(?:vote\s+for(?:\s+(?:up\s+to|not\s+more\s+than|no\s+more\s+than|at\s+most))?)\s+(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b.*$/iu,
      '',
    )
    .replace(
      /\s*[-–—,:]?\s*\b(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+to\s+be\s+elected\b/giu,
      '',
    )
    .replace(/\s+/gu, ' ')
    .trim();
}

const NON_CITY_CONTEST_RE =
  /\b(?:school(?:s|\s+district|\s+board)?|board\s+of\s+education|intermediate\s+school|community\s+college|county\s+(?:commission(?:er)?|clerk|treasurer|sheriff|prosecutor|prosecuting|register|drain|road|executive|surveyor|assessor|coroner|auditor)|township|village|judge|justice|probate|circuit\s+court|district\s+court|court\s+of\s+appeals|state\s+senat|state\s+rep|representative\s+in\s+(?:congress|state)|united\s+states|governor|secretary\s+of\s+state|attorney\s+general|regent|library\s+(?:board|district|trustee)|park\s+(?:board|commission|district))\b/iu;

const CITY_CONTEST_RE =
  /\b(?:city\s+of\s+\S|city\s+(?:council(?:member|person)?|commission(?:er)?|mayor|clerk|treasurer|board|alderman|assessor|constable|police\s+commissioner)|mayor\b|city\s+council\b|city\s+commission\b|council\s*(?:member|person)\b|councilmember\b|alderman\b|board\s+of\s+police\s+commissioners)\b/iu;

/**
 * True when a contest heading names a municipal city office (such as Mayor, City Council, City
 * Commission, City Clerk, or City Treasurer) rather than a county, township, village, or school
 * district contest. Used to hold city contests that omit a printed Vote-For count.
 */
export function isCityContestTitle(title: string): boolean {
  const cleaned = title.replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return false;
  if (NON_CITY_CONTEST_RE.test(cleaned)) return false;
  return CITY_CONTEST_RE.test(cleaned);
}

const UNEXPIRED_RE = /\b(?:unexpired|to\s+fill\s+(?:a\s+)?vacancy|partial\s+term)\b/iu;
const SHORT_TERM_RE =
  /\b(?:short\s+term|1[- ]?year\s+term|one[- ]?year\s+term|2[- ]?year\s+term|two[- ]?year\s+term)\b/iu;
const SPECIAL_RE = /\b(?:special(?:\s+election)?|recall)\b/iu;
const TERM_YEARS_RE =
  /\b(?<num>\d{1,2}|one|two|three|four|five|six|eight|ten)[- ]?year\s+terms?\b/iu;

/** Extracts an explicit term length in years (`2-Year Term`, `Four-Year Term`, `3 Year Term`) from a contest title. */
export function extractTermYears(title: string): number | null {
  const match = TERM_YEARS_RE.exec(title);
  const raw = match?.groups?.['num']?.toLowerCase();
  if (raw === undefined) return null;
  if (/^\d+$/u.test(raw)) {
    const parsed = Number(raw);
    return parsed > 0 && parsed <= 12 ? parsed : null;
  }
  return NUMBER_WORDS[raw] ?? null;
}

/** Extracts unexpired, short-term, and special-election flags from a contest title. */
export function extractContestFlags(title: string): CanvassContestFlags {
  return {
    unexpired: UNEXPIRED_RE.test(title),
    shortTerm: SHORT_TERM_RE.test(title),
    special: SPECIAL_RE.test(title),
  };
}

const MONTH_PAT =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December)';

const TITLE_FURNITURE_PATTERNS: readonly RegExp[] = [
  // Unresolved write-in leakage from preceding contest
  /\bUnresolved\s+Write-?In\s+[\d,]+\b/giu,
  // Running Page N of M with optional timestamp and county official results banner
  /\bPage:?\s*\d+\s+of\s+\d+(?:\s+\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M(?:\s+(?:EST|CST|MST|PST|EDT|CDT|MDT|PDT|AKST|AKDT|HST|UTC)\b)?)?(?:\s+[A-Za-z .'-]+?\s+(?:County|Borough|Parish)\s+Official\s+Results)?/giu,
  // Voters Cast / Precincts Voters Counted / Precincts Reporting metadata
  /\bVoters\s+Cast:\s*[\d,]+\s+of\s+[\d,]+\s*\([\d.]+%\)/giu,
  /\s*-?\s*Precincts\s+Voters\s+Counted\b.*$/giu,
  /\bPrecincts\s+Reporting\b.*$/giu,
  // Precinct reporting percentage + date stamp (`12 of 12 = 100.00% 11/12/2026`)
  /\b\d+\s+of\s+\d+\s*=\s*[\d.]+%\s*\d{1,2}\/\d{1,2}\/\d{2,4}\b/giu,
  // Undervotes / Overvotes counts leaked into title
  /\b(?:Under\s*votes?|Over\s*votes?):?\s*[\d,]+\b/giu,
  // Bare timestamps (`10/14/2026 9:08:59 AM EST`)
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}:\d{2}(?::\d{2})?\s*[AP]M(?:\s+(?:EST|CST|MST|PST|EDT|CDT|MDT|PDT|AKST|AKDT|HST))?\b/giu,
  // Leading or trailing County/Borough Official Results banner (bounded, never swallows whole title)
  /^(?:[A-Za-z .'-]{1,40}\s+)?(?:County|Borough|Parish)\s+Official\s+Results\b\s*/giu,
  /\s*\b(?:[A-Za-z .'-]{1,40}\s+)?(?:County|Borough|Parish)\s+Official\s+Results\s*$/giu,
  // Leading or trailing date + optional county/borough banner
  new RegExp(
    `^${MONTH_PAT}\\s+\\d{1,2},\\s+\\d{4}(?:\\s+[A-Za-z .'-]{1,40}?\\s+(?:County|Borough|Parish))?\\s*`,
    'giu',
  ),
  new RegExp(
    `\\s*${MONTH_PAT}\\s+\\d{1,2},\\s+\\d{4}(?:\\s+[A-Za-z .'-]{1,40}?\\s+(?:County|Borough|Parish))?$`,
    'giu',
  ),
  // Column header words leaked onto the end of a title
  /\s*\b(?:Candidate|Choice)\s+(?:Party\s+)?(?:TOTAL|Election\s+Day|Absentee|Early(?:\s+Voting)?|Mail(?:-In)?|Question(?:ed)?|Vote\s*%|Total)(?:\b|$).*$/giu,
  /\s*\bTOTAL\s+(?:VOTE\s*%|(?:Election(?:\s+Day)?|Absentee|Early(?:\s+Voting)?|Mail(?:-In)?)\b).*$/giu,
  /\s*\bVOTE\s*%\s+(?:Election(?:\s+Day)?|Absentee|Early(?:\s+Voting)?|Mail(?:-In)?)\b.*$/giu,
  // Continued / trailing bare Write-in
  /\s*(?:\(\s*Continued\s*\)|-\s*Continued\b|\bContinued\b|\bCont\.)\s*/giu,
  /\s+Write-?in\s*$/giu,
];

/**
 * Removes running page headers, footers, timestamps, column-header leaks, and metadata lines from
 * a parsed contest title without swallowing real contest text. Returns `''` if nothing remains
 * after stripping page furniture so callers can withhold the contest rather than emit an empty title.
 */
export function cleanCanvassContestTitle(rawTitle: string): string {
  let cleaned = rawTitle.replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return '';
  for (let pass = 0; pass < 2; pass += 1) {
    const before = cleaned;
    for (const pattern of TITLE_FURNITURE_PATTERNS) {
      cleaned = cleaned.replace(pattern, ' ').replace(/\s+/gu, ' ').trim();
    }
    cleaned = cleaned.replace(/^[-–—:,/|]+\s*|\s*[-–—:,/|]+$/gu, '').trim();
    if (cleaned === before) break;
  }
  return cleaned;
}

// --- Party Code Parsing --------------------------------------------------------------------------

const PARTY_CANONICAL: Readonly<Record<string, string>> = Object.freeze({
  REP: 'REP',
  R: 'REP',
  REPUBLICAN: 'REP',
  'REPUBLICAN PARTY': 'REP',
  DEM: 'DEM',
  D: 'DEM',
  DEMOCRAT: 'DEM',
  DEMOCRATIC: 'DEM',
  'DEMOCRATIC PARTY': 'DEM',
  LIB: 'LIB',
  LBT: 'LIB',
  L: 'LIB',
  LIBERTARIAN: 'LIB',
  'LIBERTARIAN PARTY': 'LIB',
  IND: 'IND',
  I: 'IND',
  INDEPENDENT: 'IND',
  UNA: 'IND',
  UNAFFILIATED: 'IND',
  BYP: 'IND',
  'BY PETITION': 'IND',
  NP: 'NP',
  NON: 'NP',
  NOP: 'NP',
  NONPARTISAN: 'NP',
  'NON-PARTISAN': 'NP',
  'NON PARTISAN': 'NP',
  GRN: 'GRN',
  GREEN: 'GRN',
  'GREEN PARTY': 'GRN',
  CON: 'CON',
  CST: 'CON',
  CONSTITUTION: 'CON',
  'CONSTITUTION PARTY': 'CON',
  LMN: 'LMN',
  'LEGAL MARIJUANA NOW': 'LMN',
  NWP: 'NWP',
  'NEBRASKA WORKING PEOPLE': 'NWP',
  AFP: 'AFP',
  'AMERICA FIRST': 'AFP',
});

/** Normalizes a party token into CitizenRun's canonical short code (`REP`, `DEM`, `LIB`, `IND`, `NP`, etc.). */
export function normalizePartyCode(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.replace(/[().]/gu, '').replace(/\s+/gu, ' ').trim().toUpperCase();
  if (cleaned === '') return null;
  return PARTY_CANONICAL[cleaned] ?? null;
}

const PREFIX_PARTY_RE =
  /^(?:(?<partyUpper>REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|CST|UNA|BYP|LMN|NWP|AFP)\s+(?<restUpper>.+)|(?<partyTitle>Rep|Dem|Lib|Lbt|Ind|Non|Grn|Con|Cst|Lmn|Nwp|Afp)\s+(?<restTitle>[A-Z][A-Za-z.'"-]+\s+.+))$/u;
const PAREN_PARTY_RE =
  /^(?<rest>.+?)\s*\((?<party>REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|CST|UNA|BYP|LMN|NWP|AFP|Republican|Democratic|Democrat|Libertarian|Independent|Non-?Partisan|Green|Constitution)\)$/iu;
const TRAILING_PARTY_RE =
  /^(?<rest>.+?)\s+(?<party>REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|CST|UNA|BYP|LMN|NWP|AFP|Republican|Democratic|Libertarian|Independent|Non-?Partisan)$/iu;

function extractCandidateParty(rawLabel: string): {
  readonly name: string;
  readonly partyText: string | null;
} {
  const trimmed = rawLabel.replace(/\s+/gu, ' ').trim();
  const prefix = PREFIX_PARTY_RE.exec(trimmed);
  const prefixParty = prefix?.groups?.['partyUpper'] ?? prefix?.groups?.['partyTitle'];
  const prefixRest = prefix?.groups?.['restUpper'] ?? prefix?.groups?.['restTitle'];
  if (prefixParty !== undefined && prefixRest !== undefined) {
    const party = normalizePartyCode(prefixParty);
    if (party !== null) {
      return { name: prefixRest.trim(), partyText: party };
    }
  }
  const paren = PAREN_PARTY_RE.exec(trimmed);
  if (paren?.groups?.['party'] !== undefined && paren.groups['rest'] !== undefined) {
    const party = normalizePartyCode(paren.groups['party']);
    if (party !== null) {
      return { name: paren.groups['rest'].trim(), partyText: party };
    }
  }
  const trailing = TRAILING_PARTY_RE.exec(trimmed);
  if (trailing?.groups?.['party'] !== undefined && trailing.groups['rest'] !== undefined) {
    const party = normalizePartyCode(trailing.groups['party']);
    if (party !== null) {
      return { name: trailing.groups['rest'].trim(), partyText: party };
    }
  }
  return { name: trimmed, partyText: null };
}

function extractContestPrimaryParty(title: string): {
  readonly contestName: string;
  readonly partyText: string | null;
} {
  const prefixMatch = /^(?<party>REP|DEM|LIB|GRN|CON)\s+(?<rest>.+)$/u.exec(title);
  if (prefixMatch?.groups?.['party'] !== undefined && prefixMatch.groups['rest'] !== undefined) {
    const party = normalizePartyCode(prefixMatch.groups['party']);
    if (party !== null) {
      return { contestName: prefixMatch.groups['rest'].trim(), partyText: party };
    }
  }
  const suffixMatch =
    /^(?<rest>.+?)\s*[-–—]\s*(?<party>Republican|Democratic|Libertarian|REP|DEM|LIB)(?:\s+Primary)?$/iu.exec(
      title,
    );
  if (suffixMatch?.groups?.['party'] !== undefined && suffixMatch.groups['rest'] !== undefined) {
    const party = normalizePartyCode(suffixMatch.groups['party']);
    if (party !== null) {
      return { contestName: suffixMatch.groups['rest'].trim(), partyText: party };
    }
  }
  const parenMatch =
    /^(?<rest>.+?)\s*\((?<party>Republican|Democratic|Libertarian|REP|DEM|LIB)(?:\s+Primary)?\)$/iu.exec(
      title,
    );
  if (parenMatch?.groups?.['party'] !== undefined && parenMatch.groups['rest'] !== undefined) {
    const party = normalizePartyCode(parenMatch.groups['party']);
    if (party !== null) {
      return { contestName: parenMatch.groups['rest'].trim(), partyText: party };
    }
  }
  return { contestName: title, partyText: null };
}

// --- Line Parsing Helpers ------------------------------------------------------------------------

const VOTE_INT_TOKEN = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;
const PERCENT_TOKEN = /^\d{1,3}(?:\.\d+)?%$/u;

function parseIntCount(token: string): number {
  return Number(token.replaceAll(',', ''));
}

const REPORT_BOILERPLATE_RE =
  /^(?:Summary\s+Results\s+Report|Election\s+Summary(?:\s+Report)?|Precinct\s+Summary\b|Statement\s+of\s+Votes\s+Cast|Official\s+(?:Results|Summary|Canvass|Final|Election\s+Results)|Certified\s+(?:Official|Final|Canvass|Results)(?:\s+\d{1,2}\/\d{1,2}\/\d{2,4})?|Final\s+Official|Page:?\s+\d+(?:\s+of\s+\d+)?|Run\s+Time|Run\s+Date|Report\s+generated|Printed\s+on|Canvass\s+Date|Registered\s+Voters|Ballots\s+Cast|Voters\s+Cast\b|Voter\s+Turnout|Turnout|Precincts\s+Reporting|Precincts\s+Reported|Precincts\s+Counted|Precincts\s+Complete|Precincts\s+Partially\s+Reported|Precincts\s+Voters\s+Counted|Election\s+Day\s+Precincts\s+Reporting|Absentee\s*\/\s*Early\s+Precincts\s+Reporting|Times\s+Cast|Times\s+Counted|Times\s+Blanked|Number\s+of\s+Precincts|Total\s+Ballots|Total\s+Number\s+of\s+Voters|Electionware|Dominion\s+Voting|Hart\s+InterCivic|Verity\b|Statistics\b|STATISTICS\b)/iu;

const PAGE_FOOTER_RE =
  /^(?:.*\b\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*\d{2,4}\b.*\b(?:Page:?\s+)?\d+\s+of\s+\d+|Page:?\s*\d+\s+of\s+\d+\s+\d{1,2}\/\d{1,2}\/\d{2,4}.*|.*-\s*(?:Page:?\s+)?\d+\s+of\s+\d+|\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?(?:\s+[A-Z]{2,4})?|\d+\s+of\s+\d+\s*=\s*[\d.]+%\s*\d{1,2}\/\d{1,2}\/\d{2,4})$/iu;

const COUNTY_LOCATION_HEADER_RE =
  /^[A-Z][A-Za-z .'-]+\s+(?:County|Parish|Borough)(?:,\s+[A-Z][A-Za-z .]+)?$/u;

const HEADING_TRAILING_NUMBER_RE =
  /\b(?:District|Dist\.?|Distr\.?|Subdistrict|Subdist\.?|Sub-?Dist\.?|Subdivision|Sub-?Division|Subdiv\.?|Sub-?Div\.?|SubD\.?|Ward|Precinct|Pct\.?|Division|Div\.?|Position|Pos\.?|Seat|Zone|Area|Unit|Circuit|Judicial|School\s+District|Sch\.?\s*Dist\.?|SD|ESU|NRD|PPD|No\.?|#|Term|Year|Class|Group|Place|Office|Section|Court|Trustee\s+Area|Board\s+Member|Measure|Proposition|Prop\.?|Amendment|Initiative|Question|Referendum|Township|Twp\.?|City|Village|Borough)\s+\d{1,4}$/iu;

const TRAILING_YEAR_HEADING_RE = new RegExp(
  `(?:\\b${MONTH_PAT}\\s+\\d{1,2},?\\s+|\\b(?:General|Primary|Special|Regular|Municipal|Consolidated|Election|Canvass|Official|Certified|Results|Summary|Abstract|Report|Term(?:\\s+Ending|\\s+Expiring)?)\\b.*\\s+)(?:19\\d{2}|20\\d{2})$`,
  'iu',
);

const DATE_LINE_RE =
  /^(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}$/iu;

const ELECTION_HEADER_LINE_RE =
  /^(?:(?:20\d{2}\s+)?(?:General|Primary|Special|Regular|Municipal|Consolidated|Runoff)\s+Election(?:\s+(?:20\d{2}|Results|Summary|Canvass|Abstract))?(?:\s*[-–—]\s*(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*\d{4})?|(?:Official|Certified)\s+(?:20\d{2}\s+)?(?:General|Primary|Special|Regular|Municipal|Consolidated)\s+Election.*)$/iu;

const COLUMN_HEADER_RE =
  /^(?:(?:Candidate|Choice)\s+)?(?:Party\s+)?(?:(?:TOTAL|Total(?:\s+Votes)?|VOTE\s*%|Vote\s*%|Pct\.?|%|Votes?|Election(?:\s+Day)?|Day|Early(?:\s+Voting)?|Voting|Absentee|Mail(?:-In)?|Provision(?:al)?|al|Question(?:ed)?|In-Person|Advance|Polls)(?:\s+|$))+$/iu;

const TOTAL_VOTES_LABEL_RE = /^(?:Total\s+Votes\s+Cast|Total\s+Votes|Cast\s+Votes|Total)$/iu;
const CONTEST_TOTALS_LABEL_RE = /^Contest\s+Totals?$/iu;
const OVERVOTES_LABEL_RE = /^Over\s*votes?:?$/iu;
const UNDERVOTES_LABEL_RE = /^Under\s*votes?:?$/iu;
const WRITEIN_TOTALS_LABEL_RE =
  /^(?:Write-?In\s+Totals?|Total\s+Write-?Ins?|Write-?Ins?|Write-?In\s+Votes|Scattered|Scattering|All\s+Others)$/iu;
const UNRESOLVED_WRITEIN_LABEL_RE =
  /^(?:Not\s+Assigned|Unresolved\s+Write-?In(?:s)?|Write-?In\s*\(Unqualified\)|Write-?In\s*\(Miscellaneous\)|Miscellaneous\s*\(Write-?In\))$/iu;
const NAMED_WRITEIN_RE =
  /^(?:Write-?In\s*[:–—-]\s*(?<nameA>.+)|(?<nameB>.+?)\s*\(Write-?In\)|W\/I\s*[:–—-]?\s*(?<nameC>.+))$/iu;
const NO_CANDIDATE_FILED_LABEL_RE = /^No\s+Candidate(?:s)?(?:\s+Filed)?(?:\s+On\s+Ballot)?$/iu;
const SKIP_NON_CANDIDATE_LABEL_RE =
  /^(?:Blank(?:s|\s+Votes|\s+Ballots)?|Blank\/Void|Spoiled|Void(?:s)?|No\s+Candidate(?:s)?(?:\s+Filed)?(?:\s+On\s+Ballot)?|None\s+of\s+These\s+Candidates|Times\s+Cast|Times\s+Counted|Ballots\s+Cast|Registered\s+Voters|Residual\s+Votes|Unassigned)$/iu;
const QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'FOR',
  'AGAINST',
  'RETAIN',
  'DO NOT RETAIN',
  'FOR RETENTION',
  'AGAINST RETENTION',
  'APPROVE',
  'REJECT',
  'REPEAL',
  'IN FAVOR',
  'OPPOSED',
]);
const BALLOT_MEASURE_TITLE_RE =
  /\b(?:constitutional\s+amendment|ballot\s+(?:question|measure|issue)|proposition\s+\d+|referendum|bond\s+issue|tax\s+levy|initiative\s+\d+)\b/iu;

type NumericRow = {
  readonly label: string;
  readonly counts: readonly number[];
  readonly totalVote: number;
};

/**
 * Parses a line ending in one or more vote count / percentage columns.
 * Resolves which integer column is the row total using `totalPos` (derived from the table's column
 * header or percentage placement).
 */
function parseNumericRow(
  line: string,
  totalPos: 'first' | 'last' | 'auto',
  vendor: CanvassVendor,
): NumericRow | null {
  const tokens = line.split(/\s+/u);
  if (tokens.length < 2) return null;

  // Walk backwards over trailing numeric / percentage tokens to locate where the label ends.
  let idx = tokens.length - 1;
  const trailing: { readonly kind: 'int' | 'pct'; readonly value: number }[] = [];
  while (idx >= 1) {
    const tok = tokens[idx];
    if (tok === undefined) break;
    if (PERCENT_TOKEN.test(tok)) {
      trailing.unshift({ kind: 'pct', value: Number(tok.slice(0, -1)) });
      idx -= 1;
      continue;
    }
    if (VOTE_INT_TOKEN.test(tok)) {
      trailing.unshift({ kind: 'int', value: parseIntCount(tok) });
      idx -= 1;
      continue;
    }
    break;
  }

  const counts = trailing.filter((t) => t.kind === 'int').map((t) => t.value);
  if (counts.length === 0) return null;

  const label = tokens
    .slice(0, idx + 1)
    .join(' ')
    .replace(/:$/u, '')
    .trim();
  if (label === '' || /^\d+$/u.test(label)) return null;

  let totalVote: number;
  if (counts.length === 1) {
    totalVote = counts[0] ?? 0;
  } else if (totalPos === 'first') {
    totalVote = counts[0] ?? 0;
  } else if (totalPos === 'last') {
    totalVote = counts.at(-1) ?? 0;
  } else {
    // Auto-detect based on percentage position or additive column check.
    const firstIsFollowedByPct =
      trailing[0]?.kind === 'int' && trailing[1]?.kind === 'pct' && counts.length >= 2;
    const lastIsFollowedByPct =
      trailing.at(-1)?.kind === 'pct' && trailing.at(-2)?.kind === 'int' && !firstIsFollowedByPct;
    if (firstIsFollowedByPct) {
      totalVote = counts[0] ?? 0;
    } else if (lastIsFollowedByPct) {
      totalVote = counts.at(-1) ?? 0;
    } else {
      const first = counts[0] ?? 0;
      const last = counts.at(-1) ?? 0;
      const sumAfterFirst = counts.slice(1).reduce((a, b) => a + b, 0);
      const sumBeforeLast = counts.slice(0, -1).reduce((a, b) => a + b, 0);
      if (counts.length >= 3 && first === sumAfterFirst && last !== sumBeforeLast) {
        totalVote = first;
      } else if (counts.length >= 3 && last === sumBeforeLast && first !== sumAfterFirst) {
        totalVote = last;
      } else if (vendor === 'dominion' || vendor === 'hart') {
        totalVote = last;
      } else {
        totalVote = first;
      }
    }
  }

  return { label, counts, totalVote };
}

function detectTotalColumnPosition(headerLine: string): 'first' | 'last' | null {
  const lower = headerLine.toLowerCase();
  const totalIdx = lower.indexOf('total');
  if (totalIdx === -1) return null;
  const modeIndices = [
    'election day',
    'early',
    'absentee',
    'mail',
    'provision',
    'advance',
    'polls',
    'in-person',
  ]
    .map((kw) => lower.indexOf(kw))
    .filter((i) => i !== -1);
  if (modeIndices.length === 0) return null;
  const firstMode = Math.min(...modeIndices);
  const lastMode = Math.max(...modeIndices);
  if (totalIdx < firstMode) return 'first';
  if (totalIdx > lastMode) return 'last';
  return null;
}

function detectElectionLabel(lines: readonly string[]): string | null {
  for (const line of lines.slice(0, 20)) {
    const match =
      /\b((?:20\d{2}\s+)?(?:General|Primary|Special|Municipal|Consolidated|Runoff)\s+Election(?:\s+20\d{2})?)\b/iu.exec(
        line,
      );
    if (match?.[1] !== undefined) return match[1].trim();
  }
  return null;
}

function isContestMetadataLine(line: string): boolean {
  if (
    /^(?:Precincts\s+(?:Reported|Reporting|Counted)|Times\s+(?:Cast|Counted|Blanked))\s*:/iu.test(
      line,
    )
  ) {
    return true;
  }
  if (/^(?:Number\s+of\s+Precincts|Total\s+Voters|Turnout|Registered\s+Voters)\s*:/iu.test(line)) {
    return true;
  }
  if (/^\d+\s+of\s+\d+\s+precincts/iu.test(line)) {
    return true;
  }
  return false;
}

const PRECINCT_MATRIX_HEADER_RE =
  /^(?:(?:Precinct|Jurisdiction|District)\b.*\b(?:Reg\.?\s*Voters|Registered\s+Voters|Times\s+Counted|Total\s+Voters|Ballots\s+Cast|Turnout|Total)\b|Description\s+District#\s+Name\s+Party\b)/iu;
const CANDIDATE_COLUMN_HEADER_RE = /^(?:Candidate|Choice)\b/iu;

function tallyWinnerNames(tally: ContestTally): readonly string[] {
  const ranked = [...tally.candidates]
    .filter((c) => c.votes > 0)
    .sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const seats = tally.magnitude !== null && tally.magnitude >= 1 ? tally.magnitude : 1;
  return ranked.slice(0, seats).map((c) => c.name);
}

function contestMergeKey(record: CanvassContestRecord): string {
  const termYears = extractTermYears(record.tally.contestName);
  return [
    record.tally.contestName.trim().toLowerCase().replace(/\s+/gu, ' '),
    record.tally.partyText ?? '',
    record.tally.magnitude === null ? '' : String(record.tally.magnitude),
    termYears === null ? '' : `${String(termYears)}y`,
    record.flags.unexpired ? 'u' : '',
    record.flags.shortTerm ? 's' : '',
    record.flags.special ? 'x' : '',
  ].join('\u0000');
}

function ballotCandidateKeys(record: CanvassContestRecord): Set<string> {
  return new Set(
    record.tally.candidates
      .filter((c) => !c.writeIn)
      .map((c) => normalizeCandidateMatchKey(c.name))
      .filter((k) => k !== ''),
  );
}

function hasOverlappingBallotCandidates(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size === 0 && b.size === 0) return true;
  if (a.size === 0 || b.size === 0) return false;
  for (const key of a) {
    if (b.has(key)) return true;
  }
  return false;
}

function mergePrecinctContests(
  sourceId: string,
  jurisdictionText: string | null,
  records: readonly CanvassContestRecord[],
  withheldOut?: WithheldCanvassContest[],
): CanvassContestRecord[] {
  // Cluster records that share the same merge key AND overlap on ballot candidates so precinct
  // slices of one contest sum together, while distinct contests with the same heading (such as
  // two seats or a 4-year vs 2-year contest with disjoint candidates) stay cleanly separated.
  const clusters: {
    readonly key: string;
    readonly candidates: Set<string>;
    readonly members: CanvassContestRecord[];
  }[] = [];

  for (const record of records) {
    const key = contestMergeKey(record);
    const candKeys = ballotCandidateKeys(record);
    const match = clusters.find(
      (cluster) =>
        cluster.key === key && hasOverlappingBallotCandidates(cluster.candidates, candKeys),
    );
    if (match === undefined) {
      clusters.push({ key, candidates: new Set(candKeys), members: [record] });
    } else {
      match.members.push(record);
      for (const c of candKeys) match.candidates.add(c);
    }
  }

  const merged: CanvassContestRecord[] = [];
  for (const cluster of clusters) {
    const group = cluster.members;
    const [first] = group;
    if (first === undefined) continue;
    if (group.length === 1) {
      merged.push(first);
      continue;
    }
    const magnitudes = new Set(
      group
        .map((part) => part.tally.magnitude)
        .filter((mag): mag is number => mag !== null && mag > 0),
    );
    if (magnitudes.size > 1 && withheldOut !== undefined) {
      withheldOut.push({
        contestName: first.tally.contestName,
        districtText: first.tally.districtText,
        partyText: first.tally.partyText,
        flags: first.flags,
        printedTotalVotes: first.printedTotalVotes,
        computedTotalVotes: first.computedTotalVotes,
        delta: null,
        verification: 'withheld_conflicting_vote_for',
        tally: first.tally,
      });
      continue;
    }
    const acc = new ContestAccumulator(first.tally.contestName, {
      districtText: first.tally.districtText,
      partyText: first.tally.partyText,
      electionLabel: first.tally.electionLabel,
    });
    let printedSum = 0;
    let allPrinted = true;
    for (const part of group) {
      if (part.tally.magnitude !== null && part.tally.magnitude > 0) {
        acc.magnitudes.add(part.tally.magnitude);
      }
      for (const candidate of part.tally.candidates) {
        acc.add({
          choice: candidate.name,
          namedWriteIn: candidate.writeIn ? candidate.name : null,
          partyText: candidate.partyText,
          votes: candidate.votes,
          place: jurisdictionText,
          magnitude: part.tally.magnitude,
        });
      }
      acc.writeInTotal += part.tally.writeInTotal;
      if (part.printedTotalVotes === null) allPrinted = false;
      else printedSum += part.printedTotalVotes;
    }
    const baseTally = acc.tally(sourceId, jurisdictionText);
    const tally: ContestTally =
      group.some((part) => part.tally.noBallotCandidate === true) &&
      baseTally.candidates.every((candidate) => candidate.writeIn)
        ? { ...baseTally, noBallotCandidate: true }
        : baseTally;
    const computedTotalVotes =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
    merged.push({
      tally,
      flags: first.flags,
      printedTotalVotes: allPrinted ? printedSum : null,
      computedTotalVotes,
      verification:
        allPrinted && computedTotalVotes === printedSum ? 'verified' : 'unverified_no_total',
    });
  }
  return merged;
}
type OpenContest = {
  readonly rawTitle: string;
  magnitude: number | null;
  conflictingMagnitude: boolean;
  readonly candidates: {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[];
  sawNoCandidateFiled: boolean;
  writeInTotalsLine: number;
  unresolvedWriteIn: number;
  overvotes: number;
  undervotes: number;
  sawOverUnder: boolean;
  printedTotalVotes: number | null;
  contestTotals: number | null;
};

type SovColumnKind =
  'precinct' | 'stat' | 'pct' | 'row_total' | 'writein_agg' | 'named_writein' | 'candidate';

type SovColumn = {
  readonly kind: SovColumnKind;
  readonly rawHeader: string;
  readonly name: string;
  partyText: string | null;
};

const SOV_STAT_COL_RE =
  /^(?:reg\.?\s*voters|registered\s+voters|times\s+(?:counted|cast|blanked)|ballots?\s+cast|total\s+(?:ballots|voters|registered)|turnout(?:\s*%)?|%\s*turnout|over\s*votes?|under\s*votes?|blanks?|blank\s+(?:votes|ballots)|blank\/void|spoiled|voids?|residual\s+votes|unassigned|precincts?\s+(?:reported|reporting|counted)|number\s+of\s+precincts)$/iu;
const SOV_PCT_COL_RE = /^(?:%|pct\.?|vote\s*%|percent(?:age)?)$/iu;
const SOV_ROW_TOTAL_COL_RE =
  /^(?:total\s+votes(?:\s+cast)?|cast\s+votes|contest\s+totals?|total)$/iu;
const SOV_MODE_ROW_RE =
  /^(?:election\s+day|absentee(?:\s*\/\s*mail)?|avcb|early\s+voting|mail(?:-in)?|provisional|in-person|polls|advance|ballot\s+drop\s+box)$/iu;
const SOV_PARTY_ROW_LABEL_RE = /^(?:party)?$/iu;
const SOV_CONT_NOISE_RE = /^(?:continued|cont\.?|\(continued\))$/iu;

function splitSovRow(rawLine: string): {
  readonly cells: readonly string[];
  readonly delimited: boolean;
} {
  const withoutBom = rawLine.replace(/^\uFEFF/u, '');
  if (withoutBom.includes('\t')) {
    return {
      cells: withoutBom.split('\t').map((c) => cleanCell(c).replace(/\s+/gu, ' ').trim()),
      delimited: true,
    };
  }
  if (withoutBom.includes('|')) {
    const parts = withoutBom.split('|').map((c) => cleanCell(c).replace(/\s+/gu, ' ').trim());
    if (parts.length >= 2 && parts[0] === '') parts.shift();
    if (parts.length >= 2 && parts.at(-1) === '') parts.pop();
    return { cells: parts, delimited: true };
  }
  if (/ {2,}/u.test(withoutBom)) {
    return {
      cells: withoutBom
        .trim()
        .split(/ {2,}/u)
        .map((c) => cleanCell(c).replace(/\s+/gu, ' ').trim()),
      delimited: true,
    };
  }
  return { cells: [cleanCell(withoutBom).replace(/\s+/gu, ' ').trim()], delimited: false };
}

function classifySovHeaderColumn(rawHeader: string, index: number): SovColumn {
  const cleaned = rawHeader.replace(/\s+/gu, ' ').trim();
  if (index === 0) {
    return { kind: 'precinct', rawHeader: cleaned, name: cleaned, partyText: null };
  }
  if (cleaned === '' || SOV_PCT_COL_RE.test(cleaned)) {
    return { kind: 'pct', rawHeader: cleaned, name: cleaned, partyText: null };
  }
  if (SOV_STAT_COL_RE.test(cleaned)) {
    return { kind: 'stat', rawHeader: cleaned, name: cleaned, partyText: null };
  }
  if (SOV_ROW_TOTAL_COL_RE.test(cleaned)) {
    return { kind: 'row_total', rawHeader: cleaned, name: cleaned, partyText: null };
  }
  if (WRITEIN_TOTALS_LABEL_RE.test(cleaned) || UNRESOLVED_WRITEIN_LABEL_RE.test(cleaned)) {
    return { kind: 'writein_agg', rawHeader: cleaned, name: cleaned, partyText: null };
  }
  const namedWi = NAMED_WRITEIN_RE.exec(cleaned);
  const namedWiRaw =
    namedWi?.groups?.['nameA'] ?? namedWi?.groups?.['nameB'] ?? namedWi?.groups?.['nameC'];
  if (namedWiRaw !== undefined) {
    const { name, partyText } = extractCandidateParty(namedWiRaw);
    if (name !== '') {
      return { kind: 'named_writein', rawHeader: cleaned, name, partyText };
    }
  }
  if (
    VOTE_INT_TOKEN.test(cleaned) ||
    PERCENT_TOKEN.test(cleaned) ||
    SKIP_NON_CANDIDATE_LABEL_RE.test(cleaned) ||
    isPageFurnitureName(cleaned)
  ) {
    return { kind: 'stat', rawHeader: cleaned, name: cleaned, partyText: null };
  }
  const { name, partyText } = extractCandidateParty(cleaned);
  return { kind: 'candidate', rawHeader: cleaned, name, partyText };
}

function parseSovCellInteger(rawCell: string): number | null {
  const trimmed = rawCell.trim();
  if (trimmed === '' || trimmed === '-' || trimmed === '—') return 0;
  if (VOTE_INT_TOKEN.test(trimmed)) return parseIntCount(trimmed);
  // Allow a cell that pairs count + percentage (e.g. "412 52.10%").
  const parts = trimmed.split(/\s+/u);
  if (
    parts.length === 2 &&
    VOTE_INT_TOKEN.test(parts[0] ?? '') &&
    PERCENT_TOKEN.test(parts[1] ?? '')
  ) {
    return parseIntCount(parts[0] ?? '0');
  }
  return null;
}

function parseSovDataCells(
  cells: readonly string[],
  columns: readonly SovColumn[],
): readonly (number | null)[] | null {
  const valueCols = columns.slice(1);
  let valueCells = cells.slice(1);
  // If header did not declare separate `%` columns but data rows interleave `%` cells, strip them.
  const hasHeaderPct = valueCols.some((c) => c.kind === 'pct');
  if (!hasHeaderPct && valueCells.length > valueCols.length) {
    const stripped = valueCells.filter((c) => !PERCENT_TOKEN.test(c));
    if (stripped.length === valueCols.length) {
      valueCells = stripped;
    }
  }
  if (valueCells.length !== valueCols.length) return null;
  const parsed: (number | null)[] = [];
  for (let i = 0; i < valueCols.length; i += 1) {
    const col = valueCols[i];
    const cell = valueCells[i] ?? '';
    if (col?.kind === 'pct') {
      if (cell !== '' && cell !== '-' && !PERCENT_TOKEN.test(cell)) return null;
      parsed.push(null);
    } else if (col?.kind === 'stat' && PERCENT_TOKEN.test(cell)) {
      parsed.push(null);
    } else {
      const n = parseSovCellInteger(cell);
      if (n === null) return null;
      parsed.push(n);
    }
  }
  return parsed;
}

function isSovHeaderCandidate(cells: readonly string[]): boolean {
  if (cells.length < 3) return false;
  if (!SOV_FIRST_COL_HEADER_RE.test(cells[0] ?? '')) return false;
  const cols = cells.map((c, idx) => classifySovHeaderColumn(c, idx));
  return cols.some((c) => c.kind === 'candidate' || c.kind === 'named_writein');
}

function mergeSovHeaderLines(
  topCells: readonly string[],
  bottomCells: readonly string[],
): readonly string[] {
  const len = Math.max(topCells.length, bottomCells.length);
  const out: string[] = [];
  for (let i = 0; i < len; i += 1) {
    const a = (topCells[i] ?? '').trim();
    const b = (bottomCells[i] ?? '').trim();
    out.push(a === '' ? b : b === '' ? a : a.endsWith('-') ? `${a}${b}` : `${a} ${b}`);
  }
  return out;
}

type OpenSovPanel = {
  readonly rawTitle: string;
  readonly magnitude: number | null;
  readonly columns: readonly SovColumn[];
  readonly precinctRows: (readonly (number | null)[])[];
  readonly modeRows: (readonly (number | null)[])[];
  printedTotalRow: readonly (number | null)[] | null;
  corruptColumns: boolean;
  hasSeenPrecinctRow: boolean;
};

type VerifiedSovPanel = {
  readonly contestName: string;
  readonly rawTitle: string;
  readonly partyText: string | null;
  readonly flags: CanvassContestFlags;
  readonly magnitude: number | null;
  readonly candidates: readonly {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[];
  readonly writeInTotal: number;
  readonly printedRowTotal: number | null;
  readonly sumCheckFailed: boolean;
  readonly missingTotalRow: boolean;
  readonly corruptColumns: boolean;
  readonly computedVotes: number;
};

function sovPanelMergeKey(panel: {
  readonly contestName: string;
  readonly rawTitle: string;
  readonly partyText: string | null;
  readonly flags: CanvassContestFlags;
}): string {
  const termYears = extractTermYears(panel.rawTitle);
  return [
    panel.contestName.trim().toLowerCase().replace(/\s+/gu, ' '),
    panel.partyText ?? '',
    termYears === null ? '' : `${String(termYears)}y`,
    panel.flags.unexpired ? 'u' : '',
    panel.flags.shortTerm ? 's' : '',
    panel.flags.special ? 'x' : '',
  ].join('\u0000');
}

function sameSovColumnSignature(a: readonly SovColumn[], b: readonly SovColumn[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const ca = a[i];
    const cb = b[i];
    if (ca === undefined || cb === undefined) return false;
    if (ca.kind !== cb.kind || ca.name.toLowerCase() !== cb.name.toLowerCase()) return false;
  }
  return true;
}

function hasDominionSovCandidateTables(rawLines: readonly string[]): boolean {
  for (let i = 0; i < rawLines.length; i += 1) {
    const split = splitSovRow(rawLines[i] ?? '');
    if (!split.delimited) continue;
    if (isSovHeaderCandidate(split.cells)) return true;
    // Check 2-line wrapped header where the Precinct label sits on line i+1.
    if (i + 1 < rawLines.length) {
      const next = splitSovRow(rawLines[i + 1] ?? '');
      if (
        next.delimited &&
        split.cells.length === next.cells.length &&
        split.cells.length >= 3 &&
        (split.cells[0] ?? '') === '' &&
        SOV_FIRST_COL_HEADER_RE.test(next.cells[0] ?? '')
      ) {
        const merged = mergeSovHeaderLines(split.cells, next.cells);
        if (isSovHeaderCandidate(merged)) return true;
      }
    }
  }
  return false;
}

function evaluateSovPanel(panel: OpenSovPanel): VerifiedSovPanel {
  const cleanedTitle = cleanCanvassContestTitle(stripVoteForClause(panel.rawTitle));
  const { contestName, partyText } = extractContestPrimaryParty(cleanedTitle);
  const flags = extractContestFlags(panel.rawTitle);

  const valueCols = panel.columns.slice(1);
  const dataRows = panel.precinctRows.length > 0 ? panel.precinctRows : panel.modeRows;

  // Sum precinct rows column-by-column.
  const summed: number[] = Array.from({ length: valueCols.length }, () => 0);
  for (const row of dataRows) {
    for (let i = 0; i < valueCols.length; i += 1) {
      const val = row[i];
      if (val !== null && val !== undefined) {
        summed[i] = (summed[i] ?? 0) + val;
      }
    }
  }

  // If both precinct rows and footer mode rows exist, also verify footer mode sums match printed total.
  let modeSumMismatch = false;
  if (
    panel.precinctRows.length > 0 &&
    panel.modeRows.length > 0 &&
    panel.printedTotalRow !== null
  ) {
    const modeSummed: number[] = Array.from({ length: valueCols.length }, () => 0);
    for (const row of panel.modeRows) {
      for (let i = 0; i < valueCols.length; i += 1) {
        const val = row[i];
        if (val !== null && val !== undefined) {
          modeSummed[i] = (modeSummed[i] ?? 0) + val;
        }
      }
    }
    for (let i = 0; i < valueCols.length; i += 1) {
      const col = valueCols[i];
      if (col === undefined || col.kind === 'pct' || col.kind === 'stat') {
        continue;
      }
      const printedVal = panel.printedTotalRow[i];
      if (printedVal !== null && printedVal !== undefined && modeSummed[i] !== printedVal) {
        modeSumMismatch = true;
      }
    }
  }

  const missingTotalRow = panel.printedTotalRow === null;
  let sumCheckFailed = panel.corruptColumns || modeSumMismatch;

  const candidates: {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[] = [];
  let writeInTotal = 0;
  let printedRowTotal: number | null = null;
  let computedVotes = 0;

  for (let i = 0; i < valueCols.length; i += 1) {
    const col = valueCols[i];
    if (col === undefined || col.kind === 'pct' || col.kind === 'stat') continue;
    const colSum = summed[i] ?? 0;
    const printedVal = panel.printedTotalRow?.[i] ?? null;

    if (printedVal !== null && colSum !== printedVal) {
      sumCheckFailed = true;
    }

    const voteVal = printedVal ?? colSum;
    if (col.kind === 'row_total') {
      printedRowTotal = voteVal;
    } else if (col.kind === 'writein_agg') {
      writeInTotal += voteVal;
      computedVotes += colSum;
    } else if (col.kind === 'named_writein') {
      candidates.push({
        name: col.name,
        partyText: col.partyText,
        votes: voteVal,
        writeIn: true,
      });
      computedVotes += colSum;
    } else if (col.kind === 'candidate') {
      candidates.push({
        name: col.name,
        partyText: col.partyText,
        votes: voteVal,
        writeIn: false,
      });
      computedVotes += colSum;
    }
  }

  return {
    contestName,
    rawTitle: panel.rawTitle,
    partyText,
    flags,
    magnitude: panel.magnitude,
    candidates,
    writeInTotal,
    printedRowTotal,
    sumCheckFailed,
    missingTotalRow,
    corruptColumns: panel.corruptColumns,
    computedVotes,
  };
}

function parseDominionSovDocument(
  rawLines: readonly string[],
  normalizedLines: readonly string[],
  options: {
    readonly sourceId: string;
    readonly jurisdictionText: string | null;
    readonly electionLabel: string | null;
    readonly certification: CanvassCertificationCheck;
    readonly skipQuestions: boolean;
    readonly holdCityWithoutVoteFor: boolean;
  },
): CountyCanvassParseResult {
  const { sourceId, jurisdictionText, electionLabel, certification, skipQuestions } = options;

  let pendingHeading: string[] = [];
  let pendingMagnitude: number | null = null;
  const panelState: { open: OpenSovPanel | null } = { open: null };
  const closedPanels: VerifiedSovPanel[] = [];

  const closeOpenPanel = (): void => {
    if (panelState.open === null) return;
    closedPanels.push(evaluateSovPanel(panelState.open));
    panelState.open = null;
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const rawLine = rawLines[i] ?? '';
    const normLine = cleanCell(rawLine).replace(/\s+/gu, ' ').trim();
    if (normLine === '') continue;

    const split = splitSovRow(rawLine);

    // Check for a 2-line wrapped tab/pipe header (col 0 empty on line i, Precinct on line i+1).
    let headerCells: readonly string[] | null = null;
    let consumedExtra = 0;
    if (split.delimited && isSovHeaderCandidate(split.cells)) {
      headerCells = split.cells;
    } else if (split.delimited && i + 1 < rawLines.length) {
      const nextSplit = splitSovRow(rawLines[i + 1] ?? '');
      if (
        nextSplit.delimited &&
        split.cells.length === nextSplit.cells.length &&
        split.cells.length >= 3 &&
        (split.cells[0] ?? '') === '' &&
        SOV_FIRST_COL_HEADER_RE.test(nextSplit.cells[0] ?? '')
      ) {
        const merged = mergeSovHeaderLines(split.cells, nextSplit.cells);
        if (isSovHeaderCandidate(merged)) {
          headerCells = merged;
          consumedExtra = 1;
        }
      }
    }

    if (headerCells !== null) {
      // Absorb an optional continuation header line directly beneath the Precinct row if it has
      // matching column count, non-numeric header fragments, and is not a party sub-header.
      if (i + consumedExtra + 1 < rawLines.length) {
        const below = splitSovRow(rawLines[i + consumedExtra + 1] ?? '');
        const belowVals = below.cells.slice(1).filter((c) => c !== '');
        const isPartyRow =
          SOV_PARTY_ROW_LABEL_RE.test(below.cells[0] ?? '') &&
          belowVals.length > 0 &&
          belowVals.every((c) => normalizePartyCode(c) !== null);
        const hasNumeric = belowVals.some((c) => VOTE_INT_TOKEN.test(c) || PERCENT_TOKEN.test(c));
        if (
          below.delimited &&
          below.cells.length === headerCells.length &&
          (below.cells[0] ?? '') === '' &&
          !isPartyRow &&
          !hasNumeric &&
          belowVals.length > 0
        ) {
          headerCells = mergeSovHeaderLines(headerCells, below.cells);
          consumedExtra += 1;
        }
      }

      const columns = headerCells.map((c, idx) => classifySovHeaderColumn(c, idx));
      const existingOpen = panelState.open;
      const candidateTitle =
        pendingHeading.length > 0
          ? pendingHeading.join(' ').replace(/\s+/gu, ' ').trim()
          : (existingOpen?.rawTitle ?? '');
      const resolvedMagnitude =
        pendingMagnitude ??
        (candidateTitle !== '' ? parseVoteFor(candidateTitle) : null) ??
        existingOpen?.magnitude ??
        null;

      // Vertical multi-page continuation: same contest + exact same header before any Total row!
      if (
        existingOpen !== null &&
        existingOpen.printedTotalRow === null &&
        (candidateTitle === '' ||
          stripVoteForClause(candidateTitle).toLowerCase() ===
            stripVoteForClause(existingOpen.rawTitle).toLowerCase()) &&
        sameSovColumnSignature(existingOpen.columns, columns)
      ) {
        pendingHeading = [];
        pendingMagnitude = null;
        i += consumedExtra;
        continue;
      }

      if (panelState.open !== null) {
        closeOpenPanel();
      }

      if (candidateTitle !== '') {
        panelState.open = {
          rawTitle: candidateTitle,
          magnitude: resolvedMagnitude,
          columns,
          precinctRows: [],
          modeRows: [],
          printedTotalRow: null,
          corruptColumns: false,
          hasSeenPrecinctRow: false,
        };
      }
      pendingHeading = [];
      pendingMagnitude = null;
      i += consumedExtra;
      continue;
    }

    // Skip boilerplate / page furniture lines.
    if (
      REPORT_BOILERPLATE_RE.test(normLine) ||
      DATE_LINE_RE.test(normLine) ||
      ELECTION_HEADER_LINE_RE.test(normLine) ||
      SOV_CONT_NOISE_RE.test(normLine) ||
      (panelState.open === null &&
        pendingHeading.length === 0 &&
        COUNTY_LOCATION_HEADER_RE.test(normLine))
    ) {
      continue;
    }
    if (isContestMetadataLine(normLine)) {
      continue;
    }

    // Standalone Vote For N line.
    const standaloneVoteFor = parseVoteFor(normLine);
    if (standaloneVoteFor !== null && stripVoteForClause(normLine) === '') {
      if (
        panelState.open !== null &&
        (panelState.open.hasSeenPrecinctRow || panelState.open.printedTotalRow !== null)
      ) {
        closeOpenPanel();
      }
      pendingMagnitude = standaloneVoteFor;
      continue;
    }

    if (panelState.open !== null) {
      const activePanel = panelState.open;
      // Optional party sub-header row immediately after table header.
      if (
        !activePanel.hasSeenPrecinctRow &&
        activePanel.modeRows.length === 0 &&
        split.delimited &&
        split.cells.length === activePanel.columns.length &&
        SOV_PARTY_ROW_LABEL_RE.test(split.cells[0] ?? '')
      ) {
        const nonEmpty = split.cells.slice(1).filter((c) => c !== '');
        if (nonEmpty.length > 0 && nonEmpty.every((c) => normalizePartyCode(c) !== null)) {
          for (let c = 1; c < activePanel.columns.length; c += 1) {
            const party = normalizePartyCode(split.cells[c]);
            const col = activePanel.columns[c];
            if (party !== null && col !== undefined && col.partyText === null) {
              col.partyText = party;
            }
          }
          continue;
        }
      }

      // Delimited Total row or precinct data row.
      if (split.delimited && split.cells.length >= 2) {
        const rowLabel = split.cells[0] ?? '';
        const parsedRow = parseSovDataCells(split.cells, activePanel.columns);

        if (SOV_TOTAL_ROW_LABEL_RE.test(rowLabel)) {
          if (parsedRow === null) {
            activePanel.corruptColumns = true;
          } else {
            activePanel.printedTotalRow = parsedRow;
          }
          closeOpenPanel();
          continue;
        }

        if (parsedRow !== null) {
          if (SOV_MODE_ROW_RE.test(rowLabel)) {
            activePanel.modeRows.push(parsedRow);
          } else if (rowLabel !== '') {
            activePanel.precinctRows.push(parsedRow);
            activePanel.hasSeenPrecinctRow = true;
          }
          continue;
        }

        // If a delimited row inside an active table has numeric vote cells but mismatched column
        // count (e.g. shifted or dropped column), mark the panel corrupt rather than ignoring it!
        const hasNumericCells = split.cells
          .slice(1)
          .some((c) => VOTE_INT_TOKEN.test(c) || PERCENT_TOKEN.test(c));
        if (hasNumericCells) {
          activePanel.corruptColumns = true;
          continue;
        }
      }

      // Vertical page-break continuation: the exact same contest heading repeating at the top
      // of the next page before any Total row keeps the open panel alive for the next table header.
      if (
        activePanel.printedTotalRow === null &&
        stripVoteForClause(normLine).toLowerCase() ===
          stripVoteForClause(activePanel.rawTitle).toLowerCase()
      ) {
        continue;
      }

      // A non-delimited or non-data line after precinct rows have started means the next contest
      // heading has begun (closing the current panel without a Total row -> withheld_no_total).
      if (activePanel.hasSeenPrecinctRow || activePanel.modeRows.length > 0) {
        closeOpenPanel();
      }
    }

    // Accumulate contest heading text.
    const inlineVoteFor = parseVoteFor(normLine);
    if (inlineVoteFor !== null) {
      pendingMagnitude = inlineVoteFor;
    }
    pendingHeading.push(normLine);
  }

  closeOpenPanel();

  // Merge horizontal multi-panel continuations for the same contest (disjoint candidate panels).
  const grouped = new Map<string, VerifiedSovPanel[]>();
  const groupOrder: string[] = [];
  for (const panel of closedPanels) {
    const key = sovPanelMergeKey(panel);
    let list = grouped.get(key);
    if (list === undefined) {
      list = [];
      grouped.set(key, list);
      groupOrder.push(key);
    }
    list.push(panel);
  }

  const rawContests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [];
  let skippedBallotQuestions = 0;

  for (const key of groupOrder) {
    const panels = grouped.get(key) ?? [];
    const first = panels[0];
    if (first === undefined) continue;

    const allCandidates = panels.flatMap((p) => p.candidates);
    const totalWriteIn = panels.reduce((sum, p) => sum + p.writeInTotal, 0);
    const panelMagnitudes = new Set(
      panels.map((p) => p.magnitude).filter((m): m is number => m !== null && m > 0),
    );
    const magnitude = [...panelMagnitudes][0] ?? null;

    if (allCandidates.length === 0 && totalWriteIn === 0) continue;

    if (skipQuestions) {
      const ballotNames = allCandidates.filter((c) => !c.writeIn).map((c) => c.name.toUpperCase());
      if (
        (first.contestName !== '' && BALLOT_MEASURE_TITLE_RE.test(first.contestName)) ||
        (ballotNames.length > 0 && ballotNames.every((name) => QUESTION_CHOICES.has(name)))
      ) {
        skippedBallotQuestions += 1;
        continue;
      }
    }

    const acc = new ContestAccumulator(first.contestName, {
      districtText: null,
      partyText: first.partyText,
      electionLabel,
    });
    if (magnitude !== null && magnitude > 0) {
      acc.magnitudes.add(magnitude);
    }
    for (const candidate of allCandidates) {
      acc.add({
        choice: candidate.name,
        namedWriteIn: candidate.writeIn ? candidate.name : null,
        partyText: candidate.partyText,
        votes: candidate.votes,
        place: jurisdictionText,
        magnitude,
      });
    }
    acc.writeInTotal += totalWriteIn;

    const tally = acc.tally(sourceId, jurisdictionText);
    const printedCandSum =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
    const computedVotes = panels.reduce((sum, p) => sum + p.computedVotes, 0);

    const anyMissingTotal = panels.some((p) => p.missingTotalRow);
    const anyCorrupt = panels.some((p) => p.corruptColumns);
    const anyColSumFailed = panels.some((p) => p.sumCheckFailed);

    // Check cross-column row_total (if present on any panel, e.g. final panel's Total Votes column).
    const rowTotals = panels.map((p) => p.printedRowTotal).filter((v): v is number => v !== null);
    let expectedRowTotal: number | null = null;
    if (rowTotals.length === 1) {
      expectedRowTotal = rowTotals[0] ?? null;
    } else if (rowTotals.length > 1) {
      // If each horizontal panel repeats the same contest-wide Total Votes column, they agree;
      // otherwise sum per-panel totals.
      const uniqueTotals = new Set(rowTotals);
      expectedRowTotal =
        uniqueTotals.size === 1 ? (rowTotals[0] ?? null) : rowTotals.reduce((a, b) => a + b, 0);
    }
    const rowTotalMismatch = expectedRowTotal !== null && printedCandSum !== expectedRowTotal;

    const printedTotalVotes = expectedRowTotal ?? (anyMissingTotal ? null : printedCandSum);

    if (first.contestName === '') {
      withheld.push({
        contestName: first.rawTitle,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags: first.flags,
        printedTotalVotes,
        computedTotalVotes: computedVotes,
        delta: printedTotalVotes === null ? null : computedVotes - printedTotalVotes,
        verification: 'withheld_empty_title',
        tally,
      });
      continue;
    }

    if (panelMagnitudes.size > 1) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags: first.flags,
        printedTotalVotes,
        computedTotalVotes: computedVotes,
        delta: printedTotalVotes === null ? null : computedVotes - printedTotalVotes,
        verification: 'withheld_conflicting_vote_for',
        tally,
      });
      continue;
    }

    if (anyCorrupt || anyColSumFailed || rowTotalMismatch) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags: first.flags,
        printedTotalVotes,
        computedTotalVotes: computedVotes,
        delta: printedTotalVotes === null ? null : computedVotes - printedTotalVotes,
        verification: 'withheld_arithmetic_mismatch',
        tally,
      });
      continue;
    }

    if (anyMissingTotal) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags: first.flags,
        printedTotalVotes: null,
        computedTotalVotes: computedVotes,
        delta: null,
        verification: 'withheld_no_total',
        tally,
      });
      continue;
    }

    if (
      options.holdCityWithoutVoteFor &&
      tally.magnitude === null &&
      isCityContestTitle(tally.contestName)
    ) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags: first.flags,
        printedTotalVotes,
        computedTotalVotes: computedVotes,
        delta: 0,
        verification: 'withheld_missing_vote_for',
        tally,
      });
      continue;
    }

    rawContests.push({
      tally,
      flags: first.flags,
      printedTotalVotes,
      computedTotalVotes: computedVotes,
      verification: 'verified',
    });
  }

  // Run winner-name sanity guard on all parsed SOVC contests.
  const repeatedWinners = repeatedFileWinners(
    rawContests.map((record) => ({
      contestKey: record.tally.contestName,
      winners: tallyWinnerNames(record.tally),
    })),
  );
  const acceptedContests: CanvassContestRecord[] = [];
  for (const record of rawContests) {
    const winners = tallyWinnerNames(record.tally);
    const hasBadWinner = winners.some(
      (name) =>
        suspiciousWinnerReason(name) !== null || repeatedWinners.has(normalizeWinnerKey(name)),
    );
    if (hasBadWinner) {
      withheld.push({
        contestName: record.tally.contestName,
        districtText: record.tally.districtText,
        partyText: record.tally.partyText,
        flags: record.flags,
        printedTotalVotes: record.printedTotalVotes,
        computedTotalVotes: record.computedTotalVotes,
        delta:
          record.printedTotalVotes === null
            ? null
            : record.computedTotalVotes - record.printedTotalVotes,
        verification: 'withheld_suspicious_winner',
        tally: record.tally,
      });
      continue;
    }
    acceptedContests.push(record);
  }

  const vendor: CanvassVendor =
    detectCanvassVendor(normalizedLines) === 'unknown'
      ? 'dominion'
      : detectCanvassVendor(normalizedLines);

  return {
    vendor,
    certification,
    electionLabel,
    tallies: sortTallies(acceptedContests.map((c) => c.tally)),
    contests: acceptedContests,
    withheld,
    skippedBallotQuestions,
  };
}

/**
 * Parses extracted lines from an ES&S Electionware, Dominion (summary or Statement of Votes Cast
 * table-header layout), or Hart county canvass PDF into CitizenRun `ContestTally` records with
 * arithmetic self-verification, city vote-for holding, and election-night guards.
 */
export function parseCountyCanvassLines(
  rawLines: readonly string[],
  options?: CanvassParseOptions,
): CountyCanvassParseResult {
  const sourceId = options?.sourceId ?? DEFAULT_SOURCE;
  const lines = rawLines
    .map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');

  if (lines.length === 0) {
    throw new ResultsFormatError(sourceId, 'the canvass PDF contains no extractable text');
  }

  const certification = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: options?.requireExplicitCertification,
  });
  if (!certification.accepted) {
    throw new ResultsFormatError(
      sourceId,
      `canvass PDF rejected by election-night guard: ${certification.reason}`,
    );
  }

  const vendor = detectCanvassVendor(lines);
  const electionLabel = options?.electionLabel ?? detectElectionLabel(lines);
  const jurisdictionText = options?.jurisdictionText ?? null;
  const skipQuestions = options?.skipBallotQuestions !== false;
  const holdCityWithoutVoteFor = options?.holdCityWithoutVoteFor === true;

  if (hasDominionSovCandidateTables(rawLines)) {
    return parseDominionSovDocument(rawLines, lines, {
      sourceId,
      jurisdictionText,
      electionLabel,
      certification,
      skipQuestions,
      holdCityWithoutVoteFor,
    });
  }

  let totalColPos: 'first' | 'last' | 'auto' =
    vendor === 'electionware'
      ? 'first'
      : vendor === 'dominion' || vendor === 'hart'
        ? 'last'
        : 'auto';

  const contests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [];
  let skippedBallotQuestions = 0;
  const hasSovcHeader = /\bStatement\s+of\s+Votes\s+Cast\b/iu.test(lines.slice(0, 60).join('\n'));
  let sawCandidateColumnHeader = false;
  let sawPrecinctMatrixHeader = false;

  let pendingHeading: string[] = [];
  let pendingMagnitude: number | null = null;
  let pendingConflictingMagnitude = false;
  const state: { open: OpenContest | null } = { open: null };

  const notePendingMagnitude = (mag: number): void => {
    if (pendingMagnitude !== null && pendingMagnitude !== mag) {
      pendingConflictingMagnitude = true;
    }
    pendingMagnitude = mag;
  };

  const ensureOpen = (): OpenContest | null => {
    if (state.open !== null) return state.open;
    if (pendingHeading.length === 0) return null;
    const rawTitle = pendingHeading.join(' ').replace(/\s+/gu, ' ').trim();
    const titleMagnitude = parseVoteFor(rawTitle);
    const conflictingMagnitude =
      pendingConflictingMagnitude ||
      (pendingMagnitude !== null && titleMagnitude !== null && pendingMagnitude !== titleMagnitude);
    state.open = {
      rawTitle,
      magnitude: pendingMagnitude ?? titleMagnitude,
      conflictingMagnitude,
      candidates: [],
      sawNoCandidateFiled: false,
      writeInTotalsLine: 0,
      unresolvedWriteIn: 0,
      overvotes: 0,
      undervotes: 0,
      sawOverUnder: false,
      printedTotalVotes: null,
      contestTotals: null,
    };
    pendingHeading = [];
    pendingMagnitude = null;
    pendingConflictingMagnitude = false;
    return state.open;
  };

  const closeContest = (): void => {
    if (state.open === null) return;
    const current = state.open;
    state.open = null;

    if (
      current.candidates.length === 0 &&
      current.writeInTotalsLine === 0 &&
      current.unresolvedWriteIn === 0 &&
      !current.sawNoCandidateFiled
    ) {
      return;
    }

    const cleanedTitle = cleanCanvassContestTitle(stripVoteForClause(current.rawTitle));
    const { contestName, partyText: contestParty } = extractContestPrimaryParty(cleanedTitle);
    const flags = extractContestFlags(current.rawTitle);

    if (skipQuestions) {
      const ballotNames = current.candidates
        .filter((c) => !c.writeIn)
        .map((c) => c.name.toUpperCase());
      if (
        (contestName !== '' && BALLOT_MEASURE_TITLE_RE.test(contestName)) ||
        (ballotNames.length > 0 && ballotNames.every((name) => QUESTION_CHOICES.has(name)))
      ) {
        skippedBallotQuestions += 1;
        return;
      }
    }

    // Resolve printed total votes cast (preferring explicit Total Votes Cast over Contest Totals).
    let printedTotalVotes = current.printedTotalVotes;
    if (printedTotalVotes === null && current.contestTotals !== null) {
      printedTotalVotes = current.sawOverUnder
        ? current.contestTotals - current.overvotes - current.undervotes
        : current.contestTotals;
    }

    // Reconcile named write-in rows against Electionware subtotal `Write-In Totals` lines.
    const ballotCandSum = current.candidates
      .filter((c) => !c.writeIn)
      .reduce((sum, c) => sum + c.votes, 0);
    const namedWriteInSum = current.candidates
      .filter((c) => c.writeIn)
      .reduce((sum, c) => sum + c.votes, 0);

    let writeInTotal: number;
    if (namedWriteInSum > 0 && current.writeInTotalsLine > 0) {
      if (
        printedTotalVotes !== null &&
        ballotCandSum + namedWriteInSum + current.unresolvedWriteIn === printedTotalVotes &&
        namedWriteInSum + current.unresolvedWriteIn === current.writeInTotalsLine
      ) {
        // `Write-In Totals` is the subtotal of named + unassigned write-ins.
        writeInTotal = current.unresolvedWriteIn;
      } else if (
        printedTotalVotes !== null &&
        ballotCandSum + current.writeInTotalsLine === printedTotalVotes &&
        namedWriteInSum <= current.writeInTotalsLine
      ) {
        // `Write-In Totals` includes named write-ins plus unassigned remainder.
        writeInTotal = current.writeInTotalsLine - namedWriteInSum;
      } else if (
        printedTotalVotes === null &&
        current.unresolvedWriteIn > 0 &&
        namedWriteInSum + current.unresolvedWriteIn === current.writeInTotalsLine
      ) {
        writeInTotal = current.unresolvedWriteIn;
      } else {
        writeInTotal = current.writeInTotalsLine + current.unresolvedWriteIn;
      }
    } else if (current.writeInTotalsLine > 0) {
      writeInTotal = current.writeInTotalsLine;
    } else {
      writeInTotal = current.unresolvedWriteIn;
    }

    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: contestParty,
      electionLabel,
    });
    if (current.magnitude !== null && current.magnitude > 0) {
      acc.magnitudes.add(current.magnitude);
    }
    for (const candidate of current.candidates) {
      acc.add({
        choice: candidate.name,
        namedWriteIn: candidate.writeIn ? candidate.name : null,
        partyText: candidate.partyText,
        votes: candidate.votes,
        place: jurisdictionText,
        magnitude: current.magnitude,
      });
    }
    acc.writeInTotal += writeInTotal;

    const baseTally = acc.tally(sourceId, jurisdictionText);
    const hasBallotCandidate = baseTally.candidates.some((candidate) => !candidate.writeIn);
    const tally: ContestTally =
      !hasBallotCandidate &&
      (current.sawNoCandidateFiled || baseTally.writeInTotal > 0 || baseTally.candidates.length > 0)
        ? { ...baseTally, noBallotCandidate: true }
        : baseTally;
    const computedTotalVotes =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;

    if (contestName === '') {
      withheld.push({
        contestName: current.rawTitle,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes,
        computedTotalVotes,
        delta: printedTotalVotes === null ? null : computedTotalVotes - printedTotalVotes,
        verification: 'withheld_empty_title',
        tally,
      });
      return;
    }

    if (current.conflictingMagnitude) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes,
        computedTotalVotes,
        delta: printedTotalVotes === null ? null : computedTotalVotes - printedTotalVotes,
        verification: 'withheld_conflicting_vote_for',
        tally,
      });
      return;
    }

    if (printedTotalVotes !== null) {
      if (computedTotalVotes === printedTotalVotes) {
        contests.push({
          tally,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          verification: 'verified',
        });
      } else {
        withheld.push({
          contestName: tally.contestName,
          districtText: tally.districtText,
          partyText: tally.partyText,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          delta: computedTotalVotes - printedTotalVotes,
          verification: 'withheld_arithmetic_mismatch',
          tally,
        });
      }
    } else if (options?.requirePrintedTotal === true) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes: null,
        computedTotalVotes,
        delta: null,
        verification: 'withheld_no_total',
        tally,
      });
    } else {
      contests.push({
        tally,
        flags,
        printedTotalVotes: null,
        computedTotalVotes,
        verification: 'unverified_no_total',
      });
    }
  };

  for (const line of lines) {
    if (
      REPORT_BOILERPLATE_RE.test(line) ||
      PAGE_FOOTER_RE.test(line) ||
      DATE_LINE_RE.test(line) ||
      ELECTION_HEADER_LINE_RE.test(line) ||
      (state.open === null && pendingHeading.length === 0 && COUNTY_LOCATION_HEADER_RE.test(line))
    ) {
      continue;
    }
    if (isContestMetadataLine(line)) {
      continue;
    }
    if (PRECINCT_MATRIX_HEADER_RE.test(line)) {
      sawPrecinctMatrixHeader = true;
      continue;
    }
    if (COLUMN_HEADER_RE.test(line)) {
      if (CANDIDATE_COLUMN_HEADER_RE.test(line)) sawCandidateColumnHeader = true;
      const detected = detectTotalColumnPosition(line);
      if (detected !== null) totalColPos = detected;
      continue;
    }

    // Standalone "Vote For N" / "Vote for Two" subheading line.
    const standaloneVoteFor = parseVoteFor(line);
    if (standaloneVoteFor !== null && stripVoteForClause(line) === '') {
      if (state.open !== null && state.open.candidates.length === 0) {
        if (state.open.magnitude !== null && state.open.magnitude !== standaloneVoteFor) {
          state.open.conflictingMagnitude = true;
        }
        state.open.magnitude = standaloneVoteFor;
      } else if (state.open !== null && state.open.candidates.length > 0) {
        closeContest();
        pendingMagnitude = standaloneVoteFor;
        pendingConflictingMagnitude = false;
      } else {
        notePendingMagnitude(standaloneVoteFor);
      }
      continue;
    }

    // Colon-prefixed Dominion metadata lines like "Undervotes: 120" / "Overvotes: 5".
    const colonUnder = /^Under\s*votes?\s*:\s*([\d,]+)/iu.exec(line);
    if (colonUnder?.[1] !== undefined) {
      const target = state.open ?? ensureOpen();
      if (target !== null) {
        target.undervotes += parseIntCount(colonUnder[1]);
        target.sawOverUnder = true;
      }
      continue;
    }
    const colonOver = /^Over\s*votes?\s*:\s*([\d,]+)/iu.exec(line);
    if (colonOver?.[1] !== undefined) {
      const target = state.open ?? ensureOpen();
      if (target !== null) {
        target.overvotes += parseIntCount(colonOver[1]);
        target.sawOverUnder = true;
      }
      continue;
    }

    // A contest heading ending in a district/ward/seat/measure number or a calendar year in a date
    // or election header (with no trailing percentage) must never be misread as a candidate vote row.
    // Never treat a standalone `NO <votes>` ballot-question / retention vote row as `No. <number>`.
    const isStandaloneNoVoteRow = /^NO\s+(?:\d{1,3}(?:,\d{3})*|\d+)$/iu.test(line);
    const isLikelyNumberedHeading =
      !isStandaloneNoVoteRow &&
      !PERCENT_TOKEN.test(line.split(/\s+/u).at(-1) ?? '') &&
      (HEADING_TRAILING_NUMBER_RE.test(line) || TRAILING_YEAR_HEADING_RE.test(line));

    const numeric =
      isLikelyNumberedHeading || (state.open === null && pendingHeading.length === 0)
        ? null
        : parseNumericRow(line, totalColPos, vendor);
    if (numeric !== null) {
      const label = numeric.label;

      if (TOTAL_VOTES_LABEL_RE.test(label)) {
        const target = state.open ?? ensureOpen();
        if (target !== null) {
          target.printedTotalVotes = numeric.totalVote;
          if (vendor !== 'electionware') {
            closeContest();
          }
        }
        continue;
      }

      if (CONTEST_TOTALS_LABEL_RE.test(label)) {
        if (state.open !== null) {
          state.open.contestTotals = numeric.totalVote;
          closeContest();
        }
        continue;
      }

      if (OVERVOTES_LABEL_RE.test(label)) {
        if (state.open !== null) {
          state.open.overvotes += numeric.totalVote;
          state.open.sawOverUnder = true;
        }
        continue;
      }

      if (UNDERVOTES_LABEL_RE.test(label)) {
        if (state.open !== null) {
          state.open.undervotes += numeric.totalVote;
          state.open.sawOverUnder = true;
        }
        continue;
      }

      if (NO_CANDIDATE_FILED_LABEL_RE.test(label)) {
        const target = state.open ?? ensureOpen();
        if (target !== null) {
          target.sawNoCandidateFiled = true;
        }
        continue;
      }

      if (SKIP_NON_CANDIDATE_LABEL_RE.test(label)) {
        continue;
      }

      // If `open` already received its Total Votes Cast line (Electionware without Contest Totals),
      // a new candidate row belongs to a new contest (if pendingHeading exists).
      if (
        state.open !== null &&
        state.open.printedTotalVotes !== null &&
        pendingHeading.length > 0
      ) {
        closeContest();
      }

      const target = ensureOpen();
      if (target === null) {
        continue;
      }

      if (WRITEIN_TOTALS_LABEL_RE.test(label)) {
        target.writeInTotalsLine += numeric.totalVote;
        continue;
      }

      if (UNRESOLVED_WRITEIN_LABEL_RE.test(label)) {
        target.unresolvedWriteIn += numeric.totalVote;
        continue;
      }

      const namedWi = NAMED_WRITEIN_RE.exec(label);
      const namedWiRaw =
        namedWi?.groups?.['nameA'] ?? namedWi?.groups?.['nameB'] ?? namedWi?.groups?.['nameC'];
      if (namedWiRaw !== undefined) {
        const { name, partyText } = extractCandidateParty(namedWiRaw);
        if (name !== '') {
          target.candidates.push({
            name,
            partyText,
            votes: numeric.totalVote,
            writeIn: true,
          });
        }
        continue;
      }

      const { name, partyText } = extractCandidateParty(label);
      if (name !== '' && !isPageFurnitureName(name)) {
        target.candidates.push({
          name,
          partyText,
          votes: numeric.totalVote,
          writeIn: false,
        });
      }
      continue;
    }

    // Non-numeric standalone "No Candidate Filed" marker inside a contest block.
    if (NO_CANDIDATE_FILED_LABEL_RE.test(line)) {
      const target = state.open ?? ensureOpen();
      if (target !== null) {
        target.sawNoCandidateFiled = true;
      }
      continue;
    }

    // Non-numeric line: closes any already-populated contest and starts/extends a contest heading.
    if (state.open !== null) {
      closeContest();
    }
    const inlineVoteFor = parseVoteFor(line);
    if (inlineVoteFor !== null) {
      notePendingMagnitude(inlineVoteFor);
    }
    pendingHeading.push(line);
  }

  closeContest();

  const mergedContests = mergePrecinctContests(sourceId, jurisdictionText, contests, withheld);
  const isPrecinctMatrixSovc =
    (hasSovcHeader && (!sawCandidateColumnHeader || sawPrecinctMatrixHeader)) ||
    (sawPrecinctMatrixHeader && !sawCandidateColumnHeader && vendor === 'unknown');
  const repeatedWinners = repeatedFileWinners(
    mergedContests.map((record) => ({
      contestKey: record.tally.contestName,
      winners: tallyWinnerNames(record.tally),
    })),
  );
  const acceptedContests: CanvassContestRecord[] = [];
  for (const record of mergedContests) {
    const winners = tallyWinnerNames(record.tally);
    const hasBadWinner =
      isPrecinctMatrixSovc ||
      winners.some(
        (name) =>
          suspiciousWinnerReason(name) !== null || repeatedWinners.has(normalizeWinnerKey(name)),
      );
    if (hasBadWinner) {
      withheld.push({
        contestName: record.tally.contestName,
        districtText: record.tally.districtText,
        partyText: record.tally.partyText,
        flags: record.flags,
        printedTotalVotes: record.printedTotalVotes,
        computedTotalVotes: record.computedTotalVotes,
        delta:
          record.printedTotalVotes === null
            ? null
            : record.computedTotalVotes - record.printedTotalVotes,
        verification: 'withheld_suspicious_winner',
        tally: record.tally,
      });
      continue;
    }
    if (
      holdCityWithoutVoteFor &&
      record.tally.magnitude === null &&
      isCityContestTitle(record.tally.contestName)
    ) {
      withheld.push({
        contestName: record.tally.contestName,
        districtText: record.tally.districtText,
        partyText: record.tally.partyText,
        flags: record.flags,
        printedTotalVotes: record.printedTotalVotes,
        computedTotalVotes: record.computedTotalVotes,
        delta:
          record.printedTotalVotes === null
            ? null
            : record.computedTotalVotes - record.printedTotalVotes,
        verification: 'withheld_missing_vote_for',
        tally: record.tally,
      });
      continue;
    }
    acceptedContests.push(record);
  }

  return {
    vendor,
    certification,
    electionLabel,
    tallies: sortTallies(acceptedContests.map((c) => c.tally)),
    contests: acceptedContests,
    withheld,
    skippedBallotQuestions,
  };
}

/**
 * Extracts text from a county canvass PDF buffer and parses all contests with election-night
 * guarding and arithmetic verification.
 */
export async function parseCountyCanvassPdf(
  raw: Uint8Array,
  options?: CanvassParseOptions,
): Promise<CountyCanvassParseResult> {
  const lines = await extractCanvassPdfLines(raw, {
    sourceId: options?.sourceId,
    columns: options?.columns,
  });
  return parseCountyCanvassLines(lines, options);
}

// --- Cross-County District Aggregation -----------------------------------------------------------

export type CrossCountyRegistration = {
  readonly contestKey: string;
  readonly electionDate: string;
  readonly expectedCounties: readonly string[];
  readonly canonicalContestName?: string | undefined;
  readonly districtText?: string | null | undefined;
};

export type CrossCountyContestStatus =
  | {
      readonly status: 'pending_counties';
      readonly contestKey: string;
      readonly electionDate: string;
      readonly reportedCounties: readonly string[];
      readonly missingCounties: readonly string[];
    }
  | {
      readonly status: 'complete';
      readonly contestKey: string;
      readonly electionDate: string;
      readonly reportedCounties: readonly string[];
      readonly missingCounties: readonly [];
      readonly tally: ContestTally;
    };

function normalizeCountyKey(county: string): string {
  return county
    .trim()
    .toLowerCase()
    .replace(/\s+county$/iu, '')
    .replace(/\s+/gu, ' ');
}

/**
 * Canonical candidate matching key across counties: folds case, strips punctuation noise such as
 * periods after middle initials, and collapses whitespace so `"DENNIS CRAFT"` (Madison) and
 * `"Dennis Craft"` (St. Clair) sum together instead of splitting votes.
 */
function normalizeCandidateMatchKey(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[.'",]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function isMixedCaseName(name: string): boolean {
  return /[A-Z]/u.test(name) && /[a-z]/u.test(name);
}

/** Prefers mixed-case display names over ALL-CAPS or all-lowercase variants, then longer/first. */
function choosePreferredCandidateName(current: string, incoming: string): string {
  const curMixed = isMixedCaseName(current);
  const incMixed = isMixedCaseName(incoming);
  if (incMixed && !curMixed) return incoming;
  if (curMixed && !incMixed) return current;
  if (incoming.length !== current.length) {
    return incoming.length > current.length ? incoming : current;
  }
  return incoming < current ? incoming : current;
}

/**
 * Holds multi-county district contest tallies until every participating county for an election
 * date has reported, then sums candidate votes and write-in totals into one complete tally.
 * Rejects duplicate county submissions for the same contest to prevent double counting.
 */
export class CrossCountyContestAggregator {
  private readonly entries = new Map<
    string,
    {
      readonly contestKey: string;
      readonly electionDate: string;
      readonly expectedMap: ReadonlyMap<string, string>; // normalized -> display name
      readonly canonicalContestName: string | null;
      readonly districtText: string | null;
      readonly reported: Map<string, ContestTally>;
    }
  >();

  private keyOf(electionDate: string, contestKey: string): string {
    return `${electionDate}\u0000${contestKey}`;
  }

  /** Registers a multi-county contest and the full list of counties required before release. */
  register(spec: CrossCountyRegistration): void {
    const expectedMap = new Map<string, string>();
    for (const county of spec.expectedCounties) {
      const norm = normalizeCountyKey(county);
      if (norm !== '') expectedMap.set(norm, county.trim());
    }
    if (expectedMap.size < 2) {
      throw new Error(
        `cross-county contest "${spec.contestKey}" requires at least 2 expected counties`,
      );
    }
    this.entries.set(this.keyOf(spec.electionDate, spec.contestKey), {
      contestKey: spec.contestKey,
      electionDate: spec.electionDate,
      expectedMap,
      canonicalContestName: spec.canonicalContestName ?? null,
      districtText: spec.districtText ?? null,
      reported: new Map(),
    });
  }

  /**
   * Records one county's partial tally for a registered cross-county contest.
   * Throws if the contest is unregistered, the county is unexpected, or the county already reported.
   */
  addCountyTally(input: {
    readonly electionDate: string;
    readonly contestKey: string;
    readonly county: string;
    readonly tally: ContestTally;
  }): void {
    const entry = this.entries.get(this.keyOf(input.electionDate, input.contestKey));
    if (entry === undefined) {
      throw new Error(
        `unregistered cross-county contest "${input.contestKey}" for ${input.electionDate}`,
      );
    }
    const normCounty = normalizeCountyKey(input.county);
    if (!entry.expectedMap.has(normCounty)) {
      throw new Error(
        `county "${input.county}" is not registered for cross-county contest "${input.contestKey}"`,
      );
    }
    if (entry.reported.has(normCounty)) {
      throw new Error(
        `county "${input.county}" already reported for cross-county contest "${input.contestKey}"`,
      );
    }
    entry.reported.set(normCounty, input.tally);
  }

  /**
   * Evaluates one registered cross-county contest: returns `pending_counties` while any county is
   * still missing, or `complete` with the summed `ContestTally` once every county has reported.
   */
  resolve(electionDate: string, contestKey: string): CrossCountyContestStatus {
    const entry = this.entries.get(this.keyOf(electionDate, contestKey));
    if (entry === undefined) {
      throw new Error(`unregistered cross-county contest "${contestKey}" for ${electionDate}`);
    }
    const reportedCounties: string[] = [];
    const missingCounties: string[] = [];
    for (const [norm, display] of entry.expectedMap) {
      if (entry.reported.has(norm)) reportedCounties.push(display);
      else missingCounties.push(display);
    }
    reportedCounties.sort();
    missingCounties.sort();

    if (missingCounties.length > 0) {
      return {
        status: 'pending_counties',
        contestKey: entry.contestKey,
        electionDate: entry.electionDate,
        reportedCounties,
        missingCounties,
      };
    }

    const parts = [...entry.reported.values()];
    const first = parts[0];
    if (first === undefined) {
      throw new Error(`cross-county contest "${contestKey}" has no county parts`);
    }
    const canonicalNames = new Map<string, string>();
    for (const part of parts) {
      for (const candidate of part.candidates) {
        const cleaned = cleanCell(candidate.name);
        if (cleaned === '') continue;
        const matchKey = normalizeCandidateMatchKey(cleaned);
        if (matchKey === '') continue;
        const existing = canonicalNames.get(matchKey);
        canonicalNames.set(
          matchKey,
          existing === undefined ? cleaned : choosePreferredCandidateName(existing, cleaned),
        );
      }
    }

    const acc = new ContestAccumulator(entry.canonicalContestName ?? first.contestName, {
      districtText: entry.districtText ?? first.districtText,
      partyText: first.partyText,
      electionLabel: first.electionLabel,
    });
    for (const part of parts) {
      for (const candidate of part.candidates) {
        const cleaned = cleanCell(candidate.name);
        const matchKey = normalizeCandidateMatchKey(cleaned);
        const canonical = canonicalNames.get(matchKey) ?? cleaned;
        acc.add({
          choice: canonical,
          namedWriteIn: candidate.writeIn ? canonical : null,
          partyText: candidate.partyText,
          votes: candidate.votes,
          place: null,
          magnitude: part.magnitude,
        });
      }
      acc.writeInTotal += part.writeInTotal;
    }

    return {
      status: 'complete',
      contestKey: entry.contestKey,
      electionDate: entry.electionDate,
      reportedCounties,
      missingCounties: [],
      tally: acc.tally(DEFAULT_SOURCE, null),
    };
  }

  /** Returns only the fully completed multi-county `ContestTally` objects ready for publishing. */
  completedTallies(): readonly ContestTally[] {
    const ready: ContestTally[] = [];
    for (const entry of this.entries.values()) {
      const status = this.resolve(entry.electionDate, entry.contestKey);
      if (status.status === 'complete') {
        ready.push(status.tally);
      }
    }
    return sortTallies(ready);
  }
}

/**
 * Computes a deterministic non-write-in candidate signature so multi-county contest parts with
 * inconsistent county-specific titles or candidate casing can be matched across county files
 * before summing.
 */
export function contestCandidateSignature(tally: ContestTally): string {
  return tally.candidates
    .filter((c) => !c.writeIn)
    .map((c) => normalizeCandidateMatchKey(c.name))
    .filter((k) => k !== '')
    .sort()
    .join('\n');
}
