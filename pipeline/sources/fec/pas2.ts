// The FEC's "contributions from committees to candidates" file, one per two-year cycle (12b 1.8).
// Only the columns of Pas2Row are kept; NAME, CITY, STATE, ZIP_CODE, EMPLOYER, OCCUPATION,
// MEMO_TEXT and TRAN_ID are dropped as each line is read (INV-75).
import type { RunContext } from '../../lib/runner.ts';
import { cycleSuffix, readBulkLines, streamBulkZip } from './common.ts';
import { othRowOf } from './oth.ts';
import type { OthRow } from './oth.ts';

export const SOURCE_IDS = ['fec-pas2'] as const;

export const FEC_PAS2_DATASET = 'fec-pas2';

/** The 22 columns of the FEC's description page, in order (verified against the file). */
export const PAS2_FIELDS = [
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
  'CAND_ID',
  'TRAN_ID',
  'FILE_NUM',
  'MEMO_CD',
  'MEMO_TEXT',
  'SUB_ID',
] as const;

export type Pas2Row = OthRow & { candidateId: string | null };

const PAS2_MAX_BYTES = 100_000_000;

/** The kept columns of a row; null when the amount or the SUB_ID is unreadable. */
export function pas2RowOf(fields: readonly string[]): Pas2Row | null {
  const row = othRowOf(fields, PAS2_FIELDS);
  if (row === null) {
    return null;
  }
  const candidateId = (fields[PAS2_FIELDS.indexOf('CAND_ID')] ?? '').trim();
  return { ...row, candidateId: candidateId === '' ? null : candidateId };
}

/** The rows of a `pas2` text, line by line. */
export function readPas2Lines(
  lines: AsyncIterable<string> | Iterable<string>,
  onRow: (row: Pas2Row) => void,
): Promise<{ rows: number; badRows: number }> {
  return readBulkLines(FEC_PAS2_DATASET, lines, PAS2_FIELDS.length, pas2RowOf, onRow);
}

/** The money pipeline's reader of `pas2` rows (PIPE-money-bulk), shared with `oth`. */
export { parseCommitteeTxns } from './oth.ts';
export type { CommitteeTxnOptions } from './oth.ts';

/** Streams a cycle's `pas2<yy>.zip` from the bucket (downloading it first when needed), row by row. */
export function streamPas2(
  ctx: RunContext,
  cycle: number,
  onRow: (row: Pas2Row) => void,
): Promise<{ rows: number; badRows: number }> {
  return streamBulkZip(ctx, {
    dataset: FEC_PAS2_DATASET,
    cycle,
    file: `pas2${cycleSuffix(cycle)}.zip`,
    maxBytes: PAS2_MAX_BYTES,
    expected: PAS2_FIELDS.length,
    toRow: pas2RowOf,
    onRow,
  });
}
