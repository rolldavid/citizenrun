// The New Jersey Division of Elections' official candidate lists (D-325, class c): one PDF per
// election and office, linked from the year's "Election Year Information" page. Only the official
// lists are read; the unofficial lists and the contact lists with emails beside them are never
// requested (D-084). Recorded part URLs are kept until the year after their election, so a primary's
// list stays in the snapshot when the general's appears (D-328).
import { load } from 'cheerio';
import { PdfUnreadable, extractPdfText } from '../../../crawlers/text-pdf.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { readParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';

export const NJ_SOS_SOURCE_ID = 'nj-sos';
export const NJ_SOS_STATE = 'NJ';
/** The host of the year pages and of the lists. */
export const NJ_SOS_HOST = 'www.nj.gov';

/** The year's "Election Year Information" page, which links that year's official lists. */
export function njIndexUrl(year: number): string {
  return `https://${NJ_SOS_HOST}/state/elections/election-information-${String(year)}.shtml`;
}

/**
 * An official list's path: `<year>-official-primary-candidates-<office>.pdf` or
 * `<year>-official-general-candidates-<office>[-<mmdd>].pdf`. The unofficial lists and the contact
 * lists (`<year>-unofficial-...`, `...-emails...`) never match, and neither do the special
 * elections' lists (`<year>-official-special-...`), which are not part of the regular list.
 */
export const NJ_SOS_LINK_PATTERN =
  /^\/state\/elections\/assets\/pdf\/election-results\/\d{4}\/\d{4}-official-(?:primary|general)-candidates-[a-z0-9-]+\.pdf$/;

/** True for a link the Division labels unofficial or that names an email list, by its URL or its text. */
export function isContactList(url: string, label: string): boolean {
  return /unofficial|e-?mails?\b/iu.test(url) || /unofficial|e-?mails?\b/iu.test(label);
}

/** The fetcher, injected so tests pass a fake, as createCaSos takes it. */
export type NjSosDeps = { readonly fetcher: Fetcher | null };

