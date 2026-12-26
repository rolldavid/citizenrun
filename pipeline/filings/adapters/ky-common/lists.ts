// The Kentucky Secretary of State's two candidate filing lists, read the same way: an ASP.NET page
// on web.sos.ky.gov whose "Excel spreadsheet of All Candidates" control posts the page back and
// answers the whole list as a legacy Excel workbook. The fetch opens the page through the browser
// session of the fetch layer (D-325 class b, D-331: robots read on every request, the product-token
// user agent, the host's pace, images and fonts blocked, a challenge stops the host), chooses each
// kept option of the page's election selector when it has one, presses the export control, and
// keeps each workbook as one part. The parts are combined into one CSV body, each row after its
// part's URL and label; the snapshot archiver's and the collector's copies of the bare workbook
// combine the same way. Only the page's host is reached.
//
// The workbooks carry each candidate's mailing address and email (D-084): the combined body keeps
// the cells, and the adapters' `parse` reads each row by the indexes of its allow-listed columns
// only, so none of those columns is ever read into a variable that leaves it.
import { parse as parseCsv } from 'csv-parse/sync';
import { BrowserExportError, openBrowserSession } from '../../../lib/fetch/browser.ts';
import type { Choice, FormBrowserSession } from '../../../lib/fetch/browser.ts';
import type { PipelineFetcher } from '../../../lib/fetch/fetcher.ts';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { UnmappedStatusError, combineStatuses, mapStatus } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, RawPart, RawSnapshot } from '../../types.ts';
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { parseKyElectionLabel } from './election-label.ts';
import { XlsFormatError, isCompoundFile, readXlsRows } from './xls.ts';

export const KY_STATE = 'KY';
/** The candidate filings application's host: the only host the session reaches. */
export const KY_SOS_HOST = 'web.sos.ky.gov';
export const KY_SOS_HOSTS: readonly string[] = [KY_SOS_HOST];
/** The export control both pages show, by its visible text (read 2026-11-29 and 2026-12-14). */
export const KY_EXPORT_CONTROL = 'Excel spreadsheet of All Candidates';
/** The combined body's own columns, before the export's. */
export const KY_PART_COLUMNS: readonly string[] = ['PartUrl', 'PartLabel'];

/** One list page: its URL, its election selector (null when it has none) and its export control. */
export type KyListPage = {
  readonly url: string;
  readonly electionSelect: string | null;
  readonly exportControl: string;
};

/** The browser-session steps a list's fetch uses, and its close. */
export type KySosSession = Pick<
  FormBrowserSession,
  'readSelectOptions' | 'exportAfterChoices' | 'close'
>;

/**
 * What a list's fetch needs from outside: a browser session. Its route decision reads each host's
 * robots.txt for the record and refuses nothing for it (D-982); a challenge stops the host.
 */
export type KySosDeps = {
  readonly openSession: (ctx: AdapterContext) => Promise<KySosSession>;
};

/** The run's fetcher when it is the pipeline's (it is for every command that fetches), else null. */
function pipelineFetcher(fetcher: Fetcher): PipelineFetcher | null {
  const candidate = fetcher as Partial<PipelineFetcher>;
  return typeof candidate.robotsFor === 'function' &&
    typeof candidate.acquireHostSlot === 'function' &&
    typeof candidate.isForbidden === 'function'
    ? (fetcher as PipelineFetcher)
    : null;
}

/** The run's fetcher and a Playwright session of the fetch layer, only the application's host reached. */
export const KY_SOS_LIVE_DEPS: KySosDeps = {
  async openSession(ctx) {
    const fetcher = pipelineFetcher(ctx.run.fetcher);
    if (fetcher === null) {
      throw new FilingFetchError('fetch_failed', 'the run has no pipeline fetcher');
    }
    return openBrowserSession(fetcher, ctx.run.log, { hosts: KY_SOS_HOSTS });
  },
};

