// The two shapes of the FEC bulk files the money readers share (PIPE-money-bulk): pipe-delimited
// files with no header, whose field list is the dataset's verified `fields`, and CSV files whose
// header must equal that list. A file of the wrong shape fails whole; no line's text is ever put
// into an error, a count or a log line (INV-75).
import type { Readable } from 'node:stream';
import { readDelimited } from '../lib/csv.ts';
import { AmountFormatError, parseCents } from './amounts.ts';
import { FecDateError, parseFecDate } from './period.ts';
import type { FecDateFormat } from './period.ts';

/** A line with another number of fields than the verified list. The message names no content. */
export class FieldCountError extends Error {
  override readonly name = 'FieldCountError';
  readonly lineNumber: number;
  readonly expected: number;
  readonly found: number;

  constructor(lineNumber: number, expected: number, found: number) {
    super(
      `line ${String(lineNumber)} has ${String(found)} fields where ${String(expected)} are expected`,
    );
    this.lineNumber = lineNumber;
    this.expected = expected;
    this.found = found;
  }
}

/** A CSV header (or a field list) that lacks a column the reader needs, or differs from the verified list. */
export class HeaderMismatchError extends Error {
  override readonly name = 'HeaderMismatchError';
  readonly reason = 'header_mismatch';
  readonly column: string;

  constructor(column: string) {
    super(`header_mismatch: ${column}`);
    this.column = column;
  }
}

/** The counts a reader keeps of what it read and dropped; never a value. */
export type ReadCounts = {
  /** Lines read, the header not included. */
  lines: number;
  /** Rows dropped because a required value is missing or malformed. */
  badRows: number;
  /** Dates that held no possible date, set to null. */
  badDates: number;
  /** Memo rows (`MEMO_CD = X`) dropped (`pas2`, `oth`). */
  memoDropped: number;
  /** Rows whose support or oppose code is neither S nor O (`bad_position`). */
  badPosition: number;
  /** `oth` rows whose SUB_ID the same cycle's `pas2` already holds (`dup_sub_id`). */
  dupSubId: number;
};

export function newReadCounts(): ReadCounts {
  return { lines: 0, badRows: 0, badDates: 0, memoDropped: 0, badPosition: 0, dupSubId: 0 };
}

/** Each named column's position in `fields`, looked up once. A name the list lacks fails the file. */
export function columnsOf<const N extends string>(
  fields: readonly string[],
  names: readonly N[],
): Readonly<Record<N, number>> {
  const at = {} as Record<N, number>;
  for (const column of names) {
    const index = fields.indexOf(column);
    if (index < 0) {
      throw new HeaderMismatchError(column);
    }
    at[column] = index;
  }
  return at;
}

/**
 * The fields of every non-empty line, split on `|`. A line with another count than `fields`
 * throws FieldCountError with its line number (counted from 1) and the two counts.
 */
export async function* pipeRecords(
  lines: AsyncIterable<string>,
  fields: readonly string[],
  counts: ReadCounts,
): AsyncIterable<readonly string[]> {
  let lineNumber = 0;
  for await (const raw of lines) {
    lineNumber += 1;
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line === '') {
      continue;
    }
    const values = line.split('|');
    if (values.length !== fields.length) {
      throw new FieldCountError(lineNumber, fields.length, values.length);
    }
    counts.lines += 1;
    yield values;
  }
}

/**
 * The records of a CSV body keyed by its header. The header must equal `fields` name for name and
 * in order: a missing, renamed or added column fails the file with `header_mismatch` naming the
 * first column that differs.
 */
export async function* csvRecords(
  body: Readable,
  fields: readonly string[],
): AsyncIterable<Record<string, string>> {
  let header: readonly string[] | null = null;
  for await (const { record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (header === null) {
      header = record.map((name) => name.trim());
      checkHeader(header, fields);
      continue;
    }
    const row: Record<string, string> = {};
    header.forEach((name, index) => {
      row[name] = record[index] ?? '';
    });
    yield row;
  }
}

/** Throws HeaderMismatchError naming the first verified column the header lacks or holds elsewhere. */
export function checkHeader(header: readonly string[], fields: readonly string[]): void {
  const length = Math.max(header.length, fields.length);
  for (let i = 0; i < length; i += 1) {
    if (header[i] !== fields[i]) {
      throw new HeaderMismatchError(fields[i] ?? header[i] ?? '');
    }
  }
}

/** Fails the file when the first record lacks one of the reader's columns. */
export function requireColumns(
  row: Readonly<Record<string, string>>,
  names: readonly string[],
): void {
  for (const column of names) {
    if (!(column in row)) {
      throw new HeaderMismatchError(column);
    }
  }
}

// --- values ---

/** A trimmed value, or null when it is empty. */
export function textOrNull(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  return value === '' ? null : value;
}

/** Integer cents of a decimal amount, null for an empty one; throws AmountFormatError otherwise. */
export function centsOrNull(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  return value === '' ? null : parseCents(value);
}

/** A date in `format`, or null when it is empty or holds no possible date (counted in `badDates`). */
export function dateOrNull(
  raw: string | undefined,
  format: FecDateFormat,
  counts: ReadCounts,
): string | null {
  try {
    return parseFecDate(raw ?? '', format);
  } catch (error) {
    if (error instanceof FecDateError) {
      counts.badDates += 1;
      return null;
    }
    throw error;
  }
}

/** A date written `YYYYMMDD`, as the committee summary file writes its coverage dates. */
export function compactDateOrNull(raw: string | undefined, counts: ReadCounts): string | null {
  const value = (raw ?? '').trim();
  if (value === '') {
    return null;
  }
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (match === null) {
    counts.badDates += 1;
    return null;
  }
  return dateOrNull(`${match[2] ?? ''}${match[3] ?? ''}${match[1] ?? ''}`, 'MMDDYYYY', counts);
}

/** A positive file number, or null for an empty or unreadable field. */
export function fileNumberOrNull(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  return /^[1-9]\d{0,7}$/.test(value) ? Number(value) : null;
}

/** A four-digit year, or null. */
export function yearOrNull(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  return /^\d{4}$/.test(value) ? Number(value) : null;
}

const COMMITTEE_ID = /^C\d{8}$/;
const CANDIDATE_ID = /^[HSP]\d[A-Z0-9]{2}\d{5}$/;

/** A committee id as the FEC writes it (`C` and eight digits), or null. */
export function committeeIdOrNull(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  return COMMITTEE_ID.test(value) ? value : null;
}

/** A candidate id as the FEC writes it, or null. */
export function candidateIdOrNull(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  return CANDIDATE_ID.test(value) ? value : null;
}

/** `S` is support and `O` oppose; anything else is null (the caller counts `bad_position`). */
export function positionOf(raw: string | undefined): 'support' | 'oppose' | null {
  const value = (raw ?? '').trim().toUpperCase();
  return value === 'S' ? 'support' : value === 'O' ? 'oppose' : null;
}

/** True for an amount the reader cannot use; the row is dropped and counted. */
export function isAmountError(error: unknown): boolean {
  return error instanceof AmountFormatError;
}
