// The FEC's Form 3L report totals, one file for every cycle (`lobbyist_bundle.csv`; PIPE-money-bulk,
// PIPE-money-3l): per recipient committee and report, the two amount columns as filed and, when the
// filing link carries one, the report's file number. The committee's name is never read, and the
// file names no bundler and no lobbyist.
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { readDelimited } from '../../lib/csv.ts';
import {
  HeaderMismatchError,
  centsOrNull,
  committeeIdOrNull,
  dateOrNull,
  isAmountError,
  newReadCounts,
  textOrNull,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import type { FecDateFormat } from '../../money/period.ts';

export const SOURCE_IDS = ['fec-lobbyist-bundle'] as const;

export const FEC_LOBBYIST_BUNDLE_DATASET = 'fec-lobbyist-bundle';

export type LobbyistBundleRow = {
  committeeId: string;
  reportType: string | null;
  coverageFrom: string | null;
  coverageThrough: string | null;
  /** The two amount columns as filed. */
  periodCents: number | null;
  semiAnnualCents: number | null;
  /** From the link column, when the link carries one. */
  fileNumber: number | null;
};

/** The CSV's column name for each field read, and the coverage dates' format. */
export type LobbyistBundleColumns = {
  committeeId: string;
  reportType: string;
  coverageFrom: string;
  coverageThrough: string;
  periodAmount: string;
  semiAnnualAmount: string;
  link: string;
  dateFormat: FecDateFormat;
};

/** The columns recorded in the `fec-lobbyist-bundle` entry of data/sources.yaml (its `fields` and `notes`). */
export const LOBBYIST_BUNDLE_COLUMNS: LobbyistBundleColumns | null = {
  committeeId: 'Committee_Id',
  reportType: 'Report_Type',
  coverageFrom: 'Coverage_Start_Date',
  coverageThrough: 'Coverage_End_Date',
  periodAmount: 'Quarterly_Contribution',
  semiAnnualAmount: 'Semi_Annual_Contribution',
  link: 'Link_Image',
  dateFormat: 'DD-MON-YY',
};

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Cents = z.int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);

/** One parsed row of `stage-out/s07-money-bulk/US/fec_lobbyist_bundle.ndjson.gz`. */
export const LobbyistBundleRowSchema = z.strictObject({
  committeeId: z.string().regex(/^C\d{8}$/),
  reportType: z.string().min(1).max(60).nullable(),
  coverageFrom: IsoDate.nullable(),
  coverageThrough: IsoDate.nullable(),
  periodCents: Cents.nullable(),
  semiAnnualCents: Cents.nullable(),
  fileNumber: z.int().min(1).max(99_999_999).nullable(),
});

const FORMS_LINK = /^https:\/\/docquery\.fec\.gov\/cgi-bin\/forms\/C\d{8}\/([1-9]\d{0,7})\/?$/;
const POSTED_LINK = /^https:\/\/docquery\.fec\.gov\/dcdev\/posted\/([1-9]\d{0,7})\.fec\/?$/;

/**
 * The file number a filing link carries: exactly `https://docquery.fec.gov/cgi-bin/forms/<C########>/<n>/`
 * or `https://docquery.fec.gov/dcdev/posted/<n>.fec`, with or without the trailing slash. Any other
 * link, an image-number link among them, carries none. Pure.
 */
export function fileNumberFromLink(link: string): number | null {
  const value = link.trim();
  const found = FORMS_LINK.exec(value)?.[1] ?? POSTED_LINK.exec(value)?.[1];
  return found === undefined ? null : Number(found);
}

/**
 * Throws HeaderMismatchError naming the first column of `columns` the header lacks, or, when
 * `recordedFields` is not null, the first column where the header differs from it in order.
 */
export function checkLobbyistBundleHeader(
  header: readonly string[],
  columns: LobbyistBundleColumns,
  recordedFields: readonly string[] | null,
): void {
  const named = [
    columns.committeeId,
    columns.reportType,
    columns.coverageFrom,
    columns.coverageThrough,
    columns.periodAmount,
    columns.semiAnnualAmount,
    columns.link,
  ];
  for (const column of named) {
    if (!header.includes(column)) {
      throw new HeaderMismatchError(column);
    }
  }
  if (recordedFields === null) {
    return;
  }
  const length = Math.max(header.length, recordedFields.length);
  for (let i = 0; i < length; i += 1) {
    if (header[i] !== recordedFields[i]) {
      throw new HeaderMismatchError(recordedFields[i] ?? header[i] ?? '');
    }
  }
}

/** The records of the CSV body keyed by its header, in the header's order; no column is required here. */
export async function* lobbyistBundleRecords(
  body: Readable,
): AsyncIterable<Record<string, string>> {
  let header: readonly string[] | null = null;
  for await (const { record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (header === null) {
      header = record.map((name) => name.trim());
      continue;
    }
    const row: Record<string, string> = {};
    header.forEach((name, index) => {
      row[name] = record[index] ?? '';
    });
    yield row;
  }
}

/**
 * The report rows of the file, keyed by its header. The header (the first record's column names,
 * in order) is checked before any row is read. A row with no committee id of the FEC's form, or an
 * amount that is not a decimal of at most two places, is dropped and counted in `badRows`; a date
 * with no possible date is null and counted in `badDates`.
 */
export async function* parseLobbyistBundle(
  rows: AsyncIterable<Record<string, string>>,
  columns: LobbyistBundleColumns,
  recordedFields: readonly string[] | null,
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<LobbyistBundleRow> {
  let first = true;
  for await (const row of rows) {
    if (first) {
      checkLobbyistBundleHeader(Object.keys(row), columns, recordedFields);
      first = false;
    }
    counts.lines += 1;
    const committeeId = committeeIdOrNull(row[columns.committeeId]);
    if (committeeId === null) {
      counts.badRows += 1;
      continue;
    }
    let periodCents: number | null;
    let semiAnnualCents: number | null;
    try {
      periodCents = centsOrNull(row[columns.periodAmount]);
      semiAnnualCents = centsOrNull(row[columns.semiAnnualAmount]);
    } catch (error) {
      if (!isAmountError(error)) throw error;
      counts.badRows += 1;
      continue;
    }
    yield {
      committeeId,
      reportType: textOrNull(row[columns.reportType])?.slice(0, 60) ?? null,
      coverageFrom: dateOrNull(row[columns.coverageFrom], columns.dateFormat, counts),
      coverageThrough: dateOrNull(row[columns.coverageThrough], columns.dateFormat, counts),
      periodCents,
      semiAnnualCents,
      fileNumber: fileNumberFromLink(row[columns.link] ?? ''),
    };
  }
}