/** The fetch layer's refusal as the adapter's: a refusal `disallowed`, a challenge `challenge`, anything else `fetch_failed`. */
export function asKyFetchError(error: unknown): FilingFetchError {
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
 * The list's parts, read in one session. With an election selector: its options read, each whose
 * label's year is the year of today or the next kept, and, in the selector's order, each chosen
 * and the export pressed. Without one: the export pressed once, with no label. Never types into a
 * field, posts a form by hand, presses a terms gate or calls the application's endpoints (7.1
 * rule 2). Merges each labelled part's label into the source's parts.json.
 */
export async function readKyParts(
  ctx: AdapterContext,
  session: KySosSession,
  page: KyListPage,
  sourceId: string,
): Promise<RawPart[]> {
  const fetchedAt = ctx.run.now.toISOString();
  const year = Number(ctx.run.today.slice(0, 4));
  const parts: RawPart[] = [];
  const press = async (choices: readonly Choice[], label: string | null): Promise<void> => {
    const exported = await session.exportAfterChoices({
      pageUrl: page.url,
      state: KY_STATE,
      choices,
      buttonText: page.exportControl,
    });
    parts.push({ url: page.url, label, fetchedAt, body: exported.bytes });
  };
  if (page.electionSelect === null) {
    await press([], null);
    return parts;
  }
  const select = page.electionSelect;
  const options = await session.readSelectOptions({ pageUrl: page.url, state: KY_STATE, select });
  const kept = options.filter((option) => {
    const label = parseKyElectionLabel(option.label);
    return (
      option.value !== '' && label !== null && (label.year === year || label.year === year + 1)
    );
  });
  for (const option of kept) {
    await press([{ select, value: option.value }], option.label);
  }
  if (parts.length > 0) {
    await mergeParts(
      ctx.run.bucket,
      sourceId,
      parts.map((part) => ({ url: part.url, label: part.label, seenAt: fetchedAt })),
      { sharedUrl: true },
    );
  }
  return parts;
}

