// The New Hampshire Secretary of State's candidate lists (2026 general candidate list, the state
// primary's cumulative filings and its winners): PDF reports printed in landscape, one table of
// Candidate Name, Domicile, Candidate (or Mailing) Address, City/State/Zip and Party under office,
// county and district headings. The address and City/State/Zip columns are the candidates' mailing
// addresses: the text layer drops every cell in them, so neither the stored snapshot nor anything
// read from it holds an address (D-084). The Domicile column (the town of residence) is kept in
// the body and never parsed.
//
// mm.nh.gov and sos.nh.gov refuse the pipeline (403), so the lists arrive only as owner-saved
// copies: each PDF is turned into its text layer with `nhTextLayer` (`text-layer.ts`) and the text
// layers are stored with `filings seed`, whose `combineParts` checks them again.
import { getDocumentProxy } from 'unpdf';
import { FilingFormatError } from '../../types.ts';
import type { RawPart } from '../../types.ts';

export const PART_MARKER = '#PART';
export const PAGE_MARKER = '#PAGE';
export const COLUMNS_MARKER = '#COLUMNS';

/** How far left of its column's header a cell may start and still belong to that column. */
export const COLUMN_SLACK = 8;

/** Text items whose baselines differ by at most this many points are one row. */
const ROW_SLACK = 2;

const BOM = String.fromCharCode(0xfeff);
const CELL = /^(\d{1,4}) (\S.*)$/u;

/** One text item of a row: its left edge in points (rounded, page as displayed) and its text. */
export type Cell = { readonly x: number; readonly text: string };

/**
 * A page's column edges from its header row: the name, the domicile, the first dropped column
 * (the address) and the party.
 */
export type Columns = {
  readonly name: number;
  readonly domicile: number;
  readonly dropped: number;
  readonly party: number;
};

/** One row of a body part: the page's columns and the row's kept cells. */
export type BodyRow = { readonly columns: Columns; readonly cells: readonly Cell[] };

/** One part of a combined body. */
export type BodyPart = {
  readonly url: string;
  readonly label: string;
  readonly rows: readonly BodyRow[];
};

function squash(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The columns a header row names, left to right; null when the row is not the lists' header. */
export function headerColumns(row: readonly Cell[]): Columns | null {
  const at = (test: (text: string) => boolean): number | undefined =>
    row.find((cell) => test(cell.text))?.x;
  const name = at((text) => text === 'Candidate Name');
  const domicile = at((text) => text === 'Domicile');
  const address = at((text) => /^(Candidate|Mailing) Address$/u.test(text));
  const city = at((text) => text === 'City/State/Zip');
  const party = at((text) => text === 'Party');
  if (
    name === undefined ||
    domicile === undefined ||
    address === undefined ||
    city === undefined ||
    party === undefined ||
    !(name < domicile && domicile < address && address < city && city < party)
  ) {
    return null;
  }
  return { name, domicile, dropped: address, party };
}

/** True when a cell at `x` lies in the dropped address and City/State/Zip columns. */
export function inDropped(x: number, columns: Columns): boolean {
  return x >= columns.dropped - COLUMN_SLACK && x < columns.party - COLUMN_SLACK;
}

function columnsLine(columns: Columns): string {
  return [
    COLUMNS_MARKER,
    String(columns.name),
    String(columns.domicile),
    String(columns.dropped),
    String(columns.party),
  ].join('\t');
}

/**
 * The PDF's rows without the address columns, page by page, as the page is displayed (a rotated
 * page is read upright): a line `#PAGE`, tab, the page number; a line `#COLUMNS` with the header's
 * four edges; then one line per row below the header, its kept cells left to right as
 * `<left edge> <text>` joined by tabs. The running titles above the header are dropped. Throws
 * FilingFormatError when the PDF cannot be read, holds no text, or a page with text has no header.
 */
export async function nhTextLayer(pdf: Uint8Array): Promise<string> {
  const pages: { x: number; y: number; text: string }[][] = [];
  try {
    // The reader may take over the buffer it is given, so it gets a copy.
    const doc = await getDocumentProxy(new Uint8Array(pdf), { verbosity: 0 });
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: { x: number; y: number; text: string }[] = [];
      for (const item of content.items) {
        if (!('str' in item)) {
          continue;
        }
        const text = squash(item.str);
        // The item's matrix is untyped in the reader: its fifth and sixth entries are x and y.
        const x: unknown = item.transform[4];
        const y: unknown = item.transform[5];
        if (text === '' || typeof x !== 'number' || typeof y !== 'number') {
          continue;
        }
        // The reader types the point as any[]: its two entries are the displayed x and y.
        const point: unknown[] = viewport.convertToViewportPoint(x, y);
        const left = point[0];
        const top = point[1];
        if (typeof left === 'number' && typeof top === 'number') {
          items.push({ x: Math.max(0, Math.round(left)), y: top, text });
        }
      }
      pages.push(items);
    }
  } catch {
    throw new FilingFormatError('the part is not a readable PDF');
  }
  const lines: string[] = [];
  let cells = 0;
  pages.forEach((items, index) => {
    if (items.length === 0) {
      return;
    }
    const rows: Cell[][] = [];
    let row: Cell[] = [];
    let rowY = 0;
    for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
      if (row.length === 0 || item.y - rowY > ROW_SLACK) {
        if (row.length > 0) {
          rows.push(row);
        }
        row = [];
        rowY = item.y;
      }
      row.push({ x: item.x, text: item.text });
    }
    rows.push(row);
    const sorted = rows.map((cellsOfRow) => [...cellsOfRow].sort((a, b) => a.x - b.x));
    const headerAt = sorted.findIndex((cellsOfRow) => headerColumns(cellsOfRow) !== null);
    const columns = headerAt === -1 ? null : headerColumns(sorted[headerAt] ?? []);
    if (columns === null) {
      throw new FilingFormatError('a page has no list header');
    }
    lines.push(`${PAGE_MARKER}\t${String(index + 1)}`, columnsLine(columns));
    for (const cellsOfRow of sorted.slice(headerAt + 1)) {
      const kept = cellsOfRow.filter((cell) => !inDropped(cell.x, columns));
      if (kept.length > 0) {
        lines.push(kept.map((cell) => `${String(cell.x)} ${cell.text}`).join('\t'));
        cells += kept.length;
      }
    }
  });
  if (cells === 0) {
    throw new FilingFormatError('the PDF has no list rows');
  }
  return lines.join('\n');
}

