// Two-pass OCR reader for scanned Nebraska county election result PDFs (`ne-county-ocr`).
//
// Pipeline:
// 1. Render each PDF page to a 300 DPI PNG via `pdftoppm` (throwing `OcrToolUnavailableError`
//    explicitly if `pdftoppm` or `tesseract` is missing on PATH — never silently returning null).
// 2. Detect and correct sideways/rotated pages (90 / 180 / 270 degrees) via Tesseract OSD
//    (`--psm 0`) and `sharp` image rotation before text extraction.
// 3. OCR each upright page twice:
//    - Pass 1: whole page (`tesseract --psm 6`)
//    - Pass 2: five overlapping horizontal strips cropped with `sharp` (`tesseract --psm 6`)
// 4. Reject any file whose printed page header carries `UNOFFICIAL` / `PRELIMINARY` / `DRAFT`
//    (even when the filename says `official`, as on Banner 2026, Dixon 2024, and Keya Paha 2024).
// 5. Accept a parsed contest ONLY when exact arithmetic proof passes:
//    - `sum(candidate votes) + write-ins + overvotes + undervotes === Contest Totals` (or
//      `sum(candidate votes) + write-ins === Total Votes Cast` when printed), OR
//    - Every row satisfies `Election Day + Early + Provisional === Row Total` (without contradicting
//      any printed contest total).
// 6. Accept candidate names and tallies ONLY when Pass 1 (whole page) and Pass 2 (5 strips) agree.
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import {
  evaluateCanvassCertification,
  extractContestFlags,
  normalizePartyCode,
  parseVoteFor,
  stripVoteForClause,
} from './county-canvass-pdf.ts';
import type {
  CanvassCertificationCheck,
  CanvassContestFlags,
  CanvassContestRecord,
  WithheldCanvassContest,
} from './county-canvass-pdf.ts';
import { ContestAccumulator, cleanCell, sortTallies } from './read.ts';
import type { ContestTally } from './types.ts';

const execFileAsync = promisify(execFile);

const NE_COUNTY_OCR_SOURCE_ID = 'ne-county-results' as const;
export const NE_OCR_DEFAULT_DPI = 300;
export const NE_OCR_STRIP_COUNT = 5;
export const NE_OCR_STRIP_OVERLAP_RATIO = 0.03;

export type PageRotationDegrees = 0 | 90 | 180 | 270;

export type NeOcrPageReading = {
  readonly pageNumber: number;
  readonly rotationDegrees: PageRotationDegrees;
  readonly wholeLines: readonly string[];
  readonly stripLines: readonly string[];
};

export type NePdfOcrRunner = (rawPdf: Uint8Array) => Promise<readonly NeOcrPageReading[]>;

export type NePdfOcrOptions = {
  /** DPI used by `pdftoppm -png -r <dpi>` (default 300). */
  readonly dpi?: number;
  /** Per-subprocess timeout in milliseconds (default 60_000). */
  readonly timeoutMs?: number;
  /** Number of horizontal strips in Pass 2 (default 5). */
  readonly stripCount?: number;
  /** Optional override for the `pdftoppm` binary path (default `'pdftoppm'`). */
  readonly pdftoppmBin?: string;
  /** Optional override for the `tesseract` binary path (default `'tesseract'`). */
  readonly tesseractBin?: string;
  /** Injectable test hook bypassing subprocess execution for deterministic offline tests. */
  readonly runner?: NePdfOcrRunner;
};

/**
 * Thrown loudly whenever `pdftoppm` or `tesseract` is unavailable on PATH.
 * Scanned Nebraska PDFs must NEVER silently degrade to null when OCR tooling is absent.
 */
export class OcrToolUnavailableError extends Error {
  override readonly name = 'OcrToolUnavailableError';
}

export const NePdfOcrUnavailableError = OcrToolUnavailableError;

function isMissingBinaryError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { readonly code?: unknown }).code === 'ENOENT'
  );
}

/** Parses Tesseract `--psm 0` OSD output and returns the clockwise rotation needed to upright the page. */
export function parseTesseractOsdRotation(osdStdout: string): PageRotationDegrees {
  const rotateMatch = /\bRotate\s*:\s*(0|90|180|270)\b/iu.exec(osdStdout);
  if (rotateMatch?.[1] !== undefined) {
    return Number(rotateMatch[1]) as PageRotationDegrees;
  }
  const orientMatch = /\bOrientation\s+in\s+degrees\s*:\s*(0|90|180|270)\b/iu.exec(osdStdout);
  if (orientMatch?.[1] !== undefined) {
    const deg = Number(orientMatch[1]);
    // Tesseract reports orientation clockwise; rotating by (360 - deg) % 360 uprights it.
    return ((360 - deg) % 360) as PageRotationDegrees;
  }
  return 0;
}

export type StripRegion = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

/**
 * Computes `stripCount` (default 5) vertical strip crop boxes across a page image, adding a small
 * overlap band so text rows crossing a strip boundary are never sliced in half.
 */
export function slicePageIntoStripRegions(
  width: number,
  height: number,
  stripCount: number = NE_OCR_STRIP_COUNT,
  overlapRatio: number = NE_OCR_STRIP_OVERLAP_RATIO,
): readonly StripRegion[] {
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    return [];
  }
  const count = Math.max(1, Math.floor(stripCount));
  const bandHeight = height / count;
  const overlapPx = Math.max(0, Math.round(height * overlapRatio));
  const regions: StripRegion[] = [];
  for (let i = 0; i < count; i += 1) {
    const rawTop = Math.floor(i * bandHeight);
    const rawBottom = i === count - 1 ? height : Math.ceil((i + 1) * bandHeight);
    const top = Math.max(0, rawTop - (i === 0 ? 0 : overlapPx));
    const bottom = Math.min(height, rawBottom + (i === count - 1 ? 0 : overlapPx));
    const regionHeight = Math.max(1, bottom - top);
    regions.push({ left: 0, top, width, height: regionHeight });
  }
  return regions;
}

