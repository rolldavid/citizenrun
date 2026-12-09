// The District of Columbia Board of Elections' candidate lists (D-325, class a): one PDF per list,
// linked from the Board's elections page of the year. The lists are tables whose cells hold the
// candidate's name beside the candidate's street address, ZIP code, phone, email and, on the
// general list, a contact person. A plain text layer runs those cells together, so the adapters
// read the PDF's text items with their positions: each row of the body keeps each cell's left edge,
// and the parse places a cell in its column by that edge, checked against the list's own header.
// Only the name, party, office and filing-date columns are read; the others are never read into a
// variable that leaves `parse` (D-084). Shared by the general and the ANC adapters.
import { getDocumentProxy } from 'unpdf';
import type { ElectionKind } from '@citizenrun/shared';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { readRawBody, rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, RawPart, RawSnapshot } from '../../types.ts';

export const DC_BOE_STATE = 'DC';
/** Every row's jurisdiction: the lists name the District's own offices. */
export const DC_JURISDICTION = 'District of Columbia';
/** The Board's elections page of the year, which links each list. */
export const DC_BOE_ELECTIONS_PAGE = 'https://dcboe.org/elections/2026-elections';

export const PART_MARKER = '#PART';
export const PAGE_MARKER = '#PAGE';

/** The fetcher, injected so tests pass a fake, as createNcSbe takes it. */
export type DcBoeDeps = { readonly fetcher: Fetcher | null };

/** One list: its source id, its file and the link text the elections page gives it. */
export type DcBoeList = { readonly source: string; readonly url: string; readonly label: string };

/** One text item of a body row: its left edge in PDF points (rounded) and its text. */
export type Cell = { readonly x: number; readonly text: string };

/** One part of a combined body: its header's URL and label and its rows of cells. */
export type BodyPart = {
  readonly url: string;
  readonly label: string;
  readonly rows: readonly (readonly Cell[])[];
};

/** A column of a list: its name and the left edge (PDF points) from which a cell belongs to it. */
export type Column = { readonly name: string; readonly from: number };

/** A header cell as the saved list prints it: its text and its left edge. */
export type HeaderCell = { readonly text: string; readonly x: number };

/** How far a header cell's left edge may move before the layout counts as changed. */
const HEADER_SLACK = 8;

/** Text items whose baselines differ by at most this many points are one row. */
const ROW_SLACK = 2;

const BOM = String.fromCharCode(0xfeff);

const CELL = /^(\d{1,4}) (\S.*)$/u;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function squash(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** The FilingFetchError of a request the fetch layer refused or failed. */
export function dcBoeFetchError(
  kind: Exclude<FetchResult, { kind: 'ok' }>['kind'],
): FilingFetchError {
  switch (kind) {
    case 'disallowed':
      return new FilingFetchError('disallowed');
    case 'challenge':
      return new FilingFetchError('challenge');
    case 'error':
    case 'not_modified':
      return new FilingFetchError('fetch_failed');
  }
}

/**
 * The PDF's text items as rows, page by page: a line `#PAGE`, tab, the page number, then one line
 * per row (items whose baselines lie within two points of the row's first, top to bottom), each
 * row its items left to right as `<left edge> <text>` joined by tabs; blank items dropped. Throws
 * FilingFormatError when the PDF cannot be read or holds no text.
 */
export async function dcBoeTextLayer(pdf: Uint8Array): Promise<string> {
  const pages: { x: number; y: number; text: string }[][] = [];
  try {
    // The reader may take over the buffer it is given, so it gets a copy; verbosity 0 keeps the
    // reader's own warnings off the console.
    const doc = await getDocumentProxy(new Uint8Array(pdf), { verbosity: 0 });
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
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
        if (text !== '' && typeof x === 'number' && typeof y === 'number') {
          items.push({ x: Math.max(0, Math.round(x)), y, text });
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
    lines.push(`${PAGE_MARKER}\t${String(index + 1)}`);
    const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
    let row: { x: number; text: string }[] = [];
    let rowY = 0;
    const flush = (): void => {
      if (row.length > 0) {
        lines.push(
          [...row]
            .sort((a, b) => a.x - b.x)
            .map((cell) => `${String(cell.x)} ${cell.text}`)
            .join('\t'),
        );
      }
      row = [];
    };
    for (const item of sorted) {
      if (row.length === 0 || rowY - item.y > ROW_SLACK) {
        flush();
        rowY = item.y;
      }
      row.push({ x: item.x, text: item.text });
      cells += 1;
    }
    flush();
  });
  if (cells === 0) {
    throw new FilingFormatError('the PDF has no text layer');
  }
  return lines.join('\n');
}

/**
 * The combined body: parts sorted by url; for each a line `#PART`, tab, url, tab, label, then its
 * text-layer lines; `\n` line ends. Same parts, same bytes.
 */
export function combineDcBoeParts(
  parts: readonly { url: string; label: string; text: string }[],
): string {
  const sorted = [...parts].sort((a, b) => byteOrder(a.url, b.url) || byteOrder(a.label, b.label));
  const lines: string[] = [];
  for (const part of sorted) {
    lines.push([PART_MARKER, squash(part.url), squash(part.label)].join('\t'));
    for (const line of part.text.split('\n')) {
      if (line.trim() !== '') {
        lines.push(line);
      }
    }
  }
  return lines.map((line) => `${line}\n`).join('');
}

/**
 * The parts as archived bodies, each the text layer of one list, combined. A body that is still a
 * PDF (the archiver's copy) is refused with FilingFormatError, so a replay day with only PDFs gives
 * no snapshot (D-328: nothing inferred).
 */
export function combineDcBoeRawParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const texts = parts.map((part) => {
    if (Buffer.from(part.body.subarray(0, 4)).toString('latin1') === '%PDF') {
      throw new FilingFormatError('a part is a PDF, not its text layer');
    }
    return {
      url: part.url,
      label: part.label ?? '',
      text: new TextDecoder('utf-8').decode(part.body),
    };
  });
  return new Uint8Array(Buffer.from(combineDcBoeParts(texts), 'utf8'));
}

