// The parse of a configured table adapter: one HTML table, CSV file or XLSX workbook to allow-listed
// rows (PIPE-filings, D-084). The table is found by its header, compared heading by heading with the
// configuration's on every parse; a list whose header changed gives no row (every row an error).
// Only the cells of mapped columns are read, by the header's own names, never by a guessed position.
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow, CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { decodeHtml, decodeText } from '../../../crawlers/text-decode.ts';
import { XlsxFormatError } from '../../../lib/xlsx.ts';
import { readSheetsSync } from '../../../lib/xlsx-sync.ts';
import { filingKey } from '../../filing-key.ts';
import { joinNameColumns, nameParts } from '../../name-parts.ts';
import { filingParty } from '../../status-map.ts';
import type { ParseContext, ParseResult, ParsedFiling } from '../../types.ts';
import { TABLE_FIELDS, foldHeading } from './config.ts';
import type { TableAdapterConfig, TableField } from './config.ts';
import { districtLabelOf, resolveTableOffice } from './contest.ts';

/** How far down a workbook sheet its header row is looked for (a title row may come first). */
const XLSX_HEADER_ROWS = 20;

/** The data rows of the table whose header is the configuration's; or how many rows the body seemed to hold when none is. */
type Grid =
  | { readonly found: true; readonly rows: readonly (readonly (string | null)[])[] }
  | { readonly found: false; readonly rows: number };

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/gu, ' ').trim();
}

/** True when the row's headings are the configuration's, in order. */
function isHeader(cells: readonly (string | null)[], header: readonly string[]): boolean {
  return (
    cells.length === header.length &&
    cells.every((cell, index) => foldHeading(clean(cell)) === header[index])
  );
}

/** The first `table` whose first row is the header; its other rows. */
function htmlGrid(raw: Uint8Array, header: readonly string[]): Grid {
  const $ = load(decodeHtml(raw, null));
  $('br').replaceWith(' ');
  const tables = $('table').toArray();
  for (const table of tables) {
    const rows = $(table)
      .find('tr')
      .toArray()
      .filter((tr) => $(tr).closest('table').get(0) === table)
      .map((tr) =>
        $(tr)
          .children('th,td')
          .toArray()
          .map((cell) => clean($(cell).text())),
      );
    const first = rows.findIndex((cells) => cells.length > 0);
    if (first !== -1 && isHeader(rows[first] ?? [], header)) {
      return { found: true, rows: rows.slice(first + 1) };
    }
  }
  return { found: false, rows: Math.max(1, $('tr').length - 1) };
}

/**
 * Known empty-export response returned by VoterFocus county CSV export endpoints when zero
 * candidates have filed yet for the election cycle (e.g. Citrus and Lee County 2028 lists).
 */
