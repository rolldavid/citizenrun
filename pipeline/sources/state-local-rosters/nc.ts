// North Carolina: the UNC School of Government's "Forms of Government and Methods of Election in
// North Carolina Municipalities". For each city, town and village it states the form of
// government, the governing board's name and size, how and for how long the board is elected
// (at large, by district or both; staggered or not), how the mayor is chosen and for how long, and
// the election method. The current database is an interactive application whose export needs a
// browser session, so the reader reads the published archive workbook the School's archive page
// links, and every row carries the archive's date as `asOf`; a saved copy of the current export,
// made in a browser, is read by the same parser. The State Board of Elections publishes no
// directory of local officeholders (its candidate lists and results are read by other sources).
// The workbook holds no contact data.
import { Readable } from 'node:stream';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { XlsxFormatError, readXlsxSheets } from '../../lib/xlsx.ts';
import type { XlsxValue } from '../../lib/xlsx.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  DirectoryUnitKind,
  SelectionMethod,
} from './types.ts';

export const NC_SOG_ARCHIVE_PAGE =
  'https://www.sog.unc.edu/resources/microsites/forms-north-carolina-city-government/forms-government-data-archive';

export const NC_SOG_FORMS: DirectorySource = {
  key: 'nc-sog-forms-of-government',
  state: 'NC',
  name: 'Forms of Government and Methods of Election in North Carolina Municipalities',
  publisher: 'UNC School of Government',
  url: NC_SOG_ARCHIVE_PAGE,
  hosts: ['www.sog.unc.edu'],
  form: 'xlsx',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://www.unc.edu/about/privacy-statement/',
    sentence: null,
    readOn: '2026-12-14',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'role',
    'termYears',
    'staggered',
    'selection',
    'electionMethod',
    'electedFrom',
    'formOfGovernment',
    'bodySize',
    'asOf',
  ],
  notes:
    'The archive workbook the School publishes; the current database needs a browser session, so its export is an owner save.',
};

const PAGE_MAX_BYTES = 2_000_000;
const FILE_MAX_BYTES = 10_000_000;

/** A workbook that is not the forms-of-government table as published. */
export class NcFormsFileError extends Error {
  override readonly name = 'NcFormsFileError';
}

/** The newest forms-of-government workbook the archive page links, with its date. */
export function findFormsWorkbook(
  html: string,
  base: string = NC_SOG_ARCHIVE_PAGE,
): { readonly url: string; readonly asOf: string } | null {
  const $ = load(html);
  let best: { url: string; asOf: string } | null = null;
  $('a[href]').each((_, element) => {
    let url: URL;
    try {
      url = new URL(($(element).attr('href') ?? '').trim(), base);
    } catch {
      return;
    }
    if (url.protocol !== 'https:') return;
    const match = /forms-of-gov[a-z-]*-(\d{4}-\d{2}-\d{2})\.xlsx$/iu.exec(url.pathname);
    const asOf = match?.[1];
    if (asOf === undefined) return;
    if (best === null || asOf > best.asOf) best = { url: url.toString(), asOf };
  });
  return best;
}

const HEADERS = {
  city: 'city (style)',
  form: 'form of government',
  body: 'governing body',
  members: 'governing members',
  mayor: 'mayor: selection and term',
  board: 'board: selection and term',
  method: 'election method',
} as const;
/** The header is looked for in the first rows of each sheet. */
const HEADER_SEARCH_ROWS = 10;

type Columns = { readonly [K in keyof typeof HEADERS]: number };

function cellText(value: XlsxValue | undefined): string {
  if (value === null || value === undefined) return '';
  return words(String(value));
}

function headerColumns(values: readonly XlsxValue[]): Columns | null {
  const names = values.map((value) => cellText(value).toLowerCase());
  const columns = Object.fromEntries(
    Object.entries(HEADERS).map(([key, name]) => [key, names.indexOf(name)]),
  ) as Record<keyof typeof HEADERS, number>; // every key of HEADERS is set just above
  return Object.values(columns).some((index) => index < 0) ? null : columns;
}

const STYLES: ReadonlyMap<string, DirectoryUnitKind> = new Map([
  ['city', 'city'],
  ['town', 'town'],
  ['village', 'village'],
]);

/** `Aberdeen (Town)` as the unit's name and kind. */
function unitOf(written: string): DirectoryUnit | null {
  const match = /^(.+?)\s*\((City|Town|Village)\)$/u.exec(written);
  if (match === null) return null;
  return {
    state: 'NC',
    name: words(match[1] ?? ''),
    kind: STYLES.get((match[2] ?? '').toLowerCase()) ?? null,
    county: null,
  };
}

