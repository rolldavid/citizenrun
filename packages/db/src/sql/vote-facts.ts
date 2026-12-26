import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * Whether a measure has a title of its own. Where the source gives none, the loaded row carries the
 * measure's identifier in the title's place, so a title that only repeats it is no title.
 */
export function readableTitleSql(measureAlias: string): SQL {
  const m = sql.identifier(measureAlias);
  return sql`(btrim(${m}.title) <> '' and ${m}.title <> ${m}.identifier)`;
}

/**
 * Whether a member's vote is named by the record or worked out from its result and who was
 * present (D-1138): the vote's own basis, else its roll call's, else `named`.
 */
export function voteBasisSql(voteAlias: string, rollCallAlias: string): SQL {
  return sql`coalesce(${sql.identifier(voteAlias)}.vote_basis, ${sql.identifier(rollCallAlias)}.vote_basis, 'named')`;
}

/**
 * Whether a roll call's counts are the record's, or our arithmetic over votes worked out from its
 * result (D-1138): those are never shown.
 */
export function tallyBasisSql(rollCallAlias: string): SQL {
  return sql`coalesce(${sql.identifier(rollCallAlias)}.vote_basis, 'named')`;
}

/** Whether the record names the vote: one worked out from the result is in no topic, summary or claim. */
export function recordedVoteSql(voteAlias: string, rollCallAlias: string): SQL {
  return sql`coalesce(${sql.identifier(voteAlias)}.vote_basis, ${sql.identifier(rollCallAlias)}.vote_basis) is distinct from 'tally_derived'`;
}
