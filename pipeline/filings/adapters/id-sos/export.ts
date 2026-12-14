// Idaho's candidate filing portal ("Search Filed Candidates"): for each election the portal offers,
// a visitor opens the Election Date-Name chooser, picks the election, and presses "Export", which
// downloads every filed candidate of the election as one workbook. The steps run in the browser
// session of the fetch layer (D-325 class b, D-331): robots.txt read and recorded on every request,
// refusing nothing (D-982); the product-token user agent; the host's pace; images, fonts and other
// hosts' requests not sent; a challenge stops the host. The chooser is the page's own control, opened
// and answered by pressing its visible text; nothing is typed and the portal's endpoints are never
// called directly. A workbook carries each candidate's mailing address (D-084): `combineIdParts`
// copies only the allow-listed columns into the snapshot body, so the stored body never holds it.
import { addDays } from '@citizenrun/rules';
import { load } from 'cheerio';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession } from '../../../lib/fetch/browser.ts';
import { readFirstSheetSync } from '../../../lib/xlsx-sync.ts';
import { putRawSnapshot } from '../../raw-snapshot.ts';
import { mergeParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, RawPart, RawSnapshot } from '../../types.ts';
import { electionOfLabel } from '../election-label.ts';

export const ID_SOURCE_ID = 'id-sos';
export const ID_STATE = 'ID';
/** The search page; it loads with the newest election chosen and every filing status ticked. */
export const ID_LIST_URL = 'https://run.voteidaho.gov/search';
/** The page's host and the host of the page's own data requests. */
export const ID_HOSTS: readonly string[] = ['run.voteidaho.gov', 'api-run.voteidaho.gov'];
/**
 * Pressed first on every load: it puts the filters back to the page's defaults and is on the page
 * only once the application has drawn its filters, so every later step starts from a drawn page.
 */
export const ID_RESET_CONTROL = 'Reset All Filters';
/** The Election Date-Name chooser, the page's first chooser. */
export const ID_ELECTION_CHOOSER = 'mat-select';
/** The chooser's open list of elections. */
export const ID_ELECTION_PANEL = '[role="listbox"]';
/** The export control; the portal answers it with a workbook of the chosen election's candidates. */
export const ID_EXPORT_CONTROL = 'Export';
/** Elections kept: from this many days before today (the portal keeps one cycle's elections). */
export const ID_DAYS_BEFORE = 400;
/** Elections kept: to this many days after today. */
export const ID_DAYS_AFTER = 400;
/** The most elections one fetch exports. */
export const ID_MAX_ELECTIONS = 8;

/** The workbook's header, in order, as the portal writes it (seen 2026-12-10). */
export const ID_SOS_COLUMNS: readonly string[] = [
  'Ballot Name',
  'Election Date - Name',
  'District Type',
  'Office',
  'District',
  'Seat/Zone',
  'Party Affiliation',
  'Filing Date',
  'Write-In',
  'Withdrawal Date',
  'Mailing Street',
  'Mailing Apartment/Unit Number',
  'Mailing Address Line 2',
  'Mailing City',
  'Mailing State',
  'Mailing Zipcode',
];

/** The candidate's mailing address columns: never copied into the combined body (D-084). */
export const ID_SOS_CONTACT_COLUMNS: readonly string[] = [
  'Mailing Street',
  'Mailing Apartment/Unit Number',
  'Mailing Address Line 2',
  'Mailing City',
  'Mailing State',
  'Mailing Zipcode',
];

/** The workbook columns the combined body keeps. */
export const ID_SOS_KEPT_COLUMNS: readonly string[] = ID_SOS_COLUMNS.filter(
  (column) => !ID_SOS_CONTACT_COLUMNS.includes(column),
);

/** The combined body's header: each row's part address and election label, then the kept columns. */
export const ID_COMBINED_HEADER: readonly string[] = [
  'PartUrl',
  'PartLabel',
  ...ID_SOS_KEPT_COLUMNS,
];

