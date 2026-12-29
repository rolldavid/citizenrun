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

export type CanvassVendor =
  'electionware' | 'dominion' | 'hart' | 'gems' | 'el52' | 'crawford_sovc' | 'unknown';

export type CanvassVerificationStatus =
  | 'verified'
  | 'unverified_no_total'
  | 'withheld_arithmetic_mismatch'
  | 'withheld_no_total'
  | 'withheld_suspicious_winner'
  | 'withheld_missing_vote_for';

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
    | 'unofficial_requires_second_proof'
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
    | 'withheld_missing_vote_for';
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
  /** Contest titles where both/all slots printed "No Candidate" (vacant/empty seat, never a person). */
  readonly vacantContests?: readonly string[] | undefined;
};

export type CanvassParseOptions = {
  readonly sourceId?: string | undefined;
  readonly jurisdictionText?: string | null | undefined;
  readonly electionLabel?: string | null | undefined;
  /** Optional x-coordinate column boundaries for multi-column PDF statements. */
  readonly columns?: readonly number[] | undefined;
  /** Optional 1-based page numbers known to be rotated 180 degrees in a scan. */
  readonly rotatedPages?: readonly number[] | undefined;
  /** When true, reject PDFs that lack an explicit official/certified banner. Defaults to false. */
  readonly requireExplicitCertification?: boolean | undefined;
  /**
   * When true, allow unofficial / election-night prints to parse with
   * `certification.reason = 'unofficial_requires_second_proof'` (`certified: false`) for
   * downstream second-proof corroboration. Defaults to false (strict rejection).
   */
  readonly allowUnofficialForSecondProof?: boolean | undefined;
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
    readonly rotatedPages?: readonly number[] | undefined;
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
  const rotatedSet = new Set(options?.rotatedPages ?? []);
  const lines: string[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const isRotated = rotatedSet.has(pageNum);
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
    if (isRotated) {
      lines.push(...groupRotatedColumnLines(items));
      continue;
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

/**
 * Re-orders glyphs on a 180-degree upside-down page by sorting rows bottom-to-top (ascending `y`)
 * and tokens right-to-left (descending `x`) so rotated scan pages read in logical order.
 */
function groupRotatedColumnLines(items: readonly PdfGlyph[]): readonly string[] {
  const rows: { y: number; items: PdfGlyph[] }[] = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || b.x - a.x)) {
    const existing = rows.find((row) => Math.abs(row.y - item.y) <= 2.5);
    if (existing === undefined) {
      rows.push({ y: item.y, items: [item] });
    } else {
      existing.items.push(item);
    }
  }
  return rows
    .sort((a, b) => a.y - b.y)
    .map((row) =>
      [...row.items]
        .sort((a, b) => b.x - a.x)
        .map((item) => item.text)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
    .filter((line) => line !== '');
}

const SOV_FIRST_COL_HEADER_RE =
  /^(?:Precinct(?:\s+Name)?|Jurisdiction|County|District|Township\s*\/\s*City|City\s*\/\s*Township|Ward\s*\/\s*Precinct|Polling\s+Place)$/iu;
const SOV_TOTAL_ROW_LABEL_RE =
  /^(?:Total(?:\s+Votes)?|Totals?|County\s*(?:[-–—]\s*)?Total|Grand\s+Total|District\s*(?:[-–—]\s*)?Total|Jurisdiction\s*(?:[-–—]\s*)?Total|All\s+Precincts(?:\s*(?:[-–—]\s*)?Total)?):?$/iu;
const SOV_DUPLICATE_CUMULATIVE_TOTAL_RE = /^Cumulative(?:\s*(?:[-–—]\s*)?Total)?(?:\s+Votes)?:?$/iu;
const SOV_COUNT_OR_PCT_CELL_RE = /^(?:\d{1,3}(?:,\d{3})*|\d+|\d{1,3}(?:\.\d+)?%|-|—|\*)$/u;
const SOV_PROTECTED_CONTEST_LINE_RE =
  /\b(?:vote\s+for|elect\s+(?:up\s+to\s+)?\d+|choose\s+(?:up\s+to\s+)?\d+|board\s+member|school\s+(?:board|district)|trustee|commissioner|council|mayor|supervisor|clerk|treasurer|assessor|sheriff|prosecut|drain|township|village|city\s+of|cumulative\s+results|official\s+results|precincts\s+reporting|registered\s+voters|run\s+time|run\s+date|page\s+\d+)\b/iu;
const SOV_MODE_OR_LABEL_COL_RE =
  /^(?:choice|candidate|party|votes?|vote\s*%|election\s+day|absentee(?:\s+voting|\s*\/\s*mail)?|av(?:\s+counting)?|avcb|early(?:\s+voting|\s+vote)?|mail(?:-in)?|provisional|in-person|advance|polls|ballot\s+drop\s+box|total\s+votes)$/iu;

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

function joinRowGlyphs(items: readonly PdfGlyph[]): string {
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let text = '';
  let prevEndX: number | null = null;
  let prevText = '';
  for (const item of sorted) {
    if (text === '') {
      text = item.text;
    } else {
      const gap = prevEndX === null ? Number.POSITIVE_INFINITY : item.x - prevEndX;
      const numericContinuation =
        gap <= 0.75 && /[0-9,.%]$/u.test(prevText) && /^[0-9,.%]/u.test(item.text);
      const ligatureContinuation =
        gap <= 0.75 && prevText === 'O' && /^fficial\b/iu.test(item.text);
      text += numericContinuation || ligatureContinuation ? item.text : ` ${item.text}`;
    }
    prevEndX = item.width > 0 ? item.x + item.width : null;
    prevText = item.text;
  }
  return text.replace(/\s+/gu, ' ').trim();
}

function isCandidateHeaderRowCells(cells: readonly { readonly text: string }[]): boolean {
  if (cells.length < 2 || !SOV_FIRST_COL_HEADER_RE.test(cells[0]?.text ?? '')) return false;
  const rest = cells
    .slice(1)
    .map((c) => c.text.trim())
    .filter((t) => t !== '');
  if (rest.length === 0) return false;
  // Never treat a summary/cumulative voting-mode header (e.g. "County  Election Day  Absentee  Total")
  // or a Choice/Candidate header as a Statement of Votes Cast candidate-column table!
  const hasModeOrChoiceLabel = rest.some((t) =>
    /^(?:choice|candidate|election\s+day|absentee(?:\s+voting)?|av\s+counting|early\s+voting)$/iu.test(
      t,
    ),
  );
  if (hasModeOrChoiceLabel) return false;
  return rest.some(
    (t) =>
      !SOV_MODE_OR_LABEL_COL_RE.test(t) &&
      !SOV_STAT_COL_RE.test(t) &&
      !SOV_PCT_COL_RE.test(t) &&
      !SOV_ROW_TOTAL_COL_RE.test(t) &&
      !SOV_COUNT_OR_PCT_CELL_RE.test(t),
  );
}

function formatGlyphRowsWithSovColumns(
  rows: readonly { readonly y: number; readonly items: readonly PdfGlyph[] }[],
): readonly string[] {
  // Check whether this page bucket contains a Dominion Statement of Votes Cast table
  // (a Precinct/Jurisdiction header row and a Total row with >= 2 spatially separated numeric cells).
  const segmented = rows.map((row) => mergeAdjacentRowGlyphs(row.items, 10));
  const hasSovHeaderRow = segmented.some((cells) => isCandidateHeaderRowCells(cells));
  const hasSovTotalRow = segmented.some(
    (cells) =>
      cells.length >= 3 &&
      SOV_TOTAL_ROW_LABEL_RE.test(cells[0]?.text ?? '') &&
      cells.slice(1).filter((c) => SOV_COUNT_OR_PCT_CELL_RE.test(c.text)).length >= 2,
  );
  if (!hasSovHeaderRow || !hasSovTotalRow) {
    return rows.map((row) => joinRowGlyphs(row.items)).filter((line) => line !== '');
  }

  // Reconstruct Dominion SOVC blocks using numeric column x-anchors so multi-line wrapped
  // candidate names in table headers align accurately with their vote columns.
  const out: string[] = [];
  let idx = 0;
  while (idx < rows.length) {
    const rowCells = segmented[idx] ?? [];
    if (isCandidateHeaderRowCells(rowCells)) {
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
        // glyphs sit strictly in the numeric columns (e.g. first name on row above last name)
        // and never swallow a contest heading or page header.
        let headerStartIdx = idx;
        for (let up = 1; up <= 2 && idx - up >= 0; up += 1) {
          const prevCells = segmented[idx - up] ?? [];
          const prevJoined = prevCells.map((c) => c.text).join(' ');
          if (
            prevCells.length >= 2 &&
            !SOV_PROTECTED_CONTEST_LINE_RE.test(prevJoined) &&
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

        // Also absorb at most 2 wrapped continuation header lines directly below the Precinct row
        // before the first numeric precinct row starts, never swallowing a contest title.
        let headerEndIdx = idx;
        while (headerEndIdx + 1 < totalIdx && headerEndIdx - idx < 2) {
          const nextCells = segmented[headerEndIdx + 1] ?? [];
          const nextJoined = nextCells.map((c) => c.text).join(' ');
          if (SOV_PROTECTED_CONTEST_LINE_RE.test(nextJoined)) break;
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
  /\b(?:official\s+(?:results?|summary|canvass|final|certified|statement|abstract|election\s+results?)|certified\s+(?:official|final|canvass|results?|statement|abstract|election)|final\s+official|official\s+final)\b/iu;
const POST_CANVASS_OVERRIDE =
  /\b(?:official\s+canvass|certified\s+(?:official|final|canvass|results?)|official\s+final\s+results?|final\s+certified|official\s+certified)\b/iu;

/**
 * Evaluates whether a canvass PDF's header/text passes the election-night guard.
 * Rejects `UNOFFICIAL`, `PRELIMINARY`, and `ELECTION NIGHT` reports unless explicitly marked
 * certified/official post-canvass (and never accepts any document labeled `UNOFFICIAL` or
 * `PRELIMINARY`).
 */
export function evaluateCanvassCertification(
  text: string,
  options?: {
    readonly requireExplicitCertification?: boolean | undefined;
    readonly allowUnofficialForSecondProof?: boolean | undefined;
  },
): CanvassCertificationCheck {
  // Normalize PDF ligature splits such as "O fficial Results" produced when fi/ffi glyphs separate.
  const sample = text.slice(0, 6000).replace(/\bO\s+fficial\b/giu, 'Official');
  const hasUnofficial = UNOFFICIAL_BANNER.test(sample);
  const hasPreliminary = PRELIMINARY_BANNER.test(sample);
  const hasElectionNight = ELECTION_NIGHT_BANNER.test(sample);
  const hasExplicitCertified = EXPLICIT_CERTIFIED_BANNER.test(sample);
  const hasPostCanvassOverride =
    POST_CANVASS_OVERRIDE.test(sample) ||
    (/\bofficial\s+results\b/iu.test(sample) && /\bcumulative\s+results\s+report\b/iu.test(sample));

  if (hasUnofficial || hasPreliminary || (hasElectionNight && !hasPostCanvassOverride)) {
    if (options?.allowUnofficialForSecondProof === true) {
      return {
        accepted: true,
        certified: false,
        reason: 'unofficial_requires_second_proof',
      };
    }
    if (hasUnofficial) {
      return { accepted: false, certified: false, reason: 'rejected_unofficial' };
    }
    if (hasPreliminary) {
      return { accepted: false, certified: false, reason: 'rejected_preliminary' };
    }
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
const SHORT_TERM_RE = /\b(?:short\s+term|2[- ]?year\s+term|two[- ]?year\s+term)\b/iu;
const SPECIAL_RE = /\b(?:special(?:\s+election)?|recall)\b/iu;

/** Extracts unexpired, short-term, and special-election flags from a contest title. */
export function extractContestFlags(title: string): CanvassContestFlags {
  return {
    unexpired: UNEXPIRED_RE.test(title),
    shortTerm: SHORT_TERM_RE.test(title),
    special: SPECIAL_RE.test(title),
  };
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
  CONSTITUTION: 'CON',
  'CONSTITUTION PARTY': 'CON',
});

/** Normalizes a party token into CitizenRun's canonical short code (`REP`, `DEM`, `LIB`, `IND`, `NP`, etc.). */
export function normalizePartyCode(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.replace(/[().]/gu, '').replace(/\s+/gu, ' ').trim().toUpperCase();
  if (cleaned === '') return null;
  return PARTY_CANONICAL[cleaned] ?? null;
}

const PREFIX_PARTY_RE = /^(?<party>REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|UNA)\s+(?<rest>.+)$/u;
const PAREN_PARTY_RE =
  /^(?<rest>.+?)\s*\((?<party>REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|UNA|Republican|Democratic|Democrat|Libertarian|Independent|Non-?Partisan|Green|Constitution)\)$/iu;
const TRAILING_PARTY_RE =
  /^(?<rest>.+?)\s+(?<party>REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|UNA|Republican|Democratic|Libertarian|Independent|Non-?Partisan)$/iu;

function extractCandidateParty(rawLabel: string): {
  readonly name: string;
  readonly partyText: string | null;
} {
  const trimmed = rawLabel.replace(/\s+/gu, ' ').trim();
  const prefix = PREFIX_PARTY_RE.exec(trimmed);
  if (prefix?.groups?.['party'] !== undefined && prefix.groups['rest'] !== undefined) {
    const party = normalizePartyCode(prefix.groups['party']);
    if (party !== null) {
      return { name: prefix.groups['rest'].trim(), partyText: party };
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
  /^(?:Summary\s+Results\s+Report(?:\s+.*)?|Cumulative\s+Results(?:\s+Report)?(?:\s+(?:Election\s+Night|Run\s+Time|Run\s+Date|Official|[-–—]).*)?|Election\s+Summary(?:\s+Report)?(?:\s*[-–—].*)?|Statement\s+of\s+Votes\s+Cast(?:\s*[-–—].*)?|Official\s+(?:Results|Summary|Canvass|Final|Election\s+Results)(?:\s*[-–—].*)?|Certified\s+(?:Official|Final|Canvass|Results)(?:\s*[-–—].*)?|Final\s+Official(?:\s*[-–—].*)?|Page\s+\d+(?:\s+of\s+\d+)?|Run\s+Time(?:\s+.*)?|Run\s+Date(?:\s+.*)?|Last\s+Updated:.*|Report\s+generated.*|Printed\s+on.*|Canvass\s+Date.*|Registered\s+Voters(?:\s+.*)?|Ballots\s+Cast(?:\s+.*)?|Voter\s+Turnout(?:\s+.*)?|Turnout(?:\s+.*)?|Precincts\s+Reporting(?:\s+.*)?|Precincts\s+Reported(?:\s+.*)?|Precincts\s+Counted(?:\s+.*)?|Times\s+Cast(?:\s+.*)?|Times\s+Counted(?:\s+.*)?|Times\s+Blanked(?:\s+.*)?|Number\s+of\s+Precincts(?:\s+.*)?|Total\s+Ballots(?:\s+.*)?|Total\s+Number\s+of\s+Voters(?:\s+.*)?|Electionware(?:\s+.*)?|Dominion\s+Voting.*|Hart\s+InterCivic.*|Verity\b.*|Statistics\b.*|STATISTICS\b.*|[A-Z]{2}\s+[A-Za-z .'-]+\s+\d{6}\s+(?:General|Primary|Special)\s+Election\S*|(?:20\d{2}\s+)?(?:General|Primary|Special)\s+Election\s+\d+\s+Last\s+Updated:.*|[A-Za-z .'-]+\s+County\s+20\d{2}\s+(?:General|Primary|Special)\s+Election.*Summary\s+Results\s+Report)$/iu;

const LEADING_PAGE_FURNITURE_RE =
  /^(?:(?:Page\s+\d+(?:\s+of\s+\d+)?|Run\s+Time\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?|Run\s+Date\s+\d{1,2}\/\d{1,2}\/\d{2,4}|Cumulative\s+Results(?:\s+Report)?|Official\s+(?:Canvassed\s+)?Results|Certified\s+(?:Official\s+)?Results)\s+)+/iu;

const TRAILING_PAGE_FURNITURE_RE =
  /(?:\s+(?:Page\s+\d+(?:\s+of\s+\d+)?|Official\s+(?:Canvassed\s+)?Results|Cumulative\s+Results(?:\s+Report)?))+$/iu;

const TURNOUT_RATIO_LINE_RE =
  /^[\d,]+\s+of\s+[\d,]+(?:\s*=\s*\d{1,3}(?:\.\d+)?%|\s*\(\d{1,3}(?:\.\d+)?%\))?$/iu;

const COUNTY_LOCATION_HEADER_RE =
  /^[A-Z][A-Za-z .'-]+\s+(?:County|Parish|Borough),\s+[A-Z][A-Za-z .]+$/u;

const HEADING_TRAILING_NUMBER_RE =
  /\b(?:District|Dist\.?|Subdistrict|Subdist\.?|Sub-?Dist\.?|Ward|Precinct|Pct\.?|Division|Div\.?|Position|Pos\.?|Seat|Zone|Area|Unit|Circuit|Judicial|School\s+District|SD|ESU|NRD|PPD|No\.?|#|Term|Year|Class|Group|Place|Office|Section|Court|Trustee\s+Area|Board\s+Member)\s+\d{1,4}$/iu;

const DATE_LINE_RE =
  /^(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}|\d{1,2}\/\d{1,2}\/(?:19|20)\d{2})$/iu;

const ELECTION_HEADER_LINE_RE =
  /^(?:(?:20\d{2}\s+)?(?:General|Primary|Special|Municipal|Consolidated|Runoff)\s+Election(?:\s+(?:20\d{2}|Results|Summary|Canvass|Abstract))?(?:\s*[-–—]\s*(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*\d{4})?|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2}\s+(?:General|Primary|Special|Municipal|Consolidated|Runoff)\s+Election.*|(?:Unofficial|Official|Certified)\s+(?:(?:20\d{2}\s+)?(?:General|Primary|Special|Municipal|Consolidated)\s+)?Election.*)$/iu;

const COLUMN_HEADER_TOKEN_PAT =
  '(?:TOTAL\\s+VOTES|Total\\s+Votes|TOTAL|Total|VOTE\\s*%|Vote\\s*%|Votes|Pct\\.?|%|Election\\s+Day|Early\\s+Voting|Early\\s+Vote|Early|Absentee\\s+Voting|Absentee(?:\\s*\\/\\s*Mail)?|AV\\s+Counting|AVCB|Mail(?:-In)?|Provisional|In-Person|Advance|Polls)';

const COLUMN_HEADER_RE = new RegExp(
  `^(?:(?:Candidate|Choice)\\s+)?(?:Party\\s+)?(?:${COLUMN_HEADER_TOKEN_PAT}(?:\\s+|$))+$`,
  'iu',
);

const TRAILING_COLUMN_HEADER_RE = new RegExp(
  `\\s+(?:(?:Candidate|Choice)\\s+)?(?:Party\\s+)?(?:${COLUMN_HEADER_TOKEN_PAT}\\s+){1,}(?:${COLUMN_HEADER_TOKEN_PAT})$`,
  'iu',
);

/**
 * Strips trailing voting-mode column headers (e.g. `Election Day AV Counting Early Voting Total`)
 * that some canvass PDF layouts print on the same line or directly below a contest heading.
 */
export function stripTrailingVotingModeHeaders(title: string): string {
  return title.replace(TRAILING_COLUMN_HEADER_RE, '').replace(/\s+/gu, ' ').trim();
}

const TOTAL_VOTES_LABEL_RE =
  /^(?:Total\s+Votes\s+Cast|Total\s+Votes|Cast\s+Votes|County\s*(?:[-–—]\s*)?Total|Total)$/iu;
const CONTEST_TOTALS_LABEL_RE = /^Contest\s+Totals?$/iu;
const OVERVOTES_LABEL_RE = /^Over\s*votes?:?$/iu;
const UNDERVOTES_LABEL_RE = /^Under\s*votes?:?$/iu;
const WRITEIN_TOTALS_LABEL_RE =
  /^(?:Write-?In\s+Totals?|Total\s+Write-?Ins?|Write-?Ins?|Write-?In\s+Votes|Scattered|Scattering|All\s+Others)$/iu;
const UNRESOLVED_WRITEIN_LABEL_RE =
  /^(?:Not\s+Assigned|Unresolved\s+Write-?In(?:s)?|Write-?In\s*\(Unqualified\)|Write-?In\s*\(Miscellaneous\)|Miscellaneous\s*\(Write-?In\))$/iu;
const NAMED_WRITEIN_RE =
  /^(?:Write-?In\s*[:–—-]\s*(?<nameA>.+)|(?<nameB>.+?)\s*\(Write-?In\)|W\/I\s*[:–—-]?\s*(?<nameC>.+)|(?<nameD>.+?)\s+Write-?In|Write-?In\s+(?<nameE>[A-Z].+))$/iu;
const NO_CANDIDATE_LABEL_RE =
  /^(?:(?:REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|UNA|Republican|Democratic)\s+)?(?:no\s+candidate(?:\s+filed)?|no\s+candidates?(?:\s+filed)?|none\s+filed)(?:\s*\((?:REP|DEM|LIB|IND|NP|Republican|Democratic)\))?$/iu;

/** True when a ballot row represents an explicit "No Candidate" placeholder (never a person). */
export function isNoCandidatePlaceholder(label: string): boolean {
  const cleaned = label.replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return false;
  return NO_CANDIDATE_LABEL_RE.test(cleaned);
}
const SKIP_NON_CANDIDATE_LABEL_RE =
  /^(?:Blank(?:s|\s+Votes|\s+Ballots)?|Blank\/Void|Spoiled|Void(?:s)?|No\s+Candidate(?:\s+Filed)?|None\s+of\s+These\s+Candidates|Times\s+Cast|Times\s+Counted|Ballots\s+Cast|Registered\s+Voters|Residual\s+Votes|Unassigned|Cumulative(?:\s*(?:[-–—]\s*)?Total)?)$/iu;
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
    'av counting',
    'avcb',
    'mail',
    'provisional',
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
  /^(?:Precinct|Jurisdiction|District)\b.*\b(?:Reg\.?\s*Voters|Registered\s+Voters|Times\s+Counted|Total\s+Voters|Ballots\s+Cast|Turnout|Total)\b/iu;
const CANDIDATE_COLUMN_HEADER_RE = /^(?:Candidate|Choice)\b/iu;

function tallyWinnerNames(tally: ContestTally): readonly string[] {
  const ranked = [...tally.candidates]
    .filter((c) => c.votes > 0)
    .sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const seats = tally.magnitude !== null && tally.magnitude >= 1 ? tally.magnitude : 1;
  return ranked.slice(0, seats).map((c) => c.name);
}

function contestMergeKey(record: CanvassContestRecord): string {
  return [
    record.tally.contestName.trim().toLowerCase().replace(/\s+/gu, ' '),
    record.tally.partyText ?? '',
    record.flags.unexpired ? 'u' : '',
    record.flags.shortTerm ? 's' : '',
    record.flags.special ? 'x' : '',
  ].join('\u0000');
}

function mergePrecinctContests(
  sourceId: string,
  jurisdictionText: string | null,
  records: readonly CanvassContestRecord[],
): CanvassContestRecord[] {
  const byKey = new Map<string, CanvassContestRecord[]>();
  const order: string[] = [];
  for (const record of records) {
    const key = contestMergeKey(record);
    let group = byKey.get(key);
    if (group === undefined) {
      group = [];
      byKey.set(key, group);
      order.push(key);
    }
    group.push(record);
  }
  const merged: CanvassContestRecord[] = [];
  for (const key of order) {
    const group = byKey.get(key) ?? [];
    const [first] = group;
    if (first === undefined) continue;
    if (group.length === 1) {
      merged.push(first);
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
    const tally = acc.tally(sourceId, jurisdictionText);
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
  readonly candidates: {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[];
  writeInTotalsLine: number;
  unresolvedWriteIn: number;
  overvotes: number;
  undervotes: number;
  sawOverUnder: boolean;
  printedTotalVotes: number | null;
  postTotalSumClosed: boolean;
  contestTotals: number | null;
  modeCheckedRows: number;
  modeMismatchRows: number;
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
  if (SOV_STAT_COL_RE.test(cleaned) || SOV_MODE_OR_LABEL_COL_RE.test(cleaned)) {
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
    namedWi?.groups?.['nameA'] ??
    namedWi?.groups?.['nameB'] ??
    namedWi?.groups?.['nameC'] ??
    namedWi?.groups?.['nameD'] ??
    namedWi?.groups?.['nameE'];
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
  readonly partyText: string | null;
  readonly flags: CanvassContestFlags;
}): string {
  return [
    panel.contestName.trim().toLowerCase().replace(/\s+/gu, ' '),
    panel.partyText ?? '',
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
  const head = rawLines.slice(0, 80).join('\n');
  const isExplicitSummary =
    /\b(?:Cumulative\s+Results|Summary\s+Results\s+Report|Election\s+Summary)\b/iu.test(head) &&
    !/\bStatement\s+of\s+Votes\s+Cast\b/iu.test(head);
  if (isExplicitSummary) return false;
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
  const cleanedTitle = stripTrailingVotingModeHeaders(stripVoteForClause(panel.rawTitle));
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
  const hasDetailRows = dataRows.length > 0;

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

    if (hasDetailRows && printedVal !== null && colSum !== printedVal) {
      sumCheckFailed = true;
    }

    const voteVal = printedVal ?? colSum;
    const effectiveComputed = hasDetailRows ? colSum : voteVal;
    if (col.kind === 'row_total') {
      printedRowTotal = voteVal;
    } else if (col.kind === 'writein_agg') {
      writeInTotal += voteVal;
      computedVotes += effectiveComputed;
    } else if (col.kind === 'named_writein') {
      candidates.push({
        name: col.name,
        partyText: col.partyText,
        votes: voteVal,
        writeIn: true,
      });
      computedVotes += effectiveComputed;
    } else if (col.kind === 'candidate') {
      candidates.push({
        name: col.name,
        partyText: col.partyText,
        votes: voteVal,
        writeIn: false,
      });
      computedVotes += effectiveComputed;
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

    // Skip duplicate Cumulative - Total summary lines in Dominion SOVC (take County - Total only;
    // never add Cumulative - Total to precinct totals or treat it as a new contest heading).
    if (split.delimited && SOV_DUPLICATE_CUMULATIVE_TOTAL_RE.test(split.cells[0] ?? '')) {
      continue;
    }
    if (SOV_DUPLICATE_CUMULATIVE_TOTAL_RE.test(normLine.split(/\s+/u)[0] ?? '')) {
      const parsedCum = parseNumericRow(normLine, 'last', 'dominion');
      if (parsedCum !== null && SOV_DUPLICATE_CUMULATIVE_TOTAL_RE.test(parsedCum.label)) {
        continue;
      }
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
        if (SOV_DUPLICATE_CUMULATIVE_TOTAL_RE.test(rowLabel)) {
          continue;
        }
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
    const magnitude = panels.find((p) => p.magnitude !== null)?.magnitude ?? null;

    if (allCandidates.length === 0 && totalWriteIn === 0) continue;

    if (skipQuestions) {
      const ballotNames = allCandidates.filter((c) => !c.writeIn).map((c) => c.name.toUpperCase());
      if (
        BALLOT_MEASURE_TITLE_RE.test(first.contestName) ||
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

const CONTEST_OVERVIEW_MARKER_RE = /\bContest\s+Overview(?:\s+(?:Data|Report))?\b/iu;
const CONTEST_OVERVIEW_REPORTED_RE = /^(?<place>.+?):\s*(?:EDs|Precincts)\s+reported\s*:/iu;
const CONTEST_OVERVIEW_HEADER_RE =
  /^(?<title>.+?)\s*\(\s*Vote\s+for\s+(?<count>\d{1,2})\s*\)\s*$/iu;
const CONTEST_OVERVIEW_SKIP_RE =
  /^(?:Contest\s+Overview(?:\s+(?:Data|Report))?|(?:Official|O\s+fficial)\s+Results|GE\d+\b.*|General\s+Election\s+20\d{2}|20\d{2}\s+Village|file:\/\/\/.*|https?:\/\/.*|\d+\/\d+|\d+\s+of(?:\s+\d+)?|\d+)$/iu;
const CONTEST_OVERVIEW_META_RE =
  /^(?:Ballots|Times\s+Cast|Undervotes|Overvotes|Double\s+Votes)\s*:/iu;
const CONTEST_OVERVIEW_PARTY_SUBLINE_RE =
  /^[A-Z]{2,5}\s+(?:\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/u;
const CONTEST_OVERVIEW_CAND_PARTY_RE =
  /^(?<name>.+?)\s*\((?<parties>[A-Z0-9, ]+)\)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/u;
const CONTEST_OVERVIEW_CAND_PLAIN_RE =
  /^(?<name>[A-Z][A-Za-zÀ-ÿ.' -]*[a-zÀ-ÿ][A-Za-zÀ-ÿ.' -]*)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/u;
const CONTEST_OVERVIEW_WRITEIN_RE =
  /^Write-?in(?:\s+misc\.?)?\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/iu;
const CONTEST_OVERVIEW_NAMED_WRITEIN_RE =
  /^Write-?in:?\s+(?<name>[A-Z][A-Za-zÀ-ÿ.' -]*[a-zÀ-ÿ][A-Za-zÀ-ÿ.' -]*)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/iu;
const CONTEST_OVERVIEW_TOTAL_RE =
  /^Total\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/iu;
const CONTEST_OVERVIEW_BARE_TOTAL_RE = /^Total$/iu;
const CONTEST_OVERVIEW_BARE_COUNT_RE =
  /^(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?$/u;

const OVERVIEW_PARTY_MAP: Readonly<Record<string, string>> = {
  DEM: 'DEM',
  REP: 'REP',
  CON: 'CON',
  WOR: 'WFP',
  WFP: 'WFP',
  IND: 'IND',
  LIB: 'LIB',
  GRN: 'GRN',
};

function pickOverviewParty(partiesRaw: string): string | null {
  const tokens = partiesRaw
    .split(',')
    .map((t) => t.trim().toUpperCase())
    .filter((t) => t !== '');
  if (tokens.includes('DEM')) return 'DEM';
  if (tokens.includes('REP')) return 'REP';
  for (const tok of tokens) {
    const mapped = OVERVIEW_PARTY_MAP[tok];
    if (mapped !== undefined) return mapped;
  }
  return null;
}

function hasContestOverviewLayout(lines: readonly string[]): boolean {
  const hasMarker = lines.slice(0, 30).some((line) => CONTEST_OVERVIEW_MARKER_RE.test(line));
  if (!hasMarker) return false;
  return (
    lines.some((line) => CONTEST_OVERVIEW_REPORTED_RE.test(line)) &&
    lines.some((line) => CONTEST_OVERVIEW_HEADER_RE.test(line))
  );
}

function parseContestOverviewDocument(
  lines: readonly string[],
  options: {
    readonly sourceId: string;
    readonly jurisdictionText: string | null;
    readonly electionLabel: string | null;
    readonly certification: CanvassCertificationCheck;
    readonly skipQuestions: boolean;
    readonly requirePrintedTotal: boolean;
    readonly holdCityWithoutVoteFor: boolean;
  },
): CountyCanvassParseResult {
  const {
    sourceId,
    jurisdictionText,
    electionLabel,
    certification,
    skipQuestions,
    requirePrintedTotal,
    holdCityWithoutVoteFor,
  } = options;

  type OpenOverview = {
    readonly rawTitle: string;
    readonly magnitude: number;
    place: string | null;
    readonly candidates: {
      readonly name: string;
      readonly partyText: string | null;
      readonly votes: number;
      readonly writeIn: boolean;
    }[];
    writeInTotal: number;
    printedTotalVotes: number | null;
    awaitingTotal: boolean;
  };

  const contests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [];
  let skippedBallotQuestions = 0;
  let open: OpenOverview | null = null;

  const flush = (): void => {
    if (open === null) return;
    const current = open;
    open = null;
    if (current.candidates.length === 0 && current.writeInTotal === 0) return;

    let fullTitle = current.rawTitle;
    if (
      current.place !== null &&
      /^(?:Town|Village|City)\s+of\s+/iu.test(current.place) &&
      !fullTitle.toLowerCase().includes(current.place.toLowerCase())
    ) {
      fullTitle = `${fullTitle} - ${current.place}`;
    }

    const flags = extractContestFlags(fullTitle);
    if (skipQuestions) {
      const ballotNames = current.candidates.map((c) => c.name.toUpperCase());
      if (
        BALLOT_MEASURE_TITLE_RE.test(fullTitle) ||
        /\bproposals?\b/iu.test(fullTitle) ||
        (ballotNames.length > 0 && ballotNames.every((name) => QUESTION_CHOICES.has(name)))
      ) {
        skippedBallotQuestions += 1;
        return;
      }
    }

    const acc = new ContestAccumulator(fullTitle, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    for (const cand of current.candidates) {
      acc.add({
        choice: cand.name,
        namedWriteIn: cand.writeIn ? cand.name : null,
        partyText: cand.partyText,
        votes: cand.votes,
        place: jurisdictionText,
        magnitude: current.magnitude,
      });
    }
    acc.writeInTotal += current.writeInTotal;

    const tally = acc.tally(sourceId, jurisdictionText);
    const computedTotalVotes =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;

    if (current.printedTotalVotes !== null) {
      if (computedTotalVotes === current.printedTotalVotes) {
        contests.push({
          tally,
          flags,
          printedTotalVotes: current.printedTotalVotes,
          computedTotalVotes,
          verification: 'verified',
        });
      } else {
        withheld.push({
          contestName: tally.contestName,
          districtText: tally.districtText,
          partyText: tally.partyText,
          flags,
          printedTotalVotes: current.printedTotalVotes,
          computedTotalVotes,
          delta: computedTotalVotes - current.printedTotalVotes,
          verification: 'withheld_arithmetic_mismatch',
          tally,
        });
      }
    } else if (requirePrintedTotal) {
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
    if (open !== null && open.awaitingTotal) {
      const bareCount = CONTEST_OVERVIEW_BARE_COUNT_RE.exec(line);
      if (bareCount?.groups?.['votes'] !== undefined) {
        open.printedTotalVotes = parseIntCount(bareCount.groups['votes']);
        open.awaitingTotal = false;
        flush();
        continue;
      }
      open.awaitingTotal = false;
    }
    if (CONTEST_OVERVIEW_SKIP_RE.test(line)) continue;
    const headerMatch = CONTEST_OVERVIEW_HEADER_RE.exec(line);
    if (headerMatch?.groups?.['title'] !== undefined && headerMatch.groups['count'] !== undefined) {
      flush();
      const mag = Number(headerMatch.groups['count']);
      if (Number.isSafeInteger(mag) && mag >= 1) {
        open = {
          rawTitle: headerMatch.groups['title'].trim(),
          magnitude: mag,
          place: null,
          candidates: [],
          writeInTotal: 0,
          printedTotalVotes: null,
          awaitingTotal: false,
        };
      }
      continue;
    }
    if (open === null) continue;
    const reported = CONTEST_OVERVIEW_REPORTED_RE.exec(line);
    if (reported?.groups?.['place'] !== undefined) {
      open.place = reported.groups['place'].trim();
      continue;
    }
    if (CONTEST_OVERVIEW_META_RE.test(line)) continue;
    if (CONTEST_OVERVIEW_BARE_TOTAL_RE.test(line)) {
      open.awaitingTotal = true;
      continue;
    }
    const totalMatch = CONTEST_OVERVIEW_TOTAL_RE.exec(line);
    if (totalMatch?.groups?.['votes'] !== undefined) {
      open.printedTotalVotes = parseIntCount(totalMatch.groups['votes']);
      flush();
      continue;
    }
    const writeInMatch = CONTEST_OVERVIEW_WRITEIN_RE.exec(line);
    if (writeInMatch?.groups?.['votes'] !== undefined) {
      open.writeInTotal += parseIntCount(writeInMatch.groups['votes']);
      continue;
    }
    const namedWriteInMatch = CONTEST_OVERVIEW_NAMED_WRITEIN_RE.exec(line);
    if (
      namedWriteInMatch?.groups?.['name'] !== undefined &&
      namedWriteInMatch.groups['votes'] !== undefined
    ) {
      const name = namedWriteInMatch.groups['name'].trim();
      if (name !== '' && !/^misc\.?$/iu.test(name) && !isPageFurnitureName(name)) {
        open.candidates.push({
          name,
          partyText: null,
          votes: parseIntCount(namedWriteInMatch.groups['votes']),
          writeIn: true,
        });
      }
      continue;
    }
    if (CONTEST_OVERVIEW_PARTY_SUBLINE_RE.test(line)) continue;
    const candParty = CONTEST_OVERVIEW_CAND_PARTY_RE.exec(line);
    if (
      candParty?.groups?.['name'] !== undefined &&
      candParty.groups['parties'] !== undefined &&
      candParty.groups['votes'] !== undefined
    ) {
      const name = candParty.groups['name'].trim();
      if (name !== '' && !isPageFurnitureName(name)) {
        open.candidates.push({
          name,
          partyText: pickOverviewParty(candParty.groups['parties']),
          votes: parseIntCount(candParty.groups['votes']),
          writeIn: false,
        });
      }
      continue;
    }
    const candPlain = CONTEST_OVERVIEW_CAND_PLAIN_RE.exec(line);
    if (candPlain?.groups?.['name'] !== undefined && candPlain.groups['votes'] !== undefined) {
      const name = candPlain.groups['name'].trim();
      if (name !== '' && !isPageFurnitureName(name) && !SKIP_NON_CANDIDATE_LABEL_RE.test(name)) {
        open.candidates.push({
          name,
          partyText: null,
          votes: parseIntCount(candPlain.groups['votes']),
          writeIn: false,
        });
      }
    }
  }
  flush();

  const acceptedContests: CanvassContestRecord[] = [];
  for (const record of contests) {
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
    vendor: 'dominion',
    certification,
    electionLabel,
    tallies: sortTallies(acceptedContests.map((c) => c.tally)),
    contests: acceptedContests,
    withheld,
    skippedBallotQuestions,
  };
}

/**
 * Parses extracted lines from an ES&S Electionware, Dominion (summary, Contest Overview, or
 * Statement of Votes Cast table-header layout), or Hart county canvass PDF into CitizenRun
 * `ContestTally` records with arithmetic self-verification, city vote-for holding, and
 * election-night guards.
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
    allowUnofficialForSecondProof: options?.allowUnofficialForSecondProof,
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

  if (hasContestOverviewLayout(lines)) {
    return parseContestOverviewDocument(lines, {
      sourceId,
      jurisdictionText,
      electionLabel,
      certification,
      skipQuestions,
      requirePrintedTotal: options?.requirePrintedTotal === true,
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
  let pendingUndervotes = 0;
  let pendingOvervotes = 0;
  let pendingSawOverUnder = false;
  const state: { open: OpenContest | null } = { open: null };

  const ensureOpen = (): OpenContest | null => {
    if (state.open !== null) return state.open;
    if (pendingHeading.length === 0) return null;
    const rawTitle = pendingHeading.join(' ').replace(/\s+/gu, ' ').trim();
    const titleMagnitude = parseVoteFor(rawTitle);
    state.open = {
      rawTitle,
      magnitude: pendingMagnitude ?? titleMagnitude,
      candidates: [],
      writeInTotalsLine: 0,
      unresolvedWriteIn: 0,
      overvotes: pendingOvervotes,
      undervotes: pendingUndervotes,
      sawOverUnder: pendingSawOverUnder,
      printedTotalVotes: null,
      postTotalSumClosed: false,
      contestTotals: null,
      modeCheckedRows: 0,
      modeMismatchRows: 0,
    };
    pendingHeading = [];
    pendingMagnitude = null;
    pendingUndervotes = 0;
    pendingOvervotes = 0;
    pendingSawOverUnder = false;
    return state.open;
  };

  const recordRowModeVerification = (target: OpenContest, numeric: NumericRow): void => {
    if (numeric.counts.length < 3) return;
    target.modeCheckedRows += 1;
    const first = numeric.counts[0] ?? 0;
    const last = numeric.counts.at(-1) ?? 0;
    const sumAfterFirst = numeric.counts.slice(1).reduce((a, b) => a + b, 0);
    const sumBeforeLast = numeric.counts.slice(0, -1).reduce((a, b) => a + b, 0);
    const verified =
      (totalColPos === 'first' && first === sumAfterFirst) ||
      (totalColPos === 'last' && last === sumBeforeLast) ||
      (totalColPos === 'auto' &&
        ((numeric.totalVote === first && first === sumAfterFirst) ||
          (numeric.totalVote === last && last === sumBeforeLast)));
    if (!verified) {
      target.modeMismatchRows += 1;
    }
  };

  const closeContest = (): void => {
    if (state.open === null) return;
    const current = state.open;
    state.open = null;

    if (
      current.candidates.length === 0 &&
      current.writeInTotalsLine === 0 &&
      current.unresolvedWriteIn === 0
    ) {
      return;
    }

    const cleanedTitle = stripTrailingVotingModeHeaders(stripVoteForClause(current.rawTitle));
    const { contestName, partyText: contestParty } = extractContestPrimaryParty(cleanedTitle);
    const flags = extractContestFlags(current.rawTitle);

    if (skipQuestions) {
      const ballotNames = current.candidates
        .filter((c) => !c.writeIn)
        .map((c) => c.name.toUpperCase());
      if (
        BALLOT_MEASURE_TITLE_RE.test(contestName) ||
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

    const tally = acc.tally(sourceId, jurisdictionText);
    const computedTotalVotes =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;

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
    } else if (current.modeCheckedRows > 0) {
      const expectedChecked =
        current.candidates.length +
        (current.writeInTotalsLine > 0 ? 1 : 0) +
        (current.unresolvedWriteIn > 0 ? 1 : 0);
      if (current.modeMismatchRows > 0) {
        withheld.push({
          contestName: tally.contestName,
          districtText: tally.districtText,
          partyText: tally.partyText,
          flags,
          printedTotalVotes: null,
          computedTotalVotes,
          delta: null,
          verification: 'withheld_arithmetic_mismatch',
          tally,
        });
      } else if (current.modeCheckedRows >= expectedChecked) {
        // Bay-style report with no contest total line: every candidate row verified that
        // Election Day + Absentee + Early === TOTAL.
        contests.push({
          tally,
          flags,
          printedTotalVotes: null,
          computedTotalVotes,
          verification: 'verified',
        });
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

  for (const rawLine of lines) {
    if (
      REPORT_BOILERPLATE_RE.test(rawLine) ||
      DATE_LINE_RE.test(rawLine) ||
      ELECTION_HEADER_LINE_RE.test(rawLine) ||
      COUNTY_LOCATION_HEADER_RE.test(rawLine) ||
      TURNOUT_RATIO_LINE_RE.test(rawLine)
    ) {
      continue;
    }
    const line = rawLine
      .replace(LEADING_PAGE_FURNITURE_RE, '')
      .replace(TRAILING_PAGE_FURNITURE_RE, '')
      .trim();
    if (
      line === '' ||
      REPORT_BOILERPLATE_RE.test(line) ||
      DATE_LINE_RE.test(line) ||
      ELECTION_HEADER_LINE_RE.test(line) ||
      COUNTY_LOCATION_HEADER_RE.test(line) ||
      TURNOUT_RATIO_LINE_RE.test(line)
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
        state.open.magnitude = standaloneVoteFor;
      } else if (state.open !== null && state.open.candidates.length > 0) {
        closeContest();
        pendingMagnitude = standaloneVoteFor;
      } else {
        pendingMagnitude = standaloneVoteFor;
      }
      continue;
    }

    // Colon-prefixed Dominion metadata lines like "Undervotes: 120" / "Overvotes: 5".
    // Never prematurely open `state.open` before candidates exist, so a following subtitle or
    // column-header line on the first contest of a page never discards the pending heading.
    const colonUnder = /^Under\s*votes?\s*:\s*([\d,]+)/iu.exec(line);
    if (colonUnder?.[1] !== undefined) {
      const val = parseIntCount(colonUnder[1]);
      if (state.open !== null) {
        state.open.undervotes += val;
        state.open.sawOverUnder = true;
      } else if (pendingHeading.length > 0) {
        pendingUndervotes += val;
        pendingSawOverUnder = true;
      }
      continue;
    }
    const colonOver = /^Over\s*votes?\s*:\s*([\d,]+)/iu.exec(line);
    if (colonOver?.[1] !== undefined) {
      const val = parseIntCount(colonOver[1]);
      if (state.open !== null) {
        state.open.overvotes += val;
        state.open.sawOverUnder = true;
      } else if (pendingHeading.length > 0) {
        pendingOvervotes += val;
        pendingSawOverUnder = true;
      }
      continue;
    }

    // A contest heading ending in a district/ward/seat number (with no percentage and only one
    // trailing number) must never be misread as a candidate vote row.
    const isLikelyNumberedHeading =
      !PERCENT_TOKEN.test(line.split(/\s+/u).at(-1) ?? '') && HEADING_TRAILING_NUMBER_RE.test(line);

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
          const ballotSum = target.candidates
            .filter((c) => !c.writeIn)
            .reduce((sum, c) => sum + c.votes, 0);
          const namedWiSum = target.candidates
            .filter((c) => c.writeIn)
            .reduce((sum, c) => sum + c.votes, 0);
          const preTotalWi =
            target.writeInTotalsLine > 0
              ? target.writeInTotalsLine
              : namedWiSum + target.unresolvedWriteIn;
          if (ballotSum + preTotalWi === numeric.totalVote) {
            target.postTotalSumClosed = true;
          }
          // Keep `state.open` alive so post-total WRITE-IN breakdown rows or Electionware
          // Overvotes/Undervotes/Contest Totals attach cleanly without inflating the closed sum.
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

      if (isNoCandidatePlaceholder(label) || SKIP_NON_CANDIDATE_LABEL_RE.test(label)) {
        continue;
      }

      const isWriteInTotals = WRITEIN_TOTALS_LABEL_RE.test(label);
      const isUnresolvedWriteIn = UNRESOLVED_WRITEIN_LABEL_RE.test(label);
      const namedWi =
        !isWriteInTotals && !isUnresolvedWriteIn ? NAMED_WRITEIN_RE.exec(label) : null;
      const namedWiRaw =
        namedWi?.groups?.['nameA'] ??
        namedWi?.groups?.['nameB'] ??
        namedWi?.groups?.['nameC'] ??
        namedWi?.groups?.['nameD'] ??
        namedWi?.groups?.['nameE'];
      const isAnyWriteIn = isWriteInTotals || isUnresolvedWriteIn || namedWiRaw !== undefined;

      // A line containing `Vote for N` is always a contest title (never a candidate row).
      const voteForInNumeric = parseVoteFor(line);
      if (voteForInNumeric !== null) {
        if (state.open !== null) {
          closeContest();
        }
        pendingMagnitude = voteForInNumeric;
        pendingHeading.push(line);
        continue;
      }

      // If `open` already closed its printed Total Votes sum, ONLY write-in, overvote, and
      // undervote lines may still attach; any other numeric line (page footer or next contest
      // heading) closes the finished contest cleanly without becoming a candidate.
      if (state.open !== null && state.open.postTotalSumClosed && !isAnyWriteIn) {
        closeContest();
        if (!isPageFurnitureName(label)) {
          pendingHeading.push(line);
        }
        continue;
      }

      // If `open` already received its Total Votes line and a non-write-in row arrives alongside
      // a pending heading, close the finished contest first so the new contest opens cleanly.
      if (
        state.open !== null &&
        state.open.printedTotalVotes !== null &&
        !isAnyWriteIn &&
        pendingHeading.length > 0
      ) {
        closeContest();
      }

      const target = ensureOpen();
      if (target === null) {
        continue;
      }

      if (isWriteInTotals) {
        if (target.postTotalSumClosed) continue;
        target.writeInTotalsLine += numeric.totalVote;
        recordRowModeVerification(target, numeric);
        continue;
      }

      if (isUnresolvedWriteIn) {
        if (target.postTotalSumClosed) continue;
        target.unresolvedWriteIn += numeric.totalVote;
        recordRowModeVerification(target, numeric);
        continue;
      }

      if (namedWiRaw !== undefined) {
        const { name, partyText } = extractCandidateParty(namedWiRaw);
        if (name !== '') {
          if (target.postTotalSumClosed) {
            const existingNamedWi = target.candidates
              .filter((c) => c.writeIn)
              .reduce((sum, c) => sum + c.votes, 0);
            const wiPool =
              target.writeInTotalsLine > 0
                ? target.writeInTotalsLine
                : existingNamedWi + target.unresolvedWriteIn;
            if (existingNamedWi + numeric.totalVote <= wiPool) {
              target.candidates.push({
                name,
                partyText,
                votes: numeric.totalVote,
                writeIn: true,
              });
              if (target.writeInTotalsLine === 0) {
                target.unresolvedWriteIn = Math.max(
                  0,
                  target.unresolvedWriteIn - numeric.totalVote,
                );
              }
            }
            continue;
          }
          target.candidates.push({
            name,
            partyText,
            votes: numeric.totalVote,
            writeIn: true,
          });
          recordRowModeVerification(target, numeric);
        }
        continue;
      }

      const { name, partyText } = extractCandidateParty(label);
      if (name !== '' && !isNoCandidatePlaceholder(name) && !isPageFurnitureName(name)) {
        target.candidates.push({
          name,
          partyText,
          votes: numeric.totalVote,
          writeIn: false,
        });
        recordRowModeVerification(target, numeric);
      }
      continue;
    }

    // Non-numeric line: closes any already-populated contest and starts/extends a contest heading.
    if (state.open !== null) {
      closeContest();
    }
    const inlineVoteFor = parseVoteFor(line);
    if (inlineVoteFor !== null) {
      pendingMagnitude = inlineVoteFor;
    }
    pendingHeading.push(line);
  }

  closeContest();

  const mergedContests = mergePrecinctContests(sourceId, jurisdictionText, contests);
  const isPrecinctMatrixSovc =
    hasSovcHeader && (!sawCandidateColumnHeader || sawPrecinctMatrixHeader);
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
    rotatedPages: options?.rotatedPages,
  });
  return parseCountyCanvassLines(lines, options);
}

// --- Additional Scan & Canvass Layouts (GEMS, EL52 Numbered Key, One-Contest-Per-Page SOVC) ------

const EL52_KEY_LINE_RE = /^0?(\d{1,2})\s*=\s*(.+)$/u;
const EL52_TOTAL_ROW_RE = /^(?:TOTAL|TOTALS|COUNTY\s+TOTAL|GRAND\s+TOTAL)\b(.*)$/iu;
const EL52_PAGE_HEADER_RE =
  /^(?:RUN\s+DATE|RUN\s+TIME|REPORT-EL52|PAGE\s+\d+|PRECINCT|VOTES\s+PERCENT|CONSOLIDATED\s+ELECTION|OFFICIAL|UNOFFICIAL|ELECTION\s+NIGHT|LAWRENCE\s+COUNTY)/iu;

/**
 * Parses an EL52 numbered-key canvass layout (one contest per page, `01 = Candidate Name` key
 * rows followed by precinct rows and a `TOTAL` column-sum row, as printed by Lawrence County).
 * Any `"No Candidate"` key lines are never emitted as people; contests whose keys are all
 * `"No Candidate"` are recorded in `vacantContests`.
 */
export function parseEl52NumberedCanvassLines(
  rawLines: readonly string[],
  options?: CanvassParseOptions,
): CountyCanvassParseResult {
  const sourceId = options?.sourceId ?? DEFAULT_SOURCE;
  const lines = rawLines
    .map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');
  if (lines.length === 0) {
    throw new ResultsFormatError(sourceId, 'the EL52 canvass contains no extractable text');
  }
  const certification = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: options?.requireExplicitCertification,
    allowUnofficialForSecondProof: options?.allowUnofficialForSecondProof,
  });
  if (!certification.accepted) {
    throw new ResultsFormatError(
      sourceId,
      `EL52 canvass rejected by election-night guard: ${certification.reason}`,
    );
  }
  const electionLabel = options?.electionLabel ?? detectElectionLabel(lines);
  const jurisdictionText = options?.jurisdictionText ?? null;
  const skipQuestions = options?.skipBallotQuestions !== false;

  const contests: CanvassContestRecord[] = [];
  const vacantContests: string[] = [];
  let skippedBallotQuestions = 0;

  let currentHeading: string[] = [];
  let currentVoteFor: number | null = null;
  let keyEntries: { readonly num: number; readonly rawLabel: string }[] = [];
  let sawNoCandidate = false;
  let inTable = false;

  const flushContest = (totalCounts: readonly number[] | null): void => {
    const rawTitle = currentHeading.join(' ').replace(/\s+/gu, ' ').trim();
    const cleanedTitle = stripVoteForClause(rawTitle);
    const { contestName, partyText: contestParty } = extractContestPrimaryParty(cleanedTitle);
    const flags = extractContestFlags(rawTitle);
    const magnitude = currentVoteFor ?? parseVoteFor(rawTitle);

    const usableKeys = keyEntries.filter(
      (k) =>
        !isNoCandidatePlaceholder(k.rawLabel) &&
        !SKIP_NON_CANDIDATE_LABEL_RE.test(k.rawLabel) &&
        !WRITEIN_TOTALS_LABEL_RE.test(k.rawLabel) &&
        !isPageFurnitureName(k.rawLabel),
    );
    const allNoCandidate =
      contestName !== '' &&
      usableKeys.length === 0 &&
      (sawNoCandidate || keyEntries.some((k) => isNoCandidatePlaceholder(k.rawLabel)));

    if (allNoCandidate) {
      vacantContests.push(contestName);
    } else if (contestName !== '' && usableKeys.length > 0 && totalCounts !== null) {
      const ballotNames = usableKeys.map((k) =>
        extractCandidateParty(k.rawLabel).name.toUpperCase(),
      );
      if (
        skipQuestions &&
        (BALLOT_MEASURE_TITLE_RE.test(contestName) ||
          ballotNames.every((name) => QUESTION_CHOICES.has(name)))
      ) {
        skippedBallotQuestions += 1;
      } else {
        const acc = new ContestAccumulator(contestName, {
          districtText: null,
          partyText: contestParty,
          electionLabel,
        });
        // Map each numbered key `01..NN` to its corresponding column in the TOTAL row.
        for (let idx = 0; idx < keyEntries.length; idx += 1) {
          const entry = keyEntries[idx];
          if (entry === undefined) continue;
          const votes = totalCounts[idx] ?? 0;
          if (WRITEIN_TOTALS_LABEL_RE.test(entry.rawLabel)) {
            acc.writeInTotal += votes;
            continue;
          }
          if (
            isNoCandidatePlaceholder(entry.rawLabel) ||
            SKIP_NON_CANDIDATE_LABEL_RE.test(entry.rawLabel)
          ) {
            continue;
          }
          const { name, partyText } = extractCandidateParty(entry.rawLabel);
          if (name === '' || isNoCandidatePlaceholder(name) || isPageFurnitureName(name)) continue;
          acc.add({
            choice: name,
            namedWriteIn: null,
            partyText,
            votes,
            place: jurisdictionText,
            magnitude,
          });
        }
        const tally = acc.tally(sourceId, jurisdictionText);
        if (tally.candidates.length > 0 || tally.writeInTotal > 0) {
          const computed =
            tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
          contests.push({
            tally,
            flags,
            printedTotalVotes: computed,
            computedTotalVotes: computed,
            verification: 'verified',
          });
        }
      }
    }

    currentHeading = [];
    currentVoteFor = null;
    keyEntries = [];
    sawNoCandidate = false;
    inTable = false;
  };

  for (const line of lines) {
    if (
      EL52_PAGE_HEADER_RE.test(line) ||
      DATE_LINE_RE.test(line) ||
      ELECTION_HEADER_LINE_RE.test(line) ||
      COUNTY_LOCATION_HEADER_RE.test(line) ||
      /^(?:\d{2}\s+){2,}/u.test(line)
    ) {
      continue;
    }

    const keyMatch = EL52_KEY_LINE_RE.exec(line);
    if (keyMatch?.[1] !== undefined && keyMatch[2] !== undefined) {
      if (inTable) {
        flushContest(null);
      }
      const label = keyMatch[2].trim();
      if (isNoCandidatePlaceholder(label)) {
        sawNoCandidate = true;
      }
      keyEntries.push({ num: Number(keyMatch[1]), rawLabel: label });
      continue;
    }

    const totalMatch = EL52_TOTAL_ROW_RE.exec(line);
    if (totalMatch !== null && keyEntries.length > 0) {
      const nums = (totalMatch[1] ?? '')
        .split(/\s+/u)
        .filter((tok) => VOTE_INT_TOKEN.test(tok))
        .map(parseIntCount);
      flushContest(nums);
      continue;
    }

    // Ignore precinct data lines once numbered keys have been seen.
    if (keyEntries.length > 0) {
      const trailingNums = line.split(/\s+/u).filter((tok) => VOTE_INT_TOKEN.test(tok));
      if (trailingNums.length >= keyEntries.length) {
        inTable = true;
        continue;
      }
      if (inTable) {
        flushContest(null);
      }
    }

    const vf = parseVoteFor(line);
    if (vf !== null && stripVoteForClause(line) === '') {
      currentVoteFor = vf;
      continue;
    }
    if (vf !== null) {
      currentVoteFor = vf;
    }
    if (isNoCandidatePlaceholder(line)) {
      sawNoCandidate = true;
      continue;
    }
    currentHeading.push(line);
  }

  if (keyEntries.length > 0 || sawNoCandidate) {
    flushContest(null);
  }

  return {
    vendor: 'el52',
    certification,
    electionLabel,
    tallies: sortTallies(contests.map((c) => c.tally)),
    contests,
    withheld: [],
    skippedBallotQuestions,
    ...(vacantContests.length > 0 ? { vacantContests } : {}),
  };
}

/**
 * Parses a GEMS Election Summary Report one-column layout (Saline County): contest heading,
 * `Vote For N`, candidate rows with vote counts & percentages, and optional `Total` line.
 * Tracks contests with only `"No Candidate"` entries in `vacantContests`.
 */
export function parseGemsSummaryLines(
  rawLines: readonly string[],
  options?: CanvassParseOptions,
): CountyCanvassParseResult {
  const sourceId = options?.sourceId ?? DEFAULT_SOURCE;
  const lines = rawLines
    .map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');
  if (lines.length === 0) {
    throw new ResultsFormatError(sourceId, 'the GEMS summary contains no extractable text');
  }
  const certification = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: options?.requireExplicitCertification,
    allowUnofficialForSecondProof: options?.allowUnofficialForSecondProof,
  });
  if (!certification.accepted) {
    throw new ResultsFormatError(
      sourceId,
      `GEMS summary rejected by election-night guard: ${certification.reason}`,
    );
  }

  const normalized = lines.filter(
    (l) =>
      !/^(?:Num\.\s*Report\s+Precinct|Number\s+of\s+Precincts|Precincts\s+Reporting|Times\s+Counted|Total\s+Votes|Registered\s+Voters|Date:|Time:|Page:)/iu.test(
        l,
      ) && !/^[-_=]{4,}$/u.test(l),
  );
  const parsed = parseCountyCanvassLines(normalized, {
    ...options,
    sourceId,
  });
  return {
    ...parsed,
    vendor: 'gems',
  };
}

/**
 * Parses a one-contest-per-page Statement of Votes Cast scan (Crawford County signed canvass of
 * April 16, 2025): each page holds one contest heading, candidate column headers or candidate
 * lines, precinct counts, and a column totals row. When both/all party slots print `"No Candidate"`,
 * no person is ever created and the contest is recorded in `vacantContests`.
 */
export function parseCrawfordOneContestPerPageLines(
  rawLines: readonly string[],
  options?: CanvassParseOptions,
): CountyCanvassParseResult {
  const sourceId = options?.sourceId ?? DEFAULT_SOURCE;
  const lines = rawLines
    .map((l) => cleanCell(l).replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');
  if (lines.length === 0) {
    throw new ResultsFormatError(sourceId, 'the Crawford canvass contains no extractable text');
  }
  const certification = evaluateCanvassCertification(lines.join('\n'), {
    requireExplicitCertification: options?.requireExplicitCertification,
    allowUnofficialForSecondProof: options?.allowUnofficialForSecondProof,
  });
  if (!certification.accepted) {
    throw new ResultsFormatError(
      sourceId,
      `Crawford canvass rejected by election-night guard: ${certification.reason}`,
    );
  }

  const vacantContests: string[] = [];
  // Detect any contest blocks whose only candidate slots are "No Candidate" (for both parties).
  let headingBuf: string[] = [];
  let sawRealCandidate = false;
  let sawNoCandidate = false;
  const flushVacantCheck = (): void => {
    const title = stripVoteForClause(headingBuf.join(' ').replace(/\s+/gu, ' ').trim());
    if (title !== '' && sawNoCandidate && !sawRealCandidate) {
      vacantContests.push(title);
    }
    headingBuf = [];
    sawRealCandidate = false;
    sawNoCandidate = false;
  };

  for (const rawLine of rawLines) {
    const line = cleanCell(rawLine).replace(/\s+/gu, ' ').trim();
    if (line === '') continue;
    if (
      REPORT_BOILERPLATE_RE.test(line) ||
      DATE_LINE_RE.test(line) ||
      ELECTION_HEADER_LINE_RE.test(line) ||
      COUNTY_LOCATION_HEADER_RE.test(line) ||
      isContestMetadataLine(line) ||
      COLUMN_HEADER_RE.test(line)
    ) {
      continue;
    }
    const standaloneVf = parseVoteFor(line);
    if (standaloneVf !== null && stripVoteForClause(line) === '') {
      continue;
    }
    const split = splitSovRow(rawLine);
    if (split.delimited && SOV_FIRST_COL_HEADER_RE.test(split.cells[0] ?? '')) {
      const candidateCols = split.cells
        .slice(1)
        .filter(
          (c) =>
            c !== '' &&
            !SOV_STAT_COL_RE.test(c) &&
            !SOV_ROW_TOTAL_COL_RE.test(c) &&
            !SOV_PCT_COL_RE.test(c),
        );
      if (candidateCols.length > 0 && candidateCols.every((c) => isNoCandidatePlaceholder(c))) {
        sawNoCandidate = true;
      } else if (
        candidateCols.some((c) => !isNoCandidatePlaceholder(c) && !WRITEIN_TOTALS_LABEL_RE.test(c))
      ) {
        sawRealCandidate = true;
      }
      continue;
    }
    if (split.delimited && SOV_TOTAL_ROW_LABEL_RE.test(split.cells[0] ?? '')) {
      flushVacantCheck();
      continue;
    }
    const numRow = parseNumericRow(line, 'last', 'dominion');
    if (numRow !== null) {
      if (TOTAL_VOTES_LABEL_RE.test(numRow.label) || CONTEST_TOTALS_LABEL_RE.test(numRow.label)) {
        flushVacantCheck();
      } else if (isNoCandidatePlaceholder(numRow.label)) {
        sawNoCandidate = true;
      } else if (
        !SKIP_NON_CANDIDATE_LABEL_RE.test(numRow.label) &&
        !WRITEIN_TOTALS_LABEL_RE.test(numRow.label) &&
        !OVERVOTES_LABEL_RE.test(numRow.label) &&
        !UNDERVOTES_LABEL_RE.test(numRow.label)
      ) {
        sawRealCandidate = true;
      }
      continue;
    }
    if (isNoCandidatePlaceholder(line)) {
      sawNoCandidate = true;
      continue;
    }
    if (sawRealCandidate || sawNoCandidate) {
      flushVacantCheck();
    }
    headingBuf.push(line);
  }
  flushVacantCheck();

  const parsed = parseCountyCanvassLines(rawLines, {
    ...options,
    sourceId,
  });
  return {
    ...parsed,
    vendor: 'crawford_sovc',
    ...(vacantContests.length > 0 ? { vacantContests } : {}),
  };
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
