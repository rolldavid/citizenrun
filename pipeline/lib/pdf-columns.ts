// Geometric PDF column-firewall and multi-column reading-order utilities.
// Strips right-hand contact/staff columns using positioned PDF `(x, y)` geometry BEFORE line
// assembly so emails, phones, addresses, and staff names never interleave with elected officials,
// splits multi-column pages along natural vertical gutters, and assembles deterministic reading
// lines. Pure.
import { looksPersonal } from '@citizenrun/shared';

/** A positioned text item extracted from one PDF page (`x` left edge, `y` baseline). */
export type PositionedPdfItem = {
  readonly x: number;
  readonly y: number;
  readonly str: string;
  readonly width?: number;
};

export type StripRightColumnsOptions<T extends PositionedPdfItem = PositionedPdfItem> = {
  /**
   * Optional explicit horizontal cutoff (`x >= cutoffX - margin` is stripped).
   * When omitted, the cutoff is derived from the leftmost forbidden column header located to the
   * right of the left-anchor column.
   */
  readonly cutoffX?: number;
  /** Header/marker patterns identifying forbidden right-hand columns (staff/contact/address). */
  readonly forbiddenPatterns?: readonly RegExp[];
  /** Optional pattern identifying a left-anchor column header (e.g. `Board Of Supervisors`). */
  readonly leftAnchorPattern?: RegExp;
  /** Minimum horizontal distance to the right of the left anchor before a marker triggers a cutoff. */
  readonly minColumnGap?: number;
  /** Safety margin (points) subtracted from a detected marker's `x` to catch slight left jitter. */
  readonly margin?: number;
  /** Preserves full-width page or section headings even when `item.x >= cutoffX`. */
  readonly keepHeading?: (text: string, item: T) => boolean;
  /** When true (default), headings whose text matches personal contact data are never preserved. */
  readonly stripPersonalHeadings?: boolean;
};

export type StripRightColumnsResult<T extends PositionedPdfItem = PositionedPdfItem> = {
  readonly items: readonly T[];
  readonly cutoffX: number | null;
  readonly strippedCount: number;
  readonly matchedMarkers: readonly string[];
};

export type SplitColumnsOptions<T extends PositionedPdfItem = PositionedPdfItem> = {
  /** Minimum horizontal gutter width (in PDF points) required to split adjacent columns. */
  readonly minGap?: number;
  /** Optional upper bound on column count; keeps the widest gutters when exceeded. */
  readonly maxColumns?: number;
  /** Optional pattern for repeating column headers (e.g. section titles starting each column). */
  readonly anchorPattern?: RegExp;
  /** Excludes full-width headers/footers from gutter computation while still placing them. */
  readonly ignoreForGutter?: (text: string, item: T) => boolean;
};

export const DEFAULT_Y_TOLERANCE = 3;
export const DEFAULT_MIN_COLUMN_GAP = 80;
export const DEFAULT_GUTTER_MIN_GAP = 40;
export const DEFAULT_CUTOFF_MARGIN = 5;