function cellText(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

/**
 * A workbook part's data rows, each the export's width: the header row checked against `columns`,
 * blank rows skipped, short rows padded. An empty workbook (a list with no candidate) has no rows.
 * A part that is not a workbook, has another header, or a row wider than it is FilingFormatError.
 */
export function kyPartRows(part: RawPart, columns: readonly string[]): string[][] {
  if (!isCompoundFile(part.body)) {
    const head = Buffer.from(part.body.subarray(0, 512)).toString('utf8').trimStart();
    throw new FilingFormatError(
      head.startsWith('<') ? 'a part is a page, not a list' : 'a part is not a workbook',
    );
  }
  let rows: string[][];
  try {
    rows = readXlsRows(part.body);
  } catch (error) {
    if (error instanceof XlsFormatError) {
      throw new FilingFormatError('a part is not a readable workbook');
    }
    throw error;
  }
  const filled = rows.filter((row) => row.some((value) => cellText(value) !== ''));
  const [header, ...data] = filled;
  if (header === undefined) {
    return [];
  }
  if (
    header.length < columns.length ||
    header.slice(columns.length).some((value) => cellText(value) !== '') ||
    columns.some((column, index) => cellText(header[index] ?? '') !== column)
  ) {
    throw new FilingFormatError('a part does not have the list header');
  }
  return data.map((row) => {
    if (row.slice(columns.length).some((value) => cellText(value) !== '')) {
      throw new FilingFormatError('a row does not fit the header');
    }
    return columns.map((_column, index) => row[index] ?? '');
  });
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * One CSV from the parts, sorted by URL then label: `PartUrl,PartLabel,` then `columns`, each data
 * row after its part's URL and label, every field quoted, `\r\n` line ends. Same parts, same bytes.
 */
export function combineKyParts(parts: readonly RawPart[], columns: readonly string[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [[...KY_PART_COLUMNS, ...columns].map(quoted).join(',')];
  for (const part of sorted) {
    for (const row of kyPartRows(part, columns)) {
      lines.push([part.url, part.label ?? '', ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/** The list's fetch: the parts read in one session, combined, then putRawSnapshot. Never null (the application answers no conditional request). */
export async function fetchKyList(
  ctx: AdapterContext,
  deps: KySosDeps,
  input: {
    readonly page: KyListPage;
    readonly sourceId: string;
    readonly columns: readonly string[];
  },
): Promise<RawSnapshot> {
  let session: KySosSession;
  try {
    session = await deps.openSession(ctx);
  } catch (error) {
    throw asKyFetchError(error);
  }
  let parts: RawPart[];
  try {
    parts = await readKyParts(ctx, session, input.page, input.sourceId);
  } catch (error) {
    throw asKyFetchError(error);
  } finally {
    await session.close();
  }
  if (parts.length === 0) {
    throw new FilingFetchError('fetch_failed', 'no election list in range');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: KY_STATE,
    source: input.sourceId,
    now: ctx.run.now,
    ext: 'csv',
    body: combineKyParts(parts, input.columns),
    url: input.page.url,
    status: 200,
    // Every part keeps the page's own URL.
    parts: [...new Set(parts.map((part) => part.url))],
  });
}

const BOM = String.fromCharCode(0xfeff);

/** The combined body's data records; FilingFormatError for a page, a non-CSV body or another header. */
export function kyRecords(raw: Uint8Array, columns: readonly string[]): string[][] {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is a page, not the combined list');
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    // The parser's message can quote a field of the list, so it is not passed on.
    throw new FilingFormatError('the body is not a CSV file');
  }
  const expected = [...KY_PART_COLUMNS, ...columns];
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== expected.length ||
    header.some((column, index) => column.trim() !== expected[index])
  ) {
    throw new FilingFormatError('the header is not the combined list header');
  }
  return data;
}

/** A cell of a record by index, whitespace collapsed and trimmed; '' when absent. */
export function kyCell(record: readonly string[], index: number): string {
  return cellText(record[index] ?? '');
}

const FILED_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u;

/** A `Date filed` cell (`M/D/YYYY`) as an ISO date, or null when it is not a real date. */
export function kyFiledOn(text: string): string | null {
  const match = FILED_DATE.exec(text.trim());
  if (match === null) {
    return null;
  }
  const [year, month, day] = [Number(match[3]), Number(match[1]), Number(match[2])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date.toISOString().slice(0, 10)
    : null;
}

/** True for a flag cell the lists mark set (`YES`, `Yes`). */
export function kyFlagSet(text: string): boolean {
  return text.trim().toLowerCase() === 'yes';
}

/**
 * A row's status from its status flag columns: each filled flag is the label `<column>: <value>`,
 * mapped through `map`; with none filled, `presence`. Returns the labels seen with the status, or
 * the labels with null when one of them is not in the map (the row is then not read).
 */
export function kyStatus(
  flags: readonly { readonly column: string; readonly value: string }[],
  map: StatusMap,
  presence: CandidacyStatusFromFiling,
): { labels: string[]; status: CandidacyStatusFromFiling | null } {
  const labels = flags
    .filter((flag) => flag.value !== '')
    .map((flag) => `${flag.column}: ${flag.value}`);
  if (labels.length === 0) {
    return { labels, status: presence };
  }
  try {
    return { labels, status: combineStatuses(labels.map((label) => mapStatus(map, label))) };
  } catch (error) {
    if (error instanceof UnmappedStatusError) {
      return { labels, status: null };
    }
    throw error;
  }
}

/** The district cells as one text (`District 17`, `District 2, Division 1`); null when every one is empty. */
export function kyDistrictText(district: string, division: string): string | null {
  const parts = [
    district === '' ? null : `District ${district}`,
    division === '' ? null : `Division ${division}`,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(', ');
}

/** The office text of a row: the office, the list's description when it adds one, and an unexpired term's mark. */
export function kyOfficeText(office: string, description: string, unexpired: boolean): string {
  const extra =
    description === '' || description.toLowerCase() === office.toLowerCase()
      ? ''
      : ` - ${description}`;
  return `${office}${extra}${unexpired ? KY_UNEXPIRED_MARK : ''}`;
}

/** The mark an unexpired term's office text ends with. */
export const KY_UNEXPIRED_MARK = ' (unexpired term)';
