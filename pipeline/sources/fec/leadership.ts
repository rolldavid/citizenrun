// The FEC's leadership PAC list, one per two-year cycle (PIPE-money-bulk). Only the committee id
// is kept: the sponsor's name is a person's and is never read here.
import { newReadCounts, requireColumns } from '../../money/bulk-format.ts';
import type { ReadCounts } from '../../money/bulk-format.ts';
import { LeadershipRowSchema } from '../../money/types.ts';
import type { LeadershipRow } from '../../money/types.ts';

export const SOURCE_IDS = ['fec-leadership'] as const;

export const FEC_LEADERSHIP_DATASET = 'fec-leadership';

export const LEADERSHIP_COLUMNS = ['Committee_Id'] as const;

/** The leadership PACs of a cycle, by committee id. */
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
    });
    if (!parsed.success) {
      counts.badRows += 1;
      continue;
    }
    yield parsed.data;
  }
}
