// Alabama's results (`al-sos-results`, PIPE-results-state): the Secretary of State's election data
// page lists each election's precinct-level results as one zip of per-county legacy binary
// workbooks (.xls), each a sheet `Precinct Results` with a row per contest and choice (`Contest
// Title`, `Party`, `Candidate`) and a column per precinct, absentee and provisional count: every
// contest on the county's ballot, the county's own offices (commission, board of education, probate
// judge, sheriff) among them. The dates are the headings of the Secretary's election information
// page of each year (`General Election - November 5, 2024`). No installed library reads the binary
// workbook format, so this module carries a small reader of the compound file and its BIFF8 cell
// records (shared and inline strings, numbers, RK and MULRK values, formula results).
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import { downloadExport } from './store.ts';
import { ContestAccumulator, decodeText, fetchPage, sortTallies, withZip } from './read.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, ResultsSourceId, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID: string = 'al-sos-results';
export const SOURCE_IDS = [SOURCE_ID] as const;

/** One cell value of a sheet: text, a number, or nothing. */
export type BiffCell = string | number | null;

/** A sheet's cells by row, then column; rows and columns the file does not write are empty. */
export type BiffSheet = { readonly name: string; readonly rows: readonly (readonly BiffCell[])[] };

const CFB_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const FREE = 0xffffffff;
const END_OF_CHAIN = 0xfffffffe;
const MAX_SECTORS = 1_000_000;

function fail(message: string): never {
  throw new ResultsFormatError(SOURCE_ID, message);
}

/** The bytes of the compound file's stream named `Workbook` (or `Book`). */
export function workbookStream(raw: Uint8Array): Uint8Array {
  if (raw.length < 512 || CFB_SIGNATURE.some((b, i) => raw[i] !== b)) {
    fail('the workbook is not a compound file');
  }
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const sectorSize = 1 << view.getUint16(0x1e, true);
  const miniSectorSize = 1 << view.getUint16(0x20, true);
  if (sectorSize !== 512 && sectorSize !== 4096)
    fail('the compound file has an unknown sector size');
  const firstDirSector = view.getUint32(0x30, true);
  const miniCutoff = view.getUint32(0x38, true);
  const firstMiniFat = view.getUint32(0x3c, true);
  const firstDifat = view.getUint32(0x44, true);
  const difatCount = view.getUint32(0x48, true);
  const sectorAt = (n: number): number => {
    const at = (n + 1) * sectorSize;
    if (at + sectorSize > raw.length) fail('the compound file is truncated');
    return at;
  };
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i += 1) {
    const s = view.getUint32(0x4c + i * 4, true);
    if (s !== FREE) fatSectors.push(s);
  }
  let difat = firstDifat;
  for (let n = 0; n < difatCount && difat !== END_OF_CHAIN && difat !== FREE; n += 1) {
    const at = sectorAt(difat);
    const per = sectorSize / 4 - 1;
    for (let i = 0; i < per; i += 1) {
      const s = view.getUint32(at + i * 4, true);
      if (s !== FREE) fatSectors.push(s);
    }
    difat = view.getUint32(at + per * 4, true);
  }
  const fat: number[] = [];
  for (const s of fatSectors) {
    const at = sectorAt(s);
    for (let i = 0; i < sectorSize / 4; i += 1) fat.push(view.getUint32(at + i * 4, true));
  }
  const chain = (start: number, table: readonly number[]): number[] => {
    const out: number[] = [];
    for (let s = start; s !== END_OF_CHAIN;) {
      if (s === FREE || s >= table.length || out.length > MAX_SECTORS) {
        fail('the compound file has a broken sector chain');
      }
      out.push(s);
      s = table[s] ?? FREE;
    }
    return out;
  };
  const readChain = (start: number): Uint8Array => {
    const sectors = chain(start, fat);
    const out = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((s, i) => {
      out.set(raw.subarray(sectorAt(s), sectorAt(s) + sectorSize), i * sectorSize);
    });
    return out;
  };
  const dir = readChain(firstDirSector);
  const dirView = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  type Entry = { name: string; type: number; start: number; size: number };
  const entries: Entry[] = [];
  for (let at = 0; at + 128 <= dir.length; at += 128) {
    const nameLength = dirView.getUint16(at + 0x40, true);
    const name = new TextDecoder('utf-16le').decode(
      dir.subarray(at, at + Math.max(0, nameLength - 2)),
    );
    entries.push({
      name,
      type: dir[at + 0x42] ?? 0,
      start: dirView.getUint32(at + 0x74, true),
      size: dirView.getUint32(at + 0x78, true),
    });
  }
  const root = entries.find((e) => e.type === 5);
  const book = entries.find((e) => e.type === 2 && (e.name === 'Workbook' || e.name === 'Book'));
  if (root === undefined || book === undefined) fail('the compound file holds no workbook');
  if (book.size >= miniCutoff) return readChain(book.start).subarray(0, book.size);
  const miniStream = readChain(root.start);
  const miniFat: number[] = [];
  if (firstMiniFat !== END_OF_CHAIN) {
    const bytes = readChain(firstMiniFat);
    const mv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i + 4 <= bytes.length; i += 4) miniFat.push(mv.getUint32(i, true));
  }
  const sectors = chain(book.start, miniFat);
  const out = new Uint8Array(sectors.length * miniSectorSize);
  sectors.forEach((s, i) => {
    const at = s * miniSectorSize;
    if (at + miniSectorSize > miniStream.length) fail('the compound file is truncated');
    out.set(miniStream.subarray(at, at + miniSectorSize), i * miniSectorSize);
  });
  return out.subarray(0, book.size);
}

