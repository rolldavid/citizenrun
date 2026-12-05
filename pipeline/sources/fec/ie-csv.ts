// The FEC's 24- and 48-hour independent-expenditure file, one per two-year cycle
// (PIPE-money-bulk): each notice's spender, candidate, side, amount, dates, file number and
// transaction id. The spender's name, the payee, the purpose and every address are never read.
import {
  candidateIdOrNull,
  centsOrNull,
  committeeIdOrNull,
  dateOrNull,
  fileNumberOrNull,
  isAmountError,
  newReadCounts,
  positionOf,
  requireColumns,
  textOrNull,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { IeNoticeRowSchema } from '../../money/types.ts';
import type { IeNoticeRow } from '../../money/types.ts';

export const SOURCE_IDS = ['fec-ie'] as const;

export const FEC_IE_DATASET = 'fec-ie';

/** The columns read, with the file's election field `ele_type`. Dates are DD-MON-YY. */
export const IE_COLUMNS = [
  'cand_id',
  'spe_id',
  'sup_opp',
  'exp_amo',
  'exp_date',
  'dissem_dt',
  'file_num',
  'amndt_ind',
  'tran_id',
  'prev_file_num',
  'ele_type',
] as const;

/** The text-free notices of an independent-expenditure file; a side other than S or O is `bad_position`. */
export async function* parseIeNotices(
  rows: AsyncIterable<Record<string, string>>,
  cycle: number,
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<IeNoticeRow> {
  let first = true;
  for await (const row of rows) {
    if (first) {
      requireColumns(row, IE_COLUMNS);
      first = false;
    }
    counts.lines += 1;
    const position = positionOf(row['sup_opp']);
    if (position === null) {
      counts.badPosition += 1;
      continue;
    }
    let amountCents: number | null;
    try {
      amountCents = centsOrNull(row['exp_amo']);
    } catch (error) {
      if (!isAmountError(error)) throw error;
      amountCents = null;
    }
    const parsed = IeNoticeRowSchema.safeParse({
      cycle,
      candidateId: candidateIdOrNull(row['cand_id']),
      spenderId: committeeIdOrNull(row['spe_id']),
      position,
      amountCents,
      expenditureDate: dateOrNull(row['exp_date'], 'DD-MON-YY', counts),
      disseminationDate: dateOrNull(row['dissem_dt'], 'DD-MON-YY', counts),
      fileNumber: fileNumberOrNull(row['file_num']),
      amendment: textOrNull(row['amndt_ind']),
      transactionId: textOrNull(row['tran_id']),
      previousFileNumber: fileNumberOrNull(row['prev_file_num']),
      electionCode: textOrNull(row['ele_type']),
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}