export type NjListedPart = {
  readonly url: string;
  readonly label: string;
  /** The election of a recorded part; null for a part the index links, read from its own title once downloaded. */
  readonly electionDate: string | null;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function squash(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** Pure. The official-list links of a year page with their link text, sorted by URL. */
export function officialListLinks(
  html: string,
  pageUrl: string,
): readonly { readonly url: string; readonly label: string }[] {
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
    const label = squash($(element).text());
    if (
      url.protocol !== 'https:' ||
      url.hostname.toLowerCase() !== NJ_SOS_HOST ||
      url.search !== '' ||
      !NJ_SOS_LINK_PATTERN.test(url.pathname) ||
      isContactList(url.href, label)
    ) {
      continue;
    }
    url.hash = '';
    if (!found.has(url.href)) {
      found.set(url.href, label);
    }
  }
  return [...found].map(([url, label]) => ({ url, label })).sort((a, b) => byteOrder(a.url, b.url));
}

/** The FilingFetchError of a request the fetch layer refused or failed. */
export function njSosFetchError(
  kind: 'disallowed' | 'challenge' | 'error' | 'not_modified',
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

/** The year page's HTML: this year's page, or last year's while this year's answers 404 (it is published during the year). */
async function indexPage(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<{ readonly html: string; readonly url: string }> {
  const year = Number(ctx.run.today.slice(0, 4));
  for (const pageYear of [year, year - 1]) {
    const result = await fetcher.fetch({
      url: njIndexUrl(pageYear),
      class: 'adapter',
      state: NJ_SOS_STATE,
    });
    if (result.kind === 'error' && result.status === 404 && pageYear === year) {
      continue;
    }
    if (result.kind !== 'ok') {
      throw njSosFetchError(result.kind);
    }
    const html = await ctx.run.bucket.getBytes(result.cacheKey);
    if (html === null) {
      throw new FilingFetchError('fetch_failed', 'the index is not in the cache');
    }
    return { html: Buffer.from(html).toString('utf8'), url: result.finalUrl };
  }
  throw new FilingFetchError('fetch_failed', 'no year page answered');
}

/**
 * The official-list PDFs linked from the year page, plus every part recorded in
 * pipeline-state/filings/nj-sos.parts.json whose election date (read from its recorded label, which
 * carries the list's title) is on or after 1 January of the previous year; sorted by URL. Never a
 * link whose text or URL marks it unofficial or a list with emails.
 */
export async function listNjParts(
  ctx: AdapterContext,
  deps: NjSosDeps,
): Promise<readonly NjListedPart[]> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  const index = await indexPage(ctx, fetcher);
  const parts = new Map<string, NjListedPart>();
  for (const link of officialListLinks(index.html, index.url)) {
    parts.set(link.url, { ...link, electionDate: null });
  }
  if (parts.size === 0) {
    throw new FilingFetchError('fetch_failed', 'the index links no official list');
  }
  const earliest = `${String(Number(ctx.run.today.slice(0, 4)) - 1)}-01-01`;
  const recorded = await readParts(ctx.run.bucket, NJ_SOS_SOURCE_ID);
  for (const [url, entry] of Object.entries(recorded)) {
    const label = entry.label ?? '';
    const electionDate = parseNjTitle(label)?.electionDate ?? null;
    let path = '';
    try {
      path = new URL(url).pathname;
    } catch {
      continue;
    }
    if (
      !parts.has(url) &&
      electionDate !== null &&
      electionDate >= earliest &&
      NJ_SOS_LINK_PATTERN.test(path) &&
      !isContactList(url, label)
    ) {
      parts.set(url, { url, label, electionDate });
    }
  }
  return [...parts.values()].sort((a, b) => byteOrder(a.url, b.url));
}

/**
 * Pure: the PDF's text layer (unpdf through pipeline/crawlers/text-pdf.ts), one line per text row,
 * pages in order, blank lines dropped. Throws FilingFormatError when the PDF cannot be read or has
 * no text layer.
 */
export async function njTextLayer(pdf: Uint8Array): Promise<string> {
  let text: string;
  try {
    ({ text } = await extractPdfText(pdf));
  } catch (error) {
    if (error instanceof PdfUnreadable) {
      throw new FilingFormatError('the part is not a readable PDF');
    }
    throw error;
  }
  if (text.trim() === '') {
    throw new FilingFormatError('the PDF has no text layer');
  }
  return text
    .split(/[\f\n]/u)
    .map((line) => line.replace(/[ \t\r]+/gu, ' ').trim())
    .filter((line) => line !== '')
    .join('\n');
}

/**
 * The list's title line, on every page: `For PRIMARY ELECTION 06/02/2026 Election, * denotes
 * incumbent`, `For GENERAL ELECTION 11/03/2026 Election, ...`. The kind is the word before
 * `ELECTION`.
 */
const TITLE =
  /\bFor (?:(?<special>SPECIAL) )?(?<kind>PRIMARY|GENERAL)? ?ELECTION (?<date>\d{2}\/\d{2}\/\d{4}) Election\b/iu;

/** True when the line is the list's title line. */
export function isNjTitleLine(line: string): boolean {
  return /^For (?:[A-Z]+ )*ELECTION \d{2}\/\d{2}\/\d{4} Election\b/iu.test(line.trim());
}

/** `MM/DD/YYYY` as `YYYY-MM-DD`, or null when it is not a real date. */
function usDate(text: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/u.exec(text);
  if (m === null) {
    return null;
  }
  const [month, day, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** The election a part is for, from the first title line of its text; null when the text names none. */
export function parseNjTitle(
  text: string,
): { readonly electionDate: string; readonly kind: 'primary' | 'general' | 'special' } | null {
  for (const line of text.split('\n')) {
    const m = TITLE.exec(line);
    if (m === null) {
      continue;
    }
    const electionDate = usDate(m.groups?.['date'] ?? '');
    const word = (m.groups?.['kind'] ?? '').toLowerCase();
    const kind = m.groups?.['special'] !== undefined ? 'special' : word;
    if (electionDate !== null && (kind === 'primary' || kind === 'general' || kind === 'special')) {
      return { electionDate, kind };
    }
  }
  return null;
}

/** The title line of a part's text (the first), or null; kept in the part's recorded label. */
export function njTitleLine(text: string): string | null {
  for (const line of text.split('\n')) {
    const m = TITLE.exec(line);
    if (m !== null) {
      return squash(m[0]);
    }
  }
  return null;
}

export const PART_MARKER = '#PART';

/**
 * The combined body: parts sorted by url; for each a line `#PART`, tab, url, tab, label, tab,
 * electionDate, then its text lines (a text line that starts with `#PART` gets one leading space);
 * `\n` line ends. Same parts, same bytes.
 */
export function combineNjParts(
  parts: readonly { url: string; label: string; electionDate: string; text: string }[],
): string {
  const sorted = [...parts].sort((a, b) => byteOrder(a.url, b.url) || byteOrder(a.label, b.label));
  const lines: string[] = [];
  for (const part of sorted) {
    lines.push([PART_MARKER, squash(part.url), squash(part.label), part.electionDate].join('\t'));
    for (const line of part.text.split('\n')) {
      if (line.trim() === '') {
        continue;
      }
      lines.push(line.startsWith(PART_MARKER) ? ` ${line}` : line);
    }
  }
  return lines.map((line) => `${line}\n`).join('');
}
