// The Oklahoma State Election Board's Candidate List Book (D-325, class c): one PDF per election
// year, linked from the Board's Candidate Filing page, listing the candidates who filed with the
// Secretary of the State Election Board (federal, statewide, judicial, district attorney and
// legislative offices). Each candidate line holds the filing number, the name as it appears on the
// ballot and the candidate's city of residence. A plain text layer runs the name and the city
// together, so the adapter reads the PDF's text items with their positions: each row of the body
// keeps each cell's left edge, and the parse places a cell in its column by that edge. Only the name
// column is read; the filing number and the city are never read into a variable that leaves
// `parse` (D-084).
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { Fetcher, FetchResult } from '../../../lib/fetch/types.ts';
import { assertHostAvailable, recordHostFailure } from '../../host-guard.ts';
import { readRawBody, rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, RawPart, RawSnapshot } from '../../types.ts';

export const OK_SBE_SOURCE_ID = 'ok-sbe';
export const OK_SBE_STATE = 'OK';
/** The Board's Candidate Filing page, which links the year's book (the snapshot entry's `discover_get` page). */
export const OK_SBE_PAGE = 'https://oklahoma.gov/elections/candidates/candidate-filing.html';
/** The Board's Candidate Filing Archives index page, followed between filing cycles when the book moves to archives. */
export const OK_SBE_ARCHIVES_PAGE =
  'https://oklahoma.gov/elections/candidates/candidate-filing-archives.html';
/** The host that serves the page and the book. */
export const OK_SBE_HOST = 'oklahoma.gov';
/** A book's path (the snapshot entry's `link_pattern`): the year is in the file name. */
export const OK_SBE_LINK_PATTERN = /\/\d{4}-candidate-list-book\.pdf$/u;
/** Year-scoped archive subpages linked from the archives index page. */
export const OK_SBE_ARCHIVE_YEAR_PATTERN =
  /^\/elections\/candidates\/candidate-filing-archives\/(\d{4})-[a-z0-9-]+\.html$/u;

export const PART_MARKER = '#PART';
export const PAGE_MARKER = '#PAGE';

/** The fetcher, injected so tests pass a fake, as createNcSbe takes it. */
export type OkSbeDeps = { readonly fetcher: Fetcher | null };

/** One text item of a body row: its left edge in PDF points (rounded) and its text. */
export type Cell = { readonly x: number; readonly text: string };

/** One page of a part: its rows of cells, top to bottom. */
export type BodyPage = { readonly rows: readonly (readonly Cell[])[] };

/** One part of a combined body: its header's URL and label and its pages. */
export type BodyPart = {
  readonly url: string;
  readonly label: string;
  readonly pages: readonly BodyPage[];
};

/** A book linked from the Candidate Filing page: its URL and its link text. */
export type OkSbeBook = { readonly url: string; readonly label: string };

/** Text items whose baselines differ by at most this many points are one row. */
const ROW_SLACK = 2;

const BOM = String.fromCharCode(0xfeff);

const CELL = /^(\d{1,4}) (\S.*)$/u;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

export function squash(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** The FilingFetchError of a request the fetch layer refused or failed. */
export function okSbeFetchError(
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
 * Pure. The book the Candidate Filing page links: every https link on the Board's host whose path
 * matches the book pattern, with its link text; the greatest URL by byte order (the archiver's rule,
 * so a later year's book wins when both are linked); null when the page links none.
 */
export function newestBook(html: string, pageUrl: string): OkSbeBook | null {
  const $ = load(html);
  const found = new Map<string, string>();
  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href');
    if (href === undefined) {
      continue;
    }
    let url: URL;
    try {
      url = new URL(href.trim(), pageUrl);
    } catch {
      continue;
    }
    if (
      url.protocol !== 'https:' ||
      url.hostname.toLowerCase() !== OK_SBE_HOST ||
      url.search !== '' ||
      !OK_SBE_LINK_PATTERN.test(url.pathname)
    ) {
      continue;
    }
    url.hash = '';
    if (!found.has(url.href)) {
      found.set(url.href, squash($(element).text()));
    }
  }
  const [newest] = [...found.keys()].sort(byteOrder).reverse();
  return newest === undefined ? null : { url: newest, label: found.get(newest) ?? '' };
}

/**
 * Pure. The Candidate Filing Archives index link on `oklahoma.gov`, or null when the page does not
 * link it.
 */
export function archiveIndexUrl(html: string, pageUrl: string): string | null {
  const $ = load(html);
  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href');
    if (href === undefined) {
      continue;
    }
    let url: URL;
    try {
      url = new URL(href.trim(), pageUrl);
    } catch {
      continue;
    }
    if (
      url.protocol === 'https:' &&
      url.hostname.toLowerCase() === OK_SBE_HOST &&
      url.search === '' &&
      url.pathname === '/elections/candidates/candidate-filing-archives.html'
    ) {
      url.hash = '';
      return url.href;
    }
  }
  return null;
}

/**
 * Pure. Year-scoped candidate-filing archive pages on `oklahoma.gov`, sorted newest year first
 * (then descending URL byte order).
 */
export function archiveYearPages(
  html: string,
  pageUrl: string,
): readonly { readonly url: string; readonly year: number }[] {
  const $ = load(html);
  const found = new Map<string, number>();
  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href');
    if (href === undefined) {
      continue;
    }
    let url: URL;
    try {
      url = new URL(href.trim(), pageUrl);
    } catch {
      continue;
    }
    if (
      url.protocol !== 'https:' ||
      url.hostname.toLowerCase() !== OK_SBE_HOST ||
      url.search !== ''
    ) {
      continue;
    }
    const match = OK_SBE_ARCHIVE_YEAR_PATTERN.exec(url.pathname);
    if (match === null) {
      continue;
    }
    url.hash = '';
    if (!found.has(url.href)) {
      found.set(url.href, Number(match[1]));
    }
  }
  return [...found.entries()]
    .map(([url, year]) => ({ url, year }))
    .sort((a, b) => b.year - a.year || byteOrder(b.url, a.url));
}