/** The browser-session functions the export steps call (pipeline/lib/fetch/browser.ts), so a test injects a fake. */
export type IdSosExportDeps = Pick<FormBrowserSession, 'readTablePages' | 'exportAfterChoices'>;

function clean(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** The election the chooser shows, from the chooser's HTML; null when it shows none. */
export function chosenElectionLabel(html: string): string | null {
  const $ = load(html);
  const shown = $('.mat-mdc-select-value-text').first();
  const text = clean(shown.length > 0 ? shown.text() : $.root().text());
  return text === '' ? null : text;
}

/** The elections the chooser's open list offers, in page order, empty entries left out. */
export function electionLabelsFromPanel(html: string): readonly string[] {
  const $ = load(html);
  const labels: string[] = [];
  $('[role="option"]').each((_, option) => {
    const text = clean($(option).text());
    if (text !== '' && !labels.includes(text)) {
      labels.push(text);
    }
  });
  return labels;
}

/** The labels whose election date lies from `today` minus ID_DAYS_BEFORE to `today` plus ID_DAYS_AFTER, in page order. */
export function electionsInRange(labels: readonly string[], today: string): readonly string[] {
  const from = addDays(today, -ID_DAYS_BEFORE);
  const to = addDays(today, ID_DAYS_AFTER);
  return labels.filter((label) => {
    const election = electionOfLabel(label);
    return election !== null && election.date >= from && election.date <= to;
  });
}

/** One election's part URL: the search page with the election as its fragment (a part's identity, never requested). */
export function idPartUrl(label: string): string {
  return `${ID_LIST_URL}#election=${encodeURIComponent(label)}`;
}

/** The fetch layer's refusal as the adapter's: a refusal `disallowed`, a challenge `challenge`, anything else `fetch_failed`. */
export function asIdFetchError(error: unknown): FilingFetchError {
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
 * The presses before the export control for one election. The page's first requests, which the
 * host's pace spreads over some twenty seconds, outlast one press's settling, and an export pressed
 * before the results arrive downloads nothing. So the shown election is searched again by a second
 * reset, whose settling waits for its results; another election is chosen by opening the chooser
 * (its shown text) and pressing the election, whose search the last settling waits for.
 */
export function electionPresses(label: string, shown: string): readonly string[] {
  return label === shown ? [ID_RESET_CONTROL, ID_RESET_CONTROL] : [ID_RESET_CONTROL, shown, label];
}

/** The HTML of the first element `selector` matches after the presses, as one table page holds it. */
async function readAfter(
  deps: IdSosExportDeps,
  presses: readonly string[],
  selector: string,
): Promise<string> {
  const pages = await deps.readTablePages({
    pageUrl: ID_LIST_URL,
    state: ID_STATE,
    choices: [],
    presses,
    table: selector,
    pageSize: null,
    nextText: null,
    maxPages: 1,
  });
  return pages[0]?.html ?? '';
}

/**
 * Every in-range election's workbook as a part: reads the election the page shows, opens the
 * chooser to read the elections it offers, then for each kept election, in the page's order, loads
 * the page, chooses the election (the shown one needs no choice) and presses the export control,
 * keeping the download in memory, labelled with the election as the chooser shows it. Merges each
 * part's label into the source's parts.json. A refusal ends the fetch; nothing is retried by another
 * URL.
 */
export async function exportIdLists(
  ctx: AdapterContext,
  deps: IdSosExportDeps,
): Promise<readonly RawPart[]> {
  const fetchedAt = ctx.run.now.toISOString();
  const parts: RawPart[] = [];
  try {
    const shown = chosenElectionLabel(
      await readAfter(deps, [ID_RESET_CONTROL], ID_ELECTION_CHOOSER),
    );
    if (shown === null) {
      throw new FilingFetchError('fetch_failed', 'the page shows no election');
    }
    const offered = electionLabelsFromPanel(
      await readAfter(deps, [ID_RESET_CONTROL, shown], ID_ELECTION_PANEL),
    );
    const kept = electionsInRange(offered, ctx.run.today).slice(0, ID_MAX_ELECTIONS);
    for (const label of kept) {
      const exported = await deps.exportAfterChoices({
        pageUrl: ID_LIST_URL,
        state: ID_STATE,
        choices: [],
        presses: electionPresses(label, shown),
        buttonText: ID_EXPORT_CONTROL,
      });
      parts.push({ url: idPartUrl(label), label, fetchedAt, body: exported.bytes });
    }
  } catch (error) {
    throw asIdFetchError(error);
  }
  if (parts.length > 0) {
    await mergeParts(
      ctx.run.bucket,
      ID_SOURCE_ID,
      parts.map((part) => ({ url: part.url, label: part.label, seenAt: fetchedAt })),
    );
  }
  return parts;
}

/** A workbook row's cells, each cleaned, with the empty cells after the last written one left off. */
function trimmed(row: readonly (string | null)[]): string[] {
  const cells = row.map((cell) => clean(cell ?? ''));
  while (cells.length > 0 && cells.at(-1) === '') {
    cells.pop();
  }
  return cells;
}

/** A part's rows with only the kept columns; FilingFormatError when it is not the portal's workbook. */
function partRows(part: RawPart): string[][] {
  let rows: (string | null)[][];
  try {
    rows = readFirstSheetSync(part.body);
  } catch {
    // The reader's message never quotes a cell, but a part that is not a workbook is a format failure.
    throw new FilingFormatError('a part is not a readable workbook');
  }
  const [header, ...data] = rows;
  const names = trimmed(header ?? []);
  if (
    names.length !== ID_SOS_COLUMNS.length ||
    names.some((column, index) => column !== ID_SOS_COLUMNS[index])
  ) {
    throw new FilingFormatError('a part does not have the export header');
  }
  const kept = ID_SOS_KEPT_COLUMNS.map((column) => ID_SOS_COLUMNS.indexOf(column));
  const out: string[][] = [];
  for (const row of data) {
    const cells = trimmed(row);
    if (cells.length === 0) {
      continue;
    }
    if (cells.length > ID_SOS_COLUMNS.length) {
      throw new FilingFormatError('a row does not fit the header');
    }
    out.push(kept.map((index) => cells[index] ?? ''));
  }
  return out;
}

/** One field quoted RFC 4180 style, inner quotes doubled. */
function quoted(field: string): string {
  return `"${field.replaceAll('"', '""')}"`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * One CSV from the workbooks, parts sorted by url then label: ID_COMBINED_HEADER, each data row
 * prefixed with its part's URL and label and holding only the kept columns; every field quoted,
 * `\r\n` line ends. Same parts, same bytes. This is the body `filings seed` stores. A part that is
 * not the portal's workbook is FilingFormatError.
 */
export function combineIdParts(parts: readonly RawPart[]): Uint8Array {
  if (parts.length === 0) {
    throw new FilingFormatError('no parts to combine');
  }
  const sorted = [...parts].sort(
    (a, b) => byteOrder(a.url, b.url) || byteOrder(a.label ?? '', b.label ?? ''),
  );
  const lines = [ID_COMBINED_HEADER.map(quoted).join(',')];
  for (const part of sorted) {
    for (const row of partRows(part)) {
      lines.push([part.url, part.label ?? '', ...row].map(quoted).join(','));
    }
  }
  return new Uint8Array(Buffer.from(lines.map((line) => `${line}\r\n`).join(''), 'utf8'));
}

/** The adapter's fetch: exportIdLists, combineIdParts, then putRawSnapshot. Never null (the portal answers no conditional request). */
export async function fetchIdLists(
  ctx: AdapterContext,
  deps: IdSosExportDeps,
): Promise<RawSnapshot> {
  const parts = await exportIdLists(ctx, deps);
  if (parts.length === 0) {
    throw new FilingFetchError('fetch_failed', 'no election in range');
  }
  return putRawSnapshot(ctx.run.bucket, {
    state: ID_STATE,
    source: ID_SOURCE_ID,
    now: ctx.run.now,
    ext: 'csv',
    body: combineIdParts(parts),
    url: ID_LIST_URL,
    status: 200,
    parts: parts.map((part) => part.url),
  });
}
