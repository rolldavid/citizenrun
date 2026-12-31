// The California Secretary of State's certified lists of candidates (D-325, class c): one PDF per
// statewide election, linked from the election's page. Only the certified list is read; the contact
// lists beside it carry contact data and are never requested (D-084). Recorded part URLs are kept
// until the year after their election, so a primary's list stays in the snapshot when the general's
// appears (D-328).
import { load } from 'cheerio';
import { PdfUnreadable, extractPdfText } from '../../../crawlers/text-pdf.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { assertHostAvailable, recordHostFailure } from '../../host-guard.ts';
import { readParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';

export const CA_SOS_SOURCE_ID = 'ca-sos';
export const CA_SOS_STATE = 'CA';
/** The page of the current statewide election, which links its certified list (the snapshot entry's `discover_get` page). */
export const CA_SOS_INDEX_URL =
  'https://www.sos.ca.gov/elections/upcoming-elections/general-election-november-3-2026';
/** Official California SOS upcoming-elections index used when the pinned election page moves (404). */
export const CA_SOS_OFFICIAL_INDEX_URL = 'https://www.sos.ca.gov/elections/upcoming-elections';
/** Official California SOS statewide prior-elections index used between election cycles. */
export const CA_SOS_PRIOR_INDEX_URL =
  'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results';
/** The host that serves the election index pages. */
const CA_SOS_INDEX_HOST = 'www.sos.ca.gov';
/** Pattern for upcoming statewide election pages linked from the official California SOS index. */
const CA_SOS_UPCOMING_PAGE_PATTERN = /^\/elections\/upcoming-elections\/([a-z0-9-]+)$/u;
/** Pattern for archived statewide election pages (including statement-vote links whose parent holds the certified list). */
const CA_SOS_PRIOR_PAGE_PATTERN =
  /^\/elections\/prior-elections\/statewide-election-results\/([a-z0-9-]+)(?:\/statement-vote)?$/u;
const SLUG_YEAR_PATTERN = /(?:^|-)((?:19|20)\d{2})(?:-|$)/u;
/** The host that serves the lists. */
export const CA_SOS_LIST_HOST = 'elections.cdn.sos.ca.gov';
/** A certified list's path (the snapshot entry's `link_pattern`); the contact and write-in lists never match. */
export const CA_SOS_LINK_PATTERN = /^\/statewide-elections\/[a-z0-9-]+\/cert-list-candidates\.pdf$/;

/** The fetcher, injected so tests pass a fake, as createNcSbe takes it. */
export type CaSosDeps = { readonly fetcher: Fetcher | null };
export type CaSosPart = {
  readonly url: string;
  readonly label: string;
  readonly electionDate: string;
  readonly bytes: Uint8Array;
};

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

/** `Month D, YYYY` anywhere in the text, case ignored. */
const LONG_DATE =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(\d{4})\b/i;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function squash(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** The first `Month D, YYYY` date of the text as `YYYY-MM-DD`, or null when it has none or it is not a real date. */
export function longDateOf(text: string): string | null {
  const match = LONG_DATE.exec(text);
  if (match === null) {
    return null;
  }
  const month = MONTHS[(match[1] ?? '').toLowerCase()];
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month === undefined) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/** Pure. The certified-list links of an election page, each labelled with the page's heading, sorted by URL. */
export function certifiedListLinks(
  html: string,
  pageUrl: string,
): readonly { readonly url: string; readonly label: string }[] {
  const $ = load(html);
  const heading = squash($('h1').first().text());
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
      url.hostname.toLowerCase() !== CA_SOS_LIST_HOST ||
      url.search !== '' ||
      !CA_SOS_LINK_PATTERN.test(url.pathname)
    ) {
      continue;
    }
    url.hash = '';
    if (!found.has(url.href)) {
      found.set(url.href, heading === '' ? squash($(element).text()) : heading);
    }
  }
  return [...found].map(([url, label]) => ({ url, label })).sort((a, b) => byteOrder(a.url, b.url));
}

