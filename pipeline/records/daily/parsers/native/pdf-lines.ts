// A roll-call PDF as the text a native parser reads: each page's text items grouped into lines by
// their height on the page, top to bottom, each line's items left to right and joined by a tab,
// and a form feed line between pages. A grid of names (a journal's vote lists, a vote record's
// columns) keeps one item per name, which plain text extraction would run together.
import { getDocumentProxy } from 'unpdf';

import { appendAll } from '../../../../lib/arrays.ts';

/** Items whose baselines differ by no more than this many points share a line. */
const SAME_LINE = 2;

/** Horizontal gap threshold in points: closer adjacent items join with a space, wider gaps with a tab. */
export const PDF_COLUMN_GAP_PTS = 9;

/** The line that separates two pages. */
export const PAGE_BREAK = '\f';

export type PdfLinesOptions = {
  /** 1-based page numbers to read; absent reads every page. */
  readonly pages?: readonly number[];
  /**
   * When set, adjacent items on a line whose horizontal gap is strictly less than this many points
   * join with a single space instead of a tab (preventing split names from breaking into columns).
   */
  readonly joinGapPts?: number;
};

type Item = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly text: string;
};

/** Rebuilds visual lines from positioned PDF text items, sorted top-to-bottom then left-to-right. */
export function buildPdfItemLines(items: readonly Item[], joinGapPts?: number): string[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Item[][] = [];
  for (const item of sorted) {
    const last = lines.at(-1);
    const first = last?.[0];
    if (last !== undefined && first !== undefined && Math.abs(first.y - item.y) <= SAME_LINE) {
      last.push(item);
    } else {
      lines.push([item]);
    }
  }
  return lines.map((line) => {
    const ordered = [...line].sort((a, b) => a.x - b.x);
    if (joinGapPts === undefined) {
      return ordered.map((item) => item.text).join('\t');
    }
    let out = '';
    for (let i = 0; i < ordered.length; i += 1) {
      const current = ordered[i];
      if (current === undefined) continue;
      if (i > 0) {
        const prev = ordered[i - 1];
        const gap = prev === undefined ? joinGapPts : current.x - (prev.x + prev.width);
        out += gap < joinGapPts ? ' ' : '\t';
      }
      out += current.text;
    }
    return out;
  });
}

/** Extracts each PDF page's rebuilt lines separately along with the document's total page count. */
export async function pdfItemPages(
  bytes: Uint8Array,
  opts: PdfLinesOptions = {},
): Promise<{ readonly pages: number; readonly pageTexts: readonly string[] }> {
  // The reader may take over the buffer it is given, so it gets a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  try {
    const wanted = opts.pages ?? Array.from({ length: pdf.numPages }, (_, i) => i + 1);
    const pageTexts: string[] = [];
    for (const number of wanted) {
      if (number < 1 || number > pdf.numPages) continue;
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const text = item.str.replace(/\s+/gu, ' ').trim();
        if (text === '') continue;
        const transform = item.transform as readonly number[];
        const width = 'width' in item && typeof item.width === 'number' ? item.width : 0;
        items.push({ x: transform[4] ?? 0, y: transform[5] ?? 0, width, text });
      }
      pageTexts.push(buildPdfItemLines(items, opts.joinGapPts).join('\n'));
    }
    return { pages: pdf.numPages, pageTexts };
  } finally {
    const destroyable = pdf as { destroy?: () => Promise<unknown> };
    if (typeof destroyable.destroy === 'function') {
      try {
        await destroyable.destroy();
      } catch {
        // Ignore teardown errors from an already-failed PDF document.
      }
    }
  }
}

/** The PDF's pages (all, or those listed, counted from 1) as tab-separated item lines. */
export async function pdfItemLines(
  bytes: Uint8Array,
  pagesOrOpts?: readonly number[] | PdfLinesOptions,
): Promise<string> {
  const opts: PdfLinesOptions = Array.isArray(pagesOrOpts)
    ? { pages: pagesOrOpts }
    : ((pagesOrOpts as PdfLinesOptions | undefined) ?? {});
  const { pageTexts } = await pdfItemPages(bytes, opts);
  const out: string[] = [];
  for (const pageText of pageTexts) {
    if (out.length > 0) out.push(PAGE_BREAK);
    if (pageText !== '') {
      appendAll(out, pageText.split('\n'));
    }
  }
  return `${out.join('\n')}\n`;
}

/**
 * The PDF's pages as tab-separated `<x>@<text>` item lines (with rounded horizontal coordinates),
 * used by tabular checkmark roll-call sheets whose column meaning comes from horizontal position.
 */
export async function pdfPositionedLines(
  bytes: Uint8Array,
  pages?: readonly number[],
): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  try {
    const wanted = pages ?? Array.from({ length: pdf.numPages }, (_, i) => i + 1);
    const out: string[] = [];
    for (const number of wanted) {
      if (number < 1 || number > pdf.numPages) continue;
      if (out.length > 0) out.push(PAGE_BREAK);
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const text = item.str.replace(/\s+/gu, ' ').trim();
        if (text === '') continue;
        const transform = item.transform as readonly number[];
        const width = 'width' in item && typeof item.width === 'number' ? item.width : 0;
        const x = Math.round(transform[4] ?? 0);
        items.push({ x, y: transform[5] ?? 0, width, text: `${String(x)}@${text}` });
      }
      appendAll(out, buildPdfItemLines(items));
    }
    return `${out.join('\n')}\n`;
  } finally {
    const destroyable = pdf as { destroy?: () => Promise<unknown> };
    if (typeof destroyable.destroy === 'function') {
      try {
        await destroyable.destroy();
      } catch {
        // Ignore teardown errors from an already-failed PDF document.
      }
    }
  }
}
