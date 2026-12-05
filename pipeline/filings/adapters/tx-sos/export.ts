// The Texas Secretary of State's candidate-information application: a script-rendered page whose
// election selector a visitor chooses before pressing its export control or paging its results
// table. Read through the browser session of the fetch layer (D-325 class b, D-331): robots.txt read
// and recorded on every request (D-982), the product-token user agent, the host's pace, images and
// fonts blocked, a challenge stops the host. A list may carry candidates' contact columns (D-084):
// nothing here logs or parses a field, and the bytes go only to the source's raw/filings/ key.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { loadSources } from '../../../lib/data-files.ts';
import type { SourceEntry } from '../../../lib/data-files.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { Choice, FormBrowserSession } from '../../../lib/fetch/browser.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, RawPart, RawSnapshot } from '../../types.ts';
import { parseTxElectionLabel } from '../tx-common/election-label.ts';

export const TX_SOS_SOURCE_ID = 'tx-sos';
export const TX_STATE = 'TX';

/** The most table pages one election's list is read to; a list with more is an error, never cut short. */
export const TX_SOS_MAX_PAGES = 200;

/**
 * The browser-session functions `exportTxLists` calls (pipeline/lib/fetch/browser.ts), so a test
 * injects a fake. Each loads the page through the session's route decision and changes a select
 * only by choosing one of its options (D-331).
 */
export type TxSosExportDeps = Pick<
  FormBrowserSession,
  'readSelectOptions' | 'exportAfterChoices' | 'readTablePages'
>;

/** The page's own elements, as a visitor sees them in a browser. */
export type TxSosSelectors = {
  /** The election selector. */
  readonly electionSelect: string;
  /** The results table (a `rendered_table` list), or null for an export. */
  readonly table: string | null;
  /** The page-size select and its largest option (a `rendered_table` list), or null when it has none. */
  readonly pageSize: Choice | null;
  /** The visible text of the table's own next-page control, or null when the table is one page. */
  readonly nextText: string | null;
};

/**
 * The application's elements. Null until the list has been seen in a browser: the application
 * answered the pipeline with a challenge, so no selector, control or column is written from
 * anywhere but the page itself.
 */
export const TX_SOS_SELECTORS: TxSosSelectors | null = null;

/** Everything `exportTxLists` needs to read the list. */
export type TxSosPage = {
  readonly url: string;
  readonly listFormat: 'csv_export' | 'rendered_table';
  readonly exportControl: string | null;
} & TxSosSelectors;

/**
 * The page from the source's `data/sources.yaml` entry (its URL, `list_format` and
 * `export_control`) and the recorded selectors; null when any of them is not recorded.
 */
export function txSosPage(
  entry: SourceEntry | undefined,
  selectors: TxSosSelectors | null,
): TxSosPage | null {
  if (entry === undefined || selectors === null) {
    return null;
  }
  const format = entry.list_format;
  if (format === 'csv_export' && entry.export_control !== undefined) {
    return {
      url: entry.url,
      listFormat: format,
      exportControl: entry.export_control,
      ...selectors,
    };
  }
  if (format === 'rendered_table' && selectors.table !== null) {
    return { url: entry.url, listFormat: format, exportControl: null, ...selectors };
  }
  return null;
}

/** The page of the repository's `data/sources.yaml` and `TX_SOS_SELECTORS`. */
export async function loadTxSosPage(): Promise<TxSosPage | null> {
  const entries = await loadSources();
  return txSosPage(
    entries.find((entry) => entry.id === TX_SOS_SOURCE_ID),
    TX_SOS_SELECTORS,
  );
}

