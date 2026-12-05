// The FEC's communication-cost file (Form 7), one per two-year cycle (PIPE-money-bulk): each
// organisation's cost of a communication to its members about a candidate. The filer's and the
// candidate's names and the purpose are never read. The file has no election column, so
// `electionCode` is null on every row (the fec-comm-costs entry records it). TRANSACTION_DT is
// written YYYYMMDD in the 2026 file.
import {
  candidateIdOrNull,
  centsOrNull,
  committeeIdOrNull,
  compactDateOrNull,
  fileNumberOrNull,
  isAmountError,
  newReadCounts,
  positionOf,
  requireColumns,
  textOrNull,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { CommCostRowSchema } from '../../money/types.ts';
import type { CommCostRow } from '../../money/types.ts';

export const FEC_COMM_COSTS_DATASET = 'fec-comm-costs';

export const SOURCE_IDS = ['fec-comm-costs'] as const;

/** The columns read. */
export const COMM_COST_COLUMNS = [
  'CMTE_ID',
  'CAND_ID',
  'SUPPORT_OPPOSE_IND',
  'TRANSACTION_AMT',
  'TRANSACTION_DT',
  'FILE_NUM',
  'TRAN_ID',
] as const;

/** The text-free rows of a communication-cost file; a side other than S or O is `bad_position`. */
export async function* parseCommCosts(
  rows: AsyncIterable<Record<string, string>>,
  cycle: number,
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<CommCostRow> {
  let first = true;
  for await (const row of rows) {
    if (first) {
      requireColumns(row, COMM_COST_COLUMNS);
      first = false;
    }
    counts.lines += 1;
    const position = positionOf(row['SUPPORT_OPPOSE_IND']);
    if (position === null) {
      counts.badPosition += 1;
      continue;
    }
    let amountCents: number | null;
    try {
      amountCents = centsOrNull(row['TRANSACTION_AMT']);
    } catch (error) {
      if (!isAmountError(error)) throw error;
      amountCents = null;
    }
    const tranId = textOrNull(row['TRAN_ID']);
    const parsed = CommCostRowSchema.safeParse({
      cycle,
      committeeId: committeeIdOrNull(row['CMTE_ID']),
      candidateId: candidateIdOrNull(row['CAND_ID']),
      position,
      amountCents,
      date: compactDateOrNull(row['TRANSACTION_DT'], counts),
      fileNumber: fileNumberOrNull(row['FILE_NUM']),
      transactionId: tranId !== null && tranId.length <= 40 ? tranId : null,
      electionCode: null,
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}