const BOF = 0x0809;
const EOF = 0x000a;
const CONTINUE = 0x003c;
const SST = 0x00fc;
const BOUNDSHEET = 0x0085;
const LABELSST = 0x00fd;
const LABEL = 0x0204;
const NUMBER = 0x0203;
const RK = 0x027e;
const MULRK = 0x00bd;
const FORMULA = 0x0006;
const STRING = 0x0207;
const BIFF8 = 0x0600;
const WORKSHEET = 0x0010;

/** An RK value: a 30-bit integer or the top of a double, either one optionally divided by 100. */
function rkValue(rk: number): number {
  let value: number;
  if ((rk & 0x02) !== 0) {
    value = rk >> 2;
  } else {
    const bytes = new DataView(new ArrayBuffer(8));
    bytes.setUint32(4, rk & 0xfffffffc, true);
    value = bytes.getFloat64(0, true);
  }
  return (rk & 0x01) !== 0 ? value / 100 : value;
}

/** Reads a unicode string whose characters may run on across CONTINUE record boundaries. */
function readString(
  data: Uint8Array,
  start: number,
  boundaries: readonly number[],
  lengthBytes: 1 | 2,
): { value: string; end: number } {
  let pos = start;
  if (pos + lengthBytes + 1 > data.length) fail('a string record is truncated');
  const count =
    lengthBytes === 2 ? (data[pos] ?? 0) | ((data[pos + 1] ?? 0) << 8) : (data[pos] ?? 0);
  pos += lengthBytes;
  const flags = data[pos] ?? 0;
  pos += 1;
  let wide = (flags & 0x01) !== 0;
  let runs = 0;
  let extra = 0;
  if ((flags & 0x08) !== 0) {
    runs = (data[pos] ?? 0) | ((data[pos + 1] ?? 0) << 8);
    pos += 2;
  }
  if ((flags & 0x04) !== 0) {
    extra = new DataView(data.buffer, data.byteOffset + pos, 4).getInt32(0, true);
    pos += 4;
  }
  let value = '';
  let remaining = count;
  while (remaining > 0) {
    const next = boundaries.find((b) => b > pos) ?? data.length;
    const room = wide ? Math.floor((next - pos) / 2) : next - pos;
    const take = Math.min(remaining, room);
    if (take <= 0 && next >= data.length) fail('a string record is truncated');
    const bytes = data.subarray(pos, pos + take * (wide ? 2 : 1));
    value += new TextDecoder(wide ? 'utf-16le' : 'latin1').decode(bytes);
    pos += take * (wide ? 2 : 1);
    remaining -= take;
    if (remaining > 0) {
      // A CONTINUE record restarts the characters with one byte that says their width.
      wide = ((data[pos] ?? 0) & 0x01) !== 0;
      pos += 1;
    }
  }
  return { value, end: pos + runs * 4 + extra };
}

