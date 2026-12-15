// The one reader of the states' own voter registration statistics (PIPE-registration step 3,
// D-942 O-G): each entry of data/registration/state-statistics.yaml is read by its configuration
// alone. Labels map to stage 1's districts by county code or name, congressional district number,
// or `mapperFor` for legislative districts; a label that maps to nothing is counted, never guessed.
// Counts only: a file of individual voter records is never read (D-084).
import { Readable } from 'node:stream';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import { readDelimited } from '../../lib/csv.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchClass } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readXlsxSheets } from '../../lib/xlsx.ts';
import type { XlsxValue } from '../../lib/xlsx.ts';
import { listZip, openZipEntry, toTempFile } from '../../lib/zip.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import {
  DatasetUnavailableError,
  datasetEntry,
  ensureDatasetFile,
  openDatasetFile,
  readEditionRecord,
  requireDatasetFile,
} from '../dataset.ts';
import { mapperFor } from '../openstates-districts/index.ts';
import type { StateStatisticsReader, StateStatisticsResult, StateStatisticsRow } from './index.ts';
import { HEADER_SEARCH_ROWS, TEMPLATE_MONTHS_BACK } from './schema.ts';
import type { RegistrationLevel, StateStatisticsEntry } from './schema.ts';
import { appendAll } from '../../lib/arrays.ts';

/** The register's entries this reader reads: every id of data/registration/state-statistics.yaml. */
export const SOURCE_IDS = [
  'ks-registration-stats',
  'pa-registration-stats',
  'va-registration-stats',
] as const;

/**
 * The edition every entry's files are kept under (`datasets/<id>/current/`): each run reads the
 * newest file the state publishes, and the edition record keeps that file's URL.
 */
export const STATE_STATISTICS_EDITION = 'current';

const EXTENSIONS: Readonly<Record<StateStatisticsEntry['list_format'], string>> = {
  csv_file: 'csv',
  xlsx_file: 'xlsx',
  zip_csv: 'zip',
  pdf_file: 'pdf',
};

const DAY_MS = 86_400_000;
const MAX_COUNT = 2_147_483_647;
/** A total row of the file, which is no district. */
const TOTAL_LABEL = /^(grand |state ?wide |state )?totals?:?$/i;
const BARE_CODE = /^[0-9A-Z]{1,3}$/i;
const NUMBERED = /^(.*\D)(\d{1,3})$/;
const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

/**
 * One sheet of a workbook, or the whole of a delimited file or PDF (sheet ''). A PDF's table also
 * has `spans`: each cell's left and right edge in points, row by row, which place a row's cells in
 * the header's columns.
 */
export type Table = {
  readonly sheet: string;
  readonly rows: readonly (readonly XlsxValue[])[];
  readonly spans?: readonly (readonly (readonly [number, number])[])[];
};

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/** `YYYY-MM-DD` when the parts are a real calendar date, else null. */
function calendarDate(year: number, month: number, day: number): string | null {
  const at = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1900 ||
    at.getUTCFullYear() !== year ||
    at.getUTCMonth() !== month - 1 ||
    at.getUTCDate() !== day
  ) {
    return null;
  }
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/**
 * A date as a state writes it, as `YYYY-MM-DD`: `2026-11-30`, `20261130`, `2026_11_30`,
 * `11/30/2026`, `11-30-2026` or `November 30, 2026`. Anything else is null.
 */
export function parseStatedDate(text: string): string | null {
  const value = text.trim();
  let m = /^(\d{4})[-_]?(\d{2})[-_]?(\d{2})$/.exec(value);
  if (m !== null) return calendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(value);
  if (m !== null) return calendarDate(Number(m[3]), Number(m[1]), Number(m[2]));
  m = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(value);
  if (m !== null) {
    const name = (m[1] ?? '').toLowerCase();
    const month = MONTHS.findIndex(
      (full) => full === name || (name.length >= 3 && full.startsWith(name)),
    );
    return month < 0 ? null : calendarDate(Number(m[3]), month + 1, Number(m[2]));
  }
  return null;
}

/** An Excel date serial of the 1900 date system as `YYYY-MM-DD`; a time of day is dropped. */
export function excelSerialDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2_958_465) return null;
  const at = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * DAY_MS);
  return at.toISOString().slice(0, 10);
}