/** `Elected (2 Years)`, `By and from Governing Board (At pleasure of board )`. */
function mayorOf(written: string): {
  selection: SelectionMethod | null;
  role: string | null;
  termYears: number | null;
} | null {
  const match = /^(.+?)\s*\(([^)]*)\)$/u.exec(written);
  if (match === null) return null;
  const how = words(match[1] ?? '');
  const term = /^(\d+) Years?$/u.exec(words(match[2] ?? ''));
  const termYears = term === null ? null : Number(term[1]);
  if (how === 'Elected') return { selection: 'elected', role: null, termYears };
  if (how === 'By and from Governing Board')
    return { selection: 'appointed', role: how, termYears };
  return { selection: null, role: how, termYears };
}

/** `AL/D  4S`: how the board is elected, the term in years and whether terms are staggered. */
function boardOf(written: string): { from: string; termYears: number; staggered: boolean } | null {
  const match = /^((?:AL|D|DAL)(?:\/(?:AL|D|DAL))*)\s+(\d)(S)?(?:\/\d)?$/u.exec(written);
  if (match === null) return null;
  return { from: match[1] ?? '', termYears: Number(match[2]), staggered: match[3] === 'S' };
}

/**
 * The workbook's rows: a unit row, the board's row and the mayor's row for each municipality. The
 * table is the sheet whose header, in its first rows, names every column the reader reads; the
 * archive workbook streams a summary sheet before it, and its header is the sheet's third row.
 */
export async function parseFormsWorkbook(
  bytes: Uint8Array,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly asOf: string | null },
): Promise<{ rows: DirectoryRow[]; unread: string[] }> {
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let columns: Columns | null = null;
  let table: string | null = null;
  for await (const row of readXlsxSheets(Readable.from([Buffer.from(bytes)]), {})) {
    if (columns === null) {
      if (row.rowNumber > HEADER_SEARCH_ROWS) continue;
      columns = headerColumns(row.values);
      if (columns !== null) table = row.sheet;
      continue;
    }
    if (row.sheet !== table) break;
    const at = (key: keyof Columns): string => cellText(row.values[(columns as Columns)[key]]);
    const written = at('city');
    if (written === '') continue;
    const quote = [
      written,
      at('form'),
      at('body'),
      at('members'),
      at('mayor'),
      at('board'),
      at('method'),
    ]
      .filter((cell) => cell !== '')
      .join(' | ');
    const unit = unitOf(written);
    if (unit === null) {
      unread.push(quote);
      continue;
    }
    const size = /^(\d+) Members?$/u.exec(at('members'));
    const bodySize = size === null ? null : Number(size[1]);
    const bodyName = at('body') === '' ? null : at('body');
    const electionMethod = at('method') === '' ? null : at('method');
    const base = { directory: NC_SOG_FORMS.key, unit, ...source, quote };
    rows.push(
      directoryRow({
        ...base,
        bodyName,
        bodySize,
        electionMethod,
        formOfGovernment: at('form') === '' ? null : at('form'),
      }),
    );
    const board = boardOf(at('board'));
    if (board === null) unread.push(quote);
    else {
      rows.push(
        directoryRow({
          ...base,
          officeTitle: bodyName,
          bodyName,
          bodySize,
          selection: 'elected',
          electedFrom: board.from,
          termYears: board.termYears,
          staggered: board.staggered,
          electionMethod,
        }),
      );
    }
    const mayor = mayorOf(at('mayor'));
    if (mayor === null) unread.push(quote);
    else {
      rows.push(
        directoryRow({
          ...base,
          officeTitle: 'Mayor',
          selection: mayor.selection,
          role: mayor.role,
          termYears: mayor.termYears,
          ...(mayor.selection === 'elected' ? { electionMethod } : {}),
        }),
      );
    }
  }
  if (columns === null)
    throw new NcFormsFileError('the workbook has no forms-of-government header');
  return { rows, unread };
}

/**
 * Reads the archive page, then the newest workbook it links, through the fetcher. A workbook the
 * parser cannot read as the forms table is `format`, so the state's other readers still run.
 */
export async function readNorthCarolinaForms(ctx: RunContext): Promise<DirectoryRead> {
  const key = NC_SOG_FORMS.key;
  const page = await fetchBody(ctx, NC_SOG_ARCHIVE_PAGE, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'NC',
  });
  if (page.kind !== 'ok') return readFailure(key, page);
  const found = findFormsWorkbook(Buffer.from(page.bytes).toString('utf8'), page.finalUrl);
  if (found === null) return { kind: 'not_found', directory: key, url: page.finalUrl };
  const file = await fetchBody(ctx, found.url, {
    class: 'adapter',
    maxBytes: FILE_MAX_BYTES,
    state: 'NC',
  });
  if (file.kind !== 'ok') return readFailure(key, file);
  let parsed: { rows: DirectoryRow[]; unread: string[] };
  try {
    parsed = await parseFormsWorkbook(file.bytes, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
      asOf: found.asOf,
    });
  } catch (error) {
    if (!(error instanceof NcFormsFileError) && !(error instanceof XlsxFormatError)) throw error;
    ctx.log.warn('local.directory_format', { directory: key, errorClass: error.name });
    return { kind: 'format', directory: key, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
