// Universal county canvass PDF parser for ES&S Electionware, Dominion (summary and
// Statement of Votes Cast table-header layouts), and Hart summary reports.
// Extracts contests, vote-for counts (digits and English words), term/special flags, candidate
// tallies, party codes, write-in totals, and printed total votes cast. Enforces an election-night
// certification guard, a self-verifying arithmetic gate, city vote-for hold rules, and
// cross-county district aggregation.
import { getDocumentProxy } from 'unpdf';
import { auditCanvassParseResult } from './contest-accounting.ts';
import type { ResultFileAccounting } from './contest-accounting.ts';
import {
  ContestAccumulator,
  cleanCanvassContestTitle as cleanSharedCanvassContestTitle,
  cleanCell,
  isCanvassCertificateSentence,
  isCanvassTitleNoiseLine,
  sortTallies,
} from './read.ts';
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
    | 'unofficial_requires_second_proof'
    | 'rejected_unofficial'
    | 'rejected_preliminary'
    | 'rejected_election_night'
    | 'rejected_unmarked';
};

export type CanvassPrintedTotalBasis = 'includes_all_votes' | 'excludes_unresolved_write_in';

export type CanvassContestRecord = {
  readonly tally: ContestTally;
  readonly flags: CanvassContestFlags;
  readonly printedTotalVotes: number | null;
  readonly computedTotalVotes: number;
  readonly verification: CanvassVerificationStatus;
  readonly printedTotalBasis?: CanvassPrintedTotalBasis | undefined;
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
  readonly printedTotalBasis?: CanvassPrintedTotalBasis | undefined;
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
  /** Per-file printed-vs-accounted contest reconciliation produced by `contest-accounting.ts`. */
  readonly accounting?: ResultFileAccounting | undefined;
};

export type CanvassParseOptions = {
  readonly state?: string | undefined;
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

export type PdfGlyph = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly text: string;
  readonly rotated?: boolean | undefined;
  readonly fontSize?: number | undefined;
};

const COLUMN_ANCHOR_RE =
  /^(?:Vote\s+For\s+\d+|Number\s+of\s+Precincts\b|Total\s+Votes\b|\(VOTE\s+FOR\)|\(\s*\d+\s+of\s+\d+\s+precincts\s+reported\))/iu;
const SINGLE_COL_TABLE_HEADER_PEER_RE =
  /^(?:Candidate|Choice|Party|Election\s+Day|Early(?:\s+Voting)?|Absentee(?:\s+Voting)?|Mail(?:-In)?|Provisional|Polls|Advance|In-Person|Vote\s*%|Pct\.?|Percent|%)$/iu;

/**
 * Detects left edges of multi-column contest blocks on one PDF page: two or more clusters of
 * contest anchors separated by more than 120 pt indicate multiple columns. Ignores `Total Votes`
 * glyphs that sit on the same horizontal row as table column headers (preventing false splits on
 * single-column tables).
 */
export function detectColumnStarts(items: readonly PdfGlyph[]): number[] {
  const xs = items
    .filter((g) => {
      if (g.rotated === true || !COLUMN_ANCHOR_RE.test(g.text)) return false;
      if (/^Total\s+Votes\b/iu.test(g.text)) {
        const sameRowTableHeader = items.some(
          (other) =>
            other !== g &&
            other.rotated !== true &&
            Math.abs(other.y - g.y) <= 3 &&
            SINGLE_COL_TABLE_HEADER_PEER_RE.test(other.text),
        );
        if (sameRowTableHeader) return false;
      }
      return true;
    })
    .map((g) => g.x)
    .sort((a, b) => a - b);
  const starts = [0];
  let last = xs[0];
  for (const x of xs) {
    if (last !== undefined && x - last > 120) starts.push(x - 8);
    last = x;
  }
  return starts;
}

/** Returns the bottom y-coordinate of a full-width page head ending at "Registered Voters ... - Total Ballots". */
export function pageHeaderBottom(items: readonly PdfGlyph[]): number | null {
  const hit = items.filter((g) =>
    /^Registered\s+Voters\s+[\dO, ]+\s*-\s*Total\s+Ballots/iu.test(g.text),
  );
  return hit.length === 0 ? null : Math.min(...hit.map((g) => g.y));
}

export type SovcHorizontalBlock = {
  readonly title: string;
  readonly printedTotal: number | null;
  readonly candidates: readonly {
    readonly name: string;
    readonly votes: number;
    readonly pct: number;
  }[];
  readonly sum: number;
  readonly proved: boolean;
};

type SovcNumToken = {
  readonly x: number;
  readonly xr: number;
  readonly kind: 'n' | 'p';
  readonly value: number | null;
};

function splitSovcRowNumbers(glyph: {
  readonly x: number;
  readonly width: number;
  readonly text: string;
}): SovcNumToken[] {
  const out: SovcNumToken[] = [];
  const t = glyph.text;
  const len = Math.max(1, t.length);
  const re = /\d[\d,]*(?:\.\d+)?%?|-(?=\s|$)/gu;
  for (const m of t.matchAll(re)) {
    const start = m.index;
    const end = start + m[0].length;
    const x = glyph.x + glyph.width * (start / len);
    const xr = glyph.x + glyph.width * (end / len);
    const raw = m[0].replaceAll(',', '');
    const kind: 'n' | 'p' = raw.endsWith('%') ? 'p' : 'n';
    const value = raw === '-' ? null : Number(raw.endsWith('%') ? raw.slice(0, -1) : raw);
    out.push({ x, xr, kind, value: value !== null && Number.isFinite(value) ? value : null });
  }
  return out;
}

const SOVC_HORIZ_TOTAL_ROW_RE =
  /^(?:Total|TOTAL|Grand\s+Total|Jurisdiction\s+Wide.*Total|Totals)\W*$/u;
const SOVC_HORIZ_TOTAL_WITH_NUM_RE = /^Total\b.*\d/u;

/**
 * Parses Statement of Votes Cast pages that place multiple contests side-by-side horizontally
 * (turnout `Reg.` block on the left followed by 1+ contest `Reg.` blocks across the page, with
 * candidate names in column headers and totals on the bottom `Total` row).
 * Accepts `PdfGlyph[]` in standard bottom-up PDF coordinates and converts internally to top-down.
 */