/** The FilingFetchError of a request the fetch layer refused or failed. */
export function caSosFetchError(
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

function slugYear(slug: string): number | null {
  const match = SLUG_YEAR_PATTERN.exec(slug);
  return match === null ? null : Number(match[1]);
}

/**
 * Pure. Election-page links under `https://www.sos.ca.gov/elections/upcoming-elections/<slug>` or
 * `https://www.sos.ca.gov/elections/prior-elections/statewide-election-results/<slug>` (including
 * `/statement-vote` links normalized to their parent election page) found on a California SOS
 * index page, sorted deterministically. When `minYear` is given, archived prior-election slugs
 * carrying an earlier year are skipped.
 */
export function caSosElectionPageLinks(html: string, pageUrl: string, minYear?: number): string[] {
  const $ = load(html);
  const found = new Set<string>();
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
    url.hash = '';
    const pathname = url.pathname.replace(/\/+$/u, '');
    if (
      url.protocol !== 'https:' ||
      url.hostname.toLowerCase() !== CA_SOS_INDEX_HOST ||
      url.search !== ''
    ) {
      continue;
    }
    if (CA_SOS_UPCOMING_PAGE_PATTERN.test(pathname)) {
      url.pathname = pathname;
      found.add(url.href);
      continue;
    }
    const prior = CA_SOS_PRIOR_PAGE_PATTERN.exec(pathname);
    if (prior !== null) {
      const slug = prior[1] ?? '';
      const year = slugYear(slug);
      if (minYear !== undefined && year !== null && year < minYear) {
        continue;
      }
      url.pathname = `/elections/prior-elections/statewide-election-results/${slug}`;
      found.add(url.href);
    }
  }
  return [...found].sort(byteOrder);
}

async function collectCaSosIndexParts(
  ctx: AdapterContext,
  fetcher: Fetcher,
  indexUrl: string,
  minYear: number,
  visited: Set<string>,
  parts: Map<string, { url: string; label: string; electionDate: string }>,
): Promise<void> {
  if (visited.has(indexUrl)) {
    return;
  }
  visited.add(indexUrl);
  assertHostAvailable(ctx.run, indexUrl);
  const official = await fetcher.fetch({
    url: indexUrl,
    class: 'adapter',
    state: CA_SOS_STATE,
  });
  if (official.kind !== 'ok') {
    throw official.kind === 'not_modified'
      ? new FilingFetchError('fetch_failed')
      : recordHostFailure(ctx.run, indexUrl, official);
  }
  const officialHtml = await ctx.run.bucket.getBytes(official.cacheKey);
  if (officialHtml === null) {
    throw new FilingFetchError('fetch_failed', 'the official index is not in the cache');
  }
  const officialText = Buffer.from(officialHtml).toString('utf8');
  for (const link of certifiedListLinks(officialText, official.finalUrl)) {
    const electionDate = longDateOf(link.label);
    if (electionDate !== null) {
      parts.set(link.url, { ...link, electionDate });
    }
  }
  for (const electionPageUrl of caSosElectionPageLinks(officialText, official.finalUrl, minYear)) {
    if (electionPageUrl === CA_SOS_INDEX_URL || visited.has(electionPageUrl)) {
      continue;
    }
    visited.add(electionPageUrl);
    assertHostAvailable(ctx.run, electionPageUrl);
    const page = await fetcher.fetch({
      url: electionPageUrl,
      class: 'adapter',
      state: CA_SOS_STATE,
    });
    if (page.kind === 'error' && page.status === 404) {
      continue;
    }
    if (page.kind !== 'ok') {
      throw page.kind === 'not_modified'
        ? new FilingFetchError('fetch_failed')
        : recordHostFailure(ctx.run, electionPageUrl, page);
    }
    const pageHtml = await ctx.run.bucket.getBytes(page.cacheKey);
    if (pageHtml === null) {
      continue;
    }
    for (const link of certifiedListLinks(Buffer.from(pageHtml).toString('utf8'), page.finalUrl)) {
      const electionDate = longDateOf(link.label);
      if (electionDate !== null) {
        parts.set(link.url, { ...link, electionDate });
      }
    }
  }
}