/** A cell as trimmed text. */
export function cellText(value: XlsxValue | undefined): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/** A count cell: a whole number from 0, written with or without thousands commas; else null. */
export function parseCount(value: XlsxValue | undefined): number | null {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 && value <= MAX_COUNT ? value : null;
  }
  const text = cellText(value);
  if (!/^(\d{1,3}(,\d{3})+|\d+)$/.test(text)) return null;
  const count = Number(text.replaceAll(',', ''));
  return count <= MAX_COUNT ? count : null;
}

/** A date cell of an `as_of` column: an Excel serial, or a date as a state writes it. */
export function parseDateCell(value: XlsxValue | undefined): string | null {
  if (typeof value === 'number') return excelSerialDate(value);
  return parseStatedDate(cellText(value));
}

/**
 * The index of the header row: the first of the table's first HEADER_SEARCH_ROWS rows whose cells
 * hold every one of `columns`, with each column's position; null when none does.
 */
export function findHeader(
  rows: readonly (readonly XlsxValue[])[],
  columns: readonly string[],
): { row: number; positions: ReadonlyMap<string, number> } | null {
  const wanted = columns.map((column) => column.trim());
  for (let i = 0; i < Math.min(rows.length, HEADER_SEARCH_ROWS); i += 1) {
    const cells = (rows[i] ?? []).map(cellText);
    const positions = new Map<string, number>();
    for (const column of wanted) {
      const at = cells.indexOf(column);
      if (at >= 0) positions.set(column, at);
    }
    if (positions.size === new Set(wanted).size) {
      return { row: i, positions };
    }
  }
  return null;
}

/**
 * The newest link of a listing page that matches `pattern`, on the page's own host: newest by
 * the named groups `yyyy`, `mm` and `dd` (a missing group counts as 00), ties to the greater URL.
 */
export function newestLink(html: string, pageUrl: string, pattern: string): string | null {
  const host = new URL(pageUrl).host;
  const re = new RegExp(pattern);
  const $ = load(html);
  let best: { key: string; url: string } | null = null;
  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href');
    if (href === undefined || href === '') continue;
    let url: URL;
    try {
      url = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:' || url.host !== host) continue;
    url.hash = '';
    const groups = re.exec(url.href)?.groups;
    const year = groups?.['yyyy'];
    if (year === undefined) continue;
    const key = `${year}${(groups?.['mm'] ?? '').padStart(2, '0')}${(groups?.['dd'] ?? '').padStart(2, '0')}`;
    if (best === null || key > best.key || (key === best.key && url.href > best.url)) {
      best = { key, url: url.href };
    }
  }
  return best?.url ?? null;
}

/** A `template` source's URL for one month (`month` 1 to 12). */
export function fillTemplate(template: string, year: number, month: number): string {
  const name = MONTHS[month - 1] ?? '';
  return template
    .replaceAll('{yyyy}', pad(year, 4))
    .replaceAll('{mm}', pad(month, 2))
    .replaceAll('{m}', String(month))
    .replaceAll('{month}', name)
    .replaceAll('{Month}', name.charAt(0).toUpperCase() + name.slice(1))
    .replaceAll('{MONTH}', name.toUpperCase());
}

/** The run's month and the TEMPLATE_MONTHS_BACK months before it, newest first. */
function templateMonths(today: string): { year: number; month: number }[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return Array.from({ length: TEMPLATE_MONTHS_BACK + 1 }, (_, back) => {
    const index = year * 12 + (month - 1) - back;
    return { year: Math.floor(index / 12), month: (index % 12) + 1 };
  });
}

/** The largest delimited file read; a state's statistics file is far smaller. */
const MAX_DELIMITED_BYTES = 50_000_000;

/**
 * The rows of a delimited file. Blank lines at the end of the file (several states' exports end
 * with one) are dropped first; any other line of the wrong length is a format error.
 */
async function delimitedRows(body: Readable): Promise<XlsxValue[][]> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += bytes.byteLength;
    if (size > MAX_DELIMITED_BYTES) {
      throw new StateStatisticsFormatError('the delimited file is larger than the reader takes');
    }
    chunks.push(bytes);
  }
  const text = Buffer.concat(chunks)
    .toString('utf8')
    .replace(/(\r?\n)+$/, '\n');
  const rows: XlsxValue[][] = [];
  for await (const { record } of readDelimited(Readable.from([Buffer.from(text, 'utf8')]), {
    delimiter: ',',
    header: false,
    encoding: 'utf8',
  })) {
    rows.push([...record]);
  }
  return rows;
}