export function parseSovcHorizontalPageGlyphs(
  items: readonly PdfGlyph[],
): readonly SovcHorizontalBlock[] {
  const usable = items.filter((g) => g.rotated !== true && g.text.trim() !== '');
  if (usable.length === 0) return [];
  const maxY = Math.max(...usable.map((g) => g.y));
  const glyphs = usable.map((g) => ({
    x: g.x,
    topY: maxY - g.y,
    width: g.width,
    text: g.text.trim(),
  }));

  // Group glyphs into horizontal rows (top-down order).
  const rows: { topY: number; items: (typeof glyphs)[number][] }[] = [];
  for (const g of [...glyphs].sort((a, b) => a.topY - b.topY || a.x - b.x)) {
    const existing = rows.find((r) => Math.abs(r.topY - g.topY) <= 3);
    if (existing === undefined) {
      rows.push({ topY: g.topY, items: [g] });
    } else {
      existing.items.push(g);
    }
  }
  for (const r of rows) {
    r.items.sort((a, b) => a.x - b.x);
  }

  const totalRows = rows.filter((r) => {
    const firstText = r.items[0]?.text ?? '';
    return SOVC_HORIZ_TOTAL_ROW_RE.test(firstText) || SOVC_HORIZ_TOTAL_WITH_NUM_RE.test(firstText);
  });
  const totalRow = totalRows.at(-1);
  if (totalRow === undefined) return [];

  const yt = Math.min(...totalRow.items.map((g) => g.topY));
  const head = glyphs.filter((g) => g.topY < yt && /[A-Za-z(]/u.test(g.text));
  const regs = head.filter((g) => /^Reg\.?$/u.test(g.text)).sort((a, b) => a.x - b.x);
  // First `Reg.` is the turnout block; need at least one contest block after it.
  if (regs.length < 2) return [];

  const firstReg = regs[0];
  if (firstReg === undefined) return [];
  const yreg = firstReg.topY;
  const xs = regs.map((g) => g.x);
  const seq = totalRow.items
    .flatMap((g) => splitSovcRowNumbers(g))
    .filter((z) => z.x > (xs[0] ?? 0) - 20);

  const blocks: SovcHorizontalBlock[] = [];
  for (let i = 1; i < xs.length; i += 1) {
    const x0 = xs[i] ?? 0;
    const x1 = xs[i + 1] ?? 1e9;
    const cell = seq.filter((z) => z.x >= x0 - 14 && z.x < x1 - 14);
    const ttl = head.filter(
      (g) => g.x >= x0 - 60 && g.x < x1 - 20 && g.topY < yreg - 12 && g.topY > yreg - 55,
    );
    const ns = cell.filter((z) => z.kind === 'n');
    const tv = head.filter(
      (g) => (g.text === 'Total' || g.text === 'Votes') && g.x > x0 && g.x < Math.min(x1, x0 + 80),
    );
    const xt = tv[0]?.x ?? x0 + 33;
    const totalTok = ns.find((z) => Math.abs((z.x + z.xr) / 2 - (xt + 10)) < 18);
    const totalEnd = totalTok?.xr ?? xt + 22;
    const printedTotal =
      totalTok?.value !== undefined && totalTok.value !== null ? Math.round(totalTok.value) : null;

    const pairs: {
      readonly x: number;
      readonly xr: number;
      readonly votes: number;
      readonly pct: number;
    }[] = [];
    for (let k = 0; k + 1 < cell.length; k += 1) {
      const a = cell[k];
      const b = cell[k + 1];
      if (a?.kind === 'n' && b?.kind === 'p' && a.value !== null && b.value !== null) {
        pairs.push({ x: a.x, xr: b.xr, votes: Math.round(a.value), pct: b.value });
      }
    }

    const candidates: { readonly name: string; readonly votes: number; readonly pct: number }[] =
      [];
    for (let j = 0; j < pairs.length; j += 1) {
      const pair = pairs[j];
      if (pair === undefined) continue;
      const lo = (j === 0 ? totalEnd : (pairs[j - 1]?.xr ?? totalEnd)) - 1;
      const hi = pair.xr - 4;
      const nm = head
        .filter(
          (g) =>
            g.x >= lo &&
            g.x < hi &&
            g.topY > yreg - 34 &&
            g.topY <= yreg + 20 &&
            g.text !== 'Total' &&
            g.text !== 'Votes' &&
            g.text !== 'Reg.' &&
            g.text !== 'Voters',
        )
        .sort((a, b) => Math.round(a.topY / 5) - Math.round(b.topY / 5) || a.x - b.x);
      const name = nm
        .map((g) => g.text)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim();
      if (name !== '') {
        candidates.push({ name, votes: pair.votes, pct: pair.pct });
      }
    }

    const title = [...ttl]
      .filter((g) => g.text !== 'Turnout')
      .sort((a, b) => Math.round(a.topY / 5) - Math.round(b.topY / 5) || a.x - b.x)
      .map((g) => g.text)
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim();
    const sum = candidates.reduce((acc, c) => acc + c.votes, 0);
    const pctConsistent =
      sum > 0 &&
      candidates.length > 0 &&
      candidates.every((c) => Math.abs((c.votes / sum) * 100 - c.pct) <= PCT_PROOF_TOLERANCE);
    const proved =
      printedTotal !== null && candidates.length > 0 && (sum === printedTotal || pctConsistent);
    if (title !== '' && candidates.length > 0) {
      blocks.push({ title, printedTotal, candidates, sum, proved });
    }
  }
  return blocks;
}

/**
 * Extracts reading-order text lines from a county canvass PDF using `unpdf`.
 * Normalizes page rotation (including 90-degree rotated landscape sheets) via the page viewport
 * transform, preserves rotated table-header orientation for Dominion Statement of Votes Cast
 * tables, decodes multi-contest horizontal Statement of Votes Cast tables, automatically detects
 * multi-column layouts, and supports optional x-coordinate column splits.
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
  const fixedStarts =
    options?.columns !== undefined && options.columns.length > 0
      ? [...options.columns].sort((a, b) => a - b)
      : [0];
  const rotatedSet = new Set(options?.rotatedPages ?? []);
  const lines: string[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    let content: Awaited<ReturnType<Awaited<ReturnType<typeof doc.getPage>>['getTextContent']>>;
    let va = 1;
    let vb = 0;
    let vc = 0;
    let vd = -1;
    let ve = 0;
    let vf = 0;
    let viewportHeight = 0;
    const isRotated = rotatedSet.has(pageNum);
    try {
      const page = await doc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      viewportHeight = viewport.height;
      [va = 1, vb = 0, vc = 0, vd = -1, ve = 0, vf = viewport.height] = viewport.transform;
      content = await page.getTextContent();
    } catch {
      throw new ResultsFormatError(sourceId, 'the export is not a readable PDF');
    }
    const items: PdfGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const ia: unknown = item.transform[0];
      const ib: unknown = item.transform[1];
      const ix: unknown = item.transform[4];
      const iy: unknown = item.transform[5];
      if (
        typeof ia !== 'number' ||
        typeof ib !== 'number' ||
        typeof ix !== 'number' ||
        typeof iy !== 'number'
      ) {
        continue;
      }
      const text = cleanCell(item.str);
      if (text === '') continue;
      const vx = va * ix + vc * iy + ve;
      const vy = vb * ix + vd * iy + vf;
      const y = viewportHeight - vy;
      const ta = va * ia + vc * ib;
      const tb = vb * ia + vd * ib;
      const fontSize = Math.hypot(ta, tb) || 8;
      const rotated = Math.abs(tb) > Math.abs(ta) * 1.5;
      const rawWidth: unknown = 'width' in item ? item.width : undefined;
      const width = rotated
        ? fontSize
        : typeof rawWidth === 'number' && Number.isFinite(rawWidth) && rawWidth > 0
          ? rawWidth
          : text.length * fontSize * 0.55;
      items.push({ x: vx, y, width, text, rotated, fontSize });
    }
    if (isRotated) {
      lines.push(...groupRotatedColumnLines(items));
      continue;
    }

    // Rule S: Statement of Votes Cast pages with side-by-side `Reg.` contest blocks.
    const sovcBlocks =
      options?.columns === undefined || options.columns.length === 0
        ? parseSovcHorizontalPageGlyphs(items)
        : [];
    if (sovcBlocks.length > 0) {
      // Preserve top banner lines for certification checks (above the first `Reg.` header).
      const topBanner = groupHorizontalLinesPlain(items).slice(0, 6);
      let emittedSovcBanner = false;
      for (const banner of topBanner) {
        if (
          /\b(?:official|unofficial|certified|preliminary|general\s+election|primary\s+election|november|statement\s+of\s+votes\s+cast)\b/iu.test(
            banner,
          )
        ) {
          if (/\bstatement\s+of\s+votes\s+cast\b/iu.test(banner)) emittedSovcBanner = true;
          lines.push(banner);
        }
      }
      if (!emittedSovcBanner) {
        lines.push('Statement of Votes Cast');
      }
      for (const block of sovcBlocks) {
        lines.push(block.title);
        for (const cand of block.candidates) {
          lines.push(`${cand.name} ${String(cand.votes)} ${cand.pct.toFixed(2)}%`);
        }
        if (block.printedTotal !== null) {
          lines.push(`Total Votes ${String(block.printedTotal)}`);
        }
      }
      continue;
    }

    const starts =
      options?.columns !== undefined && options.columns.length > 0
        ? fixedStarts
        : detectColumnStarts(items);
    const buckets: PdfGlyph[][] = starts.map(() => []);
    if (starts.length > 1) {
      const headerY = pageHeaderBottom(items);
      if (headerY !== null) {
        const head = items.filter((g) => g.y >= headerY - 3);
        lines.push(...groupHorizontalLinesPlain(head));
        const body = items.filter((g) => g.y < headerY - 3);
        items.splice(0, items.length, ...body);
      }
    }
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
  /^(?:Precinct(?:\s+Name)?|Jurisdiction|County|District|Reporting\s+Unit|Municipalit(?:y|ies)|Municipal\s+Unit|Town\s*\/\s*Village\s*\/\s*City|City\s*\/\s*Village\s*\/\s*Town|County\s*\/\s*Municipality|Township\s*\/\s*City|City\s*\/\s*Township|Ward\s*\/\s*Precinct|Polling\s+Place)$/iu;
// In PDF geometry extraction, Dominion prints a "County" group sub-header directly beneath
// "Precinct", so PDF table headers match Precinct/Jurisdiction/Ward/Polling Place only.
const SOV_PDF_PRECINCT_HEADER_RE =
  /^(?:Precinct(?:\s+Name)?|Jurisdiction|Township\s*\/\s*City|City\s*\/\s*Township|Ward\s*\/\s*Precinct|Polling\s+Place)$/iu;
const SOV_TOTAL_ROW_LABEL_RE =
  /^(?:Total(?:\s+Votes)?|Totals?|County\s*(?:[-–—]\s*)?Total|Grand\s+Total|District\s*(?:[-–—]\s*)?Total|Jurisdiction\s*(?:[-–—]\s*)?Total|All\s+Precincts(?:\s*(?:[-–—]\s*)?Total)?):?$/iu;
const SOV_DUPLICATE_CUMULATIVE_TOTAL_RE = /^Cumulative\s*(?:[-–—]\s*)?Total(?:\s+Votes)?:?$/iu;
const SOV_COUNT_OR_PCT_CELL_RE =
  /^(?:\d{1,3}(?:,\d{3})*|\d+|\d{1,3}(?:\.\d+)?%|-|—|\*+|\*{3,}|N\/A)$/iu;
const SOV_PROTECTED_CONTEST_LINE_RE =
  /\b(?:vote\s+for|elect\s+(?:up\s+to\s+)?\d+|choose\s+(?:up\s+to\s+)?\d+|board\s+member|school\s+(?:board|district)|trustee|commissioner|council|mayor|supervisor|clerk|treasurer|assessor|sheriff|prosecut|drain|township|village|city\s+of|cumulative\s+results|official\s+results|precincts\s+reporting|registered\s+voters|run\s+time|run\s+date|page\s+\d+)\b/iu;
const SOV_MODE_OR_LABEL_COL_RE =
  /^(?:choice|candidate|party|votes?|vote\s*%|election\s+day|absentee(?:\s+voting|\s*\/\s*mail)?|av(?:\s+counting)?|avcb|early(?:\s+voting|\s+vote)?|mail(?:-in)?|provisional|in-person|advance|polls|ballot\s+drop\s+box|total\s+votes)$/iu;
const SOV_PAGE_FURNITURE_RE =
  /^(?:Page:\s*\d+\s+of\s+\d+|\d{1,2}\/\d{1,2}\/\d{4}\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?|\*{3,}\s*[-–—]?\s*Insufficient\s+Turnout.*)$/iu;
const SOV_WRAP_CONNECTOR_WORDS: ReadonlySet<string> = new Set([
  'in',
  'of',
  'and',
  'or',
  'for',
  'the',
  'to',
  'by',
  'at',
  'on',
  'de',
  'la',
  'le',
  'da',
  'del',
  'di',
  'du',
  'van',
  'von',
  'st',
  'jr',
  'sr',
  'ii',
  'iii',
  'iv',
]);
const SOV_HEADER_BREAK_AFTER_RE =
  /^(?:\([A-Z]{2,4}\)|Total\s+Votes|Times\s+Cast|Registered\s+Voters|Voters|Write\s*-\s*In|Write-?In|Qualified\s+Write[- ]?In|Declared\s+Write[- ]?In)$/iu;
const SOV_SECTION_ONLY_LABEL_RE = /^(?:County|Cumulative|.+?\s+County(?:,\s*|\s+)Michigan)$/iu;

function joinWrappedHeaderFragments(
  fragments: readonly string[],
  allowMidWordJoin: boolean,
): string {
  let acc = '';
  for (const raw of fragments) {
    const part = raw.trim();
    if (part === '') continue;
    if (acc === '') {
      acc = part;
    } else if (acc.endsWith('-')) {
      acc = `${acc}${part}`;
    } else if (
      allowMidWordJoin &&
      /[A-Za-z]{3,}$/u.test(acc) &&
      /^[a-z]{2,}$/u.test(part) &&
      !SOV_WRAP_CONNECTOR_WORDS.has(part)
    ) {
      acc = `${acc}${part}`;
    } else {
      acc = `${acc} ${part}`;
    }
  }
  return acc.replace(/\s+/gu, ' ').trim();
}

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

function groupHorizontalLinesPlain(items: readonly PdfGlyph[]): readonly string[] {
  const rows: { y: number; items: PdfGlyph[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    if (item.rotated) continue;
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

type NumericColSpan = {
  minX: number;
  maxX: number;
  centerX: number;
};

function clusterNumericColumns(cells: readonly PdfGlyph[]): NumericColSpan[] {
  if (cells.length === 0) return [];
  const intervals = [...cells]
    .map((g) => ({ minX: g.x - 5, maxX: g.x + g.width + 5, rawMin: g.x, rawMax: g.x + g.width }))
    .sort((a, b) => a.minX - b.minX);
  const merged: { minX: number; maxX: number; rawMin: number; rawMax: number }[] = [];
  for (const iv of intervals) {
    const last = merged.at(-1);
    if (last !== undefined && iv.minX <= last.maxX) {
      last.maxX = Math.max(last.maxX, iv.maxX);
      last.rawMin = Math.min(last.rawMin, iv.rawMin);
      last.rawMax = Math.max(last.rawMax, iv.rawMax);
    } else {
      merged.push({ ...iv });
    }
  }
  return merged.map((m) => ({
    minX: m.rawMin,
    maxX: m.rawMax,
    centerX: (m.rawMin + m.rawMax) / 2,
  }));
}

function nearestColumnIndex(x: number, cols: readonly NumericColSpan[]): number {
  let best = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < cols.length; i += 1) {
    const col = cols[i];
    if (col === undefined) continue;
    const dist = Math.abs(x - col.centerX);
    if (dist < bestDist) {
      bestDist = dist;
      best = i;
    }
  }
  return best;
}

function reconstructSovSubTable(
  precinctHeader: PdfGlyph,
  subItems: readonly PdfGlyph[],
): { readonly lines: readonly string[]; readonly headerTopY: number } | null {
  const py = precinctHeader.y;
  const px = precinctHeader.x;
  const pFont = precinctHeader.fontSize ?? 8;

  // Rotated 90-degree column headers sit at approximately the same baseline y as `Precinct`.
  const rotatedHeaders = subItems
    .filter((g) => g.rotated && Math.abs(g.y - py) <= 22 && g.x > px + 20)
    .sort((a, b) => a.x - b.x || a.y - b.y);
  const hasRotatedHeaders = rotatedHeaders.length > 0;

  // Identify numeric body glyphs strictly below the Precinct header (and at least 35 pt right of
  // `Precinct` so wrapped precinct numbers like "1" stay in column 0).
  const bodyHorizontal = subItems.filter(
    (g) => !g.rotated && g.y < py - 4 && !SOV_PAGE_FURNITURE_RE.test(g.text),
  );
  const numericBodyGlyphs = bodyHorizontal.filter(
    (g) => g.x > px + 35 && SOV_COUNT_OR_PCT_CELL_RE.test(g.text),
  );
  if (numericBodyGlyphs.length === 0) return null;

  const numCols = clusterNumericColumns(numericBodyGlyphs);
  if (numCols.length === 0) return null;
  const firstColMinX = numCols[0]?.minX ?? px + 60;
  const labelSplitX = Math.max(px + 25, firstColMinX - 8);

  // Group numeric cells into horizontal data rows.
  const dataRows: { y: number; cells: PdfGlyph[] }[] = [];
  for (const g of [...numericBodyGlyphs].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const existing = dataRows.find((r) => Math.abs(r.y - g.y) <= 2.5);
    if (existing === undefined) {
      dataRows.push({ y: g.y, cells: [g] });
    } else {
      existing.cells.push(g);
    }
  }
  dataRows.sort((a, b) => b.y - a.y);
  const firstDataRowY = dataRows[0]?.y ?? py - 14;

  // Reconstruct column headers.
  const colHeaders: string[] = Array.from({ length: numCols.length }, () => '');
  let headerTopY = py + 8;

  if (hasRotatedHeaders) {
    // Group rotated header lines into logical columns by x-spacing & terminal tokens.
    const groups: PdfGlyph[][] = [];
    for (const g of rotatedHeaders) {
      const prevGroup = groups.at(-1);
      const prev = prevGroup?.at(-1);
      const gap = prev !== undefined ? g.x - prev.x : Number.POSITIVE_INFINITY;
      const lineStep = Math.max(prev?.fontSize ?? pFont, g.fontSize ?? pFont);
      const prevEndsCol = prev !== undefined && SOV_HEADER_BREAK_AFTER_RE.test(prev.text);
      if (prevGroup !== undefined && !prevEndsCol && gap <= lineStep * 2.05) {
        prevGroup.push(g);
      } else {
        groups.push([g]);
      }
    }

    if (groups.length === numCols.length) {
      for (let c = 0; c < groups.length; c += 1) {
        const grp = groups[c] ?? [];
        colHeaders[c] = joinWrappedHeaderFragments(
          grp.map((g) => g.text),
          false,
        );
      }
    } else {
      const colBuckets: PdfGlyph[][] = Array.from({ length: numCols.length }, () => []);
      for (const grp of groups) {
        const visualCenter =
          grp.reduce((sum, g) => sum + (g.x - (g.fontSize ?? pFont) * 0.45), 0) /
          Math.max(1, grp.length);
        const colIdx = nearestColumnIndex(visualCenter, numCols);
        colBuckets[colIdx]?.push(...grp);
      }
      for (let c = 0; c < numCols.length; c += 1) {
        const bucket = (colBuckets[c] ?? []).sort((a, b) => a.x - b.x);
        colHeaders[c] = joinWrappedHeaderFragments(
          bucket.map((g) => g.text),
          false,
        );
      }
    }
  } else {
    // Horizontal multi-line column headers (e.g. Menominee SOVC and standard tabular PDFs).
    const horizHeaderGlyphs = subItems.filter(
      (g) =>
        !g.rotated &&
        g.x >= labelSplitX - 14 &&
        g.y <= py + 28 &&
        g.y > firstDataRowY + 4 &&
        (g.fontSize ?? pFont) <= pFont + 1.5 &&
        !SOV_COUNT_OR_PCT_CELL_RE.test(g.text) &&
        !SOV_PAGE_FURNITURE_RE.test(g.text) &&
        parseVoteFor(g.text) === null,
    );
    if (horizHeaderGlyphs.length === 0) return null;
    for (const g of horizHeaderGlyphs) {
      if (g.y + 4 > headerTopY) headerTopY = g.y + 4;
    }
    const headerRows: { y: number; items: PdfGlyph[] }[] = [];
    for (const g of [...horizHeaderGlyphs].sort((a, b) => b.y - a.y || a.x - b.x)) {
      const existing = headerRows.find((r) => Math.abs(r.y - g.y) <= 2.5);
      if (existing === undefined) headerRows.push({ y: g.y, items: [g] });
      else existing.items.push(g);
    }
    const colBuckets: { y: number; text: string }[][] = Array.from(
      { length: numCols.length },
      () => [],
    );
    for (const row of headerRows.sort((a, b) => b.y - a.y)) {
      for (const cell of mergeAdjacentRowGlyphs(row.items, 8)) {
        const center = (cell.x + cell.endX) / 2;
        const colIdx = nearestColumnIndex(center, numCols);
        colBuckets[colIdx]?.push({ y: row.y, text: cell.text });
      }
    }
    for (let c = 0; c < numCols.length; c += 1) {
      const bucket = (colBuckets[c] ?? []).sort((a, b) => b.y - a.y);
      colHeaders[c] = joinWrappedHeaderFragments(
        bucket.map((b) => b.text),
        true,
      );
    }
  }

  // Group left-column label glyphs strictly below the header region.
  const labelGlyphs = bodyHorizontal.filter(
    (g) =>
      g.x < labelSplitX &&
      (hasRotatedHeaders || g.y <= firstDataRowY + 12) &&
      !SOV_FIRST_COL_HEADER_RE.test(g.text),
  );
  const labelLines: { y: number; text: string }[] = [];
  {
    const grouped: { y: number; items: PdfGlyph[] }[] = [];
    for (const g of [...labelGlyphs].sort((a, b) => b.y - a.y || a.x - b.x)) {
      const existing = grouped.find((r) => Math.abs(r.y - g.y) <= 2.5);
      if (existing === undefined) grouped.push({ y: g.y, items: [g] });
      else existing.items.push(g);
    }
    for (const r of grouped.sort((a, b) => b.y - a.y)) {
      const text = [...r.items]
        .sort((a, b) => a.x - b.x)
        .map((i) => i.text)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim();
      if (text !== '') labelLines.push({ y: r.y, text });
    }
  }

  // Attach left-column label lines to their corresponding numeric rows (handling both aligned
  // rows and 2-line wrapped labels whose numeric values sit vertically centered between lines).
  const rowLabels: { y: number; text: string }[][] = dataRows.map(() => []);
  const unattached: { y: number; text: string }[] = [];
  for (const lbl of labelLines) {
    let alignedIdx = -1;
    let bestDist = 3.0;
    for (let r = 0; r < dataRows.length; r += 1) {
      const d = Math.abs(lbl.y - (dataRows[r]?.y ?? 0));
      if (d <= bestDist) {
        bestDist = d;
        alignedIdx = r;
      }
    }
    if (alignedIdx !== -1) {
      rowLabels[alignedIdx]?.push(lbl);
    } else {
      unattached.push(lbl);
    }
  }

  for (const lbl of unattached) {
    if (SOV_SECTION_ONLY_LABEL_RE.test(lbl.text)) continue;
    // If the numeric row directly above ends with a hyphen (e.g. "Alpena County Michigan -")
    // and this unattached label is its wrapped "Total" / "County)" tail, attach it strictly to
    // the row above rather than letting it drift to the row below.
    let bestIdx = -1;
    let bestDist = 11.5;
    for (let r = 0; r < dataRows.length; r += 1) {
      const rowY = dataRows[r]?.y ?? 0;
      const d = Math.abs(lbl.y - rowY);
      if (lbl.y < rowY && d <= 14) {
        const aboveText = (rowLabels[r] ?? [])
          .map((e) => e.text)
          .join(' ')
          .trim();
        if (
          (aboveText.endsWith('-') && /^(?:Michigan\s*[-–—]\s*)?Total:?$/iu.test(lbl.text)) ||
          (/\([^)]*$/u.test(aboveText) && /^[^()]*\)$/u.test(lbl.text))
        ) {
          bestIdx = r;
          bestDist = 0;
          break;
        }
      }
      if (d <= bestDist) {
        bestDist = d;
        bestIdx = r;
      }
    }
    if (bestIdx === -1) continue;
    const existing = rowLabels[bestIdx] ?? [];
    const existingText = existing.map((e) => e.text).join(' ');
    // Never glue a precinct heading onto a counting-group mode row ("Election Day", "Early Voting")
    // or onto an already complete "County - Total" row.
    if (
      existing.length > 0 &&
      (SOV_MODE_ROW_RE.test(existingText) ||
        /^Total$/iu.test(existingText) ||
        /^County\s*[-–—]\s*Total$/iu.test(existingText))
    ) {
      continue;
    }
    existing.push(lbl);
  }

  const out: string[] = [];
  out.push(['Precinct', ...colHeaders].join('\t'));
  for (let r = 0; r < dataRows.length; r += 1) {
    const row = dataRows[r];
    if (row === undefined) continue;
    const labelParts = (rowLabels[r] ?? []).sort((a, b) => b.y - a.y);
    const label = labelParts
      .map((p) => p.text)
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim();
    const vals: string[] = Array.from({ length: numCols.length }, () => '');
    for (const cell of row.cells) {
      const center = cell.x + cell.width / 2;
      const colIdx = nearestColumnIndex(center, numCols);
      const prev = vals[colIdx] ?? '';
      vals[colIdx] = prev === '' ? cell.text : `${prev} ${cell.text}`;
    }
    out.push([label, ...vals].join('\t'));
  }

  return { lines: out, headerTopY };
}

function reconstructRotatedOverflowPage(items: readonly PdfGlyph[]): readonly string[] | null {
  const rotatedHeaders = items.filter((g) => g.rotated).sort((a, b) => a.x - b.x || a.y - b.y);
  if (rotatedHeaders.length === 0) return null;
  const headerY = rotatedHeaders[0]?.y ?? 0;
  // Require rotated headers to share one horizontal header band.
  const bandRotated = rotatedHeaders.filter((g) => Math.abs(g.y - headerY) <= 22);
  if (bandRotated.length === 0) return null;

  const bodyNumeric = items.filter(
    (g) =>
      !g.rotated &&
      g.y < headerY - 4 &&
      !SOV_PAGE_FURNITURE_RE.test(g.text) &&
      SOV_COUNT_OR_PCT_CELL_RE.test(g.text),
  );
  if (bodyNumeric.length === 0) return null;

  const numCols = clusterNumericColumns(bodyNumeric);
  if (numCols.length === 0) return null;

  const dataRows: { y: number; cells: PdfGlyph[] }[] = [];
  for (const g of [...bodyNumeric].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const existing = dataRows.find((r) => Math.abs(r.y - g.y) <= 2.5);
    if (existing === undefined) dataRows.push({ y: g.y, cells: [g] });
    else existing.cells.push(g);
  }
  dataRows.sort((a, b) => b.y - a.y);

  const pFont = bandRotated[0]?.fontSize ?? 8;
  const groups: PdfGlyph[][] = [];
  for (const g of bandRotated) {
    const prevGroup = groups.at(-1);
    const prev = prevGroup?.at(-1);
    const gap = prev !== undefined ? g.x - prev.x : Number.POSITIVE_INFINITY;
    const lineStep = Math.max(prev?.fontSize ?? pFont, g.fontSize ?? pFont);
    const prevEndsCol = prev !== undefined && SOV_HEADER_BREAK_AFTER_RE.test(prev.text);
    if (prevGroup !== undefined && !prevEndsCol && gap <= lineStep * 2.05) {
      prevGroup.push(g);
    } else {
      groups.push([g]);
    }
  }
  const colHeaders: string[] = Array.from({ length: numCols.length }, () => '');
  if (groups.length === numCols.length) {
    for (let c = 0; c < groups.length; c += 1) {
      colHeaders[c] = joinWrappedHeaderFragments(
        (groups[c] ?? []).map((g) => g.text),
        false,
      );
    }
  } else {
    const colBuckets: PdfGlyph[][] = Array.from({ length: numCols.length }, () => []);
    for (const grp of groups) {
      const visualCenter =
        grp.reduce((sum, g) => sum + (g.x - (g.fontSize ?? pFont) * 0.45), 0) /
        Math.max(1, grp.length);
      const colIdx = nearestColumnIndex(visualCenter, numCols);
      colBuckets[colIdx]?.push(...grp);
    }
    for (let c = 0; c < numCols.length; c += 1) {
      const bucket = (colBuckets[c] ?? []).sort((a, b) => a.x - b.x);
      colHeaders[c] = joinWrappedHeaderFragments(
        bucket.map((g) => g.text),
        false,
      );
    }
  }

  // On a right-overflow page (no Precinct column printed), Dominion still prints the exact same
  // row sequence ending in [<County> - Total, Cumulative, Cumulative - Total, County - Total].
  // Detect that trailing grand-total row when the last row matches the sum of the preceding rows
  // (excluding the duplicated county/cumulative subtotals).
  const out: string[] = [];
  const aboveItems = items.filter(
    (g) => !g.rotated && g.y > headerY + 12 && !SOV_PAGE_FURNITURE_RE.test(g.text),
  );
  out.push(...groupHorizontalLinesPlain(aboveItems));
  out.push(['Precinct', ...colHeaders].join('\t'));

  const rowValues = dataRows.map((row) => {
    const vals: string[] = Array.from({ length: numCols.length }, () => '');
    for (const cell of row.cells) {
      const colIdx = nearestColumnIndex(cell.x + cell.width / 2, numCols);
      const prev = vals[colIdx] ?? '';
      vals[colIdx] = prev === '' ? cell.text : `${prev} ${cell.text}`;
    }
    return vals;
  });

  // Check if the trailing 4 rows follow Dominion's [CountySubtotal, Cumulative, CumulativeSubtotal, CountyTotal]
  // pattern (last row equals row N-4 + row N-3 and row N-2 equals row N-3).
  const n = rowValues.length;
  const parsedVals = rowValues.map((rv) => rv.map((v) => parseSovCellInteger(v)));
  let countyTotalIdx = -1;
  let skipSubtotalIndices = new Set<number>();
  if (n >= 4) {
    const last = parsedVals[n - 1] ?? [];
    const cumTot = parsedVals[n - 2] ?? [];
    const cumRow = parsedVals[n - 3] ?? [];
    const subTot = parsedVals[n - 4] ?? [];
    const matchesPattern =
      last.length === numCols.length &&
      last.every((v, idx) => {
        const s = subTot[idx];
        const c = cumRow[idx];
        const ct = cumTot[idx];
        if (
          v === null ||
          s === null ||
          s === undefined ||
          c === null ||
          c === undefined ||
          ct === null ||
          ct === undefined
        ) {
          return false;
        }
        return ct === c && v === s + c;
      });
    if (matchesPattern) {
      countyTotalIdx = n - 1;
      skipSubtotalIndices = new Set([n - 4, n - 2]);
    }
  }

  for (let r = 0; r < n; r += 1) {
    const vals = rowValues[r] ?? [];
    if (r === countyTotalIdx) {
      out.push(['County - Total', ...vals].join('\t'));
    } else if (skipSubtotalIndices.has(r)) {
      out.push(['Section - Total', ...vals].join('\t'));
    } else {
      out.push([`Overflow Row ${String(r + 1)}`, ...vals].join('\t'));
    }
  }
  return out;
}

function extractDominionSovPageLines(items: readonly PdfGlyph[]): readonly string[] | null {
  const precinctHeaders = items
    .filter((g) => !g.rotated && SOV_PDF_PRECINCT_HEADER_RE.test(g.text))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  if (precinctHeaders.length === 0) {
    return reconstructRotatedOverflowPage(items);
  }

  // Group Precinct headers into horizontal bands (2 side-by-side Precincts share the same band).
  const bands: PdfGlyph[][] = [];
  for (const ph of precinctHeaders) {
    const existing = bands.find((b) => Math.abs((b[0]?.y ?? 0) - ph.y) <= 5);
    if (existing !== undefined) {
      existing.push(ph);
    } else {
      bands.push([ph]);
    }
  }
  for (const b of bands) b.sort((a, b) => a.x - b.x);
  bands.sort((a, b) => (b[0]?.y ?? 0) - (a[0]?.y ?? 0));

  const out: string[] = [];
  let emittedAnyTable = false;
  let upperBoundY = Number.POSITIVE_INFINITY;

  for (let bIdx = 0; bIdx < bands.length; bIdx += 1) {
    const band = bands[bIdx] ?? [];
    const firstPh = band[0];
    if (firstPh === undefined) continue;
    const bandY = firstPh.y;

    // Determine bottom boundary of this table band (stopping above the next band's contest title).
    let lowerBoundY = Number.NEGATIVE_INFINITY;
    const nextBand = bands[bIdx + 1];
    if (nextBand?.[0] !== undefined) {
      const nextY = nextBand[0].y;
      // The next contest title sits in the horizontal strip between the two tables (typically
      // large font >= 11 pt, or above nextY + 28).
      const nextTitles = items.filter(
        (g) =>
          !g.rotated &&
          g.y < bandY - 20 &&
          g.y > nextY + 18 &&
          ((g.fontSize ?? 8) >= 10.5 || parseVoteFor(g.text) !== null),
      );
      if (nextTitles.length > 0) {
        lowerBoundY = Math.max(...nextTitles.map((t) => t.y)) + 2;
      } else {
        lowerBoundY = nextY + 25;
      }
    }

    const bandItems = items.filter((g) => g.y <= upperBoundY && g.y > lowerBoundY);

    // Split into side-by-side sub-tables when 2+ Precinct headers sit >= 80 pt apart horizontally.
    const distinctHeaders: PdfGlyph[] = [];
    for (const ph of band) {
      const prev = distinctHeaders.at(-1);
      if (prev === undefined || ph.x - prev.x >= 80) {
        distinctHeaders.push(ph);
      }
    }

    const subResults: { readonly lines: readonly string[]; readonly headerTopY: number }[] = [];
    for (let s = 0; s < distinctHeaders.length; s += 1) {
      const ph = distinctHeaders[s];
      if (ph === undefined) continue;
      // Rotated header baselines sit at the right edge of their glyph band, so split slightly
      // tighter (ph.x - 2) for rotated headers so the previous sub-table's rightmost rotated
      // label (e.g. "Registered Voters") never leaks into the right sub-table.
      const minX = s === 0 ? Number.NEGATIVE_INFINITY : ph.x - 2;
      const nextPh = distinctHeaders[s + 1];
      const maxX = nextPh !== undefined ? nextPh.x - 2 : Number.POSITIVE_INFINITY;
      const subItems = bandItems.filter((g) => {
        const gx = g.rotated ? g.x - (g.fontSize ?? 8) * 0.5 : g.x;
        return gx >= minX && gx < maxX;
      });
      const res = reconstructSovSubTable(ph, subItems);
      if (res !== null) subResults.push(res);
    }

    if (subResults.length === 0) {
      upperBoundY = lowerBoundY;
      continue;
    }

    const tableHeaderTopY = Math.max(...subResults.map((r) => r.headerTopY));
    const aboveItems = bandItems.filter(
      (g) =>
        !g.rotated &&
        !SOV_PAGE_FURNITURE_RE.test(g.text) &&
        (g.y > tableHeaderTopY || ((g.fontSize ?? 8) >= 12 && g.y >= bandY - 5)),
    );
    out.push(...groupHorizontalLinesPlain(aboveItems));
    for (const res of subResults) {
      out.push(...res.lines);
      emittedAnyTable = true;
    }

    upperBoundY = lowerBoundY;
  }

  return emittedAnyTable ? out : null;
}

function groupColumnLines(items: readonly PdfGlyph[]): readonly string[] {
  const sovLines = extractDominionSovPageLines(items);
  if (sovLines !== null) return sovLines;
  return groupHorizontalLinesPlain(items);
}

// --- Election-Night Guard ------------------------------------------------------------------------

const UNOFFICIAL_BANNER =
  /\b(?:unofficial|semi-?official|incomplete|test\s+deck|sample\s+ballot)\b/iu;
const WRITEIN_UNOFFICIAL_CLAUSE =
  /\b(?:unofficial\s+write[- ]?ins?(?:\s+(?:votes?|totals?|candidates?))?|write[- ]?ins?(?:\s+(?:votes?|totals?|candidates?))?\s*(?:\(\s*unofficial\s*\)|[-–—:/]\s*unofficial\b|\bunofficial\b))\b/giu;
const PRELIMINARY_BANNER = /\b(?:preliminary|draft\s+results?|unverified)\b/iu;
const ELECTION_NIGHT_BANNER = /\belection\s+night\b/iu;
const EXPLICIT_CERTIFIED_BANNER =
  /\b(?:official\s+(?:results?|summary|canvass|final|certified|statement|abstract|election\s+results?)|certified\s+(?:official|final|canvass|results?|statement|abstract|election)|final\s+official|official\s+final|final\s+results\s+for\s+canvassing\s+authority|canvassing\s+authority|certificate\s+of\s+(?:the\s+)?election(?:\s+results?)?|certification\s+of\s+(?:the\s+)?(?:(?:town|city|borough|municipal)\s+)?(?:clerk|official\s+results?|election(?:\s+results?)?)|canvass\s+board\s+(?:report|results?|certificate)|certifying\s+(?:and\s+declaring\s+)?the\s+results)\b|^\s*official\s*$/imu;
const POST_CANVASS_OVERRIDE =
  /\b(?:official\s+(?:canvass|(?:election\s+)?results?|final\s+results?|certified)|certified\s+(?:official|final|canvass|results?)|final\s+certified|final\s+results\s+for\s+canvassing\s+authority|canvassing\s+authority|certificate\s+of\s+(?:the\s+)?election(?:\s+results?)?|certification\s+of\s+(?:the\s+)?(?:(?:town|city|borough|municipal)\s+)?(?:clerk|official\s+results?|election(?:\s+results?)?)|canvass\s+board\s+(?:report|results?|certificate)|certifying\s+(?:and\s+declaring\s+)?the\s+results)\b/iu;

/** Removes write-in rows/labels where `unofficial` refers only to uncertified write-ins. */
function stripWriteInUnofficialMentions(text: string): string {
  return text
    .split(/\r?\n/u)
    .map((line) =>
      /\bwrite[- ]?ins?\b/iu.test(line) && /\bunofficial\b/iu.test(line)
        ? line.replace(WRITEIN_UNOFFICIAL_CLAUSE, ' ').replace(/\bunofficial\b/giu, ' ')
        : line,
    )
    .join('\n');
}

/**
 * Evaluates whether a canvass PDF's header/text passes the election-night guard.
 * Rejects `UNOFFICIAL`, `PRELIMINARY`, and `ELECTION NIGHT` reports unless explicitly marked
 * certified/official post-canvass (and never accepts any document labeled `UNOFFICIAL` or
 * `PRELIMINARY`). Ignores the word `unofficial` when it appears strictly inside a write-in line.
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
  const sampleForUnofficial = stripWriteInUnofficialMentions(sample);
  const hasUnofficial = UNOFFICIAL_BANNER.test(sampleForUnofficial);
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
const SHORT_TERM_RE =
  /\b(?:short\s+term|1[- ]?year\s+term|one[- ]?year\s+term|2[- ]?year\s+term|two[- ]?year\s+term|2\s*-?\s*yr)\b/iu;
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
  /\s*\b(?:Candidate|Choice)\s+(?:Party\s+)?(?:TOTAL|Election\s+Day|Absentee|Early(?:\s+Voting)?|Mail(?:-In)?|Provisional|Question(?:ed)?|Vote\s*%|Total)(?:\b|$).*$/giu,
  /\s*\bTOTAL\s+(?:VOTE\s*%|(?:Election(?:\s+Day)?|Absentee|Early(?:\s+Voting)?|Mail(?:-In)?|Provisional)\b).*$/giu,
  /\s*\bVOTE\s*%\s+(?:Election(?:\s+Day)?|Absentee|Early(?:\s+Voting)?|Mail(?:-In)?|Provisional)\b.*$/giu,
  /\s*\b(?:Early(?:\s+Voting)?|Absentee|Election\s+Day|Provisional)\s+(?:Early(?:\s+Voting)?|Absentee|Election\s+Day|Provisional|TOTAL|VOTE\s*%)\b.*$/giu,
  // Running Hart/county page headers leaked onto the first contest of a page
  /^(?:State\s+(?:and\s+Federal\s+)?Primary\s+and\s+County\s+General|Official\s+Precinct\s+Results|Cumulative\s+Results\s+Report|Final\s+Results\s+for\s+Canvassing\s+Authority)\s+/giu,
  // Leading precinct-section prefix accidentally attached to a contest heading
  /^(?:(?:Voting|Election)\s+)?(?:Precinct|Pct\.?)\s+[0-9A-Za-z#-]+(?:\s*[-–—:]\s*|\s+)(?=(?:County|District|State|U\.?S\.?|United\s+States|City|Town|Village|School|Governing|Board|Justice|Judge|Sheriff|Clerk|Treasurer|Assessor|Tax|Constable|Commissioner|Council|Mayor|Supervisor|Trustee|Director|Attorney|Appraisal|Fire|Water|Hospital|Utility)\b)/giu,
  // Continued / trailing bare Write-in
  /\s*(?:\(\s*Continued\s*\)|-\s*Continued\b|\bContinued\b|\bCont\.)\s*/giu,
  /\s+Write-?in\s*$/giu,
];