/** A line's cells; FilingFormatError when it is not a row of cells. */
function cellsOf(line: string): Cell[] {
  return line.split('\t').map((field) => {
    const match = CELL.exec(field);
    if (match === null) {
      throw new FilingFormatError('a line is not a row of cells');
    }
    return { x: Number(match[1]), text: squash(match[2] ?? '') };
  });
}

/** A `#COLUMNS` line's edges; FilingFormatError when it is not one. */
function columnsOf(line: string): Columns {
  const [, ...edges] = line.split('\t');
  const numbers = edges.map((edge) => (/^\d{1,4}$/u.test(edge) ? Number(edge) : Number.NaN));
  const [name, domicile, dropped, party] = numbers;
  if (
    numbers.length !== 4 ||
    name === undefined ||
    domicile === undefined ||
    dropped === undefined ||
    party === undefined ||
    numbers.some((edge) => Number.isNaN(edge)) ||
    !(name < domicile && domicile < dropped && dropped < party)
  ) {
    throw new FilingFormatError('a columns line is not four edges');
  }
  return { name, domicile, dropped, party };
}

/**
 * The rows of one text layer, each with its page's columns. Throws FilingFormatError when a line is
 * neither a marker nor a row, a row comes before any columns line, or a cell lies in the address
 * columns.
 */
function layerRows(text: string): BodyRow[] {
  const rows: BodyRow[] = [];
  let columns: Columns | null = null;
  for (const line of text.split('\n').map((each) => each.replace(/\r$/u, ''))) {
    if (line.trim() === '' || line.startsWith(`${PAGE_MARKER}\t`)) {
      continue;
    }
    if (line.startsWith(`${COLUMNS_MARKER}\t`)) {
      columns = columnsOf(line);
      continue;
    }
    if (columns === null) {
      throw new FilingFormatError('a row comes before the columns line');
    }
    const cells = cellsOf(line);
    const page = columns;
    if (cells.some((cell) => inDropped(cell.x, page))) {
      throw new FilingFormatError('a row holds a cell of the address columns');
    }
    rows.push({ columns: page, cells });
  }
  return rows;
}

/**
 * The combined body: parts sorted by url, then label; for each a line `#PART`, tab, url, tab,
 * label, then its text-layer lines; `\n` line ends. A part that is still a PDF, or whose text layer
 * holds an address cell or is not one, is refused with FilingFormatError. Same parts, same bytes.
 */
export function combineNhParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines: string[] = [];
  for (const part of sorted) {
    if (Buffer.from(part.body.subarray(0, 4)).toString('latin1') === '%PDF') {
      throw new FilingFormatError('a part is a PDF, not its text layer');
    }
    let text = new TextDecoder('utf-8').decode(part.body);
    if (text.startsWith(BOM)) {
      text = text.slice(BOM.length);
    }
    if (layerRows(text).length === 0) {
      throw new FilingFormatError('a part holds no list rows');
    }
    lines.push([PART_MARKER, squash(part.url), squash(part.label ?? '')].join('\t'));
    for (const line of text.split('\n').map((each) => each.replace(/\r$/u, ''))) {
      if (line.trim() !== '') {
        lines.push(line);
      }
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\n`).join(''), 'utf8'));
}

/**
 * The parts of a combined body. Throws FilingFormatError when it is a page, has no `#PART` first
 * line, or any part's lines are not a text layer without address cells.
 */
export function nhBodyParts(raw: Uint8Array): BodyPart[] {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the combined list');
  }
  const lines = text.split('\n');
  if (!(lines[0] ?? '').startsWith(`${PART_MARKER}\t`)) {
    throw new FilingFormatError('the body has no part header');
  }
  const parts: { url: string; label: string; lines: string[] }[] = [];
  for (const line of lines) {
    if (line.startsWith(`${PART_MARKER}\t`)) {
      const [, url = '', label = ''] = line.split('\t');
      if (url.trim() === '') {
        throw new FilingFormatError('a part header has no URL');
      }
      parts.push({ url: url.trim(), label: label.trim(), lines: [] });
      continue;
    }
    parts[parts.length - 1]?.lines.push(line);
  }
  return parts.map((part) => ({
    url: part.url,
    label: part.label,
    rows: layerRows(part.lines.join('\n')),
  }));
}
