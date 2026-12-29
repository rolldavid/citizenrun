import { formatNumber } from '@citizenrun/shared';
import type { OfficeDetail, TFunction } from '@citizenrun/shared';
import { winPathSentences } from '@citizenrun/shared/win-path';

export type PresentedWin = {
  /** "About 2,100 votes to win", read before the part is opened; null where the number is not known. */
  line: string | null;
  /** A sentence each. */
  sentences: string[];
};

/** What it takes to win; null for an office of which nothing of it is known. */
export function presentWin(
  office: OfficeDetail,
  t: TFunction,
  locale: string,
): PresentedWin | null {
  const { result, votes } = winPathSentences(office.winPath, office, t, locale);
  const count = office.votesToWin === null ? null : formatNumber(office.votesToWin, locale);
  // The number stands on the page wherever the office has one, with or without the sentences.
  const part = office.winPath.votes;
  const said =
    count === null || (part.status === 'known' && part.votesToWin !== null)
      ? votes
      : [t('office:winPath.votes.about', { votes: count }), ...votes];
  const sentences = [...result, ...said];
  return sentences.length === 0
    ? null
    : {
        line:
          count === null
            ? null
            : office.votesEstimated === true
              ? t('office:winPath.line.votesAbout', { votes: count })
              : t('office:winPath.line.votes', { votes: count }),
        sentences,
      };
}