const VOTERFOCUS_EMPTY_EXPORT =
  /^<script\b[^>]*>\s*alert\(\s*['"]No records found to export!['"]\s*\)\s*;?\s*<\/script>\s*$/iu;

/** The CSV's records after its first, when its first is the header. */
function csvGrid(
  raw: Uint8Array,
  header: readonly string[],
): Grid | { readonly found: true; readonly rows: readonly []; readonly listedEmpty: true } {
  const text = decodeText(raw, null);
  if (VOTERFOCUS_EMPTY_EXPORT.test(text.trim())) {
    return { found: true, rows: [], listedEmpty: true };
  }
  if (text.trimStart().startsWith('<')) {
    return { found: false, rows: 1 };
  }
  let records: string[][];
  try {
    records = parseCsv(text, { bom: true, relax_column_count: true, skip_empty_lines: true });
  } catch {
    // The parser's message can quote a field of the list, so it is not passed on.
    return { found: false, rows: 1 };
  }
  const [first, ...data] = records;
  if (first === undefined || !isHeader(first, header)) {
    return { found: false, rows: Math.max(1, data.length) };
  }
  return { found: true, rows: data };
}

/** The first sheet with the header in its first rows; the rows below it. */
function xlsxGrid(raw: Uint8Array, header: readonly string[]): Grid {
  let sheets: ReturnType<typeof readSheetsSync>;
  try {
    sheets = readSheetsSync(raw);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      return { found: false, rows: 1 };
    }
    throw error;
  }
  for (const sheet of sheets) {
    const at = sheet.rows.slice(0, XLSX_HEADER_ROWS).findIndex((cells) => isHeader(cells, header));
    if (at !== -1) {
      return { found: true, rows: sheet.rows.slice(at + 1) };
    }
  }
  return { found: false, rows: Math.max(1, (sheets[0]?.rows.length ?? 1) - 1) };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isoOf(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The first day of Excel's serial dates (serial 1 is 1900-01-01 in its leap-year-1900 count). */
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

/**
 * A date cell as `YYYY-MM-DD`: `YYYY-MM-DD` (a time after it allowed), `M/D/YYYY` (the US order;
 * a time after it allowed), or in a workbook a date serial; null for anything else.
 */
export function tableDate(value: string, format: TableAdapterConfig['format']): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u.exec(value);
  if (iso !== null) {
    return isoOf(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: .*)?$/u.exec(value);
  if (us !== null) {
    return isoOf(Number(us[3]), Number(us[1]), Number(us[2]));
  }
  if (format === 'xlsx' && /^\d{5}(?:\.\d+)?$/u.test(value)) {
    const date = new Date(EXCEL_EPOCH + Math.floor(Number(value)) * 86_400_000);
    return date.toISOString().slice(0, 10);
  }
  return null;
}

/** The election kind: the placed office's one kind of election on the date, else the configured kind. */
function electionKindOf(
  config: TableAdapterConfig,
  officeHint: string | null,
  date: string,
  parse: ParseContext,
): ElectionKind {
  if (officeHint !== null) {
    const kinds = new Set(
      parse.elections
        .filter((election) => election.officeSlug === officeHint && election.date === date)
        .map((election) => election.kind),
    );
    const [only] = kinds;
    if (kinds.size === 1 && only !== undefined) {
      return only;
    }
  }
  return config.election.kind;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The header's index of each mapped field. */
function columnIndexes(config: TableAdapterConfig): ReadonlyMap<TableField, number> {
  const folded = config.header.map(foldHeading);
  const indexes = new Map<TableField, number>();
  for (const field of TABLE_FIELDS) {
    const column = config.columns[field];
    if (column !== undefined) {
      indexes.set(field, folded.indexOf(foldHeading(column)));
    }
  }
  return indexes;
}

/** The configured status map keyed by the folded label. */
function statusMapOf(config: TableAdapterConfig): ReadonlyMap<string, CandidacyStatusFromFiling> {
  return new Map(
    Object.entries(config.status_map).map(([label, status]) => [foldHeading(label), status]),
  );
}

/** Pure: the bytes of the list to allow-listed rows, by the configuration. */
export function parseTable(
  config: TableAdapterConfig,
  raw: Uint8Array,
  parse: ParseContext,
): ParseResult {
  const header = config.header.map(foldHeading);
  const grid =
    config.format === 'html'
      ? htmlGrid(raw, header)
      : config.format === 'csv'
        ? csvGrid(raw, header)
        : xlsxGrid(raw, header);
  if (!grid.found) {
    return { rows: [], errors: grid.rows, partyLabels: [], statusLabels: [] };
  }
  if ('listedEmpty' in grid && grid.listedEmpty) {
    return {
      rows: [],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
      listedEmpty: true,
    };
  }
  const indexes = columnIndexes(config);
  const statusMap = statusMapOf(config);
  const sourceUrl = config.url ?? config.page ?? '';
  const partyLabels = new Set<string>();
  const statusLabels = new Set<string>();
  const seen = new Map<string, string>();
  const rows: ParsedFiling[] = [];
  let errors = 0;
  for (const record of grid.rows) {
    // Only the mapped columns' cells are read.
    const read = new Map<TableField, string>();
    for (const [field, index] of indexes) {
      read.set(field, clean(record[index]));
    }
    const value = (field: TableField): string => read.get(field) ?? '';
    if ([...read.values()].every((cell) => cell === '')) {
      continue;
    }
    // A header repeated inside the table.
    if ([...indexes].every(([, index]) => foldHeading(clean(record[index])) === header[index])) {
      continue;
    }
    const exactWidth = config.format !== 'xlsx';
    if (exactWidth ? record.length !== header.length : record.length > header.length) {
      errors += 1;
      continue;
    }
    const party = value('party');
    if (party !== '') {
      partyLabels.add(party);
    }
    let status: CandidacyStatusFromFiling | null = config.presence_status;
    if (indexes.has('status')) {
      const label = value('status');
      if (label !== '') {
        statusLabels.add(label);
        // A label the map lacks is never defaulted: the row is an error and the fixture test notices it.
        status = statusMap.get(foldHeading(label)) ?? null;
      }
    }
    const name = indexes.has('name')
      ? value('name')
      : (joinNameColumns({
          first: value('first_name'),
          middle: value('middle_name'),
          last: value('last_name'),
          suffix: value('suffix'),
        }) ?? '');
    const office = value('office');
    const electionDate =
      config.election.from === 'fixed'
        ? config.election.date
        : tableDate(value('election_date'), config.format);
    if (name === '' || office === '' || status === null || electionDate === null) {
      errors += 1;
      continue;
    }
    const district = value('district');
    const jurisdiction = value('jurisdiction');
    const filedOn = value('filed_on');
    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, indexes.has('name') ? config.name_format : 'last_first'),
      office_text: office,
      district_text: indexes.has('district')
        ? district === ''
          ? null
          : district
        : districtLabelOf(config.contest_rules, office),
      jurisdiction_text: jurisdiction === '' ? null : jurisdiction,
      party: filingParty(party === '' ? null : party),
      filed_on: filedOn === '' ? null : tableDate(filedOn, config.format),
      status,
      election_date: electionDate,
      source_url: sourceUrl,
    };
    const key = filingKey({
      state: config.state,
      source: config.source,
      electionDate,
      officeText: office,
      rawName: name,
    });
    const plain = JSON.stringify(row);
    const before = seen.get(key);
    if (before !== undefined) {
      // The same filing listed twice is one row; two different rows under one key are an error.
      if (before !== plain) {
        errors += 1;
      }
      continue;
    }
    seen.set(key, plain);
    const officeHint = resolveTableOffice(config, row, parse);
    rows.push({
      row,
      electionKind: electionKindOf(config, officeHint, electionDate, parse),
      officeHint,
      facts: [],
    });
  }
  return {
    rows,
    errors,
    partyLabels: [...partyLabels].sort(byteOrder),
    statusLabels: [...statusLabels].sort(byteOrder),
  };
}
