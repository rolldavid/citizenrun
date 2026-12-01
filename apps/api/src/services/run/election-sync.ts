import { declarations } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { BallotContext, BallotSelection } from './ballot-select.ts';

/**
 * Moves an open declaration's election_id to the selected election when the stored one is null,
 * retired or past (L-ballot-select rule 5). Returns the id now stored. An ended declaration is
 * history and never moves; an upcoming stored election stays.
 */
export async function syncElectionId(
  db: Db | Tx,
  input: {
    declarationId: string;
    endedAt: Date | null;
    storedElectionId: string | null;
    selection: BallotSelection;
  },
  ctx: BallotContext,
): Promise<string | null> {
  const { declarationId, endedAt, storedElectionId, selection } = input;
  if (endedAt !== null || selection.electionId === storedElectionId) {
    return storedElectionId;
  }
  // A stored election that is still upcoming is neither retired nor past.
  if (
    storedElectionId !== null &&
    ctx.upcoming.some((election) => election.id === storedElectionId)
  ) {
    return storedElectionId;
  }
  // index: declarations_pkey
  const [row] = await db
    .update(declarations)
    .set({ electionId: selection.electionId })
    .where(and(eq(declarations.id, declarationId), isNull(declarations.endedAt)))
    .returning({ electionId: declarations.electionId });
  return row === undefined ? storedElectionId : row.electionId;
}