/**
 * The PDF's text items as rows, page by page: a line `#PAGE`, tab, the page number, then one line
 * per row (items whose baselines lie within two points of the row's first, top to bottom), each
 * row its items left to right as `<left edge> <text>` joined by tabs; blank items dropped. Throws
 * FilingFormatError when the PDF cannot be read or holds no text.
 */
export async function okSbeTextLayer(pdf: Uint8Array): Promise<string> {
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
    throw new FilingFormatError('the book is not a readable PDF');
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
export function combineOkSbeParts(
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
 * The parts as archived bodies, each the text layer of one book, combined. A body that is still a
 * PDF (the archiver's copy) is refused with FilingFormatError, so a replay day with only PDFs gives
 * no snapshot (D-328: nothing inferred).
 */
export function combineOkSbeRawParts(parts: readonly RawPart[]): Uint8Array {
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
  return new Uint8Array(Buffer.from(combineOkSbeParts(texts), 'utf8'));
}

/**
 * The parts of a combined body; FilingFormatError when it is a page, has no `#PART` first line, or
 * holds a line that is neither a marker nor a row of cells. Rows before a part's first `#PAGE` line
 * belong to its first page.
 */
export function bodyParts(raw: Uint8Array): BodyPart[] {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the combined book');
  }
  const lines = text.split('\n').map((line) => line.replace(/\r$/u, ''));
  if (!(lines[0] ?? '').startsWith(`${PART_MARKER}\t`)) {
    throw new FilingFormatError('the body has no part header');
  }
  const parts: { url: string; label: string; pages: { rows: Cell[][] }[] }[] = [];
  for (const line of lines) {
    if (line.trim() === '') {
      continue;
    }
    if (line.startsWith(`${PART_MARKER}\t`)) {
      const [, url = '', label = ''] = line.split('\t');
      if (url.trim() === '') {
        throw new FilingFormatError('a part header has no URL');
      }
      parts.push({ url: url.trim(), label: label.trim(), pages: [] });
      continue;
    }
    const part = parts[parts.length - 1];
    if (part === undefined) {
      continue;
    }
    if (line.startsWith(`${PAGE_MARKER}\t`)) {
      part.pages.push({ rows: [] });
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
    if (part.pages.length === 0) {
      part.pages.push({ rows: [] });
    }
    part.pages[part.pages.length - 1]?.rows.push(row);
  }
  return parts;
}

/** The UTC `HHMMSS` of an instant. */
function hhmmssOf(at: Date): string {
  return at.toISOString().slice(11, 19).replaceAll(':', '');
}

/**
 * The adapter's fetch: the Candidate Filing page through `fetcher.fetch` (it holds no personal
 * data), the newest book it links downloaded straight into raw/filings/ (never through the fetch
 * cache), with the last snapshot's validators when it came from the same file, so an unchanged
 * book costs one 304 (D-083); its text layer read from the stored bytes and stored as the one-part
 * combined body, whose sidecar keeps the PDF's validators. The PDF's key is a second after the
 * run's start, whose second names the combined body.
 */
export async function fetchOkSbe(
  ctx: AdapterContext,
  deps: OkSbeDeps,
): Promise<RawSnapshot | null> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  assertHostAvailable(ctx.run, OK_SBE_PAGE);
  const page = await fetcher.fetch({ url: OK_SBE_PAGE, class: 'adapter', state: OK_SBE_STATE });
  if (page.kind !== 'ok') {
    throw page.kind === 'not_modified'
      ? new FilingFetchError('fetch_failed')
      : recordHostFailure(ctx.run, OK_SBE_PAGE, page);
  }
  const html = await ctx.run.bucket.getBytes(page.cacheKey);
  if (html === null) {
    throw new FilingFetchError('fetch_failed', 'the page is not in the cache');
  }
  const pageHtml = Buffer.from(html).toString('utf8');
  let book = newestBook(pageHtml, page.finalUrl);
  if (book === null) {
    const archivesUrl = archiveIndexUrl(pageHtml, page.finalUrl);
    if (archivesUrl !== null) {
      assertHostAvailable(ctx.run, archivesUrl);
      const archivesPage = await fetcher.fetch({
        url: archivesUrl,
        class: 'adapter',
        state: OK_SBE_STATE,
      });
      if (archivesPage.kind !== 'ok') {
        throw archivesPage.kind === 'not_modified'
          ? new FilingFetchError('fetch_failed')
          : recordHostFailure(ctx.run, archivesUrl, archivesPage);
      }
      const archivesHtmlBytes = await ctx.run.bucket.getBytes(archivesPage.cacheKey);
      if (archivesHtmlBytes !== null) {
        const minYear = Number(ctx.run.today.slice(0, 4)) - 1;
        const yearPages = archiveYearPages(
          Buffer.from(archivesHtmlBytes).toString('utf8'),
          archivesPage.finalUrl,
        );
        const candidates = yearPages.filter((entry) => entry.year >= minYear);
        const toCheck = candidates.length > 0 ? candidates : yearPages.slice(0, 2);
        for (const candidate of toCheck) {
          assertHostAvailable(ctx.run, candidate.url);
          const yearPage = await fetcher.fetch({
            url: candidate.url,
            class: 'adapter',
            state: OK_SBE_STATE,
          });
          if (yearPage.kind === 'error' && yearPage.status === 404) {
            continue;
          }
          if (yearPage.kind !== 'ok') {
            throw yearPage.kind === 'not_modified'
              ? new FilingFetchError('fetch_failed')
              : recordHostFailure(ctx.run, candidate.url, yearPage);
          }
          const yearHtmlBytes = await ctx.run.bucket.getBytes(yearPage.cacheKey);
          if (yearHtmlBytes === null) {
            continue;
          }
          const archivedBook = newestBook(
            Buffer.from(yearHtmlBytes).toString('utf8'),
            yearPage.finalUrl,
          );
          if (archivedBook !== null) {
            ctx.run.log.info('ok_sbe.book_from_archives', { archiveYear: candidate.year });
            book = archivedBook;
            break;
          }
        }
      }
    }
  }
  if (book === null) {
    throw new FilingFetchError('fetch_failed', 'the page links no candidate list book');
  }
  const previous = ctx.previous;
  const conditional =
    previous !== null && previous.url === book.url
      ? { etag: previous.etag, lastModified: previous.lastModified }
      : undefined;
  const started = new Date(ctx.run.now.getTime() + 1000);
  const pdfKey = bucketKeys.rawFilings(
    OK_SBE_STATE,
    started.toISOString().slice(0, 10),
    OK_SBE_SOURCE_ID,
    hhmmssOf(started),
    'pdf',
  );
  assertHostAvailable(ctx.run, book.url);
  const result = await fetcher.download(
    {
      url: book.url,
      class: 'adapter',
      state: OK_SBE_STATE,
      purpose: `snapshot:${OK_SBE_SOURCE_ID}`,
      ...(conditional === undefined ? {} : { conditional }),
    },
    pdfKey,
  );
  if (result.kind === 'not_modified') {
    return null;
  }
  if (result.kind !== 'ok') {
    throw recordHostFailure(ctx.run, book.url, result);
  }
  await recordRawSnapshot(ctx.run.bucket, {
    bodyKey: pdfKey,
    url: book.url,
    fetchedAt: started.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
  const text = await okSbeTextLayer(await readRawBody(ctx.run.bucket, pdfKey));
  const body = new Uint8Array(
    Buffer.from(combineOkSbeParts([{ url: book.url, label: book.label, text }]), 'utf8'),
  );
  const bodyKey = rawSnapshotKey(OK_SBE_STATE, OK_SBE_SOURCE_ID, ctx.run.now, 'txt');
  const written = await ctx.run.bucket.putBytes(bodyKey, body, 'text/plain');
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url: book.url,
    fetchedAt: ctx.run.now.toISOString(),
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: written.sha256,
    bytes: written.bytes,
    parts: [book.url],
  });
}