const OFFICE_TITLE_CUE_RE =
  /\b(?:commissioner|constable|justice|judge|chair(?:man|woman|person)?|committeem(?:an|en)|committeewom(?:an|en)|committeeperson|trustee|director|council|alder(?:man|woman|person)?|supervisor|board|clerk|treasurer|sheriff|assessor|collector|attorney|mayor|representative|senator|governor|comptroller|auditor|recorder|coroner|surveyor|inspector|superintendent|prosecutor|president|member|seat|place|position)\b/iu;

const PRECINCT_SECTION_LINE_RE =
  /^(?:(?:Voting|Election)\s+)?(?:Precinct|Pct\.?|Box)\s+(?:#\s*)?[0-9A-Za-z][0-9A-Za-z.#/-]*(?:\s*[-–—:,]\s*[A-Za-z0-9 .,'()&#/-]+)?$/iu;

/**
 * True when a line is a standalone precinct section divider (e.g. `Precinct 101`, `Pct. 4 - Oak Ridge`)
 * rather than an office title (e.g. `County Commissioner, Precinct 2` or `Constable Precinct 1`).
 */
function isPrecinctSectionLine(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed === '' || OFFICE_TITLE_CUE_RE.test(trimmed) || parseVoteFor(trimmed) !== null) {
    return false;
  }
  return PRECINCT_SECTION_LINE_RE.test(trimmed);
}

/**
 * Removes running page headers, footers, timestamps, column-header leaks, and metadata lines from
 * a parsed contest title without swallowing real contest text. Returns `''` if nothing remains
 * after stripping page furniture so callers can withhold the contest rather than emit an empty title.
 */
export function cleanCanvassContestTitle(rawTitle: string): string {
  let cleaned = cleanSharedCanvassContestTitle(rawTitle);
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
  NPA: 'NP',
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
  UST: 'UST',
  'U.S. TAXPAYERS': 'UST',
  WCP: 'WCP',
  WC: 'WCP',
  'WORKING CLASS': 'WCP',
  NLP: 'NLP',
  NL: 'NLP',
  'NATURAL LAW': 'NLP',
});

/** Normalizes a party token into CitizenRun's canonical short code (`REP`, `DEM`, `LIB`, `IND`, `NP`, etc.). */
export function normalizePartyCode(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw.replace(/[().]/gu, '').replace(/\s+/gu, ' ').trim().toUpperCase();
  if (cleaned === '') return null;
  return PARTY_CANONICAL[cleaned] ?? null;
}

