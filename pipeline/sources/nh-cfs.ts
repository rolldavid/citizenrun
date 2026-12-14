// New Hampshire's Campaign Finance System publishes receipts (TCON: contributions, loans and
// interest) and expenditures (TEXP) for each filing year as CSV, through the public export endpoint
// that its own downloads page calls for an anonymous visitor (D-1005 item 1). Each year and code is
// stored as one dataset edition, `datasets/nh-cfs/<filing year>-<code>/`, through the untrusted
// download checks. The files name contributors and their addresses: they are public finance
// records, stored as a dataset only, never parsed here and never logged (D-084). A year the
// endpoint cannot answer is a gap for that year; nothing is estimated.
import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import { bucketKeys } from '../lib/bucket.ts';
import { storeUntrusted } from '../lib/fetch/untrusted.ts';
import type { CollectedVia } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import type { CollectedFile } from '../collect/types.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema, readEditionRecord } from './dataset.ts';
import type { EditionRecord } from './dataset.ts';

export const NH_CFS_DATASET = 'nh-cfs';
export const NH_CFS_STATE = 'NH';
/** The public downloads page whose script calls the export; the editions cite it. */
export const NH_CFS_PAGE_URL = 'https://cfs.sos.nh.gov/public/cf/downloads';
/** The export endpoint the page calls. */
export const NH_CFS_EXPORT_URL =
  'https://cfsapi.sos.nh.gov/api/ExportPublicData/GetExportPublicDownloadData';
/** The first filing year the system exports. */
export const NH_CFS_FIRST_YEAR = 2016;
/** TCON: receipts (contributions, loans, interest); TEXP: expenditures. */
export const NH_CFS_CODES = ['TCON', 'TEXP'] as const;
export type NhCfsCode = (typeof NH_CFS_CODES)[number];
/** The edition's one file. */
export const NH_CFS_FILE = 'export.csv';

/**
 * Each export's header, as the files the export gave on 2026-12-09 begin (the owner's saves of
 * filing years 2016 to 2024). A different header stores nothing: the layout has changed.
 */
export const NH_CFS_HEADERS: Readonly<Record<NhCfsCode, readonly string[]>> = {
  TCON: [
    'Filing Entity ID',
    'Candidate Name',
    'Committee Name',
    'Committee Subtype',
    'Transaction Type',
    'Transaction Sub Type',
    'Election Period',
    'Election year',
    'Date of Receipt',
    'Amount of receipt',
    'Contributor Type',
    'Contributor Name',
    'Contributor Address Line 1',
    'Contributor Address Line 2',
    'Contributor City',
    'Contributor State',
    'Contributor Zip Code',
    'Contributor occupation',
    'Contributor Employer',
    'Contributor Principle place of Business',
    'Description',
    'Timed Report',
  ],
  TEXP: [
    'Filing Entity ID',
    'Filing Entity Name',
    'Filing Entity Type',
    'Transaction Type',
    'Transaction Sub Type',
    'Payee/ Worker /Creditor/ Loan source type',
    'Payee /Worker/Creditor/ Loan Source Name',
    'Payee/Worker/Creditor/Loan source Address',
    'Transaction Amount',
    'TransactionDate',
    'Election Type',
    'Transaction Description',
    'Timed Report',
  ],
};

/** The filing years to read: from NH_CFS_FIRST_YEAR to the year of `today`. */
export function nhCfsYears(today: string): readonly number[] {
  const last = Number(today.slice(0, 4));
  const years: number[] = [];
  for (let year = NH_CFS_FIRST_YEAR; year <= last; year += 1) {
    years.push(year);
  }
  return years;
}

/** The edition of one filing year and code: `<filing year>-<code>`. */
export function nhCfsEdition(year: number, code: NhCfsCode): string {
  return `${String(year)}-${code}`;
}

/** The export's JSON body, as the downloads page sends it. */
export function nhCfsRequestBody(
  year: number,
  code: NhCfsCode,
): { readonly type: 'CSV'; readonly filingYear: string; readonly transactionTypeCode: NhCfsCode } {
  return { type: 'CSV', filingYear: String(year), transactionTypeCode: code };
}

/** The key the answer is held at while it is checked; deleted once read. */
export function nhCfsHoldKey(year: number, code: NhCfsCode, runId: string): string {
  return bucketKeys.dataset(
    NH_CFS_DATASET,
    nhCfsEdition(year, code),
    `${NH_CFS_FILE}.part-${runId}`,
  );
}