/** A file the reader cannot read as its `list_format` says. */
export class StateStatisticsFormatError extends Error {
  override readonly name = 'StateStatisticsFormatError';
}

/** The largest PDF read; a state's statistics report is far smaller. */
const MAX_PDF_BYTES = 50_000_000;
/** Text items whose baselines differ by at most this many points are one line of a PDF. */
const PDF_LINE_SLACK = 2;
/** Two text items of one line at most this many points apart are one cell. */
const PDF_CELL_GAP = 3;

type PdfItem = {
  readonly left: number;
  readonly right: number;
  readonly y: number;
  readonly text: string;
};

/**
 * The table of a PDF's text layer: each line of text, page after page, is a row; the line's text
 * items left to right are its cells, items nearly touching joined into one. Each cell keeps its
 * left and right edge (`spans`). Throws StateStatisticsFormatError for a file that is not a
 * readable PDF or that has no text layer.
 */
export async function pdfTable(bytes: Uint8Array): Promise<Table> {
  const rows: XlsxValue[][] = [];
  const spans: (readonly [number, number])[][] = [];
  const flush = (line: readonly PdfItem[]) => {
    const cells: PdfItem[] = [];
    for (const item of [...line].sort((a, b) => a.left - b.left)) {
      const last = cells[cells.length - 1];
      if (last !== undefined && item.left - last.right <= PDF_CELL_GAP) {
        cells[cells.length - 1] = {
          left: last.left,
          right: Math.max(last.right, item.right),
          y: last.y,
          text: `${last.text} ${item.text}`,
        };
      } else {
        cells.push(item);
      }
    }
    if (cells.length === 0) return;
    rows.push(cells.map((cell) => cell.text));
    spans.push(cells.map((cell) => [cell.left, cell.right] as const));
  };
  try {
    // The reader may take over the buffer it is given, so it gets a copy.
    const doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: PdfItem[] = [];
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const text = item.str.replace(/\s+/g, ' ').trim();
        // The item's matrix is untyped in the reader: its fifth and sixth entries are x and y.
        const x: unknown = item.transform[4];
        const y: unknown = item.transform[5];
        if (text === '' || typeof x !== 'number' || typeof y !== 'number') continue;
        // The reader types the point as any[]: its two entries are the displayed x and y.
        const point: unknown[] = viewport.convertToViewportPoint(x, y);
        const left = point[0];
        const top = point[1];
        if (typeof left !== 'number' || typeof top !== 'number') continue;
        items.push({ left, right: left + Math.max(0, item.width), y: top, text });
      }
      items.sort((a, b) => a.y - b.y || a.left - b.left);
      let line: PdfItem[] = [];
      for (const item of items) {
        const first = line[0];
        if (first !== undefined && item.y - first.y > PDF_LINE_SLACK) {
          flush(line);
          line = [];
        }
        line.push(item);
      }
      flush(line);
    }
  } catch {
    throw new StateStatisticsFormatError('the file is not a readable PDF');
  }
  if (rows.length === 0) {
    throw new StateStatisticsFormatError('the PDF has no text layer');
  }
  return { sheet: '', rows, spans };
}

/**
 * A PDF table's rows below `headerRow` with each cell moved to the header's column it lies under:
 * the column it overlaps most, else the one whose centre is nearest. Cells that land in one column
 * are joined with a space. Rows down to the header are kept as they are; a table without `spans`
 * is returned unchanged.
 */
export function alignToHeader(table: Table, headerRow: number): Table {
  const spans = table.spans;
  const header = spans?.[headerRow];
  if (spans === undefined || header === undefined || header.length === 0) return table;
  const column = ([left, right]: readonly [number, number]): number => {
    let best = 0;
    let bestOverlap = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    header.forEach(([headLeft, headRight], index) => {
      const overlap = Math.min(right, headRight) - Math.max(left, headLeft);
      const distance = Math.abs((left + right) / 2 - (headLeft + headRight) / 2);
      if (overlap > bestOverlap || (bestOverlap <= 0 && distance < bestDistance)) {
        best = index;
        bestOverlap = Math.max(overlap, bestOverlap);
        bestDistance = distance;
      }
    });
    return best;
  };
  const rows = table.rows.map((row, index) => {
    if (index <= headerRow) return row;
    const placed: XlsxValue[] = header.map(() => null);
    row.forEach((cell, at) => {
      const span = spans[index]?.[at];
      if (span === undefined) return;
      const target = column(span);
      const before = placed[target];
      placed[target] =
        before === null || before === undefined ? cell : `${cellText(before)} ${cellText(cell)}`;
    });
    return placed;
  });
  return { sheet: table.sheet, rows };
}

