// The one over-itemised committee of the raw-filing self-test (PIPE-spike-fec-selftest step 2):
// PIPE-money-status's `over_itemised` rule for line 23, run once on the 2025-26 `oth` and
// committee summary files. Pure: it reads only what it is given.
import type { OthRow } from '../../sources/fec/oth.ts';
import type { CommitteeSummary } from '../../sources/fec/summaries.ts';

export type OverItemisedPick = {
  readonly committeeId: string;
  readonly rowsCents: number;
  readonly summaryCents: number;
  /** False when the summary file carries no designation, so no joint fundraising filer was taken out. */
  readonly designationChecked: boolean;
};

/** The giver-side transaction types PIPE-money-status sums for line 23. */
export const GIVER_TYPES: ReadonlySet<string> = new Set(['24K', '24Z']);

/** Adds one `oth` row to the per-filer sum of its non-memo 24K and 24Z rows (every recipient). */
export function addGiverRow(sums: Map<string, number>, row: OthRow): void {
  if (row.memo || !GIVER_TYPES.has(row.transactionType) || row.filer === '') {
    return;
  }
  sums.set(row.filer, (sums.get(row.filer) ?? 0) + row.cents);
}

/** More than 0.1% over the summary, or a zero summary while rows exist (PIPE-money-status). */
export function isOverItemised(rowsCents: number, summaryCents: number): boolean {
  if (summaryCents === 0) {
    return rowsCents > 0;
  }
  return BigInt(rowsCents) * 1000n > BigInt(summaryCents) * 1001n;
}

/**
 * The committee whose coded line 23 rows exceed its summary by the most, among those the
 * `over_itemised` rule marks. A joint fundraising filer (designation J) is taken out first when
 * the summary file carries designations; a file whose rows hold none is read as having no
 * designation column, nothing is taken out and `designationChecked` is false. A summary whose
 * line 23 total is not known is skipped. Ties go to the smaller id; null when none qualifies.
 */
export function overItemisedPick(
  giverSums: ReadonlyMap<string, number>,
  summaries: ReadonlyMap<string, CommitteeSummary>,
  exclude: ReadonlySet<string>,
): OverItemisedPick | null {
  const designationChecked = [...summaries.values()].some((row) => row.designation !== null);
  let best: OverItemisedPick | null = null;
  for (const [committeeId, rowsCents] of giverSums) {
    if (exclude.has(committeeId)) continue;
    const summary = summaries.get(committeeId);
    if (summary === undefined || summary.line23Cents === null) continue;
    if (designationChecked && summary.designation === 'J') continue;
    const summaryCents = summary.line23Cents;
    if (!isOverItemised(rowsCents, summaryCents)) continue;
    const excess = rowsCents - summaryCents;
    const bestExcess = best === null ? null : best.rowsCents - best.summaryCents;
    if (
      best === null ||
      bestExcess === null ||
      excess > bestExcess ||
      (excess === bestExcess && committeeId < best.committeeId)
    ) {
      best = { committeeId, rowsCents, summaryCents, designationChecked };
    }
  }
  return best;
}
