import type { OfficeDetail, TFunction, WinPath } from '@citizenrun/shared';
import { winPathSentences } from '@citizenrun/shared/win-path';

/**
 * What of the win path the office's page says: the last result where its sources agree on it, the
 * votes that should win it next time, and that the primary decides or the seat is open. How hard it is
 * is a score of our own, and a term limit counted here is no fact of a source: neither is said
 * (D-1175). The money and the record of a person stand on that person's page, and the way onto the
 * ballot in Run.
 */
function shownOf(path: WinPath): WinPath {
  const { result, votes } = path;
  return {
    ...path,
    result:
      result.conflict || result.status !== 'known' ? { ...result, status: 'not_shown' } : result,
    votes:
      votes.status === 'known'
        ? {
            ...votes,
            ease: null,
            // One figure: neither how far off it may be nor what it was worked out from.
            estimated: null,
            votesLow: null,
            votesHigh: null,
            openSeat: votes.openSeat === 'term_limited' ? null : votes.openSeat,
          }
        : { ...votes, status: 'not_shown' },
    money: { ...path.money, status: 'not_shown' },
    record: { ...path.record, status: 'not_shown' },
    ballot: { ...path.ballot, status: 'not_shown' },
  };
}

/** What it takes to win, a sentence each; [] for an office of which nothing is known. */
export function presentWin(office: OfficeDetail, t: TFunction, locale: string): string[] {
  const { result, votes } = winPathSentences(shownOf(office.winPath), office, t, locale);
  return [...result, ...votes];
}
