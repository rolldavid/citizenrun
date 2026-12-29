import { sendableAddress } from '@citizenrun/shared';
import type { Logger, ResultView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';

// A race that no vote decided. The proof is a column of the result, `no_vote`, which the bundle does not
// carry yet: it is read through the row's own JSON, so an answer says null until the column stands.

/** results.no_vote of the row `r`; null while the table has no such column. */
export function storedNoVoteSql(r: SQL): SQL {
  return sql`to_jsonb(${r}) -> 'no_vote'`;
}

// A key added later is left out, never a reason to say nothing.
const StoredNoVoteSchema = z.object({
  seats: z.int().min(1),
  law: z.string().min(1),
  law_url: z.string().nullable(),
});

type StoredResult = Pick<ResultView, 'contested' | 'totalVotes' | 'candidates' | 'sourceUrl'>;

/**
 * The law that declared the winners of a result without a vote. Null unless the row bears it out: nobody
 * else ran, no votes are on file of anybody, everyone named was declared the winner, no more of them than
 * there were seats, and a paper is on file. Votes on file always win over a stored law. A stored value
 * that cannot be read is logged by the id of its result alone.
 */
export function resultNoVote(
  row: StoredResult & { id: string; noVote: unknown },
  log: Pick<Logger, 'warn'>,
): ResultView['noVote'] {
  if (row.noVote === null || row.noVote === undefined) {
    return null;
  }
  const parsed = StoredNoVoteSchema.safeParse(row.noVote);
  if (!parsed.success) {
    log.warn('civic.no_vote_invalid', { resultId: row.id });
    return null;
  }
  const people = row.candidates ?? [];
  if (
    row.contested !== false ||
    (row.totalVotes ?? 0) !== 0 ||
    sendableAddress(row.sourceUrl) === null ||
    people.length === 0 ||
    people.length > parsed.data.seats ||
    people.some(({ winner, votes }) => !winner || votes !== 0)
  ) {
    return null;
  }
  const { seats, law, law_url: lawUrl } = parsed.data;
  return { seats, law, lawUrl: sendableAddress(lawUrl) };
}