/** The shared strings of an SST record and its CONTINUE records. */
function sharedStrings(parts: readonly Uint8Array[]): string[] {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const data = new Uint8Array(total);
  const boundaries: number[] = [];
  let at = 0;
  for (const part of parts) {
    if (at > 0) boundaries.push(at);
    data.set(part, at);
    at += part.length;
  }
  if (data.length < 8) fail('the shared string table is truncated');
  const unique = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(4, true);
  const out: string[] = [];
  let pos = 8;
  for (let i = 0; i < unique && pos < data.length; i += 1) {
    const { value, end } = readString(data, pos, boundaries, 2);
    out.push(value);
    pos = end;
  }
  return out;
}

/** Every worksheet of a BIFF8 workbook (an .xls file), with its cells' text and numbers. */
export function readBiffWorkbook(raw: Uint8Array): readonly BiffSheet[] {
  const stream = workbookStream(raw);
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const records: { type: number; data: Uint8Array }[] = [];
  for (let pos = 0; pos + 4 <= stream.length;) {
    const type = view.getUint16(pos, true);
    const length = view.getUint16(pos + 2, true);
    if (pos + 4 + length > stream.length) fail('a workbook record is truncated');
    records.push({ type, data: stream.subarray(pos + 4, pos + 4 + length) });
    pos += 4 + length;
  }
  const first = records[0];
  if (
    first?.type !== BOF ||
    first.data.length < 2 ||
    (first.data[0] ?? 0) + ((first.data[1] ?? 0) << 8) !== BIFF8
  ) {
    fail('the workbook is not a BIFF8 workbook');
  }
  let strings: string[] = [];
  const names: string[] = [];
  const sheets: BiffSheet[] = [];
  let current: (BiffCell[] | undefined)[] | null = null;
  let sheetDepth = 0;
  let pendingString: { row: number; col: number } | null = null;
  const set = (row: number, col: number, value: BiffCell): void => {
    if (current === null || sheetDepth !== 1) return;
    const cells = current[row] ?? [];
    cells[col] = value;
    current[row] = cells;
  };
  for (let i = 0; i < records.length; i += 1) {
    const { type, data } = records[i] as { type: number; data: Uint8Array };
    const d = new DataView(data.buffer, data.byteOffset, data.byteLength);
    switch (type) {
      case BOF:
        if (current !== null) {
          sheetDepth += 1;
        } else if (data.length >= 4 && d.getUint16(2, true) === WORKSHEET) {
          current = [];
          sheetDepth = 1;
        }
        break;
      case EOF:
        if (current !== null) {
          sheetDepth -= 1;
          if (sheetDepth <= 0) {
            const rows: BiffCell[][] = [];
            for (let r = 0; r < current.length; r += 1) {
              const cells = current[r] ?? [];
              rows.push(Array.from({ length: cells.length }, (_, c) => cells[c] ?? null));
            }
            sheets.push({ name: names[sheets.length] ?? '', rows });
            current = null;
            sheetDepth = 0;
          }
        }
        break;
      case BOUNDSHEET: {
        if (data.length < 8) fail('a sheet record is truncated');
        names.push(readString(data, 6, [], 1).value);
        break;
      }
      case SST: {
        const parts = [data];
        while (records[i + 1]?.type === CONTINUE) {
          parts.push((records[i + 1] as { data: Uint8Array }).data);
          i += 1;
        }
        strings = sharedStrings(parts);
        break;
      }
      case LABELSST: {
        if (data.length < 10) fail('a cell record is truncated');
        const index = d.getUint32(6, true);
        const value = strings[index];
        if (value === undefined) fail('a cell names a shared string that does not exist');
        set(d.getUint16(0, true), d.getUint16(2, true), value);
        break;
      }
      case LABEL:
        if (data.length < 9) fail('a cell record is truncated');
        set(d.getUint16(0, true), d.getUint16(2, true), readString(data, 6, [], 2).value);
        break;
      case NUMBER:
        if (data.length < 14) fail('a cell record is truncated');
        set(d.getUint16(0, true), d.getUint16(2, true), d.getFloat64(6, true));
        break;
      case RK:
        if (data.length < 10) fail('a cell record is truncated');
        set(d.getUint16(0, true), d.getUint16(2, true), rkValue(d.getUint32(6, true)));
        break;
      case MULRK: {
        if (data.length < 6) fail('a cell record is truncated');
        const row = d.getUint16(0, true);
        const firstCol = d.getUint16(2, true);
        const count = (data.length - 6) / 6;
        for (let k = 0; k < count; k += 1) {
          set(row, firstCol + k, rkValue(d.getUint32(4 + k * 6 + 2, true)));
        }
        break;
      }
      case FORMULA: {
        if (data.length < 14) fail('a cell record is truncated');
        const row = d.getUint16(0, true);
        const col = d.getUint16(2, true);
        if (d.getUint16(12, true) !== 0xffff) {
          set(row, col, d.getFloat64(6, true));
        } else if (data[6] === 0) {
          // The formula's text result is the STRING record that follows.
          pendingString = { row, col };
        }
        break;
      }
      case STRING:
        if (pendingString !== null) {
          set(pendingString.row, pendingString.col, readString(data, 0, [], 2).value);
          pendingString = null;
        }
        break;
      default:
        break;
    }
  }
  return sheets;
}

