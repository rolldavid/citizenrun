import type { Db, Tx } from '@citizenrun/db';
import { racePairKey, racePendingKeys } from '@citizenrun/db/records';

// The read-time race rule (CTL-112, INV-76): a race pending for one filed candidate is pending for
// all, at read time as the loader makes it at load.

type RaceRow = { electionId: string | null; cycle: number; coverage: string };

/** The person-cycles with every row of a race-pending (election, period) pair lowered to `race_pending`. */
export async function applyRaceRule<T extends RaceRow>(
  tx: Db | Tx,
  cycles: readonly T[],
): Promise<T[]> {
  const pairs = new Map<string, { electionId: string; cycle: number }>();
  for (const row of cycles) {
    if (row.electionId !== null) {
      pairs.set(racePairKey(row.electionId, row.cycle), {
        electionId: row.electionId,
        cycle: row.cycle,
      });
    }
  }
  const pending = await racePendingKeys(tx, [...pairs.values()]);
  return cycles.map((row) =>
    row.electionId !== null && pending.has(racePairKey(row.electionId, row.cycle))
      ? { ...row, coverage: 'race_pending' }
      : row,
  );
}
