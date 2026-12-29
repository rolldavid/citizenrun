import { resultPeople, sentOrNull } from '@citizenrun/shared';
import type { ResultNoVote, ResultView, TFunction } from '@citizenrun/shared';

import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import { sourceDomain } from '@/ui/present';

// A race that no vote decided. The sentence names a law, so it stands only where the answer proves that
// law and a paper; a result that merely has no votes on file says nothing of whether a vote was held.

/** Why no vote was held, in one sentence, with the law behind it. */
export type NoVoteProps = { sentence: string; law: string; lawUrl: string | null; people: number };

/** The proof that no vote was held; null where there is none, as in an answer without the key, or nobody is named. */
export function noVoteOf(result: ResultView): ResultNoVote | null {
  return resultPeople(result).people.length === 0 ? null : sentOrNull(result.noVote);
}

export function presentNoVote(result: ResultView, t: TFunction): NoVoteProps | null {
  const noVote = noVoteOf(result);
  if (noVote === null) {
    return null;
  }
  const people = resultPeople(result).people.length;
  let sentence = t('office:results.noVote.fewer');
  if (people === 1) {
    sentence = t('office:results.noVote.one');
  } else if (people >= noVote.seats) {
    sentence = t('office:results.noVote.full');
  }
  return { sentence, law: noVote.law, lawUrl: noVote.lawUrl, people };
}

/** The law, then the paper that names who was declared the winner. */
export function noVoteSources(
  noVote: NoVoteProps,
  papers: FieldProofProps['sources'],
  t: TFunction,
): FieldProofProps['sources'] {
  const host = sourceDomain(noVote.lawUrl);
  return [
    {
      publisher: host ?? noVote.law,
      url: host === null ? null : noVote.lawUrl,
      quote: null,
      checked: t('office:results.noVote.law'),
      value: host === null ? null : noVote.law,
    },
    ...papers.map((paper) => ({
      ...paper,
      value:
        noVote.people === 1
          ? t('office:results.noVote.paper')
          : t('office:results.noVote.paperMany'),
    })),
  ];
}
