import { formatNumber, seatsNotKnown, soleRunOf } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

/**
 * How an office's last general election went, as one sentence: by how many points and votes it was
 * won, that the winner ran unopposed, or that no other candidate was listed. Where the number of seats is not known the race was
 * decided, never won by one person (D-1111). A result that is not certified says "unofficial" in the
 * sentence (D-322). Null when the office has no result on record, and when the race was contested
 * and its margin is not known: nothing can be said then. Each key is read by one literal call.
 */
export function presentLastResult(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): string | null {
  const result = office.lastResult;
  if (result === null) {
    return null;
  }
  // The year as the date writes it: a year is never grouped.
  const year = result.electionDate.slice(0, 4);
  const { certified } = result;
  const sole = soleRunOf(result);
  if (sole === 'none_listed') {
    return certified
      ? t('office:lastResult.noneListed', { year })
      : t('office:lastResult.noneListedUnofficial', { year });
  }
  if (sole === 'nobody_else') {
    if (seatsNotKnown(office)) {
      return certified
        ? t('office:lastResult.uncontested', { year })
        : t('office:lastResult.uncontestedUnofficial', { year });
    }
    return certified
      ? t('office:lastResult.unopposed', { year })
      : t('office:lastResult.unopposedUnofficial', { year });
  }
  if (result.marginVotes === null) {
    return null;
  }
  const count = result.marginVotes;
  const votes = formatNumber(count, ctx.locale);
  if (result.marginPoints === null) {
    // No total to set the margin against.
    if (seatsNotKnown(office)) {
      return certified
        ? t('office:lastResult.decidedByVotes', { count, votes, year })
        : t('office:lastResult.decidedByVotesUnofficial', { count, votes, year });
    }
    return certified
      ? t('office:lastResult.wonByVotes', { count, votes, year })
      : t('office:lastResult.wonByVotesUnofficial', { count, votes, year });
  }
  const points = formatNumber(result.marginPoints, ctx.locale, 1);
  if (seatsNotKnown(office)) {
    return certified
      ? t('office:lastResult.decidedBy', { count, points, votes, year })
      : t('office:lastResult.decidedByUnofficial', { count, points, votes, year });
  }
  if (office.seats > 1) {
    // The margin of a race for several seats is the last winner's over the first loser.
    return certified
      ? t('office:lastResult.closestSeat', { count, points, votes, year })
      : t('office:lastResult.closestSeatUnofficial', { count, points, votes, year });
  }
  return certified
    ? t('office:lastResult.wonBy', { count, points, votes, year })
    : t('office:lastResult.wonByUnofficial', { count, points, votes, year });
}