/** A whole body, refused past `max` bytes. */
async function bodyBytes(body: Readable, max: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += bytes.byteLength;
    if (size > max) {
      throw new StateStatisticsFormatError('the file is larger than the reader takes');
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

/** Every table of a file by its `list_format`; for a workbook only `sheets` when given. */
export async function readTables(
  body: Readable,
  format: StateStatisticsEntry['list_format'],
  sheets?: readonly string[],
): Promise<Table[]> {
  if (format === 'csv_file') {
    return [{ sheet: '', rows: await delimitedRows(body) }];
  }
  if (format === 'pdf_file') {
    return [await pdfTable(await bodyBytes(body, MAX_PDF_BYTES))];
  }
  if (format === 'zip_csv') {
    const file = await toTempFile(body, '.zip');
    try {
      const members = (await listZip(file.path)).filter((entry) =>
        entry.name.toLowerCase().endsWith('.csv'),
      );
      const member = members[0];
      if (member === undefined || members.length > 1) {
        throw new StateStatisticsFormatError(
          `the zip holds ${String(members.length)} CSV files, not one`,
        );
      }
      return [{ sheet: '', rows: await delimitedRows(await openZipEntry(file.path, member.name)) }];
    } finally {
      await file.remove();
    }
  }
  const tables = new Map<string, XlsxValue[][]>();
  for await (const row of readXlsxSheets(body, sheets === undefined ? {} : { sheets })) {
    const rows = tables.get(row.sheet) ?? [];
    rows.push([...row.values]);
    tables.set(row.sheet, rows);
  }
  return [...tables.entries()].map(([sheet, rows]) => ({ sheet, rows }));
}

/** A county name as compared: case, periods, apostrophes, spacing and a trailing "County" aside. */
export function countyNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[.'’]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/ (county|parish)$/, '');
}

/** What a level's labels are mapped against. */
export type DistrictLookup = {
  readonly state: string;
  readonly stateFips: string;
  readonly districts: ReadonlySet<string>;
  /** Stage 1's county names by `countyNameKey`; a name two counties share maps to null. */
  readonly countyNames: ReadonlyMap<string, string | null>;
};

/**
 * The part of each label that names its district: the level's `label_pattern` (first group, else
 * the match), or the label itself. For a district level without a pattern, labels written as one
 * shared prefix and a number (`Kansas Senate 1` ... `Kansas Senate 40`) give the number; when the
 * prefixes differ (named districts), the labels are left whole and map to nothing.
 */
export function districtCodes(
  level: RegistrationLevel,
  labels: readonly string[],
  labelPattern: string | undefined,
): ReadonlyMap<string, string | null> {
  const codes = new Map<string, string | null>();
  if (labelPattern !== undefined) {
    const re = new RegExp(labelPattern);
    for (const label of labels) {
      const m = re.exec(label);
      codes.set(label, m === null ? null : (m[1] ?? m[0]).trim());
    }
    return codes;
  }
  if (level === 'county') {
    for (const label of labels) codes.set(label, label);
    return codes;
  }
  const prefixes = new Set<string>();
  for (const label of labels) {
    const m = BARE_CODE.test(label) ? null : NUMBERED.exec(label);
    if (m !== null) prefixes.add(m[1] ?? '');
  }
  for (const label of labels) {
    if (BARE_CODE.test(label)) {
      codes.set(label, label);
      continue;
    }
    const m = NUMBERED.exec(label);
    codes.set(label, m !== null && prefixes.size === 1 ? (m[2] ?? null) : null);
  }
  return codes;
}

/** The stage 1 district key a level's code names, or null (A2 step 3). */
export function districtKey(
  level: RegistrationLevel,
  code: string,
  lookup: DistrictLookup,
): string | null {
  let key: string | null = null;
  if (level === 'county') {
    if (/^\d{3}$/.test(code)) {
      key = `tiger:county:${lookup.stateFips}${code}`;
    } else if (/^\d{5}$/.test(code)) {
      key = code.startsWith(lookup.stateFips) ? `tiger:county:${code}` : null;
    } else {
      key = lookup.countyNames.get(countyNameKey(code)) ?? null;
    }
  } else if (level === 'cd') {
    key = /^\d{1,2}$/.test(code) ? `tiger:cd:${lookup.stateFips}${code.padStart(2, '0')}` : null;
  } else {
    const geoid = mapperFor(lookup.state, lookup.stateFips)(
      level === 'sldu' ? 'upper' : 'lower',
      code,
    );
    key = geoid === null ? null : `tiger:${level}:${geoid}`;
  }
  return key !== null && lookup.districts.has(key) ? key : null;
}

type LevelRead = {
  readonly rows: StateStatisticsRow[];
  readonly unmapped: number;
  readonly skipped: number;
  readonly mismatch: string | null;
};

type ParsedRow = {
  readonly label: string;
  readonly registered: number;
  readonly active: number | null;
  readonly asOf: string;
  readonly parties: Readonly<Record<string, number>>;
};

function sameParties(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/**
 * One level of an entry over the file's tables: the header row is found, rows are kept by the
 * filter, labels are mapped, and rows of one district and date are combined by `aggregate`.
 */
export function readLevel(input: {
  entry: StateStatisticsEntry;
  level: StateStatisticsEntry['levels'][number];
  tables: readonly Table[];
  fileUrl: string;
  checkedAt: string;
  lookup: DistrictLookup;
}): LevelRead {
  const { entry, level, lookup } = input;
  const columns = [level.label_column, level.count_column];
  if (level.active_column !== null) columns.push(level.active_column);
  if (level.filter !== null) columns.push(level.filter.column);
  if (entry.as_of.kind === 'column') columns.push(entry.as_of.column);
  if (level.subtotal !== undefined) columns.push(level.subtotal.column);
  const sheet = level.sheet ?? entry.sheet;
  const named =
    sheet === null ? input.tables : input.tables.filter((table) => table.sheet === sheet);
  const candidates = entry.sheet_pick === 'last' ? [...named].reverse() : named;
  let located: { table: Table; row: number; positions: ReadonlyMap<string, number> } | null = null;
  for (const table of candidates) {
    const header = findHeader(table.rows, columns);
    if (header !== null) {
      located = { table: alignToHeader(table, header.row), ...header };
      break;
    }
  }
  const none = (mismatch: string): LevelRead => ({ rows: [], unmapped: 0, skipped: 0, mismatch });
  if (located === null) {
    return none(
      sheet === null
        ? `no sheet has a header naming ${columns.join(', ')}`
        : `sheet ${sheet} has no header naming ${columns.join(', ')}`,
    );
  }
  const found = located;
  const at = (column: string): number => found.positions.get(column.trim()) ?? -1;
  // The party columns are not needed to find the header: a party column the header does not name
  // leaves that party unread and the totals are still read.
  const headerCells = (found.table.rows[found.row] ?? []).map(cellText);
  const partyColumns = Object.entries(level.party_columns ?? {});
  const partyAt = new Map(
    partyColumns.map(([party, column]) => [party, headerCells.indexOf(column.trim())] as const),
  );

  let fixedAsOf: string | null = null;
  if (entry.as_of.kind === 'url_date') {
    const m = new RegExp(entry.as_of.pattern).exec(input.fileUrl);
    fixedAsOf = m === null ? null : parseStatedDate(m[1] ?? '');
    if (fixedAsOf === null) return none('the file URL states no date the as-of pattern reads');
  } else if (entry.as_of.kind === 'page_text') {
    const text = found.table.rows
      .slice(0, found.row)
      .map((row) =>
        row
          .map(cellText)
          .filter((cell) => cell !== '')
          .join(' '),
      )
      .join(' ');
    const m = new RegExp(entry.as_of.pattern).exec(text);
    fixedAsOf = m === null ? null : parseStatedDate(m[1] ?? '');
    if (fixedAsOf === null)
      return none('the text above the header states no date the pattern reads');
  }

  const parsed: ParsedRow[] = [];
  let skipped = 0;
  // With `subtotal`: the last label above, which the next subtotal row is read under.
  let carried = '';
  for (const row of found.table.rows.slice(found.row + 1)) {
    let label = cellText(row[at(level.label_column)]);
    if (level.subtotal !== undefined) {
      if (cellText(row[at(level.subtotal.column)]) !== level.subtotal.value) {
        // A part row: its label, where it has one, names the district the next subtotal closes.
        if (label !== '') carried = label;
        continue;
      }
      label = carried;
      carried = '';
      if (label === '') {
        skipped += 1;
        continue;
      }
    }
    if (label === '' || TOTAL_LABEL.test(label)) continue;
    if (level.filter !== null && cellText(row[at(level.filter.column)]) !== level.filter.value) {
      continue;
    }
    const registered = parseCount(row[at(level.count_column)]);
    const asOf =
      entry.as_of.kind === 'column' ? parseDateCell(row[at(entry.as_of.column)]) : fixedAsOf;
    if (registered === null || asOf === null) {
      skipped += 1;
      continue;
    }
    const active = level.active_column === null ? null : parseCount(row[at(level.active_column)]);
    // A party's count is kept only where the cell is a count no larger than the total.
    const parties: Record<string, number> = {};
    for (const [party, index] of partyAt) {
      const count = index < 0 ? null : parseCount(row[index]);
      if (count !== null && count <= registered) parties[party] = count;
    }
    parsed.push({ label, registered, active, asOf, parties });
  }

  const codes = districtCodes(
    level.level,
    [...new Set(parsed.map((row) => row.label))],
    level.label_pattern,
  );
  const unmapped = new Set<string>();
  const groups = new Map<string, { key: string; rows: ParsedRow[] }>();
  const order: string[] = [];
  parsed.forEach((row, index) => {
    const code = codes.get(row.label) ?? null;
    const key = code === null ? null : districtKey(level.level, code, lookup);
    if (key === null) {
      unmapped.add(row.label);
      return;
    }
    // Without `aggregate` every row stands alone; a second row of one district is the stage's
    // duplicate to count.
    const group = level.aggregate === undefined ? String(index) : `${key}|${row.asOf}`;
    const list = groups.get(group);
    if (list === undefined) {
      groups.set(group, { key, rows: [row] });
      order.push(group);
    } else {
      list.rows.push(row);
    }
  });

  const rows: StateStatisticsRow[] = [];
  for (const name of order) {
    const group = groups.get(name);
    const first = group?.rows[0];
    if (group === undefined || first === undefined) continue;
    let registered = first.registered;
    let active = first.active;
    let parties: Readonly<Record<string, number>> = first.parties;
    if (level.aggregate === 'sum') {
      registered = group.rows.reduce((sum, row) => sum + row.registered, 0);
      active = group.rows.every((row) => row.active !== null)
        ? group.rows.reduce((sum, row) => sum + (row.active ?? 0), 0)
        : null;
      if (registered > MAX_COUNT) {
        skipped += group.rows.length;
        continue;
      }
      // A party is summed only when every row of the group gives its count.
      const summed: Record<string, number> = {};
      for (const [party] of partyColumns) {
        if (group.rows.every((row) => row.parties[party] !== undefined)) {
          summed[party] = group.rows.reduce((sum, row) => sum + (row.parties[party] ?? 0), 0);
        }
      }
      parties = summed;
    } else if (level.aggregate === 'repeated') {
      if (
        group.rows.some((row) => row.registered !== first.registered || row.active !== first.active)
      ) {
        skipped += group.rows.length;
        continue;
      }
      // Party counts the rows do not all repeat are not read.
      if (group.rows.some((row) => !sameParties(row.parties, first.parties))) parties = {};
    }
    rows.push({
      level: level.level,
      label: first.label,
      districtKey: group.key,
      registered,
      active,
      ...(partyColumns.length > 0 ? { parties } : {}),
      asOf: first.asOf,
      sourceUrl: input.fileUrl,
      checkedAt: input.checkedAt,
    });
  }
  return { rows, unmapped: unmapped.size, skipped, mismatch: null };
}

/** The listing page's HTML and final URL, fetched once per entry. */
async function listingPage(
  ctx: RunContext,
  url: string,
  fetchClass: FetchClass,
): Promise<{ html: string; url: string } | { reason: string }> {
  const result = await ctx.fetcher.fetch({ url, class: fetchClass });
  if (result.kind !== 'ok') {
    return {
      reason: result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    };
  }
  if (!/^text\/html\b/i.test(result.contentType ?? '')) return { reason: 'not_html' };
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) return { reason: 'not_cached' };
  return { html: Buffer.from(bytes).toString('utf8'), url: result.finalUrl };
}

type FileFound = { readonly key: string; readonly url: string } | { readonly reason: string };

/** The stored copy of one of the entry's files, with the URL it came from. */
async function storedFile(
  ctx: RunContext,
  entry: StateStatisticsEntry,
  file: string,
  fallbackUrl: string,
): Promise<FileFound> {
  const record = await readEditionRecord(ctx, entry.id, STATE_STATISTICS_EDITION);
  const listed = record?.files.find((item) => item.name === file);
  if (listed === undefined) return { reason: 'not_fetched' };
  const key = bucketKeys.dataset(entry.id, STATE_STATISTICS_EDITION, file);
  if ((await ctx.bucket.head(key)) === null) return { reason: 'not_fetched' };
  return { key, url: listed.url ?? fallbackUrl };
}

/**
 * One file of an entry: with `fetch`, the URL its source names is requested (conditionally when
 * it is the stored file's URL) and stored; when that fails, and without `fetch`, the stored copy.
 */
async function entryFile(input: {
  ctx: RunContext;
  entry: StateStatisticsEntry;
  source: SourceEntry;
  file: string;
  linkPattern: string | undefined;
  fetch: boolean;
  listing: () => Promise<{ html: string; url: string } | { reason: string }>;
}): Promise<FileFound> {
  const { ctx, entry, source, file } = input;
  if (!input.fetch) return storedFile(ctx, entry, file, source.url);
  const record = await readEditionRecord(ctx, entry.id, STATE_STATISTICS_EDITION);
  const storedUrl = record?.files.find((item) => item.name === file)?.url ?? null;
  const fetchClass: FetchClass = source.fetch_class ?? 'adapter';
  const options = (url: string) => ({
    dataset: entry.id,
    edition: STATE_STATISTICS_EDITION,
    url,
    file,
    class: fetchClass,
    sourceUrl: source.url,
    unconditional: storedUrl !== url,
  });

  let reason = 'not_fetched';
  if (entry.source?.kind === 'template') {
    for (const { year, month } of templateMonths(ctx.today)) {
      const result = await ensureDatasetFile(
        ctx,
        options(fillTemplate(entry.source.template, year, month)),
      );
      if ('key' in result) {
        reason = '';
        break;
      }
      reason = 'needsSeed' in result ? 'needs_seed' : result.failed;
    }
  } else {
    let url: string | null = source.url;
    if (entry.source?.kind === 'listing') {
      const page = await input.listing();
      const pattern = input.linkPattern ?? entry.source.link_pattern;
      url = 'reason' in page ? null : newestLink(page.html, page.url, pattern);
      reason = 'reason' in page ? `listing_${page.reason}` : 'no_matching_link';
    }
    if (url !== null) {
      try {
        await requireDatasetFile(ctx, options(url));
        reason = '';
      } catch (error) {
        if (!(error instanceof DatasetUnavailableError)) throw error;
        reason = error.reason;
      }
    }
  }
  const stored = await storedFile(ctx, entry, file, source.url);
  if ('reason' in stored && reason !== '') return { reason };
  if (reason !== '')
    ctx.log.warn('registration.state_stats_previous_file', { entry: entry.id, reason });
  return stored;
}

const DistrictNameSchema = z.object({ source_key: z.string(), name: z.string() });

/** Stage 1's county names of the state, by `countyNameKey`; a shared name maps to null. */
async function stageCountyNames(
  ctx: RunContext,
  state: string,
): Promise<ReadonlyMap<string, string | null>> {
  const names = new Map<string, string | null>();
  for (const row of (await loadStageRows(
    ctx,
    's01-base',
    state,
    'districts',
    DistrictNameSchema,
  )) ?? []) {
    if (!row.source_key.startsWith('tiger:county:')) continue;
    const key = countyNameKey(row.name);
    names.set(key, names.has(key) ? null : row.source_key);
  }
  return names;
}

const runSources = new WeakMap<RunContext, Promise<readonly SourceEntry[]>>();

/** data/sources.yaml, read once per run. */
function runSourceRows(ctx: RunContext): Promise<readonly SourceEntry[]> {
  let rows = runSources.get(ctx);
  if (rows === undefined) {
    rows = loadSources();
    runSources.set(ctx, rows);
  }
  return rows;
}

/** What the reader is given in place of the register and stage 1 (tests). */
export type StateStatisticsDeps = {
  /** The entry's data/sources.yaml row; absent: read from the register. */
  readonly source?: SourceEntry;
  /** Stage 1's county names by `countyNameKey`; absent: read from the state's stage 1 output. */
  readonly countyNames?: ReadonlyMap<string, string | null>;
};

/** A result with no rows, for an entry that could not be read. */
function unread(mismatches: string[]): StateStatisticsResult {
  return { rows: [], unmapped: {}, datasets: {}, mismatches };
}

/**
 * Reads one entry of the register (PIPE-registration steps 1 and 3): its file or files, each
 * level by its configuration, labels mapped to stage 1's districts, the as-of date by its rule.
 * An entry whose file is unavailable or does not match its configuration gives no rows and says
 * why in `mismatches`; every unmapped label is counted per level.
 */
export async function readStateStatistics(
  ctx: RunContext,
  entry: StateStatisticsEntry,
  input: Parameters<StateStatisticsReader>[2],
  deps: StateStatisticsDeps = {},
): Promise<StateStatisticsResult> {
  const source =
    deps.source ?? (await runSourceRows(ctx)).find((row) => row.id === entry.id) ?? null;
  if (
    source === null ||
    source.adapter === 'none' ||
    source.forbidden ||
    source.link_only === true
  ) {
    ctx.log.warn('registration.state_stats_no_source', { entry: entry.id });
    return unread(['no readable data/sources.yaml row']);
  }

  const extension = EXTENSIONS[entry.list_format];
  const files = new Map<string, { linkPattern: string | undefined; levels: typeof entry.levels }>();
  for (const level of entry.levels) {
    const file =
      level.link_pattern === undefined ? `statistics.${extension}` : `${level.level}.${extension}`;
    const slot = files.get(file) ?? { linkPattern: level.link_pattern, levels: [] };
    files.set(file, { ...slot, levels: [...slot.levels, level] });
  }

  let page: Promise<{ html: string; url: string } | { reason: string }> | null = null;
  const listing = () => {
    if (entry.source?.kind !== 'listing') return Promise.resolve({ reason: 'no_listing' });
    page ??= listingPage(ctx, entry.source.page ?? source.url, source.fetch_class ?? 'adapter');
    return page;
  };

  const rows: StateStatisticsRow[] = [];
  const unmapped: Partial<Record<RegistrationLevel, number>> = {};
  const mismatches: string[] = [];
  let read = false;
  let countyNames = deps.countyNames ?? null;
  for (const [file, { linkPattern, levels }] of files) {
    const found = await entryFile({
      ctx,
      entry,
      source,
      file,
      linkPattern,
      fetch: input.fetch,
      listing,
    });
    if ('reason' in found) {
      mismatches.push(`${file}: unavailable (${found.reason})`);
      continue;
    }
    read = true;
    const named = levels.map((level) => level.sheet ?? entry.sheet);
    const sheets = named.every((name): name is string => name !== null) ? named : undefined;
    let tables: Table[];
    try {
      tables = await readTables(await openDatasetFile(ctx, found.key), entry.list_format, sheets);
    } catch (error) {
      mismatches.push(`${file}: not readable as ${entry.list_format} (${(error as Error).name})`);
      continue;
    }
    const record = await readEditionRecord(ctx, entry.id, STATE_STATISTICS_EDITION);
    const checkedAt = `${record?.confirmed_on ?? record?.downloaded_on ?? ctx.today}T00:00:00.000Z`;
    if (countyNames === null && levels.some((level) => level.level === 'county')) {
      countyNames = await stageCountyNames(ctx, entry.state);
    }
    const lookup: DistrictLookup = {
      state: entry.state,
      stateFips: input.stateFips,
      districts: input.districts,
      countyNames: countyNames ?? new Map(),
    };
    for (const level of levels) {
      const result = readLevel({ entry, level, tables, fileUrl: found.url, checkedAt, lookup });
      if (result.mismatch !== null) mismatches.push(`${level.level}: ${result.mismatch}`);
      appendAll(rows, result.rows);
      unmapped[level.level] = (unmapped[level.level] ?? 0) + result.unmapped;
      ctx.log.info('registration.state_stats_level', {
        entry: entry.id,
        level: level.level,
        rows: result.rows.length,
        unmapped: result.unmapped,
        skipped: result.skipped,
      });
    }
  }
  for (const mismatch of mismatches) {
    ctx.log.warn('registration.state_stats_mismatch', { entry: entry.id, mismatch });
  }
  return {
    rows,
    unmapped,
    datasets: read ? { [entry.id]: datasetEntry(ctx, entry.id, STATE_STATISTICS_EDITION) } : {},
    mismatches,
  };
}
