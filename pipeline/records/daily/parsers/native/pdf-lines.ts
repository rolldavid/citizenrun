// A roll-call PDF as the text a native parser reads: each page's text items grouped into lines by
// their height on the page, top to bottom, each line's items left to right and joined by a tab,
// and a form feed line between pages. A grid of names (a journal's vote lists, a vote record's
// columns) keeps one item per name, which plain text extraction would run together.
import { getDocumentProxy } from 'unpdf';

import { appendAll } from '../../../../lib/arrays.ts';

/** Items whose baselines differ by no more than this many points share a line. */
const SAME_LINE = 2;

/** The line that separates two pages. */
export const PAGE_BREAK = '\f';

type Item = { readonly x: number; readonly y: number; readonly text: string };

function linesOf(items: readonly Item[]): string[] {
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
  return lines.map((line) =>
    [...line]
      .sort((a, b) => a.x - b.x)
      .map((item) => item.text)
      .join('\t'),
  );
}

/** The PDF's pages (all, or those listed, counted from 1) as tab-separated item lines. */
export async function pdfItemLines(bytes: Uint8Array, pages?: readonly number[]): Promise<string> {
  // The reader may take over the buffer it is given, so it gets a copy.
  const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  const out: string[] = [];
  const wanted = pages ?? Array.from({ length: pdf.numPages }, (_, i) => i + 1);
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
      items.push({ x: transform[4] ?? 0, y: transform[5] ?? 0, text });
    }
    if (out.length > 0) out.push(PAGE_BREAK);
    appendAll(out, linesOf(items));
  }
  return `${out.join('\n')}\n`;
}