/**
 * The parts of a combined body; FilingFormatError when it is a page, has no `#PART` first line, or
 * holds a line that is neither a marker nor a row of cells.
 */
export function bodyParts(raw: Uint8Array): BodyPart[] {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the combined list');
  }
  const lines = text.split('\n').map((line) => line.replace(/\r$/u, ''));
  if (!(lines[0] ?? '').startsWith(`${PART_MARKER}\t`)) {
    throw new FilingFormatError('the body has no part header');
  }
  const parts: { url: string; label: string; rows: Cell[][] }[] = [];
  for (const line of lines) {
    if (line.trim() === '') {
      continue;
    }
    if (line.startsWith(`${PART_MARKER}\t`)) {
      const [, url = '', label = ''] = line.split('\t');
      if (url.trim() === '') {
        throw new FilingFormatError('a part header has no URL');
      }
      parts.push({ url: url.trim(), label: label.trim(), rows: [] });
      continue;
    }
    if (line.startsWith(`${PAGE_MARKER}\t`)) {
      continue;
    }
    const row: Cell[] = [];
    for (const field of line.split('\t')) {
      const cell = CELL.exec(field);
      if (cell === null) {
        throw new FilingFormatError('a line is not a row of cells');
      }
      row.push({ x: Number(cell[1]), text: squash(cell[2] ?? '') });
    }
    parts[parts.length - 1]?.rows.push(row);
  }
  return parts;
}

/** The name of the column a cell at `x` belongs to: the last column whose edge is at or left of it. */
export function columnOf(x: number, columns: readonly Column[]): string | null {
  let found: string | null = null;
  for (const column of columns) {
    if (column.from <= x) {
      found = column.name;
    }
  }
  return found;
}

/** The texts of a row's cells in one column, joined by a space; null when the column is empty. */
export function columnText(
  row: readonly Cell[],
  columns: readonly Column[],
  name: string,
): string | null {
  const texts = row.filter((cell) => columnOf(cell.x, columns) === name).map((cell) => cell.text);
  return texts.length === 0 ? null : texts.join(' ');
}

/** True when the row is the list's header: the same texts in order, each edge within the slack. */
export function isHeaderRow(row: readonly Cell[], header: readonly HeaderCell[]): boolean {
  return (
    row.length === header.length &&
    row.every((cell, index) => {
      const expected = header[index];
      return (
        expected !== undefined &&
        cell.text === expected.text &&
        Math.abs(cell.x - expected.x) <= HEADER_SLACK
      );
    })
  );
}

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