const PREFIX_PARTY_RE =
  /^(?:(?<partyUpper>REP|DEM|LIB|LBT|IND|NP|NPA|NON|GRN|CON|CST|UNA|BYP|LMN|NWP|AFP|UST|WCP|WC|NLP|NL)\s+(?<restUpper>.+)|(?<partyTitle>Rep|Dem|Lib|Lbt|Ind|Non|Grn|Con|Cst|Lmn|Nwp|Afp|Ust|Wcp|Nlp)\s+(?<restTitle>[A-Z][A-Za-z.'"-]+\s+.+))$/u;
const PAREN_PARTY_RE =
  /^(?<rest>.+?)\s*\((?<party>REP|DEM|LIB|LBT|IND|NP|NPA|NON|GRN|CON|CST|UNA|BYP|LMN|NWP|AFP|UST|WCP|WC|NLP|NL|Republican|Democratic|Democrat|Libertarian|Independent|Non-?Partisan|Green|Constitution)\)$/iu;
const TRAILING_PARTY_RE =
  /^(?<rest>.+?)\s+(?<party>REP|DEM|LIB|LBT|IND|NP|NPA|NON|GRN|CON|CST|UNA|BYP|LMN|NWP|AFP|UST|WCP|WC|NLP|NL|Republican|Democratic|Libertarian|Independent|Non-?Partisan)$/iu;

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
  /^(?:Summary\s+Results\s+Report(?:\s+.*)?|Cumulative\s+Results(?:\s+Report)?(?:\s+(?:Election\s+Night|Run\s+Time|Run\s+Date|Official|[-–—]).*)?|Election\s+Summary(?:\s+Report)?(?:\s*[-–—].*)?|Precinct\s+Summary\b.*|Statement\s+of\s+Votes\s+Cast(?:\s*[-–—].*)?|Final\s+Results\s+for\s+Canvassing\s+Authority(?:\s*[-–—].*)?|Official\s+(?:Results|Summary|Canvass(?:\s+(?:Summary|Report|Results))?|Final(?:\s+Results)?|Election\s+(?:Results|Summary))(?:\s*[-–—].*)?|Certified\s+(?:Official|Final|Canvass|Results)(?:\s+\d{1,2}\/\d{1,2}\/\d{2,4}|\s*[-–—].*)?|Final\s+Official(?:\s*[-–—].*)?|Page:?\s+\d+(?:\s+of\s+\d+)?|\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?|Run\s+Time(?:\s+.*)?|Run\s+Date(?:\s+.*)?|Report\s+Date.*|Last\s+Updated:.*|Report\s+generated.*|Printed\s+on.*|Canvass\s+Date.*|Registered\s+Voters(?:\s*[-–—:].*|\s+.*)?|Ballots\s+Cast(?:\s*[-–—:].*|\s+.*)?|Voters\s+Cast\b.*|Voter\s+Turnout(?:\s*[-–—:].*|\s+.*)?|Turnout(?:\s*[-–—:].*|\s+.*)?|Precincts\s+Reporting(?:\s+.*)?|Precincts\s+Reported(?:\s+.*)?|Precincts\s+Counted(?:\s+.*)?|Precincts\s+Complete(?:\s+.*)?|Precincts\s+Partially\s+Reported(?:\s+.*)?|Precincts\s+Voters\s+Counted(?:\s+.*)?|Election\s+Districts?\s+(?:Reported|Reporting|Counted)(?:\s+.*)?|Election\s+Day\s+Precincts\s+Reporting(?:\s+.*)?|Absentee\s*\/\s*Early\s+Precincts\s+Reporting(?:\s+.*)?|Times\s+Cast(?:\s+.*)?|Times\s+Counted(?:\s+.*)?|Times\s+Blanked(?:\s+.*)?|Number\s+of\s+Precincts(?:\s+.*)?|Total\s+Ballots(?:\s+Cast)?(?:\s+.*)?|Total\s+Number\s+of\s+Voters(?:\s+.*)?|Electionware(?:\s+.*)?|Dominion\s+Voting.*|Hart\s+InterCivic.*|Verity\b.*|Statistics\b.*|STATISTICS\b.*|State\s+of\s+[A-Za-z ]+|[A-Z]{2}\s+[A-Za-z .'-]+\s+\d{6}\s+(?:General|Primary|Special)\s+Election\S*|(?:20\d{2}\s+)?(?:General|Primary|Special)\s+Election\s+\d+\s+Last\s+Updated:.*|[A-Za-z .'-]+\s+County(?:\s+Board\s+of\s+Elections)?\s+(?:Summary|Cumulative|Election|Official)\s+(?:Results|Summary)(?:\s+Report)?|[A-Za-z .'-]+\s+County\s+20\d{2}\s+(?:General|Primary|Special)\s+Election.*Summary\s+Results\s+Report|[A-Za-z .'-]+\s+County(?:,\s*[A-Z]{2})?\s+(?:20\d{2}\s+)?(?:General|Primary|Special)\s+Election(?:\s+(?:Summary|Official|Results|Canvass).*)?)$/iu;

const LEADING_PAGE_FURNITURE_RE =
  /^(?:(?:Page\s+\d+(?:\s+of\s+\d+)?|Run\s+Time\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?|Run\s+Date\s+\d{1,2}\/\d{1,2}\/\d{2,4}|Cumulative\s+Results(?:\s+Report)?|Official\s+(?:Canvassed\s+)?Results|Certified\s+(?:Official\s+)?Results)\s+)+/iu;

const TRAILING_PAGE_FURNITURE_RE =
  /(?:\s+(?:Page\s+\d+(?:\s+of\s+\d+)?|Official\s+(?:Canvassed\s+)?Results|Cumulative\s+Results(?:\s+Report)?))+$/iu;

const TURNOUT_RATIO_LINE_RE =
  /^[\d,]+\s+of\s+[\d,]+(?:\s*=\s*\d{1,3}(?:\.\d+)?%|\s*\(\d{1,3}(?:\.\d+)?%\))?$/iu;

const PAGE_FOOTER_RE =
  /^(?:.*\b\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*\d{2,4}\b.*\b(?:Page:?\s+)?\d+\s+of\s+\d+|Page:?\s*\d+\s+of\s+\d+\s+\d{1,2}\/\d{1,2}\/\d{2,4}.*|.*-\s*(?:Page:?\s+)?\d+\s+of\s+\d+|\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?(?:\s+[A-Z]{2,4})?|\d+\s+of\s+\d+\s*=\s*[\d.]+%\s*\d{1,2}\/\d{1,2}\/\d{2,4})$/iu;

const COUNTY_LOCATION_HEADER_RE =
  /^[A-Za-z][A-Za-z .'-]+\s+(?:County|Parish|Borough)(?:,\s+[A-Za-z][A-Za-z .]+)?(?:\s*[-–—]\s*(?:Official|Certified|General|Primary|Special|Summary|Results|Canvass).*)?$/iu;

const HEADING_TRAILING_NUMBER_RE =
  /\b(?:District|Dist\.?|Distr\.?|Subdistrict|Subdist\.?|Sub-?Dist\.?|Subdivision|Sub-?Division|Subdiv\.?|Sub-?Div\.?|SubD\.?|Ward|Precinct|Pct\.?|Division|Div\.?|Position|Pos\.?|Seat|Zone|Area|Unit|Circuit|Judicial|School\s+District|Sch\.?\s*Dist\.?|SD|ESU|NRD|PPD|No\.?|#|Term|Year|Class|Group|Place|Office|Section|Court|Trustee\s+Area|Board\s+Member|Measure|Proposition|Prop\.?|Amendment|Initiative|Question|Referendum|Township|Twp\.?|City|Village|Borough)\s+\d{1,4}$/iu;

const TRAILING_YEAR_HEADING_RE = new RegExp(
  `(?:\\b${MONTH_PAT}\\s+\\d{1,2},?\\s+|\\b(?:General|Primary|Special|Regular|Municipal|Consolidated|Election|Canvass|Official|Certified|Results|Summary|Abstract|Report|Term(?:\\s+Ending|\\s+Expiring)?)\\b.*\\s+)(?:19\\d{2}|20\\d{2})$`,
  'iu',
);

const DATE_LINE_RE =
  /^(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}|\d{1,2}\/\d{1,2}\/(?:19|20)\d{2})$/iu;

const ELECTION_HEADER_LINE_RE =
  /^(?:(?:(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s*\d{4}\s+)?(?:20\d{2}\s+)?(?:General|Primary|Special|Regular|Municipal|Consolidated|Runoff)\s+Election(?:\s+(?:20\d{2}|Results|Summary|Canvass|Abstract))?(?:\s*[-–—]\s*(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*\d{4})?|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2}\s+(?:General|Primary|Special|Regular|Municipal|Consolidated|Runoff)\s+Election.*|(?:Unofficial|Official|Certified)\s+(?:(?:20\d{2}\s+)?(?:General|Primary|Special|Regular|Municipal|Consolidated)\s+)?Election.*)$/iu;

const PAGE_HEAD_END_RE =
  /^(?:Registered\s+Voters\s+[\dO,. ]+\s*-\s*Total\s+Ballots|-?\s*Write-in\s+Ballots\s+\d|\d+\s+of\s*\d+\s+Precinc[a-z]*\s+Reporting|Voters\s+Cast:\s*[\d,]+\s+of|Election\s+Night\s+Polling\s+Places\s+Reporting|Summary\s+For\s+Jurisdiction\s+Wide,\s+All\s+Counters,\s+All\s+Races)/iu;
const WRAPPED_PARTY_RE = /^\((REP|DEM|LIB|IND|GRN|CST|CON|NP|WI|W)\)$/iu;

const FOUR_MODE_SUMMARY_HEADER_RE =
  /^(?:Choice\s+Party\s+)?Precinct\s+Absentee\s+Early\s+Voting\s+Total$/iu;
const PRECINCT_MODE_HEADER_NO_TOTAL_RE =
  /^(?:(?:Choice|Candidate)\s+)?(?:Party\s+)?Precinct(?:\s+Absentee)?(?:\s+Early\s+Voting)?$/iu;
const STRAIGHT_PARTY_TICKET_RE = /^straight\s+party(?:\s+(?:ticket|voting))?\b/iu;
const CONTEST_BALLOTS_CAST_LABEL_RE =
  /^(?:Ballots\s+Cast|Total\s+Ballots(?:\s+Cast)?|Times\s+Cast|Times\s+Counted|Voters\s+Cast)$/iu;
const CONTEST_BALLOTS_META_RE =
  /^(?:Ballots\s+Cast|Total\s+Ballots(?:\s+Cast)?|Times\s+Cast|Times\s+Counted|Voters\s+Cast)\s*[:.]?\s*([\d,]+)(?:\s*(?:of|\/)\s*[\d,]+)?(?:\s*\(?[\d.]+%\)?)?$/iu;

const PRECINCT_COLUMNS_HEADER_RE =
  /^(?:(?:Candidate|Choice)\s+)?(?:Party\s+)?(?:(?:Total|TOTAL)\s+)?(?:(?:Precinct|Pct\.?|Ward)\s*[A-Za-z0-9#-]+\s*){2,}(?:Total|TOTAL)?$/iu;
const INLINE_TOTAL_NEXT_TITLE_RE =
  /^(?:Total\s+Votes(?:\s+Cast)?|Cast\s+Votes)\s*[:.]?\s*(?<total>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?\s+(?<nextTitle>[A-Za-z][A-Za-z0-9 .,'()/&#-]{3,})$/iu;
const COLUMN_HEADER_TOKEN_PAT =
  '(?:TOTAL\\s+VOTES|Total(?:\\s+Votes)?|TOTAL|VOTE\\s*%|Vote(?:\\s*%|[-\\s]+By[-\\s]+Mail)|By[-\\s]+Mail|VBM|Votes?|Pct\\.?|Percent|%|Election(?:\\s+Day(?:\\s+Voting)?)?|Day|Early(?:[-\\s/]+(?:Voting|Vote|Grace(?:\\s+Period)?))?|Grace(?:\\s+Period)?|Voting|Absentee(?:\\s+Voting|\\s*\\/\\s*Mail)?|Pre-?Process(?:\\s+[A-Z])?|AV\\s+Counting|AVCB|Mail(?:-In)?|Provision(?:al)?|al|Question(?:ed)?|In-Person|Advance|Polls)';

const COLUMN_HEADER_RE = new RegExp(
  `^(?:(?:Candidate|Choice)\\s+)?(?:Party\\s+)?(?:${COLUMN_HEADER_TOKEN_PAT}(?:\\s+|$))+$`,
  'iu',
);

const CANDIDATE_TOTAL_HEADER_RE = /^(?:Candidate|Choice)\b[^\d]*\bTotal(?:\s+Votes)?$/iu;

function isColumnHeaderLine(line: string): boolean {
  return (
    COLUMN_HEADER_RE.test(line) || (line.length <= 120 && CANDIDATE_TOTAL_HEADER_RE.test(line))
  );
}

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
  /^(?:Write\s*-?\s*In\s+Totals?|Total\s+Write\s*-?\s*Ins?|Write\s*-?\s*Ins?|Write\s*-?\s*In\s+Votes|Write\s*-?\s*In\s*\(Total\)|(?:Un)?Qualified\s+Write\s*-?\s*Ins?|Scattered|Scattering|All\s+Others)$/iu;
const UNRESOLVED_WRITEIN_LABEL_RE =
  /^(?:Not\s+Assigned|Unresolved\s+Write\s*-?\s*In(?:s)?|Write\s*-?\s*In\s*\(Unqualified\)|Write\s*-?\s*In\s*\(Miscellaneous\)|Miscellaneous\s*\(Write\s*-?\s*In\))$/iu;
const NAMED_WRITEIN_RE =
  /^(?:Write-?In\s*[:–—-]\s*(?<nameA>.+)|(?<nameB>.+?)\s*(?:\((?:Write-?In|WI|W)\)|(?:(?:Qualified|Declared)\s+)?Write[- ]?In)|W\/I\s*[:–—-]?\s*(?<nameC>.+)|(?<nameD>.+?)\s+Write-?In|Write-?In\s+(?<nameE>[A-Z].+))$/iu;
const NO_CANDIDATE_FILED_LABEL_RE = /^No\s+Candidate(?:s)?(?:\s+Filed)?(?:\s+On\s+Ballot)?$/iu;
const NO_CANDIDATE_LABEL_RE =
  /^(?:(?:REP|DEM|LIB|LBT|IND|NP|NON|GRN|CON|UNA|Republican|Democratic)\s+)?(?:no\s+candidate(?:\s+filed)?|no\s+candidates?(?:\s+filed)?|none\s+filed)(?:\s+on\s+ballot)?(?:\s*\((?:REP|DEM|LIB|IND|NP|Republican|Democratic)\))?$/iu;

/** True when a ballot row represents an explicit "No Candidate" placeholder (never a person). */
export function isNoCandidatePlaceholder(label: string): boolean {
  const cleaned = label.replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return false;
  return NO_CANDIDATE_LABEL_RE.test(cleaned);
}
const SKIP_NON_CANDIDATE_LABEL_RE =
  /^(?:Blank(?:s|\s+Votes|\s+Ballots)?|Blank\/Void|Spoiled|Void(?:s)?|No\s+Candidate(?:s)?(?:\s+Filed)?(?:\s+On\s+Ballot)?|None\s+of\s+These\s+Candidates|Times\s+(?:Cast|Counted|Blanked)(?:\s*[-–—].*)?|Ballots?\s+Cast(?:\s*[-–—].*)?|Total\s+Ballots(?:\s+Cast)?(?:\s*[-–—].*)?|Registered\s+Voters(?:\s*[-–—].*)?|(?:Voter\s+)?Turnout(?:\s*[-–—].*)?|Precincts?\s+(?:Reported|Reporting|Counted)(?:\s*[-–—].*)?|Residual\s+Votes|Unassigned|Cumulative(?:\s*(?:[-–—]\s*)?Total)?)$/iu;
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

type ParsedPctToken = {
  readonly value: number;
  readonly decimals: number;
};

type NumericRow = {
  readonly label: string;
  readonly counts: readonly number[];
  readonly pcts: readonly ParsedPctToken[];
  readonly totalVote: number;
  readonly rowAddsUp: boolean;
  readonly ambiguousColumns: boolean;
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
  const tokens = line.replace(/\)(?=\d)/gu, ') ').split(/\s+/u);
  if (tokens.length < 2) return null;

  // Walk backwards over trailing numeric / percentage tokens to locate where the label ends.
  let idx = tokens.length - 1;
  const trailing: (
    | { readonly kind: 'int'; readonly value: number }
    | { readonly kind: 'pct'; readonly value: number; readonly decimals: number }
  )[] = [];
  while (idx >= 1) {
    const tok = tokens[idx];
    if (tok === undefined) break;
    if (PERCENT_TOKEN.test(tok)) {
      const rawPct = tok.slice(0, -1);
      const dotIdx = rawPct.indexOf('.');
      const decimals = dotIdx === -1 ? 0 : rawPct.length - dotIdx - 1;
      trailing.unshift({ kind: 'pct', value: Number(rawPct), decimals });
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
  const pcts: ParsedPctToken[] = trailing
    .filter(
      (t): t is { readonly kind: 'pct'; readonly value: number; readonly decimals: number } =>
        t.kind === 'pct',
    )
    .map((t) => ({ value: t.value, decimals: t.decimals }));
  if (counts.length === 0) return null;

  const firstCount = counts[0] ?? 0;
  const lastCount = counts.at(-1) ?? 0;
  const sumAfterFirst = counts.length >= 3 ? counts.slice(1).reduce((a, b) => a + b, 0) : -1;
  const sumBeforeLast = counts.length >= 3 ? counts.slice(0, -1).reduce((a, b) => a + b, 0) : -1;
  // Guard against misreading the last channel column (e.g., Provisional) as the row total when
  // the first column mathematically equals the sum of all remaining columns (Wayne County layout).
  const firstAddsUp =
    counts.length >= 3 && firstCount === sumAfterFirst && lastCount !== sumBeforeLast;
  const lastAddsUp =
    counts.length >= 3 && lastCount === sumBeforeLast && firstCount !== sumAfterFirst;

  const rowSum = counts.length >= 3 && trailing.at(-1)?.kind === 'pct' && pcts.length === 1;
  const rowAddsUp = rowSum && (lastAddsUp || firstAddsUp);

  const label = tokens
    .slice(0, idx + 1)
    .join(' ')
    .replace(/:$/u, '')
    .trim();
  if (label === '' || !/\p{L}/u.test(label)) return null;

  let totalVote: number;
  let ambiguousColumns = false;
  if (counts.length === 1) {
    totalVote = firstCount;
  } else if (firstAddsUp) {
    totalVote = firstCount;
  } else if (lastAddsUp) {
    totalVote = lastCount;
  } else if (totalPos === 'first') {
    totalVote = firstCount;
  } else if (totalPos === 'last') {
    totalVote = lastCount;
  } else {
    // Auto-detect based on single-percentage position or vendor default.
    // Never treat per-column percentages (pcts.length >= 2) as a total-first layout.
    const firstIsFollowedByPct =
      pcts.length === 1 &&
      trailing[0]?.kind === 'int' &&
      trailing[1]?.kind === 'pct' &&
      counts.length >= 2;
    const lastIsFollowedByPct =
      pcts.length === 1 &&
      trailing.at(-1)?.kind === 'pct' &&
      trailing.at(-2)?.kind === 'int' &&
      !firstIsFollowedByPct;
    if (firstIsFollowedByPct) {
      totalVote = firstCount;
    } else if (lastIsFollowedByPct) {
      totalVote = lastCount;
    } else if (vendor === 'dominion' || vendor === 'hart') {
      totalVote = lastCount;
      if (pcts.length >= 2) ambiguousColumns = true;
    } else {
      totalVote = firstCount;
      // Without a header, never silently accept Precinct-only column 1 as Total on ambiguous
      // multi-column rows (e.g. 2-column mode rows, multi-pct mode rows, or symmetric sums).
      if (
        pcts.length >= 2 ||
        counts.length === 2 ||
        (counts.length >= 3 && firstCount === sumAfterFirst && lastCount === sumBeforeLast)
      ) {
        ambiguousColumns = true;
      }
    }
  }

  return { label, counts, pcts, totalVote, rowAddsUp, ambiguousColumns };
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
    /^(?:Precincts\s+(?:Reported|Reporting|Counted)|Election\s+Districts?\s+(?:Reported|Reporting|Counted)|Times\s+(?:Cast|Counted|Blanked))(?:\s*:|\s+\d)/iu.test(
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
  if (ranked.length === 0) return [];
  const topCandidateVotes = ranked[0]?.votes ?? 0;
  // Never promote any winner (including write-ins) when unresolved write-ins reach or exceed
  // the top candidate's or seat-cutoff candidate's votes.
  if (tally.writeInTotal > 0 && tally.writeInTotal >= topCandidateVotes) {
    return [];
  }
  const seats = tally.magnitude !== null && tally.magnitude >= 1 ? tally.magnitude : 1;
  const cutoffVotes = ranked[Math.min(seats, ranked.length) - 1]?.votes ?? 0;
  if (tally.writeInTotal > 0 && tally.writeInTotal >= cutoffVotes) {
    return [];
  }
  return ranked.slice(0, seats).map((c) => c.name);
}

function contestMergeKey(record: CanvassContestRecord): string {
  const termYears = extractTermYears(record.tally.contestName);
  return [
    record.tally.contestName.trim().toLowerCase().replace(/\s+/gu, ' '),
    record.tally.partyText ?? '',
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
  withheld: WithheldCanvassContest[],
): CanvassContestRecord[] {
  // First, check whether any same-key partial fragments split mid-candidate-list across a page
  // break (disjoint candidates where one fragment carries the document's printed total and the
  // sum of both fragments' computed votes equals that printed total).
  const rejoinedRecords: CanvassContestRecord[] = [];
  const consumed = new Set<number>();
  for (let i = 0; i < records.length; i += 1) {
    if (consumed.has(i)) continue;
    const base = records[i];
    if (base === undefined) continue;
    const baseKey = contestMergeKey(base);
    const baseCands = ballotCandidateKeys(base);
    let partnerIdx = -1;
    for (let j = i + 1; j < records.length; j += 1) {
      if (consumed.has(j)) continue;
      const other = records[j];
      if (other === undefined || contestMergeKey(other) !== baseKey) continue;
      const otherCands = ballotCandidateKeys(other);
      if (hasOverlappingBallotCandidates(baseCands, otherCands)) continue;
      const combinedVotes = base.computedTotalVotes + other.computedTotalVotes;
      const docTotal = other.printedTotalVotes ?? base.printedTotalVotes;
      if (docTotal !== null && combinedVotes === docTotal) {
        partnerIdx = j;
        break;
      }
    }
    if (partnerIdx !== -1) {
      const partner = records[partnerIdx];
      if (partner !== undefined) {
        consumed.add(i);
        consumed.add(partnerIdx);
        const docTotal = partner.printedTotalVotes ?? base.printedTotalVotes;
        const acc = new ContestAccumulator(base.tally.contestName, {
          districtText: base.tally.districtText,
          partyText: base.tally.partyText,
          electionLabel: base.tally.electionLabel,
        });
        for (const part of [base, partner]) {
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
        }
        const tally = acc.tally(sourceId, jurisdictionText);
        const computedTotalVotes =
          tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
        rejoinedRecords.push({
          tally,
          flags: base.flags,
          printedTotalVotes: docTotal,
          computedTotalVotes,
          verification:
            docTotal !== null && computedTotalVotes === docTotal
              ? 'verified'
              : 'unverified_no_total',
        });
        continue;
      }
    }
    rejoinedRecords.push(base);
  }

  // Group by exact contest merge key so conflicting Vote-For magnitudes under an identical
  // heading are held back as ambiguous rather than misattributed across terms or seats.
  const byKey = new Map<string, CanvassContestRecord[]>();
  const keyOrder: string[] = [];
  for (const record of rejoinedRecords) {
    const key = contestMergeKey(record);
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, [record]);
      keyOrder.push(key);
    } else {
      existing.push(record);
    }
  }

  // Within each non-conflicting key group, cluster records that overlap on ballot candidates so
  // precinct slices of one contest sum together, while distinct contests with the same heading and
  // same magnitude (such as two separate single-seat wards with disjoint candidates) stay separate.
  const clusters: {
    readonly key: string;
    readonly candidates: Set<string>;
    readonly members: CanvassContestRecord[];
  }[] = [];

  for (const key of keyOrder) {
    const keyGroup = byKey.get(key);
    if (keyGroup === undefined) continue;
    const distinctMagnitudes = new Set(
      keyGroup.map((part) => part.tally.magnitude).filter((m): m is number => m !== null && m > 0),
    );
    if (distinctMagnitudes.size > 1) {
      // Hold back only the conflicting contest group rather than rejecting the whole county PDF.
      for (const part of keyGroup) {
        withheld.push({
          contestName: part.tally.contestName,
          districtText: part.tally.districtText,
          partyText: part.tally.partyText,
          flags: part.flags,
          printedTotalVotes: part.printedTotalVotes,
          computedTotalVotes: part.computedTotalVotes,
          delta:
            part.printedTotalVotes === null
              ? null
              : part.computedTotalVotes - part.printedTotalVotes,
          verification: 'withheld_conflicting_vote_for',
          tally: part.tally,
        });
      }
      continue;
    }

    for (const record of keyGroup) {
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
    // Guard against files (e.g. Pinal/Navajo) that print BOTH a countywide summary AND per-precinct
    // blocks for the same contest: if the largest record's total equals the sum of all other records
    // in the cluster, keep ONLY the complete summary so votes are never double-counted.
    const maxVotes = Math.max(...group.map((part) => part.computedTotalVotes));
    const largest = group.find((part) => part.computedTotalVotes === maxVotes);
    const others = group.filter((part) => part !== largest);
    const othersSum = others.reduce((sum, part) => sum + part.computedTotalVotes, 0);
    if (largest !== undefined && others.length >= 2 && maxVotes > 0 && maxVotes === othersSum) {
      merged.push(largest);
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

  // Reject any partial contest record whose computed total is strictly below the document's
  // verified/printed contest total for the SAME contest (matching normalized contest key AND
  // overlapping ballot candidates, or the record's own printedTotalVotes) so disjoint seats with
  // the same heading stay untouched while partial split fragments never seat a loser.
  const totalRefs: {
    readonly key: string;
    readonly candidates: ReadonlySet<string>;
    readonly total: number;
  }[] = [];
  for (const record of merged) {
    totalRefs.push({
      key: contestMergeKey(record),
      candidates: ballotCandidateKeys(record),
      total: record.printedTotalVotes ?? record.computedTotalVotes,
    });
  }
  for (const w of withheld) {
    if (w.printedTotalVotes === null) continue;
    const key = [
      w.contestName.trim().toLowerCase().replace(/\s+/gu, ' '),
      w.partyText ?? '',
      w.tally.magnitude === null ? '' : String(w.tally.magnitude),
      extractTermYears(w.contestName) === null ? '' : `${String(extractTermYears(w.contestName))}y`,
      w.flags.unexpired ? 'u' : '',
      w.flags.shortTerm ? 's' : '',
      w.flags.special ? 'x' : '',
    ].join('\u0000');
    const candSet = new Set(
      w.tally.candidates.filter((c) => !c.writeIn).map((c) => c.name.trim().toLowerCase()),
    );
    totalRefs.push({ key, candidates: candSet, total: w.printedTotalVotes });
  }
  const finalRecords: CanvassContestRecord[] = [];
  for (const record of merged) {
    const key = contestMergeKey(record);
    const candKeys = ballotCandidateKeys(record);
    let docTotal = record.printedTotalVotes ?? 0;
    for (const ref of totalRefs) {
      if (ref.key !== key) continue;
      if (
        candKeys.size > 0 &&
        ref.candidates.size > 0 &&
        !hasOverlappingBallotCandidates(candKeys, ref.candidates)
      ) {
        continue;
      }
      if (ref.total > docTotal) docTotal = ref.total;
    }
    if (docTotal > 0 && record.computedTotalVotes < docTotal) {
      withheld.push({
        contestName: record.tally.contestName,
        districtText: record.tally.districtText,
        partyText: record.tally.partyText,
        flags: record.flags,
        printedTotalVotes: docTotal,
        computedTotalVotes: record.computedTotalVotes,
        delta: record.computedTotalVotes - docTotal,
        verification: 'withheld_arithmetic_mismatch',
        tally: record.tally,
      });
      continue;
    }
    finalRecords.push(record);
  }
  return finalRecords;
}
type FourModeRow = {
  readonly counts: readonly number[];
  readonly pcts: readonly ParsedPctToken[];
  readonly isWriteIn: boolean;
};

const PAGE_BREAK_MARKER_RE =
  /^(?:Page\s+\d+(?:\s+of\s+\d+)?|Run\s+(?:Time|Date)\b.*|Summary\s+Results\s+Report\b.*|Cumulative\s+Results\s+Report\b.*|Official\s+(?:Results|Canvass|Summary)\b.*)$/iu;

const CONTEST_HEADING_HINT_RE =
  /\b(?:president|senator|representative|governor|mayor|commissioner|council|trustee|supervisor|alder(?:man|woman|person)|judge|justice|magistrate|clerk|treasurer|sheriff|assessor|auditor|coroner|attorney|surveyor|constable|director|school\s+board|board\s+of\s+education|fire\s+dist(?:rict)?|hospital\s+dist(?:rict)?|conservation\s+dist(?:rict)?|precinct\s+committee|proposition|amendment|measure|question|referendum|ballot\s+issue)\b/iu;

/**
 * Finds repeated page-header lines that appear beside page-break/banner markers on multiple pages
 * so vendor page headers never stick to the first contest title of a page. Never flags lines that
 * are genuine contest headings (e.g. followed by `Vote For N` or a numeric tally row, or naming an
 * elected office/ballot measure).
 */
function detectRepeatedPageHeaders(lines: readonly string[]): ReadonlySet<string> {
  const counts = new Map<string, number>();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined || line === '') continue;
    if (parseVoteFor(line) !== null) continue;
    if (CONTEST_HEADING_HINT_RE.test(line)) continue;
    const nextLine = lines[i + 1] ?? '';
    if (parseVoteFor(nextLine) !== null || parseNumericRow(nextLine, 'auto', 'unknown') !== null) {
      continue;
    }
    const nearMarker =
      (i > 0 && PAGE_BREAK_MARKER_RE.test(lines[i - 1] ?? '')) ||
      (i > 1 && PAGE_BREAK_MARKER_RE.test(lines[i - 2] ?? '')) ||
      (i + 1 < lines.length && PAGE_BREAK_MARKER_RE.test(lines[i + 1] ?? '')) ||
      (i + 2 < lines.length && PAGE_BREAK_MARKER_RE.test(lines[i + 2] ?? ''));
    if (!nearMarker) continue;
    if (parseNumericRow(line, 'auto', 'unknown') !== null) continue;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  const repeated = new Set<string>();
  for (const [line, count] of counts) {
    if (count >= 2) repeated.add(line);
  }
  return repeated;
}

/** True when an open contest already received its printed total and pre-total rows sum exactly to it. */
function isPostTotalSumClosed(open: OpenContest): boolean {
  if (open.printedTotalVotes === null) return false;
  const ballotCandSum = open.candidates
    .filter((c) => !c.writeIn)
    .reduce((sum, c) => sum + c.votes, 0);
  const namedWriteInSum = open.candidates
    .filter((c) => c.writeIn)
    .reduce((sum, c) => sum + c.votes, 0);
  if (open.writeInTotalsLine > 0) {
    if (ballotCandSum + open.writeInTotalsLine === open.printedTotalVotes) return true;
    if (
      namedWriteInSum > 0 &&
      ballotCandSum + namedWriteInSum + open.unresolvedWriteIn === open.printedTotalVotes &&
      namedWriteInSum + open.unresolvedWriteIn === open.writeInTotalsLine
    ) {
      return true;
    }
  }
  return ballotCandSum + namedWriteInSum + open.unresolvedWriteIn === open.printedTotalVotes;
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
    readonly pct: ParsedPctToken | null;
  }[];
  sawNoCandidateFiled: boolean;
  writeInTotalsLine: number;
  writeInTotalsRowCount: number;
  writeInTotalsPct: ParsedPctToken | null;
  unresolvedWriteIn: number;
  unresolvedWriteInRowCount: number;
  unresolvedWriteInPct: ParsedPctToken | null;
  overvotes: number;
  undervotes: number;
  sawOverUnder: boolean;
  printedTotalVotes: number | null;
  printedTotalLabelIsTotalVotes: boolean;
  postTotalSumClosed: boolean;
  contestTotals: number | null;
  rowsAddUp: number;
  rowSumChecked: number;
  rowSumMismatches: number;
  singleColumnDataRows: number;
  modeCheckedRows: number;
  modeMismatchRows: number;
  isFourModeSummary: boolean;
  sawColumnHeader: boolean;
  missingTotalHeader: boolean;
  ambiguousMultiColumn: boolean;
  ballotsCast: number | null;
  ballotsCastCols: readonly number[] | null;
  castVotesCols: readonly number[] | null;
  castVotesPcts: readonly ParsedPctToken[];
  undervoteCols: [number, number, number, number] | null;
  overvoteCols: [number, number, number, number] | null;
  readonly fourModeCandidateRows: FourModeRow[];
  fourModeRowErrors: number;
  sawPrintedTotalBeforeNamedWriteIn: boolean;
  sawNamedWriteInBeforeTotal: boolean;
  sawNamedWriteInAfterTotal: boolean;
  sawUnresolvedWriteInBeforeNamedWriteIn: boolean;
  sawUnresolvedWriteInAfterNamedWriteIn: boolean;
};

function fourModePctMatches(count: number, denom: number, token: ParsedPctToken): boolean {
  const tolerance = 0.5 * 10 ** -token.decimals + 0.015;
  if (denom === 0) {
    return Math.abs(token.value) <= tolerance;
  }
  const expected = (count / denom) * 100;
  return Math.abs(token.value - expected) <= tolerance;
}

const PCT_PROOF_TOLERANCE = 0.0100001;

/**
 * Verifies a contest whose printed `Total Votes` line exceeds the candidate vote sum (for example,
 * Statement of Votes Cast layouts where `Total Votes` prints registered voters) by proving that
 * every candidate and positive write-in row carries a percentage equal to `votes / sum * 100`
 * within `0.01`. Holds the contest if any row lacks a percentage or deviates by more than `0.01`.
 */
function verifyContestByCandidatePercentages(
  current: OpenContest,
  computedTotalVotes: number,
  printedTotalVotes: number,
  sawStatementOfVotesCast: boolean,
): boolean {
  if (
    computedTotalVotes <= 0 ||
    printedTotalVotes <= 0 ||
    printedTotalVotes === computedTotalVotes
  ) {
    return false;
  }
  if (current.ambiguousMultiColumn || current.candidates.length === 0) return false;
  const hasPositiveWriteIn = current.writeInTotalsLine > 0 || current.unresolvedWriteIn > 0;
  if (
    current.candidates.length === 1 &&
    !hasPositiveWriteIn &&
    !(
      current.printedTotalLabelIsTotalVotes &&
      sawStatementOfVotesCast &&
      printedTotalVotes > computedTotalVotes
    )
  ) {
    return false;
  }
  for (const cand of current.candidates) {
    if (cand.pct === null || cand.pct.decimals < 1) return false;
    const expected = (cand.votes / computedTotalVotes) * 100;
    if (Math.abs(expected - cand.pct.value) > PCT_PROOF_TOLERANCE) return false;
  }
  if (current.writeInTotalsLine > 0) {
    if (
      current.writeInTotalsRowCount !== 1 ||
      current.writeInTotalsPct === null ||
      current.writeInTotalsPct.decimals < 1
    ) {
      return false;
    }
    const expected = (current.writeInTotalsLine / computedTotalVotes) * 100;
    if (Math.abs(expected - current.writeInTotalsPct.value) > PCT_PROOF_TOLERANCE) return false;
  } else if (current.unresolvedWriteIn > 0) {
    if (
      current.unresolvedWriteInRowCount !== 1 ||
      current.unresolvedWriteInPct === null ||
      current.unresolvedWriteInPct.decimals < 1
    ) {
      return false;
    }
    const expected = (current.unresolvedWriteIn / computedTotalVotes) * 100;
    if (Math.abs(expected - current.unresolvedWriteInPct.value) > PCT_PROOF_TOLERANCE) {
      return false;
    }
  }
  return true;
}

function verifyFourModeSummaryContest(current: OpenContest): boolean {
  if (current.fourModeRowErrors > 0) return false;
  const cast = current.castVotesCols;
  if (cast === null || cast.length !== 4) return false;
  const [t0 = 0, t1 = 0, t2 = 0, t3 = 0] = cast;
  if (t0 + t1 + t2 !== t3) return false;

  // Candidate column sums must match printed Cast Votes in all 4 columns.
  const colSums = [0, 0, 0, 0];
  for (const row of current.fourModeCandidateRows) {
    if (row.counts.length !== 4) return false;
    const [c0 = 0, c1 = 0, c2 = 0, c3 = 0] = row.counts;
    if (c0 + c1 + c2 !== c3) return false;
    colSums[0] = (colSums[0] ?? 0) + c0;
    colSums[1] = (colSums[1] ?? 0) + c1;
    colSums[2] = (colSums[2] ?? 0) + c2;
    colSums[3] = (colSums[3] ?? 0) + c3;

    if (row.pcts.length === 1 && row.pcts[0] !== undefined) {
      if (!fourModePctMatches(c3, t3, row.pcts[0])) return false;
    } else if (row.pcts.length === 4) {
      for (let k = 0; k < 4; k += 1) {
        const pctTok = row.pcts[k];
        if (pctTok === undefined || !fourModePctMatches(row.counts[k] ?? 0, cast[k] ?? 0, pctTok)) {
          return false;
        }
      }
    } else if (row.pcts.length > 0) {
      return false;
    }
  }
  if (colSums[0] !== t0 || colSums[1] !== t1 || colSums[2] !== t2 || colSums[3] !== t3) {
    return false;
  }

  // Verify Cast Votes row percentages (explicit zero-denominator branch).
  if (current.castVotesPcts.length === 1 && current.castVotesPcts[0] !== undefined) {
    if (!fourModePctMatches(t3, t3, current.castVotesPcts[0])) return false;
  } else if (current.castVotesPcts.length === 4) {
    for (let k = 0; k < 4; k += 1) {
      const pctTok = current.castVotesPcts[k];
      const val = cast[k] ?? 0;
      if (pctTok === undefined || !fourModePctMatches(val, val, pctTok)) {
        return false;
      }
    }
  } else if (current.castVotesPcts.length > 0) {
    return false;
  }

  // Verify multi-seat overvote equation:
  // ballots * vote_for === Cast Votes + undervotes + overvote_ballots * vote_for
  if (
    current.ballotsCast !== null &&
    (current.sawOverUnder || current.undervoteCols !== null || current.overvoteCols !== null)
  ) {
    const voteFor = current.magnitude !== null && current.magnitude >= 1 ? current.magnitude : 1;
    if (current.ballotsCast * voteFor !== t3 + current.undervotes + current.overvotes * voteFor) {
      return false;
    }
    if (
      current.ballotsCastCols !== null &&
      current.ballotsCastCols.length === 4 &&
      current.undervoteCols !== null &&
      current.overvoteCols !== null
    ) {
      for (let k = 0; k < 4; k += 1) {
        const b = current.ballotsCastCols[k] ?? 0;
        const c = cast[k] ?? 0;
        const u = current.undervoteCols[k] ?? 0;
        const o = current.overvoteCols[k] ?? 0;
        if (b * voteFor !== c + u + o * voteFor) {
          return false;
        }
      }
    }
  }

  return true;
}

type SovColumnKind =
  'precinct' | 'stat' | 'pct' | 'row_total' | 'writein_agg' | 'named_writein' | 'candidate';

type SovColumn = {
  readonly kind: SovColumnKind;
  readonly rawHeader: string;
  readonly name: string;
  partyText: string | null;
};

const SOV_STAT_COL_RE =
  /^(?:reg\.?\s*voters|registered(?:\s+voters)?|voters?|cards?\s+cast|voters?\s+cast|times\s+(?:counted|cast|blanked)(?:\s+registered(?:\s+voters)?)?|ballots?\s+cast|total\s+(?:ballots|voters|registered)|turnout(?:\s*%)?|%\s*turnout|over\s*votes?|under\s*votes?|blanks?|blank\s+(?:votes|ballots)|blank\/void|spoiled|voids?|residual\s+votes|unassigned|precincts?\s+(?:reported|reporting|counted)|number\s+of\s+precincts)$/iu;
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
  if (SOV_ROW_TOTAL_COL_RE.test(cleaned)) {
    return { kind: 'row_total', rawHeader: cleaned, name: cleaned, partyText: null };
  }
  if (SOV_STAT_COL_RE.test(cleaned) || SOV_MODE_OR_LABEL_COL_RE.test(cleaned)) {
    return { kind: 'stat', rawHeader: cleaned, name: cleaned, partyText: null };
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

const SOV_SUPPRESSED_TOKEN_RE = /^\*{3,}$/u;
const SOV_GRAND_TOTAL_ONLY_RE =
  /^(?:County\s*[-–—]?\s*Total|Grand\s+Total|District\s+Total|Jurisdiction\s+Total|All\s+Precincts(?:\s+Total)?|Cumulative\s+Total):?$/iu;
const SOV_SECTION_SUBTOTAL_RE = /^.+?\s*[-–—]\s*Total:?$/iu;
const SOV_PRECINCT_SUBTOTAL_RE = /\b(?:Precinct|Pct\.?|Ward)\b.*[-–—]\s*Total:?$/iu;
const SOV_BARE_TOTAL_RE = /^(?:Total(?:\s+Votes)?|Totals?):?$/iu;
const SOV_CUMULATIVE_LABEL_RE = /^Cumulative$/iu;
const SOV_SUPPRESSED_SENTINEL = -1;

function parseSovCellInteger(rawCell: string): number | null {
  const trimmed = rawCell.trim();
  if (trimmed === '' || trimmed === '-' || trimmed === '—' || /^N\/A$/iu.test(trimmed)) return 0;
  if (SOV_SUPPRESSED_TOKEN_RE.test(trimmed)) return SOV_SUPPRESSED_SENTINEL;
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
      if (
        cell !== '' &&
        cell !== '-' &&
        !PERCENT_TOKEN.test(cell) &&
        !SOV_SUPPRESSED_TOKEN_RE.test(cell)
      ) {
        return null;
      }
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
  if (cells.length < 2) return false;
  if (!SOV_FIRST_COL_HEADER_RE.test(cells[0] ?? '')) return false;
  const cols = cells.map((c, idx) => classifySovHeaderColumn(c, idx));
  return cols.some((c) => c.kind === 'candidate' || c.kind === 'named_writein');
}

function isSovContinuationHeader(cells: readonly string[]): boolean {
  if (cells.length < 2) return false;
  if (!SOV_FIRST_COL_HEADER_RE.test(cells[0] ?? '')) return false;
  const cols = cells.map((c, idx) => classifySovHeaderColumn(c, idx));
  return cols.some(
    (c) =>
      c.kind === 'candidate' ||
      c.kind === 'named_writein' ||
      c.kind === 'writein_agg' ||
      c.kind === 'row_total',
  );
}

function sovColumnSignatureKey(columns: readonly SovColumn[]): string {
  return columns.map((c) => `${c.kind}:${c.name.toLowerCase()}`).join('\u0001');
}

function isSovTurnoutOnlyHeader(cells: readonly string[]): boolean {
  if (cells.length < 2) return false;
  if (!SOV_FIRST_COL_HEADER_RE.test(cells[0] ?? '')) return false;
  const cols = cells.map((c, idx) => classifySovHeaderColumn(c, idx));
  const valueCols = cols.slice(1);
  return valueCols.length > 0 && valueCols.every((c) => c.kind === 'stat' || c.kind === 'pct');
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
  readonly countySubtotalRows: (readonly (number | null)[])[];
  printedTotalRow: readonly (number | null)[] | null;
  corruptColumns: boolean;
  hasSeenPrecinctRow: boolean;
  hasSeenModeRow: boolean;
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
  readonly hasWriteInCol: boolean;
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
        split.cells.length >= 2 &&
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

function resolvePrintedTotalRow(panel: OpenSovPanel): readonly (number | null)[] | null {
  if (panel.printedTotalRow !== null) return panel.printedTotalRow;
  if (panel.countySubtotalRows.length === 0) return null;
  if (panel.countySubtotalRows.length === 1) return panel.countySubtotalRows[0] ?? null;
  // Sum multiple county/cumulative section subtotals when no trailing "County - Total" row appeared.
  const len = panel.columns.length - 1;
  const combined: (number | null)[] = Array.from({ length: len }, () => 0);
  for (const row of panel.countySubtotalRows) {
    for (let i = 0; i < len; i += 1) {
      const val = row[i];
      if (val === null || val === undefined) {
        combined[i] = null;
      } else if (val === SOV_SUPPRESSED_SENTINEL) {
        combined[i] = SOV_SUPPRESSED_SENTINEL;
      } else if (combined[i] !== null && combined[i] !== SOV_SUPPRESSED_SENTINEL) {
        combined[i] = (combined[i] ?? 0) + val;
      }
    }
  }
  return combined;
}

function evaluateSovPanel(panel: OpenSovPanel): VerifiedSovPanel {
  const stripped = stripVoteForClause(panel.rawTitle);
  const cleanedTitle = stripTrailingVotingModeHeaders(
    cleanCanvassContestTitle(stripped) || stripped,
  );
  const { contestName, partyText } = extractContestPrimaryParty(cleanedTitle);
  const flags = extractContestFlags(panel.rawTitle);

  const valueCols = panel.columns.slice(1);
  // When counting-group mode rows ("Election Day", "Early Voting") are present for each precinct,
  // they are the leaf rows; otherwise precinct rows are the leaf rows.
  const dataRows = panel.hasSeenModeRow
    ? panel.modeRows
    : panel.precinctRows.length > 0
      ? panel.precinctRows
      : panel.modeRows;

  // Sum leaf rows column-by-column, tracking whether any cell was privacy-suppressed (`****`).
  const summed: number[] = Array.from({ length: valueCols.length }, () => 0);
  const suppressedCol: boolean[] = Array.from({ length: valueCols.length }, () => false);
  for (const row of dataRows) {
    for (let i = 0; i < valueCols.length; i += 1) {
      const val = row[i];
      if (val === SOV_SUPPRESSED_SENTINEL) {
        suppressedCol[i] = true;
      } else if (val !== null && val !== undefined) {
        summed[i] = (summed[i] ?? 0) + val;
      }
    }
  }
  const hasDetailRows = dataRows.length > 0;

  const effectiveTotalRow = resolvePrintedTotalRow(panel);

  // If both precinct rows and footer mode rows exist (and mode rows are footer summary rows rather
  // than per-precinct sub-rows), also verify footer mode sums match printed total.
  let modeSumMismatch = false;
  if (
    !panel.hasSeenModeRow &&
    panel.precinctRows.length > 0 &&
    panel.modeRows.length > 0 &&
    effectiveTotalRow !== null
  ) {
    const modeSummed: number[] = Array.from({ length: valueCols.length }, () => 0);
    for (const row of panel.modeRows) {
      for (let i = 0; i < valueCols.length; i += 1) {
        const val = row[i];
        if (val !== null && val !== undefined && val !== SOV_SUPPRESSED_SENTINEL) {
          modeSummed[i] = (modeSummed[i] ?? 0) + val;
        }
      }
    }
    for (let i = 0; i < valueCols.length; i += 1) {
      const col = valueCols[i];
      if (col === undefined || col.kind === 'pct' || col.kind === 'stat') {
        continue;
      }
      const printedVal = effectiveTotalRow[i];
      if (
        printedVal !== null &&
        printedVal !== undefined &&
        printedVal !== SOV_SUPPRESSED_SENTINEL &&
        modeSummed[i] !== printedVal
      ) {
        modeSumMismatch = true;
      }
    }
  }

  const missingTotalRow = effectiveTotalRow === null;
  let sumCheckFailed = panel.corruptColumns || modeSumMismatch;

  const candidates: {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[] = [];
  let writeInTotal = 0;
  let hasWriteInCol = false;
  let printedRowTotal: number | null = null;
  let computedVotes = 0;

  for (let i = 0; i < valueCols.length; i += 1) {
    const col = valueCols[i];
    if (col === undefined || col.kind === 'pct' || col.kind === 'stat') continue;
    const colSum = summed[i] ?? 0;
    const rawPrinted = effectiveTotalRow?.[i] ?? null;
    const printedVal = rawPrinted === SOV_SUPPRESSED_SENTINEL ? null : rawPrinted;
    const isSuppressed = suppressedCol[i] === true;

    if (hasDetailRows) {
      if (printedVal !== null) {
        if (isSuppressed) {
          if (colSum > printedVal) sumCheckFailed = true;
        } else if (colSum !== printedVal) {
          sumCheckFailed = true;
        }
      } else if (rawPrinted === SOV_SUPPRESSED_SENTINEL) {
        // Even the grand total itself is privacy-suppressed: hold rather than guessing 0.
        sumCheckFailed = true;
      }
    } else if (rawPrinted === SOV_SUPPRESSED_SENTINEL) {
      sumCheckFailed = true;
    }

    const voteVal = printedVal ?? colSum;
    const effectiveComputed = !hasDetailRows || isSuppressed ? voteVal : colSum;
    if (col.kind === 'row_total') {
      printedRowTotal = voteVal;
    } else if (col.kind === 'writein_agg') {
      hasWriteInCol = true;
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
    hasWriteInCol,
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
    readonly state?: string | undefined;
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
  let activeContestRawTitle = '';
  let activeContestMagnitude: number | null = null;
  let skippingTurnoutTable = false;
  // Support 2D-grid paginated Dominion SOVC reports (row-major pages cycling through multiple
  // horizontal candidate panels before reaching County - Total on the final page slice) by
  // keeping all open panels of the current contest indexed by their column signature.
  const activePanelsBySig = new Map<string, OpenSovPanel>();
  let currentPanel: OpenSovPanel | null = null;
  const closedPanels: VerifiedSovPanel[] = [];

  const flushAllActivePanels = (): void => {
    for (const panel of activePanelsBySig.values()) {
      closedPanels.push(evaluateSovPanel(panel));
    }
    activePanelsBySig.clear();
    currentPanel = null;
  };

  const closeCurrentPanelIfFinished = (): void => {
    if (currentPanel === null) return;
    const sig = sovColumnSignatureKey(currentPanel.columns);
    closedPanels.push(evaluateSovPanel(currentPanel));
    activePanelsBySig.delete(sig);
    currentPanel = null;
  };

  const cleanSovHeading = (raw: string): string =>
    raw
      .replace(
        /\s*\*{3,}\s*[-–—]?\s*(?:Insufficient\s+Turnout\s+to\s+Protect\s+Voter\s+Privacy)?\s*$/iu,
        '',
      )
      .replace(/\s*[-–—]?\s*(?:Insufficient\s+Turnout\s+to\s+Protect\s+)?Voter\s+Privacy\s*$/iu, '')
      .replace(/\s*(?:\(\s*continued\s*\)|\bcontinued|\bcont\.?)\s*$/iu, '')
      .replace(/\s+/gu, ' ')
      .trim();

  for (let i = 0; i < rawLines.length; i += 1) {
    const rawLine = rawLines[i] ?? '';
    const normLine = cleanCell(rawLine).replace(/\s+/gu, ' ').trim();
    if (normLine === '') continue;

    const split = splitSovRow(rawLine);

    // Skip turnout-only sub-tables (e.g. left sub-table with Precinct | Times Cast | Registered Voters)
    // without clearing pendingHeading or closing active candidate panels.
    if (split.delimited && isSovTurnoutOnlyHeader(split.cells)) {
      skippingTurnoutTable = true;
      continue;
    }

    // Check for a candidate or write-in/total continuation table header (including 2-line wrapped).
    let headerCells: readonly string[] | null = null;
    let consumedExtra = 0;
    const headerMatches = (cells: readonly string[]): boolean =>
      isSovHeaderCandidate(cells) ||
      (activeContestRawTitle !== '' && isSovContinuationHeader(cells));

    if (split.delimited && headerMatches(split.cells)) {
      headerCells = split.cells;
    } else if (split.delimited && i + 1 < rawLines.length) {
      const nextSplit = splitSovRow(rawLines[i + 1] ?? '');
      if (
        nextSplit.delimited &&
        split.cells.length === nextSplit.cells.length &&
        split.cells.length >= 2 &&
        (split.cells[0] ?? '') === '' &&
        SOV_FIRST_COL_HEADER_RE.test(nextSplit.cells[0] ?? '')
      ) {
        const merged = mergeSovHeaderLines(split.cells, nextSplit.cells);
        if (headerMatches(merged)) {
          headerCells = merged;
          consumedExtra = 1;
        }
      }
    }

    if (headerCells !== null) {
      skippingTurnoutTable = false;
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
      const sig = sovColumnSignatureKey(columns);
      const pendingTitle = cleanSovHeading(pendingHeading.join(' '));
      const isSameContestTitle =
        pendingTitle === '' ||
        (activeContestRawTitle !== '' &&
          stripVoteForClause(pendingTitle).toLowerCase() ===
            stripVoteForClause(activeContestRawTitle).toLowerCase());

      if (!isSameContestTitle) {
        flushAllActivePanels();
        activeContestRawTitle = pendingTitle;
        activeContestMagnitude = pendingMagnitude ?? parseVoteFor(pendingTitle);
      } else if (activeContestRawTitle === '' && pendingTitle !== '') {
        activeContestRawTitle = pendingTitle;
        activeContestMagnitude = pendingMagnitude ?? parseVoteFor(pendingTitle);
      } else if (pendingMagnitude !== null && activeContestMagnitude === null) {
        activeContestMagnitude = pendingMagnitude;
      }

      pendingHeading = [];
      pendingMagnitude = null;

      if (activeContestRawTitle !== '') {
        const existingForSig = activePanelsBySig.get(sig);
        if (existingForSig !== undefined && existingForSig.printedTotalRow === null) {
          currentPanel = existingForSig;
        } else {
          if (existingForSig !== undefined) {
            closedPanels.push(evaluateSovPanel(existingForSig));
          }
          const created: OpenSovPanel = {
            rawTitle: activeContestRawTitle,
            magnitude: activeContestMagnitude,
            columns,
            precinctRows: [],
            modeRows: [],
            countySubtotalRows: [],
            printedTotalRow: null,
            corruptColumns: false,
            hasSeenPrecinctRow: false,
            hasSeenModeRow: false,
          };
          activePanelsBySig.set(sig, created);
          currentPanel = created;
        }
      }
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

    // While inside a turnout-only sub-table, discard its delimited numeric rows until the next
    // non-delimited heading or candidate table header arrives.
    if (skippingTurnoutTable) {
      if (split.delimited) {
        continue;
      }
      skippingTurnoutTable = false;
    }

    // Skip cover-page turnout continuation rows (when no contest has started yet) so raw
    // precinct turnout percentages never accumulate into the first contest title.
    if (
      activeContestRawTitle === '' &&
      (/\d+(?:\.\d+)?%$/u.test(normLine) ||
        /\bN\/A$/u.test(normLine) ||
        /^\([^)]+County\)$/iu.test(normLine) ||
        /^County\)$/iu.test(normLine) ||
        /^Total$/iu.test(normLine) ||
        /\bPrecinct\s+\d+/iu.test(normLine) ||
        /^Cumulative\b/iu.test(normLine) ||
        SOV_GRAND_TOTAL_ONLY_RE.test(normLine) ||
        SOV_SECTION_SUBTOTAL_RE.test(normLine))
    ) {
      continue;
    }

    // Skip boilerplate / page furniture lines.
    if (
      REPORT_BOILERPLATE_RE.test(normLine) ||
      DATE_LINE_RE.test(normLine) ||
      ELECTION_HEADER_LINE_RE.test(normLine) ||
      SOV_CONT_NOISE_RE.test(normLine) ||
      SOV_PAGE_FURNITURE_RE.test(normLine) ||
      /^SOVC\s+for:/iu.test(normLine) ||
      /\bSTATEMENT\s+OF\s+VOTES\s+CAST\b/iu.test(normLine) ||
      /^\*{3,}\s*[-–—]?\s*$/u.test(normLine) ||
      /^[-–—]?\s*Insufficient\s+Turnout\s+to\s+Protect\s+Voter\s+Privacy$/iu.test(normLine) ||
      /^Voter\s+Privacy$/iu.test(normLine) ||
      /^OFFICIAL$/iu.test(normLine) ||
      (activePanelsBySig.size === 0 &&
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
        currentPanel !== null &&
        (currentPanel.hasSeenPrecinctRow || currentPanel.printedTotalRow !== null)
      ) {
        flushAllActivePanels();
      }
      pendingMagnitude = standaloneVoteFor;
      continue;
    }

    if (currentPanel !== null) {
      const activePanel = currentPanel;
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

      // Delimited Total / subtotal / precinct / mode data row.
      if (split.delimited && split.cells.length >= 2) {
        const rowLabel = split.cells[0] ?? '';
        if (SOV_DUPLICATE_CUMULATIVE_TOTAL_RE.test(rowLabel)) {
          continue;
        }
        const parsedRow = parseSovDataCells(split.cells, activePanel.columns);

        // 1. Explicit grand total row ("County - Total", "Grand Total", etc.) -> finishes this panel.
        if (SOV_GRAND_TOTAL_ONLY_RE.test(rowLabel)) {
          if (parsedRow === null) {
            activePanel.corruptColumns = true;
          } else {
            activePanel.printedTotalRow = parsedRow;
          }
          closeCurrentPanelIfFinished();
          continue;
        }

        // 2. Section or precinct subtotal row ("Alpena County Michigan - Total",
        //    "Cumulative - Total", "Alcona Township, Precinct 1 - Total").
        if (
          SOV_SECTION_SUBTOTAL_RE.test(rowLabel) ||
          /^.+?\s+County\s+Michigan\s*[-–—]\s*$/iu.test(rowLabel)
        ) {
          if (parsedRow === null) {
            activePanel.corruptColumns = true;
          } else if (!SOV_PRECINCT_SUBTOTAL_RE.test(rowLabel)) {
            activePanel.countySubtotalRows.push(parsedRow);
          }
          continue;
        }

        // 3. Bare "Total" / "Total Votes" / "Totals":
        //    - When counting-group mode rows are active (Alcona Election Day / Early Voting),
        //      a bare "Total" row is a per-precinct subtotal, NOT the panel grand total.
        //    - When no mode rows exist and no county subtotals exist, bare "Total" closes the panel.
        if (SOV_BARE_TOTAL_RE.test(rowLabel)) {
          if (activePanel.hasSeenModeRow) {
            continue;
          }
          if (parsedRow === null) {
            activePanel.corruptColumns = true;
          } else {
            activePanel.printedTotalRow = parsedRow;
          }
          closeCurrentPanelIfFinished();
          continue;
        }

        if (parsedRow !== null) {
          if (SOV_MODE_ROW_RE.test(rowLabel)) {
            activePanel.modeRows.push(parsedRow);
            if (!activePanel.hasSeenPrecinctRow) {
              activePanel.hasSeenModeRow = true;
            }
          } else if (SOV_CUMULATIVE_LABEL_RE.test(rowLabel)) {
            if (!activePanel.hasSeenModeRow) {
              activePanel.precinctRows.push(parsedRow);
            }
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
      // of the next page before any Total row keeps the active contest panels alive.
      const cleanedNorm = cleanSovHeading(normLine);
      if (
        activeContestRawTitle !== '' &&
        stripVoteForClause(cleanedNorm).toLowerCase() ===
          stripVoteForClause(activeContestRawTitle).toLowerCase()
      ) {
        continue;
      }

      // A non-delimited or non-data line after precinct rows have started means the next contest
      // heading has begun -> flush all active panels of the previous contest.
      if (
        activePanel.hasSeenPrecinctRow ||
        activePanel.modeRows.length > 0 ||
        activePanel.countySubtotalRows.length > 0
      ) {
        flushAllActivePanels();
      }
    } else if (
      activeContestRawTitle !== '' &&
      stripVoteForClause(cleanSovHeading(normLine)).toLowerCase() ===
        stripVoteForClause(activeContestRawTitle).toLowerCase()
    ) {
      // Repeated contest heading on a subsequent horizontal panel page after the prior panel
      // closed on County - Total.
      continue;
    }

    // Accumulate contest heading text. If a new line carries an explicit (Vote for N) clause and
    // earlier buffered lines contain leaked numeric/precinct rows, reset to the clean title line.
    const cleanedHeadingLine = cleanSovHeading(normLine);
    if (cleanedHeadingLine === '') continue;
    const inlineVoteFor = parseVoteFor(cleanedHeadingLine);
    if (inlineVoteFor !== null) {
      pendingMagnitude = inlineVoteFor;
      if (
        pendingHeading.some(
          (line) =>
            /\bPrecinct\s+\d+/iu.test(line) ||
            /\b\d{1,3},\d{3}\b/u.test(line) ||
            /\bCounty\s+Michigan\s*-/iu.test(line),
        )
      ) {
        pendingHeading = [cleanedHeadingLine];
        continue;
      }
    }
    pendingHeading.push(cleanedHeadingLine);
  }

  flushAllActivePanels();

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
    const printedNamedCandSum = tally.candidates.reduce((sum, c) => sum + c.votes, 0);
    const printedCandSum = printedNamedCandSum + tally.writeInTotal;
    const computedVotes = panels.reduce((sum, p) => sum + p.computedVotes, 0);

    const anyMissingTotal = panels.some((p) => p.missingTotalRow);
    const anyCorrupt = panels.some((p) => p.corruptColumns);
    const anyColSumFailed = panels.some((p) => p.sumCheckFailed);
    const anyWriteInCol = panels.some((p) => p.hasWriteInCol);

    // Check cross-column row_total (if present on any panel, e.g. final panel's Total Votes column).
    // Dominion SOVC prints Total Votes either inclusive of Unresolved Write-In (Alpena) or
    // exclusive of Unresolved Write-In (Presque Isle, Oceana, Wexford). Some county clerks (such as
    // Alcona) omit the Unresolved Write-In column completely while Dominion's Total Votes still
    // includes unresolved write-ins: when every candidate column and the Total Votes column itself
    // reconcile vertically to the single vote AND no write-in column was printed, accept a small
    // positive unresolved write-in remainder (< 5% of Total Votes and <= 50 votes or <= 2% of total).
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
    let omittedWriteInRemainder = 0;
    let rowTotalMismatch = false;
    if (
      expectedRowTotal !== null &&
      printedCandSum !== expectedRowTotal &&
      printedNamedCandSum !== expectedRowTotal
    ) {
      const diff = expectedRowTotal - printedNamedCandSum;
      const smallOmittedWriteIn =
        !anyWriteInCol &&
        !anyColSumFailed &&
        !anyMissingTotal &&
        !anyCorrupt &&
        diff > 0 &&
        diff <= Math.max(25, Math.floor(expectedRowTotal * 0.05));
      if (smallOmittedWriteIn) {
        omittedWriteInRemainder = diff;
      } else {
        rowTotalMismatch = true;
      }
    }
    if (omittedWriteInRemainder > 0) {
      acc.writeInTotal += omittedWriteInRemainder;
    }
    const finalTally = omittedWriteInRemainder > 0 ? acc.tally(sourceId, jurisdictionText) : tally;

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
        contestName: finalTally.contestName,
        districtText: finalTally.districtText,
        partyText: finalTally.partyText,
        flags: first.flags,
        printedTotalVotes,
        computedTotalVotes: computedVotes,
        delta: printedTotalVotes === null ? null : computedVotes - printedTotalVotes,
        verification: 'withheld_arithmetic_mismatch',
        tally: finalTally,
      });
      continue;
    }

    if (anyMissingTotal) {
      withheld.push({
        contestName: finalTally.contestName,
        districtText: finalTally.districtText,
        partyText: finalTally.partyText,
        flags: first.flags,
        printedTotalVotes: null,
        computedTotalVotes: computedVotes,
        delta: null,
        verification: 'withheld_no_total',
        tally: finalTally,
      });
      continue;
    }

    if (
      options.holdCityWithoutVoteFor &&
      finalTally.magnitude === null &&
      isCityContestTitle(finalTally.contestName)
    ) {
      withheld.push({
        contestName: finalTally.contestName,
        districtText: finalTally.districtText,
        partyText: finalTally.partyText,
        flags: first.flags,
        printedTotalVotes,
        computedTotalVotes: computedVotes,
        delta: 0,
        verification: 'withheld_missing_vote_for',
        tally: finalTally,
      });
      continue;
    }

    rawContests.push({
      tally: finalTally,
      flags: first.flags,
      printedTotalVotes,
      computedTotalVotes: computedVotes + omittedWriteInRemainder,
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

  const accounting = auditCanvassParseResult(
    normalizedLines,
    {
      vendor,
      contests: acceptedContests,
      withheld,
      skippedBallotQuestions,
    },
    {
      state: options.state ?? 'US',
      county: options.jurisdictionText,
      sourceId: options.sourceId,
      layout: vendor,
    },
  );

  return {
    vendor,
    certification,
    electionLabel,
    tallies: sortTallies(acceptedContests.map((c) => c.tally)),
    contests: acceptedContests,
    withheld,
    skippedBallotQuestions,
    accounting,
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

    let fullTitle = cleanCanvassContestTitle(current.rawTitle) || current.rawTitle;
    if (isCanvassTitleNoiseLine(fullTitle)) return;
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
  let contestTotalColPos: 'first' | 'last' | null = null;
  const activeTotalColPos = (): 'first' | 'last' | 'auto' => contestTotalColPos ?? totalColPos;

  const contests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [];
  let skippedBallotQuestions = 0;
  const hasSovcHeader = /\bStatement\s+of\s+Votes\s+Cast\b/iu.test(lines.slice(0, 60).join('\n'));
  let sawCandidateColumnHeader = false;
  let sawSummaryColumnHeader = false;
  let sawPrecinctMatrixHeader = false;

  let pendingHeading: string[] = [];
  let pendingMagnitude: number | null = null;
  let pendingUndervotes = 0;
  let pendingOvervotes = 0;
  let pendingSawOverUnder = false;
  let pendingConflictingMagnitude = false;
  let pendingFourModeSummary = false;
  let pendingSawColumnHeader = false;
  let pendingMissingTotalHeader = false;
  let pendingBallotsCast: number | null = null;
  let pendingBallotsCastCols: readonly number[] | null = null;
  let pendingFourModeRowErrors = 0;
  const state: { open: OpenContest | null } = { open: null };

  const notePendingMagnitude = (mag: number): void => {
    if (pendingMagnitude !== null && pendingMagnitude !== mag) {
      pendingConflictingMagnitude = true;
    }
    pendingMagnitude = mag;
  };

  const sawStatementOfVotesCast =
    vendor === 'dominion' || lines.some((l) => /\bStatement\s+of\s+Votes\s+Cast\b/iu.test(l));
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
      writeInTotalsRowCount: 0,
      writeInTotalsPct: null,
      unresolvedWriteIn: 0,
      unresolvedWriteInRowCount: 0,
      unresolvedWriteInPct: null,
      overvotes: pendingOvervotes,
      undervotes: pendingUndervotes,
      sawOverUnder: pendingSawOverUnder,
      printedTotalVotes: null,
      printedTotalLabelIsTotalVotes: false,
      postTotalSumClosed: false,
      contestTotals: null,
      rowsAddUp: 0,
      rowSumChecked: 0,
      rowSumMismatches: 0,
      singleColumnDataRows: 0,
      modeCheckedRows: 0,
      modeMismatchRows: 0,
      isFourModeSummary: pendingFourModeSummary,
      sawColumnHeader: pendingSawColumnHeader,
      missingTotalHeader: pendingMissingTotalHeader,
      ambiguousMultiColumn: false,
      ballotsCast: pendingBallotsCast,
      ballotsCastCols: pendingBallotsCastCols,
      castVotesCols: null,
      castVotesPcts: [],
      undervoteCols: null,
      overvoteCols: null,
      fourModeCandidateRows: [],
      fourModeRowErrors: pendingFourModeRowErrors,
      sawPrintedTotalBeforeNamedWriteIn: false,
      sawNamedWriteInBeforeTotal: false,
      sawNamedWriteInAfterTotal: false,
      sawUnresolvedWriteInBeforeNamedWriteIn: false,
      sawUnresolvedWriteInAfterNamedWriteIn: false,
    };
    pendingHeading = [];
    pendingMagnitude = null;
    pendingUndervotes = 0;
    pendingOvervotes = 0;
    pendingSawOverUnder = false;
    pendingConflictingMagnitude = false;
    pendingFourModeSummary = false;
    pendingSawColumnHeader = false;
    pendingMissingTotalHeader = false;
    pendingBallotsCast = null;
    pendingBallotsCastCols = null;
    pendingFourModeRowErrors = 0;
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
      (numeric.totalVote === first && first === sumAfterFirst) ||
      (numeric.totalVote === last && last === sumBeforeLast);
    if (!verified) {
      target.modeMismatchRows += 1;
    }
  };

  const closeContest = (): void => {
    // Reset per-contest 4-mode total-column override when finishing any contest.
    contestTotalColPos = null;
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

    const strippedVoteFor = stripVoteForClause(current.rawTitle);
    const cleanedTitle = stripTrailingVotingModeHeaders(
      cleanCanvassContestTitle(strippedVoteFor) || strippedVoteFor,
    );
    const { contestName, partyText: contestParty } = extractContestPrimaryParty(cleanedTitle);
    if (
      contestName === '' ||
      isCanvassTitleNoiseLine(contestName) ||
      isCanvassCertificateSentence(current.rawTitle) ||
      isCanvassCertificateSentence(contestName)
    ) {
      return;
    }
    const flags = extractContestFlags(current.rawTitle);

    // Filter Straight Party Ticket before office contest emission.
    if (contestName !== '' && STRAIGHT_PARTY_TICKET_RE.test(contestName)) {
      return;
    }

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
    const namedCandidateVotes = tally.candidates.reduce((sum, c) => sum + c.votes, 0);
    const computedTotalVotes = namedCandidateVotes + tally.writeInTotal;

    if (
      printedTotalVotes === null &&
      current.candidates.length > 0 &&
      current.rowsAddUp === current.candidates.length
    ) {
      printedTotalVotes = computedTotalVotes;
    }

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

    if (current.missingTotalHeader || current.ambiguousMultiColumn) {
      withheld.push({
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes,
        computedTotalVotes,
        delta: printedTotalVotes === null ? null : computedTotalVotes - printedTotalVotes,
        verification: 'withheld_arithmetic_mismatch',
        tally,
      });
      return;
    }

    if (current.isFourModeSummary) {
      if (verifyFourModeSummaryContest(current)) {
        contests.push({
          tally,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          verification: 'verified',
          printedTotalBasis: 'includes_all_votes',
        });
      } else {
        withheld.push({
          contestName: tally.contestName,
          districtText: tally.districtText,
          partyText: tally.partyText,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          delta: printedTotalVotes === null ? null : computedTotalVotes - printedTotalVotes,
          verification: 'withheld_arithmetic_mismatch',
          tally,
        });
      }
      return;
    }

    if (printedTotalVotes !== null) {
      const topBallotVotes = Math.max(
        0,
        ...tally.candidates.filter((c) => !c.writeIn).map((c) => c.votes),
      );
      // Rule W: regular ballot candidates + excluded unresolved write-in tail below top ballot leader.
      const writeInExcludedMatch =
        tally.candidates.length > 0 &&
        tally.writeInTotal > 0 &&
        tally.writeInTotal < topBallotVotes &&
        (namedCandidateVotes === printedTotalVotes ||
          ballotCandSum + namedWriteInSum === printedTotalVotes);
      // CR-88: named-write-in-only printed-basis reconciliation ONLY when explicit row-order
      // proof holds (Total Votes precedes itemized named write-ins, no Write-In Totals subtotal
      // line exists, namedWriteInSum > 0 === printedTotalVotes, and unresolvedWriteIn > 0 follows
      // the named write-ins). Preserves tally.writeInTotal = unresolvedWriteIn intact!
      const namedWriteInOnlyExcludedMatch =
        ballotCandSum === 0 &&
        tally.candidates.length > 0 &&
        tally.candidates.every((c) => c.writeIn) &&
        current.writeInTotalsLine === 0 &&
        current.sawPrintedTotalBeforeNamedWriteIn &&
        current.sawNamedWriteInAfterTotal &&
        !current.sawNamedWriteInBeforeTotal &&
        namedWriteInSum > 0 &&
        namedWriteInSum === printedTotalVotes &&
        current.unresolvedWriteIn > 0 &&
        current.sawUnresolvedWriteInAfterNamedWriteIn &&
        !current.sawUnresolvedWriteInBeforeNamedWriteIn;
      if (computedTotalVotes === printedTotalVotes) {
        contests.push({
          tally,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          verification: 'verified',
          printedTotalBasis: 'includes_all_votes',
        });
      } else if (writeInExcludedMatch || namedWriteInOnlyExcludedMatch) {
        contests.push({
          tally,
          flags,
          printedTotalVotes,
          computedTotalVotes,
          verification: 'verified',
          printedTotalBasis: 'excludes_unresolved_write_in',
        });
      } else if (
        verifyContestByCandidatePercentages(
          current,
          computedTotalVotes,
          printedTotalVotes,
          sawStatementOfVotesCast,
        )
      ) {
        contests.push({
          tally,
          flags,
          printedTotalVotes: computedTotalVotes,
          computedTotalVotes,
          verification: 'verified',
          printedTotalBasis: 'includes_all_votes',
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
      } else if (current.rowSumChecked > 0 && current.singleColumnDataRows === 0) {
        if (current.rowSumMismatches === 0) {
          contests.push({
            tally,
            flags,
            printedTotalVotes: computedTotalVotes,
            computedTotalVotes,
            verification: 'verified',
          });
        } else {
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

  const repeatedPageHeaders = detectRepeatedPageHeaders(lines);

  const recordRowSumCheck = (target: OpenContest, counts: readonly number[]): void => {
    if (counts.length < 3) {
      target.singleColumnDataRows += 1;
      return;
    }
    target.rowSumChecked += 1;
    const first = counts[0] ?? 0;
    const last = counts.at(-1) ?? 0;
    const sumAfterFirst = counts.slice(1).reduce((a, b) => a + b, 0);
    const sumBeforeLast = counts.slice(0, -1).reduce((a, b) => a + b, 0);
    const pos = activeTotalColPos();
    const matches =
      pos === 'first'
        ? first === sumAfterFirst
        : pos === 'last'
          ? last === sumBeforeLast || first === sumAfterFirst
          : last === sumBeforeLast || first === sumAfterFirst;
    if (!matches) {
      target.rowSumMismatches += 1;
    }
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const rawLine = lines[lineIdx] ?? '';
    if (PAGE_HEAD_END_RE.test(rawLine)) {
      closeContest();
      pendingHeading = [];
      pendingMagnitude = null;
      pendingFourModeSummary = false;
      pendingSawColumnHeader = false;
      pendingMissingTotalHeader = false;
      pendingBallotsCast = null;
      pendingBallotsCastCols = null;
      pendingFourModeRowErrors = 0;
      continue;
    }

    // Capture contest-level Ballots Cast / Times Cast before boilerplate filtering drops it
    // (required for 4-mode multi-seat overvote arithmetic verification).
    if (state.open !== null || pendingHeading.length > 0) {
      const cleanedBallotLine = rawLine
        .replace(LEADING_PAGE_FURNITURE_RE, '')
        .replace(TRAILING_PAGE_FURNITURE_RE, '')
        .trim();
      const ballotRow = parseNumericRow(cleanedBallotLine, activeTotalColPos(), vendor);
      if (ballotRow !== null && CONTEST_BALLOTS_CAST_LABEL_RE.test(ballotRow.label)) {
        if (ballotRow.counts.length === 4) {
          const [b0 = 0, b1 = 0, b2 = 0, b3 = 0] = ballotRow.counts;
          const badSum = b0 + b1 + b2 !== b3;
          if (state.open !== null) {
            state.open.ballotsCast = b3;
            state.open.ballotsCastCols = ballotRow.counts;
            if (badSum) state.open.fourModeRowErrors += 1;
          } else {
            pendingBallotsCast = b3;
            pendingBallotsCastCols = ballotRow.counts;
            if (badSum) pendingFourModeRowErrors += 1;
          }
          continue;
        }
        if (ballotRow.counts.length === 1 && ballotRow.counts[0] !== undefined) {
          if (state.open !== null) {
            state.open.ballotsCast = ballotRow.counts[0];
          } else {
            pendingBallotsCast = ballotRow.counts[0];
          }
          continue;
        }
      }
      const ballotMeta = CONTEST_BALLOTS_META_RE.exec(cleanedBallotLine);
      if (ballotMeta?.[1] !== undefined) {
        const val = parseIntCount(ballotMeta[1]);
        if (state.open !== null) {
          state.open.ballotsCast = val;
        } else {
          pendingBallotsCast = val;
        }
        continue;
      }
    }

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
      PAGE_FOOTER_RE.test(line) ||
      DATE_LINE_RE.test(line) ||
      ELECTION_HEADER_LINE_RE.test(line) ||
      COUNTY_LOCATION_HEADER_RE.test(line) ||
      repeatedPageHeaders.has(line) ||
      TURNOUT_RATIO_LINE_RE.test(line)
    ) {
      continue;
    }
    if (isContestMetadataLine(line)) {
      continue;
    }
    // Positively recognize the exact 4-mode summary header (`[Choice Party] Precinct Absentee
    // Early Voting Total`) BEFORE `PRECINCT_MATRIX_HEADER_RE` while preserving the raw `Precinct`
    // label. Reset per contest and force `totalColPos = 'last'` for this form.
    if (FOUR_MODE_SUMMARY_HEADER_RE.test(line)) {
      if (CANDIDATE_COLUMN_HEADER_RE.test(line)) sawCandidateColumnHeader = true;
      sawSummaryColumnHeader = true;
      contestTotalColPos = 'last';
      if (state.open !== null) {
        state.open.isFourModeSummary = true;
        state.open.sawColumnHeader = true;
      } else {
        pendingFourModeSummary = true;
        pendingSawColumnHeader = true;
      }
      continue;
    }
    if (PRECINCT_MODE_HEADER_NO_TOTAL_RE.test(line)) {
      if (state.open !== null) {
        state.open.missingTotalHeader = true;
      } else {
        pendingMissingTotalHeader = true;
      }
      continue;
    }
    if (PRECINCT_MATRIX_HEADER_RE.test(line)) {
      sawPrecinctMatrixHeader = true;
      continue;
    }
    if (/\bTOTAL$/u.test(line) && !/\d/u.test(line) && line.split(' ').length >= 8) {
      closeContest();
      pendingHeading = [];
      continue;
    }
    if (PRECINCT_COLUMNS_HEADER_RE.test(line)) {
      if (CANDIDATE_COLUMN_HEADER_RE.test(line)) sawCandidateColumnHeader = true;
      if (state.open !== null) state.open.sawColumnHeader = true;
      else pendingSawColumnHeader = true;
      const lower = line.toLowerCase();
      if (/\btotal\b/u.test(lower)) {
        const totalPosIdx = lower.indexOf('total');
        const pctPosIdx = lower.search(/\b(?:precinct|pct\.?|ward)\b/u);
        if (pctPosIdx !== -1) {
          totalColPos = totalPosIdx < pctPosIdx ? 'first' : 'last';
        }
      }
      continue;
    }
    if (isColumnHeaderLine(line)) {
      if (CANDIDATE_COLUMN_HEADER_RE.test(line)) sawCandidateColumnHeader = true;
      sawSummaryColumnHeader = true;
      if (state.open !== null) state.open.sawColumnHeader = true;
      else pendingSawColumnHeader = true;
      const detected = detectTotalColumnPosition(line);
      if (detected !== null) totalColPos = detected;
      else if (CANDIDATE_TOTAL_HEADER_RE.test(line)) totalColPos = 'last';
      continue;
    }

    const wrappedParty = WRAPPED_PARTY_RE.exec(line);
    if (
      wrappedParty?.[1] !== undefined &&
      state.open !== null &&
      state.open.candidates.length > 0
    ) {
      const lastCandidate = state.open.candidates.at(-1);
      if (lastCandidate !== undefined) {
        const isWriteIn = /^W/iu.test(wrappedParty[1]);
        state.open.candidates[state.open.candidates.length - 1] = {
          ...lastCandidate,
          partyText: isWriteIn
            ? null
            : (normalizePartyCode(wrappedParty[1]) ?? lastCandidate.partyText),
          writeIn: lastCandidate.writeIn || isWriteIn,
        };
      }
      continue;
    }

    // Handle layouts where a contest's Total Votes line stands beside the next contest's title.
    if (
      state.open !== null &&
      (state.open.candidates.length > 0 || state.open.writeInTotalsLine > 0)
    ) {
      const inlineTotalNext = INLINE_TOTAL_NEXT_TITLE_RE.exec(line);
      if (
        inlineTotalNext?.groups?.['total'] !== undefined &&
        inlineTotalNext.groups['nextTitle'] !== undefined
      ) {
        state.open.printedTotalVotes = parseIntCount(inlineTotalNext.groups['total']);
        closeContest();
        const nextTitle = inlineTotalNext.groups['nextTitle'].trim();
        const nextVoteFor = parseVoteFor(nextTitle);
        if (nextVoteFor !== null) pendingMagnitude = nextVoteFor;
        pendingHeading.push(nextTitle);
        continue;
      }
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

    // A contest heading ending in a district/ward/seat/measure number or a calendar year in a date
    // or election header (with no trailing percentage) must never be misread as a candidate vote row.
    // Never treat a standalone `NO <votes>` ballot-question / retention vote row as `No. <number>`.
    const isStandaloneNoVoteRow = /^NO\s+(?:\d{1,3}(?:,\d{3})*|\d+)$/iu.test(line);
    const isLikelyNumberedHeading =
      !isStandaloneNoVoteRow &&
      !PERCENT_TOKEN.test(line.split(/\s+/u).at(-1) ?? '') &&
      (HEADING_TRAILING_NUMBER_RE.test(line) || TRAILING_YEAR_HEADING_RE.test(line));

    // Discard post-contest metadata/summary lines (such as "Overvotes 0", "Undervotes 12",
    // "Ballots Cast 500 50.0%", or "Voter Turnout 68.5%") that appear between contests so they
    // never leak into the next contest's heading.
    if (state.open === null && pendingHeading.length === 0 && !isLikelyNumberedHeading) {
      const strayNumeric = parseNumericRow(line, totalColPos, vendor);
      if (
        strayNumeric !== null &&
        (OVERVOTES_LABEL_RE.test(strayNumeric.label) ||
          UNDERVOTES_LABEL_RE.test(strayNumeric.label) ||
          TOTAL_VOTES_LABEL_RE.test(strayNumeric.label) ||
          CONTEST_TOTALS_LABEL_RE.test(strayNumeric.label) ||
          SKIP_NON_CANDIDATE_LABEL_RE.test(strayNumeric.label))
      ) {
        continue;
      }
    }

    const numeric =
      isLikelyNumberedHeading || (state.open === null && pendingHeading.length === 0)
        ? null
        : parseNumericRow(line, activeTotalColPos(), vendor);
    if (numeric !== null) {
      const label = numeric.label;

      if (TOTAL_VOTES_LABEL_RE.test(label)) {
        const target = state.open ?? ensureOpen();
        if (target !== null) {
          if (numeric.ambiguousColumns || (!target.sawColumnHeader && numeric.pcts.length >= 2)) {
            target.ambiguousMultiColumn = true;
          }
          if (target.isFourModeSummary) {
            if (
              numeric.counts.length !== 4 ||
              (numeric.counts[0] ?? 0) + (numeric.counts[1] ?? 0) + (numeric.counts[2] ?? 0) !==
                (numeric.counts[3] ?? -1)
            ) {
              target.fourModeRowErrors += 1;
            }
            target.castVotesCols = numeric.counts;
            target.castVotesPcts = numeric.pcts;
          }
          target.printedTotalVotes = numeric.totalVote;
          target.printedTotalLabelIsTotalVotes = /^Total\s+Votes$/iu.test(label);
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
          const hasAnyCandidates =
            target.candidates.length > 0 ||
            target.writeInTotalsLine > 0 ||
            target.unresolvedWriteIn > 0;
          if (hasAnyCandidates && ballotSum + preTotalWi === numeric.totalVote) {
            target.postTotalSumClosed = true;
          }
          const nextLine = lines[lineIdx + 1] ?? '';
          const nextNumeric =
            nextLine !== '' ? parseNumericRow(nextLine, activeTotalColPos(), vendor) : null;
          const nextIsPostTotalRow =
            nextNumeric !== null &&
            (WRITEIN_TOTALS_LABEL_RE.test(nextNumeric.label) ||
              UNRESOLVED_WRITEIN_LABEL_RE.test(nextNumeric.label) ||
              UNDERVOTES_LABEL_RE.test(nextNumeric.label) ||
              OVERVOTES_LABEL_RE.test(nextNumeric.label) ||
              CONTEST_TOTALS_LABEL_RE.test(nextNumeric.label) ||
              CONTEST_BALLOTS_CAST_LABEL_RE.test(nextNumeric.label));
          if (
            vendor === 'hart' &&
            hasAnyCandidates &&
            !nextIsPostTotalRow &&
            !target.isFourModeSummary
          ) {
            closeContest();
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
          if (state.open.isFourModeSummary) {
            if (
              numeric.counts.length !== 4 ||
              (numeric.counts[0] ?? 0) + (numeric.counts[1] ?? 0) + (numeric.counts[2] ?? 0) !==
                (numeric.counts[3] ?? -1)
            ) {
              state.open.fourModeRowErrors += 1;
            } else {
              const prev = state.open.overvoteCols ?? [0, 0, 0, 0];
              state.open.overvoteCols = [
                prev[0] + (numeric.counts[0] ?? 0),
                prev[1] + (numeric.counts[1] ?? 0),
                prev[2] + (numeric.counts[2] ?? 0),
                prev[3] + (numeric.counts[3] ?? 0),
              ];
            }
          }
          state.open.overvotes += numeric.totalVote;
          state.open.sawOverUnder = true;
        }
        continue;
      }

      if (UNDERVOTES_LABEL_RE.test(label)) {
        if (state.open !== null) {
          if (state.open.isFourModeSummary) {
            if (
              numeric.counts.length !== 4 ||
              (numeric.counts[0] ?? 0) + (numeric.counts[1] ?? 0) + (numeric.counts[2] ?? 0) !==
                (numeric.counts[3] ?? -1)
            ) {
              state.open.fourModeRowErrors += 1;
            } else {
              const prev = state.open.undervoteCols ?? [0, 0, 0, 0];
              state.open.undervoteCols = [
                prev[0] + (numeric.counts[0] ?? 0),
                prev[1] + (numeric.counts[1] ?? 0),
                prev[2] + (numeric.counts[2] ?? 0),
                prev[3] + (numeric.counts[3] ?? 0),
              ];
            }
          }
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

      // When an Electionware contest has already printed Total Votes Cast AND the pre-total rows
      // already reconcile exactly (`postTotalSumClosed`), skip individual post-total write-in
      // breakdown lines (such as Niobrara County's multi-page write-in itemization beneath the
      // contest total) so they do not double-count against Write-In Totals. Still record a single
      // post-total unresolved Write-In line when no write-ins preceded Total Votes so Rule W
      // (write-in printed apart below Total Votes) can verify or withhold the contest.
      if (
        state.open !== null &&
        pendingHeading.length === 0 &&
        isPostTotalSumClosed(state.open) &&
        !(
          (isWriteInTotals || isUnresolvedWriteIn) &&
          state.open.writeInTotalsLine === 0 &&
          state.open.unresolvedWriteIn === 0
        )
      ) {
        continue;
      }

      const target = ensureOpen();
      if (target === null) {
        continue;
      }

      if (numeric.ambiguousColumns || (!target.sawColumnHeader && numeric.pcts.length >= 2)) {
        target.ambiguousMultiColumn = true;
      }

      const singleRowPct = numeric.pcts.length === 1 ? (numeric.pcts[0] ?? null) : null;

      if (isWriteInTotals) {
        if (target.postTotalSumClosed && target.writeInTotalsLine > 0) continue;
        target.writeInTotalsLine += numeric.totalVote;
        target.writeInTotalsRowCount += 1;
        target.writeInTotalsPct = target.writeInTotalsRowCount === 1 ? singleRowPct : null;
        if (target.isFourModeSummary) {
          target.fourModeCandidateRows.push({
            counts: numeric.counts,
            pcts: numeric.pcts,
            isWriteIn: true,
          });
        }
        recordRowSumCheck(target, numeric.counts);
        recordRowModeVerification(target, numeric);
        continue;
      }

      if (isUnresolvedWriteIn) {
        if (
          target.postTotalSumClosed &&
          (target.writeInTotalsLine > 0 || target.unresolvedWriteIn > 0)
        ) {
          continue;
        }
        // CR-88: NEVER silently discard or zero out unresolvedWriteIn!
        if (target.candidates.some((c) => c.writeIn)) {
          target.sawUnresolvedWriteInAfterNamedWriteIn = true;
        } else {
          target.sawUnresolvedWriteInBeforeNamedWriteIn = true;
        }
        target.unresolvedWriteIn += numeric.totalVote;
        target.unresolvedWriteInRowCount += 1;
        target.unresolvedWriteInPct = target.unresolvedWriteInRowCount === 1 ? singleRowPct : null;
        if (target.isFourModeSummary && target.castVotesCols === null) {
          target.fourModeCandidateRows.push({
            counts: numeric.counts,
            pcts: numeric.pcts,
            isWriteIn: true,
          });
        }
        recordRowSumCheck(target, numeric.counts);
        recordRowModeVerification(target, numeric);
        continue;
      }

      if (namedWiRaw !== undefined) {
        const { name, partyText } = extractCandidateParty(namedWiRaw);
        if (name !== '') {
          if (target.printedTotalVotes !== null) {
            target.sawPrintedTotalBeforeNamedWriteIn = true;
            target.sawNamedWriteInAfterTotal = true;
          } else {
            target.sawNamedWriteInBeforeTotal = true;
          }
          if (numeric.rowAddsUp) target.rowsAddUp += 1;
          if (target.postTotalSumClosed && target.writeInTotalsLine > 0) {
            const existingNamedWi = target.candidates
              .filter((c) => c.writeIn)
              .reduce((sum, c) => sum + c.votes, 0);
            if (existingNamedWi + numeric.totalVote <= target.writeInTotalsLine) {
              target.candidates.push({
                name,
                partyText,
                votes: numeric.totalVote,
                writeIn: true,
                pct: singleRowPct,
              });
            }
            continue;
          }
          target.candidates.push({
            name,
            partyText,
            votes: numeric.totalVote,
            writeIn: true,
            pct: singleRowPct,
          });
          if (target.isFourModeSummary && target.castVotesCols === null) {
            target.fourModeCandidateRows.push({
              counts: numeric.counts,
              pcts: numeric.pcts,
              isWriteIn: true,
            });
          }
          recordRowSumCheck(target, numeric.counts);
          recordRowModeVerification(target, numeric);
        }
        continue;
      }

      const { name, partyText } = extractCandidateParty(label);
      if (name !== '' && !isNoCandidatePlaceholder(name) && !isPageFurnitureName(name)) {
        if (numeric.rowAddsUp) target.rowsAddUp += 1;
        target.candidates.push({
          name,
          partyText,
          votes: numeric.totalVote,
          writeIn: false,
          pct: singleRowPct,
        });
        if (target.isFourModeSummary) {
          target.fourModeCandidateRows.push({
            counts: numeric.counts,
            pcts: numeric.pcts,
            isWriteIn: false,
          });
        }
        recordRowSumCheck(target, numeric.counts);
        recordRowModeVerification(target, numeric);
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

    // Non-numeric standalone precinct section header (e.g. "Precinct 101" or "Pct. 4 - Oak Ridge"):
    // never glue the precinct label onto a contest heading or split a wrapped contest heading.
    if (isPrecinctSectionLine(line)) {
      if (state.open !== null && state.open.printedTotalVotes !== null) {
        closeContest();
      }
      continue;
    }

    // Non-numeric line: closes any already-populated contest and starts/extends a contest heading,
    // except when the line repeats the currently open contest heading (e.g. after a page break or
    // precinct divider before the contest's Total Votes line has closed it).
    if (state.open !== null) {
      const incomingTitle = cleanCanvassContestTitle(stripVoteForClause(line));
      const openTitle = cleanCanvassContestTitle(stripVoteForClause(state.open.rawTitle));
      if (
        state.open.printedTotalVotes === null &&
        incomingTitle !== '' &&
        openTitle !== '' &&
        incomingTitle.toLowerCase() === openTitle.toLowerCase()
      ) {
        continue;
      }
      closeContest();
    }
    if (isCanvassTitleNoiseLine(line)) {
      continue;
    }
    const inlineVoteFor = parseVoteFor(line);
    if (inlineVoteFor !== null) {
      notePendingMagnitude(inlineVoteFor);
    }
    const cleanedLine = cleanCanvassContestTitle(line);
    if (cleanedLine !== '') {
      pendingHeading.push(cleanedLine);
    }
  }

  closeContest();

  const mergedContests = mergePrecinctContests(sourceId, jurisdictionText, contests, withheld);
  const hasSummaryColumnHeader = sawCandidateColumnHeader || sawSummaryColumnHeader;
  const hasVerifiedOrPartySummaryContests =
    mergedContests.length > 0 &&
    mergedContests.some(
      (record) =>
        record.verification === 'verified' ||
        record.tally.candidates.some((candidate) => candidate.partyText !== null),
    );
  const isPrecinctMatrixSovc =
    (hasSovcHeader && sawPrecinctMatrixHeader && !hasSummaryColumnHeader) ||
    (hasSovcHeader && !hasSummaryColumnHeader && !hasVerifiedOrPartySummaryContests) ||
    (sawPrecinctMatrixHeader && !hasSummaryColumnHeader && vendor === 'unknown');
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

  const accounting = auditCanvassParseResult(
    rawLines,
    {
      vendor,
      contests: acceptedContests,
      withheld,
      skippedBallotQuestions,
    },
    {
      state: options?.state ?? 'US',
      county: options?.jurisdictionText ?? null,
      sourceId: options?.sourceId ?? DEFAULT_SOURCE,
      layout: vendor,
    },
  );

  return {
    vendor,
    certification,
    electionLabel,
    tallies: sortTallies(acceptedContests.map((c) => c.tally)),
    contests: acceptedContests,
    withheld,
    skippedBallotQuestions,
    accounting,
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
      isColumnHeaderLine(line)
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
