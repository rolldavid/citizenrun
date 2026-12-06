// The FEC's PAC and party summary file, one per two-year cycle (PIPE-money-bulk): each committee's
// independent expenditures for the period and the end of its coverage.
import {
  centsOrNull,
  columnsOf,
  dateOrNull,
  isAmountError,
  newReadCounts,
  pipeRecords,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { WebkRowSchema } from '../../money/types.ts';
import type { WebkRow } from '../../money/types.ts';

export const SOURCE_IDS = ['fec-webk'] as const;

export const FEC_WEBK_DATASET = 'fec-webk';

const COLUMNS = ['CMTE_ID', 'IND_EXP', 'CVG_END_DT'] as const;

/** The rows of a `webk` text; `fields` is the dataset's verified field list. CVG_END_DT is MM/DD/YYYY. */
export async function* parseWebk(
  lines: AsyncIterable<string>,
  cycle: number,
  fields: readonly string[],
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<WebkRow> {
  const at = columnsOf(fields, COLUMNS);
  for await (const values of pipeRecords(lines, fields, counts)) {
    let independentExpendituresCents: number | null;
    try {
      independentExpendituresCents = centsOrNull(values[at.IND_EXP]);
    } catch (error) {
      if (!isAmountError(error)) throw error;
      counts.badRows += 1;
      continue;
    }
    const parsed = WebkRowSchema.safeParse({
      cycle,
      committeeId: (values[at.CMTE_ID] ?? '').trim(),
      independentExpendituresCents,
      coverageEnd: dateOrNull(values[at.CVG_END_DT], 'MM/DD/YYYY', counts),
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}