export const AL_DATA_URL = 'https://www.sos.alabama.gov/alabama-votes/voter/election-data';
const HOST = 'https://www.sos.alabama.gov';
const YEAR_URL = 'https://www.sos.alabama.gov/alabama-votes/voter/election-information/';
/** The oldest election year read (D-1016). */
const HISTORY_FROM_YEAR = 2018;

/** A precinct-level results zip of the data page: `General Election Results - Precinct Level`. */
export type AlZip = { readonly year: number; readonly name: string; readonly url: string };

/** The data page's precinct-level zips, each with its year and the election's name. */
export function alZips(html: string): readonly AlZip[] {
  const $ = load(html);
  const out: AlZip[] = [];
  $('tr').each((_, tr) => {
    const year = Number($(tr).find('td.views-field-field-year').text().trim());
    const title = $(tr).find('td.views-field-title').text().replace(/\s+/gu, ' ').trim();
    const href = $(tr).find('td.views-field-field-upload a[href]').attr('href') ?? '';
    const name = /^(?<name>.+?) Results - Precinct Level$/u.exec(title)?.groups?.['name'];
    if (!Number.isInteger(year) || name === undefined || !/\.zip$/iu.test(href)) return;
    out.push({ year, name, url: href.startsWith('/') ? `${HOST}${href}` : href });
  });
  return out;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** An election's name as the two pages are matched: lower case, without the word `Election`. */
function electionKey(name: string): string {
  return name
    .replace(/\belection\b/giu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLowerCase();
}

/** The elections an election information page heads with their dates: `Primary Runoff - July 14, 2020`. */
export function alYearDates(html: string): ReadonlyMap<string, string> {
  const $ = load(html);
  const out = new Map<string, string>();
  $('h3').each((_, h) => {
    const text = $(h).text().replace(/\s+/gu, ' ').trim();
    const match = /^(?<name>.+?) [-–] (?<m>[A-Z][a-z]+) (?<d>\d{1,2}), (?<y>\d{4})$/u.exec(text);
    const month = MONTHS.indexOf(match?.groups?.['m'] ?? '');
    if (match === null || month < 0) return;
    const date = `${match.groups?.['y'] ?? ''}-${String(month + 1).padStart(2, '0')}-${(match.groups?.['d'] ?? '').padStart(2, '0')}`;
    out.set(electionKey(match.groups?.['name'] ?? ''), date);
  });
  return out;
}

/** The turnout summary rows preserved for local electorate extraction rather than emitted as contests. */
const TURNOUT_SUMMARY_ROW = /^(?:REGISTERED VOTERS|BALLOTS CAST)\b/iu;
/** The titles that are no contest: registration and turnout counts and the straight-party line. */
const NOT_A_CONTEST = /^(?:REGISTERED VOTERS|BALLOTS CAST|STRAIGHT PARTY)\b/iu;
/** A ballot question's choices: `Yes`, `No - Local Amendment No. 1`, `For Proposed Taxation`. */
const QUESTION_CHOICE = /^(?:yes|no|for|against)\b/iu;
/** Federal, statewide, and multi-county legislative/judicial titles excluded from single-county electorate sums. */
const AL_NON_LOCAL_ELECTORATE_TITLE =
  /\b(?:president|united states senat|u\.?\s*s\.?\s*senat|united states representative|u\.?\s*s\.?\s*representative|congressional|governor|lieutenant governor|attorney general|secretary of state|state treasurer|state auditor|commissioner of agriculture|public service commission|supreme court|court of civil appeals|court of criminal appeals|state board of education|state senat|state representative|house of representatives|circuit court|district attorney|constitutional amendment|statewide amendment|local amendment)\b/iu;

/** Preserved registered-voter and ballot counts for one local contest in an Alabama county workbook. */
export type AlContestElectorate = {
  readonly county: string;
  readonly contestName: string;
  /** Sum of `REGISTERED VOTERS` over precincts with cells in this contest; null when county reports 0. */
  readonly registeredVoters: number | null;
  /** Sum of `BALLOTS CAST` over precincts with cells in this contest (present across all 67 counties). */
  readonly ballotsCast: number;
  readonly countyRegistered: number | null;
  readonly countyBallotsCast: number;
  readonly precinctCount: number;
  readonly totalPrecincts: number;
  readonly isSubCounty: boolean;
  readonly basis: 'at_most';
};

/** Preserved `REGISTERED VOTERS` and `BALLOTS CAST` turnout rows plus local contest counts for one AL county. */
export type AlCountyElectorateSummary = {
  readonly county: string;
  readonly hasRegisteredRow: boolean;
  readonly hasBallotsCastRow: boolean;
  readonly registeredByColumn: ReadonlyMap<number, number>;
  readonly ballotsCastByColumn: ReadonlyMap<number, number>;
  readonly countyRegistered: number | null;
  readonly countyBallotsCast: number;
  readonly contests: readonly AlContestElectorate[];
};

function text(cell: BiffCell | undefined): string {
  return typeof cell === 'string' ? cell.replace(/\s+/gu, ' ').trim() : '';
}

type Part = {
  readonly title: string;
  readonly party: string;
  readonly county: string;
  readonly contest: ContestAccumulator;
};

/** The county of a workbook's name: `2024-General-Autauga.xls`, `2026_GENERAL_ELECTION-ST._CLAIR.xlsx`. */
function countyOf(entry: string): string {
  const base = entry.slice(entry.lastIndexOf('/') + 1).replace(/\.xlsx?$/iu, '');
  return base
    .slice(base.lastIndexOf('-') + 1)
    .replaceAll('_', ' ')
    .trim();
}

function isResultsHeader(header: readonly BiffCell[]): boolean {
  return (
    text(header[0]).toLowerCase() === 'contest title' &&
    text(header[1]).toLowerCase() === 'party' &&
    text(header[2]).toLowerCase() === 'candidate'
  );
}

function parseAlVoteCell(cell: BiffCell | undefined): number {
  if (cell === null || cell === undefined) return 0;
  if (typeof cell === 'number') {
    if (!Number.isInteger(cell) || cell < 0) {
      fail('a count of a county workbook is not a count');
    }
    return cell;
  }
  const trimmed = cell.trim().replaceAll(',', '');
  if (trimmed === '' || trimmed === '-') return 0;
  if (!/^\d{1,12}$/u.test(trimmed)) {
    fail('a count of a county workbook is not a count');
  }
  return Number(trimmed);
}

function readAlCountyRows(entry: string, raw: Uint8Array): readonly (readonly BiffCell[])[] {
  let rows: readonly (readonly BiffCell[])[];
  if (/\.xlsx$/iu.test(entry) || (raw[0] === 0x50 && raw[1] === 0x4b)) {
    try {
      rows = readFirstSheetSync(raw);
    } catch {
      fail('a county xlsx workbook cannot be read');
    }
  } else {
    const sheets = readBiffWorkbook(raw);
    const chosen = sheets.find((s) => isResultsHeader(s.rows[0] ?? [])) ?? sheets[0];
    rows = chosen?.rows ?? [];
  }
  const header = rows[0] ?? [];
  if (!isResultsHeader(header)) {
    fail('a county workbook has a layout the reader does not know');
  }
  return rows;
}

function cellHasContestData(cell: BiffCell | undefined): boolean {
  if (cell === null || cell === undefined) return false;
  if (typeof cell === 'number') return true;
  const trimmed = cell.trim();
  return trimmed !== '' && trimmed !== '-';
}

/**
 * Preserves the `REGISTERED VOTERS` and `BALLOTS CAST` rows of one Alabama county workbook
 * (which `alCountyParts` excludes from candidate tallies) and computes upper-bound (`at_most`)
 * electorate counts for county-scoped local contests (county commission, county board of
 * education, and other county/local districts) by summing over every precinct column where the
 * contest has a cell. Counties reporting all zeros for `REGISTERED VOTERS` emit `null` for
 * `registeredVoters` while still preserving `ballotsCast`. Statewide and legislative contests
 * are never emitted here so zero-reporting counties cannot corrupt cross-county sums.
 */
export function alCountyElectorate(entry: string, raw: Uint8Array): AlCountyElectorateSummary {
  const rows = readAlCountyRows(entry, raw);
  const header = rows[0] ?? [];
  const county = countyOf(entry);

  const precinctCols: number[] = [];
  for (let col = 3; col < header.length; col += 1) {
    if (text(header[col]) !== '') {
      precinctCols.push(col);
    }
  }

  let hasRegisteredRow = false;
  let hasBallotsCastRow = false;
  const registeredByColumn = new Map<number, number>();
  const ballotsCastByColumn = new Map<number, number>();
  const contestColumns = new Map<string, Set<number>>();
  const contestChoices = new Map<string, string[]>();

  for (const row of rows.slice(1)) {
    const title = text(row[0]);
    if (title === '' && row.every((c) => c === null || (typeof c === 'string' && c.trim() === '')))
      continue;
    if (title === '') fail('a row of a county workbook names no contest');

    if (TURNOUT_SUMMARY_ROW.test(title)) {
      const isRegistered = /^REGISTERED VOTERS\b/iu.test(title);
      if (isRegistered) hasRegisteredRow = true;
      else hasBallotsCastRow = true;
      const target = isRegistered ? registeredByColumn : ballotsCastByColumn;
      for (const col of precinctCols) {
        const val = parseAlVoteCell(row[col]);
        target.set(col, (target.get(col) ?? 0) + val);
      }
      continue;
    }
    if (NOT_A_CONTEST.test(title)) continue;

    const choice = text(row[2]);
    if (choice !== '') {
      const choices = contestChoices.get(title) ?? [];
      choices.push(choice);
      contestChoices.set(title, choices);
    }
    const cols = contestColumns.get(title) ?? new Set<number>();
    for (const col of precinctCols) {
      if (cellHasContestData(row[col])) {
        cols.add(col);
      }
    }
    contestColumns.set(title, cols);
  }

  const rawCountyRegistered = [...registeredByColumn.values()].reduce((sum, n) => sum + n, 0);
  const countyRegistered = hasRegisteredRow && rawCountyRegistered > 0 ? rawCountyRegistered : null;
  const countyBallotsCast = [...ballotsCastByColumn.values()].reduce((sum, n) => sum + n, 0);

  const contests: AlContestElectorate[] = [];
  for (const [contestName, cols] of contestColumns) {
    if (AL_NON_LOCAL_ELECTORATE_TITLE.test(contestName)) continue;
    const choices = contestChoices.get(contestName) ?? [];
    if (choices.length > 0 && choices.every((c) => QUESTION_CHOICE.test(c))) continue;
    if (cols.size === 0) continue;

    let regSum = 0;
    let balSum = 0;
    for (const col of cols) {
      regSum += registeredByColumn.get(col) ?? 0;
      balSum += ballotsCastByColumn.get(col) ?? 0;
    }
    const registeredVoters = countyRegistered !== null && regSum > 0 ? regSum : null;
    contests.push({
      county,
      contestName,
      registeredVoters,
      ballotsCast: balSum,
      countyRegistered,
      countyBallotsCast,
      precinctCount: cols.size,
      totalPrecincts: precinctCols.length,
      isSubCounty: cols.size < precinctCols.length,
      basis: 'at_most',
    });
  }

  contests.sort((a, b) => a.contestName.localeCompare(b.contestName));
  return {
    county,
    hasRegisteredRow,
    hasBallotsCastRow,
    registeredByColumn,
    ballotsCastByColumn,
    countyRegistered,
    countyBallotsCast,
    contests,
  };
}

/** Extracts preserved local contest electorate counts across every county workbook in an AL zip. */
export async function parseAlElectorateZip(
  raw: Uint8Array,
): Promise<readonly AlContestElectorate[]> {
  return withZip(SOURCE_ID, raw, async (zip) => {
    const entries = zip.names.filter(
      (name) => /\.xlsx?$/iu.test(name) && !name.startsWith('__MACOSX') && !name.endsWith('/'),
    );
    if (entries.length === 0) fail('the zip holds no county workbook');
    const out: AlContestElectorate[] = [];
    for (const entry of entries) {
      const summary = alCountyElectorate(entry, new Uint8Array(await zip.read(entry)));
      out.push(...summary.contests);
    }
    return out.sort(
      (a, b) => a.county.localeCompare(b.county) || a.contestName.localeCompare(b.contestName),
    );
  });
}

/** The contest parts of one county's workbook (.xls or .xlsx), a part per title (and party, in a primary); ballot questions left out. */
export function alCountyParts(entry: string, raw: Uint8Array): readonly Part[] {
  const rows = readAlCountyRows(entry, raw);
  const county = countyOf(entry);
  const base = entry.slice(entry.lastIndexOf('/') + 1).replace(/\.xlsx?$/iu, '');
  const dash = base.lastIndexOf('-');
  const label = dash > 0 ? base.slice(0, dash) : null;
  const primary = /primary/iu.test(base);
  const parts = new Map<string, Part>();
  for (const row of rows.slice(1)) {
    const title = text(row[0]);
    if (title === '' && row.every((c) => c === null || (typeof c === 'string' && c.trim() === '')))
      continue;
    if (title === '') fail('a row of a county workbook names no contest');
    if (NOT_A_CONTEST.test(title)) continue;
    const party = text(row[1]);
    const choice = text(row[2]);
    let votes = 0;
    for (const cell of row.slice(3)) {
      votes += parseAlVoteCell(cell);
    }
    // A primary's parties share one title, their rows interleaved; its markers (`Over Votes`)
    // carry the party too.
    const partKey = primary ? party : '';
    let current = parts.get(`${title}\u0000${partKey}`);
    if (current === undefined) {
      current = {
        title,
        party: partKey,
        county,
        contest: new ContestAccumulator(title, {
          districtText: null,
          partyText: primary ? party || null : null,
          electionLabel: label,
        }),
      };
      parts.set(`${title}\u0000${partKey}`, current);
    }
    current.contest.add({
      choice,
      namedWriteIn: null,
      partyText: party === '' || party === 'NON' ? null : party,
      votes,
      place: county,
      magnitude: null,
    });
  }
  return [...parts.values()].filter((part) => {
    const names = [...part.contest.candidates.keys()];
    return !(names.length > 0 && names.every((name) => QUESTION_CHOICE.test(name)));
  });
}

/**
 * The counties' parts joined into contests. Parts with the same candidates (write-ins aside) and
 * party are one contest held in several counties, whatever title each county gave it (a county
 * writes `FOR COURT CRIMINAL APPEALS JUDGE, PLACE NO. 2` for the statewide `COURT OF CRIMINAL
 * APPEALS JUDGE, PLACE 2`); the contest takes the title most counties use. Parts with no named
 * candidate join by title and party.
 */
export function joinAlParts(parts: readonly Part[]): readonly ContestTally[] {
  const groups = new Map<string, Part[]>();
  for (const part of parts) {
    const signature = part.contest.signature();
    const key =
      signature === ''
        ? /\bconstable\b/iu.test(part.title)
          ? `title\u0000${part.county}\u0000${part.party}\u0000${part.title}`
          : `title\u0000${part.party}\u0000${part.title}`
        : `names\u0000${part.party}\u0000${signature}`;
    const list = groups.get(key) ?? [];
    list.push(part);
    groups.set(key, list);
  }
  const tallies: ContestTally[] = [];
  for (const list of groups.values()) {
    const counts = new Map<string, number>();
    for (const part of list) counts.set(part.title, (counts.get(part.title) ?? 0) + 1);
    const [title] = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0] ?? [''];
    const first = list[0];
    if (first === undefined) continue;
    const contest = new ContestAccumulator(title, first.contest.fields);
    for (const part of list) contest.absorb(part.contest);
    tallies.push(contest.tally(SOURCE_ID));
  }
  return sortTallies(tallies);
}

async function readZip(raw: Uint8Array): Promise<readonly ContestTally[]> {
  return withZip(SOURCE_ID, raw, async (zip) => {
    const entries = zip.names.filter(
      (name) => /\.xlsx?$/iu.test(name) && !name.startsWith('__MACOSX') && !name.endsWith('/'),
    );
    if (entries.length === 0) fail('the zip holds no county workbook');
    const parts: Part[] = [];
    for (const entry of entries) {
      parts.push(...alCountyParts(entry, new Uint8Array(await zip.read(entry))));
    }
    return joinAlParts(parts);
  });
}

type AlElection = { readonly date: string; readonly url: string };

const electionsByRun = new WeakMap<RunContext, Promise<readonly AlElection[] | null>>();

/** The data page's zips from 2018 on, each dated by its year's election information page. */
function runElections(ctx: RunContext): Promise<readonly AlElection[] | null> {
  let elections = electionsByRun.get(ctx);
  if (elections === undefined) {
    elections = (async () => {
      const page = await fetchPage(ctx, SOURCE, AL_DATA_URL);
      if (page === null) return null;
      const zips = alZips(decodeText(page.bytes)).filter((z) => z.year >= HISTORY_FROM_YEAR);
      const out: AlElection[] = [];
      const datesByYear = new Map<number, ReadonlyMap<string, string>>();
      for (const zip of zips) {
        let dates = datesByYear.get(zip.year);
        if (dates === undefined) {
          const yearPage = await fetchPage(ctx, SOURCE, `${YEAR_URL}${String(zip.year)}`);
          dates = yearPage === null ? new Map() : alYearDates(decodeText(yearPage.bytes));
          datesByYear.set(zip.year, dates);
        }
        const date = dates.get(electionKey(zip.name));
        // A zip whose election the year's page does not head with a date is not listed.
        if (date !== undefined) out.push({ date, url: zip.url });
      }
      return out;
    })();
    electionsByRun.set(ctx, elections);
  }
  return elections;
}

export const SOURCE: StateResultsSource = {
  // The id joins ResultsSourceId when the reader is registered.
  id: SOURCE_ID as ResultsSourceId,
  state: 'AL',
  status: 'export',
  resolver: 'inventory',
  // No certified label of the Secretary is recorded.
  certifiedLabel: null,
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const elections = await runElections(ctx);
    if (elections === null) return null;
    return [...new Set(elections.map((e) => e.date))].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const elections = await runElections(ctx);
    if (elections === null) throw new ResultsFetchError(SOURCE_ID, 'data_page_not_found');
    const onDate = elections.filter((e) => e.date === date);
    const [election] = onDate;
    if (election === undefined) return null;
    if (onDate.length > 1) throw new ResultsFetchError(SOURCE_ID, 'two_elections_one_date');
    const fileName = decodeURIComponent(election.url.slice(election.url.lastIndexOf('/') + 1));
    return downloadExport(ctx, SOURCE, { date, url: election.url, fileName, previous });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return readZip(raw);
  },
};

