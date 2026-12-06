// VoteWA's candidate lists: one "Export to CSV" per election id, pressed in the page through the
// browser session of the fetch layer (D-325 class b, D-331), kept in memory and combined into one
// body. A list carries candidates' contact columns (D-084): nothing here logs or parses a field,
// and the bytes go only to the source's raw/filings/ key.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { BrowserSession } from '../../../lib/fetch/browser.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, RawPart, RawSnapshot } from '../../types.ts';
import { electionsToExport } from './elections.ts';

export const WA_SOURCE_ID = 'wa-sos';
export const WA_STATE = 'WA';
/** The page with the election dropdown; `?e=<id>` is one election's list. */
export const WA_LIST_URL = 'https://voter.votewa.gov/CandidateList.aspx';
export const WA_EXPORT_BUTTON_TEXT = 'Export to CSV';

/**
 * The browser-session functions `exportLists` calls (pipeline/lib/fetch/browser.ts), so a test
 * injects a fake. Both load their page through the session's route decision: robots.txt read and
 * recorded (D-982), the host's pace and daily count, images and fonts blocked, and a challenge stops the host.
 */
export type WaExportDeps = {
  /** The rendered HTML of a page loaded in the session; throws BrowserExportError when refused. */
  readonly pageHtml: (pageUrl: string, state: string) => Promise<string>;
  /** Presses the page's export control and returns the download's bytes; throws BrowserExportError when refused. */
  readonly exportDownload: BrowserSession['exportDownload'];
};

/** The fetch layer's refusal as the adapter's: a refusal `disallowed`, a challenge `challenge`, anything else `fetch_failed`. */
function asFetchError(error: unknown): FilingFetchError {
  if (error instanceof BrowserExportError) {
    switch (error.result) {
      case 'disallowed':
        return new FilingFetchError('disallowed');
      case 'challenge':
        return new FilingFetchError('challenge');
      case 'error':
        return new FilingFetchError('fetch_failed');
    }
  }
  return new FilingFetchError('fetch_failed');
}

const DIGITS = /^\d+$/;

/**
 * The options of the election dropdown: the first `select` whose option values are all digits
 * (an option with an empty value, a prompt, is not an election), in page order, each with its
 * text. Empty when the page has no such list.
 */
export function electionOptions(html: string): readonly { id: string; label: string }[] {
  const $ = load(html);
  for (const element of $('select').toArray()) {
    const options = $(element)
      .find('option')
      .toArray()
      .map((option) => ({
        id: ($(option).attr('value') ?? '').trim(),
        label: $(option).text().replace(/\s+/gu, ' ').trim(),
      }))
      .filter((option) => option.id !== '');
    if (options.length > 0 && options.every((option) => DIGITS.test(option.id))) {
      const seen = new Set<string>();
      return options.filter((option) => {
        if (seen.has(option.id)) {
          return false;
        }
        seen.add(option.id);
        return true;
      });
    }
  }
  return [];
}

/** One election's list URL. */
export function waPartUrl(electionId: string): string {
  return `${WA_LIST_URL}?e=${encodeURIComponent(electionId)}`;
}

/**
 * Every in-range election's export as a part: reads the dropdown of the list page, keeps the
 * options `electionsToExport` keeps, presses the export control on each election's page and keeps
 * the download in memory. Merges each part's label into the source's parts.json. Never types into
 * a field, posts a form by hand or calls a site endpoint (D-331).
 */
export async function exportLists(
  ctx: AdapterContext,
  deps: WaExportDeps,
): Promise<readonly RawPart[]> {
  const fetchedAt = ctx.run.now.toISOString();
  const parts: RawPart[] = [];
  try {
    const html = await deps.pageHtml(WA_LIST_URL, WA_STATE);
    for (const option of electionsToExport(electionOptions(html), ctx.parse)) {
      const url = waPartUrl(option.id);
      const exported = await deps.exportDownload({
        pageUrl: url,
        buttonText: WA_EXPORT_BUTTON_TEXT,
        state: WA_STATE,
      });
      parts.push({ url, label: option.label, fetchedAt, body: exported.bytes });
    }
  } catch (error) {
    throw asFetchError(error);
  }
  if (parts.length > 0) {
    await mergeParts(
      ctx.run.bucket,
      WA_SOURCE_ID,
      parts.map((part) => ({ url: part.url, label: part.label, seenAt: fetchedAt })),
    );
  }
  return parts;
}

const BOM = String.fromCharCode(0xfeff);

/** A part's records, header first; FilingFormatError for an HTML page, an empty body or a malformed CSV. */
function partRecords(part: RawPart): string[][] {
  let text = Buffer.from(part.body).toString('utf8');
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('a part is a page, not a list');
  }
  let records: string[][];
  try {
    records = parseCsv(text, {
      bom: true,
      relax_column_count: false,
      skip_empty_lines: true,
    });
  } catch {
    throw new FilingFormatError('a part is not a readable list');
  }
  if (records.length === 0) {
    throw new FilingFormatError('a part has no header');
  }
  return records;
}

/** The `e` value of a part's URL; FilingFormatError when it has none. */
function electionIdOf(url: string): string {
  let id: string | null = null;
  try {
    id = new URL(url).searchParams.get('e');
  } catch {
    id = null;
  }
  if (id === null || id === '') {
    throw new FilingFormatError('a part has no election id');
  }
  return id;
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** One CSV from the parts, sorted by url: `ElectionId,ElectionLabel,` then the parts' shared header; same parts, same bytes. */
export function combineWaParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort((a, b) => byteOrder(a.url, b.url));
  let header: readonly string[] | null = null;
  const lines: string[] = [];
  for (const part of sorted) {
    const [first, ...rows] = partRecords(part);
    if (first === undefined) {
      throw new FilingFormatError('a part has no header');
    }
    if (header === null) {
      header = first;
      lines.push(['ElectionId', 'ElectionLabel', ...first].map(quoted).join(','));
    } else if (
      first.length !== header.length ||
      first.some((column, index) => column !== header?.[index])
    ) {
      throw new FilingFormatError('the parts do not share one header');
    }
    const id = electionIdOf(part.url);
    for (const row of rows) {
      lines.push([id, part.label ?? '', ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/** The adapter's fetch: exportLists, combineWaParts, then putRawSnapshot. Never null (the source answers no conditional request). */
export async function fetchWaLists(ctx: AdapterContext, deps: WaExportDeps): Promise<RawSnapshot> {
  const parts = await exportLists(ctx, deps);
  if (parts.length === 0) {
    throw new FilingFetchError('fetch_failed', 'no election list in range');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: WA_STATE,
    source: WA_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body: combineWaParts(parts),
    url: WA_LIST_URL,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}
