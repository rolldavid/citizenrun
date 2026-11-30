// Shared helpers of the FEC bulk readers (12b 1.8): file URLs, the pipe-delimited line, dates and
// whole-dollar amounts. The bulk files carry no header; the length of each file's field list is the
// count every line must have (D-331 rule 5).
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { RunContext } from '../../lib/runner.ts';
import { listZip, openZipEntry } from '../../lib/zip.ts';
import { datasetTempFile, requireDatasetFile } from '../dataset.ts';

/** `https://www.fec.gov/files/bulk-downloads/<yyyy>/<name>`. */
export function fecBulkUrl(cycle: number, name: string): string {
  return `https://www.fec.gov/files/bulk-downloads/${String(cycle)}/${name}`;
}

/** The two-digit suffix of a cycle's file names: 2026 → `26`. */
export function cycleSuffix(cycle: number): string {
  return String(cycle % 100).padStart(2, '0');
}

/** The fields of a pipe-delimited line, or null when it has another count than `expected`. */
export function parsePipeLine(line: string, expected: number): readonly string[] | null {
  const fields = line.split('|');
  return fields.length === expected ? fields : null;
}

const MMDDYYYY = /^(\d{2})(\d{2})(\d{4})$/;

/** MMDDYYYY to YYYY-MM-DD when it is a real date, else null. */
export function fecDate(mmddyyyy: string): string | null {
  const match = MMDDYYYY.exec(mmddyyyy.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[3] ?? ''}-${match[1] ?? ''}-${match[2] ?? ''}`;
  const date = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

const DOLLARS = /^(-?)(\d+)(?:\.(\d{2}))?$/;

/** Dollars, with or without two decimals, to integer cents by string arithmetic; anything else is null. */
export function bulkCents(raw: string): number | null {
  const match = DOLLARS.exec(raw.trim());
  if (match === null) {
    return null;
  }
  const [, sign = '', whole = '', fraction = '00'] = match;
  const cents = Number(`${whole}${fraction}`);
  if (!Number.isSafeInteger(cents)) {
    return null;
  }
  return sign === '-' && cents !== 0 ? -cents : cents;
}

/** A file number field to a number, or null when it is empty or not a positive integer. */
export function fileNumberOf(raw: string): number | null {
  const value = raw.trim();
  return /^[1-9]\d{0,9}$/.test(value) ? Number(value) : null;
}

/** More than 0.1% of a bulk file's lines had another field count or an unreadable value. */
export class BulkFileError extends Error {
  override readonly name = 'BulkFileError';
  readonly reason: 'bulk_field_count' | 'bulk_archive';
  readonly dataset: string;

  constructor(dataset: string, reason: 'bulk_field_count' | 'bulk_archive') {
    super(`the bulk file of ${dataset} failed: ${reason}`);
    this.dataset = dataset;
    this.reason = reason;
  }
}

/** The share of bad lines above which a bulk file fails. */
export const BAD_ROW_LIMIT = 0.001;

/**
 * Reads the lines of a bulk file: a line with another field count, or one `toRow` refuses (null),
 * is a bad row and counted; every other row goes to `onRow`. Throws `bulk_field_count` when more
 * than 0.1% of the rows are bad. The line's text is never kept or logged.
 */
export async function readBulkLines<T>(
  dataset: string,
  lines: AsyncIterable<string> | Iterable<string>,
  expected: number,
  toRow: (fields: readonly string[]) => T | null,
  onRow: (row: T) => void,
): Promise<{ rows: number; badRows: number }> {
  let rows = 0;
  let badRows = 0;
  for await (const line of lines) {
    if (line === '') {
      continue;
    }
    const fields = parsePipeLine(line.endsWith('\r') ? line.slice(0, -1) : line, expected);
    const row = fields === null ? null : toRow(fields);
    if (row === null) {
      badRows += 1;
      continue;
    }
    rows += 1;
    onRow(row);
  }
  if (badRows > (rows + badRows) * BAD_ROW_LIMIT) {
    throw new BulkFileError(dataset, 'bulk_field_count');
  }
  return { rows, badRows };
}

/**
 * Makes sure a cycle's zip is in the bucket (`ensureDatasetFile` through `requireDatasetFile`),
 * copies it to a temporary file and streams its one text entry line by line: the `oth` entry is
 * 1.86 GB unpacked and is never read whole.
 */
export async function streamBulkZip<T>(
  ctx: RunContext,
  opts: {
    readonly dataset: string;
    readonly cycle: number;
    readonly file: string;
    readonly maxBytes: number;
    readonly expected: number;
    readonly toRow: (fields: readonly string[]) => T | null;
    readonly onRow: (row: T) => void;
  },
): Promise<{ rows: number; badRows: number }> {
  const key = await requireDatasetFile(ctx, {
    dataset: opts.dataset,
    edition: `${String(opts.cycle)}-${ctx.today}`,
    file: opts.file,
    url: fecBulkUrl(opts.cycle, opts.file),
    maxBytes: opts.maxBytes,
  });
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    const entries = (await listZip(temp.path)).filter((entry) =>
      entry.name.toLowerCase().endsWith('.txt'),
    );
    const entry = entries[0];
    if (entries.length !== 1 || entry === undefined) {
      throw new BulkFileError(opts.dataset, 'bulk_archive');
    }
    const body: Readable = await openZipEntry(temp.path, entry.name);
    const lines = createInterface({ input: body, crlfDelay: Infinity });
    try {
      return await readBulkLines(opts.dataset, lines, opts.expected, opts.toRow, opts.onRow);
    } finally {
      lines.close();
      body.destroy();
    }
  } finally {
    await temp.remove();
  }
}