function splitOcrTextLines(stdout: string): string[] {
  const out: string[] = [];
  for (const raw of stdout.split(/\r?\n/u)) {
    const cleaned = cleanCell(raw).replace(/\s+/gu, ' ').trim();
    if (cleaned !== '') out.push(cleaned);
  }
  return out;
}

/**
 * Concatenates OCR lines from overlapping horizontal strips while deduplicating exact boundary
 * lines repeated across adjacent strips (preserving legitimate repeated lines inside one strip).
 */
export function mergeOverlappingStripLines(strips: readonly (readonly string[])[]): string[] {
  const merged: string[] = [];
  for (const strip of strips) {
    if (strip.length === 0) continue;
    let skip = 0;
    const maxOverlap = Math.min(4, merged.length, strip.length);
    for (let k = maxOverlap; k >= 1; k -= 1) {
      let matches = true;
      for (let j = 0; j < k; j += 1) {
        if (merged[merged.length - k + j] !== strip[j]) {
          matches = false;
          break;
        }
      }
      if (matches) {
        skip = k;
        break;
      }
    }
    for (let i = skip; i < strip.length; i += 1) {
      const line = strip[i];
      if (line !== undefined) merged.push(line);
    }
  }
  return merged;
}

async function runTesseract(
  imagePath: string,
  psm: '0' | '6',
  timeoutMs: number,
  tesseractBin: string,
): Promise<string> {
  try {
    const { stdout } = await execFileAsync(tesseractBin, [imagePath, 'stdout', '--psm', psm], {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    if (isMissingBinaryError(error)) {
      throw new OcrToolUnavailableError('tesseract is not installed on PATH');
    }
    throw error;
  }
}

async function detectAndNormalizePageOrientation(
  pagePath: string,
  uprightPath: string,
  timeoutMs: number,
  tesseractBin: string,
): Promise<PageRotationDegrees> {
  let rotation: PageRotationDegrees = 0;
  try {
    const osdOut = await runTesseract(pagePath, '0', timeoutMs, tesseractBin);
    rotation = parseTesseractOsdRotation(osdOut);
  } catch (error) {
    if (error instanceof OcrToolUnavailableError) throw error;
    // Sparse pages (e.g., cover pages with few characters) can fail OSD; fall back to portrait check.
    rotation = 0;
  }

  if (rotation !== 0) {
    await sharp(pagePath).rotate(rotation).png().toFile(uprightPath);
    return rotation;
  }

  // Fallback for sideways scans where OSD could not detect script: if landscape (width > height * 1.15),
  // test 270 and 90 degrees via lightweight word-count heuristic before settling.
  const meta = await sharp(pagePath).metadata();
  const pageWidth = meta.width;
  const pageHeight = meta.height;
  if (pageWidth > 0 && pageHeight > 0 && pageWidth > pageHeight * 1.15) {
    const uprightText = await runTesseract(pagePath, '6', timeoutMs, tesseractBin).catch(
      (error: unknown) => {
        if (error instanceof OcrToolUnavailableError) throw error;
        return '';
      },
    );
    const score = (text: string): number =>
      (text.match(/\b(?:Vote\s+For|Total|Contest|County|Village|School|Board|Mayor|Township)\b/giu)
        ?.length ?? 0) *
        10 +
      (text.match(/[A-Za-z]{4,}/gu)?.length ?? 0);
    let bestDeg: PageRotationDegrees = 0;
    let bestScore = score(uprightText);
    for (const candidateDeg of [90, 270] as const) {
      const probePath = `${uprightPath}.rot${String(candidateDeg)}.png`;
      await sharp(pagePath).rotate(candidateDeg).png().toFile(probePath);
      const text = await runTesseract(probePath, '6', timeoutMs, tesseractBin).catch(
        (error: unknown) => {
          if (error instanceof OcrToolUnavailableError) throw error;
          return '';
        },
      );
      const candidateScore = score(text);
      if (candidateScore > bestScore + 15) {
        bestScore = candidateScore;
        bestDeg = candidateDeg;
      }
    }
    if (bestDeg !== 0) {
      await sharp(pagePath).rotate(bestDeg).png().toFile(uprightPath);
      return bestDeg;
    }
  }

  await copyFile(pagePath, uprightPath);
  return 0;
}

/**
 * Renders a scanned Nebraska PDF with `pdftoppm`, detects and corrects sideways/rotated pages,
 * and runs two-pass OCR (whole page + 5 horizontal strips) with `tesseract`.
 * Throws `OcrToolUnavailableError` loudly if `pdftoppm` or `tesseract` is missing.
 */
export async function ocrNeCountyPdfPages(
  rawPdf: Uint8Array,
  opts: NePdfOcrOptions = {},
): Promise<readonly NeOcrPageReading[]> {
  if (opts.runner !== undefined) {
    return opts.runner(rawPdf);
  }
  if (rawPdf.length === 0) return [];

  const dpi = opts.dpi ?? NE_OCR_DEFAULT_DPI;
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const stripCount = opts.stripCount ?? NE_OCR_STRIP_COUNT;
  const pdftoppmBin = opts.pdftoppmBin ?? 'pdftoppm';
  const tesseractBin = opts.tesseractBin ?? 'tesseract';
  const dir = await mkdtemp(join(tmpdir(), 'ne-county-ocr-'));
  try {
    const pdfPath = join(dir, 'source.pdf');
    const prefix = join(dir, 'page');
    await writeFile(pdfPath, rawPdf);
    try {
      await execFileAsync(pdftoppmBin, ['-png', '-r', String(dpi), pdfPath, prefix], {
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      if (isMissingBinaryError(error)) {
        throw new OcrToolUnavailableError('pdftoppm is not installed on PATH');
      }
      throw error;
    }

    const pageFiles = (await readdir(dir))
      .filter((name) => /^page-\d+\.png$/u.test(name))
      .sort((a, b) => {
        const na = Number(/^page-(\d+)\.png$/u.exec(a)?.[1] ?? 0);
        const nb = Number(/^page-(\d+)\.png$/u.exec(b)?.[1] ?? 0);
        return na - nb;
      });

    const readings: NeOcrPageReading[] = [];
    for (let idx = 0; idx < pageFiles.length; idx += 1) {
      const pageFile = pageFiles[idx];
      if (pageFile === undefined) continue;
      const pagePath = join(dir, pageFile);
      const uprightPath = join(dir, `upright-${String(idx + 1)}.png`);
      const rotationDegrees = await detectAndNormalizePageOrientation(
        pagePath,
        uprightPath,
        timeoutMs,
        tesseractBin,
      );

      // Pass 1: whole page OCR.
      const wholeStdout = await runTesseract(uprightPath, '6', timeoutMs, tesseractBin);
      const wholeLines = splitOcrTextLines(wholeStdout);

      // Pass 2: 5 overlapping horizontal strips OCR.
      const meta = await sharp(uprightPath).metadata();
      const uprightWidth = meta.width;
      const uprightHeight = meta.height;
      const regions =
        uprightWidth > 0 && uprightHeight > 0
          ? slicePageIntoStripRegions(uprightWidth, uprightHeight, stripCount)
          : [];
      const stripOutputs: string[][] = [];
      for (let s = 0; s < regions.length; s += 1) {
        const region = regions[s];
        if (region === undefined) continue;
        const stripPath = join(dir, `upright-${String(idx + 1)}-strip-${String(s + 1)}.png`);
        await sharp(uprightPath).extract(region).png().toFile(stripPath);
        const stripStdout = await runTesseract(stripPath, '6', timeoutMs, tesseractBin);
        stripOutputs.push(splitOcrTextLines(stripStdout));
      }
      const stripLines = mergeOverlappingStripLines(stripOutputs);

      readings.push({
        pageNumber: idx + 1,
        rotationDegrees,
        wholeLines,
        stripLines,
      });
    }
    return readings;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// --- Nebraska Scanned OCR Contest Parser & Exact Arithmetic Proof -------------------------------

export type NeOcrProofKind = 'contest_total' | 'total_votes_cast' | 'row_channels';

export type NeOcrParsedContest = {
  readonly contestName: string;
  readonly flags: CanvassContestFlags;
  readonly tally: ContestTally;
  readonly printedTotalVotes: number | null;
  readonly contestTotals: number | null;
  readonly overvotes: number;
  readonly undervotes: number;
  readonly computedCandidateAndWriteIn: number;
  readonly computedContestSum: number;
  readonly proofKind: NeOcrProofKind;
  readonly record: CanvassContestRecord;
};

export type NeOcrWithheldReason =
  | 'withheld_arithmetic_mismatch'
  | 'withheld_no_total'
  | 'withheld_pass_disagreement'
  | 'withheld_single_pass_only';

export type NeOcrWithheldContest = {
  readonly contestName: string;
  readonly reason: NeOcrWithheldReason;
  readonly printedTotalVotes: number | null;
  readonly computedTotalVotes: number;
  readonly detail: string;
  readonly tally: ContestTally;
  readonly flags: CanvassContestFlags;
};

export type NeOcrPassParseResult = {
  readonly unofficialHeader: boolean;
  readonly certification: CanvassCertificationCheck;
  readonly electionLabel: string | null;
  readonly proved: readonly NeOcrParsedContest[];
  readonly withheld: readonly NeOcrWithheldContest[];
  readonly skippedBallotQuestions: number;
};

export type NeOcrTwoPassResult = {
  readonly county: string;
  readonly status: 'ok' | 'skipped_blank_file' | 'skipped_unofficial';
  readonly certification: CanvassCertificationCheck | null;
  readonly electionLabel: string | null;
  readonly pagesRead: number;
  readonly rotatedPages: readonly number[];
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly CanvassContestRecord[];
  readonly withheld: readonly WithheldCanvassContest[];
  readonly ocrWithheld: readonly NeOcrWithheldContest[];
  readonly skippedBallotQuestions: number;
};

const HEAD_UNOFFICIAL_RE = /\b(?:UNOFFICIAL|PRELIMINARY|DRAFT|INCOMPLETE)\b/iu;
const VOTE_FOR_LINE_RE = /^Vote\s+For\s+(\d{1,2})\b/iu;
const TOTAL_VOTES_CAST_RE = /^(?:Total\s+Votes\s+Cast|Total\s+Votes|Cast\s+Votes)\b/iu;
const CONTEST_TOTALS_RE = /^Contest\s+Totals?\b/iu;
const OVERVOTES_RE = /^Over\s*votes?\b/iu;
const UNDERVOTES_RE = /^Under\s*votes?\b/iu;
const WRITEIN_TOTALS_RE =
  /^(?:Write-?In\s+Totals?|Total\s+Write-?Ins?|Write-?In\s+Votes|Not\s+Assigned|Unresolved\s+Write-?Ins?|Scattered|Scattering)\b/iu;
const NAMED_WRITEIN_RE = /^(?:Write-?In\s*[:–—-]\s*(?<nameA>.+?)|(?<nameB>.+?)\s*\(Write-?In\))$/iu;
const NO_CANDIDATE_FILED_RE = /^No\s+Candidate(?:s)?(?:\s+Filed)?(?:\s+On\s+Ballot)?\b/iu;

// Column header lines only (e.g. "TOTAL Election Day Early Provisional" or "Candidate Votes %").
// Intentionally requires >= 2 header keywords or standalone header tokens so real candidate names
// like "Al Day" or "Pat Early" are NEVER dropped as header rows.
const TABLE_HEADER_LINE_RE =
  /^(?:(?:TOTAL|Total(?:\s+Votes)?|Votes?|Vote\s*%|Percent|%|Party|Candidate|Choice|Election\s+Day|Early(?:\s+Voting)?|Absentee|Mail(?:-In)?|Provisional|Polls|In-Person)(?:\s+|$)){2,}$|^(?:TOTAL|TOTAL\s+VOTES|VOTES|CANDIDATE|CHOICE|STATISTICS|Statistics)$/iu;

const PAGE_FURNITURE_RE =
  /^(?:Summary\s+Results\s+Report|Official\s+Results|Unofficial\s+Results|Precinct\s+Summary|Election\s+Summary|Run\s+Time|Run\s+Date|Report\s+generated|Page\s+\d+\s+of\s+\d+|\d+\s+of\s+\d+$|NE\s+[A-Za-z .'-]+\s+\d{6}\b|Nebraska\s+Statewide\b|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\b|Precincts?\s+(?:Reported|Reporting)|Registered\s+Voters|Ballots\s+Cast|Times\s+Cast|Voter\s+Turnout|STATISTICS\b|[\d,\s.%-]+$)/iu;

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
]);

const MEASURE_TITLE_RE =
  /\b(?:constitutional\s+amendment|ballot\s+(?:question|measure|issue)|proposition|referendum|bond\s+issue|levy\s+override|initiative\s+measure|retain\s+judge|shall\s+judge)\b/iu;

const PARTY_PREFIX_RE = /^(?<party>REP|DEM|LIB|IND|NP|NON)\s+(?<name>.+)$/u;
const PARTY_PAREN_RE =
  /^(?<name>.+?)\s*\((?<party>REP|DEM|LIB|IND|NP|NON|Republican|Democratic|Libertarian|Independent|Non-?Partisan)\)$/iu;

const TRAILING_NUMS_RE =
  /^(?<label>.+?)\s+(?<nums>(?:\d{1,3}(?:,\d{3})*|\d+)(?:(?:\s+\d{1,3}(?:\.\d+)?%)?(?:\s+(?:\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?){0,5}))$/u;

function parseCountInts(rawNums: string): number[] {
  const out: number[] = [];
  for (const tok of rawNums.split(/\s+/u)) {
    if (tok === '' || tok.endsWith('%')) continue;
    if (/^\d{1,3}(?:,\d{3})*$|^\d+$/u.test(tok)) {
      out.push(Number(tok.replaceAll(',', '')));
    }
  }
  return out;
}

type ChannelCheck = {
  readonly total: number;
  readonly hasChannels: boolean;
  readonly channelsMatch: boolean;
};

/**
 * Interprets the integer vector printed at the end of a Nebraska canvass line:
 * - 1 int: `[total]`
 * - 4 ints: either Electionware `[total, electionDay, early, provisional]` OR
 *   total-last `[electionDay, early, provisional, total]`.
 * - 3 ints: `[total, electionDay, early]` or `[electionDay, early, total]`.
 * Checks exact channel arithmetic when 3+ numbers are printed.
 */
function interpretRowNumbers(nums: readonly number[]): ChannelCheck | null {
  if (nums.length === 0) return null;
  if (nums.length === 1) {
    return { total: nums[0] ?? 0, hasChannels: false, channelsMatch: false };
  }
  const first = nums[0] ?? 0;
  const last = nums[nums.length - 1] ?? 0;
  const restAfterFirst = nums.slice(1).reduce((a, b) => a + b, 0);
  const beforeLast = nums.slice(0, -1).reduce((a, b) => a + b, 0);

  if (nums.length >= 3) {
    if (first === restAfterFirst) {
      return { total: first, hasChannels: true, channelsMatch: true };
    }
    if (last === beforeLast) {
      return { total: last, hasChannels: true, channelsMatch: true };
    }
    // Electionware prints TOTAL in column 1 by default; mark channel mismatch explicitly.
    return { total: first, hasChannels: true, channelsMatch: false };
  }

  // 2 ints (e.g. `[total, electionDay]`): treat first as total without claiming channel proof.
  return { total: first, hasChannels: false, channelsMatch: false };
}

function splitCandidateAndParty(rawLabel: string): {
  readonly name: string;
  readonly partyText: string | null;
} {
  const cleaned = cleanCell(rawLabel).replace(/\s+/gu, ' ').trim();
  const prefix = PARTY_PREFIX_RE.exec(cleaned);
  if (prefix?.groups?.['party'] !== undefined && prefix.groups['name'] !== undefined) {
    return {
      name: prefix.groups['name'].trim(),
      partyText: normalizePartyCode(prefix.groups['party']),
    };
  }
  const paren = PARTY_PAREN_RE.exec(cleaned);
  if (paren?.groups?.['party'] !== undefined && paren.groups['name'] !== undefined) {
    return {
      name: paren.groups['name'].trim(),
      partyText: normalizePartyCode(paren.groups['party']),
    };
  }
  return { name: cleaned, partyText: null };
}

/** True when a line looks like a Nebraska contest heading (including T-H, WP, BOE abbreviations). */
function looksLikeNeContestHeading(line: string): boolean {
  if (line.length < 3 || line.length > 160) return false;
  if (PAGE_FURNITURE_RE.test(line) || TABLE_HEADER_LINE_RE.test(line)) return false;
  if (
    VOTE_FOR_LINE_RE.test(line) ||
    TOTAL_VOTES_CAST_RE.test(line) ||
    CONTEST_TOTALS_RE.test(line) ||
    OVERVOTES_RE.test(line) ||
    UNDERVOTES_RE.test(line) ||
    WRITEIN_TOTALS_RE.test(line) ||
    NO_CANDIDATE_FILED_RE.test(line)
  ) {
    return false;
  }
  // Must contain letters and not end with a tabular vote-count row.
  if (!/[A-Za-z]{2,}/u.test(line)) return false;
  if (TRAILING_NUMS_RE.test(line)) {
    // Allow headings ending with a district/ward/precinct number like "School District 10" or "Ward 2" or "BOE Dist 4"
    // or "T-H District 3" or "WP 2", while rejecting candidate vote rows.
    return /\b(?:District|Dist\.?|Ward|Precinct|Subdistrict|Division|No\.?|#|T-H|WP|BOE|Village|City|Township|Mayor|Council|Board|Trustee|Commissioner|Supervisor|School)\b/iu.test(
      line,
    );
  }
  return true;
}

type DraftContest = {
  rawTitle: string;
  magnitude: number | null;
  candidates: {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[];
  writeInTotalsPrinted: number | null;
  namedWriteInSum: number;
  unassignedWriteInSum: number;
  overvotes: number;
  undervotes: number;
  printedTotalVotes: number | null;
  contestTotals: number | null;
  sawNoCandidateFiled: boolean;
  channelRowsTotal: number;
  channelRowsMatched: number;
};

function newDraftContest(rawTitle: string): DraftContest {
  return {
    rawTitle,
    magnitude: parseVoteFor(rawTitle),
    candidates: [],
    writeInTotalsPrinted: null,
    namedWriteInSum: 0,
    unassignedWriteInSum: 0,
    overvotes: 0,
    undervotes: 0,
    printedTotalVotes: null,
    contestTotals: null,
    sawNoCandidateFiled: false,
    channelRowsTotal: 0,
    channelRowsMatched: 0,
  };
}

/**
 * Parses one OCR pass (whole-page OR 5-strip lines) of a scanned Nebraska county result document
 * and applies exact arithmetic verification to every contest.
 */
export function parseNeOcrPass(
  rawLines: readonly string[],
  opts: {
    readonly county: string;
    readonly electionLabel?: string | null | undefined;
    readonly skipBallotQuestions?: boolean | undefined;
  },
): NeOcrPassParseResult {
  const headText = rawLines.slice(0, 40).join(' ');
  const unofficialHeader = HEAD_UNOFFICIAL_RE.test(headText);
  const fullText = rawLines.join('\n');
  const certification = unofficialHeader
    ? { accepted: false, certified: false, reason: 'rejected_unofficial' as const }
    : evaluateCanvassCertification(fullText, { requireExplicitCertification: false });

  const detectedLabelMatch =
    /\b((?:20\d{2}\s+)?(?:General|Primary|Special)\s+Election(?:\s+20\d{2})?)\b/iu.exec(fullText);
  const electionLabel = opts.electionLabel ?? detectedLabelMatch?.[1]?.trim() ?? null;

  if (unofficialHeader || !certification.accepted) {
    return {
      unofficialHeader,
      certification,
      electionLabel,
      proved: [],
      withheld: [],
      skippedBallotQuestions: 0,
    };
  }

  const skipQuestions = opts.skipBallotQuestions !== false;
  const drafts: DraftContest[] = [];
  let current: DraftContest | null = null;
  let pendingHeading: string | null = null;

  const commitCurrent = (): void => {
    if (current !== null) {
      if (
        current.candidates.length > 0 ||
        current.writeInTotalsPrinted !== null ||
        current.unassignedWriteInSum > 0 ||
        current.sawNoCandidateFiled ||
        current.contestTotals !== null ||
        current.printedTotalVotes !== null
      ) {
        drafts.push(current);
      }
      current = null;
    }
  };

  for (const rawLine of rawLines) {
    const line = cleanCell(rawLine).replace(/\s+/gu, ' ').trim();
    if (line === '' || PAGE_FURNITURE_RE.test(line) || TABLE_HEADER_LINE_RE.test(line)) {
      continue;
    }

    const vfMatch = VOTE_FOR_LINE_RE.exec(line);
    if (vfMatch?.[1] !== undefined) {
      const mag = Number(vfMatch[1]);
      if (pendingHeading !== null) {
        commitCurrent();
        current = newDraftContest(pendingHeading);
        current.magnitude = mag;
        pendingHeading = null;
      } else if (current !== null && current.candidates.length === 0) {
        current.magnitude = mag;
      }
      continue;
    }

    // Check summary / numeric rows when inside a contest.
    const numMatch = TRAILING_NUMS_RE.exec(line);
    if (numMatch?.groups?.['label'] !== undefined && numMatch.groups['nums'] !== undefined) {
      const label = numMatch.groups['label'].trim();
      const nums = parseCountInts(numMatch.groups['nums']);
      const rowCheck = interpretRowNumbers(nums);

      if (current === null && pendingHeading !== null && rowCheck !== null) {
        current = newDraftContest(pendingHeading);
        pendingHeading = null;
      }

      if (current !== null && rowCheck !== null) {
        if (TOTAL_VOTES_CAST_RE.test(label)) {
          current.printedTotalVotes = rowCheck.total;
          if (rowCheck.hasChannels) {
            current.channelRowsTotal += 1;
            if (rowCheck.channelsMatch) current.channelRowsMatched += 1;
          }
          continue;
        }
        if (CONTEST_TOTALS_RE.test(label)) {
          current.contestTotals = rowCheck.total;
          if (rowCheck.hasChannels) {
            current.channelRowsTotal += 1;
            if (rowCheck.channelsMatch) current.channelRowsMatched += 1;
          }
          commitCurrent();
          continue;
        }
        if (OVERVOTES_RE.test(label)) {
          current.overvotes += rowCheck.total;
          if (rowCheck.hasChannels) {
            current.channelRowsTotal += 1;
            if (rowCheck.channelsMatch) current.channelRowsMatched += 1;
          }
          continue;
        }
        if (UNDERVOTES_RE.test(label)) {
          current.undervotes += rowCheck.total;
          if (rowCheck.hasChannels) {
            current.channelRowsTotal += 1;
            if (rowCheck.channelsMatch) current.channelRowsMatched += 1;
          }
          continue;
        }
        if (NO_CANDIDATE_FILED_RE.test(label)) {
          current.sawNoCandidateFiled = true;
          continue;
        }
        if (WRITEIN_TOTALS_RE.test(label)) {
          if (/^Write-?In\s+Totals?|^Total\s+Write-?Ins?/iu.test(label)) {
            current.writeInTotalsPrinted = rowCheck.total;
          } else {
            current.unassignedWriteInSum += rowCheck.total;
          }
          if (rowCheck.hasChannels) {
            current.channelRowsTotal += 1;
            if (rowCheck.channelsMatch) current.channelRowsMatched += 1;
          }
          continue;
        }
        const namedWi = NAMED_WRITEIN_RE.exec(label);
        const namedWiRaw = namedWi?.groups?.['nameA'] ?? namedWi?.groups?.['nameB'];
        if (namedWiRaw !== undefined) {
          const { name, partyText } = splitCandidateAndParty(namedWiRaw);
          if (name !== '') {
            current.candidates.push({ name, partyText, votes: rowCheck.total, writeIn: true });
            current.namedWriteInSum += rowCheck.total;
            if (rowCheck.hasChannels) {
              current.channelRowsTotal += 1;
              if (rowCheck.channelsMatch) current.channelRowsMatched += 1;
            }
          }
          continue;
        }

        // Only accept a candidate row if the line isn't actually a new contest heading with a district number.
        if (!(current.printedTotalVotes !== null && looksLikeNeContestHeading(line))) {
          const { name, partyText } = splitCandidateAndParty(label);
          if (name !== '') {
            current.candidates.push({ name, partyText, votes: rowCheck.total, writeIn: false });
            if (rowCheck.hasChannels) {
              current.channelRowsTotal += 1;
              if (rowCheck.channelsMatch) current.channelRowsMatched += 1;
            }
          }
          continue;
        }
      }
    }

    if (looksLikeNeContestHeading(line)) {
      if (current !== null) {
        commitCurrent();
      }
      pendingHeading = line;
    }
  }
  commitCurrent();

  const proved: NeOcrParsedContest[] = [];
  const withheld: NeOcrWithheldContest[] = [];
  let skippedBallotQuestions = 0;

  for (const draft of drafts) {
    const contestName = stripVoteForClause(draft.rawTitle);
    const flags = extractContestFlags(draft.rawTitle);

    if (skipQuestions) {
      const ballotNames = draft.candidates
        .filter((c) => !c.writeIn)
        .map((c) => c.name.toUpperCase());
      if (
        MEASURE_TITLE_RE.test(contestName) ||
        (ballotNames.length > 0 && ballotNames.every((n) => QUESTION_CHOICES.has(n)))
      ) {
        skippedBallotQuestions += 1;
        continue;
      }
    }

    // Reconcile Write-In Totals vs explicit named write-in rows + Not Assigned rows:
    // If Write-In Totals was printed alongside named write-in breakdown rows, unnamed write-in votes
    // are `Not Assigned` (or `writeInTotalsPrinted - namedWriteInSum` when non-negative).
    let unnamedWriteInTotal = draft.unassignedWriteInSum;
    if (draft.writeInTotalsPrinted !== null) {
      if (draft.namedWriteInSum === 0 && draft.unassignedWriteInSum === 0) {
        unnamedWriteInTotal = draft.writeInTotalsPrinted;
      } else if (
        draft.unassignedWriteInSum === 0 &&
        draft.writeInTotalsPrinted >= draft.namedWriteInSum
      ) {
        unnamedWriteInTotal = draft.writeInTotalsPrinted - draft.namedWriteInSum;
      }
    }

    const acc = new ContestAccumulator(contestName, {
      districtText: null,
      partyText: null,
      electionLabel,
    });
    if (draft.magnitude !== null && draft.magnitude > 0) {
      acc.magnitudes.add(draft.magnitude);
    }
    for (const c of draft.candidates) {
      acc.add({
        choice: c.name,
        namedWriteIn: c.writeIn ? c.name : null,
        partyText: c.partyText,
        votes: c.votes,
        place: opts.county || null,
        magnitude: draft.magnitude,
      });
    }
    acc.writeInTotal += unnamedWriteInTotal;

    const baseTally = acc.tally(NE_COUNTY_OCR_SOURCE_ID, opts.county || null);
    const hasBallotCandidate = baseTally.candidates.some((c) => !c.writeIn);
    const tally: ContestTally =
      !hasBallotCandidate &&
      (draft.sawNoCandidateFiled || baseTally.writeInTotal > 0 || baseTally.candidates.length > 0)
        ? { ...baseTally, noBallotCandidate: true }
        : baseTally;

    const computedCandidateAndWriteIn =
      tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
    const computedContestSum = computedCandidateAndWriteIn + draft.overvotes + draft.undervotes;

    const contestTotalMatches =
      draft.contestTotals !== null && computedContestSum === draft.contestTotals;
    const totalVotesCastMatches =
      draft.printedTotalVotes !== null && computedCandidateAndWriteIn === draft.printedTotalVotes;
    const contestTotalMismatch =
      draft.contestTotals !== null && computedContestSum !== draft.contestTotals;
    const totalVotesCastMismatch =
      draft.printedTotalVotes !== null && computedCandidateAndWriteIn !== draft.printedTotalVotes;

    const allRowChannelsProved =
      draft.channelRowsTotal > 0 &&
      draft.channelRowsMatched === draft.channelRowsTotal &&
      draft.candidates.length > 0;

    // Exact arithmetic proof gate: reject any contest with ANY printed total mismatch, or no proof.
    if (contestTotalMismatch || totalVotesCastMismatch) {
      withheld.push({
        contestName,
        reason: 'withheld_arithmetic_mismatch',
        printedTotalVotes: draft.contestTotals ?? draft.printedTotalVotes,
        computedTotalVotes:
          draft.contestTotals !== null ? computedContestSum : computedCandidateAndWriteIn,
        detail:
          draft.contestTotals !== null
            ? `computed contest sum ${String(computedContestSum)} != Contest Totals ${String(draft.contestTotals)}`
            : `computed votes ${String(computedCandidateAndWriteIn)} != Total Votes Cast ${String(draft.printedTotalVotes)}`,
        tally,
        flags,
      });
      continue;
    }

    let proofKind: NeOcrProofKind | null = null;
    if (contestTotalMatches) {
      proofKind = 'contest_total';
    } else if (totalVotesCastMatches) {
      proofKind = 'total_votes_cast';
    } else if (allRowChannelsProved) {
      proofKind = 'row_channels';
    }

    if (proofKind === null) {
      withheld.push({
        contestName,
        reason: 'withheld_no_total',
        printedTotalVotes: null,
        computedTotalVotes: computedCandidateAndWriteIn,
        detail: 'no verifiable Contest Totals, Total Votes Cast, or row channel sum',
        tally,
        flags,
      });
      continue;
    }

    const printedRef = draft.printedTotalVotes ?? draft.contestTotals;
    proved.push({
      contestName,
      flags,
      tally,
      printedTotalVotes: draft.printedTotalVotes,
      contestTotals: draft.contestTotals,
      overvotes: draft.overvotes,
      undervotes: draft.undervotes,
      computedCandidateAndWriteIn,
      computedContestSum,
      proofKind,
      record: {
        tally,
        flags,
        printedTotalVotes: printedRef,
        computedTotalVotes: computedCandidateAndWriteIn,
        verification: 'verified',
      },
    });
  }

  return {
    unofficialHeader: false,
    certification,
    electionLabel,
    proved,
    withheld,
    skippedBallotQuestions,
  };
}

function normalizeMatchKey(text: string): string {
  return cleanCell(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function talliesAgreeExactly(a: ContestTally, b: ContestTally): boolean {
  if (a.writeInTotal !== b.writeInTotal) return false;
  if (a.candidates.length !== b.candidates.length) return false;
  const norm = (c: ContestTally['candidates'][number]) =>
    `${normalizeMatchKey(c.name)}|${String(c.votes)}|${c.writeIn ? 'w' : 'b'}`;
  const setA = a.candidates.map(norm).sort();
  const setB = b.candidates.map(norm).sort();
  return setA.every((entry, idx) => entry === setB[idx]);
}

/**
 * Reconciles Pass 1 (whole-page OCR) and Pass 2 (5-strip OCR) for a scanned Nebraska county PDF.
 * Emits a contest ONLY when BOTH passes prove it arithmetically AND agree on every candidate name
 * and vote count.
 */
export function parseNeOcrTwoPass(
  pages: readonly NeOcrPageReading[],
  opts: {
    readonly county: string;
    readonly electionLabel?: string | null | undefined;
    readonly skipBallotQuestions?: boolean | undefined;
  },
): NeOcrTwoPassResult {
  const rotatedPages = pages.filter((p) => p.rotationDegrees !== 0).map((p) => p.pageNumber);
  const wholeLines = pages.flatMap((p) => p.wholeLines);
  const stripLines = pages.flatMap((p) => p.stripLines);

  if (wholeLines.length === 0 && stripLines.length === 0) {
    return {
      county: opts.county,
      status: 'skipped_blank_file',
      certification: null,
      electionLabel: opts.electionLabel ?? null,
      pagesRead: pages.length,
      rotatedPages,
      tallies: [],
      contests: [],
      withheld: [],
      ocrWithheld: [],
      skippedBallotQuestions: 0,
    };
  }

  const pass1 = parseNeOcrPass(wholeLines, opts);
  const pass2 = parseNeOcrPass(stripLines, opts);

  if (
    pass1.unofficialHeader ||
    pass2.unofficialHeader ||
    !pass1.certification.accepted ||
    !pass2.certification.accepted
  ) {
    return {
      county: opts.county,
      status: 'skipped_unofficial',
      certification: {
        accepted: false,
        certified: false,
        reason: 'rejected_unofficial',
      },
      electionLabel: pass1.electionLabel ?? pass2.electionLabel ?? opts.electionLabel ?? null,
      pagesRead: pages.length,
      rotatedPages,
      tallies: [],
      contests: [],
      withheld: [],
      ocrWithheld: [],
      skippedBallotQuestions: Math.max(pass1.skippedBallotQuestions, pass2.skippedBallotQuestions),
    };
  }

  const pass2ByKey = new Map<string, NeOcrParsedContest[]>();
  for (const item of pass2.proved) {
    const key = normalizeMatchKey(item.contestName);
    const list = pass2ByKey.get(key) ?? [];
    list.push(item);
    pass2ByKey.set(key, list);
  }

  const matchedPass2 = new Set<NeOcrParsedContest>();
  const acceptedRecords: CanvassContestRecord[] = [];
  const ocrWithheld: NeOcrWithheldContest[] = [...pass1.withheld];

  for (const item1 of pass1.proved) {
    const key = normalizeMatchKey(item1.contestName);
    const candidates2 = pass2ByKey.get(key) ?? [];
    const exactMatch = candidates2.find(
      (item2) => !matchedPass2.has(item2) && talliesAgreeExactly(item1.tally, item2.tally),
    );
    if (exactMatch !== undefined) {
      matchedPass2.add(exactMatch);
      acceptedRecords.push(item1.record);
      continue;
    }
    const unmatched2 = candidates2.find((item2) => !matchedPass2.has(item2));
    if (unmatched2 !== undefined) {
      matchedPass2.add(unmatched2);
      ocrWithheld.push({
        contestName: item1.contestName,
        reason: 'withheld_pass_disagreement',
        printedTotalVotes: item1.contestTotals ?? item1.printedTotalVotes,
        computedTotalVotes: item1.computedCandidateAndWriteIn,
        detail: 'whole-page and 5-strip OCR passes disagreed on candidate names or votes',
        tally: item1.tally,
        flags: item1.flags,
      });
    } else {
      ocrWithheld.push({
        contestName: item1.contestName,
        reason: 'withheld_single_pass_only',
        printedTotalVotes: item1.contestTotals ?? item1.printedTotalVotes,
        computedTotalVotes: item1.computedCandidateAndWriteIn,
        detail: 'proved in whole-page pass only; not corroborated by 5-strip pass',
        tally: item1.tally,
        flags: item1.flags,
      });
    }
  }

  for (const item2 of pass2.proved) {
    if (matchedPass2.has(item2)) continue;
    ocrWithheld.push({
      contestName: item2.contestName,
      reason: 'withheld_single_pass_only',
      printedTotalVotes: item2.contestTotals ?? item2.printedTotalVotes,
      computedTotalVotes: item2.computedCandidateAndWriteIn,
      detail: 'proved in 5-strip pass only; not corroborated by whole-page pass',
      tally: item2.tally,
      flags: item2.flags,
    });
  }

  const withheld: WithheldCanvassContest[] = ocrWithheld.map((w) => ({
    contestName: w.contestName,
    districtText: w.tally.districtText,
    partyText: w.tally.partyText,
    flags: w.flags,
    printedTotalVotes: w.printedTotalVotes,
    computedTotalVotes: w.computedTotalVotes,
    delta: w.printedTotalVotes !== null ? w.computedTotalVotes - w.printedTotalVotes : null,
    verification:
      w.reason === 'withheld_no_total' ? 'withheld_no_total' : 'withheld_arithmetic_mismatch',
    tally: w.tally,
  }));

  return {
    county: opts.county,
    status: 'ok',
    certification: pass1.certification,
    electionLabel: pass1.electionLabel ?? pass2.electionLabel ?? opts.electionLabel ?? null,
    pagesRead: pages.length,
    rotatedPages,
    tallies: sortTallies(acceptedRecords.map((r) => r.tally)),
    contests: acceptedRecords,
    withheld,
    ocrWithheld,
    skippedBallotQuestions: Math.max(pass1.skippedBallotQuestions, pass2.skippedBallotQuestions),
  };
}

/**
 * End-to-end OCR reader for a scanned Nebraska county result PDF:
 * runs `ocrNeCountyPdfPages` (throwing `OcrToolUnavailableError` if `pdftoppm`/`tesseract` is
 * missing) and returns only arithmetically proved, two-pass-agreed contests.
 */
export async function parseNeCountyScannedPdf(
  rawPdf: Uint8Array,
  opts: {
    readonly county: string;
    readonly electionLabel?: string | null | undefined;
    readonly skipBallotQuestions?: boolean | undefined;
    readonly ocrOptions?: NePdfOcrOptions | undefined;
  },
): Promise<NeOcrTwoPassResult> {
  if (rawPdf.byteLength === 0) {
    return {
      county: opts.county,
      status: 'skipped_blank_file',
      certification: null,
      electionLabel: opts.electionLabel ?? null,
      pagesRead: 0,
      rotatedPages: [],
      tallies: [],
      contests: [],
      withheld: [],
      ocrWithheld: [],
      skippedBallotQuestions: 0,
    };
  }
  const pages = await ocrNeCountyPdfPages(rawPdf, opts.ocrOptions);
  return parseNeOcrTwoPass(pages, {
    county: opts.county,
    electionLabel: opts.electionLabel,
    skipBallotQuestions: opts.skipBallotQuestions,
  });
}
