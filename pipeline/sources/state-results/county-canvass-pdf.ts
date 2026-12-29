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

export type PdfGlyph = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly text: string;
  readonly rotated?: boolean | undefined;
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
    const proved = printedTotal !== null && candidates.length > 0 && sum === printedTotal;
    if (title !== '' && candidates.length > 0) {
      blocks.push({ title, printedTotal, candidates, sum, proved });
    }
  }
  return blocks;
}

function groupHorizontalLinesPlain(items: readonly PdfGlyph[]): readonly string[] {
  const rows: { y: number; items: PdfGlyph[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const existing = rows.find((row) => Math.abs(row.y - item.y) <= 2.5);
    if (existing === undefined) {
      rows.push({ y: item.y, items: [item] });
    } else {
      existing.items.push(item);
    }
  }
  return rows
    .sort((a, b) => b.y - a.y)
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

/**
 * Extracts reading-order text lines from a county canvass PDF using `unpdf`.
 * Automatically detects multi-column layouts, preserves full-width page headers, decodes
 * multi-contest horizontal Statement of Votes Cast tables, and supports explicit x-coordinate
 * column splits.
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
  const fixedStarts =
    options?.columns !== undefined && options.columns.length > 0
      ? [...options.columns].sort((a, b) => a - b)
      : [0];
  const lines: string[] = [];
  for (let pageNum = 1; pageNum <= doc.numPages; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const items: PdfGlyph[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const b: unknown = item.transform[1];
      const c: unknown = item.transform[2];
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
      const rotated =
        (typeof b === 'number' && Math.abs(b) > 0.01) ||
        (typeof c === 'number' && Math.abs(c) > 0.01);
      items.push({ x, y, width, text, rotated });
    }

    // Rule S: Statement of Votes Cast pages with side-by-side `Reg.` contest blocks.
    const sovcBlocks =
      options?.columns === undefined || options.columns.length === 0
        ? parseSovcHorizontalPageGlyphs(items)
        : [];
    if (sovcBlocks.length > 0) {
      // Preserve top banner lines for certification checks (above the first `Reg.` header).
      const topBanner = groupHorizontalLinesPlain(items).slice(0, 6);
      for (const banner of topBanner) {
        if (
          /\b(?:official|unofficial|certified|preliminary|general\s+election|primary\s+election|november|statement\s+of\s+votes\s+cast)\b/iu.test(
            banner,
          )
        ) {
          lines.push(banner);
        }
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
  options?: { readonly requireExplicitCertification?: boolean | undefined },
): CanvassCertificationCheck {
  const sample = text.slice(0, 6000);
  const hasUnofficial = UNOFFICIAL_BANNER.test(sample);
  const hasPreliminary = PRELIMINARY_BANNER.test(sample);
  const hasElectionNight = ELECTION_NIGHT_BANNER.test(sample);
  const hasExplicitCertified = EXPLICIT_CERTIFIED_BANNER.test(sample);
  const hasPostCanvassOverride =
    POST_CANVASS_OVERRIDE.test(sample) ||
    (/\bofficial\s+results\b/iu.test(sample) && /\bcumulative\s+results\s+report\b/iu.test(sample));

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
  /^(?:Summary\s+Results\s+Report|Cumulative\s+Results\s+Report|Election\s+Summary(?:\s+Report)?|Statement\s+of\s+Votes\s+Cast|Official\s+(?:Results|Summary|Canvass|Final|Election\s+(?:Results|Summary))|Certified\s+(?:Official|Final|Canvass|Results)|Final\s+Official|Page\s+\d+(?:\s+of\s+\d+)?|Run\s+Time|Run\s+Date|Last\s+Updated:|Report\s+generated|Printed\s+on|Canvass\s+Date|Registered\s+Voters|Ballots\s+Cast|Voter\s+Turnout|Turnout|Precincts\s+Reporting|Precincts\s+Reported|Precincts\s+Counted|Times\s+Cast|Times\s+Counted|Times\s+Blanked|Number\s+of\s+Precincts|Total\s+Ballots|Total\s+Number\s+of\s+Voters|Electionware|Dominion\s+Voting|Hart\s+InterCivic|Verity\b|Statistics\b|STATISTICS\b|[A-Z]{2}\s+[A-Za-z .'-]+\s+\d{6}\s+(?:General|Primary|Special)\s+Election\S*|(?:20\d{2}\s+)?(?:General|Primary|Special)\s+Election\s+\d+\s+Last\s+Updated:.*|[A-Za-z .'-]+\s+County\s+20\d{2}\s+(?:General|Primary|Special)\s+Election.*Summary\s+Results\s+Report)/iu;

const COUNTY_LOCATION_HEADER_RE =
  /^[A-Z][A-Za-z .'-]+\s+(?:County|Parish|Borough),\s+[A-Z][A-Za-z .]+$/u;

const HEADING_TRAILING_NUMBER_RE =
  /\b(?:District|Dist\.?|Subdistrict|Subdist\.?|Sub-?Dist\.?|Ward|Precinct|Pct\.?|Division|Div\.?|Position|Pos\.?|Seat|Zone|Area|Unit|Circuit|Judicial|School\s+District|SD|ESU|NRD|PPD|No\.?|#|Term|Year|Class|Group|Place|Office|Section|Court|Trustee\s+Area|Board\s+Member)\s+\d{1,4}$/iu;

const DATE_LINE_RE =
  /^(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}$/iu;

const ELECTION_HEADER_LINE_RE =
  /^(?:(?:20\d{2}\s+)?(?:General|Primary|Special|Municipal|Consolidated|Runoff)\s+Election(?:\s+(?:20\d{2}|Results|Summary|Canvass|Abstract))?(?:\s*[-–—]\s*(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*\d{4})?|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2}\s+(?:General|Primary|Special|Municipal|Consolidated|Runoff)\s+Election.*|(?:Official|Certified)\s+(?:20\d{2}\s+)?(?:General|Primary|Special|Municipal|Consolidated)\s+Election.*)$/iu;

const PAGE_HEAD_END_RE =
  /^(?:Registered\s+Voters\s+[\dO,. ]+\s*-\s*Total\s+Ballots|-?\s*Write-in\s+Ballots\s+\d|\d+\s+of\s*\d+\s+Precinc[a-z]*\s+Reporting|Voters\s+Cast:\s*[\d,]+\s+of|Election\s+Night\s+Polling\s+Places\s+Reporting|Summary\s+For\s+Jurisdiction\s+Wide,\s+All\s+Counters,\s+All\s+Races)/iu;
const WRAPPED_PARTY_RE = /^\((REP|DEM|LIB|IND|GRN|CST|CON|NP|WI|W)\)$/iu;

const COLUMN_HEADER_RE =
  /^(?:(?:Candidate|Choice)\s+)?(?:Party\s+)?(?:(?:TOTAL|Total(?:\s+Votes)?|VOTE\s*%|Vote\s*%|Pct\.?|Percent|%|Votes?|Election(?:\s+Day(?:\s+Voting)?)?|Day|Early(?:\s+Voting)?|Voting|Absentee(?:\s+Voting)?|Pre-?Process(?:\s+[A-Z])?|AVCB|Mail(?:-In)?|Provision(?:al)?|al|Question(?:ed)?|In-Person|Advance|Polls)(?:\s+|$))+$/iu;
const PRECINCT_COLUMNS_HEADER_RE =
  /^(?:(?:Candidate|Choice)\s+)?(?:Party\s+)?(?:(?:Total|TOTAL)\s+)?(?:(?:Precinct|Pct\.?|Ward)\s*[A-Za-z0-9#-]+\s*){2,}(?:Total|TOTAL)?$/iu;
const INLINE_TOTAL_NEXT_TITLE_RE =
  /^(?:Total\s+Votes(?:\s+Cast)?|Cast\s+Votes)\s*[:.]?\s*(?<total>\d{1,3}(?:,\d{3})*|\d+)(?:\s+\d{1,3}(?:\.\d+)?%)?\s+(?<nextTitle>[A-Za-z][A-Za-z0-9 .,'()/&#-]{3,})$/iu;

const TOTAL_VOTES_LABEL_RE = /^(?:Total\s+Votes\s+Cast|Total\s+Votes|Cast\s+Votes|Total)$/iu;
const CONTEST_TOTALS_LABEL_RE = /^Contest\s+Totals?$/iu;
const OVERVOTES_LABEL_RE = /^Over\s*votes?:?$/iu;
const UNDERVOTES_LABEL_RE = /^Under\s*votes?:?$/iu;
const WRITEIN_TOTALS_LABEL_RE =
  /^(?:Write-?In\s+Totals?|Total\s+Write-?Ins?|Write-?Ins?|Write-?In\s+Votes|Scattered|Scattering|All\s+Others)$/iu;
const UNRESOLVED_WRITEIN_LABEL_RE =
  /^(?:Not\s+Assigned|Unresolved\s+Write-?In(?:s)?|Write-?In\s*\(Unqualified\)|Write-?In\s*\(Miscellaneous\)|Miscellaneous\s*\(Write-?In\))$/iu;
const NAMED_WRITEIN_RE =
  /^(?:Write-?In\s*[:–—-]\s*(?<nameA>.+)|(?<nameB>.+?)\s*(?:\((?:Write-?In|WI|W)\)|(?:(?:Qualified|Declared)\s+)?WRITE-IN)|W\/I\s*[:–—-]?\s*(?<nameC>.+))$/iu;
const SKIP_NON_CANDIDATE_LABEL_RE =
  /^(?:Blank(?:s|\s+Votes|\s+Ballots)?|Blank\/Void|Spoiled|Void(?:s)?|No\s+Candidate|None\s+of\s+These\s+Candidates|Times\s+Cast|Times\s+Counted|Ballots\s+Cast|Registered\s+Voters|Residual\s+Votes|Unassigned)$/iu;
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
  readonly rowAddsUp: boolean;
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

  const rowSum =
    counts.length >= 3 &&
    trailing.at(-1)?.kind === 'pct' &&
    trailing.filter((t) => t.kind === 'pct').length === 1;
  const lastCount = counts.at(-1) ?? 0;
  const rowAddsUp = rowSum && counts.slice(0, -1).reduce((a, b) => a + b, 0) === lastCount;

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

  if (rowAddsUp) totalVote = lastCount;
  return { label, counts, totalVote, rowAddsUp };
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
  contestTotals: number | null;
  rowsAddUp: number;
  rowSumChecked: number;
  rowSumMismatches: number;
  singleColumnDataRows: number;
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
  const cleanedTitle = stripVoteForClause(panel.rawTitle);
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
      overvotes: 0,
      undervotes: 0,
      sawOverUnder: false,
      printedTotalVotes: null,
      contestTotals: null,
      rowsAddUp: 0,
      rowSumChecked: 0,
      rowSumMismatches: 0,
      singleColumnDataRows: 0,
    };
    pendingHeading = [];
    pendingMagnitude = null;
    return state.open;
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

    const cleanedTitle = stripVoteForClause(current.rawTitle);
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
    const namedCandidateVotes = tally.candidates.reduce((sum, c) => sum + c.votes, 0);
    const computedTotalVotes = namedCandidateVotes + tally.writeInTotal;

    if (
      printedTotalVotes === null &&
      current.candidates.length > 0 &&
      current.rowsAddUp === current.candidates.length
    ) {
      printedTotalVotes = computedTotalVotes;
    }

    if (printedTotalVotes !== null) {
      const topBallotVotes = Math.max(
        0,
        ...tally.candidates.filter((c) => !c.writeIn).map((c) => c.votes),
      );
      const writeInExcludedMatch =
        tally.candidates.length > 0 &&
        tally.writeInTotal > 0 &&
        tally.writeInTotal < topBallotVotes &&
        (namedCandidateVotes === printedTotalVotes ||
          ballotCandSum + namedWriteInSum === printedTotalVotes);
      if (computedTotalVotes === printedTotalVotes || writeInExcludedMatch) {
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
    } else if (current.rowSumChecked > 0 && current.singleColumnDataRows === 0) {
      // Precinct-columns layout with no contest total line: verify each row's precinct columns sum
      // strictly to its row total.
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
  };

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
    const matches =
      totalColPos === 'first'
        ? first === sumAfterFirst
        : totalColPos === 'last'
          ? last === sumBeforeLast
          : last === sumBeforeLast || first === sumAfterFirst;
    if (!matches) {
      target.rowSumMismatches += 1;
    }
  };

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx] ?? '';
    if (PAGE_HEAD_END_RE.test(line)) {
      closeContest();
      pendingHeading = [];
      pendingMagnitude = null;
      continue;
    }
    if (
      REPORT_BOILERPLATE_RE.test(line) ||
      DATE_LINE_RE.test(line) ||
      ELECTION_HEADER_LINE_RE.test(line) ||
      COUNTY_LOCATION_HEADER_RE.test(line)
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
    if (/\bTOTAL$/u.test(line) && !/\d/u.test(line) && line.split(' ').length >= 8) {
      closeContest();
      pendingHeading = [];
      continue;
    }
    if (PRECINCT_COLUMNS_HEADER_RE.test(line)) {
      if (CANDIDATE_COLUMN_HEADER_RE.test(line)) sawCandidateColumnHeader = true;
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
    if (COLUMN_HEADER_RE.test(line)) {
      if (CANDIDATE_COLUMN_HEADER_RE.test(line)) sawCandidateColumnHeader = true;
      const detected = detectTotalColumnPosition(line);
      if (detected !== null) totalColPos = detected;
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
          // Keep the contest open when the printed total stands ABOVE the candidate names
          // (e.g. Howard, Cass, Knox, Scott two-column layouts) or when an immediately following
          // Write-In line stands apart below Total Votes.
          const hasAnyCandidates =
            target.candidates.length > 0 ||
            target.writeInTotalsLine > 0 ||
            target.unresolvedWriteIn > 0;
          const nextLine = lines[lineIdx + 1] ?? '';
          const nextNumeric =
            nextLine !== '' ? parseNumericRow(nextLine, totalColPos, vendor) : null;
          const nextIsWriteIn =
            nextNumeric !== null &&
            (WRITEIN_TOTALS_LABEL_RE.test(nextNumeric.label) ||
              UNRESOLVED_WRITEIN_LABEL_RE.test(nextNumeric.label));
          if (vendor === 'hart' && hasAnyCandidates && !nextIsWriteIn) {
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
        recordRowSumCheck(target, numeric.counts);
        continue;
      }

      if (UNRESOLVED_WRITEIN_LABEL_RE.test(label)) {
        target.unresolvedWriteIn += numeric.totalVote;
        recordRowSumCheck(target, numeric.counts);
        continue;
      }

      const namedWi = NAMED_WRITEIN_RE.exec(label);
      const namedWiRaw =
        namedWi?.groups?.['nameA'] ?? namedWi?.groups?.['nameB'] ?? namedWi?.groups?.['nameC'];
      if (namedWiRaw !== undefined) {
        const { name, partyText } = extractCandidateParty(namedWiRaw);
        if (name !== '') {
          if (numeric.rowAddsUp) target.rowsAddUp += 1;
          target.candidates.push({
            name,
            partyText,
            votes: numeric.totalVote,
            writeIn: true,
          });
          recordRowSumCheck(target, numeric.counts);
        }
        continue;
      }

      const { name, partyText } = extractCandidateParty(label);
      if (name !== '' && !isPageFurnitureName(name)) {
        if (numeric.rowAddsUp) target.rowsAddUp += 1;
        target.candidates.push({
          name,
          partyText,
          votes: numeric.totalVote,
          writeIn: false,
        });
        recordRowSumCheck(target, numeric.counts);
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