async function resolveMovedCaSosParts(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<Map<string, { url: string; label: string; electionDate: string }>> {
  const minYear = Number(ctx.run.today.slice(0, 4)) - 1;
  const visited = new Set<string>([CA_SOS_INDEX_URL]);
  const parts = new Map<string, { url: string; label: string; electionDate: string }>();
  await collectCaSosIndexParts(ctx, fetcher, CA_SOS_OFFICIAL_INDEX_URL, minYear, visited, parts);
  if (parts.size === 0) {
    await collectCaSosIndexParts(ctx, fetcher, CA_SOS_PRIOR_INDEX_URL, minYear, visited, parts);
  }
  return parts;
}

/**
 * The certified-list PDFs linked from the index page (or resolved from the official SOS
 * upcoming-elections index if the pinned election page returns 404), plus every URL recorded in
 * pipeline-state/filings/ca-sos.parts.json whose election date (read from its label) is on or after
 * 1 January of the previous year; sorted by URL. A recorded label with no date is not kept.
 */
export async function listCaSosParts(
  ctx: AdapterContext,
  deps: CaSosDeps,
): Promise<readonly { url: string; label: string; electionDate: string }[]> {
  const fetcher = deps.fetcher ?? ctx.run.fetcher;
  assertHostAvailable(ctx.run, CA_SOS_INDEX_URL);
  const index = await fetcher.fetch({
    url: CA_SOS_INDEX_URL,
    class: 'adapter',
    state: CA_SOS_STATE,
  });
  let parts: Map<string, { url: string; label: string; electionDate: string }>;
  if (index.kind === 'error' && index.status === 404) {
    ctx.run.log.warn('ca_sos.index_moved', { status: 404 });
    parts = await resolveMovedCaSosParts(ctx, fetcher);
  } else if (index.kind !== 'ok') {
    throw index.kind === 'not_modified'
      ? new FilingFetchError('fetch_failed')
      : recordHostFailure(ctx.run, CA_SOS_INDEX_URL, index);
  } else {
    const html = await ctx.run.bucket.getBytes(index.cacheKey);
    if (html === null) {
      throw new FilingFetchError('fetch_failed', 'the index is not in the cache');
    }
    parts = new Map();
    for (const link of certifiedListLinks(Buffer.from(html).toString('utf8'), index.finalUrl)) {
      const electionDate = longDateOf(link.label);
      if (electionDate !== null) {
        parts.set(link.url, { ...link, electionDate });
      }
    }
  }
  if (parts.size === 0) {
    throw new FilingFetchError('fetch_failed', 'the index links no dated certified list');
  }
  const earliest = `${String(Number(ctx.run.today.slice(0, 4)) - 1)}-01-01`;
  const recorded = await readParts(ctx.run.bucket, CA_SOS_SOURCE_ID);
  for (const [url, entry] of Object.entries(recorded)) {
    const label = entry.label ?? '';
    const electionDate = longDateOf(label);
    if (!parts.has(url) && electionDate !== null && electionDate >= earliest) {
      parts.set(url, { url, label, electionDate });
    }
  }
  return [...parts.values()].sort((a, b) => byteOrder(a.url, b.url));
}

/**
 * Pure: the PDF's text layer (unpdf through pipeline/crawlers/text-pdf.ts), one line per text row,
 * pages in order, blank lines dropped. Throws FilingFormatError when the PDF cannot be read or its
 * text is empty after trimming.
 */
export async function caSosTextLayer(pdf: Uint8Array): Promise<string> {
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
 * The list's running header, on every page: `General Election - November 3, 2026`, `Statewide
 * Direct Primary Election - June 2, 2026`. The kind is the primary, general or special word
 * before `Election`.
 */
const TITLE =
  /^(?:[a-z]+ )*?(?<kind>primary|general|special)(?: [a-z]+)*? election\s*[-–]\s*(?<date>[a-z]+ \d{1,2}, \d{4})$/i;

/** True when the line is the list's running header. */
export function isCaSosTitleLine(line: string): boolean {
  return TITLE.test(line.trim());
}

/** The list's election from its running header (the first line that is one), or null when it has none. */
export function parseCaSosTitle(
  text: string,
): { readonly electionDate: string; readonly kind: 'primary' | 'general' | 'special' } | null {
  for (const line of text.split('\n')) {
    const m = TITLE.exec(line.trim());
    if (m === null) {
      continue;
    }
    const electionDate = longDateOf(m.groups?.['date'] ?? '');
    const kind = (m.groups?.['kind'] ?? '').toLowerCase();
    if (electionDate !== null && (kind === 'primary' || kind === 'general' || kind === 'special')) {
      return { electionDate, kind };
    }
  }
  return null;
}

export const PART_MARKER = '#PART';

/**
 * The combined body: parts sorted by url; for each a line `#PART`, tab, url, tab, label, tab, the
 * election date of its running header (empty when it has none), then its text lines (a text line
 * that starts with `#PART` gets one leading space); `\n` line ends. Same parts, same bytes.
 */
export function combineCaSosParts(
  parts: readonly { url: string; label: string; text: string }[],
): string {
  const sorted = [...parts].sort((a, b) => byteOrder(a.url, b.url) || byteOrder(a.label, b.label));
  const lines: string[] = [];
  for (const part of sorted) {
    const electionDate = parseCaSosTitle(part.text)?.electionDate ?? '';
    lines.push([PART_MARKER, squash(part.url), squash(part.label), electionDate].join('\t'));
    for (const line of part.text.split('\n')) {
      if (line.trim() === '') {
        continue;
      }
      lines.push(line.startsWith(PART_MARKER) ? ` ${line}` : line);
    }
  }
  return lines.map((line) => `${line}\n`).join('');
}
