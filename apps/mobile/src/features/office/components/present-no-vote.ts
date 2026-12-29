import { resultPeople, sentOrNull } from '@citizenrun/shared';
import type { ResultNoVote, ResultView, TFunction } from '@citizenrun/shared';

// A race that no vote decided. The sentence names a law, so it stands only where the answer proves that
// law and a paper; a result that merely has no votes on file says nothing of whether a vote was held.

/** The proof that no vote was held; null where there is none, as in an answer without the key, or nobody is named. */
export function noVoteOf(result: ResultView): ResultNoVote | null {
  return resultPeople(result).people.length === 0 ? null : sentOrNull(result.noVote);
}

/** Why no vote was held, in one sentence; null for a result somebody voted in. */
export function presentNoVote(result: ResultView, t: TFunction): string | null {
  const noVote = noVoteOf(result);
  if (noVote === null) {
    return null;
  }
  const people = resultPeople(result).people.length;
  if (people === 1) {
    return t('office:results.noVote.one');
  }
  return people >= noVote.seats
    ? t('office:results.noVote.full')
    : t('office:results.noVote.fewer');
}
