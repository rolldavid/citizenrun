// The FEC's leadership PAC list, one per two-year cycle (PIPE-money-bulk). The committee id and the
// sponsor's name are kept: the name is a candidate's, read for sponsor matching only and never
// written to a bundle (PIPE-money-links step 7). The file has no sponsor candidate id column.
import { newReadCounts, requireColumns, textOrNull } from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { LeadershipRowSchema } from '../../money/types.ts';
import type { LeadershipRow } from '../../money/types.ts';

export const SOURCE_IDS = ['fec-leadership'] as const;

export const FEC_LEADERSHIP_DATASET = 'fec-leadership';

export const LEADERSHIP_COLUMNS = ['Committee_Id', 'Sponsor_Name'] as const;

/** The leadership PACs of a cycle, by committee id, with the sponsor's name as filed. */
export async function* parseLeadership(
  rows: AsyncIterable<Record<string, string>>,
  cycle: number,
  counts: ReadCounts = newReadCounts(),
): AsyncIterable<LeadershipRow> {
  let first = true;
  for await (const row of rows) {
    if (first) {
      requireColumns(row, LEADERSHIP_COLUMNS);
      first = false;
    }
    counts.lines += 1;
    const parsed = LeadershipRowSchema.safeParse({
      cycle,
      committeeId: (row['Committee_Id'] ?? '').trim(),
      sponsorName: textOrNull(row['Sponsor_Name']),
      sponsorCandidateId: null,
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}