/** The first record of a CSV body, or null when the body is not a readable CSV. */
export function csvHeader(bytes: Uint8Array): readonly string[] | null {
  const head = Buffer.from(bytes.subarray(0, 65_536)).toString('utf8');
  const firstLine = head.split(/\r?\n/u, 1)[0] ?? '';
  if (firstLine.trim() === '' || firstLine.trimStart().startsWith('<')) {
    return null;
  }
  try {
    const records: string[][] = parseCsv(firstLine, { bom: true, relax_quotes: true });
    const first = records[0];
    return first === undefined ? null : first.map((cell) => cell.trim());
  } catch {
    return null;
  }
}

/** Why an export was not stored. */
export type NhCfsRefusal = 'not_csv' | 'header_changed' | 'refused_download';

/** Checks an export's header against its code's: `ok`, or why it is refused. */
export function checkNhCfsHeader(bytes: Uint8Array, code: NhCfsCode): 'ok' | NhCfsRefusal {
  const header = csvHeader(bytes);
  if (header === null) {
    return 'not_csv';
  }
  const expected = NH_CFS_HEADERS[code];
  return header.length === expected.length && header.every((cell, i) => cell === expected[i])
    ? 'ok'
    : 'header_changed';
}

export type NhCfsAnswer = {
  readonly year: number;
  readonly code: NhCfsCode;
  readonly bytes: Uint8Array;
  readonly finalUrl: string;
  readonly via: CollectedVia;
};

export type NhCfsStored =
  | { readonly result: 'saved' | 'unchanged'; readonly file: CollectedFile }
  | { readonly result: 'error'; readonly reason: NhCfsRefusal };

/**
 * Stores one export as its edition: the header is checked, the bytes pass the untrusted download
 * checks, and the edition record lists the file. An export byte for byte the stored one is
 * `unchanged` and only confirms the record. A refused export stores nothing.
 */
export async function storeNhCfsEdition(
  run: RunContext,
  answer: NhCfsAnswer,
): Promise<NhCfsStored> {
  const checked = checkNhCfsHeader(answer.bytes, answer.code);
  if (checked !== 'ok') {
    run.log.warn('nh_cfs.refused', {
      year: answer.year,
      series: answer.code,
      reason: checked,
    });
    return { result: 'error', reason: checked };
  }
  const edition = nhCfsEdition(answer.year, answer.code);
  const key = bucketKeys.dataset(NH_CFS_DATASET, edition, NH_CFS_FILE);
  const sha256 = createHash('sha256').update(answer.bytes).digest('hex');
  const fetchedAt = run.now.toISOString();
  const file = (stored: { key: string; contentType: string }): CollectedFile => ({
    key: stored.key,
    sha256,
    bytes: answer.bytes.byteLength,
    contentType: stored.contentType,
    url: NH_CFS_EXPORT_URL,
    finalUrl: answer.finalUrl,
    fetchedAt,
    via: answer.via,
    capture: null,
  });
  const record = await readEditionRecord(run, NH_CFS_DATASET, edition);
  const listed = record?.files.find((entry) => entry.name === NH_CFS_FILE);
  if (record !== null && listed?.sha256 === sha256 && (await run.bucket.head(key)) !== null) {
    if ((record.confirmed_on ?? record.downloaded_on) < run.today) {
      await writeRecord(run, { ...record, confirmed_on: run.today });
    }
    return { result: 'unchanged', file: file({ key, contentType: 'text/csv' }) };
  }
  const stored = await storeUntrusted(run.bucket, run.log, {
    key,
    bytes: answer.bytes,
    // The header check has shown the body is this CSV; the key's extension declares it.
    contentType: null,
    host: new URL(NH_CFS_EXPORT_URL).hostname,
  });
  if (stored.kind === 'refused') {
    return { result: 'error', reason: 'refused_download' };
  }
  await writeRecord(run, {
    dataset: NH_CFS_DATASET,
    edition,
    downloaded_on: run.today,
    source_url: NH_CFS_PAGE_URL,
    seeded: false,
    files: [
      {
        name: stored.key.slice(stored.key.lastIndexOf('/') + 1),
        url: NH_CFS_EXPORT_URL,
        sha256: stored.sha256,
        bytes: stored.bytes,
        etag: null,
        last_modified: null,
      },
    ],
  });
  return { result: 'saved', file: file(stored) };
}

async function writeRecord(run: RunContext, record: EditionRecord): Promise<void> {
  await run.bucket.putJson(
    bucketKeys.dataset(record.dataset, record.edition, EDITION_RECORD_FILE),
    record,
    EditionRecordSchema,
  );
}