export const alResults: StateResultsSource = SOURCE;

export {
  AL_COUNTY_FIPS,
  applyAlCertificationTimeline,
  canonicalizeAlControlledTitle,
  classifyAlContestFamily,
  extractAlSampleBallotContests,
  isAlInternalPartyContest,
  normalizeAlCandidateLabel,
  normalizeAlContestTitle,
  normalizeAlCountyKey,
  normalizeAlParty,
  parseAlCountyPartySlateHtml,
  partitionAlCertificationAttachments,
  reconcileAlLocalCandidateChain,
  reconcileAlReturnsWithSampleBallots,
  resolveAlCountyFromFilename,
} from './al-qualifications.ts';
export type {
  AlCandidateTimelineState,
  AlCertificationAttachmentPage,
  AlContestFamily,
  AlCountyPartySlateObservation,
  AlCountyPartySlateStage,
  AlLocalChainComparison,
  AlLocalChainRow,
  AlLocalChainSummary,
  AlParsedCertificationAttachments,
  AlPartyCode,
  AlPdfTextItem,
  AlReturnRow,
  AlRevisionEvent,
  AlSampleBallotObservation,
  AlSampleMatchResult,
  AlSampleMatchStatus,
  AlSampleReconciliationSummary,
  AlScopeWorkOrder,
} from './al-qualifications.ts';