/** The fetch layer's refusal as the adapter's: a refusal `disallowed`, a challenge `challenge`, anything else `fetch_failed`. */
function asFetchError(error: unknown): FilingFetchError {
  if (error instanceof FilingFetchError) {
    return error;
  }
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

/**
 * Every current election's list as parts: reads the election selector's options, keeps each whose
 * label's year is the year of today or the next one, and, in the selector's order, chooses it and
 * keeps the export's bytes (`csv_export`) or the results table page by page (`rendered_table`,
 * ` #<n>` appended to the label from the second page on). Merges each part's label into the
 * source's parts.json. Never types into a field, posts a form by hand, presses a terms gate or
 * calls the application's own endpoints (D-331). `page` defaults to `loadTxSosPage()`; an
 * unrecorded page is `fetch_failed`.
 */
export async function exportTxLists(
  ctx: AdapterContext,
  deps: TxSosExportDeps,
  page?: TxSosPage | null,
): Promise<readonly RawPart[]> {
  const layout = page === undefined ? await loadTxSosPage() : page;
  if (layout === null) {
    throw new FilingFetchError('fetch_failed', 'the list page is not recorded');
  }
  const fetchedAt = ctx.run.now.toISOString();
  const year = Number(ctx.run.today.slice(0, 4));
  const parts: RawPart[] = [];
  try {
    const options = await deps.readSelectOptions({
      pageUrl: layout.url,
      state: TX_STATE,
      select: layout.electionSelect,
    });
    const kept = options.filter((option) => {
      const label = parseTxElectionLabel(option.label);
      return (
        option.value !== '' && label !== null && (label.year === year || label.year === year + 1)
      );
    });
    for (const option of kept) {
      const choices: readonly Choice[] = [{ select: layout.electionSelect, value: option.value }];
      if (layout.listFormat === 'csv_export') {
        const exported = await deps.exportAfterChoices({
          pageUrl: layout.url,
          state: TX_STATE,
          choices,
          buttonText: layout.exportControl ?? '',
        });
        parts.push({ url: layout.url, label: option.label, fetchedAt, body: exported.bytes });
        continue;
      }
      const pages = await deps.readTablePages({
        pageUrl: layout.url,
        state: TX_STATE,
        choices,
        table: layout.table ?? '',
        pageSize: layout.pageSize,
        nextText: layout.nextText,
        maxPages: TX_SOS_MAX_PAGES,
      });
      pages.forEach((tablePage, index) => {
        parts.push({
          url: tablePage.url,
          label: index === 0 ? option.label : `${option.label} #${String(index + 1)}`,
          fetchedAt,
          body: new Uint8Array(Buffer.from(tablePage.html, 'utf8')),
        });
      });
    }
  } catch (error) {
    throw asFetchError(error);
  }
  if (parts.length > 0) {
    await mergeParts(
      ctx.run.bucket,
      TX_SOS_SOURCE_ID,
      parts.map((part) => ({ url: part.url, label: part.label, seenAt: fetchedAt })),
    );
  }
  return parts;
}

const BOM = String.fromCharCode(0xfeff);

/**
 * A table part's records, header first: the head's first row, then one row per `<tr>` of the body,
 * each cell's text trimmed. A table with no head has its header as the body's first row.
 */
function tableRecords(html: string): string[][] {
  const $ = load(html);
  const table = $('table').first();
  if (table.length === 0) {
    throw new FilingFormatError('a part is a page, not a list');
  }
  const rows = (section: string): string[][] =>
    table
      .children(section)
      .children('tr')
      .toArray()
      .map((row) =>
        $(row)
          .children('th,td')
          .toArray()
          .map((cell) => $(cell).text().trim()),
      );
  return [...rows('thead').slice(0, 1), ...rows('tbody')];
}

/** A CSV part's records, header first; FilingFormatError for a malformed CSV. */
function csvRecords(text: string): string[][] {
  try {
    return parseCsv(text, { bom: true, relax_column_count: false, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('a part is not a readable list');
  }
}

/** A part's records, header first, every row the header's width; FilingFormatError otherwise. */
function partRecords(part: RawPart): string[][] {
  let text = Buffer.from(part.body).toString('utf8');
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  const records = text.trimStart().startsWith('<') ? tableRecords(text) : csvRecords(text);
  const [header] = records;
  if (header === undefined || header.length === 0) {
    throw new FilingFormatError('a part has no header');
  }
  if (records.some((record) => record.length !== header.length)) {
    throw new FilingFormatError('a row does not fit the header');
  }
  return records;
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * One CSV from the parts, sorted by url then label: `PartUrl,PartLabel,` then the parts' shared
 * header, each data row prefixed with its part's url and label, every field quoted, `\r\n` line
 * ends. Same parts, same bytes. A part whose header differs from the others' is FilingFormatError.
 */
export function combineTxParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  let header: readonly string[] | null = null;
  const lines: string[] = [];
  for (const part of sorted) {
    const [first, ...rows] = partRecords(part);
    if (first === undefined) {
      throw new FilingFormatError('a part has no header');
    }
    if (header === null) {
      header = first;
      lines.push(['PartUrl', 'PartLabel', ...first].map(quoted).join(','));
    } else if (
      first.length !== header.length ||
      first.some((column, index) => column !== header?.[index])
    ) {
      throw new FilingFormatError('the parts do not share one header');
    }
    for (const row of rows) {
      lines.push([part.url, part.label ?? '', ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/** The adapter's fetch: exportTxLists, combineTxParts, then putRawSnapshot. Never null (the application answers no conditional request). */
export async function fetchTxLists(
  ctx: AdapterContext,
  deps: TxSosExportDeps,
  page?: TxSosPage | null,
): Promise<RawSnapshot> {
  const layout = page === undefined ? await loadTxSosPage() : page;
  const parts = await exportTxLists(ctx, deps, layout);
  if (parts.length === 0 || layout === null) {
    throw new FilingFetchError('fetch_failed', 'no election list in range');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: TX_STATE,
    source: TX_SOS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body: combineTxParts(parts),
    url: layout.url,
    status: 200,
    // An export keeps the application's own URL, so several parts can share one.
    parts: [...new Set(parts.map((part) => part.url))],
  });
}