/** Default column header/marker patterns representing staff or personal contact columns. */
export const DEFAULT_FORBIDDEN_COLUMN_PATTERNS: readonly RegExp[] = [
  /^(?:office\s+)?staff\s*:?$/iu,
  /^district\s+(?:manager|technician|secretary|clerk|conservationist|staff)\s*:?$/iu,
  /^conservationist\s*:?$/iu,
  /^(?:mailing\s+|physical\s+|street\s+|home\s+|office\s+)?address\s*:?$/iu,
  /^e-?mail(?:\s+address)?\s*:?$/iu,
  /^(?:office\s+|work\s+|home\s+|cell\s+)?(?:phone|telephone|tel\.?)(?:\s+(?:number|#))?\s*:?$/iu,
  /^fax(?:\s+(?:number|#))?\s*:?$/iu,
  /^contact(?:\s+(?:info|information))?\s*:?$/iu,
  /^office\s+hours\s*:?$/iu,
];

function normalizeText(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Strips right-hand contact/staff columns by PDF `(x, y)` geometry BEFORE line assembly.
 * Locates header/marker tokens matching forbidden column patterns to the right of the left-anchor
 * column and drops every positioned item at `x >= cutoffX`, while optionally preserving full-width
 * section headings matching `keepHeading`.
 */
export function stripRightColumns<T extends PositionedPdfItem>(
  items: readonly T[],
  options: StripRightColumnsOptions<T> = {},
): StripRightColumnsResult<T> {
  if (items.length === 0) {
    return { items: [], cutoffX: null, strippedCount: 0, matchedMarkers: [] };
  }

  const forbiddenPatterns = options.forbiddenPatterns ?? DEFAULT_FORBIDDEN_COLUMN_PATTERNS;
  const minColumnGap = options.minColumnGap ?? DEFAULT_MIN_COLUMN_GAP;
  const margin = options.margin ?? DEFAULT_CUTOFF_MARGIN;
  const stripPersonalHeadings = options.stripPersonalHeadings ?? true;

  let effectiveCutoff: number | null = null;
  const matchedMarkers: string[] = [];

  if (options.cutoffX !== undefined) {
    effectiveCutoff = options.cutoffX - margin;
  } else {
    let leftAnchorX: number | null = null;
    if (options.leftAnchorPattern !== undefined) {
      const anchorXs = items
        .filter((item) => options.leftAnchorPattern?.test(normalizeText(item.str)) === true)
        .map((item) => item.x);
      if (anchorXs.length > 0) {
        leftAnchorX = Math.min(...anchorXs);
      }
    } else {
      const nonHeadingXs = items
        .filter((item) => {
          const text = normalizeText(item.str);
          return text !== '' && options.keepHeading?.(text, item) !== true;
        })
        .map((item) => item.x);
      const candidateXs = nonHeadingXs.length > 0 ? nonHeadingXs : items.map((item) => item.x);
      if (candidateXs.length > 0) {
        leftAnchorX = Math.min(...candidateXs);
      }
    }

    if (leftAnchorX !== null) {
      const minMarkerX = leftAnchorX + minColumnGap;
      const rightMarkers = items.filter((item) => {
        if (item.x < minMarkerX) return false;
        const text = normalizeText(item.str);
        return text !== '' && forbiddenPatterns.some((pattern) => pattern.test(text));
      });
      if (rightMarkers.length > 0) {
        effectiveCutoff = Math.min(...rightMarkers.map((item) => item.x)) - margin;
        const uniqueMarkers = new Set(rightMarkers.map((item) => normalizeText(item.str)));
        matchedMarkers.push(...[...uniqueMarkers].sort(byteOrder));
      }
    }
  }

  if (effectiveCutoff === null) {
    return { items: [...items], cutoffX: null, strippedCount: 0, matchedMarkers };
  }

  const kept: T[] = [];
  let strippedCount = 0;
  for (const item of items) {
    if (item.x < effectiveCutoff) {
      kept.push(item);
      continue;
    }
    const text = normalizeText(item.str);
    const preserveHeading =
      options.keepHeading?.(text, item) === true &&
      (!stripPersonalHeadings || !looksPersonal(text));
    if (preserveHeading) {
      kept.push(item);
    } else {
      strippedCount += 1;
    }
  }

  return {
    items: kept,
    cutoffX: effectiveCutoff,
    strippedCount,
    matchedMarkers,
  };
}

/**
 * Splits two-column or multi-column PDF directory pages along natural vertical gutters (`minGap`)
 * so each column is assembled independently without interleaving horizontally adjacent entries.
 */
export function splitColumnsByX<T extends PositionedPdfItem>(
  items: readonly T[],
  options: SplitColumnsOptions<T> = {},
): readonly (readonly T[])[] {
  if (items.length === 0) return [];

  const minGap = Math.max(1, options.minGap ?? DEFAULT_GUTTER_MIN_GAP);
  const maxColumns =
    options.maxColumns !== undefined ? Math.max(1, Math.floor(options.maxColumns)) : null;

  if (maxColumns === 1) return [[...items]];

  // When an explicit column-heading anchor pattern is provided, derive gutters from those anchors
  // first (matching multi-column county directory layouts with repeated section headings).
  if (options.anchorPattern !== undefined) {
    const anchorXs = items
      .filter((item) => options.anchorPattern?.test(normalizeText(item.str)) === true)
      .map((item) => item.x)
      .sort((a, b) => a - b);

    const anchorClusters: number[][] = [];
    for (const x of anchorXs) {
      const last = anchorClusters.at(-1);
      if (last === undefined || x - (last.at(-1) ?? x) >= minGap) {
        anchorClusters.push([x]);
      } else {
        last.push(x);
      }
    }

    if (anchorClusters.length >= 2) {
      const gaps: { readonly cutX: number; readonly width: number }[] = [];
      for (let i = 0; i < anchorClusters.length - 1; i += 1) {
        const leftMax = Math.max(...(anchorClusters[i] ?? [0]));
        const rightMin = Math.min(...(anchorClusters[i + 1] ?? [0]));
        const width = rightMin - leftMax;
        if (width >= minGap) {
          gaps.push({ cutX: Math.floor((leftMax + rightMin) / 2), width });
        }
      }
      if (gaps.length > 0) {
        return partitionByGutters(items, gaps, maxColumns);
      }
    }
  }

  // General interval-merging gutter detection across positioned item spans `[x, x + width]`.
  const spans: { readonly start: number; readonly end: number }[] = [];
  for (const item of items) {
    const text = normalizeText(item.str);
    if (text === '') continue;
    if (options.ignoreForGutter?.(text, item) === true) continue;
    const width = Math.max(0, item.width ?? 0);
    spans.push({ start: item.x, end: item.x + width });
  }

  if (spans.length === 0) return [[...items]];

  spans.sort((a, b) => a.start - b.start || a.end - b.end);

  const merged: { start: number; end: number }[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last === undefined || span.start - last.end >= minGap) {
      merged.push({ start: span.start, end: span.end });
    } else if (span.end > last.end) {
      last.end = span.end;
    }
  }

  if (merged.length <= 1) return [[...items]];

  const gaps: { readonly cutX: number; readonly width: number }[] = [];
  for (let i = 0; i < merged.length - 1; i += 1) {
    const left = merged[i];
    const right = merged[i + 1];
    if (left === undefined || right === undefined) continue;
    const width = right.start - left.end;
    if (width >= minGap) {
      gaps.push({ cutX: (left.end + right.start) / 2, width });
    }
  }

  if (gaps.length === 0) return [[...items]];
  return partitionByGutters(items, gaps, maxColumns);
}

function partitionByGutters<T extends PositionedPdfItem>(
  items: readonly T[],
  gaps: readonly { readonly cutX: number; readonly width: number }[],
  maxColumns: number | null,
): readonly (readonly T[])[] {
  const selectedGaps =
    maxColumns !== null && gaps.length > maxColumns - 1
      ? [...gaps]
          .sort((a, b) => b.width - a.width || a.cutX - b.cutX)
          .slice(0, maxColumns - 1)
          .sort((a, b) => a.cutX - b.cutX)
      : [...gaps].sort((a, b) => a.cutX - b.cutX);

  const cuts = selectedGaps.map((gap) => gap.cutX);
  const buckets: T[][] = Array.from({ length: cuts.length + 1 }, () => []);

  for (const item of items) {
    let colIdx = cuts.length;
    for (let i = 0; i < cuts.length; i += 1) {
      if (item.x < (cuts[i] ?? Number.POSITIVE_INFINITY)) {
        colIdx = i;
        break;
      }
    }
    buckets[colIdx]?.push(item);
  }

  return buckets.filter((bucket) => bucket.length > 0);
}

/**
 * Groups positioned PDF text items into deterministic top-to-bottom, left-to-right reading lines.
 * Items whose baselines differ by at most `yTolerance` points share one line.
 */
export function assembleReadingLines(
  items: readonly PositionedPdfItem[],
  yTolerance: number = DEFAULT_Y_TOLERANCE,
): string[] {
  if (items.length === 0) return [];

  const tolerance = Math.max(0, yTolerance);
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x || byteOrder(a.str, b.str));

  const lines: { readonly anchorY: number; readonly items: PositionedPdfItem[] }[] = [];
  for (const item of sorted) {
    const clean = normalizeText(item.str);
    if (clean === '') continue;
    const match = lines.find((line) => Math.abs(line.anchorY - item.y) <= tolerance);
    if (match === undefined) {
      lines.push({ anchorY: item.y, items: [item] });
    } else {
      match.items.push(item);
    }
  }

  return lines
    .map((line) =>
      normalizeText(
        [...line.items]
          .sort((a, b) => a.x - b.x || b.y - a.y || byteOrder(a.str, b.str))
          .map((item) => item.str)
          .join(' '),
      ),
    )
    .filter((line) => line !== '');
}
