// The FEC's "any transaction from one committee to another" file, one per two-year cycle (12b 1.8):
// the spike's filing lists and the over-itemised pick read it. Only the columns of OthRow are
// kept; NAME, CITY, STATE, ZIP_CODE, EMPLOYER, OCCUPATION, MEMO_TEXT and TRAN_ID are dropped as
// each line is read (INV-75).
import type { RunContext } from '../../lib/runner.ts';
import {
  bulkCents,
  cycleSuffix,
  fecDate,
  fileNumberOf,
  readBulkLines,
  streamBulkZip,
} from './common.ts';

export const SOURCE_IDS = ['fec-oth'] as const;

export const FEC_OTH_DATASET = 'fec-oth';

/** The 21 columns of the FEC's description page, in order (verified against the file). */
export const OTH_FIELDS = [
  'CMTE_ID',
  'AMNDT_IND',
  'RPT_TP',
  'TRANSACTION_PGI',
  'IMAGE_NUM',
  'TRANSACTION_TP',
  'ENTITY_TP',
  'NAME',
  'CITY',
  'STATE',
  'ZIP_CODE',
  'EMPLOYER',
  'OCCUPATION',
  'TRANSACTION_DT',
  'TRANSACTION_AMT',
  'OTHER_ID',
  'TRAN_ID',
  'FILE_NUM',
  'MEMO_CD',
  'MEMO_TEXT',
  'SUB_ID',
] as const;

export type OthRow = {
  filer: string;
  amendment: string;
  reportType: string;
  transactionType: string;
  entityType: string;
  otherId: string | null;
  date: string | null;
  cents: number;
  memo: boolean;
  fileNumber: number | null;
  subId: string;
};

/** The zip of a cycle can be about 220 MB. */
const OTH_MAX_BYTES = 400_000_000;

/** The kept columns of a row, read by their positions in `columns`; null when the amount or the SUB_ID is unreadable. */
export function othRowOf(
  fields: readonly string[],
  columns: readonly string[] = OTH_FIELDS,
): OthRow | null {
  const get = (name: string): string => (fields[columns.indexOf(name)] ?? '').trim();
  const cents = bulkCents(get('TRANSACTION_AMT'));
  const subId = get('SUB_ID');
  if (cents === null || subId === '') {
    return null;
  }
  const otherId = get('OTHER_ID');
  return {
    filer: get('CMTE_ID'),
    amendment: get('AMNDT_IND'),
    reportType: get('RPT_TP'),
    transactionType: get('TRANSACTION_TP'),
    entityType: get('ENTITY_TP'),
    otherId: otherId === '' ? null : otherId,
    date: fecDate(get('TRANSACTION_DT')),
    cents,
    memo: get('MEMO_CD') === 'X',
    fileNumber: fileNumberOf(get('FILE_NUM')),
    subId,
  };
}

/** The rows of an `oth` text, line by line; for tests and the streamed reader alike. */
export function readOthLines(
  lines: AsyncIterable<string> | Iterable<string>,
  onRow: (row: OthRow) => void,
): Promise<{ rows: number; badRows: number }> {
  return readBulkLines(FEC_OTH_DATASET, lines, OTH_FIELDS.length, othRowOf, onRow);
}

/** Streams a cycle's `oth<yy>.zip` from the bucket (downloading it first when needed), row by row. */
export function streamOth(
  ctx: RunContext,
  cycle: number,
  onRow: (row: OthRow) => void,
): Promise<{ rows: number; badRows: number }> {
  return streamBulkZip(ctx, {
    dataset: FEC_OTH_DATASET,
    cycle,
    file: `oth${cycleSuffix(cycle)}.zip`,
    maxBytes: OTH_MAX_BYTES,
    expected: OTH_FIELDS.length,
    toRow: othRowOf,
    onRow,
  });
}