function isoOf(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** `Month D, YYYY` as `YYYY-MM-DD`; null when the text is not one or not a real date. */
export function longDate(text: string): string | null {
  const m = /^([A-Za-z]+) (\d{1,2}), (\d{4})$/u.exec(text.trim());
  const month = MONTHS[(m?.[1] ?? '').toLowerCase()];
  if (m === null || month === undefined) {
    return null;
  }
  return isoOf(Number(m[3]), month, Number(m[2]));
}

/** `M/D/YYYY` or `M/D/YY` (20YY) as `YYYY-MM-DD`; null when the text is not one or not a real date. */
export function slashDate(text: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/u.exec(text.trim());
  if (m === null) {
    return null;
  }
  const year = (m[3] ?? '').length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return isoOf(year, Number(m[1]), Number(m[2]));
}

const KINDS: Readonly<Record<string, ElectionKind>> = {
  general: 'general',
  primary: 'primary',
  special: 'special',
};

/** The general list's running title, which also carries its election: `District of Columbia Board of Elections - November 3, 2026 General Election`. */
const RUNNING_TITLE =
  /^District of Columbia Board of Elections - (?<date>[A-Za-z]+ \d{1,2}, \d{4}) (?<kind>General|Primary|Special) Election$/u;

/** True when the text is the general list's running title. */
export function isRunningTitle(text: string): boolean {
  return RUNNING_TITLE.test(text);
}

/** An election title line of the ANC list: `General Election`. */
const KIND_LINE = /^(?<kind>General|Primary|Special) Election$/u;

/**
 * The list's election: from the general list's running title, or else from the ANC list's title
 * rows (a row that is only a long date and a row that is only `<Kind> Election`); null when the
 * part states none.
 */
export function listElection(
  rows: readonly (readonly Cell[])[],
): { readonly electionDate: string; readonly kind: ElectionKind } | null {
  for (const row of rows) {
    for (const cell of row) {
      const m = RUNNING_TITLE.exec(cell.text);
      const electionDate = longDate(m?.groups?.['date'] ?? '');
      const kind = KINDS[(m?.groups?.['kind'] ?? '').toLowerCase()];
      if (electionDate !== null && kind !== undefined) {
        return { electionDate, kind };
      }
    }
  }
  let electionDate: string | null = null;
  let kind: ElectionKind | null = null;
  for (const row of rows) {
    const [only] = row;
    if (row.length !== 1 || only === undefined) {
      continue;
    }
    electionDate ??= longDate(only.text);
    kind ??= KINDS[(KIND_LINE.exec(only.text)?.groups?.['kind'] ?? '').toLowerCase()] ?? null;
  }
  return electionDate === null || kind === null ? null : { electionDate, kind };
}

/** The UTC `HHMMSS` of an instant. */
function hhmmssOf(at: Date): string {
  return at.toISOString().slice(11, 19).replaceAll(':', '');
}

/**
 * The adapter's fetch: the list's PDF downloaded straight into raw/filings/ (never through the fetch
 * cache, since it holds contact data), with the last snapshot's validators when it came from the
 * same file, so an unchanged list costs one 304 (D-083); its text layer read from the stored bytes
 * and stored as the one-part combined body, whose sidecar keeps the PDF's validators. The PDF's key
 * is a second after the run's start, whose second names the combined body.
 */
export async function fetchDcBoeList(
  ctx: AdapterContext,
  deps: DcBoeDeps,
  list: DcBoeList,
): Promise<RawSnapshot | null> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  const previous = ctx.previous;
  const conditional =
    previous !== null && previous.url === list.url
      ? { etag: previous.etag, lastModified: previous.lastModified }
      : undefined;
  const started = new Date(ctx.run.now.getTime() + 1000);
  const pdfKey = bucketKeys.rawFilings(
    DC_BOE_STATE,
    started.toISOString().slice(0, 10),
    list.source,
    hhmmssOf(started),
    'pdf',
  );
  const result = await fetcher.download(
    {
      url: list.url,
      class: 'adapter',
      state: DC_BOE_STATE,
      purpose: `snapshot:${list.source}`,
      ...(conditional === undefined ? {} : { conditional }),
    },
    pdfKey,
  );
  if (result.kind === 'not_modified') {
    return null;
  }
  if (result.kind !== 'ok') {
    throw dcBoeFetchError(result.kind);
  }
  await recordRawSnapshot(ctx.run.bucket, {
    bodyKey: pdfKey,
    url: list.url,
    fetchedAt: started.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
  const text = await dcBoeTextLayer(await readRawBody(ctx.run.bucket, pdfKey));
  const body = new Uint8Array(
    Buffer.from(combineDcBoeParts([{ url: list.url, label: list.label, text }]), 'utf8'),
  );
  const bodyKey = rawSnapshotKey(DC_BOE_STATE, list.source, ctx.run.now, 'txt');
  const written = await ctx.run.bucket.putBytes(bodyKey, body, 'text/plain');
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url: list.url,
    fetchedAt: ctx.run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: written.sha256,
    bytes: written.bytes,
    parts: [list.url],
  });
}
