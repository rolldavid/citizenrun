// The FEC's candidate-committee linkage file, one per two-year cycle (PIPE-money-bulk): which
// committee is linked to which candidate, with the linkage's designation.
import {
  columnsOf,
  newReadCounts,
  pipeRecords,
  textOrNull,
  yearOrNull,
} from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { CclRowSchema } from '../../money/types.ts';
import type { CclRow } from '../../money/types.ts';

export const SOURCE_IDS = ['fec-ccl'] as const;

export const FEC_CCL_DATASET = 'fec-ccl';

const COLUMNS = [
  'CAND_ID',
  'CAND_ELECTION_YR',
  'FEC_ELECTION_YR',
  'CMTE_ID',
  'CMTE_TP',
  'CMTE_DSGN',
  'LINKAGE_ID',
] as const;

/** The rows of a `ccl` text; `fields` is the dataset's verified field list. */
export async function* parseCcl(
  lines: AsyncIterable<string>,
  cycle: number,
  fields: readonly string[],
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<CclRow> {
  const at = columnsOf(fields, COLUMNS);
  for await (const values of pipeRecords(lines, fields, counts)) {
    const parsed = CclRowSchema.safeParse({
      cycle,
      candidateId: (values[at.CAND_ID] ?? '').trim(),
      candidateElectionYear: yearOrNull(values[at.CAND_ELECTION_YR]),
      fecElectionYear: yearOrNull(values[at.FEC_ELECTION_YR]),
      committeeId: (values[at.CMTE_ID] ?? '').trim(),
      committeeType: textOrNull(values[at.CMTE_TP]),
      designation: textOrNull(values[at.CMTE_DSGN]),
      linkageId: (values[at.LINKAGE_ID] ?? '').trim(),
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}
